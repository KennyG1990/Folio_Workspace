import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeActionsCostReport,
  consolidateWorkflowIncidents,
  diagnoseWorkflowRunFailure,
  inspectGitHubWorkflowYaml,
  planSelfHostedRunnerRouting,
  redactOperationalEvidence,
  type RawWorkflowRunInput,
  type RunnerHostProfile,
} from './githubDevOpsEngine';

test('T01: inspectGitHubWorkflowYaml extracts triggers, jobs, billing tier, and marks inferred purpose honestly', () => {
  const deckwrightYaml = `
name: Gates and UI checks
on: [push, pull_request]
jobs:
  gates:
    name: Quality Gates & Playwright
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm test
`;
  const meta = inspectGitHubWorkflowYaml({
    filePath: '.github/workflows/gates.yml',
    yamlContent: deckwrightYaml,
    repoVisibility: 'private',
  });

  assert.equal(meta.workflowName, 'Gates and UI checks');
  assert.deepEqual(meta.triggers.sort(), ['pull_request', 'push']);
  assert.equal(meta.jobs.length, 1);
  assert.equal(meta.jobs[0].jobId, 'gates');
  assert.equal(meta.jobs[0].timeoutMinutes, 15);
  assert.equal(meta.billingTier, 'metered_private');
  assert.equal(meta.criticality, 'critical');
  assert.equal(meta.purposeIsInferred, true);
  assert.match(meta.plainPurpose, /\[Inferred from YAML\]/);
});

test('T02 & T17: diagnoseWorkflowRunFailure separates billing quota, missing logs, offline runner, and redacts secrets', () => {
  // Missing logs must stay unverified (NOT claimed as proven billing failure!)
  const aiLiveMissingLogs = diagnoseWorkflowRunFailure({
    id: 'run_ailive_1',
    repoFullName: 'KennyG1990/x4_AiLive',
    repoVisibility: 'private',
    workflowPath: '.github/workflows/discord-sync.yml',
    workflowName: 'Discord Release & Issue Sync',
    jobName: 'sync',
    runNumber: 42,
    status: 'completed',
    conclusion: 'failure',
    runnerLabels: ['ubuntu-latest'],
    durationSeconds: 0,
    logsAvailable: false,
    annotationText: '',
    headSha: 'abc1234',
    htmlUrl: 'https://github.com/KennyG1990/x4_AiLive/actions/runs/1',
    createdAt: '2026-11-28T10:00:00Z',
  });
  assert.equal(aiLiveMissingLogs.causeCategory, 'missing_logs');
  assert.match(aiLiveMissingLogs.questions.whatFailed, /unverified/i);

  // Billing rejection with leaked token in annotation gets redacted (T17)
  const leaked =
    'The job was not started because your account exceeded its spending limit. Token ghp_1234567890abcdefghijklmnopqrstuv and https://discord.com/api/webhooks/12345/secret_abc';
  const billingDiag = diagnoseWorkflowRunFailure({
    id: 'run_dw_1',
    repoFullName: 'KennyG1990/Deckwright',
    repoVisibility: 'private',
    workflowPath: '.github/workflows/gates.yml',
    workflowName: 'Gates and UI checks',
    jobName: 'gates',
    runNumber: 88,
    status: 'completed',
    conclusion: 'failure',
    runnerLabels: ['ubuntu-latest'],
    durationSeconds: 0,
    logsAvailable: true,
    annotationText: leaked,
    headSha: 'def5678',
    htmlUrl: 'https://github.com/KennyG1990/Deckwright/actions/runs/88',
    createdAt: '2026-11-28T12:00:00Z',
  });
  assert.equal(billingDiag.causeCategory, 'billing_quota');
  assert.doesNotMatch(billingDiag.questions.whatFailed, /ghp_12345/);
  assert.doesNotMatch(billingDiag.questions.whatFailed, /secret_abc/);
  assert.match(billingDiag.questions.whatFailed, /\[REDACTED_SECRET\]/);

  // Direct secret redactor helper check
  assert.equal(
    redactOperationalEvidence('Key sk-or-v1-abcdef1234567890abcdef1234', []),
    'Key [REDACTED_SECRET]'
  );
});

test('T03 & T18: consolidateWorkflowIncidents collapses 30 equivalent failures into 1 incident and reconciles after green run', () => {
  const thirtyFailures: RawWorkflowRunInput[] = Array.from({ length: 30 }, (_, idx) => ({
    id: `dw_${idx + 1}`,
    repoFullName: 'KennyG1990/Deckwright',
    repoVisibility: 'private',
    workflowPath: '.github/workflows/gates.yml',
    workflowName: 'Gates and UI checks',
    jobName: 'gates',
    runNumber: 100 + idx,
    status: 'completed',
    conclusion: 'startup_failure',
    runnerLabels: ['ubuntu-latest'],
    durationSeconds: 0,
    logsAvailable: true,
    annotationText: 'The job was not started because recent account payments have failed or your spending limit needs to be increased.',
    headSha: `sha_${idx + 1}`,
    htmlUrl: `https://github.com/KennyG1990/Deckwright/actions/runs/${100 + idx}`,
    createdAt: new Date(Date.UTC(2026, 10, 28, 0, idx, 0)).toISOString(),
  }));

  const consolidated = consolidateWorkflowIncidents(thirtyFailures);
  assert.equal(consolidated.length, 1);
  assert.equal(consolidated[0].occurrences, 30);
  assert.equal(consolidated[0].evidenceLinks.length, 30);
  assert.equal(consolidated[0].state, 'open');
  assert.equal(consolidated[0].causeCategory, 'billing_quota');

  // T18: Subsequent passing run reconciles the incident
  const withGreen = [
    ...thirtyFailures,
    {
      ...thirtyFailures[29],
      id: 'dw_31_green',
      runNumber: 131,
      conclusion: 'success' as const,
      runnerLabels: ['self-hosted', 'linux', 'x64', 'folio-mini-pc'],
      durationSeconds: 95,
      annotationText: '',
      createdAt: new Date(Date.UTC(2026, 10, 28, 2, 0, 0)).toISOString(),
    },
  ];
  const afterGreen = consolidateWorkflowIncidents(withGreen);
  assert.equal(afterGreen.length, 1);
  assert.equal(afterGreen[0].state, 'reconciled');
});

test('T06, T08, T09, T10: planSelfHostedRunnerRouting enforces public-repo block, 4GB Hetzner guard, and Mini-PC pilot readiness', () => {
  const miniPc: RunnerHostProfile = {
    id: 'mini-pc-01',
    name: 'College 3x3 Mini-PC',
    hostKind: 'mini_pc',
    os: 'linux',
    arch: 'x64',
    ramGb: 16,
    cpuCores: 4,
    hasGpu: false,
    sharedWithProductionApp: false,
    isolationMode: 'dedicated_host',
    repoAllowlist: ['*'],
    labels: ['self-hosted', 'linux', 'x64', 'mini-pc'],
    status: 'online',
    maxConcurrentJobs: 1,
    notes: 'Dedicated 3x3 inch college mini PC',
  };

  const hetznerShared4Gb: RunnerHostProfile = {
    ...miniPc,
    id: 'hetzner-4gb',
    name: 'Hetzner ubuntu-4gb-nbg1-2',
    hostKind: 'hetzner_vps',
    ramGb: 4,
    sharedWithProductionApp: true,
    isolationMode: 'shared_host',
  };

  // T10: Public X4_Forge MUST be blocked from persistent private runners
  const publicPlan = planSelfHostedRunnerRouting(
    {
      repoFullName: 'KennyG1990/X4_Forge',
      repoVisibility: 'public',
      workflowName: 'Quality checks',
      workflowPath: '.github/workflows/ci.yml',
      jobId: 'check',
      currentRunsOn: ['ubuntu-latest'],
      triggers: ['push', 'pull_request'],
    },
    miniPc
  );
  assert.equal(publicPlan.compatible, false);
  assert.equal(publicPlan.status, 'blocked_by_policy');
  assert.match(publicPlan.blockingReasons[0], /Public repository/i);

  // T08: Heavy Deckwright UI build MUST be blocked on 4GB shared Hetzner VPS
  const hetznerPlan = planSelfHostedRunnerRouting(
    {
      repoFullName: 'KennyG1990/Deckwright',
      repoVisibility: 'private',
      workflowName: 'Gates and UI checks',
      workflowPath: '.github/workflows/gates.yml',
      jobId: 'gates',
      currentRunsOn: ['ubuntu-latest'],
      triggers: ['push'],
      heavyBuildOrUiTest: true,
    },
    hetznerShared4Gb
  );
  assert.equal(hetznerPlan.compatible, false);
  assert.match(hetznerPlan.blockingReasons[0], /4 GB RAM/);

  // Phase 2 Pilot: Private Deckwright -> 3x3 Mini-PC succeeds cleanly with no paid fallback
  const miniPcPlan = planSelfHostedRunnerRouting(
    {
      repoFullName: 'KennyG1990/Deckwright',
      repoVisibility: 'private',
      workflowName: 'Gates and UI checks',
      workflowPath: '.github/workflows/gates.yml',
      jobId: 'gates',
      currentRunsOn: ['ubuntu-latest'],
      triggers: ['push', 'pull_request'],
      heavyBuildOrUiTest: true,
    },
    miniPc
  );
  assert.equal(miniPcPlan.compatible, true);
  assert.equal(miniPcPlan.status, 'ready_for_pilot');
  assert.equal(miniPcPlan.paidFallbackAllowed, false);
  assert.match(miniPcPlan.pilotYamlSnippet, /folio-deckwright/);

  // T06: Offline runner marks status queued_runner_offline without paid fallback
  const offlinePlan = planSelfHostedRunnerRouting(
    {
      repoFullName: 'KennyG1990/Deckwright',
      repoVisibility: 'private',
      workflowName: 'Gates and UI checks',
      workflowPath: '.github/workflows/gates.yml',
      jobId: 'gates',
      currentRunsOn: ['ubuntu-latest'],
      triggers: ['push'],
    },
    { ...miniPc, status: 'offline' }
  );
  assert.equal(offlinePlan.compatible, true);
  assert.equal(offlinePlan.status, 'queued_runner_offline');
  assert.equal(offlinePlan.paidFallbackAllowed, false);
});

test('T11: computeActionsCostReport separates public free gross, private allowance, and counterfactual self-hosted savings', () => {
  const report = computeActionsCostReport({
    statement: {
      planName: 'GitHub Pro ($48/yr)',
      monthlyIncludedUsd: 18.0,
      confirmedGrossUsd: 34.64,
      confirmedDiscountsUsd: 34.64,
      confirmedBillableUsd: 0.0,
      actionsStorageUsedGb: 0.2,
      actionsStorageIncludedGb: 2.0,
      statementMonth: '2026-11',
      resetDateIso: '2026-12-01',
      zeroExtraHostedSpend: true,
      sourceNote: 'November 2026 GitHub Billing Statement',
    },
    repoRows: [
      {
        repoFullName: 'KennyG1990/X4_Forge',
        visibility: 'public',
        purposeSummary: 'Quality checks and Discord synchronization',
        displayedGrossUsd: 16.31,
        usesSelfHosted: false,
        observedRunsCount: 40,
        failedRunsCount: 0,
        selfHostedDurationSeconds: 0,
      },
      {
        repoFullName: 'KennyG1990/Deckwright',
        visibility: 'private',
        purposeSummary: 'Gates and UI checks',
        displayedGrossUsd: 11.47,
        usesSelfHosted: true,
        observedRunsCount: 35,
        failedRunsCount: 30,
        selfHostedDurationSeconds: 6000, // 100 mins -> $0.80 counterfactual
      },
    ],
  });

  assert.equal(report.publicFreeGrossUsd, 16.31);
  assert.equal(report.privateMeteredGrossEstimateUsd, 11.47);
  assert.equal(report.allowanceRemainingUsd, 6.53);
  assert.equal(report.counterfactualAvoidedSpendUsd, 0.8);
  assert.equal(report.budgetPolicyStatus, 'enforced_zero_extra_spend');
});
