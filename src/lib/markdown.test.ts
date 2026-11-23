import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectMarkdownShortcut,
  isSafeUrl,
  markdownToBlocks,
  pageToMarkdown,
  parseInlineMarkdown,
} from './markdown';
import { createInitialWorkspace } from './seedData';

test('Full Markdown round-trip preserves headings, todos, code blocks, quotes, and toggles', () => {
  const sample = [
    '# System Architecture',
    '',
    '## Core Goals',
    '',
    '- [x] Encrypted SQLite storage',
    '- [ ] Connect Claude MCP',
    '',
    '> Zero latency on local mutations.',
    '',
    '```typescript',
    'const ok = true;',
    '```',
    '',
    '---',
  ].join('\n');

  let n = 0;
  const blocks = markdownToBlocks(sample, () => `0000000000001-000${n++}-test`);
  assert.equal(blocks[0].type, 'heading1');
  assert.equal(blocks[1].type, 'heading2');
  assert.equal(blocks[2].type, 'todo');
  assert.equal(blocks[2].checked, true);
  assert.equal(blocks[3].type, 'todo');
  assert.equal(blocks[3].checked, false);
  assert.equal(blocks[4].type, 'quote');
  assert.equal(blocks[5].type, 'code');
  assert.equal(blocks[5].language, 'typescript');
  assert.equal(blocks[6].type, 'divider');

  const ws = createInitialWorkspace();
  const md = pageToMarkdown(ws.pages.page_roadmap);
  assert.ok(md.includes('| Feature | Status | Priority |'));
  assert.ok(md.includes('AES-256-GCM Client Vault Encryption'));
});

test('Markdown shortcuts detect live Notion triggers accurately', () => {
  assert.deepEqual(detectMarkdownShortcut('## Roadmap'), { type: 'heading2', remaining: 'Roadmap' });
  assert.deepEqual(detectMarkdownShortcut('[] Ship release'), {
    type: 'todo',
    remaining: 'Ship release',
    checked: false,
  });
  assert.deepEqual(detectMarkdownShortcut('---'), { type: 'divider', remaining: '' });
  assert.equal(detectMarkdownShortcut('Plain sentence'), null);
});

test('Inline Markdown parser renders safe links/wikilinks and strips javascript: XSS URLs', () => {
  const tokens = parseInlineMarkdown(
    'See [[Product Roadmap]], **bold**, `code`, [Docs](https://example.com), and [Evil](javascript:alert(1))'
  );
  assert.ok(tokens.some((t) => t.kind === 'wikilink' && t.target === 'Product Roadmap'));
  assert.ok(tokens.some((t) => t.kind === 'bold' && t.text === 'bold'));
  assert.ok(tokens.some((t) => t.kind === 'code' && t.text === 'code'));
  assert.ok(tokens.some((t) => t.kind === 'link' && t.url === 'https://example.com'));
  // Evil javascript: link must NOT produce a clickable link token
  assert.equal(
    tokens.some((t) => t.kind === 'link' && t.url.includes('javascript:')),
    false
  );
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeUrl('https://notion.so'), true);
});
