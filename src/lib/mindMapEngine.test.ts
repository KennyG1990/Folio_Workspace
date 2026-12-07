import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileMarkdownToMindMapGraph,
  computeFitToScreenViewport,
  computeHiddenByCollapsedBranches,
  computeMindMapTreeLayout,
  extractWikiLinkTargets,
  getSubtreeNodeIds,
  inferBlockMindMapEdges,
  parseOutlineTextToMindMapSpec,
} from './mindMapEngine';
import type { CanvasEdge, NotionBlock, SpatialBox } from '../types/notion';

function makeBlock(
  id: string,
  type: NotionBlock['type'],
  content: string,
  indent = 0
): NotionBlock {
  return {
    id,
    type,
    content,
    indent,
    order: id,
    hlc: '001',
  };
}

test('inferBlockMindMapEdges derives heading + indent hierarchy while preserving manual edges', () => {
  const blocks: NotionBlock[] = [
    makeBlock('b_root', 'heading1', 'Folio Operations Cockpit'),
    makeBlock('b_ci', 'heading2', 'GitHub Actions Guard'),
    makeBlock('b_ci_1', 'bulleted_list', 'Deduplicate 30 failing runs', 0),
    makeBlock('b_ci_1a', 'todo', 'Redact secret tokens', 1),
    makeBlock('b_hw', 'heading2', '3x3 Mini-PC Runner'),
  ];
  const manual: CanvasEdge[] = [
    { id: 'e_manual', fromId: 'b_hw', toId: 'b_ci', label: 'executes', kind: 'manual' },
    { id: 'mm_edge_b_root_b_ci', fromId: 'b_root', toId: 'b_ci', label: 'owns', kind: 'mindmap' },
  ];

  const edges = inferBlockMindMapEdges(blocks, manual);
  const pairs = edges.map((e) => `${e.fromId}->${e.toId}`);

  assert.ok(pairs.includes('b_hw->b_ci'), 'preserves manual user edge');
  assert.equal(
    edges.find((e) => e.fromId === 'b_root' && e.toId === 'b_ci')?.label,
    'owns',
    'preserves custom user label on mindmap edge across LR/TB re-layouts'
  );
  assert.ok(pairs.includes('b_root->b_ci_1') === false, 'bullet nests under H2, not H1');
  assert.ok(pairs.includes('b_ci->b_ci_1'), 'bullet nests under H2');
  assert.ok(pairs.includes('b_ci_1->b_ci_1a'), 'indented todo nests under parent bullet');
  assert.ok(pairs.includes('b_root->b_hw'), 'second H2 nests under H1 root');
});

test('computeMindMapTreeLayout produces non-overlapping LR and TB coordinates and handles cyclic edges safely', () => {
  const ids = ['root', 'branch_a', 'leaf_a1', 'leaf_a2', 'branch_b'];
  const cyclicEdges: CanvasEdge[] = [
    { id: 'e1', fromId: 'root', toId: 'branch_a', kind: 'mindmap' },
    { id: 'e2', fromId: 'branch_a', toId: 'leaf_a1', kind: 'mindmap' },
    { id: 'e3', fromId: 'branch_a', toId: 'leaf_a2', kind: 'mindmap' },
    { id: 'e4', fromId: 'root', toId: 'branch_b', kind: 'mindmap' },
    // Intentional cycle leaf_a2 -> root
    { id: 'e_cycle', fromId: 'leaf_a2', toId: 'root', kind: 'manual' },
  ];

  const lr = computeMindMapTreeLayout(ids, cyclicEdges, {}, { direction: 'LR', applyPillStyle: true });
  assert.equal(Object.keys(lr).length, 5);
  assert.equal(lr.root.nodeStyle, 'pill');
  assert.ok(lr.branch_a.x > lr.root.x + lr.root.width, 'LR child sits strictly right of root');
  assert.ok(
    lr.leaf_a2.y >= lr.leaf_a1.y + lr.leaf_a1.height,
    'LR sibling leaves never overlap vertically'
  );
  assert.ok(
    lr.branch_b.y >= lr.leaf_a2.y + lr.leaf_a2.height,
    'Second branch sits cleanly below first branch subtree'
  );

  const tb = computeMindMapTreeLayout(ids, cyclicEdges, lr, { direction: 'TB', applyPillStyle: true });
  assert.ok(tb.branch_a.y > tb.root.y + tb.root.height, 'TB child sits strictly below root');
  assert.ok(
    tb.leaf_a2.x >= tb.leaf_a1.x + tb.leaf_a1.width,
    'TB sibling leaves never overlap horizontally'
  );
});

test('computeHiddenByCollapsedBranches and getSubtreeNodeIds handle branch collapse and cycles safely', () => {
  const ids = ['r', 'c1', 'g1', 'g2', 'c2'];
  const edges: CanvasEdge[] = [
    { id: '1', fromId: 'r', toId: 'c1' },
    { id: '2', fromId: 'c1', toId: 'g1' },
    { id: '3', fromId: 'c1', toId: 'g2' },
    { id: '4', fromId: 'r', toId: 'c2' },
    { id: '5', fromId: 'g2', toId: 'c1' }, // cycle
  ];
  const boxes: Record<string, SpatialBox> = {
    r: { x: 0, y: 0, width: 240, height: 80 },
    c1: { x: 300, y: 0, width: 240, height: 80, collapsedBranch: true },
    g1: { x: 600, y: 0, width: 240, height: 80 },
    g2: { x: 600, y: 110, width: 240, height: 80 },
    c2: { x: 300, y: 220, width: 240, height: 80 },
  };

  const state = computeHiddenByCollapsedBranches(ids, edges, boxes);
  assert.equal(state.descendantCountByNode.r, 4);
  assert.equal(state.descendantCountByNode.c1, 2);
  assert.equal(state.hiddenNodeIds.has('g1'), true);
  assert.equal(state.hiddenNodeIds.has('g2'), true);
  assert.equal(state.hiddenNodeIds.has('c1'), false);
  assert.equal(state.hiddenNodeIds.has('c2'), false);

  const subtree = getSubtreeNodeIds('c1', edges);
  assert.deepEqual(subtree.sort(), ['c1', 'g1', 'g2']);
});

test('parseOutlineTextToMindMapSpec rejects empty outlines and parses markdown trees cleanly', () => {
  const emptyRes = parseOutlineTextToMindMapSpec('   \n\t  ');
  assert.equal(emptyRes.ok, false);

  const validRes = parseOutlineTextToMindMapSpec(
    `# Release Architecture
## Self-Hosted Runners
- College 3x3 Mini-PC
  - [x] Outbound HTTPS polling
  - [ ] Systemd unit install
## Public Repos
- Keep X4_Forge on GitHub Cloud`
  );
  assert.equal(validRes.ok, true);
  if (validRes.ok) {
    assert.equal(validRes.nodes.length, 7);
    assert.equal(validRes.edges.length, 6);
    const systemdNode = validRes.nodes.find((n) => n.text.includes('Systemd'));
    assert.equal(systemdNode?.blockType, 'todo');
    assert.equal(systemdNode?.checked, false);
  }
});

test('extractWikiLinkTargets and computeFitToScreenViewport resolve page portals and bounds', () => {
  const links = extractWikiLinkTargets(
    'Syncs with [[GitHub Operations Spec]] and [[Deckwright Release Plan|Deckwright]] plus [[github operations spec]]'
  );
  assert.deepEqual(links, ['GitHub Operations Spec', 'Deckwright Release Plan']);

  const vp = computeFitToScreenViewport(
    [
      { x: 100, y: 100, width: 260, height: 80 },
      { x: 520, y: 320, width: 260, height: 80 },
    ],
    1200,
    800
  );
  assert.ok(vp.zoom >= 0.4 && vp.zoom <= 1.15);
  assert.ok(Number.isFinite(vp.panX) && Number.isFinite(vp.panY));
});

test('compileMarkdownToMindMapGraph compiles GitHub READMEs skipping fenced code and rejects empty/code-only input', () => {
  const emptyRes = compileMarkdownToMindMapGraph('```bash\nnpm run build\n```\n---\n   ');
  assert.equal(emptyRes.ok, false);

  const readmeMd = `---
repo: KennyG1990/X4_Forge
---
> Auto-mirrored from KennyG1990/X4_Forge@main

## Fleet Telemetry Engine
Deterministic XML mod compiler and live savegame fleet state parser.
- **Zero-Allocation XML Reader** for ` + '`libraries/wares.xml`' + `
  - [x] Validate schema against X4 7.0 DTD
  - [ ] Export Nexus Mods release archive
\`\`\`xml
<diff><replace sel="/wares"/></diff>
\`\`\`
---
## CI & Release Pipeline
- Public GitHub Cloud Actions (` + '`$0/min`' + `)
- Linked to [[Folio Live Rollout & Runtime Gate]]`;

  const compiled = compileMarkdownToMindMapGraph(readmeMd, {
    direction: 'LR',
    fallbackTitle: 'X4_Forge — Modding & Fleet Telemetry',
    idPrefix: 'gh_x4',
  });
  assert.equal(compiled.ok, true);
  if (compiled.ok) {
    assert.equal(compiled.nodes[0].text, 'X4_Forge — Modding & Fleet Telemetry');
    assert.equal(compiled.nodes[0].blockType, 'heading1');
    assert.ok(
      compiled.nodes.every((n) => !n.text.includes('<diff>') && !n.text.includes('Auto-mirrored from')),
      'skips fenced code blocks and boilerplate mirror banners'
    );
    assert.ok(compiled.edges.length >= 6);
    assert.equal(compiled.blocks.length, compiled.nodes.length);
    assert.ok(compiled.blocks.every((b) => Boolean(b.canvas && b.canvas.nodeStyle === 'pill')));
  }
});
