import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckSquare, GlobeLock, Lock, ShieldCheck, Square } from 'lucide-react';
import type { NotionDatabase } from '../types/notion';
import { base64ToBytes, decryptJson, importRawAesKey } from '../lib/crypto';
import { getOrderedRows } from '../lib/crdt';

interface PublicSnapshotViewerProps {
  slug: string;
  keyBase64: string;
  onExitToWorkspace: () => void;
}

interface DecryptedSnapshotDoc {
  version: number;
  publishedAt: string;
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  tags?: string[];
  blocks: Array<{
    id: string;
    type: string;
    content: string;
    checked?: boolean;
    language?: string;
    icon?: string;
    toggleBody?: string;
  }>;
  database?: NotionDatabase | null;
}

export function PublicSnapshotViewer({
  slug,
  keyBase64,
  onExitToWorkspace,
}: PublicSnapshotViewerProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [doc, setDoc] = useState<DecryptedSnapshotDoc | null>(null);
  const [viewCount, setViewCount] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;

    async function loadAndDecrypt() {
      setStatus('loading');
      setErrorMsg('');
      try {
        const res = await fetch(`/api/public-snapshots/${encodeURIComponent(slug)}`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `Unable to load snapshot (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as {
          snapshot: {
            ciphertextB64: string;
            ivB64: string;
            viewCount: number;
          };
        };

        const rawBytes = base64ToBytes(keyBase64);
        const aesKey = await importRawAesKey(rawBytes);
        const decrypted = await decryptJson<DecryptedSnapshotDoc>(
          aesKey,
          data.snapshot.ivB64,
          data.snapshot.ciphertextB64
        );

        if (!cancelled) {
          setDoc(decrypted);
          setViewCount(data.snapshot.viewCount ?? 1);
          setStatus('ready');
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Decryption failed — the link key may be invalid or corrupted.'
          );
          setStatus('error');
        }
      }
    }

    void loadAndDecrypt();
    return () => {
      cancelled = true;
    };
  }, [slug, keyBase64]);

  return (
    <div
      data-testid="public-snapshot-viewer"
      className="min-h-screen bg-white text-[#37352F] dark:bg-[#191919] dark:text-[#E6E5E1]"
    >
      {/* Top verification bar */}
      <header className="sticky top-0 z-20 flex h-12 items-center justify-between border-b border-black/[0.08] bg-white/95 px-5 backdrop-blur-xs dark:border-white/[0.09] dark:bg-[#191919]/95">
        <button
          type="button"
          data-testid="public-viewer-back-btn"
          onClick={onExitToWorkspace}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5C5A54] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#A3A29E] dark:hover:bg-white/[0.08] dark:hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Folio Workspace
        </button>

        <div className="flex items-center gap-2 text-xs text-[#0F7B6C] dark:text-[#4DAA95]">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span className="font-medium">Decrypted Locally in Browser (AES-256-GCM)</span>
          {status === 'ready' && (
            <span className="font-mono text-[11px] text-[#787774] tabular-nums">
              · {viewCount} view{viewCount === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[780px] px-6 py-12 sm:px-10">
        {status === 'loading' && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Lock className="h-7 w-7 animate-pulse text-[#0F7B6C]" />
            <p className="mt-3 text-sm font-medium">Decrypting zero-knowledge snapshot locally…</p>
          </div>
        )}

        {status === 'error' && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/[0.06] p-6 text-center">
            <GlobeLock className="mx-auto h-7 w-7 text-red-500" />
            <h1 className="mt-3 text-base font-semibold text-[#37352F] dark:text-white">
              Encrypted Snapshot Unavailable
            </h1>
            <p className="mt-1 text-xs text-[#787774]">{errorMsg}</p>
            <button
              type="button"
              onClick={onExitToWorkspace}
              className="mt-4 rounded-md bg-[#37352F] px-3.5 py-1.5 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              Return to Workspace
            </button>
          </div>
        )}

        {status === 'ready' && doc && (
          <article>
            <div className="text-5xl leading-none">{doc.icon}</div>
            <h1
              data-testid="public-snapshot-title"
              className="mt-4 text-4xl font-bold tracking-tight text-[#37352F] dark:text-white"
            >
              {doc.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#787774]">
              <span>Published {new Date(doc.publishedAt).toLocaleString()}</span>
              <span>·</span>
              <span>Read-only E2EE Snapshot</span>
              {doc.tags && doc.tags.length > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono">{doc.tags.map((t) => `#${t}`).join(' ')}</span>
                </>
              )}
            </div>

            <div className="mt-8 space-y-3 text-[15.5px] leading-relaxed">
              {doc.blocks.map((b) => {
                if (b.type === 'heading1') {
                  return <h2 key={b.id} className="mt-6 text-2xl font-bold">{b.content}</h2>;
                }
                if (b.type === 'heading2') {
                  return <h3 key={b.id} className="mt-5 text-xl font-semibold">{b.content}</h3>;
                }
                if (b.type === 'heading3') {
                  return <h4 key={b.id} className="mt-4 text-lg font-semibold">{b.content}</h4>;
                }
                if (b.type === 'divider') {
                  return <hr key={b.id} className="my-5 border-black/10 dark:border-white/10" />;
                }
                if (b.type === 'callout') {
                  return (
                    <div
                      key={b.id}
                      className="flex items-start gap-2.5 rounded-lg border border-black/[0.08] bg-[#F7F6F3] px-4 py-3 text-sm dark:border-white/[0.09] dark:bg-[#242424]"
                    >
                      <span>{b.icon || '💡'}</span>
                      <span>{b.content}</span>
                    </div>
                  );
                }
                if (b.type === 'code') {
                  return (
                    <pre
                      key={b.id}
                      className="overflow-x-auto rounded-lg border border-black/[0.08] bg-[#F7F6F3] p-4 font-mono text-xs dark:border-white/[0.09] dark:bg-[#202020]"
                    >
                      <code>{b.content}</code>
                    </pre>
                  );
                }
                if (b.type === 'todo') {
                  return (
                    <div key={b.id} className="flex items-start gap-2">
                      {b.checked ? (
                        <CheckSquare className="mt-1 h-4 w-4 shrink-0 text-[#2383E2]" />
                      ) : (
                        <Square className="mt-1 h-4 w-4 shrink-0 text-[#9B9A97]" />
                      )}
                      <span className={b.checked ? 'line-through opacity-60' : ''}>{b.content}</span>
                    </div>
                  );
                }
                if (b.type === 'bulleted_list') {
                  return (
                    <div key={b.id} className="flex items-start gap-2 pl-2">
                      <span className="mt-1 text-[#787774]">•</span>
                      <span>{b.content}</span>
                    </div>
                  );
                }
                if (b.type === 'quote') {
                  return (
                    <blockquote
                      key={b.id}
                      className="border-l-2 border-[#37352F] pl-4 italic text-[#5C5A54] dark:border-[#E6E5E1] dark:text-[#A3A29E]"
                    >
                      {b.content}
                    </blockquote>
                  );
                }
                return <p key={b.id}>{b.content}</p>;
              })}
            </div>

            {doc.database && (
              <div className="mt-8 overflow-x-auto rounded-lg border border-black/[0.08] dark:border-white/[0.09]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-black/[0.08] bg-[#FBFBFA] text-[#787774] dark:border-white/[0.08] dark:bg-[#202020]">
                      {doc.database.properties.map((p) => (
                        <th key={p.id} className="px-3 py-2 font-medium">
                          {p.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                    {getOrderedRows(doc.database).map((row) => (
                      <tr key={row.id}>
                        {doc.database!.properties.map((p) => (
                          <td key={p.id} className="px-3 py-2">
                            {String(row.properties[p.id] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        )}
      </main>
    </div>
  );
}
