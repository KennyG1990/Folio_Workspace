import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotionPage } from '../types/notion';
import {
  buildSampleNotionWorkspaceFleet,
  buildSampleNotionWorkspaceSnapshot,
  extractRichTextToMarkdown,
  normalizeNotionId,
  parseMultiNotionSnapshotsJson,
  parseNotionSnapshotJson,
  planMultiNotionWorkspacesImport,
  planNotionWorkspaceImport,
  sanitizeExternalUrl,
  translateNotionBlockTree,
  type NotionWorkspaceSnapshot,
  type TranslationContext,
} from './notionSyncEngine';

function makeEmptyCtx(): TranslationContext {
  return {
    sourceId: 'notion:test',
    pageTitle: 'Test Page',
    titleByNormalizedId: new Map(),
    folioPageIdByNormalizedId: new Map(),
    remappedLinks: [],
    guardrails: [],
  };
}

test('normalizeNotionId and sanitizeExternalUrl enforce deterministic IDs and block dangerous URL schemes', () => {
  assert.equal(
    normalizeNotionId('11111111-2222-3333-4444-555555555555'),
    '11111111222233334444555555555555'
  );
  assert.equal(
    normalizeNotionId('https://www.notion.so/acme/Spec-abcdef0123456789abcdef0123456789'),
    'abcdef0123456789abcdef0123456789'
  );

  const safeHttps = sanitizeExternalUrl('https://www.notion.so/help');
  assert.equal(safeHttps.safeUrl, 'https://www.notion.so/help');
  assert.equal(safeHttps.blockedScheme, null);

  // Negative check: block javascript: and data: schemes
  const jsUrl = sanitizeExternalUrl('javascript:alert(document.cookie)');
  assert.equal(jsUrl.safeUrl, null);
  assert.equal(jsUrl.blockedScheme, 'javascript');

  const dataUrl = sanitizeExternalUrl('data:text/html,<script>alert(1)</script>');
  assert.equal(dataUrl.safeUrl, null);
  assert.equal(dataUrl.blockedScheme, 'data');
});

test('extractRichTextToMarkdown preserves annotations, equations, remaps @page and notion.so links, and strips unsafe links', () => {
  const ctx = makeEmptyCtx();
  const targetNorm = '22222222333344445555666666666666';
  ctx.titleByNormalizedId.set(targetNorm, 'System Reliability Spec');

  const md = extractRichTextToMarkdown(
    [
      {
        type: 'text',
        plain_text: 'Critical',
        annotations: { bold: true },
      },
      { type: 'text', plain_text: ' see ' },
      {
        type: 'mention',
        plain_text: 'Old Title',
        mention: { type: 'page', page: { id: '22222222-3333-4444-5555-666666666666' } },
      },
      { type: 'text', plain_text: ' and ' },
      {
        type: 'text',
        plain_text: 'Notion URL link',
        href: `https://www.notion.so/acme/Reliability-${targetNorm}`,
      },
      { type: 'text', plain_text: ' formula ' },
      { type: 'equation', equation: { expression: 'E = mc^2' } },
      { type: 'text', plain_text: ' ' },
      {
        type: 'text',
        plain_text: 'ClickMe',
        href: 'javascript:evil()',
      },
    ],
    ctx
  );

  assert.equal(
    md,
    '**Critical** see [[System Reliability Spec]] and [[System Reliability Spec]] formula $E = mc^2$ ClickMe'
  );
  assert.equal(ctx.remappedLinks.length, 2);
  assert.equal(ctx.guardrails.some((g) => g.kind === 'unsafe_url_blocked'), true);
});

test('translateNotionBlockTree preserves unsupported, unknown, deeply nested, and malformed blocks without throwing', () => {
  const ctx = makeEmptyCtx();

  // Construct an 8-level nested bullet chain (> MAX_BLOCK_INDENT + 1)
  let deepBlock: Record<string, unknown> = {
    id: 'deep_8',
    type: 'bulleted_list_item',
    bulleted_list_item: { rich_text: [{ type: 'text', plain_text: 'Leaf at depth 8' }] },
  };
  for (let d = 7; d >= 1; d -= 1) {
    deepBlock = {
      id: `deep_${d}`,
      type: 'bulleted_list_item',
      bulleted_list_item: { rich_text: [{ type: 'text', plain_text: `Level ${d}` }] },
      children: [deepBlock],
    };
  }

  const draftBlocks = translateNotionBlockTree(
    [
      {
        id: 'u_1',
        type: 'unsupported',
        unsupported: {
          caption: [{ type: 'text', plain_text: 'Miro embedded board' }],
          url: 'https://miro.com/app/board/123',
        },
      },
      {
        id: 'u_future',
        type: 'future_notion_hologram_2028',
        future_notion_hologram_2028: {
          rich_text: [{ type: 'text', plain_text: 'Future block text stays safe' }],
          mode: 'interactive',
        },
      },
      deepBlock,
    ],
    ctx
  );

  // Zero content lost: both unsupported & future blocks become amber callout blocks
  assert.equal(draftBlocks[0].type, 'callout');
  assert.match(draftBlocks[0].content, /Miro embedded board/);
  assert.match(draftBlocks[0].content, /https:\/\/miro\.com\/app\/board\/123/);

  assert.equal(draftBlocks[1].type, 'callout');
  assert.match(draftBlocks[1].content, /Future block text stays safe/);
  assert.match(draftBlocks[1].content, /mode: interactive/);

  const leaf = draftBlocks.find((b) => b.content === 'Leaf at depth 8');
  assert.ok(leaf);
  assert.equal(leaf.indent, 5); // Clamped cleanly at MAX_BLOCK_INDENT

  assert.equal(
    ctx.guardrails.filter((g) => g.kind === 'unsupported_block_preserved').length,
    2
  );
  assert.equal(
    ctx.guardrails.some((g) => g.kind === 'deep_nesting_flattened'),
    true
  );
});

test('planNotionWorkspaceImport faithfully translates pages, subpages, databases, row body pages, synced blocks, and unshared parents', () => {
  const snapshot = buildSampleNotionWorkspaceSnapshot();
  const plan = planNotionWorkspaceImport({}, snapshot, { conflictPolicy: 'update_existing' }, '1795566000000-0001-test');

  // 3 standalone pages + 1 database + 1 database row body page = 5 planned Folio pages
  assert.equal(plan.plannedPages.length, 5);
  assert.equal(plan.createCount, 5);
  assert.equal(plan.updateCount, 0);
  assert.equal(plan.duplicateCount, 0);
  assert.equal(plan.databaseCount, 1);
  assert.equal(plan.databaseRowCount, 2);
  assert.equal(plan.databaseRowPageCount, 1);
  assert.ok(plan.preservedHierarchyLinks >= 3);
  assert.ok(plan.remappedWikiLinksCount >= 2);

  // Check root hub page & embedded linked_database block
  const hubPlanned = plan.plannedPages.find((p) => p.title === 'Engineering Workspace Hub');
  assert.ok(hubPlanned);
  assert.equal(hubPlanned.resolvedParentPageId, null);
  const hubBlocks = Object.values(hubPlanned.pageObject.blocks);
  assert.ok(hubBlocks.some((b) => b.type === 'columns' && b.columns?.length === 2));
  assert.ok(hubBlocks.some((b) => b.type === 'linked_database'));
  assert.ok(hubBlocks.some((b) => b.type === 'callout' && b.content.includes('Legacy Figma live embed widget')));

  // Check subpage parent hierarchy & synced_block mirror text propagation
  const specPlanned = plan.plannedPages.find((p) => p.title === 'System Reliability Spec');
  assert.ok(specPlanned);
  assert.equal(specPlanned.resolvedParentPageId, hubPlanned.targetPageId);
  const specSynced = Object.values(specPlanned.pageObject.blocks).find(
    (b) => b.type === 'synced_block'
  );
  assert.ok(specSynced);
  assert.match(specSynced.content, /Release Guardrail: Zero unverified migrations enter production/);

  // Check database schema, currency format, unique_id prefix, and linked row body page
  const dbPlanned = plan.plannedPages.find((p) => p.pageType === 'database');
  assert.ok(dbPlanned);
  assert.equal(dbPlanned.resolvedParentPageId, hubPlanned.targetPageId);
  const db = dbPlanned.pageObject.database!;
  const budgetProp = db.properties.find((p) => p.name === 'Budget');
  assert.equal(budgetProp?.format, 'currency');

  const rows = Object.values(db.rows);
  assert.equal(rows.length, 2);
  const alphaRow = rows.find((r) => r.properties.title === 'Zero-Downtime Notion Cutover');
  assert.ok(alphaRow);
  assert.ok(alphaRow.pageId);

  const alphaRowPage = plan.plannedPages.find((p) => p.targetPageId === alphaRow.pageId);
  assert.ok(alphaRowPage);
  assert.equal(alphaRowPage.pageObject.isDatabaseRowPage, true);
  assert.equal(alphaRowPage.pageObject.sourceDatabasePageId, dbPlanned.targetPageId);

  // Check unshared parent promotion guardrail
  const orphanPlanned = plan.plannedPages.find((p) =>
    p.title.includes('Shared Field Notes')
  );
  assert.ok(orphanPlanned);
  assert.equal(orphanPlanned.resolvedParentPageId, null);
  assert.ok(plan.guardrailNotices.some((g) => g.kind === 'missing_parent_promoted'));
});

test('planNotionWorkspaceImport breaks circular parent cycles and enforces idempotent update_existing vs skip_existing', () => {
  const cycleSnapshot: NotionWorkspaceSnapshot = {
    version: 'notion-snapshot-v1',
    workspaceName: 'Cycle Guardrail Test',
    exportedAt: '2026-11-24T16:00:00.000Z',
    pages: [
      {
        object: 'page',
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        parent: { type: 'page_id', page_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' },
        properties: {
          title: { type: 'title', title: [{ type: 'text', plain_text: 'Cycle Page A' }] },
        },
        blocks: [{ id: 'b1', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', plain_text: 'Hello A' }] } }],
      },
      {
        object: 'page',
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        parent: { type: 'page_id', page_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' },
        properties: {
          title: { type: 'title', title: [{ type: 'text', plain_text: 'Cycle Page B' }] },
        },
        blocks: [{ id: 'b2', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', plain_text: 'Hello B' }] } }],
      },
      {
        object: 'page',
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        parent: { type: 'block_id', block_id: 'b1' },
        properties: {
          title: { type: 'title', title: [{ type: 'text', plain_text: 'Nested Under Block in A' }] },
        },
        blocks: [],
      },
    ],
    databases: [],
  };

  const firstRun = planNotionWorkspaceImport({}, cycleSnapshot);
  assert.equal(firstRun.plannedPages.length, 3);
  assert.ok(firstRun.guardrailNotices.some((g) => g.kind === 'cycle_broken'));

  // Block-parented page resolves cleanly to Cycle Page A!
  const pageA = firstRun.plannedPages.find((p) => p.title === 'Cycle Page A')!;
  const pageC = firstRun.plannedPages.find((p) => p.title === 'Nested Under Block in A')!;
  assert.equal(pageC.resolvedParentPageId, pageA.targetPageId);

  // Materialize existing pages map with a user favorite flag on Page A
  const existingMap: Record<string, NotionPage> = {};
  for (const p of firstRun.plannedPages) {
    existingMap[p.targetPageId] = {
      ...p.pageObject,
      isFavorite: p.targetPageId === pageA.targetPageId,
    };
  }

  // Re-import with `update_existing`: 0 creates, 3 updates, 0 duplicates, preserves `isFavorite`
  const secondRunUpdate = planNotionWorkspaceImport(existingMap, cycleSnapshot, {
    conflictPolicy: 'update_existing',
  });
  assert.equal(secondRunUpdate.createCount, 0);
  assert.equal(secondRunUpdate.updateCount, 3);
  assert.equal(secondRunUpdate.duplicateCount, 0);
  const updatedA = secondRunUpdate.plannedPages.find((p) => p.targetPageId === pageA.targetPageId)!;
  assert.equal(updatedA.pageObject.isFavorite, true);

  // Re-import with `skip_existing`: 0 creates, 0 updates, 3 skipped
  const thirdRunSkip = planNotionWorkspaceImport(existingMap, cycleSnapshot, {
    conflictPolicy: 'skip_existing',
  });
  assert.equal(thirdRunSkip.plannedPages.length, 0);
  assert.equal(thirdRunSkip.skippedCount, 3);
});

test('parseNotionSnapshotJson rejects invalid JSON cleanly without throwing', () => {
  const bad = parseNotionSnapshotJson('{ not valid json ');
  assert.equal(bad.ok, false);

  const wrongShape = parseNotionSnapshotJson('{"hello":"world"}');
  assert.equal(wrongShape.ok, false);

  const validSearch = parseNotionSnapshotJson(
    JSON.stringify({
      results: [
        {
          object: 'page',
          id: '12345678-1234-1234-1234-1234567890ab',
          properties: {
            title: { type: 'title', title: [{ type: 'text', plain_text: 'From Search API' }] },
          },
        },
      ],
    })
  );
  assert.equal(validSearch.ok, true);
  if (validSearch.ok) {
    assert.equal(validSearch.snapshot.pages.length, 1);
  }
});

test('planMultiNotionWorkspacesImport scales cleanly to 55 Notion workspaces with folder grouping, zero collisions, and idempotent re-imports', () => {
  const fleet = buildSampleNotionWorkspaceFleet(55);
  assert.equal(fleet.length, 55);

  const plan = planMultiNotionWorkspacesImport(
    {},
    fleet,
    { conflictPolicy: 'update_existing', groupWorkspacesIntoFolders: true },
    '1795567000000-0001-fleet55'
  );

  // Every single one of the 55 workspaces is included and grouped into its own folder page
  assert.equal(plan.workspaceCount, 55);
  assert.equal(plan.selectedWorkspaceCount, 55);
  assert.equal(plan.groupedIntoFolders, true);
  assert.equal(plan.workspaceSummaries.length, 55);
  assert.equal(plan.databaseCount, 55);
  assert.equal(plan.databaseRowCount, 55);

  // Each workspace produces: 1 Workspace Folder Hub + 2 pages + 1 database = 4 Folio pages => 55 * 4 = 220 pages!
  assert.equal(plan.plannedPages.length, 220);
  assert.equal(plan.createCount, 220);
  assert.equal(plan.duplicateCount, 0);

  const uniqueTargetIds = new Set(plan.plannedPages.map((p) => p.targetPageId));
  assert.equal(uniqueTargetIds.size, 220);

  // Verify top-level pages in Folio are strictly the 55 Workspace Folder Hub pages
  const rootPages = plan.plannedPages.filter((p) => p.resolvedParentPageId === null);
  assert.equal(rootPages.length, 55);

  // Re-import all 55 workspaces -> 0 creates, 220 updates, 0 duplicates
  const existingMap: Record<string, NotionPage> = {};
  for (const pp of plan.plannedPages) {
    existingMap[pp.targetPageId] = pp.pageObject;
  }

  const reimportPlan = planMultiNotionWorkspacesImport(existingMap, fleet, {
    conflictPolicy: 'update_existing',
    groupWorkspacesIntoFolders: true,
  });
  assert.equal(reimportPlan.createCount, 0);
  assert.equal(reimportPlan.updateCount, 220);
  assert.equal(reimportPlan.duplicateCount, 0);
});

test('parseMultiNotionSnapshotsJson and cross-workspace template ID collision guard', () => {
  const s1 = buildSampleNotionWorkspaceSnapshot();
  const s2: NotionWorkspaceSnapshot = {
    ...buildSampleNotionWorkspaceSnapshot(),
    workspaceName: 'Cloned Template Workspace Two',
    workspaceId: 'eeeeeeee-ffff-0000-1111-222222222222',
  };

  // Multi-workspace JSON bundle `{ workspaces: [s1, s2] }`
  const parsedBundle = parseMultiNotionSnapshotsJson(
    JSON.stringify({ workspaces: [s1, s2] })
  );
  assert.equal(parsedBundle.ok, true);
  if (!parsedBundle.ok) return;
  assert.equal(parsedBundle.snapshots.length, 2);

  // Even though s1 and s2 have identical Notion page UUIDs inside them, neither overwrites the other!
  const collisionPlan = planMultiNotionWorkspacesImport({}, parsedBundle.snapshots, {
    groupWorkspacesIntoFolders: true,
  });
  assert.equal(collisionPlan.selectedWorkspaceCount, 2);
  // 2 workspace hubs + (5 pages * 2) = 12 distinct Folio pages
  assert.equal(collisionPlan.plannedPages.length, 12);
  assert.equal(
    new Set(collisionPlan.plannedPages.map((p) => p.targetPageId)).size,
    12
  );
});

test('1:1 Notion parity translates table, equation, toggleable headings, bookmarks, and rich database columns natively', () => {
  const richSnapshot: NotionWorkspaceSnapshot = {
    version: 'notion-snapshot-v1',
    workspaceName: 'Parity Test Space',
    exportedAt: '2026-11-24T20:00:00.000Z',
    pages: [
      {
        object: 'page',
        id: '99999999-1111-2222-3333-444444444444',
        parent: { type: 'workspace', workspace: true },
        properties: {
          title: { type: 'title', title: [{ type: 'text', plain_text: 'Rich Blocks Page' }] },
        },
        blocks: [
          {
            id: 'th2',
            type: 'heading_2',
            heading_2: {
              is_toggleable: true,
              rich_text: [{ type: 'text', plain_text: 'Collapsible Spec Section' }],
            },
            children: [
              {
                id: 'th2_c1',
                type: 'paragraph',
                paragraph: { rich_text: [{ type: 'text', plain_text: 'Hidden detail inside toggle heading' }] },
              },
            ],
          },
          {
            id: 'eq1',
            type: 'equation',
            equation: { expression: '\\Delta E = m c^2' },
          },
          {
            id: 'bm1',
            type: 'bookmark',
            bookmark: {
              url: 'https://developer.mozilla.org/en-US/',
              caption: [{ type: 'text', plain_text: 'MDN Docs' }],
            },
          },
          {
            id: 'tbl1',
            type: 'table',
            table: { has_column_header: true, has_row_header: false },
            children: [
              {
                id: 'tr1',
                type: 'table_row',
                table_row: {
                  cells: [
                    [{ type: 'text', plain_text: 'Service' }],
                    [{ type: 'text', plain_text: 'SLA' }],
                  ],
                },
              },
              {
                id: 'tr2',
                type: 'table_row',
                table_row: {
                  cells: [
                    [{ type: 'text', plain_text: 'Sync Engine' }],
                    [{ type: 'text', plain_text: '99.99%' }],
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
    databases: [
      {
        object: 'database',
        id: '88888888-1111-2222-3333-444444444444',
        parent: { type: 'workspace', workspace: true },
        title: [{ type: 'text', plain_text: 'RFC Ledger' }],
        properties: {
          Name: { id: 'title', type: 'title' },
          ID: { id: 'uid', type: 'unique_id', unique_id: { prefix: 'RFC' } },
          Contact: { id: 'em', type: 'email' },
          Attachments: { id: 'fl', type: 'files' },
          Score: { id: 'fm', type: 'formula', formula: { expression: '10 * 4' } },
          Created: { id: 'ct', type: 'created_time' },
        },
        rows: [
          {
            object: 'page',
            id: '77777777-1111-2222-3333-444444444444',
            created_time: '2026-11-20T10:00:00.000Z',
            properties: {
              Name: { type: 'title', title: [{ type: 'text', plain_text: 'CRDT Sync Spec' }] },
              ID: { type: 'unique_id', unique_id: { prefix: 'RFC', number: 42 } },
              Contact: { type: 'email', email: 'arch@acme.dev' },
              Attachments: {
                type: 'files',
                files: [{ name: 'diagram.pdf', external: { url: 'https://acme.dev/diagram.pdf' } }],
              },
            },
          },
        ],
      },
    ],
  };

  const plan = planNotionWorkspaceImport({}, richSnapshot, {}, '1795569000000-0001-test');
  const richPage = plan.plannedPages.find((p) => p.title === 'Rich Blocks Page');
  assert.ok(richPage);
  const blocks = Object.values(richPage.pageObject.blocks);

  const toggleH2 = blocks.find((b) => b.type === 'toggle_h2');
  assert.ok(toggleH2);
  assert.equal(toggleH2.content, 'Collapsible Spec Section');
  assert.match(toggleH2.toggleBody ?? '', /Hidden detail inside toggle heading/);

  const eqBlk = blocks.find((b) => b.type === 'equation');
  assert.ok(eqBlk);
  assert.equal(eqBlk.content, '\\Delta E = m c^2');

  const bmBlk = blocks.find((b) => b.type === 'bookmark');
  assert.ok(bmBlk);
  assert.equal(bmBlk.embedMeta?.url, 'https://developer.mozilla.org/en-US/');

  const tblBlk = blocks.find((b) => b.type === 'simple_table');
  assert.ok(tblBlk);
  assert.equal(tblBlk.tableData?.hasColumnHeader, true);
  assert.deepEqual(tblBlk.tableData?.rows, [
    ['Service', 'SLA'],
    ['Sync Engine', '99.99%'],
  ]);

  const dbPage = plan.plannedPages.find((p) => p.pageType === 'database');
  assert.ok(dbPage);
  const db = dbPage.pageObject.database!;
  assert.equal(db.syncSource?.provider, 'notion');
  assert.equal(db.nextUniqueIdSeq, 43);
  assert.equal(db.properties.find((p) => p.name === 'ID')?.type, 'unique_id');
  assert.equal(db.properties.find((p) => p.name === 'Contact')?.type, 'email');
  assert.equal(db.properties.find((p) => p.name === 'Attachments')?.type, 'files');
  assert.equal(db.properties.find((p) => p.name === 'Score')?.type, 'formula');
  assert.equal(db.properties.find((p) => p.name === 'Created')?.type, 'created_time');

  const importedRow = Object.values(db.rows)[0];
  assert.equal(importedRow.properties.prop_uid, 'RFC-42');
  assert.deepEqual(importedRow.properties.prop_fl, ['https://acme.dev/diagram.pdf']);
});

