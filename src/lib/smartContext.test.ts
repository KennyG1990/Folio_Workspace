import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLocalSmartContext,
  parseAiSmartContextJson,
} from './smartContext';

test('computeLocalSmartContext infers todo, code, callout, and database blocks accurately', () => {
  const todoSuggestions = computeLocalSmartContext({
    currentBlockType: 'heading2',
    currentContent: 'Action Items for Launch',
  });
  assert.equal(todoSuggestions[0].blockType, 'todo');

  const sqlSuggestions = computeLocalSmartContext({
    currentBlockType: 'heading3',
    currentContent: 'SQL Query Example for Prisma',
  });
  assert.equal(sqlSuggestions[0].blockType, 'code');
  assert.equal(sqlSuggestions[0].language, 'sql');

  const securitySuggestions = computeLocalSmartContext({
    currentBlockType: 'paragraph',
    currentContent: 'Security warning: rotate keys before deployment',
  });
  assert.equal(securitySuggestions[0].blockType, 'callout');
  assert.equal(securitySuggestions[0].icon, '🔐');

  const roadmapSuggestions = computeLocalSmartContext({
    currentBlockType: 'heading2',
    currentContent: 'Q4 Sprint Roadmap & Tracker',
  });
  assert.equal(roadmapSuggestions[0].blockType, 'database');
});

test('parseAiSmartContextJson validates blockType allowlist and rejects malformed/unknown entries', () => {
  const raw = '```json\n{"suggestions":[{"blockType":"callout","label":"Risk Note","reason":"Important caveat","starterContent":"Verify token expiry","icon":"⚠️"},{"blockType":"script_injection","label":"Bad","reason":"Invalid"}]}\n```';
  const parsed = parseAiSmartContextJson(raw, 'gemini');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].blockType, 'callout');
  assert.equal(parsed[0].source, 'gemini');

  // Negative path: invalid JSON returns empty array safely
  assert.deepEqual(parseAiSmartContextJson('not json at all', 'gemini'), []);
});
