/**
 * End-to-End Encryption (E2EE) Engine using Web Crypto API (AES-256-GCM + PBKDF2-SHA256).
 * Compatible with both browser SubtleCrypto and Node.js 22+ globalThis.crypto.subtle.
 */

const PBKDF2_ITERATIONS = 210_000;
const AES_KEY_LENGTH = 256;
const IV_LENGTH_BYTES = 12;

function getSubtle(): SubtleCrypto {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto SubtleCrypto API is unavailable in this environment.');
  }
  return globalThis.crypto.subtle;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function generateSaltBase64(): string {
  return bytesToBase64(randomBytes(16));
}

export function formatRecoveryKey(rawKeyBytes: Uint8Array): string {
  const hex = Array.from(rawKeyBytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  const groups = hex.match(/.{1,4}/g) ?? [];
  return `FOLIO-${groups.join('-')}`;
}

export function parseRecoveryKey(recoveryKey: string): Uint8Array {
  const cleaned = recoveryKey
    .trim()
    .toUpperCase()
    .replace(/^FOLIO-/, '')
    .replace(/[^0-9A-F]/g, '');
  if (cleaned.length !== 64) {
    throw new Error('Invalid recovery key format. Expected a 256-bit FOLIO recovery key.');
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function importRawAesKey(rawKeyBytes: Uint8Array): Promise<CryptoKey> {
  if (rawKeyBytes.byteLength !== 32) {
    throw new Error('AES-256 key must be exactly 32 bytes.');
  }
  const keyBuffer = new Uint8Array(rawKeyBytes).buffer;
  return getSubtle().importKey(
    'raw',
    keyBuffer,
    { name: 'AES-GCM', length: AES_KEY_LENGTH },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function generateVaultKey(): Promise<{
  key: CryptoKey;
  rawBytes: Uint8Array;
  recoveryKey: string;
  fingerprint: string;
}> {
  const rawBytes = randomBytes(32);
  const key = await importRawAesKey(rawBytes);
  const recoveryKey = formatRecoveryKey(rawBytes);
  const fingerprint = await computeKeyFingerprint(rawBytes);
  return { key, rawBytes, recoveryKey, fingerprint };
}

export async function deriveKeyFromPassphrase(
  passphrase: string,
  saltBase64: string
): Promise<{
  key: CryptoKey;
  rawBytes: Uint8Array;
  recoveryKey: string;
  fingerprint: string;
}> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const saltBytes = base64ToBytes(saltBase64);
  const saltBuffer = new Uint8Array(saltBytes).buffer;
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    AES_KEY_LENGTH
  );

  const rawBytes = new Uint8Array(derivedBits);
  const key = await importRawAesKey(rawBytes);
  const recoveryKey = formatRecoveryKey(rawBytes);
  const fingerprint = await computeKeyFingerprint(rawBytes);
  return { key, rawBytes, recoveryKey, fingerprint };
}

export async function computeKeyFingerprint(rawKeyBytes: Uint8Array): Promise<string> {
  const keyBuffer = new Uint8Array(rawKeyBytes).buffer;
  const hashBuffer = await getSubtle().digest('SHA-256', keyBuffer);
  const hashBytes = new Uint8Array(hashBuffer).slice(0, 8);
  return Array.from(hashBytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

export async function encryptJson(
  key: CryptoKey,
  payload: unknown
): Promise<{ iv: string; ciphertext: string }> {
  const subtle = getSubtle();
  const ivBytes = randomBytes(IV_LENGTH_BYTES);
  const ivBuffer = new Uint8Array(ivBytes).buffer;
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv: ivBuffer },
    key,
    plaintext
  );
  return {
    iv: bytesToBase64(ivBytes),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

export async function decryptJson<T>(
  key: CryptoKey,
  ivBase64: string,
  ciphertextBase64: string
): Promise<T> {
  const subtle = getSubtle();
  const ivBytes = base64ToBytes(ivBase64);
  const cipherBytes = base64ToBytes(ciphertextBase64);
  const ivBuffer = new Uint8Array(ivBytes).buffer;
  const cipherBuffer = new Uint8Array(cipherBytes).buffer;

  const decryptedBuffer = await subtle.decrypt(
    { name: 'AES-GCM', iv: ivBuffer },
    key,
    cipherBuffer
  );
  const decoded = new TextDecoder().decode(decryptedBuffer);
  return JSON.parse(decoded) as T;
}

export const VAULT_VERIFIER_TOKEN = 'FOLIO_E2EE_VERIFIER_V1';

export async function createVaultVerifier(
  key: CryptoKey
): Promise<{ iv: string; ciphertext: string }> {
  return encryptJson(key, { token: VAULT_VERIFIER_TOKEN });
}

export async function verifyVaultKey(
  key: CryptoKey,
  verifierIv: string,
  verifierCipher: string
): Promise<boolean> {
  try {
    const result = await decryptJson<{ token?: string }>(key, verifierIv, verifierCipher);
    return result?.token === VAULT_VERIFIER_TOKEN;
  } catch {
    return false;
  }
}
