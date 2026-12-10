/**
 * Universal Anti-Drift Guardrail & Enforcement Engine
 *
 * Pure, deterministic evaluation logic shared by:
 * - Tier 1: Live Folio MCP write gates (/api/mcp)
 * - Tier 2: External execution chokepoints (POST /api/gates/check from deploy scripts, git hooks, CLI hooks)
 * - Tier 3: Bounded behavioral invariants compiled into agent resume briefs
 *
 * Zero hardcoded workflows: users or the in-app Folio Delegate define any combination of
 * 6 universal rule primitives for any project or globally.
 */

import {
  SESSION_AWARENESS_PROOF_KIND,
  buildSessionAwarenessLockKey,
  evaluateMonolithDriftFirewall,
  evaluateRecursiveHandoffContract,
} from './recursiveWorkflowEngine';
import {
  DEFAULT_INDEPENDENT_VERIFIERS,
  DEFAULT_PROTECTED_PATHS,
  PROOF_TIER_RANK,
  computeEffectiveLeaseState,
  evaluateEquivalentFailureStop,
  evaluateProofSelfCertification,
  evaluateProtectedPathGuard,
} from './recursiveAutonomyEngine';
import type { ProofTierId, ResourceLeaseStateId } from '../types/notion';

export const ENFORCEMENT_RULE_TYPES = [
  'wip_cap',
  'require_lock',
  'require_proof',
  'optimistic_concurrency',
  'require_fields',
  'brief_invariant',
  'require_session_awareness',
  'anti_monolith_drift',
  'recursive_handoff_contract',
  'protected_paths',
  'equivalent_failure_cap',
] as const;

export type EnforcementRuleType = (typeof ENFORCEMENT_RULE_TYPES)[number];

export type EnforcementPlane = 'folio_mcp' | 'external_hook' | 'both' | 'brief_only';
export type EnforcementSeverity = 'block' | 'warn';
export type GuardrailIncidentStatus = 'open' | 'agreed' | 'enforced' | 'wont_fix';
export type IncidentEnforcementMode =
  | 'unassigned'
  | 'folio_mcp_gate'
  | 'external_hook'
  | 'brief_invariant';

export interface EnforcementRuleSpec {
  id: string;
  projectId: string; // 'global' or specific project ID/slug
  name: string;
  description: string;
  ruleType: EnforcementRuleType;
  enforcementPlane: EnforcementPlane;
  targetActions: string[]; // ['*'] or specific MCP tool names / hook actions like 'deploy', 'git_push'
  config: Record<string, unknown>;
  severity: EnforcementSeverity;
  enabled: boolean;
}

export interface LockSnapshot {
  projectId: string;
  lockKey: string;
  holderActor: string;
  purpose: string;
  leaseToken?: string;
  fencingToken?: number;
  leaseState?: ResourceLeaseStateId;
  expiresAt: string; // ISO
}

export interface ProofSnapshot {
  id: string;
  projectId: string;
  proofKind: string;
  proofTier?: ProofTierId;
  subjectRef: string;
  status: 'passed' | 'failed';
  source: string;
  builderActor?: string | null;
  recordedBy?: string;
  summary: string;
  createdAt: string; // ISO
}

export interface BoardThreadLite {
  id: string;
  title: string;
  status: string;
  verdict: string;
  priority: string;
  channelSlug?: string;
  tags: string[];
  updatedAt: string; // ISO
  archivedAt: string | null;
}

export interface GateCheckContext {
  plane: 'folio_mcp' | 'external_hook';
  projectId: string;
  action: string; // MCP tool name or external hook action name (e.g. 'deploy', 'git_push')
  actor: string;
  subjectRef?: string | null; // commit SHA, thread ID, release tag, etc.
  expectedAwarenessToken?: string | null; // current aw_<sha256_12> digest for require_session_awareness
  payload?: Record<string, unknown>;
  now?: Date;
  activeLocks: LockSnapshot[];
  recentProofs: ProofSnapshot[];
  activeThreads: BoardThreadLite[];
  targetThread?: BoardThreadLite | null;
  recentFailureAttempts?: Array<{
    taskKey: string;
    failureSignature: string;
    approachChanged: boolean;
  }>;
}

export interface GateViolation {
  ruleId: string;
  ruleName: string;
  ruleType: EnforcementRuleType;
  severity: EnforcementSeverity;
  code: string;
  message: string;
  remediation: string;
}

export interface GateEvaluationResult {
  allowed: boolean;
  statusCode: 200 | 409;
  checkedRuleIds: string[];
  blockingViolations: GateViolation[];
  warnings: GateViolation[];
  activeInvariants: Array<{ ruleId: string; name: string; text: string }>;
}

export const MAX_BRIEF_INVARIANTS = 10;
export const MAX_BRIEF_INVARIANTS_CHARS = 1500;

function matchesProject(ruleProjectId: string, ctxProjectId: string): boolean {
  const rp = (ruleProjectId || 'global').trim().toLowerCase();
  const cp = (ctxProjectId || 'global').trim().toLowerCase();
  return rp === 'global' || rp === '*' || rp === cp;
}

function matchesPlane(
  rulePlane: EnforcementPlane,
  ctxPlane: 'folio_mcp' | 'external_hook'
): boolean {
  if (rulePlane === 'brief_only') return false;
  if (rulePlane === 'both') return true;
  return rulePlane === ctxPlane;
}

function matchesAction(targetActions: string[], action: string): boolean {
  if (!Array.isArray(targetActions) || targetActions.length === 0) return false;
  const cleanAction = action.trim().toLowerCase();
  return targetActions.some((t) => {
    const cleanTarget = String(t || '').trim().toLowerCase();
    return cleanTarget === '*' || cleanTarget === cleanAction;
  });
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v || '').trim()).filter(Boolean);
}

/**
 * Evaluate all applicable EnforcementRules deterministically against live workspace state.
 */
export function evaluateEnforcementRules(
  rules: EnforcementRuleSpec[],
  ctx: GateCheckContext
): GateEvaluationResult {
  const nowMs = (ctx.now ?? new Date()).getTime();
  const checkedRuleIds: string[] = [];
  const blockingViolations: GateViolation[] = [];
  const warnings: GateViolation[] = [];
  const payload = ctx.payload || {};

  // Compile bounded behavioral invariants for this project
  const activeInvariants = compileBoundedInvariants(rules, ctx.projectId).invariants;

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.ruleType === 'brief_invariant') continue;
    if (!matchesProject(rule.projectId, ctx.projectId)) continue;
    if (!matchesPlane(rule.enforcementPlane, ctx.plane)) continue;
    if (!matchesAction(rule.targetActions, ctx.action)) continue;

    checkedRuleIds.push(rule.id);
    let violation: GateViolation | null = null;

    if (rule.ruleType === 'wip_cap') {
      const maxCount = Math.max(1, Number(rule.config.maxCount ?? 4));
      const matchStatuses = asStringArray(rule.config.matchStatuses).map((s) => s.toLowerCase());
      const matchVerdicts = asStringArray(rule.config.matchVerdicts).map((s) => s.toUpperCase());
      const matchTag = typeof rule.config.matchTag === 'string' ? rule.config.matchTag.trim().toLowerCase() : '';
      const titleContains =
        typeof rule.config.titleContains === 'string'
          ? rule.config.titleContains.trim().toLowerCase()
          : '';
      const channelSlug =
        typeof rule.config.channelSlug === 'string' ? rule.config.channelSlug.trim().toLowerCase() : '';

      // Determine whether this specific call is trying to ADD a new item into the capped bucket
      const targetId = typeof payload.threadId === 'string' ? payload.threadId : ctx.targetThread?.id;
      const incomingStatus = String(payload.status || (ctx.action === 'create_handoff_thread' ? 'open' : ctx.targetThread?.status || '')).toLowerCase();
      const incomingVerdict = String(payload.verdict || ctx.targetThread?.verdict || 'PENDING').toUpperCase();
      const incomingTitle = String(payload.title || ctx.targetThread?.title || '').toLowerCase();
      const incomingTags = asStringArray(payload.tags ?? ctx.targetThread?.tags).map((t) => t.toLowerCase());

      const entersBucket =
        ctx.plane === 'external_hook' ||
        ((matchStatuses.length === 0 || matchStatuses.includes(incomingStatus)) &&
          (matchVerdicts.length === 0 || matchVerdicts.includes(incomingVerdict)) &&
          (!matchTag || incomingTags.includes(matchTag)) &&
          (!titleContains || incomingTitle.includes(titleContains)));

      if (entersBucket) {
        const matchingThreads = ctx.activeThreads.filter((t) => {
          if (t.archivedAt) return false;
          if (targetId && t.id === targetId) return false; // don't double-count thread already in bucket
          if (channelSlug && (t.channelSlug || '').toLowerCase() !== channelSlug) return false;
          if (matchStatuses.length > 0 && !matchStatuses.includes(t.status.toLowerCase())) return false;
          if (matchVerdicts.length > 0 && !matchVerdicts.includes(t.verdict.toUpperCase())) return false;
          if (matchTag && !t.tags.some((tg) => tg.toLowerCase() === matchTag)) return false;
          if (titleContains && !t.title.toLowerCase().includes(titleContains)) return false;
          return true;
        });

        if (matchingThreads.length >= maxCount) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'WIP_CAP_REACHED',
            message: `WIP cap reached (${matchingThreads.length}/${maxCount} active matching items).`,
            remediation: `Integrate, resolve, or archive an existing item before adding another (${matchingThreads
              .slice(0, 3)
              .map((t) => t.title)
              .join('; ')}).`,
          };
        }
      }
    } else if (rule.ruleType === 'require_lock') {
      const lockKey = String(rule.config.lockKey || '').trim();
      const requireHolderMatch = rule.config.requireHolderMatch !== false;
      if (lockKey) {
        const active = ctx.activeLocks.find(
          (l) =>
            l.lockKey.toLowerCase() === lockKey.toLowerCase() &&
            matchesProject(l.projectId, ctx.projectId) &&
            new Date(l.expiresAt).getTime() > nowMs
        );
        if (!active) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'LOCK_NOT_HELD',
            message: `Required atomic lock '${lockKey}' is not currently held.`,
            remediation: `Acquire '${lockKey}' via acquire_resource_lock (or POST /api/guardrails/locks/acquire) before running '${ctx.action}'.`,
          };
        } else if (
          requireHolderMatch &&
          active.holderActor.trim().toLowerCase() !== ctx.actor.trim().toLowerCase()
        ) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'LOCK_HELD_BY_OTHER',
            message: `Lock '${lockKey}' is currently held by '${active.holderActor}' until ${active.expiresAt}.`,
            remediation: `Wait for '${active.holderActor}' to release '${lockKey}' or coordinate handoff before running '${ctx.action}'.`,
          };
        }
      }
    } else if (rule.ruleType === 'require_proof') {
      const proofKind = String(rule.config.proofKind || '').trim();
      const maxAgeMinutes = Math.max(1, Number(rule.config.maxAgeMinutes ?? 120));
      const requireSubjectMatch = rule.config.requireSubjectMatch !== false;
      const triggerVerdicts = asStringArray(rule.config.triggerVerdicts).map((s) => s.toUpperCase());
      const triggerStatuses = asStringArray(rule.config.triggerStatuses).map((s) => s.toLowerCase());

      // Only enforce when trigger condition (if specified) is being entered
      const incomingVerdict = String(payload.verdict || '').toUpperCase();
      const incomingStatus = String(payload.status || '').toLowerCase();
      const shouldCheck =
        ctx.plane === 'external_hook' ||
        ((triggerVerdicts.length === 0 || triggerVerdicts.includes(incomingVerdict)) &&
          (triggerStatuses.length === 0 || triggerStatuses.includes(incomingStatus)));

      if (shouldCheck && proofKind) {
        const subjectRef = String(
          ctx.subjectRef || payload.lastCommitSha || payload.commitSha || payload.subjectRef || ''
        ).trim();

        if (requireSubjectMatch && !subjectRef) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'PROOF_SUBJECT_MISSING',
            message: `Rule '${rule.name}' requires a subject reference (e.g. commit SHA) to verify '${proofKind}'.`,
            remediation: `Include subjectRef / lastCommitSha and record a passing '${proofKind}' proof via POST /api/gates/proofs.`,
          };
        } else {
          const minProofTierRaw = String(rule.config.minProofTier || '').trim() as ProofTierId;
          const minTierRank = PROOF_TIER_RANK[minProofTierRaw] ?? 0;
          const disallowSelfCertification = rule.config.disallowSelfCertification !== false;

          const validProof = ctx.recentProofs.find((p) => {
            if (p.status !== 'passed') return false;
            if (p.proofKind.toLowerCase() !== proofKind.toLowerCase()) return false;
            if (!matchesProject(p.projectId, ctx.projectId)) return false;
            const ageMin = (nowMs - new Date(p.createdAt).getTime()) / 60000;
            if (ageMin > maxAgeMinutes) return false;
            if (
              requireSubjectMatch &&
              p.subjectRef.trim().toLowerCase() !== subjectRef.toLowerCase()
            ) {
              return false;
            }
            const tier: ProofTierId = p.proofTier ?? 'developer_test';
            if (minTierRank > 0 && (PROOF_TIER_RANK[tier] ?? 1) < minTierRank) {
              return false;
            }
            if (disallowSelfCertification && tier !== 'developer_test') {
              const certCheck = evaluateProofSelfCertification({
                proofTier: tier,
                builderActor: p.builderActor ?? ctx.actor,
                recordedBy: p.recordedBy || p.source,
                source: p.source,
              });
              if (!certCheck.allowed) return false;
            }
            return true;
          });

          if (!validProof) {
            violation = {
              ruleId: rule.id,
              ruleName: rule.name,
              ruleType: rule.ruleType,
              severity: rule.severity,
              code: 'PROOF_MISSING_OR_STALE',
              message: `No independent passing '${proofKind}' proof${
                minTierRank > 0 ? ` (tier >= ${minProofTierRaw})` : ''
              } found${requireSubjectMatch ? ` for '${subjectRef}'` : ''} within the last ${maxAgeMinutes} minutes.`,
              remediation: `Run independent verification and post its result to POST /api/gates/proofs with proofKind='${proofKind}'${
                minTierRank > 0 ? `, proofTier='${minProofTierRaw}'` : ''
              }${subjectRef ? `, subjectRef='${subjectRef}'` : ''}.`,
            };
          }
        }
      }
    } else if (rule.ruleType === 'optimistic_concurrency') {
      const expectedUpdatedAt =
        typeof payload.expectedUpdatedAt === 'string' ? payload.expectedUpdatedAt.trim() : '';
      if (ctx.targetThread) {
        if (!expectedUpdatedAt) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'EXPECTED_VERSION_REQUIRED',
            message: `Optimistic concurrency enabled: 'expectedUpdatedAt' is required before updating '${ctx.targetThread.title}'.`,
            remediation: `Read the latest thread first and pass expectedUpdatedAt='${ctx.targetThread.updatedAt}'.`,
          };
        } else if (
          new Date(expectedUpdatedAt).getTime() !== new Date(ctx.targetThread.updatedAt).getTime()
        ) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'STALE_VERSION_CONFLICT',
            message: `Stale write rejected: thread '${ctx.targetThread.title}' changed since ${expectedUpdatedAt}.`,
            remediation: `Re-read the thread (current updatedAt is '${ctx.targetThread.updatedAt}') and merge your changes before retrying.`,
          };
        }
      }
    } else if (rule.ruleType === 'require_fields') {
      const requiredFields = asStringArray(rule.config.requiredFields);
      const maxFieldLengths =
        rule.config.maxFieldLengths && typeof rule.config.maxFieldLengths === 'object'
          ? (rule.config.maxFieldLengths as Record<string, number>)
          : {};

      const missing: string[] = [];
      for (const field of requiredFields) {
        const val = payload[field];
        if (
          val === undefined ||
          val === null ||
          (typeof val === 'string' && val.trim().length === 0) ||
          (Array.isArray(val) && val.length === 0)
        ) {
          missing.push(field);
        }
      }

      const tooLong: string[] = [];
      for (const [field, limit] of Object.entries(maxFieldLengths)) {
        const val = payload[field];
        if (typeof val === 'string' && typeof limit === 'number' && val.length > limit) {
          tooLong.push(`${field} (${val.length}/${limit} chars)`);
        }
      }

      if (missing.length > 0 || tooLong.length > 0) {
        const parts: string[] = [];
        if (missing.length > 0) parts.push(`missing required field(s): ${missing.join(', ')}`);
        if (tooLong.length > 0) parts.push(`exceeded ceiling: ${tooLong.join(', ')}`);
        violation = {
          ruleId: rule.id,
          ruleName: rule.name,
          ruleType: rule.ruleType,
          severity: rule.severity,
          code: 'PAYLOAD_CONTRACT_VIOLATION',
          message: `Contract check failed on '${ctx.action}': ${parts.join('; ')}.`,
          remediation: `Provide valid values matching rule '${rule.name}' and retry.`,
        };
      }
    } else if (rule.ruleType === 'require_session_awareness') {
      const cleanAction = ctx.action.trim().toLowerCase();
      const exemptActions = new Set([
        'bootstrap_agent_session',
        'get_project_resume_brief',
        'get_active_invariants',
        'check_enforcement_gate',
        'list_guardrails',
        'get_mission_control_overview',
      ]);

      if (!exemptActions.has(cleanAction)) {
        const maxAgeMinutes = Math.max(1, Number(rule.config.maxAgeMinutes ?? 240));
        const requireCurrentDigest = rule.config.requireCurrentDigest !== false;
        const expectedToken =
          typeof ctx.expectedAwarenessToken === 'string' ? ctx.expectedAwarenessToken.trim() : '';
        const awarenessLockKey = buildSessionAwarenessLockKey(ctx.actor).toLowerCase();
        const actorLower = ctx.actor.trim().toLowerCase();

        const activeAwarenessLock = ctx.activeLocks.find(
          (l) =>
            l.lockKey.toLowerCase() === awarenessLockKey &&
            matchesProject(l.projectId, ctx.projectId) &&
            new Date(l.expiresAt).getTime() > nowMs
        );

        const recentBootstrapProof = ctx.recentProofs.find((p) => {
          if (p.status !== 'passed') return false;
          if (p.proofKind.toLowerCase() !== SESSION_AWARENESS_PROOF_KIND) return false;
          if (!matchesProject(p.projectId, ctx.projectId)) return false;
          const ageMin = (nowMs - new Date(p.createdAt).getTime()) / 60000;
          if (ageMin > maxAgeMinutes) return false;
          return (
            p.source.trim().toLowerCase() === actorLower ||
            p.summary.toLowerCase().includes(actorLower)
          );
        });

        // Also accept explicit payload.awarenessToken when an external CLI hook passes it directly
        const inlineToken =
          typeof payload.awarenessToken === 'string' ? payload.awarenessToken.trim() : '';

        const heldToken =
          inlineToken ||
          (activeAwarenessLock?.leaseToken ? activeAwarenessLock.leaseToken.trim() : '') ||
          (recentBootstrapProof?.subjectRef ? recentBootstrapProof.subjectRef.trim() : '');

        const hasValidSession = Boolean(activeAwarenessLock || recentBootstrapProof || inlineToken);

        if (!hasValidSession) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'SESSION_AWARENESS_REQUIRED',
            message: `Agent '${ctx.actor}' has not bootstrapped session situational awareness for '${ctx.projectId}' within the last ${maxAgeMinutes} minutes.`,
            remediation: `Call MCP tool 'bootstrap_agent_session' (or POST /api/mission-control/bootstrap) with actor='${ctx.actor}' and projectId='${ctx.projectId}' before mutating state.`,
          };
        } else if (
          requireCurrentDigest &&
          expectedToken &&
          heldToken &&
          heldToken !== expectedToken
        ) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'SESSION_AWARENESS_REQUIRED',
            message: `Session awareness token for '${ctx.actor}' is stale (held '${heldToken}', current '${expectedToken}'): blocking decisions or invariants changed.`,
            remediation: `Re-run 'bootstrap_agent_session' (or POST /api/mission-control/bootstrap) for '${ctx.projectId}' to acknowledge the updated Mission Control packet (${expectedToken}).`,
          };
        }
      }
    } else if (rule.ruleType === 'anti_monolith_drift') {
      const cleanAction = ctx.action.trim().toLowerCase();
      const exemptShardActions = new Set([
        'ingest_and_shard_monolith',
        'shard_monolith',
        'restore_cold_archive',
      ]);

      if (!exemptShardActions.has(cleanAction)) {
        const maxLiveStateChars = Number(rule.config.maxLiveStateChars ?? 12_000);
        const hardMaxMarkdownChars = Number(rule.config.hardMaxMarkdownChars ?? 48_000);
        const maxAppendSessionHeaders = Number(rule.config.maxAppendSessionHeaders ?? 4);
        const isColdArchiveDestination = Boolean(payload.isColdArchiveDestination);

        const candidates: Array<{ filePathOrTitle: string; markdownContent: string }> = [];
        if (Array.isArray(payload.files)) {
          for (const entry of payload.files) {
            if (entry && typeof entry === 'object') {
              const rec = entry as Record<string, unknown>;
              candidates.push({
                filePathOrTitle: String(rec.filePath || rec.path || rec.title || ctx.action),
                markdownContent: String(rec.content || rec.markdown || ''),
              });
            }
          }
        } else {
          const filePathOrTitle = String(
            payload.filePath ||
              payload.title ||
              payload.heading ||
              payload.sourceTitle ||
              payload.targetPageId ||
              payload.pageId ||
              ctx.action
          );
          const markdownContent = String(
            payload.markdown ||
              payload.markdownPayload ||
              payload.content ||
              payload.rawMarkdown ||
              payload.bodyMarkdown ||
              payload.summaryMarkdown ||
              payload.summary ||
              ''
          );
          candidates.push({ filePathOrTitle, markdownContent });
        }

        for (const cand of candidates) {
          const fw = evaluateMonolithDriftFirewall({
            filePathOrTitle: cand.filePathOrTitle,
            markdownContent: cand.markdownContent,
            action: ctx.action,
            maxLiveStateChars,
            hardMaxMarkdownChars,
            maxAppendSessionHeaders,
            isColdArchiveDestination,
          });
          if (!fw.allowed) {
            violation = {
              ruleId: rule.id,
              ruleName: rule.name,
              ruleType: rule.ruleType,
              severity: rule.severity,
              code: 'MONOLITH_DRIFT_BLOCKED',
              message: `Anti-Monolith Drift Firewall blocked '${ctx.action}': ${fw.reasons.join('; ')}.`,
              remediation: fw.remediation,
            };
            break;
          }
        }
      }
    } else if (rule.ruleType === 'recursive_handoff_contract') {
      const cleanAction = ctx.action.trim().toLowerCase();
      const isWildcardOnly =
        rule.targetActions.length === 1 && rule.targetActions[0].trim() === '*';
      const handoffActions = new Set([
        'create_handoff_thread',
        'update_handoff_thread',
        'post_thread_message',
        'handoff_update',
      ]);
      const looksLikeHandoffPayload =
        payload.awaitingActor !== undefined ||
        payload.verdict !== undefined ||
        payload.kind !== undefined ||
        Boolean(ctx.targetThread);

      if (!isWildcardOnly || handoffActions.has(cleanAction) || looksLikeHandoffPayload) {
        const hc = evaluateRecursiveHandoffContract({
          action: ctx.action,
          kind: typeof payload.kind === 'string' ? payload.kind : undefined,
          status:
            typeof payload.status === 'string'
              ? payload.status
              : ctx.targetThread?.status,
          verdict:
            typeof payload.verdict === 'string'
              ? payload.verdict
              : ctx.targetThread?.verdict,
          awaitingActor:
            typeof payload.awaitingActor === 'string'
              ? payload.awaitingActor
              : undefined,
          summary: typeof payload.summary === 'string' ? payload.summary : undefined,
          bodyMarkdown:
            typeof payload.bodyMarkdown === 'string'
              ? payload.bodyMarkdown
              : typeof payload.message === 'string'
                ? payload.message
                : undefined,
          lastCommitSha:
            typeof payload.lastCommitSha === 'string' ? payload.lastCommitSha : null,
          subjectRef:
            ctx.subjectRef ||
            (typeof payload.subjectRef === 'string' ? payload.subjectRef : null),
          maxSummaryChars: Number(rule.config.maxSummaryChars ?? 1_200),
          requireEvidenceTagsOnDiagnostics:
            rule.config.requireEvidenceTagsOnDiagnostics !== false,
          requireProofOnVerified: rule.config.requireProofOnVerified !== false,
        });

        if (!hc.allowed) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'RECURSIVE_HANDOFF_VIOLATION',
            message: `Recursive Handoff Contract failed on '${ctx.action}': ${hc.violations.join('; ')}.`,
            remediation: hc.remediation,
          };
        }
      }
    } else if (rule.ruleType === 'protected_paths') {
      const configuredPaths = asStringArray(rule.config.protectedPaths);
      const protectedPaths =
        configuredPaths.length > 0 ? configuredPaths : DEFAULT_PROTECTED_PATHS;
      const configuredVerifiers = asStringArray(rule.config.independentVerifiers);
      const independentVerifiers =
        configuredVerifiers.length > 0 ? configuredVerifiers : DEFAULT_INDEPENDENT_VERIFIERS;

      const candidatePaths: string[] = [];
      if (Array.isArray(payload.files)) {
        for (const entry of payload.files) {
          if (entry && typeof entry === 'object') {
            const rec = entry as Record<string, unknown>;
            const fp = String(rec.filePath || rec.path || '').trim();
            if (fp) candidatePaths.push(fp);
          }
        }
      }
      if (Array.isArray(payload.filePaths)) {
        candidatePaths.push(...asStringArray(payload.filePaths));
      }
      if (typeof payload.filePath === 'string' && payload.filePath.trim()) {
        candidatePaths.push(payload.filePath.trim());
      }

      if (candidatePaths.length > 0) {
        const pathGuard = evaluateProtectedPathGuard({
          actor: ctx.actor,
          filePaths: candidatePaths,
          protectedPaths,
          independentVerifiers,
        });
        if (!pathGuard.allowed) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: 'PROTECTED_PATH_DENIED',
            message: pathGuard.message,
            remediation:
              'Builders cannot modify protected acceptance tests or workflow contracts. Raise TEST_DISPUTED via POST /api/autonomy/disputes for independent review.',
          };
        }
      }
    } else if (rule.ruleType === 'equivalent_failure_cap') {
      const maxEquivalentFailures = Math.max(1, Number(rule.config.maxEquivalentFailures ?? 2));
      const taskKey = String(payload.taskKey || ctx.subjectRef || '').trim();
      const failureSignature = String(payload.failureSignature || '').trim();
      const approachChanged = Boolean(payload.approachChanged);

      if (taskKey && failureSignature && Array.isArray(ctx.recentFailureAttempts)) {
        const priorForTask = ctx.recentFailureAttempts.filter(
          (a) => a.taskKey.trim().toLowerCase() === taskKey.toLowerCase()
        );
        const stopEval = evaluateEquivalentFailureStop({
          priorAttempts: priorForTask,
          incomingSignature: failureSignature,
          incomingApproachChanged: approachChanged,
          maxEquivalentFailures,
        });
        if (!stopEval.allowed) {
          violation = {
            ruleId: rule.id,
            ruleName: rule.name,
            ruleType: rule.ruleType,
            severity: rule.severity,
            code: stopEval.code,
            message: stopEval.message,
            remediation:
              'Stop retrying the same failing approach. Document a new approach (approachChanged=true) or escalate task status to BLOCKED.',
          };
        }
      }
    }

    // Also flag ORPHANED lock state cleanly when checking require_lock
    if (
      rule.ruleType === 'require_lock' &&
      violation?.code === 'LOCK_NOT_HELD' &&
      typeof rule.config.lockKey === 'string'
    ) {
      const targetKey = rule.config.lockKey.trim().toLowerCase();
      const orphanedMatch = ctx.activeLocks.find(
        (l) =>
          l.lockKey.toLowerCase() === targetKey &&
          matchesProject(l.projectId, ctx.projectId) &&
          l.leaseState === 'orphaned'
      );
      if (orphanedMatch) {
        violation = {
          ...violation,
          code: 'LOCK_ORPHANED_REASSIGN_REQUIRED',
          message: `Lock '${orphanedMatch.lockKey}' expired (held by '${orphanedMatch.holderActor}') and is ORPHANED. Silent auto-steal is blocked.`,
          remediation: `Inspect workspace for '${orphanedMatch.holderActor}' and run POST /api/autonomy/locks/reassign before executing '${ctx.action}'.`,
        };
      }
    }

    if (violation) {
      if (rule.severity === 'warn') {
        warnings.push(violation);
      } else {
        blockingViolations.push(violation);
      }
    }
  }

  const allowed = blockingViolations.length === 0;
  return {
    allowed,
    statusCode: allowed ? 200 : 409,
    checkedRuleIds,
    blockingViolations,
    warnings,
    activeInvariants,
  };
}

/**
 * Compile Tier 3 bounded behavioral invariants for a project (hard-capped to prevent prompt bloat).
 */
export function compileBoundedInvariants(
  rules: EnforcementRuleSpec[],
  projectId: string
): {
  invariants: Array<{ ruleId: string; name: string; text: string }>;
  totalChars: number;
  droppedCount: number;
  markdownBlock: string;
} {
  const candidates = rules.filter(
    (r) => r.enabled && r.ruleType === 'brief_invariant' && matchesProject(r.projectId, projectId)
  );

  const invariants: Array<{ ruleId: string; name: string; text: string }> = [];
  let totalChars = 0;
  let droppedCount = 0;

  for (const r of candidates) {
    const text = String(r.config.invariantText || r.description || r.name).trim();
    if (!text) continue;
    if (
      invariants.length >= MAX_BRIEF_INVARIANTS ||
      totalChars + text.length > MAX_BRIEF_INVARIANTS_CHARS
    ) {
      droppedCount++;
      continue;
    }
    invariants.push({ ruleId: r.id, name: r.name, text });
    totalChars += text.length;
  }

  const markdownBlock =
    invariants.length === 0
      ? ''
      : [
          '## Active Guardrail Invariants (Bounded)',
          ...invariants.map((inv, idx) => `${idx + 1}. **${inv.name}**: ${inv.text}`),
        ].join('\n');

  return { invariants, totalChars, droppedCount, markdownBlock };
}

/**
 * Enforce anti-drift closure integrity on Guardrail Incidents:
 * An incident can ONLY transition to 'enforced' when linked to an active EnforcementRule.
 */
export function validateIncidentStatusTransition(input: {
  nextStatus: GuardrailIncidentStatus;
  linkedRuleId: string | null | undefined;
  linkedRuleEnabled?: boolean;
}): { ok: true } | { ok: false; error: string } {
  if (input.nextStatus !== 'enforced') {
    return { ok: true };
  }
  if (!input.linkedRuleId) {
    return {
      ok: false,
      error:
        "Cannot mark an incident 'enforced' without linking it to an active Enforcement Rule. Keep it as 'agreed' until enforced in code/rules.",
    };
  }
  if (input.linkedRuleEnabled === false) {
    return {
      ok: false,
      error:
        "Linked Enforcement Rule is currently paused. Enable the rule before marking this incident 'enforced'.",
    };
  }
  return { ok: true };
}
