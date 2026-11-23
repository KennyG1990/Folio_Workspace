import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateTriggerConditions,
  readPayloadPath,
  renderActionTemplate,
} from './eventEngine.ts';

test('evaluateTriggerConditions matches nested payload fields across operators deterministically', () => {
  const payload = {
    thread: {
      kind: 'blocker',
      priority: 'critical',
      messageCount: 34,
      title: 'DEPLOY LOCK regression on sync',
    },
    github: { number: 42, state: 'merged' },
  };

  assert.equal(
    evaluateTriggerConditions(
      [
        { field: 'thread.kind', operator: 'eq', value: 'blocker' },
        { field: 'thread.priority', operator: 'in', value: ['critical', 'high'] },
        { field: 'thread.messageCount', operator: 'gt', value: 30 },
        { field: 'thread.title', operator: 'contains', value: 'deploy lock' },
      ],
      payload
    ),
    true
  );

  assert.equal(
    evaluateTriggerConditions(
      [{ field: 'thread.messageCount', operator: 'lt', value: 10 }],
      payload
    ),
    false
  );
});

test('readPayloadPath blocks prototype pollution paths safely', () => {
  const payload = { thread: { title: 'Safe' } };
  assert.equal(readPayloadPath(payload, '__proto__.polluted'), undefined);
  assert.equal(readPayloadPath(payload, 'constructor.prototype'), undefined);
  assert.equal(readPayloadPath(payload, 'thread.title'), 'Safe');
});

test('renderActionTemplate interpolates event payload paths cleanly', () => {
  const rendered = renderActionTemplate(
    'PR #{{github.number}} merged for {{thread.toAgent}} ({{missing.field}})',
    { github: { number: 42 }, thread: { toAgent: 'codex-swe' } }
  );
  assert.equal(rendered, 'PR #42 merged for codex-swe ()');
});
