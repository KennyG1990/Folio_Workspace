import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEncryptedSearchIndex,
  searchEncryptedIndex,
} from './encryptedSearch';
import {
  computeBackupRetentionPlan,
  computeGitHubHmacSignature,
  computeLineDiff,
  evaluateDiscordBotCommand,
  evaluateMcpGuardrail,
  exportDiscordBotWorkflowYaml,
  isValidDiscordSnowflake,
  verifyGitHubHmacSignature,
} from './platformEngines';
import { buildUnifiedApiRegistry, renderRegistryLlmsTxt } from './apiRegistry';
import type { NotionPage } from '../types/notion';

function makePage(partial: Partial<NotionPage> & { id: string; title: string }): NotionPage {
  return {
    icon: '📄',
    parentId: null,
    pageType: 'page',
    isFavorite: false,
    isTrashed: false,
    mcpExposed: false,
    tags: [],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {},
    order: 'a0',
    createdAt: 1000,
    updatedAt: 2000,
    hlc: '0001:0000:dev',
    ...partial,
  };
}

describe('Encrypted client-side full-text search', () => {
  const pages: Record<string, NotionPage> = {
    p1: makePage({
      id: 'p1',
      title: 'Zero-Knowledge Sync Spec',
      tags: ['crypto', 'architecture'],
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Uses AES-256-GCM envelopes with #e2ee recovery keys and CRDT hybrid logical clocks.',
          order: 'a0',
          hlc: '1',
        },
      },
    }),
    p2: makePage({
      id: 'p2',
      title: 'Sprint Roadmap',
      pageType: 'database',
      tags: ['planning'],
      database: {
        id: 'db1',
        title: 'Sprint Roadmap',
        icon: '📊',
        defaultView: 'table',
        groupByPropertyId: 'status',
        properties: [{ id: 'title', name: 'Name', type: 'title' }],
        rows: {
          r1: {
            id: 'r1',
            properties: { title: 'Ship Antigravity OAuth PKCE bridge' },
            order: 'a0',
            hlc: '1',
          },
        },
        hlc: '1',
      },
    }),
    p3: makePage({
      id: 'p3',
      title: 'Deleted Secret Draft',
      isTrashed: true,
    }),
  };

  it('indexes decrypted block text, inline #tags, and database cells while excluding trashed pages', () => {
    const idx = buildEncryptedSearchIndex(pages);
    assert.equal(idx.docs.length, 2);
    assert.ok(idx.allTags.includes('e2ee'));
    assert.ok(idx.allTags.includes('crypto'));

    const blockHits = searchEncryptedIndex(idx, 'hybrid logical clocks');
    assert.equal(blockHits.length, 1);
    assert.equal(blockHits[0].pageId, 'p1');
    assert.ok(blockHits[0].matchedIn.includes('block'));

    const dbHits = searchEncryptedIndex(idx, 'Antigravity OAuth');
    assert.equal(dbHits.length, 1);
    assert.equal(dbHits[0].pageId, 'p2');
    assert.ok(dbHits[0].matchedIn.includes('database'));

    const tagFiltered = searchEncryptedIndex(idx, '', { tag: 'e2ee' });
    assert.equal(tagFiltered.length, 1);
    assert.equal(tagFiltered[0].pageId, 'p1');
  });
});

describe('GitHub HMAC-SHA256 webhook verification', () => {
  it('accepts valid timing-safe signatures and rejects tampered/missing signatures', () => {
    const body = JSON.stringify({ action: 'closed', pull_request: { number: 42, merged: true } });
    const secret = 'whsec_test_super_secret_key';
    const validSig = computeGitHubHmacSignature(body, secret);

    assert.equal(verifyGitHubHmacSignature(body, validSig, secret), true);
    assert.equal(verifyGitHubHmacSignature(body + ' ', validSig, secret), false);
    assert.equal(verifyGitHubHmacSignature(body, 'sha256=deadbeef', secret), false);
    assert.equal(verifyGitHubHmacSignature(body, undefined, secret), false);
    assert.equal(verifyGitHubHmacSignature(body, validSig, ''), false);
  });
});

describe('Markdown line diff for Page Version History', () => {
  it('detects added, removed, and unchanged lines accurately', () => {
    const diff = computeLineDiff('# Title\nOld line\nKeep me', '# Title\nNew line\nKeep me\nExtra');
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.addedCount, 2);
    assert.ok(diff.lines.some((l) => l.kind === 'removed' && l.text === 'Old line'));
    assert.ok(diff.lines.some((l) => l.kind === 'added' && l.text === 'New line'));
  });
});

describe('Per-agent MCP guardrails', () => {
  it('enforces hourly write quota, channel allowlists, and destructive approval gates', () => {
    assert.equal(
      evaluateMcpGuardrail({
        writesInWindow: 120,
        maxWritesPerHour: 120,
        allowedChannels: ['*'],
        isDestructive: false,
        requireApprovalForDestructive: true,
      }).decision,
      'deny_quota'
    );

    assert.equal(
      evaluateMcpGuardrail({
        writesInWindow: 5,
        maxWritesPerHour: 120,
        allowedChannels: ['backend-architecture'],
        targetChannel: 'ci-and-blockers',
        isDestructive: false,
        requireApprovalForDestructive: true,
      }).decision,
      'deny_channel'
    );

    assert.equal(
      evaluateMcpGuardrail({
        writesInWindow: 2,
        maxWritesPerHour: 120,
        allowedChannels: ['*'],
        isDestructive: true,
        requireApprovalForDestructive: true,
      }).decision,
      'require_approval'
    );

    assert.equal(
      evaluateMcpGuardrail({
        writesInWindow: 2,
        maxWritesPerHour: 120,
        allowedChannels: ['*'],
        isDestructive: false,
        requireApprovalForDestructive: true,
      }).decision,
      'allow'
    );
  });
});

describe('Discord bot runner & YAML workflow generator', () => {
  it('renders slash command templates with dynamic variables and exports GitHub-style YAML', () => {
    const res = evaluateDiscordBotCommand(
      [
        {
          name: 'handoff',
          description: 'Announce a new handoff',
          responseTemplate: 'Handoff "{thread.title}" assigned to {author.name} on {page.title}',
        },
      ],
      '/handoff',
      {
        thread: { title: 'Fix WS reconnect' },
        author: { name: 'codex-swe' },
        page: { title: 'Sync Spec' },
      }
    );
    assert.equal(res.matched, true);
    assert.equal(res.renderedMessage, 'Handoff "Fix WS reconnect" assigned to codex-swe on Sync Spec');

    const yaml = exportDiscordBotWorkflowYaml({
      name: 'Ops Notifier',
      slug: 'ops-notifier',
      mode: 'event_bridge',
      tokenSecretName: 'DISCORD_BOT_TOKEN',
      defaultChannelId: '123456789012345678',
      scheduleMinutes: 15,
      triggerEvents: ['thread.blocked'],
      commands: [{ name: 'status', description: 'Check board', responseTemplate: 'OK' }],
    });
    assert.ok(yaml.includes('secrets.DISCORD_BOT_TOKEN'));
    assert.ok(yaml.includes('https://discord.com/api/v10/channels/'));
    assert.equal(isValidDiscordSnowflake('123456789012345678'), true);
    assert.equal(isValidDiscordSnowflake('not-a-snowflake'), false);
  });
});

describe('Encrypted backup retention planner', () => {
  it('keeps daily, weekly, and manual snapshots according to policy and prunes older extras', () => {
    const plan = computeBackupRetentionPlan(
      [
        { id: 'd1', retentionTier: 'daily', createdAt: '2026-11-22T10:00:00Z' },
        { id: 'd2', retentionTier: 'daily', createdAt: '2026-11-21T10:00:00Z' },
        { id: 'd3', retentionTier: 'daily', createdAt: '2026-11-20T10:00:00Z' },
        { id: 'w1', retentionTier: 'weekly', createdAt: '2026-11-15T10:00:00Z' },
        { id: 'm1', retentionTier: 'manual', createdAt: '2026-10-01T10:00:00Z' },
      ],
      { retainDaily: 2, retainWeekly: 1 }
    );
    assert.deepEqual(plan.keepIds.sort(), ['d1', 'd2', 'm1', 'w1']);
    assert.deepEqual(plan.pruneIds, ['d3']);
  });
});

describe('Unified API & MCP Registry', () => {
  it('exposes Antigravity OAuth, MCP JSON-RPC, Discord bots, Webhooks, and llms.txt', () => {
    const manifest = buildUnifiedApiRegistry('https://folio.example.com');
    assert.ok(manifest.supportedProviders.includes('gemini_antigravity'));
    assert.ok(manifest.endpoints.some((e) => e.path === '/api/mcp'));
    assert.ok(manifest.endpoints.some((e) => e.path === '/api/webhooks/github'));
    assert.ok(manifest.endpoints.some((e) => e.path === '/api/discord/bots'));

    const llmsTxt = renderRegistryLlmsTxt('https://folio.example.com');
    assert.ok(llmsTxt.includes('Google Gemini Antigravity'));
    assert.ok(llmsTxt.includes('https://folio.example.com/api/mcp'));
    assert.ok(llmsTxt.includes('{page.title}'));
  });
});
