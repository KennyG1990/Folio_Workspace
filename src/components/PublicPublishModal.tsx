import React, { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  GlobeLock,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { bytesToBase64, encryptJson, generateVaultKey } from '../lib/crypto';
import { getOrderedBlocks } from '../lib/crdt';
import { encodePublicSnapshotFragment } from '../lib/notionFeatures';

interface PublicPublishModalProps {
  isOpen: boolean;
  page: NotionPage | null;
  onClose: () => void;
  onOpenPreviewHash: (hashFragment: string) => void;
}

export function PublicPublishModal({
  isOpen,
  page,
  onClose,
  onOpenPreviewHash,
}: PublicPublishModalProps) {
  const [expiresInHours, setExpiresInHours] = useState<number>(168);
  const [publishing, setPublishing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [published, setPublished] = useState<{
    slug: string;
    fragment: string;
    fullUrl: string;
    expiresAt: string | null;
  } | null>(null);

  if (!isOpen || !page) return null;

  const handlePublish = async () => {
    setPublishing(true);
    setError(null);
    try {
      // Generate a brand-new ephemeral AES-256-GCM key strictly in browser memory
      const ephemeral = await generateVaultKey();
      const keyBase64 = bytesToBase64(ephemeral.rawBytes);

      const snapshotPayload = {
        version: 1,
        publishedAt: new Date().toISOString(),
        title: page.title || 'Untitled',
        icon: page.icon || '📄',
        pageType: page.pageType,
        tags: page.tags,
        blocks: getOrderedBlocks(page).map((b) => ({
          id: b.id,
          type: b.type,
          content: b.content,
          checked: b.checked,
          language: b.language,
          icon: b.icon,
          toggleBody: b.toggleBody,
        })),
        database: page.database ?? null,
      };

      const { iv, ciphertext } = await encryptJson(ephemeral.key, snapshotPayload);

      const res = await fetch('/api/public-snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleHint: 'Encrypted Folio Snapshot',
          ciphertextB64: ciphertext,
          ivB64: iv,
          expiresInHours,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to publish encrypted snapshot.');
      }

      const data = (await res.json()) as {
        snapshot: { slug: string; expiresAt: string | null };
      };
      const fragment = encodePublicSnapshotFragment(data.snapshot.slug, keyBase64);
      const fullUrl = `${window.location.origin}${window.location.pathname}${fragment}`;

      setPublished({
        slug: data.snapshot.slug,
        fragment,
        fullUrl,
        expiresAt: data.snapshot.expiresAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Encryption or upload failed.');
    } finally {
      setPublishing(false);
    }
  };

  const handleRevoke = async () => {
    if (!published) return;
    setRevoking(true);
    setError(null);
    try {
      const res = await fetch(`/api/public-snapshots/${encodeURIComponent(published.slug)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        throw new Error('Could not revoke snapshot.');
      }
      setPublished(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Revocation failed.');
    } finally {
      setRevoking(false);
    }
  };

  const handleCopy = async () => {
    if (!published) return;
    try {
      await navigator.clipboard.writeText(published.fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Zero-Knowledge Encrypted Public Publish"
        data-testid="public-publish-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <GlobeLock className="h-4 w-4 text-[#0F7B6C]" />
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
              Zero-Knowledge Public Share Link
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close publish modal"
            className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-lg border border-[#0F7B6C]/25 bg-[#0F7B6C]/[0.05] p-3 text-xs text-[#37352F] dark:text-[#E6E5E1]">
            <div className="flex items-center gap-1.5 font-semibold text-[#0F7B6C] dark:text-[#4DAA95]">
              <ShieldCheck className="h-4 w-4" />
              Server never sees your key or page text
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
              Publishing encrypts <strong>{page.icon} {page.title}</strong> with a one-time AES-256-GCM key placed strictly inside the URL <code className="font-mono">#hash</code> fragment (never transmitted in HTTP requests or server logs).
            </p>
          </div>

          {!published ? (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#5C5A54] dark:text-[#A3A29E]">
                  Link Expiration
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { hours: 24, label: '24 Hours' },
                    { hours: 168, label: '7 Days' },
                    { hours: 720, label: '30 Days' },
                    { hours: 0, label: 'No Expiry' },
                  ].map((opt) => (
                    <button
                      key={opt.hours}
                      type="button"
                      onClick={() => setExpiresInHours(opt.hours)}
                      className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
                        expiresInHours === opt.hours
                          ? 'border-[#0F7B6C] bg-[#0F7B6C]/12 text-[#0F7B6C] dark:text-[#4DAA95]'
                          : 'border-black/[0.09] text-[#5C5A54] hover:bg-black/[0.04] dark:border-white/[0.1] dark:text-[#A3A29E]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <button
                type="button"
                data-testid="publish-encrypted-link-btn"
                disabled={publishing}
                onClick={() => void handlePublish()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F7B6C] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0B6458] disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5" />
                {publishing ? 'Encrypting & Uploading Ciphertext…' : 'Encrypt & Generate Zero-Knowledge Link'}
              </button>
            </div>
          ) : (
            <div data-testid="published-link-panel" className="space-y-3">
              <div className="rounded-lg border border-black/[0.1] bg-[#FBFBFA] p-3 dark:border-white/[0.12] dark:bg-[#1B1B1B]">
                <div className="mb-1 flex items-center justify-between text-[11px] text-[#787774]">
                  <span>Encrypted Share URL (key stays in #hash)</span>
                  <span className="font-mono">{published.slug}</span>
                </div>
                <input
                  type="text"
                  readOnly
                  data-testid="published-share-url-input"
                  value={published.fullUrl}
                  className="w-full bg-transparent font-mono text-[11.5px] text-[#37352F] outline-none dark:text-[#E6E5E1]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919]"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied URL' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  data-testid="preview-encrypted-link-btn"
                  onClick={() => {
                    onOpenPreviewHash(published.fragment);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2383E2]/35 bg-[#2383E2]/10 px-3 py-1.5 text-xs font-medium text-[#2383E2] hover:bg-[#2383E2]/15"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Preview Decrypted Page
                </button>
                <button
                  type="button"
                  data-testid="revoke-encrypted-link-btn"
                  disabled={revoking}
                  onClick={() => void handleRevoke()}
                  className="ml-auto inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {revoking ? 'Revoking…' : 'Revoke'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
