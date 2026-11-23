import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_TEMPLATE_PAYLOAD,
  computeExecutionLogStats,
  exportExecutionLogsToCsv,
  extractTemplateVariables,
  filterExecutionLogs,
  renderTemplateString,
  validateTemplateVariables,
} from './templateVariables';
import type { AutomationTriggerExecutionRecord } from '../types/notion';

test('renderTemplateString interpolates both {page.title} single-brace and {{author.name}} double-brace variables', () => {
  const tpl = 'Page "{page.title}" updated by {author.name} (branch: {{thread.gitBranch}}, PR #{github.number})';
  const rendered = renderTemplateString(tpl, SAMPLE_TEMPLATE_PAYLOAD);
  assert.equal(
    rendered,
    'Page "Engineering RFC: CRDT Sync" updated by Alex Chen (branch: fix/ws-reconnect, PR #42)'
  );
});

test('renderTemplateString preserves JSON braces and blocks prototype pollution paths', () => {
  const jsonLike = '{"event": "{page.title}", "bad": "{__proto__.polluted}", "ctor": "{constructor.name}"}';
  const rendered = renderTemplateString(jsonLike, SAMPLE_TEMPLATE_PAYLOAD);
  assert.equal(
    rendered,
    '{"event": "Engineering RFC: CRDT Sync", "bad": "", "ctor": ""}'
  );

  const validation = validateTemplateVariables('Hello {author.name}, bad {__proto__.x}, custom {foo.bar}');
  assert.deepEqual(validation.usedVariables, ['author.name', '__proto__.x', 'foo.bar']);
  assert.deepEqual(validation.blockedVariables, ['__proto__.x']);
  assert.deepEqual(validation.unknownVariables, ['foo.bar']);
  assert.deepEqual(extractTemplateVariables('{page.title} & {page.title}'), ['page.title']);
});

test('filterExecutionLogs and computeExecutionLogStats filter by query, status, eventType, and ruleId', () => {
  const sampleLogs: AutomationTriggerExecutionRecord[] = [
    {
      id: 'ex_1',
      ruleId: 'r_1',
      ruleName: 'Retire Verified Rows',
      eventType: 'status.changed',
      matched: true,
      status: 'success',
      summary: 'Archived row with SHA-256 copy',
      logs: ['Hold gate verified', 'SHA-256 copy verified'],
      durationMs: 12,
      createdAt: '2026-11-22T20:00:00.000Z',
    },
    {
      id: 'ex_2',
      ruleId: 'r_2',
      ruleName: 'Notify Slack on Urgent Tag',
      eventType: 'block.tagged',
      matched: true,
      status: 'error',
      summary: 'Webhook returned HTTP 500',
      logs: ['POST webhook failed with timeout'],
      durationMs: 48,
      createdAt: '2026-11-22T21:00:00.000Z',
    },
    {
      id: 'ex_3',
      ruleId: 'r_1',
      ruleName: 'Retire Verified Rows',
      eventType: 'status.changed',
      matched: false,
      status: 'skipped',
      summary: 'Conditions did not match',
      logs: ['thread.verdict != VERIFIED'],
      durationMs: 3,
      createdAt: '2026-11-22T21:30:00.000Z',
    },
  ];

  const byError = filterExecutionLogs(sampleLogs, {
    query: '',
    status: 'error',
    eventType: 'all',
    ruleId: 'all',
  });
  assert.equal(byError.length, 1);
  assert.equal(byError[0].id, 'ex_2');

  const byNestedLogQuery = filterExecutionLogs(sampleLogs, {
    query: 'timeout',
    status: 'all',
    eventType: 'all',
    ruleId: 'all',
  });
  assert.equal(byNestedLogQuery.length, 1);
  assert.equal(byNestedLogQuery[0].id, 'ex_2');

  const stats = computeExecutionLogStats(sampleLogs);
  assert.equal(stats.total, 3);
  assert.equal(stats.successCount, 1);
  assert.equal(stats.errorCount, 1);
  assert.equal(stats.skippedCount, 1);
  assert.equal(stats.successRatePct, 33);
  assert.equal(stats.avgDurationMs, 21);

  const csv = exportExecutionLogsToCsv([
    {
      ...sampleLogs[0],
      summary: '=CMD("calc") injection test',
    },
  ]);
  assert.ok(csv.includes(`"'=CMD(""calc"") injection test"`));
});
