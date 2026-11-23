import { useCallback, useEffect, useState } from 'react';
import type {
  AttachmentCategory,
  AttachmentTargetType,
  PostAttachmentRecord,
} from '../types/notion';
import {
  decodeBase64ToText,
  getAttachmentPreviewKind,
  mergeServerAndLocalAttachments,
} from '../lib/attachments';
import {
  createOfflineFirstAttachment,
  getLocalAttachmentById,
  listLocalAttachmentsForTarget,
  putLocalAttachment,
  readBrowserFileToBase64,
  removeLocalAttachment,
  subscribeAttachmentUpdates,
  syncAllPendingAttachments,
  triggerOfflineSafeDownload,
} from '../lib/attachmentStore';

export interface AttachmentPreviewData {
  record: PostAttachmentRecord;
  kind: 'text' | 'image' | 'none';
  text?: string;
  truncated?: boolean;
  imageDataUrl?: string;
  loadedFromOfflineCache: boolean;
}

export function useAttachments(
  targetType: AttachmentTargetType,
  targetId: string | null | undefined,
  wsEventTick = 0
) {
  const [attachments, setAttachments] = useState<PostAttachmentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  const refresh = useCallback(async () => {
    if (!targetId) {
      setAttachments([]);
      return;
    }
    setLoading(true);
    try {
      const localStored = await listLocalAttachmentsForTarget(targetType, targetId);
      const localMeta: PostAttachmentRecord[] = localStored.map(
        ({ contentBase64: _drop, ...meta }) => meta
      );

      // Immediately display local/cached items for 0ms offline-first UX
      setAttachments((prev) =>
        prev.length === 0 ? mergeServerAndLocalAttachments([], localMeta) : prev
      );

      const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!onlineNow) {
        setAttachments(mergeServerAndLocalAttachments([], localMeta));
        return;
      }

      const res = await fetch(
        `/api/attachments?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { attachments: PostAttachmentRecord[] };
        setAttachments(mergeServerAndLocalAttachments(data.attachments ?? [], localMeta));
      } else {
        setAttachments(mergeServerAndLocalAttachments([], localMeta));
      }
    } catch {
      // Offline or fetch failed — show IndexedDB items cleanly
      const localStored = await listLocalAttachmentsForTarget(targetType, targetId);
      const localMeta: PostAttachmentRecord[] = localStored.map(
        ({ contentBase64: _drop, ...meta }) => meta
      );
      setAttachments(mergeServerAndLocalAttachments([], localMeta));
    } finally {
      setLoading(false);
    }
  }, [targetType, targetId]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      await syncAllPendingAttachments();
      await refresh();
    } finally {
      setSyncing(false);
    }
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh, wsEventTick]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const unsub = subscribeAttachmentUpdates((detail) => {
      if (!detail.targetId || (detail.targetType === targetType && detail.targetId === targetId)) {
        void refresh();
      }
    });
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      unsub();
    };
  }, [refresh, syncNow, targetType, targetId]);

  const attachFiles = useCallback(
    async (
      files: File[],
      opts?: {
        category?: AttachmentCategory;
        description?: string;
        uploadedBy?: string;
        uploaderType?: 'user' | 'agent';
      }
    ) => {
      if (!targetId || files.length === 0) return [];
      setUploading(true);
      setError(null);
      const created: PostAttachmentRecord[] = [];
      try {
        for (const file of files) {
          const { contentBase64 } = await readBrowserFileToBase64(file);
          const result = await createOfflineFirstAttachment({
            targetType,
            targetId,
            fileName: file.name,
            mimeType: file.type || undefined,
            contentBase64,
            category: opts?.category,
            description: opts?.description,
            uploadedBy: opts?.uploadedBy ?? 'workspace-user',
            uploaderType: opts?.uploaderType ?? 'user',
          });
          if (!result.ok) {
            setError(result.error);
          } else {
            created.push(result.record);
          }
        }
        await refresh();
        return created;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to attach file.');
        return created;
      } finally {
        setUploading(false);
      }
    },
    [targetType, targetId, refresh]
  );

  const attachTextReport = useCallback(
    async (params: {
      fileName: string;
      textContent: string;
      category?: AttachmentCategory;
      description?: string;
      uploadedBy?: string;
      uploaderType?: 'user' | 'agent';
    }) => {
      if (!targetId) return null;
      setUploading(true);
      setError(null);
      try {
        const result = await createOfflineFirstAttachment({
          targetType,
          targetId,
          fileName: params.fileName,
          mimeType: 'text/plain',
          textContent: params.textContent,
          category: params.category ?? 'error_report',
          description: params.description,
          uploadedBy: params.uploadedBy ?? 'workspace-user',
          uploaderType: params.uploaderType ?? 'user',
        });
        if (!result.ok) {
          setError(result.error);
          return null;
        }
        await refresh();
        return result.record;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to attach report.');
        return null;
      } finally {
        setUploading(false);
      }
    },
    [targetType, targetId, refresh]
  );

  const removeAttachment = useCallback(
    async (record: PostAttachmentRecord) => {
      setError(null);
      await removeLocalAttachment(record.id);
      if (record.clientTempId) {
        await removeLocalAttachment(record.clientTempId);
      }
      if (record.syncState === 'synced' && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          await fetch(`/api/attachments/${encodeURIComponent(record.id)}`, {
            method: 'DELETE',
          });
        } catch {
          // Best-effort remote delete when offline
        }
      }
      await refresh();
    },
    [refresh]
  );

  const loadPreview = useCallback(async (record: PostAttachmentRecord): Promise<AttachmentPreviewData> => {
    const kind = getAttachmentPreviewKind(record.fileName, record.mimeType);
    const local = await getLocalAttachmentById(record.id);
    if (local && local.contentBase64) {
      if (kind === 'text') {
        const { text, truncated } = decodeBase64ToText(local.contentBase64);
        return { record, kind, text, truncated, loadedFromOfflineCache: true };
      }
      if (kind === 'image') {
        return {
          record,
          kind,
          imageDataUrl: `data:${record.mimeType};base64,${local.contentBase64}`,
          loadedFromOfflineCache: true,
        };
      }
      return { record, kind: 'none', loadedFromOfflineCache: true };
    }

    const res = await fetch(`/api/attachments/${encodeURIComponent(record.id)}/content`);
    if (!res.ok) {
      throw new Error('Attachment preview unavailable while offline (open once online to cache).');
    }
    const data = (await res.json()) as {
      previewKind: 'text' | 'image' | 'none';
      text?: string;
      truncated?: boolean;
      contentBase64?: string;
      mimeType: string;
    };

    if (data.contentBase64) {
      await putLocalAttachment({
        ...record,
        syncState: 'synced',
        cachedOffline: true,
        contentBase64: data.contentBase64,
      });
    }

    if (data.previewKind === 'text') {
      return {
        record,
        kind: 'text',
        text: data.text ?? '',
        truncated: Boolean(data.truncated),
        loadedFromOfflineCache: false,
      };
    }
    if (data.previewKind === 'image' && data.contentBase64) {
      return {
        record,
        kind: 'image',
        imageDataUrl: `data:${data.mimeType};base64,${data.contentBase64}`,
        loadedFromOfflineCache: false,
      };
    }
    return { record, kind: 'none', loadedFromOfflineCache: false };
  }, []);

  const downloadAttachment = useCallback(async (record: PostAttachmentRecord) => {
    setError(null);
    try {
      await triggerOfflineSafeDownload(record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  }, []);

  const pendingCount = attachments.filter(
    (a) => a.syncState === 'pending_upload' || a.syncState === 'sync_error'
  ).length;

  return {
    attachments,
    loading,
    uploading,
    syncing,
    error,
    setError,
    isOnline,
    pendingCount,
    refresh,
    syncNow,
    attachFiles,
    attachTextReport,
    removeAttachment,
    loadPreview,
    downloadAttachment,
  };
}
