import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  SESSION_AWARENESS_LOCK_PREFIX,
  SESSION_AWARENESS_PROOF_KIND,
  buildSessionAwarenessLockKey,
  compileMissionControlPacket,
  computeSha256Hex,
  shardMonolithicDocument,
  type DecisionLedgerEntryInput,
  type MissionControlInvariantInput,
  type MissionControlLockSummary,
  type MissionControlPacket,
  type MissionControlProofSummary,
  type MissionControlThreadSummary,
  type ShardMonolithResult,
} from '../lib/recursiveWorkflowEngine';
import { createInitialWorkspace } from '../lib/seedData';
import {
  fetchTargetedNotionPages,
  getNotionConnectionStatus,
} from './notionConnector';
import {
  listActiveResourceLocks,
  listEnforcementRules,
  listGateProofReceipts,
  recordGateProofReceipt,
  upsertEnforcementRule,
  upsertGuardrailIncident,
} from './guardrailService';
import type {
  GateProofReceiptRecord,
  MissionControlAwarenessLease,
  MissionControlOverviewResponse,
  MonolithShardReceiptRecord,
  NotionDatabase,
  ResourceLockRecord,
} from '../types/notion';

export const CANONICAL_AILIVE_PROJECT_ID = 'x4_AiLive';
export const CANONICAL_AILIVE_PAGE_ID = 'page_proj_x4_ailive';
export const CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID = 'page_spec_recursive_workflow_001';
export const RECURSIVE_NOTION_PAGE_UUID = '42d4618e-d15b-81ab-ae85-fdc9e254978d';

const DEFAULT_AILIVE_BOARD_MARKDOWN = [
  '# x4_AiLive — Single-Board Mission Control',
  '',
  '## CONTRACT - READ FIRST',
  '- **Single Canonical Entrypoint**: Every Claude, Codex, or MCP session bootstraps from this board (`bootstrap_agent_session`) before mutating files or threads.',
  '- **Close Previous Feedback Loop First**: Verify or resolve open blockers/unanswered handoff batons before starting new feature slices.',
  '- **Zero Local 500 KB Monoliths**: Never maintain local `SESSION_HANDOFF.md`, `ROADMAP.md`, or append-only session worklogs. Overwrite `## STATE` in place (`<= 1,500` chars) and shard verbose history to SHA-256 Cold Archive.',
  '',
  '## STATE',
  '- Active Project: `x4_AiLive` (X4 Foundations AI Live Realm, Council & Dispatch Mod)',
  '- Build & Runtime Baseline: `SAYDO-ROOT` + `PAPER-LITE-1` active; `DISPATCH-1 Stage B` AUTO order reader ruled active once `SAYDO-ROOT` lands (`DEC-241`).',
  '- Active Blocking Rulings: `DEC-240` (`COUNCIL-BUILD-1` faction funding) and `DEC-238` (`COUNCIL-BUILD-2` governor shipyard commissions) hold autonomous council ship orders until Ken rules; vanilla X4 build AI remains untouched under Default-in-Force.',
  '- Unblocked Default-in-Force Lanes: `DEC-242` (`DEFECT-OWN-1`: own officers never defect; turned moles remain in place) — safe to continue loyalty & dispatch telemetry work.',
  '- Infrastructure: Folio Guardrail Gates + College 3x3 Mini-PC private runner profile active.',
  '',
  '## THE QUEUE',
  '1. Close open `[REPRODUCED]` / `[HYPOTHESIS]` diagnostic handoffs on the Agent Board with explicit `awaitingActor` and commit/test `subjectRef`.',
  '2. Keep `AiLive - Decision ledger: questions waiting on Ken` updated whenever a new architectural ambiguity arises — always declare a safe `Default in force` policy.',
  '3. Shard any legacy local `SESSION_HANDOFF.md` or `ROADMAP.md` dumps through `ingest_and_shard_monolith`.',
].join('\n');

const DEFAULT_RECURSIVE_WORKFLOW_SPEC_MARKDOWN = [
  '# 001 — Recursive Intelligence Ecosystem: Universal Agent Workflow',
  '',
  '## STATE',
  '- Source: Synthesized Claude + Codex Human-Free R&D Handoff Architecture (`42d4618e-d15b-81ab-ae85-fdc9e254978d`) integrated directly into Folio Guardrails & MCP.',
  '- Pipeline: `CLASSIFY -> BASELINE -> RECONCILE -> PLAN -> IMPLEMENT -> VALIDATE -> REVIEW -> CLOSE -> AAR`.',
  '- Enforcement Status: Active across Folio MCP, External CLI/Git Hooks, and Checkout-Free GitHub Changesets.',
  '',
  '## Core Mechanical Gates (Replacing Fragile Session Prompts)',
  '1. **Forced Turn-0 Situational Awareness (`require_session_awareness`)**: Agents receive a `<5,800`-char single-board Mission Control Packet (`Contract` + verbatim `## STATE` + `Decision Ledger` with `Default in force` + `Ranked Queue`) and a deterministic `awarenessToken` (`aw_<sha256_12>`). If blocking decisions or invariants change, the token rotates automatically.',
  '2. **Anti-500KB Local Monolith Firewall (`anti_monolith_drift`)**: Rejects bloated `SESSION_HANDOFF.md`, `ROADMAP.md`, and multi-session append sprawl (`409 MONOLITH_DRIFT_BLOCKED`). `ingest_and_shard_monolith` archives 100% verbatim text in `ColdArchiveSnapshot` (SHA-256 verified), distills `## STATE` (`<= 1,500` chars), and promotes open tasks to structured `AgentThread`s.',
  '3. **Human-Free Claude <-> Codex Baton (`recursive_handoff_contract`)**: Every non-terminal handoff must name a concrete `awaitingActor` (`codex-swe`, `claude-architect`, `human-ken`), tag failure claims `[REPRODUCED]` or `[HYPOTHESIS]`, attach `lastCommitSha`/`subjectRef` on `VERIFIED` closure, and keep summaries `<= 1,200` chars.',
].join('\n');

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

let seedPromise: Promise<void> | null = null;

/**
 * Idempotently seeds the canonical `x4_AiLive` Single-Board Mission Control page,
 * the `001 — Recursive Intelligence Ecosystem` spec page, and the 3 default mechanical
 * Recursive R&D Enforcement Rules (only when no recursive rules exist yet).
 */
export async function ensureRecursiveMissionControlSeed(prisma: PrismaClient): Promise<void> {
  if (seedPromise) {
    await seedPromise;
    return;
  }
  seedPromise = (async () => {
    try {
      const [ailiveDoc, recursiveDoc, decisionLedgerDoc] = await Promise.all([
        prisma.agentDocumentIndex.findUnique({ where: { id: CANONICAL_AILIVE_PAGE_ID } }),
        prisma.agentDocumentIndex.findUnique({ where: { id: CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID } }),
        prisma.agentDocumentIndex.findUnique({ where: { id: 'page_decision_ledger' } }),
      ]);

      if (!ailiveDoc) {
        await prisma.agentDocumentIndex
          .create({
            data: {
              id: CANONICAL_AILIVE_PAGE_ID,
              workspaceId: 'default',
              title: 'x4_AiLive — Single-Board Mission Control',
              icon: '🛰️',
              pageType: 'page',
              markdown: DEFAULT_AILIVE_BOARD_MARKDOWN,
              tags: JSON.stringify(['AiLive', 'Mission Control', 'Forced Awareness']),
              compactionImmune: true,
            },
          })
          .catch(() => null);
      }

      if (!recursiveDoc) {
        await prisma.agentDocumentIndex
          .create({
            data: {
              id: CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID,
              workspaceId: 'default',
              title: '001 — Recursive Intelligence Ecosystem: Universal Agent Workflow',
              icon: '♾️',
              pageType: 'page',
              markdown: DEFAULT_RECURSIVE_WORKFLOW_SPEC_MARKDOWN,
              tags: JSON.stringify(['Recursive R&D', 'Claude', 'Codex', 'Handoff Contract']),
              compactionImmune: true,
            },
          })
          .catch(() => null);
      }

      if (!decisionLedgerDoc) {
        const seedWs = createInitialWorkspace();
        const ledgerSeed = seedWs.pages.page_decision_ledger;
        if (ledgerSeed?.database) {
          await prisma.agentDocumentIndex
            .create({
              data: {
                id: 'page_decision_ledger',
                workspaceId: 'default',
                title: ledgerSeed.title,
                icon: ledgerSeed.icon || '🗂️',
                pageType: 'database',
                markdown:
                  'AiLive Decision Ledger: open architectural questions waiting on Ken with blocking status and Default-in-Force rulings.',
                dbJson: JSON.stringify(ledgerSeed.database),
                tags: JSON.stringify(['AiLive', 'Decisions', 'Default in Force']),
                compactionImmune: true,
              },
            })
            .catch(() => null);
        }
      }

      // Seed the 3 mechanical Recursive R&D rules ONLY if none of the 3 recursive rule types exist yet
      const existingRecursiveCount = await prisma.enforcementRule.count({
        where: {
          workspaceId: 'default',
          ruleType: {
            in: [
              'require_session_awareness',
              'anti_monolith_drift',
              'recursive_handoff_contract',
            ],
          },
        },
      });

      if (existingRecursiveCount === 0) {
        // 1. Anti-500KB Local Monolith Drift Firewall (active globally on both MCP & external hooks)
        const monolithRule = await upsertEnforcementRule(prisma, {
          projectId: 'global',
          name: 'Anti-500KB Local Monolith Firewall',
          description:
            'Mechanically blocks raw SESSION_HANDOFF.md, ROADMAP.md, and multi-session append logs (>12 KB or >=4 stacked session headers) across MCP, CLI hooks, and GitHub Changesets; routes agents to ingest_and_shard_monolith.',
          ruleType: 'anti_monolith_drift',
          enforcementPlane: 'both',
          targetActions: ['*'],
          config: {
            maxLiveStateChars: 12000,
            hardMaxMarkdownChars: 48000,
            maxAppendSessionHeaders: 4,
          },
          severity: 'block',
          enabled: true,
          createdBy: 'Recursive Workflow Bootstrap',
        });

        // 2. Forced Turn-0 Situational Awareness Bootstrap (scoped to x4_AiLive so existing global tests/flows aren't disrupted unexpectedly, while protecting x4_AiLive turn-0 writes!)
        await upsertEnforcementRule(prisma, {
          projectId: CANONICAL_AILIVE_PROJECT_ID,
          name: 'Forced Session Awareness Bootstrap (AiLive)',
          description:
            'Requires Claude/Codex agents mutating x4_AiLive to hold a current Mission Control awarenessToken (aw_<sha256_12>), automatically embedding the <5.8 KB single-board packet on turn-0 409 remediation.',
          ruleType: 'require_session_awareness',
          enforcementPlane: 'both',
          targetActions: ['*'],
          config: {
            maxAgeMinutes: 240,
            requireCurrentDigest: true,
          },
          severity: 'block',
          enabled: true,
          createdBy: 'Recursive Workflow Bootstrap',
        });

        // 3. Recursive Human-Free R&D Handoff Baton Contract
        await upsertEnforcementRule(prisma, {
          projectId: 'global',
          name: 'Recursive Human-Free R&D Handoff Baton',
          description:
            'Enforces explicit awaitingActor (never "any"), [REPRODUCED]/[HYPOTHESIS] tags on blockers, commit/test subjectRef on VERIFIED closures, and <=1,200-char in-place summaries.',
          ruleType: 'recursive_handoff_contract',
          enforcementPlane: 'folio_mcp',
          targetActions: ['create_handoff_thread', 'update_handoff_thread'],
          config: {
            maxSummaryChars: 1200,
            requireEvidenceTagsOnDiagnostics: true,
            requireProofOnVerified: true,
          },
          severity: 'block',
          enabled: true,
          createdBy: 'Recursive Workflow Bootstrap',
        });

        // 4. Bounded Tier-3 Behavioral Invariant
        await upsertEnforcementRule(prisma, {
          projectId: 'global',
          name: 'Single-Board STATE & Default-in-Force Discipline',
          description:
            'Overwrite ## STATE in place (<=1,500 chars), close prior feedback loops before new features, and follow Decision Ledger Default-in-Force rulings without stalling.',
          ruleType: 'brief_invariant',
          enforcementPlane: 'brief_only',
          targetActions: ['*'],
          config: {
            invariantText:
              'Overwrite ## STATE in place (<=1,500 chars); never create monolithic local SESSION_HANDOFF.md/ROADMAP.md dumps; obey Decision Ledger Default-in-Force policies on open questions.',
          },
          severity: 'warn',
          enabled: true,
          createdBy: 'Recursive Workflow Bootstrap',
        });

        if (monolithRule.ok) {
          const existingIncidents = await prisma.guardrailIncident.count({
            where: { workspaceId: 'default' },
          });
          if (existingIncidents === 0) {
            await upsertGuardrailIncident(prisma, {
              projectId: CANONICAL_AILIVE_PROJECT_ID,
              title: 'Agents ignore GitHub Projects and dump 500 KB local SESSION_HANDOFF.md / ROADMAP.md monoliths',
              summary:
                'Under context pressure, coding agents bypass pull-based project boards and append every session transcript to local markdown monoliths, blowing >125k context tokens and requiring repeated manual session instructions.',
              causedBy: 'Unbounded local filesystem writes & missing turn-0 forced awareness gate',
              raisedBy: 'Ken Smith',
              evidence:
                '[REPRODUCED] 500 KB local session handoff/roadmap files accumulated across multi-agent sessions when GitHub Projects GraphQL context was absent at turn 0.',
              impact:
                'Severe attention dilution, drifted agent decisions, and constant manual re-prompting overhead.',
              counterpartyResponse:
                'Replaced prompt-only reminders with mechanical Anti-Monolith Drift Firewall + SHA-256 Auto-Sharder + Turn-0 Forced Awareness Packet.',
              agreedRule:
                'Block monolithic handoff/roadmap writes (>12 KB or >=4 session headers) and auto-shard to ColdArchiveSnapshot while enforcing <=1,500-char ## STATE.',
              enforcementMode: 'folio_mcp_gate',
              linkedRuleId: monolithRule.rule.id,
              status: 'enforced',
            });
          }
        }
      }
    } finally {
      seedPromise = null;
    }
  })();

  await seedPromise;
}

/**
 * Extracts structured Decision Ledger entries (`Blocks work` + `Default in force`)
 * from `page_decision_ledger` in `AgentDocumentIndex` (or falls back to canonical seed).
 */
export async function loadDecisionLedgerEntries(
  prisma: PrismaClient
): Promise<DecisionLedgerEntryInput[]> {
  const doc = await prisma.agentDocumentIndex.findUnique({
    where: { id: 'page_decision_ledger' },
  });

  let dbObj: NotionDatabase | null = doc?.dbJson
    ? safeJsonParse<NotionDatabase | null>(doc.dbJson, null)
    : null;

  if (!dbObj || !dbObj.rows) {
    const fallbackWs = createInitialWorkspace();
    dbObj = fallbackWs.pages.page_decision_ledger?.database ?? null;
  }
  if (!dbObj || !dbObj.rows) return [];

  // Map property names to IDs dynamically so custom or synced Notion columns also work
  const propIdByName = new Map<string, string>();
  for (const prop of dbObj.properties || []) {
    propIdByName.set(prop.name.trim().toLowerCase(), prop.id);
  }

  const getPropId = (fallbackId: string, ...names: string[]): string => {
    for (const n of names) {
      const hit = propIdByName.get(n.toLowerCase());
      if (hit) return hit;
    }
    return fallbackId;
  };

  const decisionKey = getPropId('dl_decision', 'decision', 'question', 'title', 'name');
  const refKey = getPropId('dl_ref', 'ref', 'id', 'code');
  const areaKey = getPropId('dl_area', 'area', 'domain', 'category');
  const statusKey = getPropId('dl_status', 'status', 'state');
  const blocksKey = getPropId('dl_blocks_work', 'blocks work', 'blocking');
  const defaultKey = getPropId('dl_default', 'default in force', 'default policy', 'default');
  const recKey = getPropId('dl_recommendation', 'my recommendation', 'recommendation');
  const ansKey = getPropId('dl_kens_answer', "ken's answer", 'answer', 'ruling');
  const askedKey = getPropId('dl_asked', 'asked', 'date');

  const entries: DecisionLedgerEntryInput[] = [];
  for (const row of Object.values(dbObj.rows)) {
    if (!row || !row.properties) continue;
    const props = row.properties as Record<string, unknown>;
    const decisionText = String(props[decisionKey] ?? '').trim();
    if (!decisionText) continue;

    entries.push({
      id: row.id,
      ref: String(props[refKey] ?? row.id).trim(),
      decision: decisionText,
      area: String(props[areaKey] ?? 'General').trim(),
      status: String(props[statusKey] ?? 'Open').trim(),
      blocksWork: Boolean(props[blocksKey]),
      defaultInForce: String(props[defaultKey] ?? '').trim(),
      recommendation: String(props[recKey] ?? '').trim() || undefined,
      humanAnswer: String(props[ansKey] ?? '').trim() || undefined,
      askedDate: String(props[askedKey] ?? '').trim() || undefined,
    });
  }

  // Sort: Open blocking first, then Open default-in-force, then Answered
  entries.sort((a, b) => {
    const aOpen = a.status.toLowerCase() === 'open' ? 0 : 1;
    const bOpen = b.status.toLowerCase() === 'open' ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.blocksWork !== b.blocksWork) return a.blocksWork ? -1 : 1;
    return b.ref.localeCompare(a.ref);
  });

  return entries;
}

async function resolveProjectStateDoc(
  prisma: PrismaClient,
  projectId: string
): Promise<{
  resolvedProjectId: string;
  projectTitle: string;
  statePageTitle: string;
  statePageMarkdown: string;
  availableProjects: Array<{ id: string; title: string }>;
}> {
  const docs = await prisma.agentDocumentIndex.findMany({
    where: { workspaceId: 'default', isColdArchived: false },
    select: { id: true, title: true, markdown: true, pageType: true },
    orderBy: { updatedAt: 'desc' },
    take: 80,
  });

  const availableProjects: Array<{ id: string; title: string }> = [
    { id: CANONICAL_AILIVE_PROJECT_ID, title: 'x4_AiLive — Single-Board Mission Control' },
    { id: 'global', title: 'Global Workspace & Recursive R&D Ecosystem' },
  ];

  for (const d of docs) {
    if (
      d.id === CANONICAL_AILIVE_PAGE_ID ||
      d.id === 'page_decision_ledger' ||
      d.pageType === 'database'
    ) {
      continue;
    }
    if (
      d.id.startsWith('page_proj_') ||
      /\b(?:mission control|rollout|roadmap|architecture|ecosystem)\b/i.test(d.title)
    ) {
      if (!availableProjects.some((p) => p.id === d.id)) {
        availableProjects.push({ id: d.id, title: d.title });
      }
    }
  }

  const norm = (projectId || CANONICAL_AILIVE_PROJECT_ID).trim();
  const normLow = norm.toLowerCase();

  let matchedDoc =
    docs.find((d) => d.id.toLowerCase() === normLow) ??
    (normLow === 'x4_ailive' || normLow === 'ailive' || normLow === 'ai_live'
      ? docs.find((d) => d.id === CANONICAL_AILIVE_PAGE_ID) ??
        docs.find((d) => /\bailive\b/i.test(d.title))
      : normLow === 'global'
        ? docs.find((d) => d.id === CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID) ??
          docs.find((d) => d.id === CANONICAL_AILIVE_PAGE_ID)
        : docs.find((d) => d.title.toLowerCase().includes(normLow)));

  if (!matchedDoc) {
    matchedDoc = docs.find((d) => d.id === CANONICAL_AILIVE_PAGE_ID);
  }

  const resolvedProjectId =
    normLow === 'ailive' || normLow === 'ai_live' || normLow === 'x4_ailive'
      ? CANONICAL_AILIVE_PROJECT_ID
      : norm || CANONICAL_AILIVE_PROJECT_ID;

  const projectTitle =
    resolvedProjectId === CANONICAL_AILIVE_PROJECT_ID
      ? 'x4_AiLive — Single-Board Mission Control'
      : matchedDoc?.title || resolvedProjectId;

  return {
    resolvedProjectId,
    projectTitle,
    statePageTitle: matchedDoc?.title || projectTitle,
    statePageMarkdown: matchedDoc?.markdown || DEFAULT_AILIVE_BOARD_MARKDOWN,
    availableProjects: availableProjects.slice(0, 8),
  };
}

/**
 * Compiles the live `<5,800`-char Forced Awareness Mission Control Packet for any project.
 * Also used by `evaluateLiveGate` to verify `awarenessToken` freshness and embed
 * turn-0 awareness automatically on `409 SESSION_AWARENESS_REQUIRED` responses.
 */
export async function compileLiveProjectMissionControlPacket(
  prisma: PrismaClient,
  projectId = CANONICAL_AILIVE_PROJECT_ID
): Promise<MissionControlPacket> {
  await ensureRecursiveMissionControlSeed(prisma);

  const [projectDoc, decisions, rules, locks, proofs, threadRows] = await Promise.all([
    resolveProjectStateDoc(prisma, projectId),
    loadDecisionLedgerEntries(prisma),
    listEnforcementRules(prisma, { projectId, onlyEnabled: true }),
    listActiveResourceLocks(prisma, { projectId }),
    listGateProofReceipts(prisma, { projectId, limit: 25 }),
    prisma.agentThread.findMany({
      where: { archivedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    }),
  ]);

  const invariants: MissionControlInvariantInput[] = rules
    .filter((r) => r.enabled)
    .slice(0, 8)
    .map((r) => ({
      ruleId: r.id,
      name: r.name,
      text:
        r.ruleType === 'brief_invariant'
          ? String(r.config.invariantText || r.description || r.name)
          : r.description || `${r.ruleType} (${r.enforcementPlane})`,
    }));

  const activeThreads: MissionControlThreadSummary[] = threadRows.map((t) => ({
    id: t.id,
    title: t.title,
    kind: t.kind,
    priority: t.priority,
    status: t.status,
    verdict: t.verdict,
    fromAgent: t.fromAgent,
    toAgent: t.toAgent,
    claimedBy: t.claimedBy,
    awaitingActor: t.awaitingActor,
    lastCommitSha: t.lastCommitSha,
    summary: t.summary,
    updatedAt: t.updatedAt.toISOString(),
  }));

  const activeLocks: MissionControlLockSummary[] = locks.map((l) => ({
    lockKey: l.lockKey,
    holderActor: l.holderActor,
    purpose: l.purpose,
    expiresAt: l.expiresAt,
  }));

  const recentProofs: MissionControlProofSummary[] = proofs.map((p) => ({
    proofKind: p.proofKind,
    subjectRef: p.subjectRef,
    status: p.status,
    createdAt: p.createdAt,
  }));

  return compileMissionControlPacket({
    projectId: projectDoc.resolvedProjectId,
    projectTitle: projectDoc.projectTitle,
    statePageTitle: projectDoc.statePageTitle,
    statePageMarkdown: projectDoc.statePageMarkdown,
    invariants,
    decisions,
    activeThreads,
    activeLocks,
    recentProofs,
  });
}

/**
 * Full Mission Control Overview DTO for the Guardrails & Gates Mission Control UI.
 */
export async function getMissionControlOverview(
  prisma: PrismaClient,
  projectId = CANONICAL_AILIVE_PROJECT_ID
): Promise<MissionControlOverviewResponse> {
  await ensureRecursiveMissionControlSeed(prisma);

  const [projectDoc, packet, allLocks, allRules, coldSnapshots, notionStatus] = await Promise.all([
    resolveProjectStateDoc(prisma, projectId),
    compileLiveProjectMissionControlPacket(prisma, projectId),
    listActiveResourceLocks(prisma, { projectId: 'all' }),
    listEnforcementRules(prisma),
    prisma.coldArchiveSnapshot.findMany({
      where: {
        workspaceId: 'default',
        triggerReason: { in: ['monolith_firewall_shard', 'codex_mcp', 'char_limit', 'manual'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
    }),
    getNotionConnectionStatus(prisma),
  ]);

  const activeAwarenessSessions: MissionControlAwarenessLease[] = allLocks
    .filter((l) => l.lockKey.toLowerCase().startsWith(SESSION_AWARENESS_LOCK_PREFIX))
    .map((l) => {
      const meta = safeJsonParse<{ clientLabel?: string; awarenessToken?: string }>(l.purpose, {});
      const token = l.leaseToken || meta.awarenessToken || '';
      return {
        lockId: l.id,
        actor: l.holderActor,
        projectId: l.projectId,
        awarenessToken: token,
        isCurrentDigest: token === packet.awarenessToken,
        clientLabel: meta.clientLabel || 'MCP Agent Session',
        acquiredAt: l.acquiredAt,
        expiresAt: l.expiresAt,
        remainingSeconds: l.remainingSeconds,
      };
    });

  const recentShardReceipts: MonolithShardReceiptRecord[] = coldSnapshots.map((snap) => {
    const savedPercent =
      snap.originalChars > 0
        ? Math.max(
            0,
            Math.min(
              99,
              Math.round(((snap.originalChars - snap.digestChars) / snap.originalChars) * 100)
            )
          )
        : 0;
    const decisionMatches = snap.digestMarkdown.match(/\bDEC-\d+\b/gi) || [];
    const queueMatches = snap.digestMarkdown.match(/^\s*-\s+\[\s?\]/gm) || [];
    return {
      archiveId: snap.id,
      pageId: snap.sourceId,
      sourceTitle: snap.sourceTitle,
      originalChars: snap.originalChars,
      originalBytes: Buffer.byteLength(snap.verbatimMarkdown, 'utf8'),
      shardedChars: snap.digestChars,
      savedPercent,
      sha256Hash: snap.sha256Hash,
      verifiedIntegrity: computeSha256Hex(snap.verbatimMarkdown) === snap.sha256Hash,
      promotedThreadsCount: queueMatches.length,
      extractedDecisionsCount: new Set(decisionMatches.map((m) => m.toUpperCase())).size,
      createdAt: snap.createdAt.toISOString(),
    };
  });

  const activeRecursiveRules = allRules.filter((r) =>
    [
      'require_session_awareness',
      'anti_monolith_drift',
      'recursive_handoff_contract',
      'brief_invariant',
    ].includes(r.ruleType)
  );

  return {
    projectId: projectDoc.resolvedProjectId,
    projectTitle: projectDoc.projectTitle,
    availableProjects: projectDoc.availableProjects,
    packet: {
      ...packet,
      // Include all decisions (open + answered) for the UI Decision Ledger table while keeping open counts exact
      openDecisions: await loadDecisionLedgerEntries(prisma),
    },
    activeAwarenessSessions,
    recentShardReceipts,
    activeRecursiveRules,
    notionDiagnostics: {
      connected: notionStatus.connected,
      connectedCount: notionStatus.connectedCount,
      workspaceName: notionStatus.workspaceName,
      oauthConfigured: notionStatus.oauthConfigured,
      tokenConfigured: notionStatus.tokenConfigured,
      storedUndecryptableCount: notionStatus.storedUndecryptableCount ?? 0,
      reconnectHint: notionStatus.reconnectHint ?? null,
    },
  };
}

/**
 * Bootstraps an agent's turn-0 situational awareness session:
 * 1. Compiles the bounded `<5,800`-char single-board Mission Control Packet
 * 2. Upserts `ResourceLock` (`session_awareness:<actor>`) storing `leaseToken = packet.awarenessToken`
 * 3. Records a verified `GateProofReceipt` (`proofKind = 'session_awareness_bootstrap'`)
 */
export async function bootstrapAgentSessionAwareness(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    actor: string;
    clientLabel?: string;
    ttlMinutes?: number;
  }
): Promise<{
  ok: true;
  packet: MissionControlPacket;
  lease: ResourceLockRecord;
  proof: GateProofReceiptRecord;
}> {
  const actor = String(input.actor || 'codex-swe').trim().slice(0, 80) || 'codex-swe';
  const requestedProject = String(input.projectId || CANONICAL_AILIVE_PROJECT_ID).trim();
  const packet = await compileLiveProjectMissionControlPacket(prisma, requestedProject);
  const lockKey = buildSessionAwarenessLockKey(actor);
  const ttlMinutes = Math.max(5, Math.min(720, Math.round(Number(input.ttlMinutes ?? 240))));
  const now = new Date();
  const nowMs = now.getTime();
  const expiresAt = new Date(nowMs + ttlMinutes * 60_000);
  const purposeJson = JSON.stringify({
    clientLabel: String(input.clientLabel || 'Turn-0 Forced Awareness Bootstrap').slice(0, 120),
    awarenessToken: packet.awarenessToken,
    governanceDigestHash: packet.governanceDigestHash.slice(0, 24),
  });

  const upserted = await prisma.resourceLock.upsert({
    where: {
      workspaceId_projectId_lockKey: {
        workspaceId: 'default',
        projectId: packet.projectId,
        lockKey,
      },
    },
    create: {
      workspaceId: 'default',
      projectId: packet.projectId,
      lockKey,
      holderActor: actor,
      purpose: purposeJson,
      leaseToken: packet.awarenessToken,
      acquiredAt: now,
      expiresAt,
    },
    update: {
      holderActor: actor,
      purpose: purposeJson,
      leaseToken: packet.awarenessToken,
      acquiredAt: now,
      expiresAt,
    },
  });

  const proofRes = await recordGateProofReceipt(prisma, {
    projectId: packet.projectId,
    proofKind: SESSION_AWARENESS_PROOF_KIND,
    subjectRef: packet.awarenessToken,
    status: 'passed',
    source: actor,
    summary: `Bootstrapped Mission Control Packet (${packet.charCount} chars, token ${packet.awarenessToken}) for ${actor}`,
    metrics: {
      charCount: packet.charCount,
      estimatedTokens: packet.estimatedTokens,
      openBlockingDecisionsCount: packet.openBlockingDecisionsCount,
      openDefaultInForceCount: packet.openDefaultInForceCount,
      activeQueueCount: packet.activeQueueCount,
    },
    recordedBy: actor,
  });

  if (!proofRes.ok) {
    throw new Error(proofRes.error);
  }

  return {
    ok: true,
    packet,
    lease: {
      id: upserted.id,
      projectId: upserted.projectId,
      lockKey: upserted.lockKey,
      holderActor: upserted.holderActor,
      purpose: upserted.purpose,
      leaseToken: upserted.leaseToken,
      fencingToken: upserted.fencingToken ?? 1,
      leaseState: 'active',
      leaseMode: upserted.leaseMode === 'shared_read' ? 'shared_read' : 'exclusive',
      reassignedFrom: upserted.reassignedFrom ?? null,
      reassignedReason: upserted.reassignedReason ?? null,
      acquiredAt: upserted.acquiredAt.toISOString(),
      expiresAt: upserted.expiresAt.toISOString(),
      updatedAt: upserted.updatedAt.toISOString(),
      isExpired: false,
      remainingSeconds: Math.max(0, Math.floor((expiresAt.getTime() - nowMs) / 1000)),
    },
    proof: proofRes.proof,
  };
}

/**
 * Zero-Data-Loss Anti-500KB Monolith Auto-Sharder:
 * 1. Shards a raw `SESSION_HANDOFF.md` / `ROADMAP.md` / multi-session dump
 * 2. Persists 100% verbatim text to `ColdArchiveSnapshot` and verifies SHA-256 read-back BEFORE updating live docs
 * 3. Writes the `<2,500`-char canonical `## STATE` replacement to `AgentDocumentIndex` (and `McpPageWriteQueue` if targeting an existing page)
 * 4. Optionally promotes extracted open tasks into structured `AgentThread`s
 */
export async function ingestAndShardMonolith(
  prisma: PrismaClient,
  input: {
    projectId?: string;
    sourceTitle: string;
    targetPageId?: string | null;
    rawMarkdown: string;
    actor?: string;
    promoteThreads?: boolean;
  }
): Promise<
  | {
      ok: true;
      sharded: ShardMonolithResult;
      receipt: MonolithShardReceiptRecord;
      promotedThreadIds: string[];
    }
  | { ok: false; statusCode: number; error: string }
> {
  const sourceTitle = String(input.sourceTitle || '').trim().slice(0, 180);
  const rawMarkdown = String(input.rawMarkdown || '');
  if (!sourceTitle) {
    return { ok: false, statusCode: 400, error: 'sourceTitle is required (e.g. "SESSION_HANDOFF.md").' };
  }
  if (rawMarkdown.trim().length < 40) {
    return {
      ok: false,
      statusCode: 400,
      error: 'rawMarkdown must contain at least 40 characters to shard and archive.',
    };
  }
  if (Buffer.byteLength(rawMarkdown, 'utf8') > 5 * 1024 * 1024) {
    return {
      ok: false,
      statusCode: 413,
      error: 'Monolith payload exceeds 5 MB single-request safety cap.',
    };
  }

  await ensureRecursiveMissionControlSeed(prisma);

  const actor = String(input.actor || 'Workspace Owner').trim().slice(0, 80) || 'Workspace Owner';
  const archiveUniqueId = `arch_mono_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const sharded = shardMonolithicDocument({
    sourceTitle,
    rawMarkdown,
    archiveId: archiveUniqueId,
    defaultNextActor: 'codex-swe',
    stateMaxChars: 1_500,
  });

  const pageId =
    (typeof input.targetPageId === 'string' && input.targetPageId.trim()) ||
    `page_sharded_${sharded.sha256Hash.slice(0, 10)}`;

  // 1. Write 100% verbatim original to ColdArchiveSnapshot FIRST
  const savedArchive = await prisma.coldArchiveSnapshot.create({
    data: {
      id: sharded.archiveId,
      workspaceId: 'default',
      sourceKind: 'page',
      sourceId: pageId,
      sourceTitle,
      sourceIcon: '🗜️',
      triggerReason: 'monolith_firewall_shard',
      actorName: actor,
      summaryEngine: 'deterministic',
      originalChars: sharded.originalChars,
      digestChars: sharded.canonicalReplacementMarkdown.length,
      sha256Hash: sharded.sha256Hash,
      verbatimMarkdown: rawMarkdown,
      digestMarkdown: sharded.canonicalReplacementMarkdown,
      isShelvedFromSearch: false,
    },
  });

  // 2. Hard zero-data-loss verification gate: verify persisted bytes hash identically BEFORE mutating live page
  const persistedHash = computeSha256Hex(savedArchive.verbatimMarkdown);
  if (persistedHash !== sharded.sha256Hash) {
    await prisma.coldArchiveSnapshot.delete({ where: { id: savedArchive.id } }).catch(() => null);
    return {
      ok: false,
      statusCode: 500,
      error: 'Cold archive SHA-256 read-back verification failed; aborted live page replacement.',
    };
  }

  // 3. Upsert bounded `<2,500`-char canonical `## STATE` doc into AgentDocumentIndex
  await prisma.agentDocumentIndex.upsert({
    where: { id: pageId },
    create: {
      id: pageId,
      workspaceId: 'default',
      title: `${sourceTitle} (Sharded STATE)`,
      icon: '🗜️',
      pageType: 'page',
      markdown: sharded.canonicalReplacementMarkdown,
      tags: JSON.stringify(['Sharded Monolith', 'Bounded STATE']),
      isColdArchived: false,
      latestArchiveId: savedArchive.id,
      originalCharsBeforeCompact: sharded.originalChars,
      lastCompactedAt: new Date(),
    },
    update: {
      markdown: sharded.canonicalReplacementMarkdown,
      isColdArchived: false,
      latestArchiveId: savedArchive.id,
      originalCharsBeforeCompact: sharded.originalChars,
      lastCompactedAt: new Date(),
    },
  });

  // Queue client CRDT sync if targeting an existing live workspace page
  if (input.targetPageId && input.targetPageId.trim()) {
    await prisma.mcpPageWriteQueue
      .create({
        data: {
          workspaceId: 'default',
          pageId: input.targetPageId.trim(),
          actorName: actor,
          operation: 'replace_with_digest',
          heading: 'Monolith Sharded to Cold Archive',
          markdownPayload: sharded.canonicalReplacementMarkdown,
          archiveId: savedArchive.id,
          metaJson: JSON.stringify({
            originalChars: sharded.originalChars,
            sha256Hash: sharded.sha256Hash,
            savedPercent: sharded.savedPercent,
          }),
        },
      })
      .catch(() => null);
  }

  // 4. Promote up to 4 extracted open tasks to AgentThread (when promoteThreads !== false)
  const promotedThreadIds: string[] = [];
  if (input.promoteThreads !== false && sharded.extractedQueueItems.length > 0) {
    let channel = await prisma.agentChannel.findFirst({
      where: { slug: { in: ['backend-architecture', 'general', 'handoffs'] } },
    });
    if (!channel) {
      channel = await prisma.agentChannel.findFirst();
    }
    if (!channel) {
      channel = await prisma.agentChannel.create({
        data: {
          slug: 'recursive-rd',
          name: 'Recursive R&D Handoffs',
          description: 'Structured handoff batons promoted from sharded monoliths.',
        },
      });
    }

    for (const item of sharded.extractedQueueItems.slice(0, 4)) {
      const existingSameTitle = await prisma.agentThread.findFirst({
        where: { title: item.title, archivedAt: null },
        select: { id: true },
      });
      if (existingSameTitle) continue;

      const summaryTag = item.evidenceTag || (item.kind === 'blocker' ? '[HYPOTHESIS]' : '');
      const created = await prisma.agentThread.create({
        data: {
          channelId: channel.id,
          title: item.title,
          kind: item.kind,
          priority: item.priority,
          status: item.kind === 'blocker' ? 'blocked' : 'open',
          fromAgent: actor,
          toAgent: item.awaitingActor,
          awaitingActor: item.awaitingActor,
          linkedPageId: pageId,
          tagsJson: JSON.stringify(['sharded-monolith', input.projectId || CANONICAL_AILIVE_PROJECT_ID]),
          summary: `${summaryTag ? `${summaryTag} ` : ''}Promoted from sharded monolith '${sourceTitle}' (archive ${savedArchive.id}).`,
          verdict: 'PENDING',
        },
      });
      promotedThreadIds.push(created.id);
    }
  }

  return {
    ok: true,
    sharded,
    receipt: {
      archiveId: savedArchive.id,
      pageId,
      sourceTitle,
      originalChars: sharded.originalChars,
      originalBytes: sharded.originalBytes,
      shardedChars: sharded.canonicalReplacementMarkdown.length,
      savedPercent: sharded.savedPercent,
      sha256Hash: sharded.sha256Hash,
      verifiedIntegrity: true,
      promotedThreadsCount: promotedThreadIds.length,
      extractedDecisionsCount: sharded.extractedDecisions.length,
      createdAt: savedArchive.createdAt.toISOString(),
    },
    promotedThreadIds,
  };
}

/**
 * Pulls targeted Notion boards (`42d4618e-d15b-81ab-ae85-fdc9e254978d` Recursive Intelligence
 * Ecosystem + `AiLive` pages) via the live Notion API when a decryptable Notion token is active,
 * or returns an honest vault key-rotation reconnect diagnostic when disconnected.
 */
export async function syncNotionMissionControlBoards(
  prisma: PrismaClient,
  input?: { pageIds?: string[]; searchQuery?: string }
): Promise<{
  ok: boolean;
  statusCode: number;
  connected: boolean;
  syncedPages: Array<{ notionPageId: string; folioPageId: string; title: string; charCount: number }>;
  message: string;
  reconnectHint: string | null;
}> {
  const status = await getNotionConnectionStatus(prisma);
  if (!status.connected) {
    return {
      ok: false,
      statusCode: 412,
      connected: false,
      syncedPages: [],
      message:
        status.reconnectHint ||
        'Notion is not currently connected. Click Connect Notion in Settings or configure NOTION_API_TOKEN to live-pull Notion boards.',
      reconnectHint: status.reconnectHint ?? null,
    };
  }

  const targetIds =
    input?.pageIds && input.pageIds.length > 0
      ? input.pageIds
      : [RECURSIVE_NOTION_PAGE_UUID];
  const fetched = await fetchTargetedNotionPages(prisma, {
    pageIds: targetIds,
    searchQuery: input?.searchQuery ?? 'AiLive',
  });

  const syncedPages: Array<{
    notionPageId: string;
    folioPageId: string;
    title: string;
    charCount: number;
  }> = [];

  for (const pg of fetched.pages) {
    const cleanUuid = pg.id.replace(/-/g, '').toLowerCase();
    const folioPageId =
      cleanUuid === RECURSIVE_NOTION_PAGE_UUID.replace(/-/g, '').toLowerCase()
        ? CANONICAL_RECURSIVE_WORKFLOW_PAGE_ID
        : /\bailive\b/i.test(pg.title)
          ? CANONICAL_AILIVE_PAGE_ID
          : `page_notion_${cleanUuid.slice(0, 12)}`;

    // If an incoming Notion board exceeds 18 KB, shard its verbatim body into Cold Archive automatically!
    let liveMarkdown = pg.markdown;
    if (pg.markdown.length > 18_000) {
      const shardedRes = await ingestAndShardMonolith(prisma, {
        projectId: CANONICAL_AILIVE_PROJECT_ID,
        sourceTitle: pg.title,
        targetPageId: folioPageId,
        rawMarkdown: pg.markdown,
        actor: 'Notion Board Sync',
        promoteThreads: false,
      });
      if (shardedRes.ok) {
        liveMarkdown = shardedRes.sharded.canonicalReplacementMarkdown;
      }
    }

    await prisma.agentDocumentIndex.upsert({
      where: { id: folioPageId },
      create: {
        id: folioPageId,
        workspaceId: 'default',
        title: pg.title,
        icon: '📓',
        pageType: 'page',
        markdown: liveMarkdown,
        tags: JSON.stringify(['Notion Synced', 'Mission Control']),
        compactionImmune: true,
      },
      update: {
        title: pg.title,
        markdown: liveMarkdown,
      },
    });

    syncedPages.push({
      notionPageId: pg.id,
      folioPageId,
      title: pg.title,
      charCount: liveMarkdown.length,
    });
  }

  return {
    ok: true,
    statusCode: 200,
    connected: true,
    syncedPages,
    message:
      syncedPages.length > 0
        ? `Synchronized ${syncedPages.length} Notion Mission Control board(s) into Folio.`
        : 'Connected to Notion, but no matching pages were shared with the integration yet.',
    reconnectHint: null,
  };
}
