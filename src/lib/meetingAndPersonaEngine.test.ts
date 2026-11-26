import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPersonaSelection,
  buildMeetingNoteBlocksFromSynthesis,
  DEVELOPER_ONLY_HUB_IDS,
  EVERYDAY_HUB_IDS,
  formatPlainEnglishSyncLabel,
  normalizeMeetingSynthesisPayload,
  resolveVisibleHubIds,
  validateMeetingSynthesisInput,
} from './meetingAndPersonaEngine';

test('resolveVisibleHubIds hides developer labs by default and exposes them only when enabled', () => {
  assert.equal(EVERYDAY_HUB_IDS.length, 4);
  assert.equal(DEVELOPER_ONLY_HUB_IDS.length, 12);

  const businessPrefs = applyPersonaSelection('business');
  assert.equal(businessPrefs.developerToolsEnabled, false);

  const visibleDefault = resolveVisibleHubIds(businessPrefs.developerToolsEnabled);
  assert.equal(visibleDefault.length, 4);
  for (const devHub of DEVELOPER_ONLY_HUB_IDS) {
    assert.equal(visibleDefault.includes(devHub), false);
  }

  const softwarePrefs = applyPersonaSelection('software');
  assert.equal(softwarePrefs.developerToolsEnabled, true);
  const visibleDev = resolveVisibleHubIds(softwarePrefs.developerToolsEnabled);
  assert.equal(visibleDev.length, 16);
  for (const devHub of DEVELOPER_ONLY_HUB_IDS) {
    assert.equal(visibleDev.includes(devHub), true);
  }
});

test('formatPlainEnglishSyncLabel translates technical jargon while preserving pending/error honesty', () => {
  assert.equal(formatPlainEnglishSyncLabel('E2EE Vault Synced'), 'Private & saved');
  assert.equal(formatPlainEnglishSyncLabel('Offline — local cache'), 'Saved offline · syncs when online');
  assert.equal(
    formatPlainEnglishSyncLabel('2 pending edits · 1 failed attachment'),
    '2 pending edits · 1 failed attachment'
  );
  assert.equal(
    formatPlainEnglishSyncLabel('Vault key mismatch'),
    'Vault locked — unlock to sync'
  );
});

test('validateMeetingSynthesisInput rejects empty inputs and strips unsafe script markup', () => {
  const emptyCheck = validateMeetingSynthesisInput({
    meetingTitle: 'Weekly Sync',
    roughNotes: '   ',
    transcript: '',
  });
  assert.equal(emptyCheck.ok, false);

  const validCheck = validateMeetingSynthesisInput({
    meetingTitle: '<b>Client Sync</b><script>alert(1)</script>',
    roughNotes: '- Send revised quote by Thursday afternoon',
    transcript: 'javascript:evil() Let us finalize Phase 1 scope.',
  });
  assert.equal(validCheck.ok, true);
  if (validCheck.ok) {
    assert.equal(validCheck.meetingTitle, 'Client Sync');
    assert.equal(validCheck.transcript.includes('javascript:'), false);
    assert.equal(validCheck.meetingTitle.includes('<script>'), false);
  }
});

test('normalizeMeetingSynthesisPayload clamps durations, normalizes priorities, and builds structured Folio blocks', () => {
  const normalized = normalizeMeetingSynthesisPayload(
    {
      title: '<img src=x onerror=alert(1)>Q4 Client Kickoff',
      executiveSummary: 'Aligned on December 12 launch and $18k Phase 1 cap.',
      keyDecisions: ['Keep Phase 1 under $18,000', 'Defer custom analytics to January'],
      keyTakeaways: ['Brand photos arrive Monday'],
      actionItems: [
        {
          title: 'Send revised 1-page proposal PDF',
          owner: 'Riley',
          dueHint: 'Thursday 3 PM',
          durationMinutes: 55,
          priority: 'high',
        },
        {
          title: 'Confirm photography delivery with Maya',
          owner: 'Riley',
          dueHint: 'Today',
          durationMinutes: 25,
          priority: 'unknown',
        },
      ],
    },
    'Fallback Meeting'
  );

  assert.equal(normalized.title, 'Q4 Client Kickoff');
  assert.equal(normalized.actionItems.length, 2);
  assert.equal(normalized.actionItems[0].durationMinutes, 60);
  assert.equal(normalized.actionItems[0].priority, 'high');
  assert.equal(normalized.actionItems[1].durationMinutes, 30);
  assert.equal(normalized.actionItems[1].priority, 'medium');

  const blocks = buildMeetingNoteBlocksFromSynthesis(
    normalized,
    '- Keep budget under $18k',
    '[00:14] Client: Let us launch Dec 12.'
  );
  const todoBlocks = blocks.filter((b) => b.type === 'todo');
  assert.equal(todoBlocks.length, 2);
  assert.ok(todoBlocks[0].content.includes('Send revised 1-page proposal PDF'));
  assert.ok(blocks.some((b) => b.type === 'callout'));
  assert.ok(blocks.some((b) => b.type === 'quote'));
});
