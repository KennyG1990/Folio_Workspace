import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  EyeOff,
  ExternalLink,
  GlobeLock,
  Lock,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  NotionPage,
  PageCollaboratorRole,
  PageShareGrantRecord,
  ScopedShareConfig,
} from '../types/notion';
import { bytesToBase64, encryptJson, generateVaultKey } from '../lib/crypto';
import { getOrderedRows } from '../lib/crdt';
import { buildScopedSnapshotPayload } from '../lib/beyondNotion';
import { encodePublicSnapshotFragment } from '../lib/notionFeatures';

interface PublicPublishModalProps {
  isOpen: boolean;
  page: NotionPage | null;
  allPages?: Record<string, NotionPage>;
  onClose: () => void;
  onOpenPreviewHash: (hashFragment: string) => void;
}

export function PublicPublishModal({
  isOpen,
  page,
  allPages,
  onClose,
  onOpenPreviewHash,
}: PublicPublishModalProps) {
  const [activeTab, setActiveTab] = useState<'collaborators' | 'snapshot'>('collaborators');
  const [shares, setShares] = useState<PageShareGrantRecord[]>([]);
  const [granteeEmail, setGranteeEmail] = useState('');
  const [granteeName, setGranteeName] = useState('');
  const [granteeRole, setGranteeRole] = useState<PageCollaboratorRole>('commenter');
  const [inviting, setInviting] = useState(false);
  const [latestInviteToken, setLatestInviteToken] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const [expiresInHours, setExpiresInHours] = useState<number>(168);
  const [scopeMode, setScopeMode] = useState<ScopedShareConfig['scopeMode']>('full_page');
  const [allowedPropertyIds, setAllowedPropertyIds] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [publishing, setPublishing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [published, setPublished] = useState<{
    slug: string;
    fragment: string;
    fullUrl: string;
    expiresAt: string | null;
    maskedColCount: number;
  } | null>(null);

  const db = page?.database;
  const statusProp = useMemo(
    () =>
      db?.properties.find((p) => p.id === db.groupByPropertyId) ??
      db?.properties.find((p) => p.type === 'status' || p.type === 'select') ??
      null,
    [db]
  );

  const loadPageShares = useCallback(async (pageId: string) => {
    try {
      const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/shares`);
      if (!res.ok) return;
      const data = (await res.json()) as { shares?: PageShareGrantRecord[] };
      setShares(data.shares ?? []);
    } catch {
      // Ignore offline
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !page) return;
    setPublished(null);
    setError(null);
    setShareError(null);
    setLatestInviteToken(null);
    setScopeMode('full_page');
    setStatusFilter('ALL');
    void loadPageShares(page.id);
    if (page.database) {
      // Mask sensitive columns BEFORE encryption by default
      setAllowedPropertyIds(
        page.database.properties
          .filter((p) => !p.sensitive && p.type !== 'button')
          .map((p) => p.id)
      );
    } else {
      setAllowedPropertyIds([]);
    }
  }, [isOpen, loadPageShares, page?.id, page?.database]);

  const matchingRowsCount = useMemo(() => {
    if (!db) return 0;
    const rows = getOrderedRows(db);
    if (statusFilter === 'ALL' || !statusProp) return rows.length;
    return rows.filter((r) => String(r.properties[statusProp.id] ?? '') === statusFilter).length;
  }, [db, statusFilter, statusProp]);

  if (!isOpen || !page) return null;

  const handleInviteCollaborator = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = granteeEmail.trim();
    if (!email || !email.includes('@')) {
      setShareError('Enter a valid collaborator email address.');
      return;
    }
    setInviting(true);
    setShareError(null);
    try {
      const res = await fetch(`/api/pages/${encodeURIComponent(page.id)}/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          granteeEmail: email,
          granteeName: granteeName.trim(),
          role: granteeRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to invite collaborator.');
      }
      setLatestInviteToken(data.rawInviteToken || null);
      setGranteeEmail('');
      setGranteeName('');
      await loadPageShares(page.id);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Invite failed.');
    } finally {
      setInviting(false);
    }
  };

  const handleRevokeCollaborator = async (shareId: string) => {
    try {
      const res = await fetch(
        `/api/pages/${encodeURIComponent(page.id)}/shares/${encodeURIComponent(shareId)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        await loadPageShares(page.id);
      }
    } catch {
      // Ignore
    }
  };

  const togglePropertyAllowed = (propId: string) => {
    setAllowedPropertyIds((prev) =>
      prev.includes(propId) ? prev.filter((id) => id !== propId) : [...prev, propId]
    );
  };

  const shareableProps = db ? db.properties.filter((p) => p.type !== 'button') : [];
  const maskedCount = db ? Math.max(0, shareableProps.length - allowedPropertyIds.length) : 0;

  const handlePublish = async () => {
    setPublishing(true);
    setError(null);
    try {
      // Generate a brand-new ephemeral AES-256-GCM key strictly in browser memory
      const ephemeral = await generateVaultKey();
      const keyBase64 = bytesToBase64(ephemeral.rawBytes);

      const shareCfg: ScopedShareConfig = {
        scopeMode,
        allowedPropertyIds: db ? allowedPropertyIds : undefined,
        statusFilter: statusFilter !== 'ALL' ? statusFilter : undefined,
      };

      // Strip disallowed/sensitive columns & excluded rows BEFORE encryption
      const snapshotPayload = buildScopedSnapshotPayload(
        page,
        shareCfg,
        allPages ?? { [page.id]: page }
      );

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
        maskedColCount: maskedCount,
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

  const activeShares = shares.filter((s) => !s.revokedAt);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Page Sharing and Encrypted Publish"
        data-testid="public-publish-modal"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <GlobeLock className="h-4 w-4 text-[#0F7B6C]" />
            <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
              Share &ldquo;{page.title || 'Untitled'}&rdquo;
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

        {/* Mode Switcher */}
        <div className="flex items-center gap-1 border-b border-black/[0.08] bg-[#FBFBFA] px-5 py-2 dark:border-white/[0.08] dark:bg-[#1B1B1B]">
          <button
            type="button"
            data-testid="share-tab-collaborators"
            onClick={() => setActiveTab('collaborators')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'collaborators'
                ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2B2B2B] dark:text-white'
                : 'text-[#787774] hover:text-[#37352F] dark:hover:text-white'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Collaborators &amp; Roles ({activeShares.length})
          </button>
          <button
            type="button"
            data-testid="share-tab-snapshot"
            onClick={() => setActiveTab('snapshot')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'snapshot'
                ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2B2B2B] dark:text-white'
                : 'text-[#787774] hover:text-[#37352F] dark:hover:text-white'
            }`}
          >
            <GlobeLock className="h-3.5 w-3.5" />
            Encrypted Public Snapshot
          </button>
        </div>

        {activeTab === 'collaborators' ? (
          <div className="space-y-4 p-5 text-xs">
            <p className="text-[#5C5A54] dark:text-[#A3A29E]">
              Invite named collaborators to this single page only (sibling and parent pages remain
              inaccessible) with <strong>Viewer</strong>, <strong>Commenter</strong>, or{' '}
              <strong>Editor</strong> access.
            </p>

            <form onSubmit={handleInviteCollaborator} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="email"
                  aria-label="Collaborator email"
                  value={granteeEmail}
                  onChange={(e) => setGranteeEmail(e.target.value)}
                  placeholder="tester@studio.dev"
                  className="sm:col-span-2 h-8 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
                />
                <select
                  aria-label="Collaborator role"
                  value={granteeRole}
                  onChange={(e) => setGranteeRole(e.target.value as PageCollaboratorRole)}
                  className="h-8 rounded-md border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
                >
                  <option value="viewer">Can view</option>
                  <option value="commenter">Can comment</option>
                  <option value="editor">Can edit</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  aria-label="Collaborator display name"
                  value={granteeName}
                  onChange={(e) => setGranteeName(e.target.value)}
                  placeholder="Display name (optional)"
                  className="flex-1 h-8 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
                />
                <button
                  type="submit"
                  disabled={inviting}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {inviting ? 'Inviting...' : 'Invite to Page'}
                </button>
              </div>
            </form>

            {shareError && (
              <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {shareError}
              </div>
            )}

            {latestInviteToken && (
              <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/[0.06] p-3 space-y-1">
                <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                  One-time scoped page token generated (SHA-256 stored on server)
                </div>
                <input
                  type="text"
                  readOnly
                  aria-label="Generated page share token"
                  value={latestInviteToken}
                  className="w-full bg-transparent font-mono text-[11px] text-[#37352F] dark:text-[#E6E5E1] outline-none"
                />
              </div>
            )}

            <div className="space-y-2 pt-1">
              <div className="font-semibold text-[#37352F] dark:text-white">
                Page Access List
              </div>
              {shares.length === 0 ? (
                <div className="rounded-md border border-black/[0.07] p-3 text-[#787774] dark:border-white/[0.08]">
                  Private to workspace owner — no external collaborators invited yet.
                </div>
              ) : (
                <div className="divide-y divide-black/[0.07] rounded-lg border border-black/[0.08] dark:divide-white/[0.08] dark:border-white/[0.1]">
                  {shares.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#37352F] dark:text-[#E6E5E1] truncate">
                          {s.granteeName || s.granteeEmail}{' '}
                          <span className="font-normal text-[#787774]">
                            · {s.granteeEmail}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#787774] tabular-nums">
                          Role: {s.role} · Token {s.tokenPreview}
                          {s.revokedAt ? ' · Revoked' : ''}
                        </div>
                      </div>
                      {!s.revokedAt && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeCollaborator(s.id)}
                          className="rounded px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap shrink-0"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
        <div className="space-y-4 p-5">
          <div className="rounded-lg border border-[#0F7B6C]/25 bg-[#0F7B6C]/[0.05] p-3 text-xs text-[#37352F] dark:text-[#E6E5E1]">
            <div className="flex items-center gap-1.5 font-semibold text-[#0F7B6C] dark:text-[#4DAA95]">
              <ShieldCheck className="h-4 w-4" />
              Pre-encryption column &amp; row stripping
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[#5C5A54] dark:text-[#A3A29E]">
              Excluded database columns and filtered-out rows are stripped in browser memory <strong>before</strong> AES-256-GCM encryption. Even link recipients with the <code className="font-mono">#hash</code> key cannot inspect masked fields.
            </p>
          </div>

          {!published ? (
            <div className="space-y-4">
              {db && (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#5C5A54] dark:text-[#A3A29E]">
                      Share Scope
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'full_page', label: 'Full Page' },
                          { id: 'database_view_only', label: 'Database Only' },
                          { id: 'blocks_only', label: 'Notes Only' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`share-scope-${opt.id}`}
                          onClick={() => setScopeMode(opt.id)}
                          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            scopeMode === opt.id
                              ? 'border-[#0F7B6C] bg-[#0F7B6C]/12 text-[#0F7B6C] dark:text-[#4DAA95]'
                              : 'border-black/[0.09] text-[#5C5A54] hover:bg-black/[0.04] dark:border-white/[0.1] dark:text-[#A3A29E]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {scopeMode !== 'blocks_only' && (
                    <div
                      data-testid="share-column-allowlist"
                      className="rounded-lg border border-black/[0.09] bg-[#FBFBFA] p-3 dark:border-white/[0.1] dark:bg-[#1B1B1B]"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                          Visible Columns ({allowedPropertyIds.length}/{shareableProps.length})
                          {maskedCount > 0 && (
                            <span className="ml-1.5 font-mono text-[11px] text-amber-700 tabular-nums dark:text-amber-400">
                              · {maskedCount} masked
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              setAllowedPropertyIds(
                                shareableProps.filter((p) => !p.sensitive).map((p) => p.id)
                              )
                            }
                            className="text-[#0F7B6C] hover:underline dark:text-[#4DAA95]"
                          >
                            Mask Sensitive
                          </button>
                          <span aria-hidden="true" className="text-[#9B9A97]">·</span>
                          <button
                            type="button"
                            onClick={() => setAllowedPropertyIds(shareableProps.map((p) => p.id))}
                            className="text-[#787774] hover:underline"
                          >
                            Select All
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        {shareableProps.map((p) => {
                          const checked = allowedPropertyIds.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              data-testid={`share-col-toggle-${p.id}`}
                              className="flex cursor-pointer items-center justify-between gap-2 rounded border border-black/[0.07] bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.08] dark:bg-[#232323]"
                            >
                              <span className="flex min-w-0 items-center gap-1.5 truncate text-[#37352F] dark:text-[#E6E5E1]">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePropertyAllowed(p.id)}
                                  className="h-3.5 w-3.5 shrink-0 accent-[#0F7B6C]"
                                />
                                <span className="truncate">{p.name}</span>
                              </span>
                              {p.sensitive && (
                                <span
                                  title="Marked sensitive — masked by default"
                                  className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-amber-700 dark:text-amber-400"
                                >
                                  <EyeOff className="h-3 w-3" />
                                  Sensitive
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>

                      {statusProp?.options && (
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-black/[0.06] pt-2.5 text-xs dark:border-white/[0.08]">
                          <span className="text-[#5C5A54] dark:text-[#A3A29E]">
                            Row Filter ({matchingRowsCount} matching)
                          </span>
                          <select
                            aria-label="Filter shared database rows by status"
                            data-testid="share-status-filter"
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                            className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.14] dark:bg-[#252525] dark:text-[#E6E5E1]"
                          >
                            <option value="ALL">All rows</option>
                            {statusProp.options.map((opt) => (
                              <option key={opt} value={opt}>
                                Only {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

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
                  <span>
                    Encrypted Share URL
                    {published.maskedColCount > 0
                      ? ` · ${published.maskedColCount} column(s) stripped pre-encryption`
                      : ''}
                  </span>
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
        )}
      </div>
    </div>
  );
}
