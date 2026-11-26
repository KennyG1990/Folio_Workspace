import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToDateKey,
  computeTodayFocusSummary,
  cycleLinearPriority,
  cycleLinearStatus,
  extractActionableWorkspaceTasks,
  extractReadableMarkdownFromHtml,
  findNextAvailableSlotMinutes,
  rolloverUnfinishedBlocks,
  scheduleTaskIntoToday,
  validateLinearQuickIssueInput,
  type TodayPlannerPersistedState,
} from './todayAndLinearEngine';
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

test('computeTodayFocusSummary detects realistic deep-work capacity overload', () => {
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

