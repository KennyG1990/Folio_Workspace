import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStorageItems,
  computeStorageSummary,
  formatStorageBytes,
  validatePruneSelection,
} from './storageFileManager';

test('formatStorageBytes formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatStorageBytes(0), '0 B');
  assert.equal(formatStorageBytes(512), '512 B');
  assert.equal(formatStorageBytes(32768), '32.0 KB');
  assert.equal(formatStorageBytes(150 * 1024), '150 KB');
  assert.equal(formatStorageBytes(2.5 * 1024 * 1024), '2.50 MB');
});

test('classifyStorageItems detects orphaned attachments, large files, duplicates, and protects live E2EE pages', () => {
  const items = classifyStorageItems({
    largeThresholdBytes: 32 * 1024,
    liveThreadIds: ['thread_live_1'],
    liveMessageIds: ['msg_live_1'],
    // Includes a private E2EE page ID (page_private_vault) AND an indexed page ID
    livePageIds: ['page_private_vault', 'page_welcome'],
    attachments: [
      {
        id: 'att_orphan',
        targetType: 'thread',
        targetId: 'thread_deleted_999',
        fileName: 'stale-crash-dump.log',
        mimeType: 'text/plain',
        sizeBytes: 12_400,
        sha256: 'hash_orphan_1',
        category: 'error_report',
        uploadedBy: 'codex-swe',
        createdAt: '2026-11-20T10:00:00.000Z',
      },
      {
        id: 'att_private_page',
        targetType: 'page',
        targetId: 'page_private_vault',
        fileName: 'recovery-notes.txt',
        mimeType: 'text/plain',
        sizeBytes: 4_200,
        sha256: 'hash_private_1',
        category: 'file',
        uploadedBy: 'workspace-user',
        createdAt: '2026-11-21T10:00:00.000Z',
      },
      {
        id: 'att_large',
        targetType: 'thread',
        targetId: 'thread_live_1',
        fileName: 'heap-profile.json',
        mimeType: 'application/json',
        sizeBytes: 64 * 1024,
        sha256: 'hash_large_1',
        category: 'data',
        uploadedBy: 'claude-architect',
        createdAt: '2026-11-21T11:00:00.000Z',
      },
      {
        id: 'att_dup',
        targetType: 'message',
        targetId: 'msg_live_1',
        fileName: 'heap-profile-copy.json',
        mimeType: 'application/json',
        sizeBytes: 64 * 1024,
        sha256: 'hash_large_1', // duplicate of att_large
        category: 'data',
        uploadedBy: 'codex-swe',
        createdAt: '2026-11-21T12:00:00.000Z',
      },
    ],
    encryptedRecords: [
      {
        id: 'enc_tombstone_1',
        entityType: 'page',
        entityId: 'page_old_trash',
        ciphertext: 'x'.repeat(8000),
        deleted: true,
        updatedAt: '2026-11-18T08:00:00.000Z',
      },
      {
        id: 'enc_live_large',
        entityType: 'page',
        entityId: 'page_private_vault',
        ciphertext: 'y'.repeat(45_000),
        deleted: false,
        updatedAt: '2026-11-22T09:00:00.000Z',
      },
    ],
  });

  const orphan = items.find((i) => i.id === 'att_orphan');
  assert.ok(orphan);
  assert.equal(orphan.status, 'orphaned');
  assert.equal(orphan.prunable, true);

  // Critical edge case: private E2EE page attachment MUST NOT be flagged orphaned
  const priv = items.find((i) => i.id === 'att_private_page');
  assert.ok(priv);
  assert.equal(priv.status, 'active');
  assert.deepEqual(priv.flags, []);

  const large = items.find((i) => i.id === 'att_large');
  assert.ok(large);
  assert.equal(large.status, 'large');
  assert.ok(large.flags.includes('large'));

  const dup = items.find((i) => i.id === 'att_dup');
  assert.ok(dup);
  assert.equal(dup.status, 'duplicate');
  assert.ok(dup.flags.includes('duplicate'));
  assert.ok(dup.flags.includes('large'));

  const liveEnc = items.find((i) => i.id === 'enc_live_large');
  assert.ok(liveEnc);
  assert.equal(liveEnc.itemType, 'encrypted_live');
  assert.equal(liveEnc.prunable, false);

  const summary = computeStorageSummary(items, 32 * 1024);
  assert.equal(summary.orphanedCount, 1);
  assert.equal(summary.orphanedBytes, 12_400);
  assert.equal(summary.duplicateCount, 1);
  assert.equal(summary.tombstoneCount, 1);
  assert.equal(summary.largeCount, 3); // att_large + att_dup + enc_live_large

  // Defense-in-depth pruning validation rejects live encrypted pages
  const validation = validatePruneSelection(
    [
      { id: 'att_orphan', itemType: 'attachment' },
      { id: 'enc_tombstone_1', itemType: 'encrypted_tombstone' },
      { id: 'enc_live_large', itemType: 'encrypted_live' },
    ],
    items
  );
  assert.deepEqual(validation.attachmentIds, ['att_orphan']);
  assert.deepEqual(validation.encryptedTombstoneIds, ['enc_tombstone_1']);
  assert.equal(validation.rejected.length, 1);
  assert.equal(validation.rejected[0].id, 'enc_live_large');
  assert.equal(validation.estimatedBytesReclaimed, 12_400 + 8000);
});
