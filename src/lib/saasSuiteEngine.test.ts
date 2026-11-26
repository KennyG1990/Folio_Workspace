import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRolloverTriageAction,
  buildAnonymizedBusyIntervals,
  buildDeterministicStartFreshPlan,
  buildPublicFormFieldsFromDatabase,
  buildWalkthroughPageBlocks,
  buildWeeklyResetSummary,
  computeAvailableBookingSlots,
  generateSampleWalkthroughWavBase64,
  hasBookingSlotConflict,
  normalizeProjectIcon,
  normalizeStartFreshPlan,
  resolveNextMondayDateKey,
  validateGuestBookingInput,
  validatePublicFormGuestSubmission,
  validateStartFreshInput,
  validateWalkthroughUploadInput,
} from './saasSuiteEngine';
import type { TodayScheduledBlock } from './todayAndLinearEngine';

test('Start Fresh with Jarvis validates inputs, blocks unsafe markup, and builds clean projects + focus blocks', () => {
  const emptyRes = validateStartFreshInput({ projectsAnswer: ' ' });
  assert.equal(emptyRes.ok, false);

  const unsafeRes = validateStartFreshInput({
    projectsAnswer: '<script>alert(1)</script>javascript:bad()',
  });
  assert.equal(unsafeRes.ok, false);

  const validRes = validateStartFreshInput({
    personaId: 'business',
    projectsAnswer: 'Kitchen Remodel Estimate and Q1 Tax Prep',
    todayFocusAnswer: 'Send final cabinet quote by 2 PM',
  });
  assert.equal(validRes.ok, true);
  if (validRes.ok) {
    const plan = buildDeterministicStartFreshPlan(validRes.input);
    assert.equal(plan.projects.length, 2);
    assert.equal(plan.projects[0].title, 'Kitchen Remodel Estimate');
    assert.equal(plan.projects[1].title, 'Q1 Tax Prep');
    assert.equal(plan.todayFocusBlocks.length, 2);
    assert.equal(plan.todayFocusBlocks[0].title, 'Send final cabinet quote by 2 PM');
    assert.ok(plan.intakeBoardTitle.length > 0);
  }
});

test('Public Intake Form hides sensitive/internal columns and validates guest submissions strictly', () => {
  const fields = buildPublicFormFieldsFromDatabase([
    { id: 'title', name: 'Client Name', type: 'title' },
    { id: 'status', name: 'Status', type: 'status', options: ['New', 'Done'] },
    { id: 'secret_margin', name: 'Internal Margin', type: 'number', sensitive: true },
    { id: 'service_type', name: 'Service Needed', type: 'select', options: ['Design', 'Build'] },
    { id: 'email_col', name: 'Work Email', type: 'email' },
    { id: 'site_url', name: 'Website', type: 'url' },
  ]);

  assert.equal(fields.some((f) => f.id === 'secret_margin'), false);
  assert.equal(fields.some((f) => f.id === 'status'), false);
  assert.equal(fields[0].id, 'title');
  assert.equal(fields[0].required, true);

  const missingTitle = validatePublicFormGuestSubmission(fields, {
    title: '',
    email_col: 'maya@example.com',
  });
  assert.equal(missingTitle.ok, false);

  const xssAttempt = validatePublicFormGuestSubmission(fields, {
    title: 'Maya',
    site_url: 'javascript:alert(1)',
  });
  assert.equal(xssAttempt.ok, false);

  const validSub = validatePublicFormGuestSubmission(
    fields,
    {
      title: 'Maya Lin — Harbor Studio',
      service_type: 'Design',
      email_col: 'maya@harbor.co',
      site_url: 'https://harbor.co',
    },
    'maya@harbor.co',
    'Looking to kick off in mid-January.'
  );
  assert.equal(validSub.ok, true);
  if (validSub.ok) {
    assert.equal(validSub.submission.title, 'Maya Lin — Harbor Studio');
    assert.equal(validSub.submission.properties.service_type, 'Design');
    assert.equal(validSub.submission.notes, 'Looking to kick off in mid-January.');
  }
});

test('Focus-aware booking engine strips private task titles, hides focus blocks, and catches double-booking conflicts', () => {
  const focusBlock: TodayScheduledBlock = {
    id: 'blk-1',
    dateKey: '2026-11-27',
    taskId: 't-1',
    pageId: 'p-1',
    projectId: 'proj-1',
    projectTitle: 'Confidential Merger',
    projectIcon: '🔒',
    title: 'Secret Acquisition Valuation Model',
    startMinutes: 10 * 60, // 10:00
    durationMinutes: 60, // 10:00 - 11:00
    priority: 'urgent',
    completed: false,
    rolledOverCount: 0,
  };

  const busy = buildAnonymizedBusyIntervals(
    { '2026-11-27': [focusBlock] },
    [],
    true
  );
  assert.equal(busy.length, 1);
  assert.equal(JSON.stringify(busy).includes('Confidential'), false);
  assert.equal(JSON.stringify(busy).includes('Secret'), false);

  const config = {
    title: '30-Minute Discovery Call',
    hostName: 'Riley',
    description: 'Pick an open slot.',
    durationMinutes: 30 as const,
    dayStartMinutes: 9 * 60, // 09:00
    dayEndMinutes: 12 * 60, // 12:00 (6 slots total: 09:00, 09:30, 10:00, 10:30, 11:00, 11:30)
    protectFocusBlocks: true,
  };

  const availability = computeAvailableBookingSlots({
    dateKey: '2026-11-27',
    config,
    busyIntervals: busy,
    confirmedBookings: [
      { id: 'bk-1', dateKey: '2026-11-27', startMinutes: 9 * 60, durationMinutes: 30 },
    ],
  });

  // 09:00 is booked (1), 10:00 & 10:30 are protected by focus block (2) -> 3 slots remain (09:30, 11:00, 11:30)
  assert.equal(availability.alreadyBookedCount, 1);
  assert.equal(availability.protectedByFocusCount, 2);
  assert.equal(availability.availableSlots.length, 3);
  assert.equal(availability.availableSlots[0].startMinutes, 9 * 60 + 30);

  const conflictCheck = hasBookingSlotConflict({
    dateKey: '2026-11-27',
    startMinutes: 9 * 60,
    durationMinutes: 30,
    config,
    busyIntervals: busy,
    confirmedBookings: [
      { id: 'bk-1', dateKey: '2026-11-27', startMinutes: 9 * 60, durationMinutes: 30 },
    ],
  });
  assert.equal(conflictCheck.conflict, true);

  const guestValid = validateGuestBookingInput({
    dateKey: '2026-11-27',
    startMinutes: 11 * 60,
    guestName: 'Alex Rivera',
    guestEmail: 'alex@rivera.design',
    topic: 'Kitchen layout walkthrough',
  });
  assert.equal(guestValid.ok, true);
});

test('Weekly Reset Coach spots 3x rolled-over tasks and applies split/move/drop triage cleanly', () => {
  const chronicBlock: TodayScheduledBlock = {
    id: 'roll-3',
    dateKey: '2026-11-27',
    taskId: null,
    pageId: null,
    projectId: null,
    projectTitle: 'Operations',
    projectIcon: '📋',
    title: 'Reconcile Q3 vendor receipts',
    startMinutes: 14 * 60,
    durationMinutes: 90,
    priority: 'medium',
    completed: false,
    rolledOverCount: 4,
  };

  const doneBlock: TodayScheduledBlock = {
    ...chronicBlock,
    id: 'done-1',
    title: 'Send Northstar proposal',
    completed: true,
    durationMinutes: 60,
    rolledOverCount: 0,
  };

  const summary = buildWeeklyResetSummary(
    { '2026-11-27': [chronicBlock, doneBlock] },
    []
  );
  assert.equal(summary.completedBlocksCount, 1);
  assert.equal(summary.completedMinutes, 60);
  assert.equal(summary.chronicRollovers.length, 1);
  assert.equal(summary.chronicRollovers[0].id, 'roll-3');

  const mondayKey = resolveNextMondayDateKey('2026-11-27'); // Friday Nov 27, 2026 -> Monday Nov 30, 2026
  assert.equal(mondayKey, '2026-11-30');

  const splitBlock = applyRolloverTriageAction(chronicBlock, 'split_30m', mondayKey);
  assert.ok(splitBlock);
  assert.equal(splitBlock?.durationMinutes, 30);
  assert.equal(splitBlock?.rolledOverCount, 0);
  assert.equal(splitBlock?.dateKey, '2026-11-30');
  assert.ok(splitBlock?.title.startsWith('First 30m step:'));

  const dropped = applyRolloverTriageAction(chronicBlock, 'drop', mondayKey);
  assert.equal(dropped, null);
});

test('Walkthrough clip generator produces valid RIFF/WAVE PCM audio and searchable page blocks', () => {
  const wavB64 = generateSampleWalkthroughWavBase64();
  const decoded = Buffer.from(wavB64, 'base64');
  assert.equal(decoded.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(decoded.subarray(8, 12).toString('ascii'), 'WAVE');

  const uploadCheck = validateWalkthroughUploadInput({
    title: 'Homepage Layout Walkthrough',
    kind: 'audio',
    mimeType: 'audio/wav',
    base64Data: wavB64,
    durationSeconds: 18,
    transcript: 'Walked through the revised hero spacing and mobile CTA button placement.',
  });
  assert.equal(uploadCheck.ok, true);

  const blocks = buildWalkthroughPageBlocks({
    title: 'Homepage Layout Walkthrough',
    mediaUrl: 'http://localhost:3000/api/walkthroughs/media/clip_demo123.wav',
    kind: 'audio',
    durationSeconds: 18,
    transcript: 'Walked through the revised hero spacing and mobile CTA button placement.',
  });
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'embed');
  assert.equal(blocks[0].embedMeta?.mediaKind, 'audio');
  assert.equal(blocks[1].type, 'callout');
  assert.ok(blocks[1].content.includes('revised hero spacing'));
});

test('normalizeProjectIcon and normalizeStartFreshPlan convert ASCII icon words like home and briefcase into clean emojis', () => {
  assert.equal(normalizeProjectIcon('home', '📁'), '🏠');
  assert.equal(normalizeProjectIcon('briefcase', '📁'), '💼');
  assert.equal(normalizeProjectIcon('briefcas', '📁'), '💼');
  assert.equal(normalizeProjectIcon('🚀', '📁'), '🚀');

  const plan = normalizeStartFreshPlan(
    {
      welcomeHeadline: 'Ready to roll',
      jarvisSpokenSummary: 'All set.',
      intakeBoardTitle: 'Client Inquiries',
      projects: [
        { title: 'Northstar Remodel', icon: 'home', outcome: 'Done', nextAction: 'Start', tasks: [] },
        { title: 'Q1 Proposals', icon: 'briefcas', outcome: 'Signed', nextAction: 'Send', tasks: [] },
      ],
      todayFocusBlocks: [],
    },
    {
      personaId: 'business',
      projectsAnswer: 'Northstar Remodel and Q1 Proposals',
      todayFocusAnswer: 'Send estimate',
    }
  );
  assert.equal(plan.projects[0].icon, '🏠');
  assert.equal(plan.projects[1].icon, '💼');
});
