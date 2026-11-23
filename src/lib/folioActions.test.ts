import test from 'node:test';
import assert from 'node:assert/strict';
import {
  interpolateTemplate,
  isValidSecretName,
  maskSecretHint,
  parseUnifiedDiff,
  parseWorkflowYaml,
  redactSecrets,
} from './folioActions';

test('isValidSecretName enforces GitHub Actions secret naming rules', () => {
  assert.equal(isValidSecretName('GITHUB_WEBHOOK_SECRET'), true);
  assert.equal(isValidSecretName('DEPLOY_TOKEN_2'), true);
  assert.equal(isValidSecretName('lowercase_bad'), false);
  assert.equal(isValidSecretName('1STARTS_WITH_NUM'), false);
  assert.equal(isValidSecretName('HAS-DASH'), false);
  assert.equal(maskSecretHint('ghp_superSecret1234'), '••••1234');
  assert.equal(maskSecretHint('abc'), '••••');
});

test('interpolateTemplate resolves secrets and github/folio context and redactSecrets masks values', () => {
  const out = interpolateTemplate(
    'Syncing ${{ github.repository }} with token ${{ secrets.DEPLOY_TOKEN }} and missing ${{ secrets.MISSING_KEY }}',
    {
      github: { repository: 'acme/folio' },
      secrets: { DEPLOY_TOKEN: 'fl_secret_99887766' },
    }
  );
  assert.equal(out.resolved, 'Syncing acme/folio with token fl_secret_99887766 and missing ');
  assert.deepEqual(out.referencedSecrets, ['DEPLOY_TOKEN', 'MISSING_KEY']);
  assert.deepEqual(out.missingSecrets, ['MISSING_KEY']);

  const safeLog = redactSecrets(
    'Header Authorization: Bearer fl_secret_99887766 sent successfully',
    ['fl_secret_99887766']
  );
  assert.equal(safeLog, 'Header Authorization: Bearer *** sent successfully');
  assert.equal(safeLog.includes('fl_secret_99887766'), false);
});

test('parseWorkflowYaml parses GitHub Actions style triggers and steps accurately', () => {
  const yaml = `
name: Sync Issues & Quality Gate
on: [issues, pull_request, workflow_dispatch]
jobs:
  sync:
    steps:
      - name: Pull GitHub Issues
        uses: folio/sync-github-issues@v1
        with:
          channel: ci-and-blockers
          state: open
      - name: Run Blocker Quality Gate
        uses: folio/quality-gate@v1
        with:
          max_critical_blockers: "2"
`;
  const parsed = parseWorkflowYaml(yaml);
  assert.equal(parsed.name, 'Sync Issues & Quality Gate');
  assert.deepEqual(parsed.on, ['issues', 'pull_request', 'workflow_dispatch']);
  assert.equal(parsed.steps.length, 2);
  assert.equal(parsed.steps[0].uses, 'folio/sync-github-issues@v1');
  assert.equal(parsed.steps[0].with.channel, 'ci-and-blockers');
  assert.equal(parsed.steps[1].uses, 'folio/quality-gate@v1');
  assert.equal(parsed.steps[1].with.max_critical_blockers, '2');
});

test('parseUnifiedDiff tracks old and new line numbers across hunks', () => {
  const diff = `diff --git a/server.ts b/server.ts
--- a/server.ts
+++ b/server.ts
@@ -10,3 +10,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;`;

  const lines = parseUnifiedDiff(diff);
  const delLine = lines.find((l) => l.kind === 'del');
  const addLines = lines.filter((l) => l.kind === 'add');
  assert.equal(delLine?.oldLine, 11);
  assert.equal(delLine?.newLine, null);
  assert.equal(addLines.length, 2);
  assert.equal(addLines[0].newLine, 11);
  assert.equal(addLines[1].newLine, 12);
});
