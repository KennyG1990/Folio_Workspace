import type { PrismaClient } from '@prisma/client';
import {
  computeActionsCostReport,
  consolidateWorkflowIncidents,
  inspectGitHubWorkflowYaml,
  planSelfHostedRunnerRouting,
  redactOperationalEvidence,
  type ActionsCostReport,
  type BillingStatementSnapshot,
  type ConsolidatedOperationalIncident,
  type InspectedWorkflowMetadata,
  type RawWorkflowRunInput,
  type RunnerHostProfile,
  type RunnerRoutingPlanResult,
} from '../lib/githubDevOpsEngine';
import { getDecryptedGitHubToken } from './githubHub';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface WorkflowCatalogueDto {
  id: string;
  connectorId: string | null;
  repoFullName: string;
  repoVisibility: 'public' | 'private' | 'unknown';
  workflowPath: string;
  workflowName: string;
  branch: string;
  sourceSha: string;
  htmlUrl: string;
  triggers: string[];
  runnerLabels: string[];
  jobs: InspectedWorkflowMetadata['jobs'];
  externalDestinations: string[];
  hasUntrustedPrTrigger: boolean;
  criticality: InspectedWorkflowMetadata['criticality'];
  affectedCapability: string;
  billingTier: InspectedWorkflowMetadata['billingTier'];
  plainPurpose: string;
  purposeIsInferred: boolean;
  displayedGrossUsd: number | null;
  proposedTarget: string;
  migrationStatus: string;
  lastSyncedAt: string;
}

export interface GitHubDevOpsOverviewDto {
  incidents: ConsolidatedOperationalIncident[];
  catalogue: WorkflowCatalogueDto[];
  runners: RunnerHostProfile[];
  costReport: ActionsCostReport;
  syncedConnectorsCount: number;
  lastRefreshedAt: string;
}

export async function ensureGitHubDevOpsBaselineSeeded(prisma: PrismaClient): Promise<void> {
  // 1. Billing Statement & Zero-Extra-Spend Policy (Spec §2 & §7.5)
  const existingPolicy = await prisma.gitHubBillingPolicyState.findUnique({
    where: { id: 'default' },
  });
  if (!existingPolicy) {
    await prisma.gitHubBillingPolicyState.create({
      data: {
        id: 'default',
        workspaceId: 'default',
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
        sourceNote:
          'November 2026 GitHub Pro statement snapshot ($18.00/mo included compute consumed; $0.00 extra owed under spending cap)',
      },
    });
  }

  // 2. Phase 2 Runner Host Profiles (3x3 Mini-PC + Ryzen 9 Desktop + 4GB Hetzner Shared Host)
  const runnerCount = await prisma.selfHostedRunnerProfile.count();
  if (runnerCount === 0) {
    await prisma.selfHostedRunnerProfile.createMany({
      data: [
        {
          id: 'runner_mini_pc_3x3',
          workspaceId: 'default',
          name: 'College 3x3 Mini-PC (Dedicated Runner)',
          hostKind: 'mini_pc',
          os: 'linux',
          arch: 'x64',
          ramGb: 16,
          cpuCores: 4,
          hasGpu: false,
          sharedWithProductionApp: false,
          isolationMode: 'dedicated_host',
          repoAllowlistJson: JSON.stringify([
            'KennyG1990/Deckwright',
            'KennyG1990/x4_AiLive',
            'KennyG1990/kotor-coop-lab',
            'KennyG1990/Gridwright',
            'KennyG1990/Folio_Workspace',
            '*',
          ]),
          labelsJson: JSON.stringify(['self-hosted', 'linux', 'x64', 'folio-mini-pc']),
          status: 'online',
          maxConcurrentJobs: 1,
          notes:
            'Dedicated 3x3 inch college mini PC — ideal always-on isolated Linux runner for private quality gates, packaging, and Discord syncs ($0/min).',
        },
        {
          id: 'runner_ryzen_desktop',
          workspaceId: 'default',
          name: 'Ryzen 9 5900XT / RTX 5070 Desktop',
          hostKind: 'desktop',
          os: 'linux',
          arch: 'x64',
          ramGb: 32,
          cpuCores: 16,
          hasGpu: true,
          sharedWithProductionApp: false,
          isolationMode: 'isolated_vm',
          repoAllowlistJson: JSON.stringify(['*']),
          labelsJson: JSON.stringify(['self-hosted', 'linux', 'x64', 'gpu', 'folio-desktop']),
          status: 'offline',
          maxConcurrentJobs: 1,
          notes:
            'Isolated Linux VM / WSL2 runner on main rig for heavy compilation, browser suites, and RTX 5070 GPU checks. Offline when PC sleeps (zero paid fallback).',
        },
        {
          id: 'runner_hetzner_4gb',
          workspaceId: 'default',
          name: 'Hetzner ubuntu-4gb-nbg1-2 (Shared Prod)',
          hostKind: 'hetzner_vps',
          os: 'linux',
          arch: 'x64',
          ramGb: 4,
          cpuCores: 2,
          hasGpu: false,
          sharedWithProductionApp: true,
          isolationMode: 'shared_host',
          repoAllowlistJson: JSON.stringify(['KennyG1990/Folio_Workspace']),
          labelsJson: JSON.stringify(['self-hosted', 'linux', 'x64', 'hetzner-4gb']),
          status: 'paused',
          maxConcurrentJobs: 1,
          notes:
            'Shared 4 GB RAM VPS already serving live Folio + Deckwright (deploy/release.sh requires >=1.25 GB MemAvailable). Paused to prevent build OOMs.',
        },
      ],
    });
  }

  // 3. Portfolio Baseline Workflow Catalogue & Sampled Run History (Spec §2)
  const catCount = await prisma.gitHubWorkflowCatalogueItem.count();
  if (catCount === 0) {
    const seedWorkflows = [
      {
        repoFullName: 'KennyG1990/Deckwright',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/gates.yml',
        workflowName: 'Gates and UI checks',
        branch: 'main',
        sourceSha: 'baseline-nov2026',
        htmlUrl: 'https://github.com/KennyG1990/Deckwright/actions',
        triggersJson: JSON.stringify(['push', 'pull_request']),
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        jobsJson: JSON.stringify([
          {
            jobId: 'gates',
            jobName: 'Gates and UI check',
            runsOn: ['ubuntu-latest'],
            timeoutMinutes: 20,
            stepsCount: 6,
            externalDestinations: [],
          },
        ]),
        externalDestsJson: JSON.stringify([]),
        hasUntrustedPrTrigger: false,
        criticality: 'critical',
        affectedCapability: 'Merge & deployment quality gates',
        billingTier: 'metered_private',
        plainPurpose:
          '[Inferred from baseline] Runs TypeScript build, unit gates, and UI checks before Deckwright changes ship.',
        purposeIsInferred: true,
        displayedGrossUsd: 11.47,
        proposedTarget: 'College 3x3 Mini-PC (Dedicated Runner)',
        migrationStatus: 'pilot_ready',
      },
      {
        repoFullName: 'KennyG1990/x4_AiLive',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/discord-sync.yml',
        workflowName: 'Discord Release & Issue Sync',
        branch: 'main',
        sourceSha: 'baseline-nov2026',
        htmlUrl: 'https://github.com/KennyG1990/x4_AiLive/actions',
        triggersJson: JSON.stringify(['release', 'issues']),
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        jobsJson: JSON.stringify([
          {
            jobId: 'discord_sync',
            jobName: 'Discord Sync',
            runsOn: ['ubuntu-latest'],
            timeoutMinutes: 10,
            stepsCount: 4,
            externalDestinations: ['Discord'],
          },
        ]),
        externalDestsJson: JSON.stringify(['Discord']),
        hasUntrustedPrTrigger: false,
        criticality: 'informational',
        affectedCapability: 'External Discord announcements & issue status sync (core mod unaffected)',
        billingTier: 'metered_private',
        plainPurpose:
          '[Inferred from baseline] Posts release announcements and synchronizes issue updates to Discord.',
        purposeIsInferred: true,
        displayedGrossUsd: 3.09,
        proposedTarget: 'College 3x3 Mini-PC (Dedicated Runner)',
        migrationStatus: 'candidate',
      },
      {
        repoFullName: 'KennyG1990/kotor-coop-lab',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/openrouter-live.yml',
        workflowName: 'OpenRouter Live Integration Checks',
        branch: 'main',
        sourceSha: 'baseline-nov2026',
        htmlUrl: 'https://github.com/KennyG1990/kotor-coop-lab/actions',
        triggersJson: JSON.stringify(['push', 'schedule']),
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        jobsJson: JSON.stringify([
          {
            jobId: 'live_check',
            jobName: 'OpenRouter Live Check',
            runsOn: ['ubuntu-latest'],
            timeoutMinutes: 15,
            stepsCount: 5,
            externalDestinations: ['OpenRouter API'],
          },
        ]),
        externalDestsJson: JSON.stringify(['OpenRouter API']),
        hasUntrustedPrTrigger: false,
        criticality: 'important',
        affectedCapability: 'Live OpenRouter model integration verification (incurs external API calls)',
        billingTier: 'external_api',
        plainPurpose:
          '[Inferred from baseline] Exercises live OpenRouter model endpoints against KOTOR co-op harness.',
        purposeIsInferred: true,
        displayedGrossUsd: 2.93,
        proposedTarget: 'College 3x3 Mini-PC (with bounded API retries)',
        migrationStatus: 'candidate',
      },
      {
        repoFullName: 'KennyG1990/Gridwright',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/package.yml',
        workflowName: 'Extension Packaging',
        branch: 'main',
        sourceSha: 'baseline-nov2026',
        htmlUrl: 'https://github.com/KennyG1990/Gridwright/actions',
        triggersJson: JSON.stringify(['push', 'release']),
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        jobsJson: JSON.stringify([
          {
            jobId: 'package',
            jobName: 'Package Extension',
            runsOn: ['ubuntu-latest'],
            timeoutMinutes: 10,
            stepsCount: 4,
            externalDestinations: ['Extension / Package Registry'],
          },
        ]),
        externalDestsJson: JSON.stringify(['Extension / Package Registry']),
        hasUntrustedPrTrigger: false,
        criticality: 'important',
        affectedCapability: 'Browser/editor extension bundle packaging',
        billingTier: 'metered_private',
        plainPurpose:
          '[Inferred from baseline] Compiles and bundles Gridwright extension archives for release.',
        purposeIsInferred: true,
        displayedGrossUsd: 0.56,
        proposedTarget: 'College 3x3 Mini-PC (Dedicated Runner)',
        migrationStatus: 'candidate',
      },
      {
        repoFullName: 'KennyG1990/X4_Forge',
        repoVisibility: 'public',
        workflowPath: '.github/workflows/quality-checks.yml',
        workflowName: 'Quality Checks & Discord Sync',
        branch: 'main',
        sourceSha: 'baseline-nov2026',
        htmlUrl: 'https://github.com/KennyG1990/X4_Forge/actions',
        triggersJson: JSON.stringify(['push', 'pull_request']),
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        jobsJson: JSON.stringify([
          {
            jobId: 'verify',
            jobName: 'Public Quality Checks',
            runsOn: ['ubuntu-latest'],
            timeoutMinutes: 15,
            stepsCount: 5,
            externalDestinations: ['Discord'],
          },
        ]),
        externalDestsJson: JSON.stringify(['Discord']),
        hasUntrustedPrTrigger: true,
        criticality: 'important',
        affectedCapability: 'Public mod validation & community Discord updates',
        billingTier: 'free_public',
        plainPurpose:
          '[Inferred from baseline] Runs public repository checks on GitHub-hosted standard runners ($0 free public tier; keep off private runners).',
        purposeIsInferred: true,
        displayedGrossUsd: 16.31,
        proposedTarget: 'GitHub Free Standard Runners (Keep Hosted)',
        migrationStatus: 'keep_github_free',
      },
    ];

    for (const wf of seedWorkflows) {
      await prisma.gitHubWorkflowCatalogueItem.create({ data: wf });
    }

    // Seed exact sampled failure counts from Spec §2 so T02 & T03 deduplication is immediately visible
    const runSeeds: Array<{
      externalRunId: string;
      repoFullName: string;
      repoVisibility: string;
      workflowPath: string;
      workflowName: string;
      jobName: string;
      runNumber: number;
      status: string;
      conclusion: string;
      runnerLabelsJson: string;
      durationSeconds: number;
      logsAvailable: boolean;
      annotationText: string;
      headSha: string;
      htmlUrl: string;
      isFixtureSample: boolean;
      runCreatedAt: Date;
    }> = [];

    // 30 consecutive Deckwright failures (private compute quota exhausted)
    for (let i = 1; i <= 30; i++) {
      runSeeds.push({
        externalRunId: `sample_dw_${i}`,
        repoFullName: 'KennyG1990/Deckwright',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/gates.yml',
        workflowName: 'Gates and UI checks',
        jobName: 'Gates and UI check',
        runNumber: 200 + i,
        status: 'completed',
        conclusion: 'startup_failure',
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        durationSeconds: 0,
        logsAvailable: true,
        annotationText:
          'The job was not started because your GitHub Pro included private compute ($18.00) is exhausted and extra spending limit is $0.00.',
        headSha: `98bd${String(600 + i)}`,
        htmlUrl: `https://github.com/KennyG1990/Deckwright/actions`,
        isFixtureSample: true,
        runCreatedAt: new Date(Date.UTC(2026, 10, 27, 0, i * 15, 0)),
      });
    }

    // 15 consecutive x4_AiLive failures where logs were unavailable (must remain unverified cause!)
    for (let i = 1; i <= 15; i++) {
      runSeeds.push({
        externalRunId: `sample_ailive_${i}`,
        repoFullName: 'KennyG1990/x4_AiLive',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/discord-sync.yml',
        workflowName: 'Discord Release & Issue Sync',
        jobName: 'Discord Sync',
        runNumber: 80 + i,
        status: 'completed',
        conclusion: 'failure',
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        durationSeconds: 0,
        logsAvailable: false,
        annotationText: '',
        headSha: `4a1c${String(100 + i)}`,
        htmlUrl: `https://github.com/KennyG1990/x4_AiLive/actions`,
        isFixtureSample: true,
        runCreatedAt: new Date(Date.UTC(2026, 10, 27, 10, i * 20, 0)),
      });
    }

    // 23 kotor-coop-lab executions (4 passed earlier, 19 OpenRouter/quota failures)
    for (let i = 1; i <= 4; i++) {
      runSeeds.push({
        externalRunId: `sample_kotor_pass_${i}`,
        repoFullName: 'KennyG1990/kotor-coop-lab',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/openrouter-live.yml',
        workflowName: 'OpenRouter Live Integration Checks',
        jobName: 'OpenRouter Live Check',
        runNumber: 40 + i,
        status: 'completed',
        conclusion: 'success',
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        durationSeconds: 48,
        logsAvailable: true,
        annotationText: '',
        headSha: `7f00${String(10 + i)}`,
        htmlUrl: `https://github.com/KennyG1990/kotor-coop-lab/actions`,
        isFixtureSample: true,
        runCreatedAt: new Date(Date.UTC(2026, 10, 25, i, 0, 0)),
      });
    }
    for (let i = 1; i <= 19; i++) {
      runSeeds.push({
        externalRunId: `sample_kotor_fail_${i}`,
        repoFullName: 'KennyG1990/kotor-coop-lab',
        repoVisibility: 'private',
        workflowPath: '.github/workflows/openrouter-live.yml',
        workflowName: 'OpenRouter Live Integration Checks',
        jobName: 'OpenRouter Live Check',
        runNumber: 44 + i,
        status: 'completed',
        conclusion: 'failure',
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        durationSeconds: 14,
        logsAvailable: true,
        annotationText:
          'OpenRouter live check returned HTTP 429 / 401 or runner rejected under $0 extra spend cap.',
        headSha: `7f09${String(10 + i)}`,
        htmlUrl: `https://github.com/KennyG1990/kotor-coop-lab/actions`,
        isFixtureSample: true,
        runCreatedAt: new Date(Date.UTC(2026, 10, 26, 2, i * 25, 0)),
      });
    }

    // Public X4_Forge healthy runs
    for (let i = 1; i <= 5; i++) {
      runSeeds.push({
        externalRunId: `sample_x4forge_pass_${i}`,
        repoFullName: 'KennyG1990/X4_Forge',
        repoVisibility: 'public',
        workflowPath: '.github/workflows/quality-checks.yml',
        workflowName: 'Quality Checks & Discord Sync',
        jobName: 'Public Quality Checks',
        runNumber: 310 + i,
        status: 'completed',
        conclusion: 'success',
        runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
        durationSeconds: 62,
        logsAvailable: true,
        annotationText: '',
        headSha: `c3e1${String(10 + i)}`,
        htmlUrl: `https://github.com/KennyG1990/X4_Forge/actions`,
        isFixtureSample: true,
        runCreatedAt: new Date(Date.UTC(2026, 10, 28, i, 0, 0)),
      });
    }

    await prisma.gitHubWorkflowRunRecord.createMany({ data: runSeeds });
  }
}

/**
 * Synchronizes real GitHub Actions workflows & recent workflow runs for one
 * connected repository ($0.00 LLM tokens, pure GitHub REST API + deterministic YAML inspection).
 */
export async function syncConnectorActionsOperations(
  prisma: PrismaClient,
  connectorId: string
): Promise<{ syncedWorkflows: number; syncedRuns: number; summary: string }> {
  const connector = await prisma.gitHubRepoConnector.findUnique({ where: { id: connectorId } });
  if (!connector) {
    return { syncedWorkflows: 0, syncedRuns: 0, summary: 'Connector not found.' };
  }

  const token = await getDecryptedGitHubToken(prisma);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Folio-Workspace',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const fullName = `${connector.owner}/${connector.repo}`;
  let repoVisibility: 'public' | 'private' | 'unknown' = 'unknown';

  try {
    const repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}`,
      { headers, signal: AbortSignal.timeout(8_000) }
    );
    if (repoRes.ok) {
      const repoJson = (await repoRes.json()) as { private?: boolean; visibility?: string };
      repoVisibility = repoJson.private ? 'private' : 'public';
    }
  } catch {
    repoVisibility = 'unknown';
  }

  let syncedWorkflows = 0;
  let syncedRuns = 0;

  // 1. Discover repository workflows (`/actions/workflows`)
  try {
    const wfRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/actions/workflows?per_page=30`,
      { headers, signal: AbortSignal.timeout(10_000) }
    );
    if (wfRes.ok) {
      const wfData = (await wfRes.json()) as {
        workflows?: Array<{
          id: number;
          name: string;
          path: string;
          state: string;
          html_url?: string;
        }>;
      };

      for (const wf of (wfData.workflows || []).slice(0, 20)) {
        if (!wf.path) continue;
        let yamlContent = '';
        let sourceSha = '';

        try {
          const encodedPath = wf.path.split('/').map(encodeURIComponent).join('/');
          const fileRes = await fetch(
            `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(connector.branch)}`,
            { headers, signal: AbortSignal.timeout(8_000) }
          );
          if (fileRes.ok) {
            const fileJson = (await fileRes.json()) as {
              content?: string;
              encoding?: string;
              sha?: string;
            };
            sourceSha = fileJson.sha || '';
            if (fileJson.encoding === 'base64' && fileJson.content) {
              yamlContent = Buffer.from(fileJson.content.replace(/\n/g, ''), 'base64').toString('utf8');
            }
          }
        } catch {
          // Keep metadata from workflow listing if YAML fetch fails
        }

        const inspected = inspectGitHubWorkflowYaml({
          filePath: wf.path,
          yamlContent: yamlContent || `name: ${wf.name}\non: [push]\n`,
          repoVisibility,
        });

        const proposedTarget =
          repoVisibility === 'public'
            ? 'GitHub Free Standard Runners (Keep Hosted)'
            : 'College 3x3 Mini-PC (Dedicated Runner)';
        const migrationStatus = repoVisibility === 'public' ? 'keep_github_free' : 'pilot_ready';

        await prisma.gitHubWorkflowCatalogueItem.upsert({
          where: {
            repoFullName_workflowPath: {
              repoFullName: fullName,
              workflowPath: wf.path,
            },
          },
          update: {
            connectorId: connector.id,
            repoVisibility,
            workflowName: wf.name || inspected.workflowName,
            branch: connector.branch,
            sourceSha,
            htmlUrl: wf.html_url || `https://github.com/${fullName}/blob/${connector.branch}/${wf.path}`,
            triggersJson: JSON.stringify(inspected.triggers),
            runnerLabelsJson: JSON.stringify(inspected.runnerLabels),
            jobsJson: JSON.stringify(inspected.jobs),
            externalDestsJson: JSON.stringify(inspected.externalDestinations),
            hasUntrustedPrTrigger: inspected.hasUntrustedPrTrigger,
            criticality: inspected.criticality,
            affectedCapability: inspected.affectedCapability,
            billingTier: inspected.billingTier,
            plainPurpose: redactOperationalEvidence(inspected.plainPurpose),
            purposeIsInferred: inspected.purposeIsInferred,
            proposedTarget,
            migrationStatus,
            lastSyncedAt: new Date(),
          },
          create: {
            connectorId: connector.id,
            repoFullName: fullName,
            repoVisibility,
            workflowPath: wf.path,
            workflowName: wf.name || inspected.workflowName,
            branch: connector.branch,
            sourceSha,
            htmlUrl: wf.html_url || `https://github.com/${fullName}/blob/${connector.branch}/${wf.path}`,
            triggersJson: JSON.stringify(inspected.triggers),
            runnerLabelsJson: JSON.stringify(inspected.runnerLabels),
            jobsJson: JSON.stringify(inspected.jobs),
            externalDestsJson: JSON.stringify(inspected.externalDestinations),
            hasUntrustedPrTrigger: inspected.hasUntrustedPrTrigger,
            criticality: inspected.criticality,
            affectedCapability: inspected.affectedCapability,
            billingTier: inspected.billingTier,
            plainPurpose: redactOperationalEvidence(inspected.plainPurpose),
            purposeIsInferred: inspected.purposeIsInferred,
            proposedTarget,
            migrationStatus,
            lastSyncedAt: new Date(),
          },
        });
        syncedWorkflows += 1;
      }
    }
  } catch {
    // Non-fatal: continue to runs check
  }

  // 2. Pull recent workflow runs (`/actions/runs?per_page=25`)
  try {
    const runsRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(connector.owner)}/${encodeURIComponent(connector.repo)}/actions/runs?per_page=25`,
      { headers, signal: AbortSignal.timeout(10_000) }
    );
    if (runsRes.ok) {
      const runsData = (await runsRes.json()) as {
        workflow_runs?: Array<{
          id: number;
          name?: string | null;
          path?: string | null;
          run_number?: number;
          status?: string | null;
          conclusion?: string | null;
          head_sha?: string | null;
          html_url?: string | null;
          created_at?: string | null;
          updated_at?: string | null;
          run_started_at?: string | null;
          display_title?: string | null;
        }>;
      };

      const liveRuns = runsData.workflow_runs || [];
      if (liveRuns.length > 0) {
        // Remove synthetic baseline sample runs for this specific repo once real live runs arrive
        await prisma.gitHubWorkflowRunRecord.deleteMany({
          where: { repoFullName: fullName, isFixtureSample: true },
        });
      }

      for (const r of liveRuns) {
        const startMs = Date.parse(r.run_started_at || r.created_at || '');
        const endMs = Date.parse(r.updated_at || r.created_at || '');
        const durationSeconds =
          Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
            ? Math.round((endMs - startMs) / 1000)
            : null;

        const safeNote = redactOperationalEvidence(r.display_title || '');
        const wfPath = r.path || `.github/workflows/${(r.name || 'workflow').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.yml`;

        await prisma.gitHubWorkflowRunRecord.upsert({
          where: {
            repoFullName_externalRunId: {
              repoFullName: fullName,
              externalRunId: String(r.id),
            },
          },
          update: {
            repoVisibility,
            workflowPath: wfPath,
            workflowName: r.name || 'Workflow',
            jobName: r.name || 'default',
            runNumber: r.run_number || 1,
            status: r.status || 'completed',
            conclusion: r.conclusion || null,
            durationSeconds,
            logsAvailable: true,
            annotationText: safeNote,
            headSha: (r.head_sha || '').slice(0, 12),
            htmlUrl: r.html_url || `https://github.com/${fullName}/actions/runs/${r.id}`,
            isFixtureSample: false,
          },
          create: {
            externalRunId: String(r.id),
            repoFullName: fullName,
            repoVisibility,
            workflowPath: wfPath,
            workflowName: r.name || 'Workflow',
            jobName: r.name || 'default',
            runNumber: r.run_number || 1,
            status: r.status || 'completed',
            conclusion: r.conclusion || null,
            runnerLabelsJson: JSON.stringify(['ubuntu-latest']),
            durationSeconds,
            logsAvailable: true,
            annotationText: safeNote,
            headSha: (r.head_sha || '').slice(0, 12),
            htmlUrl: r.html_url || `https://github.com/${fullName}/actions/runs/${r.id}`,
            isFixtureSample: false,
            runCreatedAt: r.created_at ? new Date(r.created_at) : new Date(),
          },
        });
        syncedRuns += 1;
      }
    }
  } catch {
    // Non-fatal
  }

  return {
    syncedWorkflows,
    syncedRuns,
    summary: `Synced ${syncedWorkflows} workflow(s) and ${syncedRuns} run(s) from ${fullName} ($0 LLM tokens).`,
  };
}

export async function syncAllConnectedActionsOperations(
  prisma: PrismaClient
): Promise<{ syncedRepos: number; syncedWorkflows: number; syncedRuns: number; summary: string }> {
  await ensureGitHubDevOpsBaselineSeeded(prisma);
  const connectors = await prisma.gitHubRepoConnector.findMany({ where: { enabled: true } });
  let syncedWorkflows = 0;
  let syncedRuns = 0;

  for (const c of connectors) {
    const res = await syncConnectorActionsOperations(prisma, c.id);
    syncedWorkflows += res.syncedWorkflows;
    syncedRuns += res.syncedRuns;
  }

  return {
    syncedRepos: connectors.length,
    syncedWorkflows,
    syncedRuns,
    summary:
      connectors.length === 0
        ? 'No live repository connectors linked yet — showing baseline portfolio snapshot. Link any repo in Auto-Mirror & Setup to pull live Actions runs automatically ($0 tokens).'
        : `Refreshed GitHub Actions across ${connectors.length} connected repo(s): ${syncedWorkflows} workflows, ${syncedRuns} runs ($0 LLM tokens).`,
  };
}

export async function getGitHubDevOpsOverview(
  prisma: PrismaClient
): Promise<GitHubDevOpsOverviewDto> {
  await ensureGitHubDevOpsBaselineSeeded(prisma);

  const [catRows, runRows, runnerRows, policyRow, syncedConnectorsCount] = await Promise.all([
    prisma.gitHubWorkflowCatalogueItem.findMany({
      orderBy: [{ repoVisibility: 'asc' }, { repoFullName: 'asc' }, { workflowName: 'asc' }],
    }),
    prisma.gitHubWorkflowRunRecord.findMany({
      orderBy: { runCreatedAt: 'desc' },
      take: 500,
    }),
    prisma.selfHostedRunnerProfile.findMany({
      orderBy: { createdAt: 'asc' },
    }),
    prisma.gitHubBillingPolicyState.findUnique({ where: { id: 'default' } }),
    prisma.gitHubRepoConnector.count({ where: { enabled: true } }),
  ]);

  const catalogue: WorkflowCatalogueDto[] = catRows.map((c) => ({
    id: c.id,
    connectorId: c.connectorId,
    repoFullName: c.repoFullName,
    repoVisibility: (c.repoVisibility as WorkflowCatalogueDto['repoVisibility']) || 'private',
    workflowPath: c.workflowPath,
    workflowName: c.workflowName,
    branch: c.branch,
    sourceSha: c.sourceSha,
    htmlUrl: c.htmlUrl,
    triggers: safeJsonParse<string[]>(c.triggersJson, []),
    runnerLabels: safeJsonParse<string[]>(c.runnerLabelsJson, []),
    jobs: safeJsonParse<InspectedWorkflowMetadata['jobs']>(c.jobsJson, []),
    externalDestinations: safeJsonParse<string[]>(c.externalDestsJson, []),
    hasUntrustedPrTrigger: c.hasUntrustedPrTrigger,
    criticality: (c.criticality as WorkflowCatalogueDto['criticality']) || 'important',
    affectedCapability: c.affectedCapability,
    billingTier: (c.billingTier as WorkflowCatalogueDto['billingTier']) || 'metered_private',
    plainPurpose: c.plainPurpose,
    purposeIsInferred: c.purposeIsInferred,
    displayedGrossUsd: c.displayedGrossUsd ?? null,
    proposedTarget: c.proposedTarget,
    migrationStatus: c.migrationStatus,
    lastSyncedAt: c.lastSyncedAt.toISOString(),
  }));

  const catalogueByKey: Record<string, Partial<InspectedWorkflowMetadata>> = {};
  for (const c of catalogue) {
    catalogueByKey[`${c.repoFullName}::${c.workflowPath}`] = {
      workflowName: c.workflowName,
      criticality: c.criticality,
      affectedCapability: c.affectedCapability,
      billingTier: c.billingTier,
      plainPurpose: c.plainPurpose,
      purposeIsInferred: c.purposeIsInferred,
    };
  }

  const normalizedRuns: RawWorkflowRunInput[] = runRows.map((r) => ({
    id: r.id,
    repoFullName: r.repoFullName,
    repoVisibility: (r.repoVisibility as RawWorkflowRunInput['repoVisibility']) || 'private',
    workflowPath: r.workflowPath,
    workflowName: r.workflowName,
    jobName: r.jobName,
    runNumber: r.runNumber,
    status: (r.status as RawWorkflowRunInput['status']) || 'completed',
    conclusion: (r.conclusion as RawWorkflowRunInput['conclusion']) ?? null,
    runnerLabels: safeJsonParse<string[]>(r.runnerLabelsJson, ['ubuntu-latest']),
    durationSeconds: r.durationSeconds,
    logsAvailable: r.logsAvailable,
    annotationText: r.annotationText,
    headSha: r.headSha,
    htmlUrl: r.htmlUrl,
    createdAt: r.runCreatedAt.toISOString(),
  }));

  const incidents = consolidateWorkflowIncidents(normalizedRuns, catalogueByKey);

  const runners: RunnerHostProfile[] = runnerRows.map((r) => ({
    id: r.id,
    name: r.name,
    hostKind: (r.hostKind as RunnerHostProfile['hostKind']) || 'mini_pc',
    os: (r.os as RunnerHostProfile['os']) || 'linux',
    arch: (r.arch as RunnerHostProfile['arch']) || 'x64',
    ramGb: r.ramGb,
    cpuCores: r.cpuCores,
    hasGpu: r.hasGpu,
    sharedWithProductionApp: r.sharedWithProductionApp,
    isolationMode: (r.isolationMode as RunnerHostProfile['isolationMode']) || 'dedicated_host',
    repoAllowlist: safeJsonParse<string[]>(r.repoAllowlistJson, ['*']),
    labels: safeJsonParse<string[]>(r.labelsJson, ['self-hosted', r.os, r.arch]),
    status: (r.status as RunnerHostProfile['status']) || 'online',
    maxConcurrentJobs: r.maxConcurrentJobs,
    notes: r.notes,
  }));

  const statement: BillingStatementSnapshot = {
    planName: policyRow?.planName || 'GitHub Pro ($48/yr)',
    monthlyIncludedUsd: policyRow?.monthlyIncludedUsd ?? 18.0,
    confirmedGrossUsd: policyRow?.confirmedGrossUsd ?? 34.64,
    confirmedDiscountsUsd: policyRow?.confirmedDiscountsUsd ?? 34.64,
    confirmedBillableUsd: policyRow?.confirmedBillableUsd ?? 0.0,
    actionsStorageUsedGb: policyRow?.actionsStorageUsedGb ?? 0.2,
    actionsStorageIncludedGb: policyRow?.actionsStorageIncludedGb ?? 2.0,
    statementMonth: policyRow?.statementMonth || '2026-11',
    resetDateIso: policyRow?.resetDateIso || '2026-12-01',
    zeroExtraHostedSpend: policyRow?.zeroExtraHostedSpend ?? true,
    sourceNote: policyRow?.sourceNote || 'GitHub Pro Billing Snapshot',
  };

  // Group repo cost rows from catalogue + runs
  const repoMap = new Map<
    string,
    {
      repoFullName: string;
      visibility: 'public' | 'private' | 'unknown';
      purposeSummary: string;
      displayedGrossUsd: number | null;
      usesSelfHosted: boolean;
      observedRunsCount: number;
      failedRunsCount: number;
      selfHostedDurationSeconds: number;
    }
  >();

  for (const c of catalogue) {
    const existing = repoMap.get(c.repoFullName);
    const usesSelfHosted = c.runnerLabels.some((l) => l.toLowerCase().includes('self-hosted'));
    if (!existing) {
      repoMap.set(c.repoFullName, {
        repoFullName: c.repoFullName,
        visibility: c.repoVisibility,
        purposeSummary: c.workflowName,
        displayedGrossUsd: c.displayedGrossUsd,
        usesSelfHosted,
        observedRunsCount: 0,
        failedRunsCount: 0,
        selfHostedDurationSeconds: 0,
      });
    } else {
      existing.purposeSummary = `${existing.purposeSummary}; ${c.workflowName}`;
      if (c.displayedGrossUsd !== null) {
        existing.displayedGrossUsd = (existing.displayedGrossUsd ?? 0) + c.displayedGrossUsd;
      }
      if (usesSelfHosted) existing.usesSelfHosted = true;
    }
  }

  for (const r of normalizedRuns) {
    const entry = repoMap.get(r.repoFullName);
    if (!entry) continue;
    entry.observedRunsCount += 1;
    if (r.conclusion && r.conclusion !== 'success' && r.conclusion !== 'skipped') {
      entry.failedRunsCount += 1;
    }
    if (r.runnerLabels.some((l) => l.toLowerCase().includes('self-hosted'))) {
      entry.selfHostedDurationSeconds += r.durationSeconds ?? 0;
    }
  }

  const costReport = computeActionsCostReport({
    statement,
    repoRows: Array.from(repoMap.values()),
  });

  return {
    incidents,
    catalogue,
    runners,
    costReport,
    syncedConnectorsCount,
    lastRefreshedAt: new Date().toISOString(),
  };
}

export async function upsertSelfHostedRunnerProfile(
  prisma: PrismaClient,
  input: {
    id?: string;
    name: string;
    hostKind?: RunnerHostProfile['hostKind'];
    os?: RunnerHostProfile['os'];
    arch?: RunnerHostProfile['arch'];
    ramGb?: number;
    cpuCores?: number;
    hasGpu?: boolean;
    sharedWithProductionApp?: boolean;
    isolationMode?: RunnerHostProfile['isolationMode'];
    repoAllowlist?: string[];
    labels?: string[];
    status?: RunnerHostProfile['status'];
    maxConcurrentJobs?: number;
    notes?: string;
  }
): Promise<RunnerHostProfile> {
  await ensureGitHubDevOpsBaselineSeeded(prisma);
  const cleanName = redactOperationalEvidence(input.name.trim()).slice(0, 120);
  if (!cleanName) throw new Error('Runner name is required.');

  const os = input.os || 'linux';
  const arch = input.arch || 'x64';
  const labels =
    input.labels && input.labels.length > 0
      ? input.labels.map((l) => l.trim()).filter(Boolean)
      : ['self-hosted', os, arch, `folio-${(input.hostKind || 'mini_pc').replace(/_/g, '-')}`];
  const allowlist =
    input.repoAllowlist && input.repoAllowlist.length > 0
      ? input.repoAllowlist.map((r) => r.trim()).filter(Boolean)
      : ['*'];

  const data = {
    name: cleanName,
    hostKind: input.hostKind || 'mini_pc',
    os,
    arch,
    ramGb: Math.max(1, Math.min(1024, Number(input.ramGb) || 16)),
    cpuCores: Math.max(1, Math.min(256, Number(input.cpuCores) || 4)),
    hasGpu: Boolean(input.hasGpu),
    sharedWithProductionApp: Boolean(input.sharedWithProductionApp),
    isolationMode: input.isolationMode || 'dedicated_host',
    repoAllowlistJson: JSON.stringify(allowlist),
    labelsJson: JSON.stringify(labels),
    status: input.status || 'online',
    maxConcurrentJobs: Math.max(1, Math.min(16, Number(input.maxConcurrentJobs) || 1)),
    notes: redactOperationalEvidence(input.notes || '').slice(0, 400),
  };

  const row = input.id
    ? await prisma.selfHostedRunnerProfile.upsert({
        where: { id: input.id },
        update: data,
        create: { id: input.id, workspaceId: 'default', ...data },
      })
    : await prisma.selfHostedRunnerProfile.create({
        data: { workspaceId: 'default', ...data },
      });

  return {
    id: row.id,
    name: row.name,
    hostKind: row.hostKind as RunnerHostProfile['hostKind'],
    os: row.os as RunnerHostProfile['os'],
    arch: row.arch as RunnerHostProfile['arch'],
    ramGb: row.ramGb,
    cpuCores: row.cpuCores,
    hasGpu: row.hasGpu,
    sharedWithProductionApp: row.sharedWithProductionApp,
    isolationMode: row.isolationMode as RunnerHostProfile['isolationMode'],
    repoAllowlist: safeJsonParse<string[]>(row.repoAllowlistJson, ['*']),
    labels: safeJsonParse<string[]>(row.labelsJson, labels),
    status: row.status as RunnerHostProfile['status'],
    maxConcurrentJobs: row.maxConcurrentJobs,
    notes: row.notes,
  };
}

export async function deleteSelfHostedRunnerProfile(
  prisma: PrismaClient,
  id: string
): Promise<boolean> {
  const res = await prisma.selfHostedRunnerProfile.deleteMany({ where: { id } });
  return res.count > 0;
}

export async function evaluatePilotRoutingPlan(
  prisma: PrismaClient,
  input: { workflowCatalogueId: string; runnerId: string }
): Promise<{
  workflow: WorkflowCatalogueDto;
  runner: RunnerHostProfile;
  plan: RunnerRoutingPlanResult;
}> {
  await ensureGitHubDevOpsBaselineSeeded(prisma);
  const [wfRow, runnerRow] = await Promise.all([
    prisma.gitHubWorkflowCatalogueItem.findUnique({ where: { id: input.workflowCatalogueId } }),
    prisma.selfHostedRunnerProfile.findUnique({ where: { id: input.runnerId } }),
  ]);

  if (!wfRow) throw new Error('Workflow catalogue entry not found.');
  if (!runnerRow) throw new Error('Self-hosted runner profile not found.');

  const jobs = safeJsonParse<InspectedWorkflowMetadata['jobs']>(wfRow.jobsJson, []);
  const primaryJob = jobs[0] || {
    jobId: 'validate',
    jobName: wfRow.workflowName,
    runsOn: safeJsonParse<string[]>(wfRow.runnerLabelsJson, ['ubuntu-latest']),
    timeoutMinutes: 20,
    stepsCount: 1,
    externalDestinations: [],
  };

  const triggers = safeJsonParse<string[]>(wfRow.triggersJson, ['push']);
  const lowerCombined = `${wfRow.workflowName} ${wfRow.plainPurpose}`.toLowerCase();
  const heavyBuildOrUiTest =
    lowerCombined.includes('ui') ||
    lowerCombined.includes('gate') ||
    lowerCombined.includes('build') ||
    lowerCombined.includes('playwright') ||
    lowerCombined.includes('package');
  const requiresGpu = lowerCombined.includes('gpu') || lowerCombined.includes('cuda');
  const isProductionRelease =
    triggers.includes('release') && lowerCombined.includes('nexus');

  const runner: RunnerHostProfile = {
    id: runnerRow.id,
    name: runnerRow.name,
    hostKind: runnerRow.hostKind as RunnerHostProfile['hostKind'],
    os: runnerRow.os as RunnerHostProfile['os'],
    arch: runnerRow.arch as RunnerHostProfile['arch'],
    ramGb: runnerRow.ramGb,
    cpuCores: runnerRow.cpuCores,
    hasGpu: runnerRow.hasGpu,
    sharedWithProductionApp: runnerRow.sharedWithProductionApp,
    isolationMode: runnerRow.isolationMode as RunnerHostProfile['isolationMode'],
    repoAllowlist: safeJsonParse<string[]>(runnerRow.repoAllowlistJson, ['*']),
    labels: safeJsonParse<string[]>(runnerRow.labelsJson, ['self-hosted']),
    status: runnerRow.status as RunnerHostProfile['status'],
    maxConcurrentJobs: runnerRow.maxConcurrentJobs,
    notes: runnerRow.notes,
  };

  const plan = planSelfHostedRunnerRouting(
    {
      repoFullName: wfRow.repoFullName,
      repoVisibility: (wfRow.repoVisibility as 'public' | 'private' | 'unknown') || 'private',
      workflowName: wfRow.workflowName,
      workflowPath: wfRow.workflowPath,
      jobId: primaryJob.jobId,
      currentRunsOn: primaryJob.runsOn.length > 0 ? primaryJob.runsOn : ['ubuntu-latest'],
      triggers,
      requiresGpu,
      heavyBuildOrUiTest,
      isProductionRelease,
    },
    runner
  );

  const workflow: WorkflowCatalogueDto = {
    id: wfRow.id,
    connectorId: wfRow.connectorId,
    repoFullName: wfRow.repoFullName,
    repoVisibility: (wfRow.repoVisibility as WorkflowCatalogueDto['repoVisibility']) || 'private',
    workflowPath: wfRow.workflowPath,
    workflowName: wfRow.workflowName,
    branch: wfRow.branch,
    sourceSha: wfRow.sourceSha,
    htmlUrl: wfRow.htmlUrl,
    triggers,
    runnerLabels: safeJsonParse<string[]>(wfRow.runnerLabelsJson, []),
    jobs,
    externalDestinations: safeJsonParse<string[]>(wfRow.externalDestsJson, []),
    hasUntrustedPrTrigger: wfRow.hasUntrustedPrTrigger,
    criticality: (wfRow.criticality as WorkflowCatalogueDto['criticality']) || 'important',
    affectedCapability: wfRow.affectedCapability,
    billingTier: (wfRow.billingTier as WorkflowCatalogueDto['billingTier']) || 'metered_private',
    plainPurpose: wfRow.plainPurpose,
    purposeIsInferred: wfRow.purposeIsInferred,
    displayedGrossUsd: wfRow.displayedGrossUsd ?? null,
    proposedTarget: wfRow.proposedTarget,
    migrationStatus: wfRow.migrationStatus,
    lastSyncedAt: wfRow.lastSyncedAt.toISOString(),
  };

  return { workflow, runner, plan };
}

export async function updateGitHubBillingPolicy(
  prisma: PrismaClient,
  patch: Partial<{
    monthlyIncludedUsd: number;
    confirmedGrossUsd: number;
    confirmedDiscountsUsd: number;
    confirmedBillableUsd: number;
    zeroExtraHostedSpend: boolean;
    resetDateIso: string;
    sourceNote: string;
  }>
): Promise<BillingStatementSnapshot> {
  await ensureGitHubDevOpsBaselineSeeded(prisma);
  const updated = await prisma.gitHubBillingPolicyState.update({
    where: { id: 'default' },
    data: {
      ...(patch.monthlyIncludedUsd !== undefined
        ? { monthlyIncludedUsd: Math.max(0, Number(patch.monthlyIncludedUsd)) }
        : {}),
      ...(patch.confirmedGrossUsd !== undefined
        ? { confirmedGrossUsd: Math.max(0, Number(patch.confirmedGrossUsd)) }
        : {}),
      ...(patch.confirmedDiscountsUsd !== undefined
        ? { confirmedDiscountsUsd: Math.max(0, Number(patch.confirmedDiscountsUsd)) }
        : {}),
      ...(patch.confirmedBillableUsd !== undefined
        ? { confirmedBillableUsd: Math.max(0, Number(patch.confirmedBillableUsd)) }
        : {}),
      ...(patch.zeroExtraHostedSpend !== undefined
        ? { zeroExtraHostedSpend: Boolean(patch.zeroExtraHostedSpend) }
        : {}),
      ...(patch.resetDateIso ? { resetDateIso: String(patch.resetDateIso).slice(0, 32) } : {}),
      ...(patch.sourceNote
        ? { sourceNote: redactOperationalEvidence(patch.sourceNote).slice(0, 280) }
        : {}),
    },
  });

  return {
    planName: updated.planName,
    monthlyIncludedUsd: updated.monthlyIncludedUsd,
    confirmedGrossUsd: updated.confirmedGrossUsd,
    confirmedDiscountsUsd: updated.confirmedDiscountsUsd,
    confirmedBillableUsd: updated.confirmedBillableUsd,
    actionsStorageUsedGb: updated.actionsStorageUsedGb,
    actionsStorageIncludedGb: updated.actionsStorageIncludedGb,
    statementMonth: updated.statementMonth,
    resetDateIso: updated.resetDateIso,
    zeroExtraHostedSpend: updated.zeroExtraHostedSpend,
    sourceNote: updated.sourceNote,
  };
}
