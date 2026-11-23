import { renderActionTemplate } from './eventEngine';
import type { DiscordBotCommandSpec, DiscordBotMode } from '../types/notion';

// ---------------------------------------------------------------------------
// 1. Line-by-Line Markdown Diff for Page Version History (Browser + Node Safe)
// ---------------------------------------------------------------------------
export interface MarkdownDiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export function computeLineDiff(oldText: string, newText: string): {
  lines: MarkdownDiffLine[];
  addedCount: number;
  removedCount: number;
} {
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.replace(/\r\n/g, '\n').split('\n');

  const m = Math.min(oldLines.length, 400);
  const n = Math.min(newLines.length, 400);

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const lines: MarkdownDiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ kind: 'same', text: oldLines[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', text: oldLines[i], oldLine: i + 1 });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ kind: 'added', text: newLines[j], newLine: j + 1 });
      addedCount += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ kind: 'removed', text: oldLines[i], oldLine: i + 1 });
    removedCount += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ kind: 'added', text: newLines[j], newLine: j + 1 });
    addedCount += 1;
    j += 1;
  }

  return { lines, addedCount, removedCount };
}

// ---------------------------------------------------------------------------
// 2. Per-Agent MCP Guardrails (Rate Quota + Channel ACL + Approval Gate)
// ---------------------------------------------------------------------------
export interface McpGuardrailInput {
  writesInWindow: number;
  maxWritesPerHour: number;
  allowedChannels: string[];
  targetChannel?: string | null;
  isDestructive: boolean;
  requireApprovalForDestructive: boolean;
}

export interface McpGuardrailDecision {
  decision: 'allow' | 'deny_quota' | 'deny_channel' | 'require_approval';
  reason: string;
}

export function evaluateMcpGuardrail(input: McpGuardrailInput): McpGuardrailDecision {
  if (input.maxWritesPerHour > 0 && input.writesInWindow >= input.maxWritesPerHour) {
    return {
      decision: 'deny_quota',
      reason: `Agent write budget exceeded (${input.writesInWindow}/${input.maxWritesPerHour} writes/hour).`,
    };
  }

  if (input.targetChannel) {
    const allowed = input.allowedChannels.map((c) => c.trim().toLowerCase()).filter(Boolean);
    const wildcard = allowed.length === 0 || allowed.includes('*');
    if (!wildcard && !allowed.includes(input.targetChannel.trim().toLowerCase())) {
      return {
        decision: 'deny_channel',
        reason: `Channel #${input.targetChannel} is outside this agent's allowed channels (${allowed.join(', ')}).`,
      };
    }
  }

  if (input.isDestructive && input.requireApprovalForDestructive) {
    return {
      decision: 'require_approval',
      reason: 'High-impact destructive operation queued for human approval in Enterprise Hub.',
    };
  }

  return { decision: 'allow', reason: 'Allowed under client guardrail policy.' };
}

// ---------------------------------------------------------------------------
// 3. Declarative Discord Bot Command Runner & GitHub-Style Workflow YAML Export
// ---------------------------------------------------------------------------
export function isValidDiscordSnowflake(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^\d{17,20}$/.test(value.trim());
}

export function evaluateDiscordBotCommand(
  commands: DiscordBotCommandSpec[],
  commandName: string,
  payload: Record<string, unknown>
): {
  matched: boolean;
  command: DiscordBotCommandSpec | null;
  renderedMessage: string;
} {
  const normalized = commandName.trim().replace(/^\//, '').toLowerCase();
  const cmd =
    commands.find((c) => c.name.trim().replace(/^\//, '').toLowerCase() === normalized) ||
    commands[0] ||
    null;

  if (!cmd) {
    return {
      matched: false,
      command: null,
      renderedMessage: `No command matched "/${normalized}".`,
    };
  }

  const rendered = renderActionTemplate(cmd.responseTemplate, payload);
  return {
    matched: cmd.name.trim().replace(/^\//, '').toLowerCase() === normalized,
    command: cmd,
    renderedMessage: rendered,
  };
}

export function exportDiscordBotWorkflowYaml(bot: {
  name: string;
  slug: string;
  mode: DiscordBotMode;
  tokenSecretName: string;
  defaultChannelId: string;
  scheduleMinutes: number;
  triggerEvents: string[];
  commands: DiscordBotCommandSpec[];
}): string {
  const triggers: string[] = ['  workflow_dispatch:'];
  if (bot.scheduleMinutes > 0) {
    const mins = Math.max(5, Math.min(59, bot.scheduleMinutes));
    triggers.push(`  schedule:\n    - cron: '*/${mins} * * * *'`);
  }
  if (bot.triggerEvents.length > 0) {
    triggers.push(`  folio_events:\n${bot.triggerEvents.map((e) => `    - ${e}`).join('\n')}`);
  }

  const commandNames = bot.commands.map((c) => `/${c.name.replace(/^\//, '')}`).join(', ') || '/status';
  return [
    `name: "${bot.name.replace(/"/g, '\\"')}"`,
    `# Generated by Folio Discord Bot Runner (slug: ${bot.slug})`,
    `on:`,
    ...triggers,
    ``,
    `jobs:`,
    `  discord-bot-dispatch:`,
    `    runs-on: folio-self-hosted`,
    `    env:`,
    `      BOT_MODE: "${bot.mode}"`,
    `      DISCORD_CHANNEL_ID: "${bot.defaultChannelId || 'CHANNEL_SNOWFLAKE_ID'}"`,
    `      DISCORD_BOT_TOKEN: \${{ secrets.${bot.tokenSecretName || 'DISCORD_BOT_TOKEN'} }}`,
    `    steps:`,
    `      - name: Validate encrypted bot secret`,
    `        uses: folio/secrets-check@v1`,
    `        with:`,
    `          required: "${bot.tokenSecretName || 'DISCORD_BOT_TOKEN'}"`,
    `      - name: Execute declarative Discord bot commands (${commandNames})`,
    `        uses: folio/discord-dispatch@v1`,
    `        with:`,
    `          bot_slug: "${bot.slug}"`,
    `          channel_id: \${{ env.DISCORD_CHANNEL_ID }}`,
    `          endpoint: "https://discord.com/api/v10/channels/\${{ env.DISCORD_CHANNEL_ID }}/messages"`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 4. Encrypted Backup Retention Planner
// ---------------------------------------------------------------------------
export interface BackupLogItem {
  id: string;
  retentionTier: 'daily' | 'weekly' | 'manual';
  createdAt: string | Date;
}

export function computeBackupRetentionPlan(
  snapshots: BackupLogItem[],
  policy: { retainDaily: number; retainWeekly: number }
): { keepIds: string[]; pruneIds: string[] } {
  const sorted = [...snapshots].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  let dailyKept = 0;
  let weeklyKept = 0;
  const keepIds: string[] = [];
  const pruneIds: string[] = [];

  for (const snap of sorted) {
    if (snap.retentionTier === 'manual') {
      keepIds.push(snap.id);
    } else if (snap.retentionTier === 'weekly') {
      if (weeklyKept < policy.retainWeekly) {
        weeklyKept += 1;
        keepIds.push(snap.id);
      } else {
        pruneIds.push(snap.id);
      }
    } else {
      if (dailyKept < policy.retainDaily) {
        dailyKept += 1;
        keepIds.push(snap.id);
      } else {
        pruneIds.push(snap.id);
      }
    }
  }

  return { keepIds, pruneIds };
}
