import crypto from 'node:crypto';
import type { ExternalDbPublicKey, ExternalDbSecurityMode } from '../types/notion';

const OPENSSH_ED25519_TYPE = Buffer.from('ssh-ed25519', 'ascii');

function writeSshString(buf: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(buf.length, 0);
  return Buffer.concat([len, buf]);
}

/**
 * Extracts the raw 32-byte Ed25519 public key from SPKI DER and builds an OpenSSH
 * `ssh-ed25519 AAAA...` line plus standard `SHA256:...` fingerprint.
 */
export function formatEd25519SshKeyAndFingerprint(
  publicKeyPem: string,
  label = 'folio-extdb'
): { sshPublicKey: string; fingerprint: string } {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  if (keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error('Public key must be an Ed25519 key.');
  }
  const spkiDer = keyObj.export({ type: 'spki', format: 'der' }) as Buffer;
  // Ed25519 SPKI DER ends with the raw 32-byte public key
  const rawPub = spkiDer.subarray(spkiDer.length - 32);
  const sshBlob = Buffer.concat([writeSshString(OPENSSH_ED25519_TYPE), writeSshString(rawPub)]);
  const safeLabel = label.replace(/[^a-zA-Z0-9._@-]/g, '_').slice(0, 48) || 'folio-extdb';
  const sshPublicKey = `ssh-ed25519 ${sshBlob.toString('base64')} ${safeLabel}`;
  const fingerprint = `SHA256:${crypto
    .createHash('sha256')
    .update(sshBlob)
    .digest('base64')
    .replace(/=+$/, '')}`;
  return { sshPublicKey, fingerprint };
}

/**
 * Converts a standard `ssh-ed25519 AAAA... comment` OpenSSH public key into SPKI PEM.
 */
export function parseOpenSshEd25519ToPem(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith('-----BEGIN PUBLIC KEY-----')) {
    const keyObj = crypto.createPublicKey(trimmed);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error('Only Ed25519 public keys are supported.');
    }
    return keyObj.export({ type: 'spki', format: 'pem' }).toString();
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length < 2 || parts[0] !== 'ssh-ed25519') {
    throw new Error('Provide a valid Ed25519 PEM or OpenSSH "ssh-ed25519 AAAA..." public key.');
  }
  const blob = Buffer.from(parts[1], 'base64');
  if (blob.length < 4 + 11 + 4 + 32) {
    throw new Error('Invalid ssh-ed25519 key blob length.');
  }
  const typeLen = blob.readUInt32BE(0);
  const keyType = blob.subarray(4, 4 + typeLen).toString('ascii');
  if (keyType !== 'ssh-ed25519') {
    throw new Error('Unexpected SSH key type; expected ssh-ed25519.');
  }
  const pubOffset = 4 + typeLen;
  const pubLen = blob.readUInt32BE(pubOffset);
  if (pubLen !== 32 || blob.length < pubOffset + 4 + 32) {
    throw new Error('Invalid Ed25519 public key payload.');
  }
  const rawPub = blob.subarray(pubOffset + 4, pubOffset + 4 + 32);
  // RFC 8410 SPKI prefix for Ed25519 (12 bytes) + 32 raw bytes
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  const spkiDer = Buffer.concat([spkiPrefix, rawPub]);
  const keyObj = crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
  return keyObj.export({ type: 'spki', format: 'pem' }).toString();
}

export function generateEd25519KeyPair(
  label: string,
  scopes: Array<'read' | 'write' | 'admin'> = ['read', 'write']
): {
  publicKeyRecord: ExternalDbPublicKey;
  privateKeyPem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const { sshPublicKey, fingerprint } = formatEd25519SshKeyAndFingerprint(publicKey, label);
  const id = `edk_${crypto.randomBytes(6).toString('hex')}`;
  return {
    publicKeyRecord: {
      id,
      label: label.trim().slice(0, 64) || 'Game Server Key',
      algorithm: 'ed25519',
      publicKeyPem: publicKey,
      sshPublicKey,
      fingerprint,
      scopes,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    },
    privateKeyPem: privateKey,
  };
}

export function buildCanonicalSignedMessage(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodyRaw: string;
}): Buffer {
  const bodyHash = crypto.createHash('sha256').update(params.bodyRaw || '', 'utf8').digest('hex');
  const canonical = [
    params.method.toUpperCase(),
    params.path,
    params.timestamp,
    params.nonce,
    bodyHash,
  ].join('\n');
  return Buffer.from(canonical, 'utf8');
}

export function signExternalDbRequest(params: {
  privateKeyPem: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  bodyRaw: string;
}): string {
  const canonical = buildCanonicalSignedMessage(params);
  return crypto.sign(null, canonical, params.privateKeyPem).toString('base64');
}

export function normalizeClientIp(rawIp: string): string {
  const first = (rawIp || '').split(',')[0].trim();
  if (first.startsWith('::ffff:')) {
    return first.slice(7);
  }
  return first || '127.0.0.1';
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const oct = Number(part);
    if (oct < 0 || oct > 255) return null;
    num = (num << 8) | oct;
  }
  return num >>> 0;
}

export function ipMatchesAllowlist(rawClientIp: string, allowlist: string[]): boolean {
  if (!allowlist || allowlist.length === 0) return true;
  const clientIp = normalizeClientIp(rawClientIp);

  for (const rawRule of allowlist) {
    const rule = rawRule.trim();
    if (!rule) continue;
    if (rule === '*') return true;
    if (rule === 'localhost' && (clientIp === '127.0.0.1' || clientIp === '::1')) return true;
    if (rule === clientIp) return true;
    if (rule.includes('/')) {
      const [cidrBase, bitsRaw] = rule.split('/');
      const bits = Number(bitsRaw);
      const clientInt = ipv4ToInt(clientIp);
      const baseInt = ipv4ToInt(cidrBase);
      if (clientInt !== null && baseInt !== null && Number.isInteger(bits) && bits >= 0 && bits <= 32) {
        const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
        if ((clientInt & mask) === (baseInt & mask)) return true;
      }
    }
  }
  return false;
}

export interface SignedRequestVerificationResult {
  ok: boolean;
  statusCode: number;
  reason: string;
  keyLabel?: string;
  keyId?: string;
}

export class NonceReplayCache {
  private entries = new Map<string, number>();

  hasOrRecord(cacheKey: string, ttlMs: number, nowMs = Date.now()): boolean {
    // Prune expired entries opportunistically
    if (this.entries.size > 4000) {
      for (const [k, exp] of this.entries.entries()) {
        if (exp <= nowMs) this.entries.delete(k);
      }
    }
    const existingExp = this.entries.get(cacheKey);
    if (existingExp && existingExp > nowMs) {
      return true; // Replay detected!
    }
    this.entries.set(cacheKey, nowMs + ttlMs);
    return false;
  }
}

export function verifyExternalDbSignedRequest(params: {
  securityMode: ExternalDbSecurityMode;
  allowedPublicKeys: ExternalDbPublicKey[];
  ipAllowlist: string[];
  requireTimestampWindowSec: number;
  requiredScope: 'read' | 'write' | 'admin';
  clientIp: string;
  method: string;
  path: string;
  bodyRaw: string;
  headers: {
    keyId?: string;
    timestamp?: string;
    nonce?: string;
    signature?: string;
  };
  replayCache: NonceReplayCache;
  nowMs?: number;
}): SignedRequestVerificationResult {
  const nowMs = params.nowMs ?? Date.now();
  const normalizedIp = normalizeClientIp(params.clientIp);

  // 1. SSH Tunnel Only strictly enforces loopback + Ed25519 key
  if (params.securityMode === 'ssh_tunnel_only') {
    if (normalizedIp !== '127.0.0.1' && normalizedIp !== '::1') {
      return {
        ok: false,
        statusCode: 403,
        reason: `SSH-Tunnel-Only mode blocked non-loopback IP (${normalizedIp}). Connect via ssh -L tunnel.`,
      };
    }
  }

  // 2. IP Allowlist check
  if (!ipMatchesAllowlist(normalizedIp, params.ipAllowlist)) {
    return {
      ok: false,
      statusCode: 403,
      reason: `Client IP ${normalizedIp} is not in this database's IP allowlist.`,
    };
  }

  // 3. Require signature headers
  const keyId = (params.headers.keyId || '').trim();
  const timestamp = (params.headers.timestamp || '').trim();
  const nonce = (params.headers.nonce || '').trim();
  const signature = (params.headers.signature || '').trim();

  if (!keyId || !timestamp || !nonce || !signature) {
    return {
      ok: false,
      statusCode: 401,
      reason:
        'Missing required cryptographic headers (X-Folio-Key-Id, X-Folio-Timestamp, X-Folio-Nonce, X-Folio-Signature).',
    };
  }

  if (nonce.length < 12 || nonce.length > 128) {
    return {
      ok: false,
      statusCode: 401,
      reason: 'Invalid X-Folio-Nonce length (must be 12-128 chars).',
    };
  }

  // 4. Timestamp freshness window (prevents stale replay)
  const tsSec = Number(timestamp);
  const windowSec = Math.max(30, Math.min(3600, params.requireTimestampWindowSec || 300));
  if (!Number.isFinite(tsSec) || Math.abs(Math.floor(nowMs / 1000) - tsSec) > windowSec) {
    return {
      ok: false,
      statusCode: 401,
      reason: `Request timestamp outside allowed ±${windowSec}s anti-replay window.`,
    };
  }

  // 5. Find registered Ed25519 public key
  const keyRec = params.allowedPublicKeys.find((k) => k.id === keyId);
  if (!keyRec) {
    return {
      ok: false,
      statusCode: 401,
      reason: `Unknown or revoked signing key "${keyId}".`,
    };
  }

  // 6. Scope check
  if (!keyRec.scopes.includes(params.requiredScope) && !keyRec.scopes.includes('admin')) {
    return {
      ok: false,
      statusCode: 403,
      reason: `Key "${keyRec.label}" lacks required "${params.requiredScope}" scope.`,
      keyLabel: keyRec.label,
      keyId: keyRec.id,
    };
  }

  // 7. Cryptographic Ed25519 signature verification
  try {
    const canonical = buildCanonicalSignedMessage({
      method: params.method,
      path: params.path,
      timestamp,
      nonce,
      bodyRaw: params.bodyRaw,
    });
    const sigBuf = Buffer.from(signature, 'base64');
    const valid = crypto.verify(null, canonical, keyRec.publicKeyPem, sigBuf);
    if (!valid) {
      return {
        ok: false,
        statusCode: 401,
        reason: 'Ed25519 signature verification failed (body tampered or wrong private key).',
        keyLabel: keyRec.label,
        keyId: keyRec.id,
      };
    }
  } catch {
    return {
      ok: false,
      statusCode: 401,
      reason: 'Malformed Ed25519 signature or public key.',
      keyLabel: keyRec.label,
      keyId: keyRec.id,
    };
  }

  // 8. Nonce anti-replay check (only recorded after valid signature so unauthenticated junk cannot fill cache)
  const replayKey = `${keyRec.id}:${nonce}`;
  if (params.replayCache.hasOrRecord(replayKey, windowSec * 1000, nowMs)) {
    return {
      ok: false,
      statusCode: 401,
      reason: 'Replay attack detected: X-Folio-Nonce was already used within the freshness window.',
      keyLabel: keyRec.label,
      keyId: keyRec.id,
    };
  }

  return {
    ok: true,
    statusCode: 200,
    reason: `Verified Ed25519 signature (${keyRec.fingerprint.slice(0, 18)}…)`,
    keyLabel: keyRec.label,
    keyId: keyRec.id,
  };
}
