import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateGitHubHardeningPack,
  sanitizeBranchName,
  sanitizeCodeownersPattern,
  sanitizeGitHubHandle,
} from './githubHardeningGuide';

describe('githubHardeningGuide — deterministic GitHub setup pack generator', () => {
  it('generates valid CODEOWNERS, Ruleset JSON, Actions workflow, and gh CLI command from pilot config', () => {
    const pack = generateGitHubHardeningPack({
      pilotRepo: 'KennyG1990/Dev',
      projectId: 'ailive-main',
      protectedPaths: [
        'tests/acceptance/**',
        '**/*.acceptance.test.*',
        'docs/engineering/UNIVERSAL_WORKFLOW.md',
        '.github/workflows/**',
      ],
      defaultBranch: 'main',
      folioBaseUrl: 'https://folio.example.com/',
    });

    assert.equal(pack.repoFullName, 'KennyG1990/Dev');
    assert.equal(pack.codeOwnerHandle, '@KennyG1990');
    assert.equal(pack.isLocalhostFolioUrl, false);

    // CODEOWNERS includes normalized protected paths + self-protection for CODEOWNERS
    assert.match(pack.codeownersContent, /\/tests\/acceptance\/\s+@KennyG1990/);
    assert.match(pack.codeownersContent, /\*\*\/\*\.acceptance\.test\.\*\s+@KennyG1990/);
    assert.match(pack.codeownersContent, /\/\.github\/workflows\/\s+@KennyG1990/);
    assert.match(pack.codeownersContent, /\/\.github\/CODEOWNERS\s+@KennyG1990/);

    // Ruleset JSON parses cleanly and enforces required protections
    const parsedRuleset = JSON.parse(pack.rulesetJson) as {
      name: string;
      enforcement: string;
      bypass_actors: unknown[];
      conditions: { ref_name: { include: string[] } };
      rules: Array<{ type: string; parameters?: Record<string, unknown> }>;
    };
    assert.equal(parsedRuleset.name, 'main-autonomy-guardrails');
    assert.equal(parsedRuleset.enforcement, 'active');
    assert.deepEqual(parsedRuleset.bypass_actors, []);
    assert.deepEqual(parsedRuleset.conditions.ref_name.include, ['refs/heads/main']);
    const prRule = parsedRuleset.rules.find((r) => r.type === 'pull_request');
    assert.equal(prRule?.parameters?.require_code_owner_review, true);
    assert.equal(prRule?.parameters?.dismiss_stale_reviews_on_push, true);
    assert.equal(prRule?.parameters?.require_last_push_approval, true);

    // Actions workflow uses GitHub Secrets (never hardcoded tokens) and posts acceptance_gate tier
    assert.match(pack.workflowYaml, /secrets\.FOLIO_URL/);
    assert.match(pack.workflowYaml, /secrets\.FOLIO_CI_TOKEN/);
    assert.match(pack.workflowYaml, /proofTier:\s*"acceptance_gate"/);
    assert.match(pack.workflowYaml, /FOLIO_PROJECT_ID:\s*ailive-main/);
    assert.match(pack.ghCliCommand, /\/repos\/KennyG1990\/Dev\/rulesets/);
    assert.equal(pack.steps.length, 5);
  });

  it('negative path: neutralizes newline/YAML/path-traversal injection and flags localhost URLs', () => {
    assert.equal(sanitizeCodeownersPattern('../etc/passwd'), null);
    assert.equal(sanitizeGitHubHandle('bad handle\n* @attacker', 'KennyG1990'), '@KennyG1990');
    assert.equal(sanitizeBranchName('main\n  evil: true'), 'main');

    const pack = generateGitHubHardeningPack({
      pilotRepo: 'KennyG1990/Dev',
      projectId: 'ailive-main\nmalicious: true',
      codeOwnerHandle: 'evil\n* @attacker',
      defaultBranch: 'main; rm -rf /',
      folioBaseUrl: 'http://localhost:3000',
      protectedPaths: ['tests/acceptance/**', '../secret/file', 'foo\nbar @attacker'],
    });

    assert.equal(pack.codeOwnerHandle, '@KennyG1990');
    assert.equal(pack.defaultBranch, 'main');
    assert.equal(pack.isLocalhostFolioUrl, true);
    assert.doesNotMatch(pack.codeownersContent, /@attacker/);
    assert.doesNotMatch(pack.codeownersContent, /secret\/file/);
    assert.doesNotMatch(pack.workflowYaml, /malicious: true/);
  });
});
