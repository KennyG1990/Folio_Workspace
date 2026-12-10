import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  computeBackupRetentionPlan,
  computeGitHubHmacSignature,
  evaluateDiscordBotCommand,
  evaluateMcpGuardrail,
  isValidDiscordSnowflake,
  verifyGitHubHmacSignature,
} from '../lib/platformEngines';
import { redactSecrets } from '../lib/folioActions';
import { countEffectiveAuditWrites } from '../lib/agentPermissions';
import { decryptSecretValue, resolveSecretsForWorkflow } from './secretsVault';
import { emitFolioEvent, exportEncryptedDatabaseBundle, runBoardClerk } from './enterpriseEngine';
import type {
  BackupSnapshotLogRecord,
  DiscordBotCommandSpec,
  DiscordBotConfigRecord,
  DiscordBotMode,
  DiscordBotRunRecord,
  PageVersionSnapshotRecord,
  PendingAgentApprovalRecord,
  ScheduledWorkflowJobRecord,
  TriggerEventType,
} from '../types/notion';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sha256Hex(val: string): string {
  return crypto.createHash('sha256').update(val, 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// 1. DISCORD BOT RUNNER (GITHUB-ACTIONS-STYLE SELF-HOSTED BOT RUNTIME)
// ---------------------------------------------------------------------------
export async function seedDefaultDiscordBots(prisma: PrismaClient): Promise<void> {
  const count = await prisma.discordBotConfig.count();
  if (count > 0) return;

  await prisma.discordBotConfig.create({
    data: {
      slug: 'agent-handoff-notifier',
      name: 'Agent Handoff & Blocker Bot',
      description:
        'Bridges Folio Agent Board blockers, PR merges, and Board Clerk sweeps straight into your Discord engineering channel using encrypted vault secrets.',
      mode: 'event_bridge',
      applicationId: '1290448102938476544',
      guildId: '110293847561029384',
      defaultChannelId: '1290448999112233445',
      tokenSecretName: 'DISCORD_BOT_TOKEN',
      publicKeySecret: 'DISCORD_PUBLIC_KEY',
      commandsJson: JSON.stringify([
        {
          name: 'status',
          description: 'Report live Agent Board active count and open blockers',
          responseTemplate:
            '**Folio Board Status** · Active threads: `{board.activeCount}` · Open blockers: `{board.openBlockers}` · Checked by `{author.name}` at `{timestamp}`',
        },
        {
          name: 'handoff',
          description: 'Announce a structured SWE handoff in Discord',
          responseTemplate:
            '**SWE Handoff** · `{thread.title}` assigned to `{thread.toAgent}` (Priority: `{thread.priority}`) — opened by `{author.name}`',
        },
        {
          name: 'clerk',
          description: 'Trigger a zero-LLM Board Clerk hygiene dry-run summary',
          responseTemplate:
            '**Board Clerk Check** · Active cap `{board.activeCount}/20`, open blockers `{board.openBlockers}`. Triggered via Discord `/clerk` by `{author.name}`.',
        },
      ] satisfies DiscordBotCommandSpec[]),
      triggerEventsJson: JSON.stringify(['thread.blocked', 'github.pr_merged', 'clerk.run_completed']),
      scheduleMinutes: 30,
      enabled: true,
      status: 'running',
    },
  });

  await prisma.discordBotConfig.create({
    data: {
      slug: 'slash-command-ops-bot',
      name: 'Folio Slash Command Ops Bot',
      description:
        'Handles live Discord slash commands (/digest, /triage, /deploy-lock) via the Folio Interactions webhook endpoint with zero external server needed.',
      mode: 'slash_command',
      applicationId: '1290448102938476999',
      guildId: '110293847561029384',
      defaultChannelId: '1290448999112233445',
      tokenSecretName: 'DISCORD_BOT_TOKEN',
      publicKeySecret: 'DISCORD_PUBLIC_KEY',
      commandsJson: JSON.stringify([
        {
          name: 'digest',
          description: 'Post a daily summary of workspace pages and active handoffs',
          responseTemplate:
            '**Daily Folio Digest** · Workspace `{page.title}` · Active agent threads: `{board.activeCount}` · Open blockers: `{board.openBlockers}`',
        },
        {
          name: 'triage',
          description: 'Summarize current critical blockers for Antigravity, Claude, and Codex',
          responseTemplate:
            '**Blocker Triage** · Latest thread: `{thread.title}` (Status: `{thread.status}`, Owner: `{thread.toAgent}`)',
        },
      ] satisfies DiscordBotCommandSpec[]),
      triggerEventsJson: JSON.stringify(['status.changed', 'block.tagged']),
      scheduleMinutes: 0,
      enabled: true,
      status: 'running',
    },
  });
}

export async function listDiscordBots(prisma: PrismaClient): Promise<DiscordBotConfigRecord[]> {
  const [bots, secrets] = await Promise.all([
    prisma.discordBotConfig.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        runs: { orderBy: { createdAt: 'desc' }, take: 8 },
      },
    }),
    prisma.workspaceSecret.findMany({ select: { name: true } }),
  ]);

  const secretNames = new Set(secrets.map((s) => s.name.toUpperCase()));

  return bots.map((b) => ({
    id: b.id,
    slug: b.slug,
    name: b.name,
    description: b.description,
    mode: b.mode as DiscordBotMode,
    applicationId: b.applicationId,
    guildId: b.guildId,
    defaultChannelId: b.defaultChannelId,
    tokenSecretName: b.tokenSecretName,
    publicKeySecret: b.publicKeySecret,
    hasTokenSecret: secretNames.has(b.tokenSecretName.toUpperCase()),
    commands: safeJsonParse<DiscordBotCommandSpec[]>(b.commandsJson, []),
    triggerEvents: safeJsonParse<string[]>(b.triggerEventsJson, []),
    scheduleMinutes: b.scheduleMinutes,
    enabled: b.enabled,
    status: b.status as DiscordBotConfigRecord['status'],
    runCount: b.runCount,
    lastRunAt: b.lastRunAt ? b.lastRunAt.toISOString() : null,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
    recentRuns: b.runs.map((r) => ({
      id: r.id,
      botId: r.botId,
      triggerType: r.triggerType,
      commandName: r.commandName,
      status: r.status as DiscordBotRunRecord['status'],
      durationMs: r.durationMs,
      summary: r.summary,
      logs: safeJsonParse<string[]>(r.logsJson, []),
      createdAt: r.createdAt.toISOString(),
    })),
  }));
}

async function buildLiveWorkspaceTemplatePayload(
  prisma: PrismaClient,
  authorName: string,
  extra?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const [activeCount, openBlockers, latestThread, latestPage] = await Promise.all([
    prisma.agentThread.count({ where: { archivedAt: null } }),
    prisma.agentThread.count({ where: { archivedAt: null, status: 'blocked' } }),
    prisma.agentThread.findFirst({ where: { archivedAt: null }, orderBy: { updatedAt: 'desc' } }),
    prisma.agentDocumentIndex.findFirst({ orderBy: { updatedAt: 'desc' } }),
  ]);

  return {
    timestamp: new Date().toISOString(),
    author: { name: authorName, role: 'human' },
    board: { activeCount, openBlockers },
    page: {
      id: latestPage?.id || 'page_welcome',
      title: latestPage?.title || 'Folio Workspace',
    },
    thread: {
      id: latestThread?.id || '',
      title: latestThread?.title || 'No active handoff thread',
      status: latestThread?.status || 'open',
      priority: latestThread?.priority || 'medium',
      toAgent: latestThread?.toAgent || 'codex-swe',
    },
    ...(extra || {}),
  };
}

export async function executeDiscordBotRun(
  prisma: PrismaClient,
  botId: string,
  options: {
    triggerType?: string;
    commandName?: string;
    authorName?: string;
    liveSend?: boolean;
    payloadOverride?: Record<string, unknown>;
  } = {}
): Promise<DiscordBotRunRecord> {
  const startMs = Date.now();
  const bot = await prisma.discordBotConfig.findUnique({ where: { id: botId } });
  if (!bot) throw new Error('Discord bot not found');

  const commands = safeJsonParse<DiscordBotCommandSpec[]>(bot.commandsJson, []);
  const secretMap = await resolveSecretsForWorkflow(prisma);
  const botToken = secretMap.map[bot.tokenSecretName.toUpperCase()] || '';
  const commandName = options.commandName || commands[0]?.name || 'status';
  const payload = await buildLiveWorkspaceTemplatePayload(
    prisma,
    options.authorName || 'workspace-user',
    options.payloadOverride
  );

  const evalRes = evaluateDiscordBotCommand(commands, commandName, payload);
  const logs: string[] = [
    `[bot] Starting "${bot.name}" (mode=${bot.mode}, trigger=${options.triggerType || 'manual_test'})`,
    `[cmd] Evaluated /${commandName.replace(/^\//, '')} -> matched=${evalRes.matched}`,
    `[msg] ${evalRes.renderedMessage}`,
  ];

  let runStatus: 'success' | 'dry_run' | 'error' = 'dry_run';
  let summary = evalRes.renderedMessage.slice(0, 260);

  if (options.liveSend) {
    if (!botToken) {
      logs.push(
        `[secret] Secret "${bot.tokenSecretName}" not found in Secrets Vault — executed safe dry-run instead.`
      );
    } else if (!isValidDiscordSnowflake(bot.defaultChannelId)) {
      logs.push(
        `[channel] Default Channel ID "${bot.defaultChannelId}" is not a valid 17-20 digit Discord Snowflake — executed dry-run.`
      );
    } else {
      // Strictly pinned host: https://discord.com/api/v10/channels/<snowflake>/messages
      const channelId = bot.defaultChannelId.trim();
      const endpoint = `https://discord.com/api/v10/channels/${channelId}/messages`;
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bot ${botToken}`,
          },
          body: JSON.stringify({ content: evalRes.renderedMessage.slice(0, 1900) }),
        });
        if (resp.ok) {
          runStatus = 'success';
          logs.push(`[discord] HTTP ${resp.status} delivered to channel ${channelId}`);
          summary = `Live Discord message delivered to channel ${channelId}: ${evalRes.renderedMessage.slice(0, 160)}`;
        } else {
          runStatus = 'error';
          const errBody = await resp.text();
          logs.push(`[discord] HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
          summary = `Discord API returned HTTP ${resp.status}`;
        }
      } catch (err) {
        runStatus = 'error';
        logs.push(`[discord] Network error: ${err instanceof Error ? err.message : 'unknown'}`);
        summary = 'Discord dispatch network error';
      }
    }
  } else {
    logs.push(
      botToken
        ? `[vault] Verified encrypted secret "${bot.tokenSecretName}" is present in vault (dry-run mode).`
        : `[vault] Secret "${bot.tokenSecretName}" not set yet; add it in GitHub & Actions -> Secrets to enable live Discord API delivery.`
    );
  }

  const redactedLogs = logs.map((l) => redactSecrets(l, secretMap.values));
  const redactedSummary = redactSecrets(summary, secretMap.values);
  const durationMs = Math.max(1, Date.now() - startMs);

  const runRow = await prisma.discordBotRun.create({
    data: {
      botId: bot.id,
      triggerType: options.triggerType || 'manual_test',
      commandName: commandName.replace(/^\//, ''),
      status: runStatus,
      durationMs,
      summary: redactedSummary,
      logsJson: JSON.stringify(redactedLogs),
    },
  });

  await prisma.discordBotConfig.update({
    where: { id: bot.id },
    data: {
      runCount: { increment: 1 },
      lastRunAt: new Date(),
      status: runStatus === 'error' ? 'error' : bot.enabled ? 'running' : 'paused',
    },
  });

  return {
    id: runRow.id,
    botId: runRow.botId,
    triggerType: runRow.triggerType,
    commandName: runRow.commandName,
    status: runRow.status as DiscordBotRunRecord['status'],
    durationMs: runRow.durationMs,
    summary: runRow.summary,
    logs: redactedLogs,
    createdAt: runRow.createdAt.toISOString(),
  };
}

export async function handleDiscordInteraction(
  prisma: PrismaClient,
  botId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  // Discord Interaction Type 1 = PING verification
  if (Number(body.type) === 1) {
    return { type: 1 };
  }
  const dataObj = (body.data || {}) as Record<string, unknown>;
  const commandName = typeof dataObj.name === 'string' ? dataObj.name : 'status';
  const memberUser = ((body.member as Record<string, unknown> | undefined)?.user ||
    body.user ||
    {}) as Record<string, unknown>;
  const authorName = typeof memberUser.username === 'string' ? memberUser.username : 'discord-user';

  const run = await executeDiscordBotRun(prisma, botId, {
    triggerType: 'slash_command',
    commandName,
    authorName,
    liveSend: false,
  });

  // Discord Interaction Response Type 4 = CHANNEL_MESSAGE_WITH_SOURCE
  return {
    type: 4,
    data: {
      content: run.summary,
    },
  };
}

// ---------------------------------------------------------------------------
// 2. PERSISTENT HOLD QUEUE & BACKGROUND WORKFLOW SCHEDULER
// ---------------------------------------------------------------------------
export async function seedInitialScheduledJobs(prisma: PrismaClient): Promise<void> {
  const count = await prisma.scheduledWorkflowJob.count();
  if (count > 0) return;

  const clerkRule = await prisma.automationTriggerRule.findFirst({
    orderBy: { createdAt: 'asc' },
  });

  await prisma.scheduledWorkflowJob.create({
    data: {
      ruleId: clerkRule?.id || 'clerk-scheduled-sweep',
      ruleName: clerkRule?.name || 'Zero-LLM Board Clerk 6h Retirement Sweep',
      jobType: 'interval_schedule',
      payloadJson: JSON.stringify({
        eventType: 'schedule.interval',
        author: { name: 'folio-scheduler', role: 'system' },
        page: { title: 'Agent Handoff Board' },
      }),
      runAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      status: 'queued',
      resultSummary: 'Queued for next 6-hour deterministic hygiene window.',
    },
  });
}

export async function listScheduledJobs(prisma: PrismaClient): Promise<ScheduledWorkflowJobRecord[]> {
  const rows = await prisma.scheduledWorkflowJob.findMany({
    orderBy: [{ status: 'asc' }, { runAt: 'asc' }],
    take: 50,
  });
  return rows.map((r) => ({
    id: r.id,
    ruleId: r.ruleId,
    ruleName: r.ruleName,
    jobType: r.jobType as ScheduledWorkflowJobRecord['jobType'],
    payload: safeJsonParse<Record<string, unknown>>(r.payloadJson, {}),
    runAt: r.runAt.toISOString(),
    status: r.status as ScheduledWorkflowJobRecord['status'],
    resultSummary: r.resultSummary,
    createdAt: r.createdAt.toISOString(),
    executedAt: r.executedAt ? r.executedAt.toISOString() : null,
  }));
}

export async function executeScheduledJobById(
  prisma: PrismaClient,
  jobId: string,
  onBoardEvent?: (evt: Record<string, unknown>) => void
): Promise<ScheduledWorkflowJobRecord> {
  const job = await prisma.scheduledWorkflowJob.findUnique({ where: { id: jobId } });
  if (!job) throw new Error('Scheduled job not found');

  const payload = safeJsonParse<Record<string, unknown>>(job.payloadJson, {});
  const rule = await prisma.automationTriggerRule.findUnique({ where: { id: job.ruleId } });

  let status: 'completed' | 'failed' = 'completed';
  let resultSummary = '';

  try {
    if (rule) {
      const execs = await emitFolioEvent(prisma, {
        eventType: (rule.eventType as TriggerEventType) || 'schedule.interval',
        payload,
        ruleIdOverride: rule.id,
        onBoardEvent,
      });
      resultSummary = execs[0]?.summary || `Executed rule "${rule.name}" from scheduler queue.`;
    } else {
      const clerkRun = await runBoardClerk(prisma, {
        mode: 'dry_run',
        triggeredBy: 'folio-scheduler',
        onBoardEvent,
      });
      resultSummary = clerkRun.summaryLine;
    }
  } catch (err) {
    status = 'failed';
    resultSummary = err instanceof Error ? err.message : 'Scheduled job failed';
  }

  const updated = await prisma.scheduledWorkflowJob.update({
    where: { id: job.id },
    data: {
      status,
      resultSummary: resultSummary.slice(0, 400),
      executedAt: new Date(),
    },
  });

  return {
    id: updated.id,
    ruleId: updated.ruleId,
    ruleName: updated.ruleName,
    jobType: updated.jobType as ScheduledWorkflowJobRecord['jobType'],
    payload,
    runAt: updated.runAt.toISOString(),
    status: updated.status as ScheduledWorkflowJobRecord['status'],
    resultSummary: updated.resultSummary,
    createdAt: updated.createdAt.toISOString(),
    executedAt: updated.executedAt ? updated.executedAt.toISOString() : null,
  };
}

let schedulerTickRunning = false;

export async function processDueScheduledJobs(
  prisma: PrismaClient,
  onBoardEvent?: (evt: Record<string, unknown>) => void
): Promise<number> {
  if (schedulerTickRunning) return 0;
  schedulerTickRunning = true;
  try {
    const due = await prisma.scheduledWorkflowJob.findMany({
      where: {
        status: 'queued',
        runAt: { lte: new Date() },
      },
      orderBy: { runAt: 'asc' },
      take: 5,
    });
    for (const job of due) {
      await executeScheduledJobById(prisma, job.id, onBoardEvent);
    }
    return due.length;
  } finally {
    schedulerTickRunning = false;
  }
}

// ---------------------------------------------------------------------------
// 3. PAGE VERSION HISTORY & POINT-IN-TIME SNAPSHOTS (Encrypted Full-Page + Legacy)
// ---------------------------------------------------------------------------
function mapVersionSnapshotRow(r: {
  id: string;
  pageId: string;
  title: string;
  icon: string;
  markdown: string;
  authorName: string;
  reason: string;
  contentHash: string;
  snapshotMode: string;
  triggerKind: string;
  encryptedPayload: string | null;
  payloadIv: string | null;
  keyVersion: number;
  pageType: string;
  blockCount: number;
  rowCount: number;
  createdAt: Date;
}): PageVersionSnapshotRecord {
  return {
    id: r.id,
    pageId: r.pageId,
    title: r.title,
    icon: r.icon,
    markdown: r.markdown,
    authorName: r.authorName,
    reason: r.reason,
    contentHash: r.contentHash,
    snapshotMode:
      r.snapshotMode === 'encrypted_full' ? 'encrypted_full' : 'plaintext_markdown',
    triggerKind: (['auto', 'manual', 'pre_restore', 'pre_trash'].includes(r.triggerKind)
      ? r.triggerKind
      : 'manual') as PageVersionSnapshotRecord['triggerKind'],
    encryptedPayload: r.encryptedPayload,
    payloadIv: r.payloadIv,
    keyVersion: r.keyVersion,
    pageType: r.pageType === 'database' ? 'database' : 'page',
    blockCount: r.blockCount,
    rowCount: r.rowCount,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listPageVersions(
  prisma: PrismaClient,
  pageId: string
): Promise<PageVersionSnapshotRecord[]> {
  const rows = await prisma.pageVersionSnapshot.findMany({
    where: { pageId },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  return rows.map(mapVersionSnapshotRow);
}

export async function savePageVersionSnapshot(
  prisma: PrismaClient,
  input: {
    pageId: string;
    title?: string;
    icon?: string;
    markdown?: string;
    authorName?: string;
    reason?: string;
    snapshotMode?: 'encrypted_full' | 'plaintext_markdown';
    triggerKind?: 'auto' | 'manual' | 'pre_restore' | 'pre_trash';
    encryptedPayload?: string | null;
    payloadIv?: string | null;
    keyVersion?: number;
    contentHash?: string;
    pageType?: 'page' | 'database';
    blockCount?: number;
    rowCount?: number;
  }
): Promise<{ snapshot: PageVersionSnapshotRecord; deduplicated: boolean }> {
  const snapshotMode = input.snapshotMode === 'encrypted_full' ? 'encrypted_full' : 'plaintext_markdown';
  const triggerKind = input.triggerKind ?? 'manual';

  // For encrypted_full snapshots, never store private plaintext title or markdown on the server.
  const safeTitle = snapshotMode === 'encrypted_full' ? 'Encrypted Page Snapshot' : input.title || 'Untitled';
  const safeMarkdown = snapshotMode === 'encrypted_full' ? '' : input.markdown || '';
  const contentHash =
    input.contentHash && /^[a-f0-9]{16,64}$/i.test(input.contentHash)
      ? input.contentHash.toLowerCase()
      : sha256Hex(
          snapshotMode === 'encrypted_full'
            ? `${input.payloadIv || ''}:${input.encryptedPayload || ''}`
            : `${safeTitle}\n---\n${safeMarkdown}`
        );

  const latest = await prisma.pageVersionSnapshot.findFirst({
    where: { pageId: input.pageId },
    orderBy: { createdAt: 'desc' },
  });

  if (latest && latest.contentHash === contentHash && latest.snapshotMode === snapshotMode) {
    return {
      deduplicated: true,
      snapshot: mapVersionSnapshotRow(latest),
    };
  }

  const created = await prisma.pageVersionSnapshot.create({
    data: {
      pageId: input.pageId,
      title: safeTitle,
      icon: input.icon || '📄',
      markdown: safeMarkdown,
      authorName: (input.authorName || 'Workspace Author').slice(0, 60),
      reason: (
        input.reason ||
        (triggerKind === 'auto'
          ? 'Automatic checkpoint'
          : triggerKind === 'pre_restore'
            ? 'Safety snapshot before restore'
            : triggerKind === 'pre_trash'
              ? 'Safety snapshot before trash'
              : 'Manual checkpoint')
      ).slice(0, 120),
      contentHash,
      snapshotMode,
      triggerKind,
      encryptedPayload: snapshotMode === 'encrypted_full' ? input.encryptedPayload || null : null,
      payloadIv: snapshotMode === 'encrypted_full' ? input.payloadIv || null : null,
      keyVersion: input.keyVersion ?? 1,
      pageType: input.pageType === 'database' ? 'database' : 'page',
      blockCount: Math.max(0, Math.floor(input.blockCount ?? 0)),
      rowCount: Math.max(0, Math.floor(input.rowCount ?? 0)),
    },
  });

  // Cap automatic checkpoints at 50 per page while preserving manual/pre_restore/pre_trash checkpoints
  if (triggerKind === 'auto') {
    const excessAutos = await prisma.pageVersionSnapshot.findMany({
      where: { pageId: input.pageId, triggerKind: 'auto' },
      orderBy: { createdAt: 'desc' },
      skip: 50,
      select: { id: true },
    });
    if (excessAutos.length > 0) {
      await prisma.pageVersionSnapshot.deleteMany({
        where: { id: { in: excessAutos.map((r) => r.id) } },
      });
    }
  }

  return {
    deduplicated: false,
    snapshot: mapVersionSnapshotRow(created),
  };
}

// ---------------------------------------------------------------------------
// 4. PER-AGENT MCP GUARDRAILS & HUMAN APPROVAL QUEUE
// ---------------------------------------------------------------------------
export async function checkAgentMcpGuardrail(
  prisma: PrismaClient,
  input: {
    clientId: string;
    actionType: string;
    targetChannel?: string | null;
    targetSummary: string;
    payload: Record<string, unknown>;
    isDestructive: boolean;
  }
): Promise<{
  allowed: boolean;
  statusCode?: number;
  message?: string;
  approvalId?: string;
}> {
  const client = await prisma.oAuthClient.findUnique({ where: { clientId: input.clientId } });
  if (!client) return { allowed: true };

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recentAuditRows = await prisma.apiAuditLog.findMany({
    where: {
      provider: client.providerType,
      method: { in: ['POST', 'PUT', 'PATCH', 'DELETE'] },
      createdAt: { gte: oneHourAgo },
    },
    select: {
      method: true,
      path: true,
      statusCode: true,
      summary: true,
    },
  });
  const writesInWindow = countEffectiveAuditWrites(recentAuditRows);

  const allowedChannels = safeJsonParse<string[]>(client.allowedChannelsJson, ['*']);
  const decision = evaluateMcpGuardrail({
    writesInWindow,
    maxWritesPerHour: client.maxWritesPerHour,
    allowedChannels,
    targetChannel: input.targetChannel,
    isDestructive: input.isDestructive,
    requireApprovalForDestructive: client.requireApprovalForDestructive,
  });

  if (decision.decision === 'deny_quota') {
    return { allowed: false, statusCode: 429, message: decision.reason };
  }
  if (decision.decision === 'deny_channel') {
    return { allowed: false, statusCode: 403, message: decision.reason };
  }
  if (decision.decision === 'require_approval') {
    const queued = await prisma.pendingAgentApproval.create({
      data: {
        clientId: client.clientId,
        clientName: client.name,
        providerType: client.providerType,
        actionType: input.actionType,
        targetSummary: input.targetSummary.slice(0, 240),
        payloadJson: JSON.stringify(input.payload),
        status: 'pending',
      },
    });
    return {
      allowed: false,
      statusCode: 202,
      message: `${decision.reason} (Approval ID: ${queued.id})`,
      approvalId: queued.id,
    };
  }
  return { allowed: true };
}

export async function listPendingApprovals(
  prisma: PrismaClient
): Promise<PendingAgentApprovalRecord[]> {
  const rows = await prisma.pendingAgentApproval.findMany({
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: 50,
  });
  return rows.map((r) => ({
    id: r.id,
    clientId: r.clientId,
    clientName: r.clientName,
    providerType: r.providerType,
    actionType: r.actionType,
    targetSummary: r.targetSummary,
    payload: safeJsonParse<Record<string, unknown>>(r.payloadJson, {}),
    status: r.status as PendingAgentApprovalRecord['status'],
    decidedBy: r.decidedBy,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function decidePendingApproval(
  prisma: PrismaClient,
  id: string,
  decision: 'approved' | 'rejected',
  decidedBy: string,
  onBoardEvent?: (evt: Record<string, unknown>) => void
): Promise<PendingAgentApprovalRecord> {
  const item = await prisma.pendingAgentApproval.findUnique({ where: { id } });
  if (!item) throw new Error('Approval request not found');

  if (decision === 'approved' && item.actionType === 'run_board_clerk') {
    await runBoardClerk(prisma, {
      mode: 'execute',
      triggeredBy: `approved:${decidedBy}`,
      onBoardEvent,
    });
  }

  const updated = await prisma.pendingAgentApproval.update({
    where: { id },
    data: {
      status: decision,
      decidedBy: decidedBy.slice(0, 60),
      decidedAt: new Date(),
    },
  });

  return {
    id: updated.id,
    clientId: updated.clientId,
    clientName: updated.clientName,
    providerType: updated.providerType,
    actionType: updated.actionType,
    targetSummary: updated.targetSummary,
    payload: safeJsonParse<Record<string, unknown>>(updated.payloadJson, {}),
    status: updated.status as PendingAgentApprovalRecord['status'],
    decidedBy: updated.decidedBy,
    decidedAt: updated.decidedAt ? updated.decidedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 5. INBOUND GITHUB WEBHOOK RECEIVER (HMAC-SHA256)
// ---------------------------------------------------------------------------
export async function resolveGitHubWebhookSecret(
  prisma: PrismaClient,
  repoFullName?: string
): Promise<string | null> {
  if (repoFullName && repoFullName.includes('/')) {
    const [owner, repo] = repoFullName.split('/');
    const conn = await prisma.gitHubRepoConnector.findUnique({
      where: { owner_repo: { owner, repo } },
    });
    if (conn?.webhookSecretEncrypted && conn.webhookIv && conn.webhookAuthTag) {
      const dec = decryptSecretValue({
        encryptedValue: conn.webhookSecretEncrypted,
        iv: conn.webhookIv,
        authTag: conn.webhookAuthTag,
      });
      if (dec) return dec;
    }
  }

  const secretRow = await prisma.workspaceSecret.findFirst({
    where: { name: 'GITHUB_WEBHOOK_SECRET' },
  });
  if (secretRow) {
    const dec = decryptSecretValue({
      encryptedValue: secretRow.encryptedValue,
      iv: secretRow.iv,
      authTag: secretRow.authTag,
    });
    if (dec) return dec;
  }

  if (process.env.GITHUB_WEBHOOK_SECRET && process.env.GITHUB_WEBHOOK_SECRET.trim()) {
    return process.env.GITHUB_WEBHOOK_SECRET.trim();
  }
  return null;
}

export async function processInboundGitHubWebhook(
  prisma: PrismaClient,
  input: {
    eventType: string;
    signatureHeader?: string;
    rawBody: string;
    allowTestSecretOverride?: string;
    onBoardEvent?: (evt: Record<string, unknown>) => void;
  }
): Promise<{
  verified: boolean;
  folioEvent: TriggerEventType | null;
  summary: string;
  triggeredCount: number;
}> {
  const payload = safeJsonParse<Record<string, unknown>>(input.rawBody, {});
  const repoObj = (payload.repository || {}) as Record<string, unknown>;
  const repoFullName =
    typeof repoObj.full_name === 'string' ? repoObj.full_name : 'folio-hq/folio-workspace';

  const secret =
    input.allowTestSecretOverride || (await resolveGitHubWebhookSecret(prisma, repoFullName));

  if (!secret || !verifyGitHubHmacSignature(input.rawBody, input.signatureHeader, secret)) {
    return {
      verified: false,
      folioEvent: null,
      summary: 'Rejected: invalid or missing X-Hub-Signature-256 HMAC signature.',
      triggeredCount: 0,
    };
  }

  let folioEvent: TriggerEventType | null = null;
  let summary = `Verified GitHub ${input.eventType} webhook for ${repoFullName}`;
  const eventPayload: Record<string, unknown> = {
    repo: { fullName: repoFullName },
    author: {
      name:
        String(
          ((payload.sender as Record<string, unknown> | undefined)?.login as string | undefined) ||
            'github-webhook'
        ),
      role: 'github',
    },
    timestamp: new Date().toISOString(),
  };

  if (input.eventType === 'pull_request') {
    const pr = (payload.pull_request || {}) as Record<string, unknown>;
    const number = Number(pr.number || payload.number || 0);
    const title = String(pr.title || 'GitHub Pull Request');
    const merged = Boolean(pr.merged);
    const state = merged ? 'merged' : String(pr.state || 'open');

    if (number > 0) {
      await prisma.gitHubTrackedItem.upsert({
        where: {
          repoFullName_kind_number: {
            repoFullName,
            kind: 'pull_request',
            number,
          },
        },
        update: { title, state, updatedAt: new Date() },
        create: {
          repoFullName,
          kind: 'pull_request',
          number,
          title,
          state,
          author: String(((pr.user as Record<string, unknown> | undefined)?.login as string) || 'github'),
          externalUrl: typeof pr.html_url === 'string' ? pr.html_url : null,
        },
      });
    }

    eventPayload.pr = { number, title, state, merged };
    if (merged || payload.action === 'closed') {
      folioEvent = 'github.pr_merged';
      summary = `Verified HMAC & synced merged PR #${number} (${title})`;
    }
  } else if (input.eventType === 'issues') {
    const issue = (payload.issue || {}) as Record<string, unknown>;
    const number = Number(issue.number || 0);
    const title = String(issue.title || 'GitHub Issue');
    const state = String(issue.state || 'open');
    if (number > 0) {
      await prisma.gitHubTrackedItem.upsert({
        where: {
          repoFullName_kind_number: {
            repoFullName,
            kind: 'issue',
            number,
          },
        },
        update: { title, state, updatedAt: new Date() },
        create: {
          repoFullName,
          kind: 'issue',
          number,
          title,
          state,
          author: String(((issue.user as Record<string, unknown> | undefined)?.login as string) || 'github'),
          externalUrl: typeof issue.html_url === 'string' ? issue.html_url : null,
        },
      });
    }
    eventPayload.pr = { number, title, state };
    folioEvent = 'github.issue_linked';
    summary = `Verified HMAC & synced GitHub Issue #${number} (${title})`;
  } else if (input.eventType === 'push') {
    folioEvent = 'github.push';
    const ref = String(payload.ref || 'refs/heads/main');
    summary = `Verified HMAC & processed push to ${ref} on ${repoFullName}`;
  }

  let triggeredCount = 0;
  if (folioEvent) {
    const execs = await emitFolioEvent(prisma, {
      eventType: folioEvent,
      payload: eventPayload,
      onBoardEvent: input.onBoardEvent,
    });
    triggeredCount = execs.length;
  }

  return { verified: true, folioEvent, summary, triggeredCount };
}

export function createSignedTestWebhook(
  eventType: string,
  payload: Record<string, unknown>,
  secret: string
): { rawBody: string; signatureHeader: string; eventType: string } {
  const rawBody = JSON.stringify(payload);
  return {
    rawBody,
    signatureHeader: computeGitHubHmacSignature(rawBody, secret),
    eventType,
  };
}

// ---------------------------------------------------------------------------
// 6. ENCRYPTED BACKUP ROTATION & SHA-256 INTEGRITY LOGS
// ---------------------------------------------------------------------------
export async function listBackupLogs(prisma: PrismaClient): Promise<BackupSnapshotLogRecord[]> {
  const rows = await prisma.backupSnapshotLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  return rows.map((r) => ({
    id: r.id,
    destination: r.destination,
    fileName: r.fileName,
    sha256: r.sha256,
    byteSize: r.byteSize,
    retentionTier: r.retentionTier as BackupSnapshotLogRecord['retentionTier'],
    verifiedOk: r.verifiedOk,
    verifiedAt: r.verifiedAt ? r.verifiedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function createAndVerifyBackupSnapshot(
  prisma: PrismaClient,
  destination: string,
  retentionTier: 'daily' | 'weekly' | 'manual' = 'daily'
): Promise<BackupSnapshotLogRecord> {
  const bundle = await exportEncryptedDatabaseBundle(prisma);
  const serialized = JSON.stringify(bundle);
  const fileName = `folio-backup-${new Date().toISOString().slice(0, 10)}-${bundle.sha256.slice(0, 8)}.folio.enc`;

  // Verify decrypt + SHA-256 dry-run immediately
  const decrypted = decryptSecretValue({
    encryptedValue: bundle.cipher.ciphertext,
    iv: bundle.cipher.iv,
    authTag: bundle.cipher.authTag,
  });
  const verifiedOk = Boolean(decrypted && sha256Hex(decrypted) === bundle.sha256);

  const row = await prisma.backupSnapshotLog.create({
    data: {
      destination,
      fileName,
      sha256: bundle.sha256,
      byteSize: Buffer.byteLength(serialized, 'utf8'),
      retentionTier,
      verifiedOk,
      verifiedAt: new Date(),
    },
  });

  return {
    id: row.id,
    destination: row.destination,
    fileName: row.fileName,
    sha256: row.sha256,
    byteSize: row.byteSize,
    retentionTier: row.retentionTier as BackupSnapshotLogRecord['retentionTier'],
    verifiedOk: row.verifiedOk,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function rotateBackupSnapshots(
  prisma: PrismaClient,
  policy: { retainDaily: number; retainWeekly: number }
): Promise<{ kept: number; pruned: number }> {
  const all = await prisma.backupSnapshotLog.findMany({ orderBy: { createdAt: 'desc' } });
  const plan = computeBackupRetentionPlan(
    all.map((a) => ({
      id: a.id,
      retentionTier: a.retentionTier as 'daily' | 'weekly' | 'manual',
      createdAt: a.createdAt,
    })),
    policy
  );
  if (plan.pruneIds.length > 0) {
    await prisma.backupSnapshotLog.deleteMany({ where: { id: { in: plan.pruneIds } } });
  }
  return { kept: plan.keepIds.length, pruned: plan.pruneIds.length };
}
