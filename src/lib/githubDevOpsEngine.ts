/**
 * Phase 1 & Phase 2 GitHub Development Operations & Self-Hosted Runner Engine
 *
 * Pure deterministic logic ($0.00 LLM token cost):
 * - Phase 1 (T01): Workflow YAML inspection, trigger/runner/external-service extraction,
 *   criticality, billing tier, and grounded plain-language purpose (marking inferred copy).
 * - Phase 1 (T02, T03, T17, T18): Secret redaction, plain-language failure root-cause
 *   classification (distinguishing billing quota, offline runner, missing logs, external API,
 *   cancellation, and real code regressions), 7-question incident cards, and alert deduplication.
 * - Phase 1 (T11, T12): Honest cost & allowance attribution separating confirmed statement
 *   numbers from public free usage and counterfactual self-hosted estimates.
 * - Phase 2 (T06, T08, T09, T10): Dry-run self-hosted runner compatibility & security planner
 *   (blocking public/fork repos on private persistent runners, OS/arch/GPU mismatches, and
 *   shared 4GB Hetzner VPS overload) + reviewable pilot YAML diff & official runner setup script.
 */

export type WorkflowCriticality = 'critical' | 'important' | 'informational';

export type WorkflowBillingTier =
  | 'free_public'
  | 'self_hosted'
  | 'metered_private'
  | 'external_api'
  | 'unknown';

export type FailureRootCauseCategory =
  | 'billing_quota'
  | 'runner_offline'
  | 'missing_logs'
  | 'external_dependency'
  | 'cancelled'
  | 'code_regression'
  | 'healthy';

export interface InspectedWorkflowMetadata {
  workflowName: string;
  triggers: string[];
  hasUntrustedPrTrigger: boolean;
  jobs: Array<{
    jobId: string;
    jobName: string;
    runsOn: string[];
    timeoutMinutes: number | null;
    stepsCount: number;
    externalDestinations: string[];
  }>;
  runnerLabels: string[];
  externalDestinations: string[];
  criticality: WorkflowCriticality;
  affectedCapability: string;
  billingTier: WorkflowBillingTier;
  plainPurpose: string;
  purposeIsInferred: boolean;
}

export interface RawWorkflowRunInput {
  id: string;
  repoFullName: string;
  repoVisibility: 'public' | 'private' | 'unknown';
  workflowPath: string;
  workflowName: string;
  jobName: string;
  runNumber: number;
  status: 'completed' | 'in_progress' | 'queued' | 'waiting';
  conclusion:
    | 'success'
    | 'failure'
    | 'cancelled'
    | 'skipped'
    | 'timed_out'
    | 'action_required'
    | 'startup_failure'
    | null;
  runnerLabels: string[];
  durationSeconds: number | null;
  logsAvailable: boolean;
  annotationText: string;
  headSha: string;
  htmlUrl: string;
  createdAt: string;
}

export interface SevenQuestionExplanation {
  whatIsThisTask: string;
  whyDoesItExist: string;
  whatFailed: string;
  doesSoftwareStopWorking: string;
  whatIsAffected: string;
  isItCostingMoney: string;
  whatCanBeDoneAndByWhom: string;
}

export interface ConsolidatedOperationalIncident {
  incidentKey: string;
  repoFullName: string;
  workflowPath: string;
  workflowName: string;
  jobName: string;
  causeCategory: FailureRootCauseCategory;
  causeLabel: string;
  state: 'open' | 'queued_blocked' | 'reconciled';
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastSuccessAt: string | null;
  latestHeadSha: string;
  evidenceLinks: Array<{ runNumber: number; htmlUrl: string; createdAt: string; headSha: string }>;
  questions: SevenQuestionExplanation;
}

export interface RunnerHostProfile {
  id: string;
  name: string;
  hostKind: 'mini_pc' | 'desktop' | 'hetzner_vps' | 'other';
  os: 'linux' | 'windows' | 'macos';
  arch: 'x64' | 'arm64';
  ramGb: number;
  cpuCores: number;
  hasGpu: boolean;
  sharedWithProductionApp: boolean;
  isolationMode: 'dedicated_host' | 'isolated_vm' | 'isolated_container' | 'shared_host';
  repoAllowlist: string[]; // ['*'] or ['KennyG1990/Deckwright', ...]
  labels: string[];
  status: 'online' | 'offline' | 'busy' | 'paused';
  maxConcurrentJobs: number;
  notes: string;
}

export interface CandidateWorkflowForRouting {
  repoFullName: string;
  repoVisibility: 'public' | 'private' | 'unknown';
  workflowName: string;
  workflowPath: string;
  jobId: string;
  currentRunsOn: string[];
  triggers: string[];
  requiresGpu?: boolean;
  heavyBuildOrUiTest?: boolean;
  isProductionRelease?: boolean;
}

export interface RunnerRoutingPlanResult {
  compatible: boolean;
  status: 'ready_for_pilot' | 'queued_runner_offline' | 'blocked_by_policy';
  blockingReasons: string[];
  warnings: string[];
  recommendedLabels: string[];
  paidFallbackAllowed: false;
  pilotYamlSnippet: string;
  rollbackYamlSnippet: string;
  runnerSetupScript: string;
}

export interface BillingStatementSnapshot {
  planName: string;
  monthlyIncludedUsd: number;
  confirmedGrossUsd: number;
  confirmedDiscountsUsd: number;
  confirmedBillableUsd: number;
  actionsStorageUsedGb: number;
  actionsStorageIncludedGb: number;
  statementMonth: string;
  resetDateIso: string;
  zeroExtraHostedSpend: boolean;
  sourceNote: string;
}

export interface RepoUsageSummaryRow {
  repoFullName: string;
  visibility: 'public' | 'private' | 'unknown';
  purposeSummary: string;
  displayedGrossUsd: number | null;
  billingClassification: 'free_public_runner' | 'covered_by_pro_allowance' | 'self_hosted_zero_rate' | 'unknown';
  observedRunsCount: number;
  failedRunsCount: number;
  counterfactualSelfHostedAvoidedUsd: number;
}

export interface ActionsCostReport {
  statement: BillingStatementSnapshot;
  allowanceRemainingUsd: number;
  privateMeteredGrossEstimateUsd: number;
  publicFreeGrossUsd: number;
  counterfactualAvoidedSpendUsd: number;
  budgetPolicyStatus: 'enforced_zero_extra_spend' | 'custom_spend_authorized';
  repos: RepoUsageSummaryRow[];
  disclaimer: string;
}

// ---------------------------------------------------------------------------
// 1. Secret Redaction (T17)
// ---------------------------------------------------------------------------

const SECRET_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9_]{16,255}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,255}\b/g,
  /\bwhsec_[A-Za-z0-9_=-]{12,255}\b/g,
  /\bsk-or-v1-[A-Za-z0-9]{16,255}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,255}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,60}\b/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,500}/gi,
  /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+/gi,
];

/**
 * Redacts credentials, tokens, webhook URLs, and optional known vault values
 * before storage, UI rendering, or agent summarization (T17).
 */
export function redactOperationalEvidence(input: string, extraSecrets: string[] = []): string {
  let out = String(input || '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED_SECRET]');
  }
  const cleanExtras = extraSecrets
    .map((s) => s.trim())
    .filter((s) => s.length >= 5)
    .sort((a, b) => b.length - a.length);
  for (const secret of cleanExtras) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Workflow YAML Inspector (T01)
// ---------------------------------------------------------------------------

function detectExternalDestinations(yaml: string): string[] {
  const found = new Set<string>();
  const lower = yaml.toLowerCase();
  if (lower.includes('discord')) found.add('Discord');
  if (lower.includes('nexusmods') || lower.includes('nexus_')) found.add('Nexus Mods');
  if (lower.includes('openrouter')) found.add('OpenRouter API');
  if (lower.includes('openai')) found.add('OpenAI API');
  if (lower.includes('hetzner') || lower.includes('sslip.io')) found.add('Hetzner Host');
  if (lower.includes('npm publish') || lower.includes('vsce') || lower.includes('web-ext')) {
    found.add('Extension / Package Registry');
  }
  return Array.from(found);
}

/**
 * Inspects a GitHub Actions `.yml` workflow file deterministically to populate
 * the Phase 1 Account-Wide Workflow Catalogue (T01).
 */
export function inspectGitHubWorkflowYaml(input: {
  filePath: string;
  yamlContent: string;
  repoVisibility: 'public' | 'private' | 'unknown';
}): InspectedWorkflowMetadata {
  const raw = String(input.yamlContent || '').replace(/\r\n/g, '\n');
  const lines = raw.split('\n');

  let workflowName = '';
  let explicitDescription = '';
  const triggers = new Set<string>();
  const jobs: InspectedWorkflowMetadata['jobs'] = [];

  // Extract top-level comment if author documented purpose explicitly
  const topComments: string[] = [];
  for (const l of lines.slice(0, 8)) {
    const t = l.trim();
    if (t.startsWith('#')) {
      const cleaned = t.replace(/^#+\s*/, '').trim();
      if (cleaned) topComments.push(cleaned);
    } else if (t.length > 0) {
      break;
    }
  }
  if (topComments.length > 0) {
    explicitDescription = topComments.join(' ').slice(0, 220);
  }

  let topSection: 'none' | 'on' | 'jobs' = 'none';
  let currentJob: InspectedWorkflowMetadata['jobs'][number] | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;

    if (indent === 0) {
      currentJob = null;
      if (trimmed.startsWith('name:')) {
        workflowName = trimmed.slice(5).trim().replace(/^['"]|['"]$/g, '');
        topSection = 'none';
        continue;
      }
      if (trimmed.startsWith('on:') || trimmed.startsWith('"on":')) {
        const rest = trimmed.replace(/^"?on"?:\s*/, '').trim();
        if (rest.startsWith('[') && rest.endsWith(']')) {
          rest
            .slice(1, -1)
            .split(',')
            .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
            .filter(Boolean)
            .forEach((ev) => triggers.add(ev));
          topSection = 'none';
        } else if (rest) {
          triggers.add(rest.replace(/^['"]|['"]$/g, ''));
          topSection = 'none';
        } else {
          topSection = 'on';
        }
        continue;
      }
      if (trimmed === 'jobs:') {
        topSection = 'jobs';
        continue;
      }
      topSection = 'none';
      continue;
    }

    if (topSection === 'on' && indent === 2) {
      const ev = trimmed.replace(/:.*$/, '').replace(/^-\s*/, '').trim().replace(/^['"]|['"]$/g, '');
      if (ev && /^[a-z_]+$/i.test(ev)) {
        triggers.add(ev);
      }
      continue;
    }

    if (topSection === 'jobs') {
      if (indent === 2 && trimmed.endsWith(':') && !trimmed.startsWith('-')) {
        const jobId = trimmed.slice(0, -1).trim();
        currentJob = {
          jobId,
          jobName: jobId,
          runsOn: [],
          timeoutMinutes: null,
          stepsCount: 0,
          externalDestinations: [],
        };
        jobs.push(currentJob);
        continue;
      }

      if (currentJob && indent === 4) {
        if (trimmed.startsWith('name:')) {
          currentJob.jobName = trimmed.slice(5).trim().replace(/^['"]|['"]$/g, '') || currentJob.jobId;
        } else if (trimmed.startsWith('runs-on:')) {
          const ro = trimmed.slice('runs-on:'.length).trim();
          if (ro.startsWith('[') && ro.endsWith(']')) {
            currentJob.runsOn = ro
              .slice(1, -1)
              .split(',')
              .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
              .filter(Boolean);
          } else if (ro) {
            currentJob.runsOn = [ro.replace(/^['"]|['"]$/g, '')];
          }
        } else if (trimmed.startsWith('timeout-minutes:')) {
          const n = Number.parseInt(trimmed.slice('timeout-minutes:'.length).trim(), 10);
          if (Number.isFinite(n) && n > 0) currentJob.timeoutMinutes = n;
        }
      }

      if (currentJob && indent >= 6 && trimmed.startsWith('- ')) {
        currentJob.stepsCount += 1;
      }
    }
  }

  const fallbackName =
    input.filePath
      .split('/')
      .pop()
      ?.replace(/\.(ya?ml)$/i, '') || 'Workflow';
  const finalName = workflowName || fallbackName;
  const allRunnerLabels = Array.from(new Set(jobs.flatMap((j) => j.runsOn)));
  const externalDestinations = detectExternalDestinations(raw);
  for (const j of jobs) {
    j.externalDestinations = externalDestinations;
  }

  const triggerList = Array.from(triggers);
  const hasUntrustedPrTrigger =
    triggerList.includes('pull_request_target') ||
    (input.repoVisibility === 'public' && triggerList.includes('pull_request'));

  // Determine billing tier
  const usesSelfHosted = allRunnerLabels.some((l) => l.toLowerCase().includes('self-hosted'));
  let billingTier: WorkflowBillingTier = 'unknown';
  if (usesSelfHosted) {
    billingTier = externalDestinations.some((d) => d.includes('API')) ? 'external_api' : 'self_hosted';
  } else if (input.repoVisibility === 'public') {
    billingTier = 'free_public';
  } else if (input.repoVisibility === 'private') {
    billingTier = 'metered_private';
  }

  // Determine criticality & affected capability
  const lowerCombined = `${finalName} ${input.filePath} ${raw}`.toLowerCase();
  let criticality: WorkflowCriticality = 'important';
  let affectedCapability = 'Automated repository verification';

  if (
    lowerCombined.includes('release') ||
    lowerCombined.includes('deploy') ||
    lowerCombined.includes('gate') ||
    lowerCombined.includes('build')
  ) {
    criticality = 'critical';
    affectedCapability = lowerCombined.includes('release')
      ? 'Release packaging & distribution'
      : 'Merge & deployment quality gates';
  } else if (
    lowerCombined.includes('discord') ||
    lowerCombined.includes('notify') ||
    lowerCombined.includes('sync') ||
    lowerCombined.includes('announce')
  ) {
    criticality = 'informational';
    affectedCapability = 'External notifications & status sync (core software unaffected)';
  }

  // Grounded plain-language purpose
  let plainPurpose = explicitDescription;
  let purposeIsInferred = false;
  if (!plainPurpose) {
    purposeIsInferred = true;
    const parts: string[] = [];
    if (lowerCombined.includes('discord')) {
      parts.push('Synchronizes release notes or issue updates to Discord');
    } else if (lowerCombined.includes('openrouter') || lowerCombined.includes('live')) {
      parts.push('Runs live external AI/API integration checks');
    } else if (lowerCombined.includes('package') || lowerCombined.includes('extension')) {
      parts.push('Builds and packages extension/release artifacts');
    } else if (lowerCombined.includes('ui') || lowerCombined.includes('playwright') || lowerCombined.includes('gate')) {
      parts.push('Runs automated code quality gates and UI checks before merge/deploy');
    } else {
      parts.push(`Executes ${jobs.length || 1} automated check job(s)`);
    }
    if (triggerList.length > 0) {
      parts.push(`on ${triggerList.join(', ')}`);
    }
    plainPurpose = `[Inferred from YAML] ${parts.join(' ')}.`;
  }

  return {
    workflowName: finalName,
    triggers: triggerList,
    hasUntrustedPrTrigger,
    jobs,
    runnerLabels: allRunnerLabels,
    externalDestinations,
    criticality,
    affectedCapability,
    billingTier,
    plainPurpose,
    purposeIsInferred,
  };
}

// ---------------------------------------------------------------------------
// 3. Plain-Language Failure Diagnosis & Alert Deduplication (T02, T03, T06, T18)
// ---------------------------------------------------------------------------

export function diagnoseWorkflowRunFailure(
  run: RawWorkflowRunInput,
  catalogueMeta?: Partial<InspectedWorkflowMetadata>
): {
  causeCategory: FailureRootCauseCategory;
  causeLabel: string;
  questions: SevenQuestionExplanation;
} {
  const safeAnnotation = redactOperationalEvidence(run.annotationText || '');
  const lowerAnn = safeAnnotation.toLowerCase();
  const isSelfHosted = run.runnerLabels.some((l) => l.toLowerCase().includes('self-hosted'));
  const purpose =
    catalogueMeta?.plainPurpose ||
    `[Inferred] Runs automated workflow "${run.workflowName}" in ${run.repoFullName}.`;
  const criticality = catalogueMeta?.criticality || 'important';
  const capability = catalogueMeta?.affectedCapability || 'Repository automation & checks';

  if (run.status === 'completed' && run.conclusion === 'success') {
    return {
      causeCategory: 'healthy',
      causeLabel: 'Passing',
      questions: {
        whatIsThisTask: `${run.workflowName} (${run.jobName})`,
        whyDoesItExist: purpose,
        whatFailed: 'Nothing failed — latest execution succeeded.',
        doesSoftwareStopWorking: 'No. The software and its checks are healthy.',
        whatIsAffected: 'None.',
        isItCostingMoney:
          run.repoVisibility === 'public' || isSelfHosted
            ? 'No GitHub compute charge ($0 public or self-hosted runner).'
            : 'Uses standard private repository minutes while covered by your Pro allowance.',
        whatCanBeDoneAndByWhom: 'No action needed.',
      },
    };
  }

  // T06: Queued / Waiting on offline self-hosted runner
  if (run.status === 'queued' || run.status === 'waiting') {
    return {
      causeCategory: 'runner_offline',
      causeLabel: isSelfHosted
        ? 'Queued — Self-Hosted Runner Offline or Busy'
        : 'Queued — Waiting for GitHub Runner',
      questions: {
        whatIsThisTask: `${run.workflowName} (${run.jobName}) on ${run.repoFullName}`,
        whyDoesItExist: purpose,
        whatFailed: isSelfHosted
          ? `Job has not crashed — it is waiting for an online self-hosted runner matching [${run.runnerLabels.join(', ')}]. No paid hosted fallback was triggered.`
          : 'Job is queued waiting for an available GitHub runner.',
        doesSoftwareStopWorking:
          'No. Your live software continues working normally; only this automated check is waiting.',
        whatIsAffected: `${capability} (PR merges or release gates waiting on this check remain paused).`,
        isItCostingMoney: 'No ($0 while queued; paid hosted fallback is disabled).',
        whatCanBeDoneAndByWhom: isSelfHosted
          ? 'Turn on or start the runner service on your 3x3 Mini-PC / Desktop, or have an agent check runner heartbeat.'
          : 'Wait for runner pickup or inspect GitHub Actions status.',
      },
    };
  }

  if (run.conclusion === 'cancelled') {
    return {
      causeCategory: 'cancelled',
      causeLabel: 'Cancelled Run (Superseded or Stopped)',
      questions: {
        whatIsThisTask: `${run.workflowName} (${run.jobName})`,
        whyDoesItExist: purpose,
        whatFailed: 'Run was cancelled before finishing (often superseded by a newer agent commit).',
        doesSoftwareStopWorking: 'No.',
        whatIsAffected: 'None if a newer commit run succeeded.',
        isItCostingMoney: 'Minimal partial minutes prior to cancellation.',
        whatCanBeDoneAndByWhom: 'No action needed unless runs are timing out repeatedly.',
      },
    };
  }

  // Explicit billing / spending-limit rejection in annotation or startup_failure with billing keywords
  if (
    lowerAnn.includes('billing') ||
    lowerAnn.includes('spending limit') ||
    lowerAnn.includes('payment') ||
    lowerAnn.includes('quota') ||
    lowerAnn.includes('minutes limit') ||
    (run.conclusion === 'startup_failure' && run.repoVisibility === 'private' && (run.durationSeconds ?? 0) === 0)
  ) {
    return {
      causeCategory: 'billing_quota',
      causeLabel: 'Blocked Before Start — GitHub Private Compute Quota ($18 Included Exhausted)',
      questions: {
        whatIsThisTask: `${run.workflowName} (${run.jobName}) on private repo ${run.repoFullName}`,
        whyDoesItExist: purpose,
        whatFailed:
          safeAnnotation ||
          'GitHub refused to start the job because your included $18/month Pro private compute allowance is exhausted and extra spending is capped at $0.',
        doesSoftwareStopWorking:
          'No! Your code did NOT break — GitHub simply refused to rent a cloud VM to run the check.',
        whatIsAffected: `${capability} cannot run on GitHub-hosted cloud runners until quota resets or the job moves to your self-hosted Mini-PC / Desktop.`,
        isItCostingMoney: 'No extra charges ($0 overage cap held).',
        whatCanBeDoneAndByWhom:
          'Move this private workflow to your 3x3 Mini-PC / Ryzen Desktop self-hosted runner (Phase 2 tab) so it runs for $0/min, or wait for monthly billing reset.',
      },
    };
  }

  // T02: Missing logs must NOT be falsely diagnosed as proven billing failure!
  if (!run.logsAvailable && !safeAnnotation) {
    return {
      causeCategory: 'missing_logs',
      causeLabel: 'Failed — Job Logs Unavailable (Unverified Cause)',
      questions: {
        whatIsThisTask: `${run.workflowName} (${run.jobName}) on ${run.repoFullName}`,
        whyDoesItExist: purpose,
        whatFailed:
          'GitHub reported a failed run, but job logs and annotations were unavailable or expired. Cause is unverified (could be quota rejection before container start or early runner abort — not proven from logs alone).',
        doesSoftwareStopWorking:
          criticality === 'informational'
            ? 'No. This is a secondary sync/announcement workflow; the application itself keeps working.'
            : 'Unconfirmed until a fresh run with logs executes on an online runner.',
        whatIsAffected: capability,
        isItCostingMoney:
          (run.durationSeconds ?? 0) === 0
            ? 'No ($0 — 0s recorded runtime).'
            : 'Covered under existing allowance or self-hosted.',
        whatCanBeDoneAndByWhom:
          'Have your agent re-run once on your self-hosted Mini-PC runner or inspect live GitHub repository settings to capture fresh logs.',
      },
    };
  }

  // External API / Webhook dependency failure (Discord, OpenRouter, Nexus)
  if (
    lowerAnn.includes('openrouter') ||
    lowerAnn.includes('discord') ||
    lowerAnn.includes('nexus') ||
    lowerAnn.includes('401') ||
    lowerAnn.includes('403') ||
    lowerAnn.includes('429') ||
    lowerAnn.includes('rate limit') ||
    lowerAnn.includes('webhook')
  ) {
    return {
      causeCategory: 'external_dependency',
      causeLabel: 'External Service / API Error (Token, Rate Limit, or Webhook)',
      questions: {
        whatIsThisTask: `${run.workflowName} (${run.jobName}) on ${run.repoFullName}`,
        whyDoesItExist: purpose,
        whatFailed:
          safeAnnotation ||
          'An external integration call (e.g., Discord webhook, OpenRouter API, or Nexus endpoint) rejected the request or hit a rate/credit limit.',
        doesSoftwareStopWorking:
          criticality === 'informational'
            ? 'No. Core software works; only the external sync/check failed.'
            : 'Core build works, but live external API integration check failed.',
        whatIsAffected: capability,
        isItCostingMoney:
          lowerAnn.includes('openrouter') || lowerAnn.includes('api')
            ? 'May consume external API credits per retry — keep retries bounded.'
            : 'No extra GitHub overage if under cap or self-hosted.',
        whatCanBeDoneAndByWhom:
          'Verify the external API key/webhook secret in repository secrets or pause scheduled live-API checks until needed.',
      },
    };
  }

  // Default: Genuine code / test / build regression
  return {
    causeCategory: 'code_regression',
    causeLabel: 'Code, Build, or Test Check Failed',
    questions: {
      whatIsThisTask: `${run.workflowName} (${run.jobName}) on ${run.repoFullName}`,
      whyDoesItExist: purpose,
      whatFailed:
        safeAnnotation ||
        `Job "${run.jobName}" exited with ${run.conclusion || 'failure'} after ${run.durationSeconds ?? 0}s.`,
      doesSoftwareStopWorking:
        criticality === 'critical'
          ? 'Deployed production stays on the previous healthy build, but new changes on this branch failed quality gates and should not ship yet.'
          : 'Core app still runs, but this automated check detected an error.',
      whatIsAffected: capability,
      isItCostingMoney:
        run.repoVisibility === 'public' || isSelfHosted
          ? 'No ($0 public or self-hosted execution).'
          : 'Consumed private runner minutes during execution.',
      whatCanBeDoneAndByWhom:
        'Assign your coding agent to inspect the failing commit/step and push a fix to the owning GitHub issue/PR.',
    },
  };
}

/**
 * Consolidates noisy repeated GitHub Action failures (e.g. 30 consecutive
 * Deckwright runs) into single actionable incidents with full evidence links,
 * and marks incidents `reconciled` when a subsequent run succeeds (T03, T18).
 */
export function consolidateWorkflowIncidents(
  runs: RawWorkflowRunInput[],
  catalogueByKey: Record<string, Partial<InspectedWorkflowMetadata>> = {}
): ConsolidatedOperationalIncident[] {
  // Sort oldest -> newest so firstSeen, lastSeen, and reconciliation work deterministically
  const sorted = [...runs].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.runNumber - b.runNumber
  );

  // Track latest success per (repo + workflowPath + jobName)
  const latestSuccessByWorkflowJob = new Map<string, string>();
  for (const r of sorted) {
    const wjKey = `${r.repoFullName}::${r.workflowPath}::${r.jobName}`;
    if (r.status === 'completed' && r.conclusion === 'success') {
      latestSuccessByWorkflowJob.set(wjKey, r.createdAt);
    }
  }

  const groups = new Map<string, ConsolidatedOperationalIncident>();

  for (const r of sorted) {
    const metaKey = `${r.repoFullName}::${r.workflowPath}`;
    const meta = catalogueByKey[metaKey];
    const diag = diagnoseWorkflowRunFailure(r, meta);

    if (diag.causeCategory === 'healthy' || diag.causeCategory === 'cancelled') {
      continue;
    }

    const incidentKey = `${r.repoFullName}::${r.workflowPath}::${r.jobName}::${diag.causeCategory}`;
    const wjKey = `${r.repoFullName}::${r.workflowPath}::${r.jobName}`;
    const lastSuccessAt = latestSuccessByWorkflowJob.get(wjKey) || null;

    const isReconciled =
      lastSuccessAt !== null && Date.parse(lastSuccessAt) > Date.parse(r.createdAt);

    const nextState: ConsolidatedOperationalIncident['state'] =
      diag.causeCategory === 'runner_offline'
        ? 'queued_blocked'
        : isReconciled
        ? 'reconciled'
        : 'open';

    const existing = groups.get(incidentKey);
    if (!existing) {
      groups.set(incidentKey, {
        incidentKey,
        repoFullName: r.repoFullName,
        workflowPath: r.workflowPath,
        workflowName: r.workflowName,
        jobName: r.jobName,
        causeCategory: diag.causeCategory,
        causeLabel: diag.causeLabel,
        state: nextState,
        occurrences: 1,
        firstSeenAt: r.createdAt,
        lastSeenAt: r.createdAt,
        lastSuccessAt,
        latestHeadSha: r.headSha,
        evidenceLinks: [
          {
            runNumber: r.runNumber,
            htmlUrl: r.htmlUrl,
            createdAt: r.createdAt,
            headSha: r.headSha,
          },
        ],
        questions: diag.questions,
      });
    } else {
      existing.occurrences += 1;
      existing.lastSeenAt = r.createdAt;
      existing.lastSuccessAt = lastSuccessAt;
      existing.latestHeadSha = r.headSha;
      existing.state = nextState;
      existing.questions = diag.questions;
      existing.evidenceLinks.push({
        runNumber: r.runNumber,
        htmlUrl: r.htmlUrl,
        createdAt: r.createdAt,
        headSha: r.headSha,
      });
    }
  }

  return Array.from(groups.values()).sort((a, b) => {
    // Open & queued_blocked first, then highest occurrence count, then most recent
    const rank = (s: ConsolidatedOperationalIncident['state']) =>
      s === 'open' ? 0 : s === 'queued_blocked' ? 1 : 2;
    if (rank(a.state) !== rank(b.state)) return rank(a.state) - rank(b.state);
    if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
  });
}

// ---------------------------------------------------------------------------
// 4. Phase 2 Self-Hosted Runner Routing & Safety Planner (T06, T08, T09, T10)
// ---------------------------------------------------------------------------

/**
 * Evaluates whether a workflow job can safely move to a self-hosted runner
 * (such as the 3x3 Mini-PC or Ryzen Desktop) and generates a reviewable pilot
 * YAML snippet + rollback + official GitHub runner setup commands.
 */
export function planSelfHostedRunnerRouting(
  workflow: CandidateWorkflowForRouting,
  runner: RunnerHostProfile
): RunnerRoutingPlanResult {
  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  // T10: Untrusted public / fork PR protection
  if (workflow.repoVisibility === 'public') {
    blockingReasons.push(
      `Public repository "${workflow.repoFullName}" already runs FREE on GitHub-hosted standard runners and MUST NOT target persistent private self-hosted runners (untrusted fork PR code execution hazard — Spec §6 & §8 / T10).`
    );
  }
  if (workflow.triggers.includes('pull_request_target')) {
    blockingReasons.push(
      `Workflow triggers on "pull_request_target", which can execute untrusted fork context with elevated permissions. Keep isolated from persistent personal runners (T10).`
    );
  }

  // Repository allowlist check
  const allowed =
    runner.repoAllowlist.includes('*') ||
    runner.repoAllowlist.some((r) => r.toLowerCase() === workflow.repoFullName.toLowerCase());
  if (!allowed) {
    blockingReasons.push(
      `Runner "${runner.name}" repository allowlist [${runner.repoAllowlist.join(', ')}] does not authorize "${workflow.repoFullName}".`
    );
  }

  // T08: Protect 4GB shared Hetzner production host (`ubuntu-4gb-nbg1-2` running Folio + Deckwright)
  if (runner.sharedWithProductionApp && runner.ramGb <= 4) {
    if (workflow.heavyBuildOrUiTest) {
      blockingReasons.push(
        `Host "${runner.name}" only has ${runner.ramGb} GB RAM and already serves live production apps (Folio + Deckwright require >=1.25 GB free RAM in deploy/release.sh). Heavy builds/UI tests will starve memory — route to your 3x3 Mini-PC or 32 GB Ryzen Desktop instead (T08).`
      );
    } else {
      warnings.push(
        `Host "${runner.name}" shares ${runner.ramGb} GB RAM with live production containers. Prefer your dedicated 3x3 Mini-PC so runner spikes never impact Folio responsiveness.`
      );
    }
  }

  // T09: OS & GPU toolchain checks
  const currentLower = workflow.currentRunsOn.map((l) => l.toLowerCase());
  const wantsWindows = currentLower.some((l) => l.includes('windows'));
  const wantsMac = currentLower.some((l) => l.includes('macos'));
  const wantsLinux =
    currentLower.some((l) => l.includes('ubuntu') || l.includes('linux')) ||
    (!wantsWindows && !wantsMac);

  if (wantsMac && runner.os !== 'macos') {
    blockingReasons.push(
      `Workflow requires macOS (${workflow.currentRunsOn.join(', ')}), which is incompatible with ${runner.os}/${runner.arch} host "${runner.name}" (T09).`
    );
  }
  if (wantsWindows && runner.os !== 'windows') {
    blockingReasons.push(
      `Workflow requires a Windows runner (${workflow.currentRunsOn.join(', ')}), but "${runner.name}" runs ${runner.os} (T09).`
    );
  }
  if (wantsLinux && runner.os === 'windows') {
    blockingReasons.push(
      `Linux workflow (${workflow.currentRunsOn.join(', ')}) should not route directly to native Windows host "${runner.name}" unless running inside an isolated Linux WSL2/VM runner (T09).`
    );
  }
  if (workflow.requiresGpu && !runner.hasGpu) {
    blockingReasons.push(
      `Workflow requires GPU hardware, which "${runner.name}" does not expose. Route GPU jobs to your RTX 5070 Desktop runner instead (T09).`
    );
  }

  // Production release credential separation (§8)
  if (workflow.isProductionRelease && runner.isolationMode === 'shared_host') {
    blockingReasons.push(
      `Production release / Nexus upload jobs require an isolated trusted release worker with scoped credentials, not an unisolated shared host (§8).`
    );
  }

  // T06: Offline / paused runner check (NO silent paid fallback!)
  if (runner.status === 'offline' || runner.status === 'paused') {
    warnings.push(
      `Runner "${runner.name}" is currently ${runner.status.toUpperCase()}. With Zero-Paid-Fallback enforced, jobs routed here will sit visibly QUEUED until the machine comes online (T06).`
    );
  }

  const repoSlug =
    workflow.repoFullName
      .split('/')[1]
      ?.toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-') || 'repo';
  const baseLabels = runner.labels.length > 0 ? runner.labels : ['self-hosted', runner.os, runner.arch];
  const recommendedLabels = Array.from(new Set([...baseLabels, `folio-${repoSlug}`]));

  const originalRunsOn =
    workflow.currentRunsOn.length === 1
      ? workflow.currentRunsOn[0]
      : `[${workflow.currentRunsOn.join(', ')}]`;

  const pilotYamlSnippet = [
    `# Reviewable Phase 2 Pilot Patch — ${workflow.repoFullName} (${workflow.workflowPath})`,
    `# Target machine: ${runner.name} (${runner.os}/${runner.arch}, max concurrency: ${runner.maxConcurrentJobs})`,
    `# Paid GitHub fallback: DISABLED (jobs queue safely if ${runner.name} is asleep)`,
    `jobs:`,
    `  ${workflow.jobId}:`,
    `    runs-on: [${recommendedLabels.join(', ')}]`,
    `    timeout-minutes: 20`,
  ].join('\n');

  const rollbackYamlSnippet = [
    `# Instant Rollback Patch — ${workflow.repoFullName} (${workflow.workflowPath})`,
    `jobs:`,
    `  ${workflow.jobId}:`,
    `    runs-on: ${originalRunsOn || 'ubuntu-latest'}`,
  ].join('\n');

  const runnerSetupScript =
    runner.os === 'windows'
      ? [
          `# Run in elevated PowerShell inside an isolated Windows / WSL2 workspace on ${runner.name}`,
          `mkdir C:\\actions-runners\\${repoSlug}; cd C:\\actions-runners\\${repoSlug}`,
          `# Download official GitHub Actions Runner from Repo -> Settings -> Actions -> Runners -> New self-hosted runner`,
          `.\\config.cmd --url https://github.com/${workflow.repoFullName} --token <TEMP_REPO_REGISTRATION_TOKEN> --name "${runner.id}-${repoSlug}" --labels "${recommendedLabels.join(',')}" --work _work --runasservice`,
        ].join('\n')
      : [
          `# Run on ${runner.name} (dedicated non-root user, isolated from Folio DB & personal SSH keys)`,
          `sudo useradd -m -s /bin/bash ghrunner 2>/dev/null || true`,
          `sudo -u ghrunner mkdir -p /home/ghrunner/runners/${repoSlug}`,
          `cd /home/ghrunner/runners/${repoSlug}`,
          `# Paste the 1-hour registration token from https://github.com/${workflow.repoFullName}/settings/actions/runners/new`,
          `sudo -u ghrunner ./config.sh --url https://github.com/${workflow.repoFullName} \\`,
          `  --token <TEMP_REPO_REGISTRATION_TOKEN> \\`,
          `  --name "${runner.id}-${repoSlug}" \\`,
          `  --labels "${recommendedLabels.join(',')}" \\`,
          `  --work "_work" --unattended`,
          `sudo ./svc.sh install ghrunner && sudo ./svc.sh start`,
        ].join('\n');

  const compatible = blockingReasons.length === 0;
  const status: RunnerRoutingPlanResult['status'] = !compatible
    ? 'blocked_by_policy'
    : runner.status === 'offline' || runner.status === 'paused'
    ? 'queued_runner_offline'
    : 'ready_for_pilot';

  return {
    compatible,
    status,
    blockingReasons,
    warnings,
    recommendedLabels,
    paidFallbackAllowed: false,
    pilotYamlSnippet,
    rollbackYamlSnippet,
    runnerSetupScript,
  };
}

// ---------------------------------------------------------------------------
// 5. Honest Cost & Allowance Attribution (T11, T12)
// ---------------------------------------------------------------------------

const LINUX_HOSTED_RATE_PER_MIN_USD = 0.008;

export function computeActionsCostReport(input: {
  statement: BillingStatementSnapshot;
  repoRows: Array<{
    repoFullName: string;
    visibility: 'public' | 'private' | 'unknown';
    purposeSummary: string;
    displayedGrossUsd: number | null;
    usesSelfHosted: boolean;
    observedRunsCount: number;
    failedRunsCount: number;
    selfHostedDurationSeconds: number;
  }>;
}): ActionsCostReport {
  const { statement, repoRows } = input;
  let publicFreeGrossUsd = 0;
  let privateMeteredGrossEstimateUsd = 0;
  let counterfactualAvoidedSpendUsd = 0;

  const repos: RepoUsageSummaryRow[] = repoRows.map((r) => {
    const gross = r.displayedGrossUsd !== null ? Number(r.displayedGrossUsd.toFixed(2)) : null;
    if (r.visibility === 'public' && gross !== null) {
      publicFreeGrossUsd += gross;
    } else if (r.visibility === 'private' && gross !== null) {
      privateMeteredGrossEstimateUsd += gross;
    }

    const selfHostedMinutes = Math.ceil(Math.max(0, r.selfHostedDurationSeconds) / 60);
    const counterfactual = Number((selfHostedMinutes * LINUX_HOSTED_RATE_PER_MIN_USD).toFixed(2));
    counterfactualAvoidedSpendUsd += counterfactual;

    let billingClassification: RepoUsageSummaryRow['billingClassification'] = 'unknown';
    if (r.visibility === 'public') {
      billingClassification = 'free_public_runner';
    } else if (r.usesSelfHosted) {
      billingClassification = 'self_hosted_zero_rate';
    } else if (r.visibility === 'private') {
      billingClassification = 'covered_by_pro_allowance';
    }

    return {
      repoFullName: r.repoFullName,
      visibility: r.visibility,
      purposeSummary: r.purposeSummary,
      displayedGrossUsd: gross,
      billingClassification,
      observedRunsCount: r.observedRunsCount,
      failedRunsCount: r.failedRunsCount,
      counterfactualSelfHostedAvoidedUsd: counterfactual,
    };
  });

  const allowanceRemainingUsd = Number(
    Math.max(0, statement.monthlyIncludedUsd - privateMeteredGrossEstimateUsd).toFixed(2)
  );

  return {
    statement,
    allowanceRemainingUsd,
    privateMeteredGrossEstimateUsd: Number(privateMeteredGrossEstimateUsd.toFixed(2)),
    publicFreeGrossUsd: Number(publicFreeGrossUsd.toFixed(2)),
    counterfactualAvoidedSpendUsd: Number(counterfactualAvoidedSpendUsd.toFixed(2)),
    budgetPolicyStatus: statement.zeroExtraHostedSpend
      ? 'enforced_zero_extra_spend'
      : 'custom_spend_authorized',
    repos,
    disclaimer:
      'Displayed gross figures reflect GitHub statement metering before included discounts ($0.00 extra owed under your $0 spending limit). Self-hosted avoided cost is a counterfactual estimate at $0.008/min Linux hosted rates, not guaranteed cash savings.',
  };
}
