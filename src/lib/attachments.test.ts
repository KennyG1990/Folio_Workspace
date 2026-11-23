import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ATTACHMENT_BYTES,
  decodeBase64ToText,
  encodeUtf8ToBase64,
  formatFileSize,
  getAttachmentPreviewKind,
  inferAttachmentCategory,
  mergeServerAndLocalAttachments,
  sanitizeAttachmentFileName,
  validateAttachmentInput,
} from './attachments';
import type { PostAttachmentRecord } from '../types/notion';

test('sanitizeAttachmentFileName strips path traversal, CRLF header injection, and control chars', () => {
  assert.equal(
    sanitizeAttachmentFileName('../../etc/passwd'),
    'etc_passwd'
  );
  assert.equal(
    sanitizeAttachmentFileName('crash-report.log\r\nX-Injected: evil'),
    'crash-report.logX-Injected_ evil'
  );
  assert.equal(
    sanitizeAttachmentFileName('   ...///   '),
    'attachment.bin'
  );
});

test('validateAttachmentInput accepts agent text error reports and rejects blocked executables & oversized payloads', () => {
  const ok = validateAttachmentInput({
    targetType: 'thread',
    targetId: 'thr_123',
    fileName: 'build-error-report.log',
    textContent: 'TypeError: Cannot read properties of undefined\n  at server.ts:1020',
    category: 'error_report',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.category, 'error_report');
    assert.equal(ok.mimeType, 'text/plain');
    assert.equal(decodeBase64ToText(ok.contentBase64).text.includes('TypeError'), true);
  }

  const exeBlocked = validateAttachmentInput({
    targetType: 'page',
    targetId: 'page_1',
    fileName: 'payload.exe',
    contentBase64: encodeUtf8ToBase64('MZ'),
  });
  assert.equal(exeBlocked.ok, false);

  const hugeBase64 = 'A'.repeat(Math.ceil(((MAX_ATTACHMENT_BYTES + 1024) * 4) / 3 / 4) * 4);
  const tooLarge = validateAttachmentInput({
    targetType: 'thread',
    targetId: 'thr_123',
    fileName: 'huge.log',
    contentBase64: hugeBase64,
  });
  assert.equal(tooLarge.ok, false);

  const badTarget = validateAttachmentInput({
    targetType: 'unknown',
    targetId: 'x',
    fileName: 'a.txt',
    textContent: 'hi',
  });
  assert.equal(badTarget.ok, false);
});

test('getAttachmentPreviewKind prevents SVG/HTML live rendering and categorizes safe raster images and logs', () => {
  assert.equal(getAttachmentPreviewKind('xss.svg', 'image/svg+xml'), 'text');
  assert.equal(getAttachmentPreviewKind('report.html', 'text/html'), 'text');
  assert.equal(getAttachmentPreviewKind('screenshot.png', 'image/png'), 'image');
  assert.equal(getAttachmentPreviewKind('stacktrace.log', 'text/plain'), 'text');
  assert.equal(getAttachmentPreviewKind('archive.zip', 'application/zip'), 'none');
  assert.equal(inferAttachmentCategory('worker-crash-dump.txt', 'text/plain'), 'error_report');
  assert.equal(inferAttachmentCategory('fix.patch', 'text/plain'), 'diff');
  assert.equal(formatFileSize(1536), '1.5 KB');
});

test('mergeServerAndLocalAttachments deduplicates synced temp IDs and preserves offline pending files', () => {
  const serverItem: PostAttachmentRecord = {
    id: 'srv_1',
    clientTempId: 'local_1',
    targetType: 'thread',
    targetId: 'thr_1',
    fileName: 'error-report.json',
    mimeType: 'application/json',
    sizeBytes: 240,
    sha256: 'abc',
    category: 'error_report',
    description: 'Crash dump',
    uploadedBy: 'codex-swe',
    uploaderType: 'agent',
    createdAt: '2026-11-23T10:00:00.000Z',
    syncState: 'synced',
  };

  const localDuplicate: PostAttachmentRecord = {
    ...serverItem,
    id: 'local_1',
    syncState: 'pending_upload',
  };

  const localOfflineOnly: PostAttachmentRecord = {
    id: 'local_2',
    clientTempId: 'local_2',
    targetType: 'thread',
    targetId: 'thr_1',
    fileName: 'offline-notes.md',
    mimeType: 'text/markdown',
    sizeBytes: 120,
    sha256: 'def',
    category: 'file',
    description: 'Attached while offline',
    uploadedBy: 'workspace-user',
    uploaderType: 'user',
    createdAt: '2026-11-23T10:05:00.000Z',
    syncState: 'pending_upload',
  };

  const merged = mergeServerAndLocalAttachments([serverItem], [localDuplicate, localOfflineOnly]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'local_2');
  assert.equal(merged[0].syncState, 'pending_upload');
  assert.equal(merged[1].id, 'srv_1');
  assert.equal(merged[1].syncState, 'synced');
  assert.equal(merged[1].cachedOffline, true);
});
