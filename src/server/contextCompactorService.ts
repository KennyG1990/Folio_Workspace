import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { PrismaClient } from '@prisma/client';
import {
  analyzePageCompactionStructure,
  buildSuccessorContinuationHeader,
  compileDeterministicDigest,
  compileStrictVerbatimStateTrim,
  DEFAULT_COMPACTION_POLICY,
  evaluatePageCompactionCandidate,
  mergeRestoredVerbatimWithInterimEdits,
  normalizeCompactionPolicy,
  stampCompactedDigestWithArchiveLink,
  sweepCompletedTodoLines,
  type CompactionCandidateEvaluation,
  type CompactionPageMode,
  type CompactionPolicy,
  type CompactionTriggerReason,
} from '../lib/contextCompactorEngine';
import {
  evaluateBoardClerkLive,
  getClerkPolicy,
  listClerkRuns,
  runBoardClerk,
  updateClerkPolicy,
} from './enterpriseEngine';

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mintArchiveId(): string {
  return `arch_${crypto.randomBytes(5).toString('hex')}`;
}

function getServerGenAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || process.env.PUBLIC_DEMO_MODE === 'true') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateGeminiStructuredDigestBody(params: {
  title: string;
  verbatimMarkdown: string;
  targetBodyChars: number;
}): Promise<string | null> {
  const ai = getServerGenAiClient();
  if (!ai) return null;

  const boundedSource =
    params.verbatimMarkdown.length > 120_000
      ? `${params.verbatimMarkdown.slice(0, 90_000)}\n\n...[middle omitted]...\n\n${params.verbatimMarkdown.slice(-25_000)}`
      : params.verbatimMarkdown;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Document Title: ${params.title}\n\nFull Document Markdown (${params.verbatimMarkdown.length} chars):\n${boundedSource}`,
      config: {
        systemInstruction:
          `Distill this workspace document into an ultra-dense executive digest totaling under ${params.targetBodyChars} characters. ` +
          `Preserve exact technical decisions, constraints, metrics, and any open unchecked tasks ([ ]). ` +
          `Omit verbose historical logs and already-checked ([x]) items.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Concise 1-2 sentence outcome and current state summary.',
            },
            keyDecisions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Up to 4 concrete architectural or product decisions and constraints.',
            },
            openTasks: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Up to 5 open/unchecked action items still requiring work.',
            },
          },
          required: ['summary', 'keyDecisions', 'openTasks'],
        },
      },
    });

    const rawJson = (response.text ?? '').trim();
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson) as {
      summary?: string;
      keyDecisions?: string[];
      openTasks?: string[];
    };
    if (!parsed.summary) return null;

    const blocks: string[] = [`### Summary\n${parsed.summary.trim()}`];
    if (Array.isArray(parsed.keyDecisions) && parsed.keyDecisions.length > 0) {
      blocks.push(
        `### Key Decisions & Constraints\n${parsed.keyDecisions
          .slice(0, 4)
          .map((d) => `- ${String(d).trim()}`)
          .join('\n')}`
      );
    }
    if (Array.isArray(parsed.openTasks) && parsed.openTasks.length > 0) {
      blocks.push(
        `### Open Action Items\n${parsed.openTasks
          .slice(0, 5)
          .map((t) => `- [ ] ${String(t).replace(/^\s*[-*]\s*\[[ xX]?\]\s*/, '').trim()}`)
          .join('\n')}`
      );
    }
    return blocks.join('\n\n');
  } catch {
    return null;
  }
}

export interface PersistedCompactionPolicy extends CompactionPolicy {
  lastSweepAt: string | null;
  lastSweepSummary: string;
}

export async function getOrCreateCompactionPolicy(
  prisma: PrismaClient,
  workspaceId: string = 'default'
): Promise<PersistedCompactionPolicy> {
  const rowId = workspaceId === 'default' ? 'default' : `policy_${workspaceId}`;
  let row = await prisma.compactionPolicyConfig.findUnique({ where: { id: rowId } });
  if (!row) {
    row = await prisma.compactionPolicyConfig.create({
      data: {
        id: rowId,
        workspaceId,
        autoEnabled: DEFAULT_COMPACTION_POLICY.autoEnabled,
        maxPageChars: DEFAULT_COMPACTION_POLICY.maxPageChars,
        targetDigestChars: DEFAULT_COMPACTION_POLICY.targetDigestChars,
        staleDays: DEFAULT_COMPACTION_POLICY.staleDays,
        editCooldownMinutes: DEFAULT_COMPACTION_POLICY.editCooldownMinutes,
        autoArchiveFinished: DEFAULT_COMPACTION_POLICY.autoArchiveFinished,
        sweepCompletedTodos: DEFAULT_COMPACTION_POLICY.sweepCompletedTodos,
        sweepIntervalMinutes: DEFAULT_COMPACTION_POLICY.sweepIntervalMinutes,
        protectedPageIdsJson: JSON.stringify(DEFAULT_COMPACTION_POLICY.protectedPageIds),
        finishedKeywordsJson: JSON.stringify(DEFAULT_COMPACTION_POLICY.finishedKeywords),
      },
    });
  }

  const clerkPolicy = await getClerkPolicy(prisma);

  const normalized = normalizeCompactionPolicy({
    autoEnabled: row.autoEnabled,
    maxPageChars: row.maxPageChars,
    targetDigestChars: row.targetDigestChars,
    staleDays: row.staleDays,
    editCooldownMinutes: row.editCooldownMinutes,
    autoArchiveFinished: row.autoArchiveFinished,
    sweepCompletedTodos: row.sweepCompletedTodos,
    sweepIntervalMinutes: row.sweepIntervalMinutes,
    protectedPageIds: safeJsonParse<string[]>(row.protectedPageIdsJson, []),
    finishedKeywords: safeJsonParse<string[]>(
      row.finishedKeywordsJson,
      DEFAULT_COMPACTION_POLICY.finishedKeywords
    ),
    protectedPatterns: clerkPolicy.protectedPatterns,
    ownerPageStateMaxChars: clerkPolicy.ownerPageStateMaxChars,
    ownerPageBodyMaxChars: clerkPolicy.ownerPageBodyMaxChars,
    queueMaxChars: clerkPolicy.queueMaxChars,
  });

  return {
    ...normalized,
    lastSweepAt: row.lastSweepAt ? row.lastSweepAt.toISOString() : null,
    lastSweepSummary: row.lastSweepSummary || '',
  };
}

export async function updateCompactionPolicy(
  prisma: PrismaClient,
  patch: Partial<CompactionPolicy>,
  workspaceId: string = 'default'
): Promise<PersistedCompactionPolicy> {
  const current = await getOrCreateCompactionPolicy(prisma, workspaceId);
  const merged = normalizeCompactionPolicy({ ...current, ...patch });
  const rowId = workspaceId === 'default' ? 'default' : `policy_${workspaceId}`;

  const updated = await prisma.compactionPolicyConfig.upsert({
    where: { id: rowId },
    update: {
      autoEnabled: merged.autoEnabled,
      maxPageChars: merged.maxPageChars,
      targetDigestChars: merged.targetDigestChars,
      staleDays: merged.staleDays,
      editCooldownMinutes: merged.editCooldownMinutes,
      autoArchiveFinished: merged.autoArchiveFinished,
      sweepCompletedTodos: merged.sweepCompletedTodos,
      sweepIntervalMinutes: merged.sweepIntervalMinutes,
      protectedPageIdsJson: JSON.stringify(merged.protectedPageIds),
      finishedKeywordsJson: JSON.stringify(merged.finishedKeywords),
    },
    create: {
      id: rowId,
      workspaceId,
      autoEnabled: merged.autoEnabled,
      maxPageChars: merged.maxPageChars,
      targetDigestChars: merged.targetDigestChars,
      staleDays: merged.staleDays,
      editCooldownMinutes: merged.editCooldownMinutes,
      autoArchiveFinished: merged.autoArchiveFinished,
      sweepCompletedTodos: merged.sweepCompletedTodos,
      sweepIntervalMinutes: merged.sweepIntervalMinutes,
      protectedPageIdsJson: JSON.stringify(merged.protectedPageIds),
      finishedKeywordsJson: JSON.stringify(merged.finishedKeywords),
    },
  });

  // Synchronize shared Clerk governance fields when modified through Compactor policy
  if (
    patch.editCooldownMinutes !== undefined ||
    patch.protectedPatterns !== undefined ||
    patch.ownerPageStateMaxChars !== undefined ||
    patch.ownerPageBodyMaxChars !== undefined ||
    patch.queueMaxChars !== undefined
  ) {
    await updateClerkPolicy(prisma, {
      ...(patch.editCooldownMinutes !== undefined
        ? { editCooldownMinutes: merged.editCooldownMinutes }
        : {}),
      ...(patch.protectedPatterns !== undefined
        ? { protectedPatterns: merged.protectedPatterns }
        : {}),
      ...(patch.ownerPageStateMaxChars !== undefined
        ? { ownerPageStateMaxChars: merged.ownerPageStateMaxChars }
        : {}),
      ...(patch.ownerPageBodyMaxChars !== undefined
        ? { ownerPageBodyMaxChars: merged.ownerPageBodyMaxChars }
        : {}),
      ...(patch.queueMaxChars !== undefined ? { queueMaxChars: merged.queueMaxChars } : {}),
    });
  }

  return {
    ...merged,
    lastSweepAt: updated.lastSweepAt ? updated.lastSweepAt.toISOString() : null,
    lastSweepSummary: updated.lastSweepSummary || '',
  };
}

export interface CompactPageInput {
  pageId: string;
  workspaceId?: string;
  actorName?: string;
  clientId?: string | null;
  triggerReason?: CompactionTriggerReason;
  compactionMode?: 'auto' | 'strict_verbatim_state' | 'ai_digest';
  customDigestMarkdown?: string | null;
  targetDigestChars?: number;
  shelveFromSearch?: boolean;
  linkedSuccessorId?: string | null;
  forceManual?: boolean;
  ignoreCooldown?: boolean;
  preferDeterministic?: boolean;
}

export async function compactPageAtomic(
  prisma: PrismaClient,
  input: CompactPageInput,
  onBroadcastEvent?: (payload: Record<string, unknown>) => void
): Promise<
  | {
      ok: true;
      archiveId: string;
      pageId: string;
      title: string;
      pageMode: CompactionPageMode;
      triggerReason: CompactionTriggerReason;
      summaryEngine: string;
      originalChars: number;
      digestChars: number;
      savedChars: number;
      sha256Hash: string;
      isShelvedFromSearch: boolean;
      linkedSuccessorId: string | null;
      preservedChildLinks: string[];
      budgetWarning: null | 'OVER_STATE_BUDGET' | 'QUEUE_NEEDS_OWNER_COMPACT';
      budgetWarningDetail: string | null;
      digestMarkdown: string;
    }
  | { ok: false; status: number; error: string }
> {
  const workspaceId = input.workspaceId || 'default';
  const doc = await prisma.agentDocumentIndex.findUnique({ where: { id: input.pageId } });
  if (!doc) {
    return {
      ok: false,
      status: 403,
      error: `Page '${input.pageId}' is private (Agent Access OFF) or not indexed.`,
    };
  }

  const policy = await getOrCreateCompactionPolicy(prisma, workspaceId);
  const tags = safeJsonParse<string[]>(doc.tags, []);
  const structure = analyzePageCompactionStructure(doc.title, doc.markdown, {
    protectedPatterns: policy.protectedPatterns,
    ownerPageStateMaxChars: policy.ownerPageStateMaxChars,
    queueMaxChars: policy.queueMaxChars,
  });

  if (structure.mode === 'protected_pattern') {
    return {
      ok: false,
      status: 409,
      error: `Page '${doc.title}' matches protected pattern '${structure.matchedProtectedPattern}' and cannot be compacted.`,
    };
  }

  const evaluation = evaluatePageCompactionCandidate(
    {
      id: doc.id,
      title: doc.title,
      icon: doc.icon,
      markdown: doc.markdown,
      tags,
      updatedAtMs: doc.updatedAt.getTime(),
      lastCompactedAtMs: doc.lastCompactedAt ? doc.lastCompactedAt.getTime() : null,
      isColdArchived: doc.isColdArchived,
      compactionImmune: doc.compactionImmune,
    },
    policy,
    Date.now(),
    {
      forceManual: input.forceManual,
      ignoreCooldown: input.ignoreCooldown,
    }
  );

  if (!evaluation.qualifies && !input.forceManual && !input.customDigestMarkdown) {
    return {
      ok: false,
      status: 409,
      error:
        evaluation.budgetWarningDetail ||
        `Page '${doc.title}' skipped (${evaluation.skippedReason || 'within_thresholds'}).`,
    };
  }

  const useStrictVerbatimState =
    input.compactionMode === 'strict_verbatim_state' ||
    ((input.compactionMode === undefined || input.compactionMode === 'auto') &&
      (structure.mode === 'strict_verbatim_state' || structure.mode === 'strict_queue'));

  if (
    useStrictVerbatimState &&
    !input.customDigestMarkdown &&
    structure.historyChars < 40
  ) {
    return {
      ok: false,
      status: 409,
      error:
        structure.budgetWarningDetail ||
        `Page '${doc.title}' has no historical text below its verbatim ${structure.isQueuePage ? 'ranked list' : 'STATE'} block to archive.`,
    };
  }

  const triggerReason: CompactionTriggerReason =
    input.triggerReason ??
    (useStrictVerbatimState ? 'strict_verbatim_state' : evaluation.triggerReason ?? 'manual');
  const archiveId = mintArchiveId();
  const actorName = (input.actorName || 'Folio Auto-Compactor').slice(0, 80);
  const targetChars = Math.max(
    400,
    Math.min(4_000, input.targetDigestChars ?? policy.targetDigestChars)
  );

  // Look up successor page title if linkedSuccessorId references an indexed page
  let successorDoc: { id: string; title: string; markdown: string } | null = null;
  if (input.linkedSuccessorId) {
    const foundSucc = await prisma.agentDocumentIndex.findUnique({
      where: { id: input.linkedSuccessorId },
    });
    if (foundSucc) {
      successorDoc = { id: foundSucc.id, title: foundSucc.title, markdown: foundSucc.markdown };
    }
  }

  // Completed-todo sweep mode when only sweeping checked [x] tasks on an active page within char ceiling
  if (
    triggerReason === 'completed_tasks' &&
    !input.customDigestMarkdown &&
    doc.markdown.length <= policy.maxPageChars &&
    !input.shelveFromSearch
  ) {
    const swept = sweepCompletedTodoLines(doc.markdown, archiveId);
    if (swept.sweptCount === 0) {
      return {
        ok: false,
        status: 409,
        error: `No checked [x] tasks found to sweep on '${doc.title}'.`,
      };
    }
    const sha256Hash = sha256Hex(swept.verbatimCompletedMarkdown);
    const now = new Date();
    const metaPayload = {
      archiveId,
      originalChars: swept.originalChars,
      digestChars: swept.updatedChars,
      triggerReason: 'completed_tasks',
      isShelvedFromSearch: false,
      compactedAt: now.toISOString(),
      sweptTodoCount: swept.sweptCount,
    };

    await prisma.$transaction([
      prisma.coldArchiveSnapshot.create({
        data: {
          id: archiveId,
          workspaceId,
          sourceKind: 'completed_section',
          sourceId: doc.id,
          sourceTitle: `${doc.title} · Completed Tasks (${swept.sweptCount})`,
          sourceIcon: '☑️',
          triggerReason: 'completed_tasks',
          actorName,
          summaryEngine: 'deterministic',
          originalChars: swept.verbatimCompletedMarkdown.length,
          digestChars: swept.updatedChars,
          sha256Hash,
          verbatimMarkdown: swept.verbatimCompletedMarkdown,
          digestMarkdown: swept.updatedPageMarkdown,
          isShelvedFromSearch: false,
          linkedSuccessorId: input.linkedSuccessorId || null,
        },
      }),
      prisma.agentDocumentIndex.update({
        where: { id: doc.id },
        data: {
          markdown: swept.updatedPageMarkdown,
          latestArchiveId: archiveId,
          originalCharsBeforeCompact: swept.originalChars,
          lastCompactedAt: now,
        },
      }),
      prisma.mcpPageWriteQueue.create({
        data: {
          workspaceId,
          pageId: doc.id,
          clientId: input.clientId || null,
          actorName,
          operation: 'replace_with_digest',
          heading: 'Completed tasks archived',
          markdownPayload: swept.updatedPageMarkdown,
          archiveId,
          metaJson: JSON.stringify(metaPayload),
        },
      }),
    ]);

    onBroadcastEvent?.({
      action: 'compactor:page_write_queued',
      pageId: doc.id,
      archiveId,
    });

    return {
      ok: true,
      archiveId,
      pageId: doc.id,
      title: doc.title,
      pageMode: structure.mode,
      triggerReason: 'completed_tasks',
      summaryEngine: 'deterministic',
      originalChars: swept.originalChars,
      digestChars: swept.updatedChars,
      savedChars: Math.max(0, swept.originalChars - swept.updatedChars),
      sha256Hash,
      isShelvedFromSearch: false,
      linkedSuccessorId: input.linkedSuccessorId || null,
      preservedChildLinks: [],
      budgetWarning: structure.budgetWarning,
      budgetWarningDetail: structure.budgetWarningDetail,
      digestMarkdown: swept.updatedPageMarkdown,
    };
  }

  // Full-page Freeze, Boil & Link
  const verbatimMarkdown = doc.markdown;
  const sha256Hash = sha256Hex(verbatimMarkdown);
  const shouldShelve =
    typeof input.shelveFromSearch === 'boolean'
      ? input.shelveFromSearch
      : evaluation.shouldShelveFromHotSearch ||
        triggerReason === 'finished_status' ||
        triggerReason === 'stale_age';

  let summaryEngine = 'deterministic';
  let digestMarkdown = '';
  let preservedChildLinks: string[] = [];

  if (useStrictVerbatimState && !input.customDigestMarkdown) {
    // ZERO-LLM Strict Verbatim-State trim: keeps owner STATE / THE QUEUE word-for-word untouched
    summaryEngine = 'strict-verbatim-state';
    const strictTrim = compileStrictVerbatimStateTrim(doc.title, verbatimMarkdown, {
      archiveId,
      linkedSuccessorId: input.linkedSuccessorId,
      linkedSuccessorTitle: successorDoc?.title ?? null,
      isShelvedFromSearch: shouldShelve,
      protectedPatterns: policy.protectedPatterns,
      ownerPageStateMaxChars: policy.ownerPageStateMaxChars,
      queueMaxChars: policy.queueMaxChars,
    });
    digestMarkdown = strictTrim.trimmedMarkdown;
    preservedChildLinks = strictTrim.analysis.preservedChildLinks;
  } else if (input.customDigestMarkdown && input.customDigestMarkdown.trim().length > 0) {
    summaryEngine = 'codex-mcp';
    digestMarkdown = stampCompactedDigestWithArchiveLink({
      archiveId,
      originalChars: verbatimMarkdown.length,
      triggerReason,
      bodySummary: input.customDigestMarkdown.trim(),
      targetDigestChars: targetChars,
      linkedSuccessorId: input.linkedSuccessorId,
      linkedSuccessorTitle: successorDoc?.title ?? null,
      isShelvedFromSearch: shouldShelve,
    });
  } else {
    const geminiBody = input.preferDeterministic
      ? null
      : await generateGeminiStructuredDigestBody({
          title: doc.title,
          verbatimMarkdown,
          targetBodyChars: Math.max(260, targetChars - 220),
        });

    if (geminiBody) {
      summaryEngine = 'gemini-4-hydrogen';
      digestMarkdown = stampCompactedDigestWithArchiveLink({
        archiveId,
        originalChars: verbatimMarkdown.length,
        triggerReason,
        bodySummary: geminiBody,
        targetDigestChars: targetChars,
        linkedSuccessorId: input.linkedSuccessorId,
        linkedSuccessorTitle: successorDoc?.title ?? null,
        isShelvedFromSearch: shouldShelve,
      });
    } else {
      summaryEngine = 'deterministic';
      digestMarkdown = compileDeterministicDigest(doc.title, verbatimMarkdown, {
        archiveId,
        triggerReason,
        targetDigestChars: targetChars,
        linkedSuccessorId: input.linkedSuccessorId,
        linkedSuccessorTitle: successorDoc?.title ?? null,
        isShelvedFromSearch: shouldShelve,
      });
    }
  }

  const now = new Date();
  const metaPayload = {
    archiveId,
    originalChars: verbatimMarkdown.length,
    digestChars: digestMarkdown.length,
    triggerReason,
    isShelvedFromSearch: shouldShelve,
    compactedAt: now.toISOString(),
  };

  await prisma.$transaction(async (tx) => {
    // 1. Freeze 100% verbatim SHA-256 verified snapshot FIRST
    await tx.coldArchiveSnapshot.create({
      data: {
        id: archiveId,
        workspaceId,
        sourceKind: 'page',
        sourceId: doc.id,
        sourceTitle: doc.title,
        sourceIcon: doc.icon || '📄',
        triggerReason,
        actorName,
        summaryEngine,
        originalChars: verbatimMarkdown.length,
        digestChars: digestMarkdown.length,
        sha256Hash,
        verbatimMarkdown,
        digestMarkdown,
        isShelvedFromSearch: shouldShelve,
        linkedSuccessorId: input.linkedSuccessorId || null,
      },
    });

    // 2. Boil down hot AgentDocumentIndex (and shelve if Finished/Stale)
    await tx.agentDocumentIndex.update({
      where: { id: doc.id },
      data: {
        markdown: digestMarkdown,
        isColdArchived: shouldShelve,
        latestArchiveId: archiveId,
        originalCharsBeforeCompact: verbatimMarkdown.length,
        lastCompactedAt: now,
      },
    });

    // 3. Queue client block sync so local-first E2EE browser state updates cleanly
    await tx.mcpPageWriteQueue.create({
      data: {
        workspaceId,
        pageId: doc.id,
        clientId: input.clientId || null,
        actorName,
        operation: 'replace_with_digest',
        heading: `Compacted (${archiveId})`,
        markdownPayload: digestMarkdown,
        archiveId,
        metaJson: JSON.stringify(metaPayload),
      },
    });

    // 4. Link archived predecessor into successor page if requested and not already linked
    if (successorDoc && successorDoc.id !== doc.id && !successorDoc.markdown.includes(archiveId)) {
      const linkBanner = buildSuccessorContinuationHeader({
        archiveId,
        predecessorId: doc.id,
        predecessorTitle: doc.title,
        originalChars: verbatimMarkdown.length,
        digestSnippet: digestMarkdown,
      });
      const nextSuccMarkdown = `${linkBanner}\n\n${successorDoc.markdown}`.trim();
      await tx.agentDocumentIndex.update({
        where: { id: successorDoc.id },
        data: { markdown: nextSuccMarkdown },
      });
      await tx.mcpPageWriteQueue.create({
        data: {
          workspaceId,
          pageId: successorDoc.id,
          clientId: input.clientId || null,
          actorName,
          operation: 'append_markdown',
          heading: `Linked archived context (${archiveId})`,
          markdownPayload: linkBanner,
          archiveId,
        },
      });
    }
  });

  onBroadcastEvent?.({
    action: 'compactor:page_write_queued',
    pageId: doc.id,
    archiveId,
  });

  return {
    ok: true,
    archiveId,
    pageId: doc.id,
    title: doc.title,
    pageMode: structure.mode,
    triggerReason,
    summaryEngine,
    originalChars: verbatimMarkdown.length,
    digestChars: digestMarkdown.length,
    savedChars: Math.max(0, verbatimMarkdown.length - digestMarkdown.length),
    sha256Hash,
    isShelvedFromSearch: shouldShelve,
    linkedSuccessorId: input.linkedSuccessorId || null,
    preservedChildLinks,
    budgetWarning: structure.budgetWarning,
    budgetWarningDetail: structure.budgetWarningDetail,
    digestMarkdown,
  };
}

export async function archiveFinishedThreadAtomic(
  prisma: PrismaClient,
  params: {
    threadId: string;
    workspaceId?: string;
    actorName?: string;
    customDigestMarkdown?: string | null;
    linkedSuccessorThreadId?: string | null;
    linkedSuccessorPageId?: string | null;
    targetDigestChars?: number;
  },
  onBroadcastEvent?: (payload: Record<string, unknown>) => void
): Promise<
  | {
      ok: true;
      archiveId: string;
      threadId: string;
      title: string;
      originalChars: number;
      digestChars: number;
      sha256Hash: string;
      linkedSuccessorId: string | null;
      digestMarkdown: string;
    }
  | { ok: false; status: number; error: string }
> {
  const workspaceId = params.workspaceId || 'default';
  const thread = await prisma.agentThread.findUnique({
    where: { id: params.threadId },
    include: { messages: { orderBy: { createdAt: 'asc' } }, channel: true },
  });
  if (!thread) {
    return { ok: false, status: 404, error: `Handoff thread '${params.threadId}' not found.` };
  }
  if (thread.isProtected || thread.isStandingChannel) {
    return { ok: false, status: 409, error: `Thread '${thread.title}' is protected from archiving.` };
  }

  const transcriptLines = [
    `# ${thread.title}`,
    `- Channel: #${thread.channel.slug} · Status: ${thread.status} · Verdict: ${thread.verdict}`,
    `- From: ${thread.fromAgent} -> To: ${thread.toAgent}`,
    '',
    ...thread.messages.map(
      (m) => `### ${m.senderAgent} (${m.createdAt.toISOString()})\n\n${m.bodyMarkdown}`
    ),
  ];
  const verbatimMarkdown = transcriptLines.join('\n\n').trim();
  const sha256Hash = sha256Hex(verbatimMarkdown);
  const archiveId = mintArchiveId();
  const actorName = (params.actorName || 'Codex MCP Sweeper').slice(0, 80);
  const linkedSuccessorId =
    params.linkedSuccessorThreadId || params.linkedSuccessorPageId || thread.supersededByThreadId || null;
  const targetChars = Math.max(400, Math.min(4_000, params.targetDigestChars ?? 1_000));

  const digestMarkdown =
    params.customDigestMarkdown && params.customDigestMarkdown.trim().length > 0
      ? stampCompactedDigestWithArchiveLink({
          archiveId,
          originalChars: verbatimMarkdown.length,
          triggerReason: 'finished_status',
          bodySummary: params.customDigestMarkdown.trim(),
          targetDigestChars: targetChars,
          linkedSuccessorId,
          isShelvedFromSearch: true,
        })
      : compileDeterministicDigest(thread.title, verbatimMarkdown, {
          archiveId,
          triggerReason: 'finished_status',
          targetDigestChars: targetChars,
          linkedSuccessorId,
          isShelvedFromSearch: true,
        });

  await prisma.$transaction(async (tx) => {
    await tx.coldArchiveSnapshot.create({
      data: {
        id: archiveId,
        workspaceId,
        sourceKind: 'handoff_thread',
        sourceId: thread.id,
        sourceTitle: thread.title,
        sourceIcon: '💬',
        triggerReason: 'finished_status',
        actorName,
        summaryEngine: params.customDigestMarkdown ? 'codex-mcp' : 'deterministic',
        originalChars: verbatimMarkdown.length,
        digestChars: digestMarkdown.length,
        sha256Hash,
        verbatimMarkdown,
        digestMarkdown,
        isShelvedFromSearch: true,
        linkedSuccessorId,
      },
    });

    await tx.agentThread.update({
      where: { id: thread.id },
      data: {
        status: 'resolved',
        archivedAt: new Date(),
        archivedReason: `Cold-archived (${archiveId})`,
        summary: digestMarkdown.slice(0, 400),
        ...(params.linkedSuccessorThreadId
          ? { supersededByThreadId: params.linkedSuccessorThreadId }
          : {}),
      },
    });

    if (params.linkedSuccessorThreadId) {
      const succThread = await tx.agentThread.findUnique({
        where: { id: params.linkedSuccessorThreadId },
      });
      if (succThread) {
        await tx.agentMessage.create({
          data: {
            threadId: succThread.id,
            senderAgent: actorName,
            senderProvider: 'compactor',
            messageType: 'note',
            bodyMarkdown: `Linked predecessor conversation **${thread.title}** (\`${thread.id}\`, ${verbatimMarkdown.length.toLocaleString('en-US')} chars archived as \`${archiveId}\`):\n\n${digestMarkdown}`,
          },
        });
      }
    }

    if (params.linkedSuccessorPageId) {
      const succPage = await tx.agentDocumentIndex.findUnique({
        where: { id: params.linkedSuccessorPageId },
      });
      if (succPage && !succPage.markdown.includes(archiveId)) {
        const header = buildSuccessorContinuationHeader({
          archiveId,
          predecessorId: thread.id,
          predecessorTitle: thread.title,
          originalChars: verbatimMarkdown.length,
          digestSnippet: digestMarkdown,
        });
        await tx.agentDocumentIndex.update({
          where: { id: succPage.id },
          data: { markdown: `${header}\n\n${succPage.markdown}`.trim() },
        });
        await tx.mcpPageWriteQueue.create({
          data: {
            workspaceId,
            pageId: succPage.id,
            actorName,
            operation: 'append_markdown',
            heading: `Linked archived conversation (${archiveId})`,
            markdownPayload: header,
            archiveId,
          },
        });
      }
    }
  });

  onBroadcastEvent?.({
    action: 'thread:updated',
    threadId: thread.id,
    archiveId,
  });

  return {
    ok: true,
    archiveId,
    threadId: thread.id,
    title: thread.title,
    originalChars: verbatimMarkdown.length,
    digestChars: digestMarkdown.length,
    sha256Hash,
    linkedSuccessorId,
    digestMarkdown,
  };
}

export async function restoreColdArchiveSnapshotAtomic(
  prisma: PrismaClient,
  params: {
    archiveId: string;
    actorName?: string;
    clientId?: string | null;
  },
  onBroadcastEvent?: (payload: Record<string, unknown>) => void
): Promise<
  | {
      ok: true;
      archiveId: string;
      sourceKind: string;
      sourceId: string;
      sourceTitle: string;
      restoredChars: number;
      preservedInterimBlockCount: number;
      sha256Verified: boolean;
      restoredMarkdown: string;
    }
  | { ok: false; status: number; error: string }
> {
  const snapshot = await prisma.coldArchiveSnapshot.findUnique({
    where: { id: params.archiveId },
  });
  if (!snapshot) {
    return { ok: false, status: 404, error: `Cold Archive snapshot '${params.archiveId}' not found.` };
  }

  const computedHash = sha256Hex(snapshot.verbatimMarkdown);
  if (computedHash !== snapshot.sha256Hash) {
    return {
      ok: false,
      status: 500,
      error: `SHA-256 integrity mismatch on Cold Archive '${params.archiveId}'; restore aborted.`,
    };
  }

  const now = new Date();
  const actorName = (params.actorName || 'Workspace Owner').slice(0, 80);

  if (snapshot.sourceKind === 'handoff_thread') {
    const thread = await prisma.agentThread.findUnique({ where: { id: snapshot.sourceId } });
    if (thread) {
      await prisma.agentThread.update({
        where: { id: thread.id },
        data: { archivedAt: null, archivedReason: null, status: 'open' },
      });
    }
    await prisma.coldArchiveSnapshot.update({
      where: { id: snapshot.id },
      data: { restoredAt: now },
    });
    onBroadcastEvent?.({ action: 'thread:updated', threadId: snapshot.sourceId });
    return {
      ok: true,
      archiveId: snapshot.id,
      sourceKind: snapshot.sourceKind,
      sourceId: snapshot.sourceId,
      sourceTitle: snapshot.sourceTitle,
      restoredChars: snapshot.verbatimMarkdown.length,
      preservedInterimBlockCount: 0,
      sha256Verified: true,
      restoredMarkdown: snapshot.verbatimMarkdown,
    };
  }

  const existingDoc = await prisma.agentDocumentIndex.findUnique({
    where: { id: snapshot.sourceId },
  });

  // If completed_section was swept, re-append or merge back cleanly; if full page, merge interim additions safely
  let restoredMarkdown = snapshot.verbatimMarkdown;
  let preservedInterimBlockCount = 0;

  if (snapshot.sourceKind === 'completed_section' && existingDoc) {
    const cleanedLive = existingDoc.markdown
      .split('\n')
      .filter((line) => !line.includes(snapshot.id))
      .join('\n')
      .trim();
    restoredMarkdown = `${cleanedLive}\n\n${snapshot.verbatimMarkdown}`.trim();
  } else if (existingDoc) {
    const merged = mergeRestoredVerbatimWithInterimEdits({
      verbatimMarkdown: snapshot.verbatimMarkdown,
      digestMarkdownAtCompaction: snapshot.digestMarkdown,
      currentLiveMarkdown: existingDoc.markdown,
    });
    restoredMarkdown = merged.mergedMarkdown;
    preservedInterimBlockCount = merged.preservedInterimBlockCount;
  }

  await prisma.$transaction(async (tx) => {
    if (existingDoc) {
      await tx.agentDocumentIndex.update({
        where: { id: existingDoc.id },
        data: {
          markdown: restoredMarkdown,
          isColdArchived: false,
          latestArchiveId: null,
          originalCharsBeforeCompact: null,
        },
      });
    } else {
      await tx.agentDocumentIndex.create({
        data: {
          id: snapshot.sourceId,
          workspaceId: snapshot.workspaceId,
          title: snapshot.sourceTitle,
          icon: snapshot.sourceIcon || '📄',
          pageType: 'page',
          markdown: restoredMarkdown,
          isColdArchived: false,
        },
      });
    }

    await tx.coldArchiveSnapshot.update({
      where: { id: snapshot.id },
      data: { restoredAt: now },
    });

    await tx.mcpPageWriteQueue.create({
      data: {
        workspaceId: snapshot.workspaceId,
        pageId: snapshot.sourceId,
        clientId: params.clientId || null,
        actorName,
        operation: 'restore_verbatim',
        heading: `Restored full verbatim original (${snapshot.id})`,
        markdownPayload: restoredMarkdown,
        archiveId: snapshot.id,
        metaJson: JSON.stringify({
          archiveId: snapshot.id,
          restoredAt: now.toISOString(),
          restoredChars: restoredMarkdown.length,
          preservedInterimBlockCount,
        }),
      },
    });
  });

  onBroadcastEvent?.({
    action: 'compactor:page_write_queued',
    pageId: snapshot.sourceId,
    archiveId: snapshot.id,
  });

  return {
    ok: true,
    archiveId: snapshot.id,
    sourceKind: snapshot.sourceKind,
    sourceId: snapshot.sourceId,
    sourceTitle: snapshot.sourceTitle,
    restoredChars: restoredMarkdown.length,
    preservedInterimBlockCount,
    sha256Verified: true,
    restoredMarkdown,
  };
}

export async function previewCompactionCandidates(
  prisma: PrismaClient,
  options?: {
    workspaceId?: string;
    ignoreCooldown?: boolean;
    allowedPageIds?: string[];
  }
) {
  const workspaceId = options?.workspaceId || 'default';
  const [policy, docs, clerkLive] = await Promise.all([
    getOrCreateCompactionPolicy(prisma, workspaceId),
    prisma.agentDocumentIndex.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
    }),
    evaluateBoardClerkLive(prisma),
  ]);

  const allowed = options?.allowedPageIds;
  const visibleDocs = allowed
    ? docs.filter((d) => allowed.includes('*') || allowed.includes(d.id))
    : docs;

  const candidates: CompactionCandidateEvaluation[] = [];
  const skipped: CompactionCandidateEvaluation[] = [];

  for (const doc of visibleDocs) {
    const evalRes = evaluatePageCompactionCandidate(
      {
        id: doc.id,
        title: doc.title,
        icon: doc.icon,
        markdown: doc.markdown,
        tags: safeJsonParse<string[]>(doc.tags, []),
        updatedAtMs: doc.updatedAt.getTime(),
        lastCompactedAtMs: doc.lastCompactedAt ? doc.lastCompactedAt.getTime() : null,
        isColdArchived: doc.isColdArchived,
        compactionImmune: doc.compactionImmune,
      },
      policy,
      Date.now(),
      { ignoreCooldown: options?.ignoreCooldown }
    );
    if (evalRes.qualifies) {
      candidates.push(evalRes);
    } else {
      skipped.push(evalRes);
    }
  }

  // Thread candidates strictly follow Board Clerk closure rules + 6-hour retirement hold + protected patterns
  const threadCandidates = clerkLive.plan.retirementCandidates.map((cand) => ({
    threadId: cand.threadId,
    title: cand.title,
    status: cand.verdict,
    ownerAgent: cand.ownerAgent,
    awaitingActor: cand.awaitingActor,
    ageHours: cand.ageHours,
    eligibleNow: cand.eligibleNow,
    blockedBy: cand.blockedBy,
    reason: cand.reason,
    requireApprovalBatch: clerkLive.policy.requireApprovalForRetirement,
    triggerReason: 'finished_status' as const,
  }));

  return {
    policy,
    clerkPolicy: clerkLive.policy,
    clerkPlan: clerkLive.plan,
    candidates,
    skipped,
    threadCandidates,
  };
}

export async function runCompactionSweep(
  prisma: PrismaClient,
  options?: {
    workspaceId?: string;
    actorName?: string;
    ignoreCooldown?: boolean;
    preferDeterministic?: boolean;
  },
  onBroadcastEvent?: (payload: Record<string, unknown>) => void
): Promise<{
  compactedPagesCount: number;
  archivedThreadsCount: number;
  pendingRetirementApprovalCount: number;
  totalSavedChars: number;
  archiveIds: string[];
  summary: string;
}> {
  const workspaceId = options?.workspaceId || 'default';
  const preview = await previewCompactionCandidates(prisma, {
    workspaceId,
    ignoreCooldown: options?.ignoreCooldown,
  });

  let compactedPagesCount = 0;
  let archivedThreadsCount = 0;
  let totalSavedChars = 0;
  const archiveIds: string[] = [];

  for (const cand of preview.candidates) {
    const res = await compactPageAtomic(
      prisma,
      {
        pageId: cand.pageId,
        workspaceId,
        actorName: options?.actorName || 'Folio Auto-Compactor',
        triggerReason: cand.triggerReason ?? 'char_limit',
        ignoreCooldown: options?.ignoreCooldown,
        preferDeterministic: options?.preferDeterministic,
      },
      onBroadcastEvent
    );
    if (res.ok) {
      compactedPagesCount += 1;
      totalSavedChars += res.savedChars;
      archiveIds.push(res.archiveId);
    }
  }

  // Board threads ALWAYS obey the Board Clerk 6h hold + 1-click batch approval gate
  let pendingRetirementApprovalCount = preview.clerkPlan.eligibleRetirementsNow.length;

  if (preview.clerkPolicy.enabled) {
    try {
      const clerkRun = await runBoardClerk(prisma, {
        mode: 'execute',
        triggeredBy: options?.actorName || 'Folio Unified Sweep',
        onBoardEvent: onBroadcastEvent,
      });
      archivedThreadsCount = clerkRun.retiredCount;
      pendingRetirementApprovalCount = clerkRun.pendingRetirementCount;
    } catch {
      // Non-fatal if another clerk run holds the non-overlap lock
    }
  }

  const parts: string[] = [];
  if (compactedPagesCount > 0) {
    parts.push(`compacted ${compactedPagesCount} page(s) (-${totalSavedChars.toLocaleString('en-US')} chars)`);
  }
  if (archivedThreadsCount > 0) {
    parts.push(`retired ${archivedThreadsCount} verified thread(s)`);
  }
  if (pendingRetirementApprovalCount > 0) {
    parts.push(`${pendingRetirementApprovalCount} thread(s) ready in 1-click retirement batch`);
  }

  const summary =
    parts.length === 0
      ? 'Hot index & board already lean — 0 items needed compaction.'
      : `Unified sweep: ${parts.join(', ')}.`;

  const rowId = workspaceId === 'default' ? 'default' : `policy_${workspaceId}`;
  await prisma.compactionPolicyConfig
    .update({
      where: { id: rowId },
      data: {
        lastSweepAt: new Date(),
        lastSweepSummary: summary,
      },
    })
    .catch(() => null);

  return {
    compactedPagesCount,
    archivedThreadsCount,
    pendingRetirementApprovalCount,
    totalSavedChars,
    archiveIds,
    summary,
  };
}

export async function getCompactorOverview(
  prisma: PrismaClient,
  workspaceId: string = 'default'
) {
  const [policy, docs, archives, clerkLive, clerkRuns] = await Promise.all([
    getOrCreateCompactionPolicy(prisma, workspaceId),
    prisma.agentDocumentIndex.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.coldArchiveSnapshot.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    evaluateBoardClerkLive(prisma),
    listClerkRuns(prisma),
  ]);

  const hotDocs = docs.filter((d) => !d.isColdArchived);
  const shelvedDocs = docs.filter((d) => d.isColdArchived);
  const hotIndexTotalChars = hotDocs.reduce((sum, d) => sum + d.markdown.length, 0);

  const activeArchives = archives.filter((a) => !a.restoredAt);
  const totalCharsSaved = activeArchives.reduce(
    (sum, a) => sum + Math.max(0, a.originalChars - a.digestChars),
    0
  );
  const totalOriginalArchivedChars = activeArchives.reduce((sum, a) => sum + a.originalChars, 0);
  const totalDigestArchivedChars = activeArchives.reduce((sum, a) => sum + a.digestChars, 0);
  const compressionRatioPct =
    totalOriginalArchivedChars > 0
      ? Math.max(
          0,
          Math.min(
            99,
            Math.round(
              ((totalOriginalArchivedChars - totalDigestArchivedChars) /
                totalOriginalArchivedChars) *
                100
            )
          )
        )
      : 0;

  let strictStatePageCount = 0;
  let protectedPatternPageCount = 0;

  const indexedPages = docs.map((d) => {
    const analysis = analyzePageCompactionStructure(d.title, d.markdown, {
      protectedPatterns: clerkLive.policy.protectedPatterns,
      ownerPageStateMaxChars: clerkLive.policy.ownerPageStateMaxChars,
      queueMaxChars: clerkLive.policy.queueMaxChars,
    });
    if (analysis.mode === 'strict_verbatim_state' || analysis.mode === 'strict_queue') {
      strictStatePageCount += 1;
    }
    if (analysis.mode === 'protected_pattern') {
      protectedPatternPageCount += 1;
    }
    return {
      id: d.id,
      title: d.title,
      icon: d.icon,
      pageType: d.pageType,
      charCount: d.markdown.length,
      pageMode: analysis.mode,
      matchedProtectedPattern: analysis.matchedProtectedPattern,
      stateChars: analysis.stateChars,
      historyChars: analysis.historyChars,
      budgetWarning: analysis.budgetWarning,
      budgetWarningDetail: analysis.budgetWarningDetail,
      isColdArchived: d.isColdArchived,
      compactionImmune: d.compactionImmune,
      latestArchiveId: d.latestArchiveId,
      originalCharsBeforeCompact: d.originalCharsBeforeCompact,
      lastCompactedAt: d.lastCompactedAt ? d.lastCompactedAt.toISOString() : null,
      updatedAt: d.updatedAt.toISOString(),
    };
  });

  const pendingRetirementReadyCount = clerkLive.plan.retirementCandidates.filter(
    (c) => c.eligibleNow
  ).length;
  const pendingRetirementWaitingCount =
    clerkLive.plan.retirementCandidates.length - pendingRetirementReadyCount;

  return {
    policy,
    clerkPolicy: clerkLive.policy,
    clerkLivePlan: clerkLive.plan,
    clerkRuns: clerkRuns.slice(0, 10),
    aiDistillerAvailable: Boolean(
      process.env.GEMINI_API_KEY?.trim() && process.env.PUBLIC_DEMO_MODE !== 'true'
    ),
    metrics: {
      hotIndexDocCount: hotDocs.length,
      hotIndexTotalChars,
      shelvedDocCount: shelvedDocs.length,
      coldSnapshotCount: archives.length,
      activeColdSnapshotCount: activeArchives.length,
      totalCharsSaved,
      compressionRatioPct,
      strictStatePageCount,
      protectedPatternPageCount,
      visibleBoardRows: clerkLive.plan.visibleRowsBefore,
      activeBoardRows: clerkLive.plan.activeRowsBefore,
      boardActiveCap: clerkLive.policy.activeCap,
      standingBoardRows: clerkLive.plan.standingRows,
      supersededBoardRows: clerkLive.plan.supersededRows,
      pendingRetirementReadyCount,
      pendingRetirementWaitingCount,
    },
    indexedPages,
    archives: archives.map((a) => ({
      id: a.id,
      sourceKind: a.sourceKind,
      sourceId: a.sourceId,
      sourceTitle: a.sourceTitle,
      sourceIcon: a.sourceIcon,
      triggerReason: a.triggerReason,
      actorName: a.actorName,
      summaryEngine: a.summaryEngine,
      originalChars: a.originalChars,
      digestChars: a.digestChars,
      savedChars: Math.max(0, a.originalChars - a.digestChars),
      sha256Hash: a.sha256Hash,
      digestMarkdown: a.digestMarkdown,
      isShelvedFromSearch: a.isShelvedFromSearch,
      linkedPredecessorId: a.linkedPredecessorId,
      linkedSuccessorId: a.linkedSuccessorId,
      restoredAt: a.restoredAt ? a.restoredAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}
