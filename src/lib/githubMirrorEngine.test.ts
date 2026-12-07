import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDocTitleFromMarkdown,
  formatMirroredDocPage,
  formatMirroredRepoOverviewPage,
  isConnectorDueForAutoSync,
  isMirrorableMarkdownPath,
  normalizeGitHubRepoInput,
} from './githubMirrorEngine';

test('normalizeGitHubRepoInput accepts owner/repo and github.com URLs and rejects traversal or non-GitHub hosts', () => {
  assert.deepEqual(normalizeGitHubRepoInput('KennySmith/x4-mod'), {
    owner: 'KennySmith',
    repo: 'x4-mod',
    fullName: 'KennySmith/x4-mod',
  });
  assert.deepEqual(normalizeGitHubRepoInput('https://github.com/octocat/hello-world.git'), {
    owner: 'octocat',
    repo: 'hello-world',
    fullName: 'octocat/hello-world',
  });
  assert.equal(normalizeGitHubRepoInput('https://evil.example.com/octocat/hello'), null);
  assert.equal(normalizeGitHubRepoInput('../etc/passwd'), null);
  assert.equal(normalizeGitHubRepoInput('only-one-segment'), null);
});

test('isMirrorableMarkdownPath mirrors root engineering docs and configured docs folders while ignoring build artifacts', () => {
  assert.equal(isMirrorableMarkdownPath('README.md', 'docs'), true);
  assert.equal(isMirrorableMarkdownPath('CHANGELOG.md', 'docs'), true);
  assert.equal(isMirrorableMarkdownPath('docs/architecture/spec.md', 'docs'), true);
  assert.equal(isMirrorableMarkdownPath('notes/handoff.md', 'docs, notes'), true);
  assert.equal(isMirrorableMarkdownPath('node_modules/pkg/README.md', '*'), false);
  assert.equal(isMirrorableMarkdownPath('src/index.ts', '*'), false);
  assert.equal(isMirrorableMarkdownPath('../secrets.md', '*'), false);
});

test('formatMirroredDocPage formats Notion-style header, GitHub link, and extracts H1 title', () => {
  assert.equal(
    extractDocTitleFromMarkdown('docs/deploy-guide.md', '# Mod Deploy Runbook\n\nSteps here'),
    'Mod Deploy Runbook'
  );
  assert.equal(
    extractDocTitleFromMarkdown('docs/release_notes.md', 'Plain text without H1'),
    'Release Notes'
  );

  const formatted = formatMirroredDocPage({
    owner: 'riley',
    repo: 'my-mod',
    branch: 'main',
    filePath: 'docs/spec.md',
    sha: 'abcdef1234567890',
    rawMarkdown: '# Combat AI Spec\n\n- Patrol drones\n',
    syncedAtIso: '2026-11-28T22:00:00.000Z',
  });

  assert.equal(formatted.title, 'Combat AI Spec');
  assert.equal(formatted.htmlUrl, 'https://github.com/riley/my-mod/blob/main/docs/spec.md');
  assert.match(formatted.formattedMarkdown, /GitHub Mirror \(Read-Only Projection\)/);
  assert.match(formatted.formattedMarkdown, /abcdef1/);
  assert.match(formatted.formattedMarkdown, /- Patrol drones/);
});

test('formatMirroredRepoOverviewPage builds clean Notion-style summary with zero LLM tokens', () => {
  const overview = formatMirroredRepoOverviewPage({
    owner: 'riley',
    repo: 'my-mod',
    branch: 'main',
    issues: [
      { number: 12, title: 'Fix ship dock pathing', state: 'open', author: 'claude', labels: ['bug'] },
      { number: 11, title: 'Old fixed bug', state: 'closed', author: 'codex', labels: [] },
    ],
    pullRequests: [
      { number: 15, title: 'Add sector patrol v2', state: 'open', author: 'codex', labels: ['feature'] },
    ],
    releases: [
      { tagName: 'v1.4.2', title: 'Patrol Update', isPrerelease: false, publishedAt: '2026-11-28T10:00:00.000Z' },
    ],
    docs: [
      { filePath: 'README.md', title: 'My Mod', htmlUrl: 'https://github.com/riley/my-mod/blob/main/README.md' },
    ],
    syncedAtIso: '2026-11-28T22:05:00.000Z',
  });

  assert.equal(overview.title, 'riley/my-mod — GitHub Overview');
  assert.match(overview.formattedMarkdown, /Open PRs: \*\*1\*\* · Open Issues: \*\*1\*\* · Releases: \*\*1\*\* · Mirrored Docs: \*\*1\*\*/);
  assert.match(overview.formattedMarkdown, /`v1\.4\.2` — \*\*Patrol Update\*\*/);
  assert.match(overview.formattedMarkdown, /\*\*#15\*\* Add sector patrol v2/);
  assert.match(overview.formattedMarkdown, /\*\*#12\*\* Fix ship dock pathing/);
  assert.doesNotMatch(overview.formattedMarkdown, /Old fixed bug/);
});

test('isConnectorDueForAutoSync respects enabled flags, never-synced state, and minute intervals', () => {
  const now = Date.parse('2026-11-28T22:10:00.000Z');
  assert.equal(
    isConnectorDueForAutoSync(
      { enabled: false, autoSyncEnabled: true, autoSyncIntervalMinutes: 5, lastSyncedAt: null },
      now
    ),
    false
  );
  assert.equal(
    isConnectorDueForAutoSync(
      { enabled: true, autoSyncEnabled: false, autoSyncIntervalMinutes: 5, lastSyncedAt: null },
      now
    ),
    false
  );
  assert.equal(
    isConnectorDueForAutoSync(
      { enabled: true, autoSyncEnabled: true, autoSyncIntervalMinutes: 5, lastSyncedAt: null },
      now
    ),
    true
  );
  assert.equal(
    isConnectorDueForAutoSync(
      {
        enabled: true,
        autoSyncEnabled: true,
        autoSyncIntervalMinutes: 5,
        lastSyncedAt: '2026-11-28T22:07:00.000Z',
      },
      now
    ),
    false
  );
  assert.equal(
    isConnectorDueForAutoSync(
      {
        enabled: true,
        autoSyncEnabled: true,
        autoSyncIntervalMinutes: 5,
        lastSyncedAt: '2026-11-28T22:04:00.000Z',
      },
      now
    ),
    true
  );
});
