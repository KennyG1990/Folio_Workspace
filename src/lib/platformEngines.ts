import crypto from 'node:crypto';
export * from './platformClientUtils';

// ---------------------------------------------------------------------------
// GitHub Webhook HMAC-SHA256 Verification (Node.js server timing-safe)
// ---------------------------------------------------------------------------
export function computeGitHubHmacSignature(rawBody: string, secret: string): string {
  const digest = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

export function verifyGitHubHmacSignature(
  rawBody: string,
  signatureHeader: string | undefined | null,
  secret: string | undefined | null
): boolean {
  if (!signatureHeader || !secret || !secret.trim()) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expected = computeGitHubHmacSignature(rawBody, secret);
  const providedBuf = Buffer.from(signatureHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
