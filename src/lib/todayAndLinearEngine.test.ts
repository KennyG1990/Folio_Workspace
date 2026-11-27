import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToDateKey,
  computeTodayFocusSummary,
  cycleLinearPriority,
  cycleLinearStatus,
  extractActionableWorkspaceTasks,
  extractCalendarBusyRangesForDate,
  extractReadableMarkdownFromHtml,
  findNextAvailableSlotMinutes,
  insertTaskAtTimelineIndex,
  reconcilePlannerWithWorkspacePages,
  reorderScheduledBlocksWithCascade,
  rolloverUnfinishedBlocks,
  scheduleTaskIntoToday,
  validateLinearQuickIssueInput,
  type TodayPlannerPersistedState,
} from './todayAndLinearEngine';
import { buildMeetingNoteBlocksFromSynthesis } from './meetingAndPersonaEngine';
import { validateJarvisClientAction } from './jarvisHarness';
import { formatOmniscientWorkspaceTelemetry } from './jarvisOmniscience';
import type { NotionPage } from '../types/notion';

test('scheduleTaskIntoToday avoids overlapping existing blocks and calendar busy ranges', () => {
  const initial: TodayPlannerPersistedState = {
    dailyCapacityMinutes: 360,
    blocksByDate: {},
  };

  const s1 = scheduleTaskIntoToday(initial, '2026-11-25', {
    id: 'b1',
    taskId: 'task_1',
    title: 'Ship SQLite WAL auto-checkpoint',
    durationMinutes: 60,
    preferredStartMinutes: 9 * 60, // 09:00..10:00
  });
  assert.equal(s1.blocksByDate['2026-11-25'].length, 1);
  assert.equal(s1.blocksByDate['2026-11-25'][0].startMinutes, 540);

  // Duplicate taskId on same day is ignored cleanly
  const dup = scheduleTaskIntoToday(s1, '2026-11-25', {
    taskId: 'task_1',
    title: 'Ship SQLite WAL auto-checkpoint',
    durationMinutes: 60,
  });
  assert.equal(dup.blocksByDate['2026-11-25'].length, 1);

  // Next block at preferred 09:00 with a 10:00..10:30 meeting lands at 10:30 (630)
  const s2 = scheduleTaskIntoToday(s1, '2026-11-25', {
    id: 'b2',
    taskId: 'task_2',
    title: 'Wire Player Two captain command bus',
    durationMinutes: 90,
    preferredStartMinutes: 9 * 60,
    calendarBusyRanges: [{ startMinutes: 600, endMinutes: 630 }],
  });
  assert.equal(s2.blocksByDate['2026-11-25'].length, 2);
  assert.equal(s2.blocksByDate['2026-11-25'][1].startMinutes, 630);
});

test('rolloverUnfinishedBlocks preserves completed history and moves unfinished blocks to tomorrow', () => {
  const state: TodayPlannerPersistedState = {
    dailyCapacityMinutes: 360,
    blocksByDate: {
      '2026-11-25': [
        {
          id: 'done_1',
          dateKey: '2026-11-25',
          taskId: 't_done',
          pageId: 'p1',
          projectId: 'proj1',
          projectTitle: 'Folio Rollout',
          projectIcon: '🚀',
          title: 'Completed task',
          startMinutes: 540,
          durationMinutes: 60,
          priority: 'high',
          completed: true,
          rolledOverCount: 0,
        },
        {
          id: 'open_1',
          dateKey: '2026-11-25',
          taskId: 't_open',
          pageId: 'p1',
          projectId: 'proj1',
          projectTitle: 'Folio Rollout',
          projectIcon: '🚀',
          title: 'Carry over unfinished task',
          startMinutes: 600,
          durationMinutes: 45,
          priority: 'urgent',
          completed: false,
          rolledOverCount: 0,
        },
      ],
    },
  };

  const tomorrow = addDaysToDateKey('2026-11-25', 1);
  assert.equal(tomorrow, '2026-11-26');

  const { nextState, movedCount } = rolloverUnfinishedBlocks(state, '2026-11-25', tomorrow);
  assert.equal(movedCount, 1);
  assert.equal(nextState.blocksByDate['2026-11-25'].length, 1);
  assert.equal(nextState.blocksByDate['2026-11-25'][0].id, 'done_1');
  assert.equal(nextState.blocksByDate['2026-11-26'].length, 1);
  assert.equal(nextState.blocksByDate['2026-11-26'][0].rolledOverCount, 1);
});

test('computeTodayFocusSummary detects realistic deep-work capacity overload and dual completion metrics', () => {
  const summary = computeTodayFocusSummary(
    [
      {
        id: 'b1',
        dateKey: '2026-11-25',
        taskId: 't1',
        pageId: 'p1',
        projectId: 'proj1',
        projectTitle: 'KotOR',
        projectIcon: '⚔️',
        title: 'Combat tick test',
        startMinutes: 540,
        durationMinutes: 180,
        priority: 'high',
        completed: true,
        rolledOverCount: 0,
      },
      {
        id: 'b2',
        dateKey: '2026-11-25',
        taskId: 't2',
        pageId: 'p1',
        projectId: 'proj1',
        projectTitle: 'KotOR',
        projectIcon: '⚔️',
        title: 'Savegame parser',
        startMinutes: 780,
        durationMinutes: 180,
        priority: 'medium',
        completed: false,
        rolledOverCount: 0,
      },
    ],
    [{ id: 'ev1', title: 'Design Sync', startIso: '2026-11-25T16:00:00Z', endIso: '2026-11-25T17:00:00Z' }],
    360
  );

  assert.equal(summary.plannedMinutes, 360);
  assert.equal(summary.completedMinutes, 180);
  assert.equal(summary.meetingMinutes, 60);
  assert.equal(summary.isOverCapacity, true);
  assert.equal(summary.overloadMinutes, 60);
  assert.equal(summary.totalBlocksCount, 2);
  assert.equal(summary.completedBlocksCount, 1);
  assert.equal(summary.taskCompletionPercent, 50);
  assert.equal(summary.focusCompletionPercent, 50);

  // Asymmetric chores vs deep-work check: 3x 15m chores done + 1x 180m deep work open => 75% tasks, 20% focus
  const asymmetric = computeTodayFocusSummary([
    {
      id: 'c1',
      dateKey: '2026-11-25',
      taskId: null,
      pageId: null,
      projectId: null,
      projectTitle: 'Admin',
      projectIcon: '📥',
      title: 'Chore 1',
      startMinutes: 540,
      durationMinutes: 15,
      priority: 'low',
      completed: true,
      rolledOverCount: 0,
    },
    {
      id: 'c2',
      dateKey: '2026-11-25',
      taskId: null,
      pageId: null,
      projectId: null,
      projectTitle: 'Admin',
      projectIcon: '📥',
      title: 'Chore 2',
      startMinutes: 555,
      durationMinutes: 15,
      priority: 'low',
      completed: true,
      rolledOverCount: 0,
    },
    {
      id: 'c3',
      dateKey: '2026-11-25',
      taskId: null,
      pageId: null,
      projectId: null,
      projectTitle: 'Admin',
      projectIcon: '📥',
      title: 'Chore 3',
      startMinutes: 570,
      durationMinutes: 15,
      priority: 'low',
      completed: true,
      rolledOverCount: 0,
    },
    {
      id: 'deep',
      dateKey: '2026-11-25',
      taskId: null,
      pageId: null,
      projectId: null,
      projectTitle: 'Engine',
      projectIcon: '⚙️',
      title: '3-hour architecture build',
      startMinutes: 600,
      durationMinutes: 180,
      priority: 'urgent',
      completed: false,
      rolledOverCount: 0,
    },
  ]);
  assert.equal(asymmetric.taskCompletionPercent, 75);
  assert.equal(asymmetric.focusCompletionPercent, 20);

  const emptySummary = computeTodayFocusSummary([]);
  assert.equal(emptySummary.totalBlocksCount, 0);
  assert.equal(emptySummary.taskCompletionPercent, 0);
  assert.equal(emptySummary.focusCompletionPercent, 0);
});

test('Linear status/priority cyclers and validator reject invalid payloads and wrap cleanly', () => {
  assert.equal(cycleLinearPriority('urgent', 1), 'high');
  assert.equal(cycleLinearPriority('low', 1), 'urgent');
  assert.equal(cycleLinearStatus('Done', 1), 'Backlog');

  const badEmpty = validateLinearQuickIssueInput({ title: '   ', projectId: 'proj_1' });
  assert.equal(badEmpty.ok, false);

  const badNoProj = validateLinearQuickIssueInput({ title: 'Fix graph RAF', projectId: '' });
  assert.equal(badNoProj.ok, false);

  const valid = validateLinearQuickIssueInput({
    title: 'Add single-key Linear triage',
    projectId: 'page_proj_folio_rollout',
    priority: 'high',
    status: 'In Progress',
    scheduleToday: true,
    todayDurationMinutes: 45,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.priority, 'high');
    assert.equal(valid.value.todayDurationMinutes, 45);
  }
});

test('extractReadableMarkdownFromHtml strips script/XSS/javascript URIs and preserves clean prose', () => {
  const dirtyHtml = `
    <html>
      <head>
        <title>SQLite WAL Mode Guide</title>
        <meta name="description" content="How write-ahead logging works in SQLite." />
      </head>
      <body>
        <nav>noisy nav</nav>
        <article>
          <h1>Write-Ahead Logging</h1>
          <script>window.pwned = true;</script>
          <p>WAL provides <strong>higher concurrency</strong> and faster commits.</p>
          <p><a href="javascript:alert(1)">Evil Link</a> and <a href="/docs/checkpoint">Checkpoint Docs</a></p>
        </article>
      </body>
    </html>
  `;

  const res = extractReadableMarkdownFromHtml(dirtyHtml, 'https://sqlite.org/wal.html');
  assert.equal(res.title, 'SQLite WAL Mode Guide');
  assert.equal(res.siteName, 'sqlite.org');
  assert.ok(!res.markdown.includes('window.pwned'));
  assert.ok(!res.markdown.includes('javascript:'));
  assert.ok(res.markdown.includes('[Checkpoint Docs](https://sqlite.org/docs/checkpoint)'));
  assert.ok(res.markdown.includes('# Write-Ahead Logging'));
});

test('findNextAvailableSlotMinutes rounds to 15m increments cleanly', () => {
  const slot = findNextAvailableSlotMinutes([], 45, 547);
  assert.equal(slot % 15, 0);
});

test('extractActionableWorkspaceTasks reads CRDT-ordered database rows and page todo blocks', () => {
  const pages: Record<string, NotionPage> = {
    proj_1: {
      id: 'proj_1',
      title: 'Folio Rollout',
      icon: '🚀',
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: [],
      order: 'a0',
      createdAt: 1000,
      updatedAt: 2000,
      hlc: '0002-0-c1',
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        blk_1: {
          id: 'blk_1',
          type: 'todo',
          content: 'Urgent: verify WAL checkpoint truncate',
          checked: false,
          order: 'a0',
          hlc: '0002-0-c1',
        },
      },
      database: {
        id: 'db_1',
        title: 'Sprint Board',
        icon: '🗃️',
        defaultView: 'table',
        groupByPropertyId: 'p_status',
        hlc: '0002-0-c1',
        properties: [
          { id: 'p_title', name: 'Task', type: 'title' },
          { id: 'p_status', name: 'Status', type: 'status' },
          { id: 'p_prio', name: 'Priority', type: 'select', options: ['High', 'Medium', 'Low'] },
        ],
        rows: {
          r_1: {
            id: 'r_1',
            createdAt: 1500,
            updatedAt: 1900,
            order: 'a0',
            hlc: '0002-0-c1',
            properties: {
              p_title: 'Code-split secondary views',
              p_status: 'In Progress',
              p_prio: 'High',
            },
          },
        },
      },
    },
  };

  const extracted = extractActionableWorkspaceTasks(pages);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].priority, 'urgent');
  assert.equal(extracted[0].sourceKind, 'todo_block');
  assert.equal(extracted[1].priority, 'high');
  assert.equal(extracted[1].sourceKind, 'database_row');
});

test('reorderScheduledBlocksWithCascade and insertTaskAtTimelineIndex shift clock times while avoiding meetings and pinned bookings', () => {
  const initial: TodayPlannerPersistedState = {
    dailyCapacityMinutes: 360,
    blocksByDate: {
      '2026-11-26': [
        {
          id: 'm1',
          dateKey: '2026-11-26',
          taskId: 't1',
          pageId: 'p1',
          projectId: 'p1',
          projectTitle: 'Folio',
          projectIcon: '🚀',
          title: 'Write API tests',
          startMinutes: 540, // 09:00..10:00
          durationMinutes: 60,
          priority: 'high',
          completed: false,
          rolledOverCount: 0,
        },
        {
          id: 'booking_blk_call1',
          dateKey: '2026-11-26',
          taskId: null,
          pageId: 'p_meet',
          projectId: null,
          projectTitle: 'Meetings',
          projectIcon: '📅',
          title: 'Client Discovery Call',
          startMinutes: 600, // 10:00..10:30 pinned!
          durationMinutes: 30,
          priority: 'high',
          completed: false,
          rolledOverCount: 0,
          isFixedTimeSlot: true,
        },
        {
          id: 'm2',
          dateKey: '2026-11-26',
          taskId: 't2',
          pageId: 'p1',
          projectId: 'p1',
          projectTitle: 'Folio',
          projectIcon: '🚀',
          title: 'Ship Drag Reorder',
          startMinutes: 630, // 10:30..11:15
          durationMinutes: 45,
          priority: 'urgent',
          completed: false,
          rolledOverCount: 0,
        },
      ],
    },
  };

  // Also have a Google Calendar standup 11:00..11:30 (660..690)
  const busy = extractCalendarBusyRangesForDate(
    [
      {
        id: 'gcal_1',
        title: 'Standup',
        startIso: '2026-11-26T11:00:00',
        endIso: '2026-11-26T11:30:00',
      },
    ],
    '2026-11-26'
  );
  assert.deepEqual(busy, [{ startMinutes: 660, endMinutes: 690 }]);

  // Drag m2 to index 0 (before m1)
  const reordered = reorderScheduledBlocksWithCascade(
    initial,
    '2026-11-26',
    'm2',
    0,
    busy
  );
  const blocks = reordered.blocksByDate['2026-11-26'];
  // m2 (45m) lands at 09:00..09:45 (540)
  // booking_blk_call1 stays pinned at 10:00..10:30 (600)
  // m1 (60m) cannot fit in 09:45..10:00 (conflict with 10:00 booking) or 10:30..11:30 (conflict with 11:00..11:30 standup), so jumps cleanly to 11:30 (690)!
  assert.deepEqual(
    blocks.map((b) => ({ id: b.id, start: b.startMinutes })),
    [
      { id: 'm2', start: 540 },
      { id: 'booking_blk_call1', start: 600 },
      { id: 'm1', start: 690 },
    ]
  );

  // Attempt to reorder a pinned booking is rejected safely (no-op)
  const pinnedAttempt = reorderScheduledBlocksWithCascade(reordered, '2026-11-26', 'booking_blk_call1', 0, busy);
  assert.equal(pinnedAttempt, reordered);

  // Insert an unscheduled 15m task at index 1 (right after m2 at 09:45..10:00!)
  const inserted = insertTaskAtTimelineIndex(
    reordered,
    '2026-11-26',
    {
      id: 'm_inserted',
      taskId: 't_inserted',
      title: 'Quick 15m PR review',
      durationMinutes: 15,
    },
    1,
    busy
  );
  assert.deepEqual(
    inserted.blocksByDate['2026-11-26'].map((b) => ({ id: b.id, start: b.startMinutes })),
    [
      { id: 'm2', start: 540 },
      { id: 'm_inserted', start: 585 },
      { id: 'booking_blk_call1', start: 600 },
      { id: 'm1', start: 690 },
    ]
  );
});

test('reconcilePlannerWithWorkspacePages syncs completion two-way and preserves referential identity on no-op', () => {
  const pages: Record<string, NotionPage> = {
    proj_1: {
      id: 'proj_1',
      title: 'Folio Rollout',
      icon: '🚀',
      parentId: null,
      pageType: 'page',
      objectType: 'project',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: [],
      order: 'a0',
      createdAt: 1000,
      updatedAt: 2000,
      hlc: '0002-0-c1',
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        blk_todo: {
          id: 'blk_todo',
          type: 'todo',
          content: 'Verify client portal milestone',
          checked: true,
          order: 'a0',
          hlc: '0002-0-c1',
        },
      },
      database: {
        id: 'db_1',
        title: 'Board',
        icon: '🗃️',
        defaultView: 'board',
        groupByPropertyId: 'p_status',
        hlc: '0002-0-c1',
        properties: [
          { id: 'p_title', name: 'Task', type: 'title' },
          { id: 'p_status', name: 'Status', type: 'status' },
        ],
        rows: {
          row_1: {
            id: 'row_1',
            createdAt: 1000,
            updatedAt: 2000,
            order: 'a0',
            hlc: '0002-0-c1',
            properties: {
              p_title: 'Ship two-way board sync',
              p_status: 'Done',
            },
          },
        },
      },
    },
    trashed_p: {
      id: 'trashed_p',
      title: 'Old Doc',
      icon: '📄',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: true,
      mcpExposed: true,
      tags: [],
      order: 'a1',
      createdAt: 1000,
      updatedAt: 2000,
      hlc: '0002-0-c1',
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
    },
  };

  const state: TodayPlannerPersistedState = {
    dailyCapacityMinutes: 360,
    blocksByDate: {
      '2026-11-26': [
        {
          id: 'tb_1',
          dateKey: '2026-11-26',
          taskId: 'todo_proj_1_blk_todo',
          pageId: 'proj_1',
          blockId: 'blk_todo',
          projectId: 'proj_1',
          projectTitle: 'Folio Rollout',
          projectIcon: '🚀',
          title: 'Verify client portal milestone',
          startMinutes: 540,
          durationMinutes: 30,
          priority: 'high',
          completed: false,
          rolledOverCount: 0,
        },
        {
          id: 'tb_2',
          dateKey: '2026-11-26',
          taskId: 'dbrow_proj_1_row_1',
          pageId: 'proj_1',
          rowId: 'row_1',
          statusPropId: 'p_status',
          projectId: 'proj_1',
          projectTitle: 'Folio Rollout',
          projectIcon: '🚀',
          title: 'Old board title',
          startMinutes: 570,
          durationMinutes: 60,
          priority: 'medium',
          completed: false,
          rolledOverCount: 0,
        },
        {
          id: 'tb_trashed',
          dateKey: '2026-11-26',
          taskId: null,
          pageId: 'trashed_p',
          projectId: null,
          projectTitle: 'Old Doc',
          projectIcon: '📄',
          title: 'Should be pruned when page is trashed',
          startMinutes: 630,
          durationMinutes: 30,
          priority: 'low',
          completed: false,
          rolledOverCount: 0,
        },
      ],
    },
  };

  const synced = reconcilePlannerWithWorkspacePages(state, pages);
  assert.equal(synced.blocksByDate['2026-11-26'].length, 2);
  assert.equal(synced.blocksByDate['2026-11-26'][0].completed, true);
  assert.equal(synced.blocksByDate['2026-11-26'][1].completed, true);
  assert.equal(synced.blocksByDate['2026-11-26'][1].title, 'Ship two-way board sync');

  // Calling reconcile again with unchanged pages returns exact same state reference (prevents React render loops)
  const idempotent = reconcilePlannerWithWorkspacePages(synced, pages);
  assert.equal(idempotent, synced);
});

test('meeting synthesis links deterministic todo block IDs and Jarvis validates complete_today_block + Today telemetry', () => {
  const blocks = buildMeetingNoteBlocksFromSynthesis(
    {
      title: 'Architecture Review',
      executiveSummary: 'Locked timeline cohesion.',
      keyDecisions: ['Sync checkboxes two-way'],
      keyTakeaways: [],
      actionItems: [
        {
          id: 'act_1',
          title: 'Wire portal milestone to Today',
          owner: 'Riley',
          dueHint: 'Today',
          durationMinutes: 45,
          priority: 'high',
          selected: true,
        },
      ],
    },
    '',
    ''
  );
  const todoBlk = blocks.find((b) => b.type === 'todo');
  assert.ok(todoBlk?.id, 'Expected deterministic block ID on synthesized meeting todo');
  assert.equal(todoBlk?.actionItemId, 'act_1');

  // Negative check: empty complete_today_block rejected
  const rejected = validateJarvisClientAction({ type: 'complete_today_block', title: '   ' });
  assert.equal(rejected.ok, false);

  const accepted = validateJarvisClientAction({
    type: 'complete_today_block',
    title: 'Wire portal milestone',
    checked: true,
  });
  assert.equal(accepted.ok, true);
  if (accepted.ok) {
    assert.equal(accepted.action.type, 'complete_today_block');
    assert.equal(accepted.action.checked, true);
  }

  const promptTelemetry = formatOmniscientWorkspaceTelemetry([], {
    workspaceName: 'Folio',
    themeMode: 'night',
    aeroGlassEnabled: true,
    aeroVariant: 'vista-night',
    sidebarOpen: true,
    editorMode: 'blocks',
    splitPeekTitle: null,
    syncStatus: 'saved',
    vaultLocked: false,
    privateVaultPageCount: 0,
    trashedPageCount: 0,
    openProposalsCount: 0,
    openAgentBlockers: 0,
    unreadMentionsCount: 0,
    localTimeLabel: '10:30 AM',
    recentUiEvents: [],
    todayScheduledCount: 3,
    todayCompletedCount: 2,
    todayTaskCompletionPct: 67,
    todayFocusCompletionPct: 75,
    todayNextBlockSummary: '11:00 Ship Drag Reorder (45m)',
  });
  assert.ok(promptTelemetry.includes('Today Schedule: 2/3 blocks done (67% tasks · 75% focus time)'));
  assert.ok(promptTelemetry.includes('Next up: 11:00 Ship Drag Reorder (45m)'));
});



