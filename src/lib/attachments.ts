import type {
  AttachmentCategory,
  AttachmentTargetType,
  PostAttachmentRecord,
} from '../types/notion';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  'exe',
  'dll',
  'com',
  'bat',
  'cmd',
  'msi',
  'scr',
  'vbs',
  'vbe',
  'pif',
  'cpl',
  'hta',
  'jar',
  'app',
  'dmg',
  'pkg',
]);

const SAFE_TEXT_EXTENSIONS = new Set([
  'txt',
  'log',
  'err',
  'out',
  'trace',
  'stack',
  'md',
  'markdown',
  'json',
  'jsonl',
  'ndjson',
  'csv',
  'tsv',
  'diff',
  'patch',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'cfg',
  'xml',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'rb',
  'php',
  'sql',
  'css',
  'scss',
  'sh',
  'env',
  'har',
]);

// Explicitly exclude image/svg+xml so untrusted SVG scripts can never render inline
const SAFE_RASTER_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const SAFE_TEXT_MIME_PREFIXES = ['text/'];
const SAFE_TEXT_MIMES = new Set([
  'application/json',
  'application/ld+json',
  'application/x-ndjson',
  'application/xml',
  'text/xml',
  'application/yaml',
  'application/x-yaml',
  'application/javascript',
  'application/typescript',
  'application/sql',
]);

export function getFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/**
 * Strips directory traversal segments, NUL/control bytes, header-breaking quotes/CRLF,
 * and caps filename length safely for both UI display and Content-Disposition headers.
 */
export function sanitizeAttachmentFileName(rawName: string): string {
  const normalized = String(rawName ?? '')
    .replace(/[\r\n\0]/g, '')
    .replace(/[\\/]+/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/["';<>|:*?]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();

  const cleaned = normalized.replace(/^[._\s]+/, '').slice(0, 160).trim();
  return cleaned || 'attachment.bin';
}

export function normalizeMimeType(rawMime: string | undefined, fileName: string): string {
  const cleaned = String(rawMime ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  // Never allow executable HTML/SVG types to pass through as active inline types
  if (cleaned === 'text/html' || cleaned === 'application/xhtml+xml' || cleaned === 'image/svg+xml') {
    return 'text/plain';
  }
  if (cleaned && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(cleaned)) {
    return cleaned;
  }

  const ext = getFileExtension(fileName);
  if (ext === 'json' || ext === 'har') return 'application/json';
  if (ext === 'md' || ext === 'markdown') return 'text/markdown';
  if (ext === 'csv') return 'text/csv';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'pdf') return 'application/pdf';
  if (SAFE_TEXT_EXTENSIONS.has(ext)) return 'text/plain';
  return 'application/octet-stream';
}

export function inferAttachmentCategory(
  fileName: string,
  mimeType: string,
  explicitCategory?: string
): AttachmentCategory {
  const valid: AttachmentCategory[] = [
    'error_report',
    'log',
    'diff',
    'screenshot',
    'data',
    'file',
  ];
  if (explicitCategory && valid.includes(explicitCategory as AttachmentCategory)) {
    return explicitCategory as AttachmentCategory;
  }

  const lower = fileName.toLowerCase();
  const ext = getFileExtension(lower);

  if (
    lower.includes('error') ||
    lower.includes('crash') ||
    lower.includes('exception') ||
    lower.includes('stacktrace') ||
    lower.includes('failure') ||
    ext === 'err' ||
    ext === 'stack' ||
    ext === 'trace'
  ) {
    return 'error_report';
  }
  if (ext === 'log' || ext === 'out' || lower.includes('console')) {
    return 'log';
  }
  if (ext === 'diff' || ext === 'patch') {
    return 'diff';
  }
  if (SAFE_RASTER_IMAGE_MIMES.has(mimeType.toLowerCase())) {
    return 'screenshot';
  }
  if (ext === 'json' || ext === 'csv' || ext === 'tsv' || ext === 'har' || ext === 'yaml' || ext === 'yml') {
    return 'data';
  }
  return 'file';
}

export function getAttachmentPreviewKind(
  fileName: string,
  mimeType: string
): 'text' | 'image' | 'none' {
  const lowerMime = String(mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (lowerMime === 'image/svg+xml' || lowerMime === 'text/html' || lowerMime === 'application/xhtml+xml') {
    return 'text';
  }
  if (SAFE_RASTER_IMAGE_MIMES.has(lowerMime)) {
    return 'image';
  }
  const ext = getFileExtension(fileName);
  if (ext === 'svg' || ext === 'html' || ext === 'htm') {
    return 'text';
  }
  if (SAFE_TEXT_EXTENSIONS.has(ext)) {
    return 'text';
  }
  if (
    SAFE_TEXT_MIMES.has(lowerMime) ||
    SAFE_TEXT_MIME_PREFIXES.some((prefix) => lowerMime.startsWith(prefix))
  ) {
    return 'text';
  }
  return 'none';
}

export function estimateBase64ByteLength(base64: string): number {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) return 0;
  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function isValidBase64(value: string): boolean {
  const cleaned = value.replace(/\s+/g, '');
  if (cleaned.length === 0) return true;
  if (cleaned.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(cleaned);
}

export function validateAttachmentInput(input: {
  targetType: string;
  targetId: string;
  fileName: string;
  mimeType?: string;
  contentBase64?: string;
  textContent?: string;
  category?: string;
}):
  | {
      ok: true;
      targetType: AttachmentTargetType;
      targetId: string;
      fileName: string;
      mimeType: string;
      category: AttachmentCategory;
      sizeBytes: number;
      contentBase64: string;
    }
  | { ok: false; error: string } {
  const validTargets: AttachmentTargetType[] = ['thread', 'message', 'page'];
  if (!validTargets.includes(input.targetType as AttachmentTargetType)) {
    return { ok: false, error: 'Invalid attachment target type. Must be thread, message, or page.' };
  }
  const targetId = String(input.targetId ?? '').trim();
  if (!targetId || targetId.length > 128) {
    return { ok: false, error: 'A valid targetId is required.' };
  }

  const fileName = sanitizeAttachmentFileName(input.fileName);
  const ext = getFileExtension(fileName);
  if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Executable file type (.${ext}) is blocked for workspace security.`,
    };
  }

  let contentBase64 = '';
  if (typeof input.contentBase64 === 'string' && input.contentBase64.length > 0) {
    const cleaned = input.contentBase64.replace(/\s+/g, '');
    if (!isValidBase64(cleaned)) {
      return { ok: false, error: 'Attachment contentBase64 is malformed.' };
    }
    contentBase64 = cleaned;
  } else if (typeof input.textContent === 'string') {
    contentBase64 = encodeUtf8ToBase64(input.textContent);
  } else {
    return { ok: false, error: 'Attachment requires either contentBase64 or textContent.' };
  }

  const sizeBytes = estimateBase64ByteLength(contentBase64);
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      error: `Attachment exceeds maximum allowed size of ${formatFileSize(MAX_ATTACHMENT_BYTES)}.`,
    };
  }

  const mimeType = normalizeMimeType(input.mimeType, fileName);
  const category = inferAttachmentCategory(fileName, mimeType, input.category);

  return {
    ok: true,
    targetType: input.targetType as AttachmentTargetType,
    targetId,
    fileName,
    mimeType,
    category,
    sizeBytes,
    contentBase64,
  };
}

export function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64Pure(bytes);
}

export function decodeBase64ToBytesPure(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(cleaned, 'base64'));
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Pure(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeBase64ToText(base64: string, maxChars = 120_000): {
  text: string;
  truncated: boolean;
} {
  const bytes = decodeBase64ToBytesPure(base64);
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (decoded.length > maxChars) {
    return { text: decoded.slice(0, maxChars), truncated: true };
  }
  return { text: decoded, truncated: false };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Merges server-confirmed attachments with locally cached/queued offline attachments.
 * Deduplicates by server ID or clientTempId so offline items transition seamlessly to synced.
 */
export function mergeServerAndLocalAttachments(
  serverItems: PostAttachmentRecord[],
  localItems: PostAttachmentRecord[]
): PostAttachmentRecord[] {
  const byKey = new Map<string, PostAttachmentRecord>();
  const syncedTempIds = new Set<string>();

  for (const item of serverItems) {
    byKey.set(item.id, { ...item, syncState: 'synced' });
    if (item.clientTempId) {
      syncedTempIds.add(item.clientTempId);
    }
  }

  for (const local of localItems) {
    if (local.syncState === 'synced' && byKey.has(local.id)) {
      const existing = byKey.get(local.id)!;
      byKey.set(local.id, { ...existing, cachedOffline: true });
      continue;
    }
    if (local.clientTempId && syncedTempIds.has(local.clientTempId)) {
      // Mark matching server item as cached offline too
      for (const [key, val] of byKey.entries()) {
        if (val.clientTempId === local.clientTempId) {
          byKey.set(key, { ...val, cachedOffline: true });
        }
      }
      continue;
    }
    if (!byKey.has(local.id)) {
      byKey.set(local.id, { ...local, cachedOffline: true });
    }
  }

  return Array.from(byKey.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}
