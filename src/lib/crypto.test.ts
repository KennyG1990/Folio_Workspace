import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVaultVerifier,
  decryptJson,
  deriveKeyFromPassphrase,
  encryptJson,
  generateSaltBase64,
  generateVaultKey,
  importRawAesKey,
  parseRecoveryKey,
  verifyVaultKey,
} from './crypto';

test('AES-256-GCM encrypt/decrypt round-trip preserves structured page payloads', async () => {
  const vault = await generateVaultKey();
  const payload = { id: 'page_1', title: 'Confidential Architecture', blocks: [{ content: 'Top secret' }] };

  const encrypted = await encryptJson(vault.key, payload);
  assert.ok(encrypted.ciphertext.length > 20);
  assert.ok(!encrypted.ciphertext.includes('Confidential'));

  const decrypted = await decryptJson<typeof payload>(vault.key, encrypted.iv, encrypted.ciphertext);
  assert.deepEqual(decrypted, payload);

  // Recovery key export & re-import decrypts the same payload on a second device
  const reimportedBytes = parseRecoveryKey(vault.recoveryKey);
  const secondDeviceKey = await importRawAesKey(reimportedBytes);
  const decryptedOnSecondDevice = await decryptJson<typeof payload>(
    secondDeviceKey,
    encrypted.iv,
    encrypted.ciphertext
  );
  assert.deepEqual(decryptedOnSecondDevice, payload);
});

test('PBKDF2 passphrase key derivation and verifier check work deterministically', async () => {
  const salt = generateSaltBase64();
  const k1 = await deriveKeyFromPassphrase('sovereign-vault-2026', salt);
  const k2 = await deriveKeyFromPassphrase('sovereign-vault-2026', salt);
  const wrong = await deriveKeyFromPassphrase('wrong-passphrase', salt);

  assert.equal(k1.fingerprint, k2.fingerprint);
  assert.notEqual(k1.fingerprint, wrong.fingerprint);

  const verifier = await createVaultVerifier(k1.key);
  assert.equal(await verifyVaultKey(k2.key, verifier.iv, verifier.ciphertext), true);
  assert.equal(await verifyVaultKey(wrong.key, verifier.iv, verifier.ciphertext), false);
});

test('Negative path: tampered ciphertext or wrong key is rejected by AES-GCM authentication tag', async () => {
  const v1 = await generateVaultKey();
  const v2 = await generateVaultKey();
  const encrypted = await encryptJson(v1.key, { secret: 'hello' });

  // Wrong key must reject
  await assert.rejects(() => decryptJson(v2.key, encrypted.iv, encrypted.ciphertext));

  // Tampered ciphertext must reject
  const tampered =
    encrypted.ciphertext.slice(0, -4) +
    (encrypted.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  await assert.rejects(() => decryptJson(v1.key, encrypted.iv, tampered));
});
