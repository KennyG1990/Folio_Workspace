import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  StorageFileAuditResponse,
  StorageManagedFileRecord,
  StoragePruneResult,
} from '../types/notion';
import { formatStorageBytes } from '../lib/storageFileManager';
import {
  listAllLocalAttachments,
  removeLocalAttachment,
} from '../lib/attachmentStore';

interface StorageFileManagerPanelProps {
  authHeaders: () => Record<string, string>;
  onNotice?: (kind: 'ok' | 'err', text: string) => void;
}

type StorageFilterTab = 'all' | 'orphaned' | 'large' | 'duplicate' | 'vault';

const THRESHOLD_OPTIONS_KB = [16, 32, 100, 500, 1024] as const;

export function StorageFileManagerPanel({
  authHeaders,
  onNotice,
}: StorageFileManagerPanelProps) {
  const [audit, setAudit] = useState<StorageFileAuditResponse | null>(null);
  const [localCacheItems, setLocalCacheItems] = useState<StorageManagedFileRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [thresholdKb, setThresholdKb] = useState<number>(32);
  const [filterTab, setFilterTab] = useState<StorageFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [pruning, setPruning] = useState<boolean>(false);
  const [lastPruneResult, setLastPruneResult] = useState<StoragePruneResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const itemKey = (item: Pick<StorageManagedFileRecord, 'itemType' | 'id'>) =>
    `${item.itemType}:${item.id}`;

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [res, localBlobs] = await Promise.all([
        fetch(`/api/storage/files?largeThresholdKb=${thresholdKb}`),
        listAllLocalAttachments().catch(() => []),
      ]);
      if (!res.ok) {
        throw new Error(`Storage scan failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as StorageFileAuditResponse;
      setAudit(data);

      // Map offline browser-local IndexedDB blobs that aren't already mirrored as server attachments
      const serverAttIds = new Set(
        data.items.filter((i) => i.itemType === 'attachment').map((i) => i.id)
      );
      const localOnly: StorageManagedFileRecord[] = localBlobs
        .filter((b) => !serverAttIds.has(b.id))
        .map((b) => {
          const isLarge = b.sizeBytes >= thresholdKb * 1024;
          const isOrphanedLocal = b.syncState === 'sync_error';
          const flags: Array<'orphaned' | 'large' | 'duplicate' | 'stale_tombstone'> = [];
          if (isOrphanedLocal) flags.push('orphaned');
          if (isLarge) flags.push('large');
          return {
            id: b.id,
            itemType: 'local_cache',
            label: b.fileName,
            mimeType: b.mimeType,
            category: b.category,
            targetType: b.targetType,
            targetId: b.targetId,
            sizeBytes: b.sizeBytes,
            sha256: b.sha256 || null,
            status: isOrphanedLocal ? 'orphaned' : isLarge ? 'large' : 'active',
            flags,
            reason:
              b.syncState === 'pending_upload'
                ? 'Offline IndexedDB blob queued for upload'
                : 'Cached locally in browser IndexedDB storage',
            prunable: true,
            protectedReason: null,
            uploadedBy: b.uploadedBy || 'local-browser',
            createdAt: b.createdAt,
          };
        });
      setLocalCacheItems(localOnly);
      setSelectedKeys(new Set());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to scan local storage');
    } finally {
      setLoading(false);
    }
  }, [thresholdKb]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const allItems = useMemo(() => {
    return [...(audit?.items ?? []), ...localCacheItems];
  }, [audit, localCacheItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      if (filterTab === 'orphaned' && !item.flags.includes('orphaned') && !item.flags.includes('stale_tombstone')) {
        return false;
      }
      if (filterTab === 'large' && !item.flags.includes('large')) {
        return false;
      }
      if (filterTab === 'duplicate' && !item.flags.includes('duplicate')) {
        return false;
      }
      if (
        filterTab === 'vault' &&
        item.itemType !== 'encrypted_live' &&
        item.itemType !== 'encrypted_tombstone' &&
        item.itemType !== 'crdt_delta'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.targetId.toLowerCase().includes(q) ||
        item.reason.toLowerCase().includes(q) ||
        (item.sha256 || '').toLowerCase().includes(q)
      );
    });
  }, [allItems, filterTab, searchQuery]);

  const selectedRecords = useMemo(
    () => allItems.filter((item) => selectedKeys.has(itemKey(item)) && item.prunable),
    [allItems, selectedKeys]
  );

  const selectedBytes = useMemo(
    () => selectedRecords.reduce((acc, item) => acc + item.sizeBytes, 0),
    [selectedRecords]
  );

  const toggleSelect = (item: StorageManagedFileRecord) => {
    if (!item.prunable) return;
    const key = itemKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAllOrphaned = () => {
    const next = new Set<string>();
    for (const item of allItems) {
      if (
        item.prunable &&
        (item.flags.includes('orphaned') ||
          item.flags.includes('stale_tombstone') ||
          item.flags.includes('duplicate'))
      ) {
        next.add(itemKey(item));
      }
    }
    setSelectedKeys(next);
  };

  const handlePruneSingle = (item: StorageManagedFileRecord) => {
    if (!item.prunable) return;
    setSelectedKeys(new Set([itemKey(item)]));
    setShowConfirmModal(true);
  };

  const handleExecuteSecurePrune = async () => {
    if (selectedRecords.length === 0) return;
    setPruning(true);
    setErrorMsg('');
    try {
      const localTargets = selectedRecords.filter((i) => i.itemType === 'local_cache');
      const serverTargets = selectedRecords.filter((i) => i.itemType !== 'local_cache');

      let localReclaimed = 0;
      for (const loc of localTargets) {
        await removeLocalAttachment(loc.id);
        localReclaimed += loc.sizeBytes;
      }

      if (serverTargets.length > 0) {
        const res = await fetch('/api/storage/files/prune', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            items: serverTargets.map((i) => ({ id: i.id, itemType: i.itemType })),
            confirmPrune: true,
            largeThresholdKb: thresholdKb,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `Secure prune failed (HTTP ${res.status})`);
        }
        // Clean matching IndexedDB cache copies for pruned server attachments
        for (const srv of serverTargets) {
          if (srv.itemType === 'attachment') {
            await removeLocalAttachment(srv.id).catch(() => null);
          }
        }
        const combinedResult: StoragePruneResult = {
          ...(data as StoragePruneResult),
          prunedCount: (data.prunedCount ?? 0) + localTargets.length,
          bytesReclaimed: (data.bytesReclaimed ?? 0) + localReclaimed,
        };
        setLastPruneResult(combinedResult);
        onNotice?.(
          'ok',
          `Securely pruned ${combinedResult.prunedCount} item(s) and reclaimed ${formatStorageBytes(combinedResult.bytesReclaimed)} (audit ${combinedResult.auditHash}).`
        );
      } else {
        onNotice?.(
          'ok',
          `Cleared ${localTargets.length} browser-cached blob(s) (${formatStorageBytes(localReclaimed)}).`
        );
      }

      setShowConfirmModal(false);
      await loadInventory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prune operation failed';
      setErrorMsg(msg);
      onNotice?.('err', msg);
    } finally {
      setPruning(false);
    }
  };

  const summary = audit?.summary;
  const totalBytesCombined =
    (summary?.totalBytes ?? 0) + localCacheItems.reduce((a, b) => a + b.sizeBytes, 0);

  return (
    <div data-testid="storage-file-manager-panel" className="space-y-5">
      {/* Header Explanation */}
      <div className="flex flex-wrap items-start justify-between gap-4 lg:flex-nowrap">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
            Encrypted Storage &amp; Attachment File Management
          </h2>
          <p className="mt-0.5 max-w-2xl text-xs text-[#787774] dark:text-[#9B9A97]">
            Inspect orphaned attachments, large diagnostic dumps, duplicate SHA-256 blobs, and soft-deleted encrypted tombstones. Active E2EE workspace pages remain locked against accidental pruning.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[#787774]">
            <span>Large threshold:</span>
            <select
              aria-label="Large file threshold"
              data-testid="file-manager-threshold-select"
              value={thresholdKb}
              onChange={(e) => setThresholdKb(Number(e.target.value))}
              className="h-8 rounded-md border border-black/[0.1] bg-white px-2 font-mono text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
            >
              {THRESHOLD_OPTIONS_KB.map((kb) => (
                <option key={kb} value={kb}>
                  {kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            data-testid="file-manager-rescan-btn"
            disabled={loading}
            onClick={() => void loadInventory()}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Scan Storage
          </button>
        </div>
      </div>

      {/* 4-Column Flat KPI Strip */}
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-black/[0.08] bg-black/[0.08] sm:grid-cols-2 lg:grid-cols-4 dark:border-white/[0.09] dark:bg-white/[0.09]">
        <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
            <HardDrive className="h-3.5 w-3.5" />
            Tracked Storage Footprint
          </div>
          <div
            data-testid="storage-total-footprint"
            className="mt-1 font-mono text-xl font-bold tracking-tight tabular-nums text-[#37352F] dark:text-white"
          >
            {formatStorageBytes(totalBytesCombined)}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {allItems.length} object{allItems.length === 1 ? '' : 's'} scanned
          </div>
        </div>

        <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
            <FileWarning className="h-3.5 w-3.5 text-red-500" />
            Orphaned &amp; Tombstones
          </div>
          <div
            data-testid="storage-orphaned-count"
            className={`mt-1 font-mono text-xl font-bold tracking-tight tabular-nums ${
              (summary?.orphanedCount ?? 0) + (summary?.tombstoneCount ?? 0) > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {(summary?.orphanedCount ?? 0) + (summary?.tombstoneCount ?? 0)}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {formatStorageBytes((summary?.orphanedBytes ?? 0) + (summary?.tombstoneBytes ?? 0))} unreferenced
          </div>
        </div>

        <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Large Files (&ge; {thresholdKb >= 1024 ? `${thresholdKb / 1024} MB` : `${thresholdKb} KB`})
          </div>
          <div
            data-testid="storage-large-count"
            className="mt-1 font-mono text-xl font-bold tracking-tight tabular-nums text-amber-700 dark:text-amber-400"
          >
            {summary?.largeCount ?? 0}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {formatStorageBytes(summary?.largeBytes ?? 0)} · {summary?.duplicateCount ?? 0} dupes
          </div>
        </div>

        <div className="bg-white px-4 py-3.5 dark:bg-[#202020]">
          <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Reclaimable Space
          </div>
          <div
            data-testid="storage-reclaimable-bytes"
            className="mt-1 font-mono text-xl font-bold tracking-tight tabular-nums text-[#2383E2] dark:text-[#68A8F0]"
          >
            {formatStorageBytes(summary?.reclaimableBytes ?? 0)}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
            {summary?.reclaimableCount ?? 0} prunable item{(summary?.reclaimableCount ?? 0) === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {lastPruneResult && (
        <div
          data-testid="storage-prune-success-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Pruned <strong>{lastPruneResult.prunedCount}</strong> storage object(s), reclaimed{' '}
            <strong className="font-mono tabular-nums">
              {formatStorageBytes(lastPruneResult.bytesReclaimed)}
            </strong>
            . Audit hash:{' '}
            <code className="font-mono text-[11px]">{lastPruneResult.auditHash}</code>
          </span>
          <button
            type="button"
            onClick={() => setLastPruneResult(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-50/70 px-4 py-2.5 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Filter & Bulk Prune Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Files', count: allItems.length },
              {
                id: 'orphaned',
                label: 'Orphaned',
                count: allItems.filter(
                  (i) => i.flags.includes('orphaned') || i.flags.includes('stale_tombstone')
                ).length,
              },
              {
                id: 'large',
                label: 'Large Files',
                count: allItems.filter((i) => i.flags.includes('large')).length,
              },
              {
                id: 'duplicate',
                label: 'Duplicates',
                count: allItems.filter((i) => i.flags.includes('duplicate')).length,
              },
              {
                id: 'vault',
                label: 'Encrypted Vault',
                count: allItems.filter(
                  (i) =>
                    i.itemType === 'encrypted_live' ||
                    i.itemType === 'encrypted_tombstone' ||
                    i.itemType === 'crdt_delta'
                ).length,
              },
            ] as Array<{ id: StorageFilterTab; label: string; count: number }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`file-filter-${f.id}`}
              onClick={() => setFilterTab(f.id)}
              className={`flex h-7.5 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                filterTab === f.id
                  ? 'border-[#37352F] bg-[#37352F] text-white dark:border-[#E6E5E1] dark:bg-[#E6E5E1] dark:text-[#191919]'
                  : 'border-black/[0.1] bg-white text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
              }`}
            >
              <span>{f.label}</span>
              <span className="font-mono text-[10.5px] tabular-nums opacity-75">{f.count}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787774]" />
            <input
              type="text"
              aria-label="Search managed files"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter filename, hash, target..."
              className="h-8 w-52 rounded-md border border-black/[0.1] bg-white pl-8 pr-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
            />
          </div>

          <button
            type="button"
            data-testid="select-all-orphaned-btn"
            onClick={handleSelectAllOrphaned}
            className="h-8 shrink-0 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            Select Orphaned
          </button>

          <button
            type="button"
            data-testid="prune-selected-files-btn"
            disabled={selectedRecords.length === 0 || pruning}
            onClick={() => setShowConfirmModal(true)}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-medium whitespace-nowrap text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Securely Prune ({selectedRecords.length})
            {selectedBytes > 0 && (
              <span className="font-mono text-[11px] tabular-nums opacity-90">
                · {formatStorageBytes(selectedBytes)}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* High-Density Managed Files Table */}
      <section className="overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
        {loading && !audit ? (
          <div className="flex items-center gap-2 p-8 text-xs text-[#787774]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Scanning SQLite attachments, encrypted vault records, and offline IndexedDB blobs...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#787774]">
            No storage files match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[11px] font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#1B1B1B] dark:text-[#9B9A97]">
                  <th className="w-9 px-3 py-2.5 text-center">Sel</th>
                  <th className="px-3 py-2.5">File / Storage Object</th>
                  <th className="px-3 py-2.5">Layer</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">SHA-256</th>
                  <th className="px-3 py-2.5 text-right">Size</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {filteredItems.map((item) => {
                  const key = itemKey(item);
                  const checked = selectedKeys.has(key);
                  const statusTone =
                    item.status === 'orphaned' || item.status === 'stale_tombstone'
                      ? 'text-red-600 dark:text-red-400'
                      : item.status === 'large' || item.status === 'duplicate'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400';
                  const statusLabel =
                    item.status === 'orphaned'
                      ? 'Orphaned'
                      : item.status === 'stale_tombstone'
                        ? 'Tombstone'
                        : item.status === 'duplicate'
                          ? 'Duplicate'
                          : item.status === 'large'
                            ? 'Large File'
                            : item.prunable
                              ? 'Active'
                              : 'Protected E2EE';

                  const layerLabel =
                    item.itemType === 'attachment'
                      ? 'Attachment'
                      : item.itemType === 'encrypted_tombstone'
                        ? 'E2EE Tombstone'
                        : item.itemType === 'encrypted_live'
                          ? 'E2EE Vault'
                          : item.itemType === 'crdt_delta'
                            ? 'CRDT Delta'
                            : 'Local Cache';

                  return (
                    <tr
                      key={key}
                      data-testid={`storage-file-row-${item.id}`}
                      className={`transition-colors ${
                        checked
                          ? 'bg-red-50/40 dark:bg-red-950/20'
                          : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.label}`}
                          disabled={!item.prunable}
                          checked={checked}
                          onChange={() => toggleSelect(item)}
                          className="h-3.5 w-3.5 accent-red-600 disabled:opacity-30"
                        />
                      </td>
                      <td className="max-w-[340px] px-3 py-2.5">
                        <div className="truncate font-mono text-[12px] font-medium text-[#37352F] dark:text-white">
                          {item.label}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          {item.reason}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-[#5A5852] dark:text-[#B4B3AE]">
                        {layerLabel}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2.5 font-mono text-[11px] font-semibold ${statusTone}`}>
                        {statusLabel}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-[#787774]">
                        {item.sha256 ? item.sha256.slice(0, 12) : 'encrypted'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11.5px] font-medium tabular-nums text-[#37352F] dark:text-[#E6E5E1]">
                        {formatStorageBytes(item.sizeBytes)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        {item.prunable ? (
                          <button
                            type="button"
                            data-testid={`prune-single-${item.id}`}
                            onClick={() => handlePruneSingle(item)}
                            className="inline-flex h-6.5 items-center gap-1 rounded border border-red-500/30 px-2 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="h-3 w-3" />
                            Prune
                          </button>
                        ) : (
                          <span
                            title={item.protectedReason || 'Protected live workspace record'}
                            className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#787774]"
                          >
                            <Shield className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                            Locked
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Security Safeguard Footer Note */}
      <div className="flex items-center gap-2 text-[11px] text-[#787774] dark:text-[#9B9A97]">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>
          Pruning runs inside an atomic SQLite transaction, verifies live E2EE page references before flagging orphans, clears matching offline IndexedDB blobs, and records a SHA-256 audit hash.
        </span>
      </div>

      {/* Explicit Confirmation Modal Before Permanent Pruning */}
      {showConfirmModal && selectedRecords.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Secure Storage Prune"
          data-testid="confirm-prune-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => !pruning && setShowConfirmModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-black/[0.1] bg-white p-5 shadow-2xl dark:border-white/[0.12] dark:bg-[#222222]"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
              <AlertTriangle className="h-4 w-4 text-red-500" />
              Confirm Secure Storage Prune
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
              You are about to permanently remove{' '}
              <strong className="font-mono text-[#37352F] dark:text-white">
                {selectedRecords.length}
              </strong>{' '}
              selected storage object{selectedRecords.length === 1 ? '' : 's'} and reclaim{' '}
              <strong className="font-mono text-[#37352F] dark:text-white">
                {formatStorageBytes(selectedBytes)}
              </strong>{' '}
              from local encrypted storage. This action is logged with a SHA-256 audit hash and cannot be undone.
            </p>
            <div className="mt-3 max-h-36 space-y-1 overflow-y-auto rounded-md border border-black/[0.08] bg-[#FBFBFA] p-2.5 font-mono text-[11px] dark:border-white/[0.09] dark:bg-[#191919]">
              {selectedRecords.map((rec) => (
                <div
                  key={itemKey(rec)}
                  className="flex items-center justify-between gap-2 text-[#37352F] dark:text-[#E6E5E1]"
                >
                  <span className="truncate">{rec.label}</span>
                  <span className="shrink-0 tabular-nums text-[#787774]">
                    {formatStorageBytes(rec.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={pruning}
                onClick={() => setShowConfirmModal(false)}
                className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-prune-submit-btn"
                disabled={pruning}
                onClick={() => void handleExecuteSecurePrune()}
                className="flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {pruning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {pruning ? 'Pruning...' : 'Permanently Prune'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
