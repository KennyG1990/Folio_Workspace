import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUrlWithTocHash,
  computeActiveHeadingIdByScroll,
  extractHeadingsFromBlocks,
  extractHeadingsFromMarkdown,
  parseTocHashTarget,
  stripInlineMarkdownForToc,
  toHeadingDomId,
  type MeasuredTocHeading,
} from './tocOutline';

test('extractHeadingsFromBlocks extracts H1-H3 in order, strips inline markdown, skips empty headings, and normalizes indentDepth', () => {
  const headings = extractHeadingsFromBlocks([
    { id: 'b_intro_p', type: 'paragraph', content: 'Lead paragraph' },
    { id: 'b_h2_top', type: 'heading2', content: '**System** [[Architecture Spec|Architecture]]' },
    { id: 'b_h2_empty', type: 'heading2', content: '   ' },
    { id: 'b_h3_sub', type: 'heading3', content: 'API [Endpoints](https://example.com) & `Rate Limits`' },
    { id: 'b_h2_end', type: 'heading2', content: 'Rollout Plan' },
  ]);

  assert.equal(headings.length, 3);
  assert.deepEqual(headings[0], {
    id: 'heading-b_h2_top',
    blockId: 'b_h2_top',
    text: 'System Architecture',
    level: 2,
    indentDepth: 0, // Normalized so top heading level on page starts flush at 0
  });
  assert.deepEqual(headings[1], {
    id: 'heading-b_h3_sub',
    blockId: 'b_h3_sub',
    text: 'API Endpoints & Rate Limits',
    level: 3,
    indentDepth: 1,
  });
  assert.equal(headings[2].indentDepth, 0);
});

test('extractHeadingsFromMarkdown ignores fenced code comments and extracts markdown headings', () => {
  const md = [
    '# Overview',
    '```bash',
    '# bash comment inside code block should NOT be a heading',
    '```',
    '## Deep Dive',
    '### Edge Cases',
  ].join('\n');

  const extracted = extractHeadingsFromMarkdown(md, 'md');
  assert.equal(extracted.length, 3);
  assert.deepEqual(
    extracted.map((h) => ({ text: h.text, level: h.level, indentDepth: h.indentDepth })),
    [
      { text: 'Overview', level: 1, indentDepth: 0 },
      { text: 'Deep Dive', level: 2, indentDepth: 1 },
      { text: 'Edge Cases', level: 3, indentDepth: 2 },
    ]
  );
});

test('computeActiveHeadingIdByScroll matches Notion-style offsetY scroll ranges and bottom-of-page fallback', () => {
  const sample: MeasuredTocHeading[] = [
    { id: 'intro', text: 'Introduction', level: 1, indentDepth: 0, offsetY: 0 },
    { id: 'details-1', text: 'Details', level: 2, indentDepth: 1, offsetY: 320 },
    { id: 'conclusion', text: 'Conclusion', level: 1, indentDepth: 0, offsetY: 720 },
  ];

  // Negative check: empty list returns null
  assert.equal(computeActiveHeadingIdByScroll([], 150, 80), null);

  // Top of document -> intro
  assert.equal(computeActiveHeadingIdByScroll(sample, 0, 80, 600, 1600), 'intro');
  assert.equal(computeActiveHeadingIdByScroll(sample, 239, 80, 600, 1600), 'intro');

  // Entering Details range (240 + 80 >= 320)
  assert.equal(computeActiveHeadingIdByScroll(sample, 240, 80, 600, 1600), 'details-1');
  assert.equal(computeActiveHeadingIdByScroll(sample, 500, 80, 600, 1600), 'details-1');

  // Entering Conclusion range (640 + 80 >= 720)
  assert.equal(computeActiveHeadingIdByScroll(sample, 640, 80, 600, 1600), 'conclusion');

  // Scrolled to bottom of short page even if Conclusion offsetY > scrollTop + offsetMargin
  const shortBottomSample: MeasuredTocHeading[] = [
    { id: 'h1', text: 'Start', level: 1, indentDepth: 0, offsetY: 40 },
    { id: 'h2', text: 'Final Note', level: 2, indentDepth: 1, offsetY: 920 },
  ];
  assert.equal(computeActiveHeadingIdByScroll(shortBottomSample, 400, 80, 600, 1000), 'h2');
});

test('buildUrlWithTocHash and parseTocHashTarget preserve SPA query parameters cleanly', () => {
  const updated = buildUrlWithTocHash(
    'https://example.run.app/?page=page_welcome',
    toHeadingDomId('blk_123')
  );
  assert.equal(updated, 'https://example.run.app/?page=page_welcome#heading-blk_123');
  assert.equal(parseTocHashTarget('#heading-blk_123'), 'heading-blk_123');
  assert.equal(parseTocHashTarget(''), null);
});

test('stripInlineMarkdownForToc handles bold, code, wiki links, and external links', () => {
  assert.equal(
    stripInlineMarkdownForToc('1. **Phase One** — `CRDT` & [[Core Engine]]'),
    '1. Phase One — CRDT & Core Engine'
  );
});
