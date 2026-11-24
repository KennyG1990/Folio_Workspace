import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NotionPage } from '../types/notion';
import {
  canonicalPageSnapshotSource,
  computePageSnapshotSummary,
  diffPageMetadata,
  shouldTriggerAutoSnapshot,
  validateBackupBundleEnvelope,
} from './backupAndHistory';

function makePage(overrides: Partial<NotionPage> = {}): NotionPage {
  return {
    id: 'page_hist_1',
    title: 'Architecture Spec',
    icon: '📐',
    cover: null,
    parentId: null,
    pageType: 'page',
    canvasMode: 'document',
    isFavorite: false,
    isTrashed: false,
    isReadOnly: false,
    mcpExposed: false,
    tags: ['Architecture'],
    style: { font: 'sans', smallText: false, fullWidth: false },
    blocks: {
      b1: {
        id: 'b1',
        type: 'paragraph',
        content: 'Initial body',
        order: 'a0',
        hlc: '0001700000001-0000-devA',
      },
    },
    order: 'a0',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    hlc: '0001700000001-0000-devA',
    ...overrides,
  };
}

describe('backupAndHistory pure logic', () => {
  it('enforces deduplication and cooldown on automatic snapshots', () => {
    const first = shouldTriggerAutoSnapshot({
      lastSnapshotAt: null,
      lastContentHash: null,
      currentContentHash: 'hash_a',
      now: 100_000,
    });
    assert.equal(first.shouldSave, true);
    assert.equal(first.reason, 'initial_snapshot');

    const unchanged = shouldTriggerAutoSnapshot({
      lastSnapshotAt: 100_000,
      lastContentHash: 'hash_a',
      currentContentHash: 'hash_a',
      now: 200_000,
    });
    assert.equal(unchanged.shouldSave, false);
    assert.equal(unchanged.reason, 'unchanged');

    const cooldown = shouldTriggerAutoSnapshot({
      lastSnapshotAt: 100_000,
      lastContentHash: 'hash_a',
      currentContentHash: 'hash_b',
      now: 130_000,
      minIntervalMs: 60_000,
    });
    assert.equal(cooldown.shouldSave, false);
    assert.equal(cooldown.reason, 'cooldown_active');

    const elapsed = shouldTriggerAutoSnapshot({
      lastSnapshotAt: 100_000,
      lastContentHash: 'hash_a',
      currentContentHash: 'hash_b',
      now: 165_000,
      minIntervalMs: 60_000,
    });
    assert.equal(elapsed.shouldSave, true);
    assert.equal(elapsed.reason, 'interval_elapsed');
  });

  it('computes structural summary and metadata diffs without relying on markdown alone', () => {
    const before = makePage({ tags: ['Architecture'], canvasMode: 'document', isReadOnly: false });
    const after = makePage({
      title: 'Architecture Spec v2',
      tags: ['Architecture', 'Approved'],
      canvasMode: 'canvas',
      isReadOnly: true,
    });

    const summary = computePageSnapshotSummary(after);
    assert.equal(summary.blockCount, 1);
    assert.equal(summary.tagCount, 2);
    assert.equal(summary.canvasMode, 'canvas');
    assert.equal(summary.isReadOnly, true);

    const diffs = diffPageMetadata(before, after);
    assert.deepEqual(
      diffs.map((d) => d.field),
      ['Title', 'Tags', 'View mode', 'Read-only lock']
    );
  });

  it('canonicalPageSnapshotSource changes when spatial box or tags change, but ignores updatedAt/hlc noise', () => {
    const p1 = makePage({ updatedAt: 1000, hlc: '0001-0000-a' });
    const p2 = makePage({ updatedAt: 9999, hlc: '0002-0000-b' });
    assert.equal(canonicalPageSnapshotSource(p1), canonicalPageSnapshotSource(p2));

    const p3 = makePage({ tags: ['Architecture', 'Tagged'] });
    assert.notEqual(canonicalPageSnapshotSource(p1), canonicalPageSnapshotSource(p3));
  });

  it('validates encrypted backup bundle envelopes and rejects malformed/tampered inputs', () => {
    assert.equal(validateBackupBundleEnvelope(null).valid, false);
    assert.equal(validateBackupBundleEnvelope({ format: 'bad' }).valid, false);
    assert.equal(
      validateBackupBundleEnvelope({
        format: 'folio-encrypted-db-v2',
        sha256: 'short',
        cipher: { alg: 'AES-256-GCM', iv: 'aa', authTag: 'bb', ciphertext: 'cc' },
      }).valid,
      false
    );
    assert.equal(
      validateBackupBundleEnvelope({
        format: 'folio-encrypted-db-v2',
        sha256: 'a'.repeat(64),
        cipher: { alg: 'AES-256-GCM', iv: 'aa', authTag: 'bb', ciphertext: 'cc' },
      }).valid,
      true
    );
  });
});
