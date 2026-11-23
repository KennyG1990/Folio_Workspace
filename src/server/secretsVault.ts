import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import type { SecretScope, WorkspaceSecretRecord } from '../types/notion';
import { isValidSecretName, maskSecretHint } from '../lib/folioActions';

let cachedFallbackKey: Buffer | null = null;

function loadOrCreateLocalFallbackKey(): Buffer {
  if (cachedFallbackKey) return cachedFallbackKey;
  const keyFile = path.resolve(process.cwd(), 'prisma', '.folio-vault.key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedFallbackKey = Buffer.from(hex, 'hex');
        return cachedFallbackKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    cachedFallbackKey = generated;
    return generated;
  } catch {
    cachedFallbackKey = crypto.randomBytes(32);
    return cachedFallbackKey;
  }
}

function getMasterKey(): Buffer {
  const envSecret = process.env.FOLIO_SECRETS_KEY || process.env.FOLIO_ADMIN_SECRET;
  if (envSecret && envSecret.trim().length > 0) {
    return crypto.scryptSync(envSecret.trim(), 'folio-secrets-vault-v1', 32);
  }
  return loadOrCreateLocalFallbackKey();
}

export interface EncryptedBlob {
  encryptedValue: string;
  iv: string;
  authTag: string;
}

export function encryptSecretValue(plaintext: string): EncryptedBlob {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedValue: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptSecretValue(blob: EncryptedBlob): string | null {
  try {
    const key = getMasterKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(blob.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(blob.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.encryptedValue, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export async function listWorkspaceSecrets(
  prisma: PrismaClient,
  scope?: string,
  scopeId?: string
): Promise<WorkspaceSecretRecord[]> {
  const where: Record<string, string> = {};
  if (scope && scope !== 'all') where.scope = scope;
  if (scopeId && scopeId !== 'all') where.scopeId = scopeId;

  const rows = await prisma.workspaceSecret.findMany({
    where,
    orderBy: [{ scope: 'asc' }, { name: 'asc' }],
  });

  // Never return encryptedValue, iv, or authTag to the browser
  return rows.map((r) => ({
    id: r.id,
    scope: r.scope as SecretScope,
    scopeId: r.scopeId,
    name: r.name,
    description: r.description,
    maskedHint: r.maskedHint,
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function upsertWorkspaceSecret(
  prisma: PrismaClient,
  input: {
    scope: SecretScope;
    scopeId?: string;
    name: string;
    value: string;
    description?: string;
  }
): Promise<WorkspaceSecretRecord> {
  const normalizedName = input.name.trim().toUpperCase();
  if (!isValidSecretName(normalizedName)) {
    throw new Error(
      'Secret name must start with an uppercase letter and use only A-Z, 0-9, and underscores (2-64 chars).'
    );
  }
  if (!input.value || input.value.length > 16_000) {
    throw new Error('Secret value must be non-empty and under 16KB.');
  }

  const scopeId = (input.scopeId || 'default').trim() || 'default';
  const encrypted = encryptSecretValue(input.value);
  const maskedHint = maskSecretHint(input.value);

  const saved = await prisma.workspaceSecret.upsert({
    where: {
      scope_scopeId_name: {
        scope: input.scope,
        scopeId,
        name: normalizedName,
      },
    },
    update: {
      encryptedValue: encrypted.encryptedValue,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      maskedHint,
      description: input.description ?? '',
    },
    create: {
      scope: input.scope,
      scopeId,
      name: normalizedName,
      description: input.description ?? '',
      encryptedValue: encrypted.encryptedValue,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      maskedHint,
    },
  });

  return {
    id: saved.id,
    scope: saved.scope as SecretScope,
    scopeId: saved.scopeId,
    name: saved.name,
    description: saved.description,
    maskedHint: saved.maskedHint,
    lastUsedAt: saved.lastUsedAt ? saved.lastUsedAt.toISOString() : null,
    createdAt: saved.createdAt.toISOString(),
    updatedAt: saved.updatedAt.toISOString(),
  };
}

export async function resolveSecretsForWorkflow(
  prisma: PrismaClient
): Promise<{ map: Record<string, string>; values: string[]; idsByName: Record<string, string> }> {
  const rows = await prisma.workspaceSecret.findMany({
    orderBy: { updatedAt: 'desc' },
  });
  const map: Record<string, string> = {};
  const idsByName: Record<string, string> = {};
  const values: string[] = [];

  for (const row of rows) {
    const plain = decryptSecretValue({
      encryptedValue: row.encryptedValue,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (plain !== null) {
      if (!Object.prototype.hasOwnProperty.call(map, row.name)) {
        map[row.name] = plain;
        idsByName[row.name] = row.id;
      }
      values.push(plain);
    }
  }
  return { map, values, idsByName };
}
