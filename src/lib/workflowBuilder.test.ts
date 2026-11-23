import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_PALETTE,
  WORKFLOW_PRESETS,
  compileChainToRulePayload,
  createNodeFromPalette,
  hydratePresetToChain,
  hydrateRuleToChain,
  insertChainNode,
  removeChainNode,
  reorderChainNodes,
  updateChainNodeParams,
} from './workflowBuilder';
import type { AutomationTriggerRuleRecord } from '../types/notion';

test('visual workflow chain compiles "Retire After 6 Hours" preset cleanly into SQLite trigger payload', () => {
  const preset = WORKFLOW_PRESETS.find((p) => p.id === 'retire-after-6h')!;
  const nodes = hydratePresetToChain(preset);
  const compiled = compileChainToRulePayload(preset.name, preset.description, nodes, true);

  assert.equal(compiled.ok, true);
  if (compiled.ok) {
    assert.equal(compiled.payload.eventType, 'status.changed');
    assert.equal(compiled.payload.conditions.length, 2);
    assert.equal(compiled.payload.conditions[0].field, 'thread.status');
    assert.equal(compiled.payload.conditions[0].value, 'resolved');
    assert.equal(compiled.payload.conditions[1].field, 'thread.verdict');
    assert.equal(compiled.payload.actions.length, 2);
    assert.equal(compiled.payload.actions[0].type, 'wait_duration');
    assert.equal(compiled.payload.actions[0].params.hours, 6);
    assert.equal(compiled.payload.actions[1].type, 'archive_row');
  }
});

test('drag-and-drop node insertion and reordering keep the trigger anchored at index 0', () => {
  const triggerDef = WORKFLOW_PALETTE.find((p) => p.kind === 'block.tagged')!;
  const moveDef = WORKFLOW_PALETTE.find((p) => p.kind === 'move_to_board')!;
  const webhookDef = WORKFLOW_PALETTE.find((p) => p.kind === 'notify_webhook')!;

  let chain = insertChainNode([], createNodeFromPalette(triggerDef));
  chain = insertChainNode(chain, createNodeFromPalette(moveDef));
  chain = insertChainNode(chain, createNodeFromPalette(webhookDef));

  assert.equal(chain.length, 3);
  assert.equal(chain[0].kind, 'block.tagged');
  assert.equal(chain[1].kind, 'move_to_board');
  assert.equal(chain[2].kind, 'notify_webhook');

  // Reorder action 2 ahead of action 1
  const reordered = reorderChainNodes(chain, 2, 1);
  assert.equal(reordered[0].kind, 'block.tagged');
  assert.equal(reordered[1].kind, 'notify_webhook');
  assert.equal(reordered[2].kind, 'move_to_board');

  // Attempting to drag trigger out of slot 0 is prevented
  const lockedTrigger = reorderChainNodes(reordered, 0, 2);
  assert.equal(lockedTrigger[0].kind, 'block.tagged');

  // Updating node params updates live summary
  const updated = updateChainNodeParams(lockedTrigger, lockedTrigger[2].id, {
    targetChannelSlug: 'security-e2ee',
  });
  assert.equal(updated[2].summary, 'Move to #security-e2ee');

  // Removing a node removes only that step
  const trimmed = removeChainNode(updated, updated[1].id);
  assert.equal(trimmed.length, 2);
});

test('hydrateRuleToChain round-trips persisted low-code rules back to editable visual nodes', () => {
  const rule: AutomationTriggerRuleRecord = {
    id: 'rule_1',
    slug: 'tag-urgent-move',
    name: 'Tag urgent -> Move & Archive',
    description: 'Routes tagged blocks to board',
    eventType: 'block.tagged',
    conditions: [{ field: 'block.tag', operator: 'contains', value: 'urgent' }],
    actions: [
      { type: 'move_to_board', params: { targetChannelSlug: 'ci-and-blockers' } },
      { type: 'archive_row', params: { preserveVerbatimCopy: true } },
    ],
    enabled: true,
    runCount: 2,
    lastRunAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const chain = hydrateRuleToChain(rule);
  assert.equal(chain.length, 3);
  assert.equal(chain[0].kind, 'block.tagged');
  assert.equal(chain[0].params.tag, 'urgent');
  assert.equal(chain[1].kind, 'move_to_board');
  assert.equal(chain[2].kind, 'archive_row');
});

test('negative path: compileChainToRulePayload rejects missing trigger or missing action', () => {
  const actionOnly = [createNodeFromPalette(WORKFLOW_PALETTE.find((p) => p.kind === 'archive_row')!)];
  const noTrigger = compileChainToRulePayload('Broken Chain', '', actionOnly);
  assert.equal(noTrigger.ok, false);

  const triggerOnly = [createNodeFromPalette(WORKFLOW_PALETTE.find((p) => p.kind === 'status.changed')!)];
  const noAction = compileChainToRulePayload('Trigger Only', '', triggerOnly);
  assert.equal(noAction.ok, false);
});
