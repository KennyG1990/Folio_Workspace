import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseProperty, DatabaseRow, NotionPage } from '../types/notion';
import {
  autoLinkTermInText,
  buildWorkspaceKnowledgeGraph,
  computeDatabaseRollups,
  encodePublicSnapshotFragment,
  evaluateDatabaseFormula,
  extractTitleMatchCandidates,
  parseCsvToDatabase,
  parseImportedDocument,
  parsePublicSnapshotFragment,
  stripNotionUuidFromTitle,
} from './notionFeatures';

test('evaluateDatabaseFormula computes arithmetic, if(), daysUntil(), progress(), and blocks unsafe identifiers', () => {
  const props: DatabaseProperty[] = [
    { id: 'p_title', name: 'Name', type: 'title' },
    { id: 'p_done', name: 'Done', type: 'checkbox' },
    { id: 'p_pts', name: 'Points', type: 'number' },
    { id: 'p_due', name: 'Due Date', type: 'date' },
  ];
  const row: DatabaseRow = {
    id: 'r1',
    order: 'a',
    hlc: '1-0-t',
    properties: {
      p_title: 'Ship E2EE',
      p_done: true,
      p_pts: 8,
      p_due: '2026-12-01',
    },
  };

  assert.equal(
    evaluateDatabaseFormula('if(prop("Done"), "Shipped", "Open")', row, props),
    'Shipped'
  );
  assert.equal(evaluateDatabaseFormula('prop("Points") * 2 + 4', row, props), '20');
  assert.equal(evaluateDatabaseFormula('progress(3, 5)', row, props), '███░░ 60%');

  const fixedNow = Date.parse('2026-11-26T00:00:00Z');
  assert.equal(
    evaluateDatabaseFormula('daysUntil(prop("Due Date"))', row, props, fixedNow),
    'in 5d'
  );

  // Negative path: blocks prototype / eval / global access
  assert.equal(evaluateDatabaseFormula('constructor("return 1")', row, props), '#BLOCKED');
  assert.equal(evaluateDatabaseFormula('window.location', row, props), '#BLOCKED');
});

test('parseCsvToDatabase & computeDatabaseRollups parse RFC-4180 CSV into typed database', () => {
  const csv = [
    'Task,Status,Points,Done',
    '"Build, test, ship",Shipped,10,true',
    'Write docs,In Progress,5,false',
  ].join('\n');

  const db = parseCsvToDatabase('Imported Sprint', csv, '1-0-t');
  assert.equal(db.properties[0].type, 'title');
  assert.equal(db.properties[1].type, 'status');
  assert.equal(db.properties[2].type, 'number');
  assert.equal(db.properties[3].type, 'checkbox');

  const rollups = computeDatabaseRollups(db);
  assert.equal(rollups.totalRows, 2);
  assert.equal(rollups.completedCount, 1);
  assert.equal(rollups.completionPercent, 50);
  assert.equal(rollups.numericSums[0].sum, 15);
});

test('parseImportedDocument strips Notion UUID suffixes and parses Obsidian frontmatter tags', () => {
  assert.equal(
    stripNotionUuidFromTitle('Agent Board 41c4618ed15b81a5b2ccd6027df62cbd.md'),
    'Agent Board'
  );

  const obsidianMd = `---
tags: [architecture, e2ee]
---
# Sync Protocol

> [!warning] Never send plaintext keys to the server.

- Uses [[Workspace Home]] links`;

  const parsed = parseImportedDocument('Obsidian Sync.md', obsidianMd, '1-0-t');
  assert.deepEqual(parsed.tags, ['architecture', 'e2ee']);
  assert.ok(parsed.blocks.length >= 2);
});

test('buildWorkspaceKnowledgeGraph maps links, tags, orphans, and unlinked mentions', () => {
  const pages: Record<string, NotionPage> = {
    p1: {
      id: 'p1',
      title: 'Workspace Home',
      icon: '🧭',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: ['core'],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Check [[Product Roadmap]] and review Security Vault soon #ops',
          order: 'a',
          hlc: '1-0-t',
        },
      },
      order: 'a',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1-0-t',
    },
    p2: {
      id: 'p2',
      title: 'Product Roadmap',
      icon: '🗂️',
      parentId: null,
      pageType: 'database',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'b',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1-0-t',
    },
    p3: {
      id: 'p3',
      title: 'Security Vault',
      icon: '🔐',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: false,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'c',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1-0-t',
    },
  };

  const graph = buildWorkspaceKnowledgeGraph(pages);
  assert.ok(graph.edges.some((e) => e.source === 'p1' && e.target === 'p2' && e.relation === 'wikilink'));
  assert.ok(graph.orphanPages.some((n) => n.id === 'p3'));
  assert.equal(graph.unlinkedMentions.length, 1);
  assert.equal(graph.unlinkedMentions[0].targetPageId, 'p3');
});

test('public snapshot fragment codec round-trips zero-knowledge key and rejects malformed hashes', () => {
  const sampleKeyB64 = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const fragment = encodePublicSnapshotFragment('pub_abc12345', sampleKeyB64);
  assert.ok(fragment.startsWith('#folio-pub='));
  const decoded = parsePublicSnapshotFragment(fragment);
  assert.deepEqual(decoded, { slug: 'pub_abc12345', keyBase64: sampleKeyB64 });

  // Negative path: invalid/empty fragments return null
  assert.equal(parsePublicSnapshotFragment('#other=1'), null);
  assert.equal(parsePublicSnapshotFragment('#folio-pub=../bad&key=short'), null);
});

test('unlinked mention discovery flags title-term references, ignores code/URLs, and autoLinkTermInText links safely', () => {
  const candidates = extractTitleMatchCandidates('Engineering RFC: CRDT Sync');
  assert.equal(candidates[0].term, 'Engineering RFC: CRDT Sync');
  assert.equal(candidates[0].kind, 'exact_title');
  assert.ok(candidates.some((c) => c.term === 'CRDT Sync' && c.kind === 'title_term'));

  const pages: Record<string, NotionPage> = {
    p_notes: {
      id: 'p_notes',
      title: 'Weekly Notes',
      icon: '📋',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {
        b1: {
          id: 'b1',
          type: 'paragraph',
          content: 'Benchmark CRDT Sync latency and check `CRDT Sync` in https://example.com/crdt-sync',
          order: 'a',
          hlc: '1-0-t',
        },
        b2: {
          id: 'b2',
          type: 'code',
          content: 'const ref = "CRDT Sync";',
          order: 'b',
          hlc: '1-0-t',
        },
      },
      order: 'a',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1-0-t',
    },
    p_rfc: {
      id: 'p_rfc',
      title: 'Engineering RFC: CRDT Sync',
      icon: '📐',
      parentId: null,
      pageType: 'page',
      isFavorite: false,
      isTrashed: false,
      mcpExposed: true,
      tags: [],
      style: { font: 'sans', smallText: false, fullWidth: false },
      blocks: {},
      order: 'b',
      createdAt: 1,
      updatedAt: 1,
      hlc: '1-0-t',
    },
  };

  const graph = buildWorkspaceKnowledgeGraph(pages);
  assert.equal(graph.unlinkedMentions.length, 1);
  assert.equal(graph.unlinkedMentions[0].matchedTerm, 'CRDT Sync');
  assert.equal(graph.unlinkedMentions[0].matchKind, 'title_term');
  assert.equal(graph.flaggedPages.length, 2);
  assert.ok(graph.edges.some((e) => e.source === 'p_notes' && e.target === 'p_rfc' && e.relation === 'unlinked_mention'));

  const linked = autoLinkTermInText(
    pages.p_notes.blocks.b1.content,
    'CRDT Sync',
    'Engineering RFC: CRDT Sync'
  );
  assert.equal(
    linked,
    'Benchmark [[Engineering RFC: CRDT Sync]] latency and check `CRDT Sync` in https://example.com/crdt-sync'
  );

  // Idempotent / does not touch inline code or URL once the prose occurrence is linked
  const linkedAgain = autoLinkTermInText(linked, 'CRDT Sync', 'Engineering RFC: CRDT Sync');
  assert.equal(linkedAgain, linked);
});
