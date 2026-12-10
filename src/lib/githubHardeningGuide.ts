/**
 * Isomorphic GitHub Hardening & Branch Protection Setup Generator
 *
 * Pure, zero-dependency generator used in Folio's Autonomy Pilot UI so users
 * have exact, copy-pasteable and downloadable GitHub configuration files
 * matching their active pilot repo and protected acceptance paths (BR-004 / BR-010).
 */

export interface GitHubHardeningPackInput {
  pilotRepo: string;
  projectId: string;
  protectedPaths: string[];
  codeOwnerHandle?: string;
  defaultBranch?: string;
  folioBaseUrl?: string;
}

export interface GitHubHardeningStep {
  number: number;
  title: string;
  summary: string;
  details: string[];
}

export interface GitHubHardeningPack {
  repoFullName: string;
  owner: string;
  repo: string;
  codeOwnerHandle: string;
  defaultBranch: string;
  folioBaseUrl: string;
  isLocalhostFolioUrl: boolean;
  codeownersContent: string;
  rulesetJson: string;
  workflowYaml: string;
  ghCliCommand: string;
  steps: GitHubHardeningStep[];
}

const SAFE_REPO_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SAFE_BRANCH = /^[A-Za-z0-9._/-]+$/;
const SAFE_HANDLE = /^@?[A-Za-z0-9](?:[A-Za-z0-9-]|\/[A-Za-z0-9_-]){0,60}$/;

function sanitizeSingleLine(raw: string, maxLen: number): string {
  return String(raw || '')
    .replace(/[\r\n\t\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeGitHubHandle(raw: string | undefined, fallbackOwner: string): string {
  const cleaned = sanitizeSingleLine(raw || '', 64).replace(/\s+/g, '');
  if (cleaned && SAFE_HANDLE.test(cleaned)) {
    return cleaned.startsWith('@') ? cleaned : `@${cleaned}`;
  }
  const cleanFallback = fallbackOwner.replace(/[^A-Za-z0-9-]/g, '') || 'your-github-handle';
  return `@${cleanFallback}`;
}

export function sanitizeCodeownersPattern(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (/[\r\n\t\0\s@#"'`\\]/.test(trimmed) || trimmed.includes('..')) {
    return null;
  }
  const cleaned = trimmed.replace(/^\.\/+/, '');
  if (!cleaned) return null;

  // Convert `dir/**` to `/dir/` for clean GitHub CODEOWNERS semantics while preserving globs like `**/*.acceptance.test.*`
  if (cleaned.endsWith('/**') && !cleaned.startsWith('*')) {
    const prefix = cleaned.slice(0, -3).replace(/^\/+/, '');
    return prefix ? `/${prefix}/` : null;
  }
  if (!cleaned.startsWith('/') && !cleaned.startsWith('*')) {
    return `/${cleaned}`;
  }
  return cleaned;
}

export function sanitizeBranchName(raw: string | undefined): string {
  const cleaned = sanitizeSingleLine(raw || '', 80).replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..') || !SAFE_BRANCH.test(cleaned)) {
    return 'main';
  }
  return cleaned;
}

export function sanitizeFolioBaseUrl(raw: string | undefined): string {
  const cleaned = sanitizeSingleLine(raw || '', 240).replace(/\/+$/, '');
  if (!cleaned) return 'https://your-folio-host.example.com';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'https://your-folio-host.example.com';
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(
      /\/+$/,
      ''
    );
  } catch {
    return 'https://your-folio-host.example.com';
  }
}

export function generateGitHubHardeningPack(
  input: GitHubHardeningPackInput
): GitHubHardeningPack {
  const rawRepo = sanitizeSingleLine(input.pilotRepo || 'owner/repo', 160);
  const parts = rawRepo.split('/');
  const owner =
    parts.length === 2 && SAFE_REPO_SEGMENT.test(parts[0]) ? parts[0] : 'your-org';
  const repo =
    parts.length === 2 && SAFE_REPO_SEGMENT.test(parts[1]) ? parts[1] : 'your-repo';
  const repoFullName = `${owner}/${repo}`;

  const codeOwnerHandle = sanitizeGitHubHandle(input.codeOwnerHandle, owner);
  const defaultBranch = sanitizeBranchName(input.defaultBranch);
  const projectId =
    sanitizeSingleLine(input.projectId || 'ailive-main', 80).replace(/[^A-Za-z0-9._-]/g, '') ||
    'ailive-main';
  const folioBaseUrl = sanitizeFolioBaseUrl(input.folioBaseUrl);
  const isLocalhostFolioUrl =
    /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(folioBaseUrl);

  const normalizedPaths: string[] = [];
  const seen = new Set<string>();
  const sourcePaths =
    Array.isArray(input.protectedPaths) && input.protectedPaths.length > 0
      ? input.protectedPaths
      : [
          'tests/acceptance/**',
          '**/*.acceptance.test.*',
          'docs/engineering/UNIVERSAL_WORKFLOW.md',
          '.github/workflows/**',
        ];

  for (const p of [...sourcePaths, '.github/CODEOWNERS']) {
    const normalized = sanitizeCodeownersPattern(p);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      normalizedPaths.push(normalized);
    }
  }

  const maxPathLen = Math.max(24, ...normalizedPaths.map((p) => p.length));
  const codeownersLines = [
    '# Folio Autonomy Guardrails (BR-004) — Protected Paths',
    `# Only ${codeOwnerHandle} can approve edits to acceptance tests, CI gates, and workflow specs.`,
    ...normalizedPaths.map((p) => `${p.padEnd(maxPathLen + 2, ' ')}${codeOwnerHandle}`),
    '',
  ];
  const codeownersContent = codeownersLines.join('\n');

  const rulesetPayload = {
    name: 'main-autonomy-guardrails',
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: {
      ref_name: {
        include: [`refs/heads/${defaultBranch}`],
        exclude: [],
      },
    },
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'pull_request',
        parameters: {
          required_approving_review_count: 1,
          dismiss_stale_reviews_on_push: true,
          require_code_owner_review: true,
          require_last_push_approval: true,
          required_review_thread_resolution: true,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [{ context: 'acceptance-gate' }],
        },
      },
    ],
  };
  const rulesetJson = JSON.stringify(rulesetPayload, null, 2);

  const workflowYaml = [
    'name: Folio Acceptance Gate',
    '',
    'on:',
    '  pull_request:',
    `    branches: [${defaultBranch}]`,
    '  push:',
    `    branches: [${defaultBranch}]`,
    '',
    'jobs:',
    '  acceptance-gate:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    '      - run: npm ci',
    '      - run: npm test',
    '',
    '      - name: Post independent acceptance_gate proof to Folio',
    "        if: always() && secrets.FOLIO_URL != '' && secrets.FOLIO_CI_TOKEN != ''",
    '        env:',
    '          FOLIO_URL: ${{ secrets.FOLIO_URL }}',
    '          FOLIO_CI_TOKEN: ${{ secrets.FOLIO_CI_TOKEN }}',
    `          FOLIO_PROJECT_ID: ${projectId}`,
    '          COMMIT_SHA: ${{ github.event.pull_request.head.sha || github.sha }}',
    '          BUILDER_ACTOR: ${{ github.actor }}',
    "          JOB_STATUS: ${{ job.status == 'success' && 'passed' || 'failed' }}",
    '        run: |',
    "          node -e '",
    '            const payload = {',
    '              projectId: process.env.FOLIO_PROJECT_ID,',
    '              proofKind: "acceptance_suite",',
    '              proofTier: "acceptance_gate",',
    '              builderActor: process.env.BUILDER_ACTOR,',
    '              subjectRef: process.env.COMMIT_SHA,',
    '              status: process.env.JOB_STATUS,',
    '              source: "github_actions",',
    '              summary: `GitHub Actions acceptance-gate (${process.env.JOB_STATUS}) on ${process.env.COMMIT_SHA}`,',
    '            };',
    '            fetch(`${process.env.FOLIO_URL.replace(/\\/+$/, "")}/api/gates/proofs`, {',
    '              method: "POST",',
    '              headers: {',
    '                Authorization: `Bearer ${process.env.FOLIO_CI_TOKEN}`,',
    '                "Content-Type": "application/json",',
    '              },',
    '              body: JSON.stringify(payload),',
    '            }).then(async (r) => {',
    '              if (!r.ok) { console.error(await r.text()); process.exit(1); }',
    '              console.log("Recorded independent acceptance_gate proof in Folio.");',
    '            });',
    "          '",
    '',
  ].join('\n');

  const ghCliCommand = [
    `# Save the Ruleset JSON above as main-autonomy-guardrails.json, then run:`,
    `gh api --method POST \\`,
    `  -H "Accept: application/vnd.github+json" \\`,
    `  /repos/${repoFullName}/rulesets \\`,
    `  --input main-autonomy-guardrails.json`,
  ].join('\n');

  const steps: GitHubHardeningStep[] = [
    {
      number: 1,
      title: 'Give agents their own GitHub App or bot account (never your personal PAT)',
      summary:
        'If an agent pushes using your personal token, GitHub treats it as you and silently bypasses CODEOWNERS and self-approval checks.',
      details: [
        `Create a dedicated GitHub App (recommended) or machine user account with Write access only—never Admin—on ${repoFullName}.`,
        'Keep your own human account strictly for reviewing PRs, approving CODEOWNERS edits, and emergency overrides.',
      ],
    },
    {
      number: 2,
      title: 'Commit .github/CODEOWNERS to protect acceptance tests & workflows',
      summary: `Matches Folio's active BR-004 protected paths so ${codeOwnerHandle} must approve any change to tests, workflows, or the canonical spec.`,
      details: [
        'Copy or download the generated .github/CODEOWNERS file below and commit it to the default branch.',
        'Whenever you update Protected Paths in Folio, regenerate and commit .github/CODEOWNERS so both planes stay aligned.',
      ],
    },
    {
      number: 3,
      title: `Enable the "${defaultBranch}" Repository Ruleset on GitHub`,
      summary:
        'Blocks direct pushes, force-pushes, stale approvals, self-approvals, and merges that fail acceptance-gate.',
      details: [
        `In GitHub: ${repoFullName} -> Settings -> Rules -> Rulesets -> New ruleset (or click "Import a ruleset" and upload main-autonomy-guardrails.json).`,
        'Leave the Bypass list empty (never add the agent bot/app). Require PR review (1 approval), Dismiss stale approvals, Require Code Owner review, Require approval of the most recent push, and Require status check "acceptance-gate".',
      ],
    },
    {
      number: 4,
      title: 'Add the GitHub Actions CI gate & Folio Secrets',
      summary:
        'Runs tests independently on GitHub Actions and posts a signed acceptance_gate proof receipt back to Folio.',
      details: [
        'In Folio (Guardrails & Enforcement -> Permissions), create a dedicated API/MCP key named "ci-gate" with ONLY board:write (no policy:write or keys:write).',
        `In GitHub (${repoFullName} -> Settings -> Secrets and variables -> Actions), add FOLIO_URL (reachable HTTPS URL—not localhost for GitHub-hosted runners) and FOLIO_CI_TOKEN (the ci-gate Bearer token).`,
        'Commit the generated .github/workflows/folio-acceptance-gate.yml file to your repo.',
      ],
    },
    {
      number: 5,
      title: 'Run a 60-second negative test to prove the lock holds',
      summary:
        'Verify both GitHub and Folio reject unauthorized test tampering before trusting an autonomous run.',
      details: [
        'From the agent bot account, open a PR editing tests/acceptance/anything.test.ts and attempt to merge without your approval.',
        'Confirm GitHub blocks the merge citing CODEOWNERS + acceptance-gate, and verify the independent proof receipt appears under Folio -> Locks & Proofs.',
      ],
    },
  ];

  return {
    repoFullName,
    owner,
    repo,
    codeOwnerHandle,
    defaultBranch,
    folioBaseUrl,
    isLocalhostFolioUrl,
    codeownersContent,
    rulesetJson,
    workflowYaml,
    ghCliCommand,
    steps,
  };
}
