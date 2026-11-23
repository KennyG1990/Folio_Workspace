import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFolioPageFromNotebook,
  buildGroundedCitationAnswer,
  generateStudioArtifact,
  validateNotebookLmEnterpriseHost,
} from './notebookLm';

const SAMPLE_SOURCES = [
  {
    id: 'src_1',
    title: 'Zero-Knowledge E2EE Architecture',
    sourceType: 'folio_page',
    contentText:
      'Folio encrypts all private workspace pages client-side with AES-256-GCM before syncing ciphertext envelopes to SQLite. Recovery keys never leave the user browser.',
  },
  {
    id: 'src_2',
    title: 'Multi-Agent MCP Bridge Specification',
    sourceType: 'markdown',
    contentText:
      'Connected agents like Claude, Codex, and Antigravity authenticate with scoped Bearer tokens and can read exposed pages, post Agent Board handoffs, and generate NotebookLM Video Overviews.',
  },
];

test('validateNotebookLmEnterpriseHost allowlists official Google Discovery Engine hosts and rejects SSRF targets', () => {
  assert.equal(validateNotebookLmEnterpriseHost('discoveryengine.googleapis.com').valid, true);
  assert.equal(validateNotebookLmEnterpriseHost('https://us-discoveryengine.googleapis.com/v1').valid, true);
  assert.equal(validateNotebookLmEnterpriseHost('notebook.googleapis.com').valid, true);

  assert.equal(validateNotebookLmEnterpriseHost('127.0.0.1').valid, false);
  assert.equal(validateNotebookLmEnterpriseHost('169.254.169.254').valid, false);
  assert.equal(validateNotebookLmEnterpriseHost('evil.googleapis.com.attacker.io').valid, false);
  assert.equal(validateNotebookLmEnterpriseHost('localhost:3000').valid, false);
});

test('buildGroundedCitationAnswer ranks relevant sources and returns inline [Source N] citations', () => {
  const result = buildGroundedCitationAnswer(
    'How does AES-256-GCM encryption protect private workspace pages?',
    SAMPLE_SOURCES
  );
  assert.ok(result.citations.length >= 1);
  assert.equal(result.citations[0].sourceId, 'src_1');
  assert.ok(result.answerMarkdown.includes('[Source 1]'));
  assert.ok(result.answerMarkdown.includes('Zero-Knowledge E2EE Architecture'));
});

test('generateStudioArtifact produces structured Video Overview slides and Audio Overview segments', () => {
  const video = generateStudioArtifact(
    'video_overview',
    'Folio Security & Agent Ops',
    SAMPLE_SOURCES,
    'Highlight E2EE and MCP agents'
  );
  const slides = (video.structuredJson.slides as Array<{ slideNumber: number; title: string }>) ?? [];
  assert.ok(slides.length >= 4);
  assert.equal(slides[0].slideNumber, 1);
  assert.ok(video.contentMarkdown.includes('Video Overview'));

  const audio = generateStudioArtifact(
    'audio_overview',
    'Folio Security & Agent Ops',
    SAMPLE_SOURCES
  );
  const segments = (audio.structuredJson.segments as Array<{ speaker: string; text: string }>) ?? [];
  assert.ok(segments.length >= 5);
  assert.equal(segments[0].speaker, 'Host A');
  assert.equal(segments[1].speaker, 'Host B');
});

test('buildFolioPageFromNotebook builds structured Folio page markdown for board/page import', () => {
  const briefing = generateStudioArtifact('briefing_doc', 'Folio Architecture', SAMPLE_SOURCES);
  const exported = buildFolioPageFromNotebook('Folio Architecture', SAMPLE_SOURCES, {
    title: briefing.title,
    artifactType: 'briefing_doc',
    contentMarkdown: briefing.contentMarkdown,
  });
  assert.ok(exported.title.includes('Briefing Doc'));
  assert.ok(exported.markdown.includes('Imported from Folio NotebookLM Library'));
  assert.ok(exported.markdown.includes('Indexed Notebook Sources'));
});
