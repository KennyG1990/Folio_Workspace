import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ButtonAutomationSpec,
  CanvasEdge,
  CanvasInkStroke,
  CanvasViewport,
  ChangeProposalItem,
  CollaboratorPresence,
  DatabaseProperty,
  DatabaseRow,
  DatabaseRowTemplate,
  EncryptedEnvelope,
  McpPendingPageWriteRecord,
  NotionBlock,
  NotionDatabase,
  NotionPage,
  ObjectTypeId,
  PageVersionSnapshotRecord,
  PropertyValue,
  SpatialBox,
  SyncStatus,
  WorkspaceState,
} from '../types/notion';
import {
  createHlcState,
  generateOrderKey,
  generateSequentialOrderKeys,
  getOrderedBlocks,
  getOrderedRows,
  mergePage,
  mergeWorkspaces,
  receiveHlc,
  tickHlc,
  type HlcState,
} from '../lib/crdt';
import {
  base64ToBytes,
  bytesToBase64,
  computeKeyFingerprint,
  createVaultVerifier,
  decryptJson,
  deriveKeyFromPassphrase,
  encryptJson,
  formatRecoveryKey,
  generateSaltBase64,
  generateVaultKey,
  importRawAesKey,
  parseRecoveryKey,
  verifyVaultKey,
} from '../lib/crypto';
import { markdownToBlocks } from '../lib/markdown';
import { buildAgentIndexSyncPayload } from '../lib/agentIndex';
import {
  formatDailyDateKey,
  formatDailyNoteTitle,
  getObjectTypeDefinition,
  interpolateButtonTemplate,
  normalizeRelationIds,
  planButtonExecution,
} from '../lib/beyondNotion';
import {
  allocateNextUniqueId,
  collectDescendantBlockIds,
  computeBidirectionalRelationPatch,
} from '../lib/notionParity';
import { autoLinkTermInText, parseCsvToDatabase } from '../lib/notionFeatures';
import {
  planBatchMoveOrders,
  planBatchStylePatch,
  type BatchMoveTarget,
  type BatchStyleAction,
} from '../lib/blockSelection';
import { getValidMoveTargets } from '../lib/commandActions';
import { clampSpatialBox, clampViewport } from '../lib/spatialCanvas';
import {
  canonicalPageSnapshotSource,
  computePageSnapshotSummary,
  shouldTriggerAutoSnapshot,
} from '../lib/backupAndHistory';
import type { ImportedPagePayload } from '../lib/notionFeatures';
import { createInitialWorkspace, type PageTemplate } from '../lib/seedData';
import { createSandboxShowcaseWorkspace } from '../lib/selfHostedReleaseEngine';
import {
  createSyncChannel,
  getOrCreateDeviceId,
  loadLocalWorkspace,
  loadPendingOutbox,
  loadStoredVaultMaterial,
  saveLocalWorkspace,
  savePendingOutbox,
  saveStoredVaultMaterial,
} from '../lib/localStore';
import {
  computeHonestSyncSummary,
  evaluateDatabaseRowChangeAutomations,
  type MigrationDryRunReport,
} from '../lib/activeProjectReadiness';
import {
  createOfflineFirstAttachment,
  listAllPendingLocalAttachments,
  subscribeAttachmentUpdates,
  syncAllPendingAttachments,
} from '../lib/attachmentStore';
import { applyVerifiedProposalMutation } from '../lib/workspaceSwitchContinuity';
import {
  applyPerPageUndoDelta,
  buildInitialDatabaseRowPage,
  capturePerPageUndoDelta,
  mergeBlocksContent,
  splitBlockContentAtCursor,
  type PerPageUndoDeltaEntry,
} from '../lib/betterThanNotion';
import type { TodayPlannerPersistedState } from '../lib/todayAndLinearEngine';
import type { SyncedTodayPlannerEnvelopePayload } from '../lib/saasSwitchingEngine';

const CONTINUITY_SEED_IDS = [
  'page_proj_folio_rollout',
  'page_runtime_check_spec',
  'page_dec_compile_only',
  'page_dec_live_gate',
  'page_proj_kotor_switch',
  'page_dec_kotor_round',
  'rowpage_page_decision_ledger_dl_1',
  'rowpage_page_decision_ledger_dl_3',
] as const;

function mergeUpgradedContinuitySeedPages(
  current: WorkspaceState,
  deviceId: string
): { updated: WorkspaceState; addedPages: NotionPage[] } {
  if (typeof window !== 'undefined' && window.localStorage.getItem('folio_empty_workspace_mode') === '1') {
    return { updated: current, addedPages: [] };
  }
  const freshSeed = createInitialWorkspace(deviceId);
  const nextPages: Record<string, NotionPage> = { ...current.pages };
  const addedPages: NotionPage[] = [];

  for (const id of CONTINUITY_SEED_IDS) {
    const seedPage = freshSeed.pages[id];
    if (seedPage && !nextPages[id]) {
      nextPages[id] = seedPage;
      addedPages.push(seedPage);
    }
  }

  // Backfill savedViews & seeded row pageId links onto Decision Ledger and Product Roadmap if absent
  for (const dbPageId of ['page_decision_ledger', 'page_roadmap'] as const) {
    const existingDbPage = nextPages[dbPageId];
    const seedDbPage = freshSeed.pages[dbPageId];
    if (existingDbPage?.database && seedDbPage?.database) {
      let dbMutated = false;
      let nextDb = existingDbPage.database;
      if (!nextDb.savedViews || nextDb.savedViews.length === 0) {
        nextDb = {
          ...nextDb,
          savedViews: seedDbPage.database.savedViews,
          activeViewId: seedDbPage.database.activeViewId,
        };
        dbMutated = true;
      }
      if (dbPageId === 'page_decision_ledger') {
        const nextRows = { ...nextDb.rows };
        for (const rId of ['dl_1', 'dl_3'] as const) {
          const seedRow = seedDbPage.database.rows[rId];
          if (nextRows[rId] && seedRow?.pageId && !nextRows[rId].pageId) {
            nextRows[rId] = { ...nextRows[rId], pageId: seedRow.pageId };
            dbMutated = true;
          }
        }
        if (dbMutated) {
          nextDb = { ...nextDb, rows: nextRows };
        }
      }
      if (dbMutated) {
        const upgradedPage: NotionPage = { ...existingDbPage, database: nextDb };
        nextPages[dbPageId] = upgradedPage;
        addedPages.push(upgradedPage);
      }
    }
  }

  // Ensure existing Sprint Execution page carries continuity project metadata if missing
  const existingSprints = nextPages.page_sprints;
  const seedSprints = freshSeed.pages.page_sprints;
  if (
    existingSprints &&
    seedSprints &&
    (!existingSprints.objectType || !existingSprints.objectProperties?.outcome)
  ) {
    const enriched: NotionPage = {
      ...existingSprints,
      objectType: 'project',
      isPinnedProject: existingSprints.isPinnedProject ?? true,
      objectProperties: {
        ...(seedSprints.objectProperties ?? {}),
        ...(existingSprints.objectProperties ?? {}),
      },
    };
    nextPages.page_sprints = enriched;
    addedPages.push(enriched);
  }

  if (addedPages.length === 0) {
    return { updated: current, addedPages: [] };
  }
  return {
    updated: {
      ...current,
      pages: nextPages,
    },
    addedPages,
  };
}

export interface VaultClientState {
  ready: boolean;
  locked: boolean;
  hasPassphrase: boolean;
  fingerprint: string;
  recoveryKey: string;
  salt: string;
  keyVersion: number;
}

const COLLAB_COLORS = ['#2383E2', '#0F7B6C', '#9065B0', '#D9730D', '#E03E3E', '#448361'];

function pickCollabColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

function getInitialDisplayName(tabId: string): string {
  if (typeof window === 'undefined') return 'Workspace Author';
  const saved = window.sessionStorage.getItem('folio_collab_name') || window.localStorage.getItem('folio_collab_name');
  if (saved && saved.trim()) return saved.trim().slice(0, 40);
  return `Author ${tabId.slice(-4).toUpperCase()}`;
}

export interface UseWorkspaceEngineOptions {
  workspaceId?: string;
  onRemotePlannerPayload?: (payload: SyncedTodayPlannerEnvelopePayload) => void;
}

export function useWorkspaceEngine(options?: UseWorkspaceEngineOptions) {
  const activeWorkspaceId = (options?.workspaceId || 'default').trim() || 'default';
  const activeWorkspaceIdRef = useRef<string>(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const onRemotePlannerRef = useRef<UseWorkspaceEngineOptions['onRemotePlannerPayload']>(
    options?.onRemotePlannerPayload
  );
  onRemotePlannerRef.current = options?.onRemotePlannerPayload;

  const deviceIdRef = useRef<string>(getOrCreateDeviceId());
  const tabIdRef = useRef<string>(`tab_${Math.random().toString(36).slice(2, 8)}`);
  const hlcRef = useRef<HlcState>(createHlcState(deviceIdRef.current));
  const vaultKeyRef = useRef<CryptoKey | null>(null);
  const outboxRef = useRef<EncryptedEnvelope[]>([]);
  const syncChannelRef = useRef<ReturnType<typeof createSyncChannel> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const seenWsOpIdsRef = useRef<Set<string>>(new Set());
  const offlineSimRef = useRef<boolean>(false);
  const collabColorRef = useRef<string>(pickCollabColor(tabIdRef.current));
  const agentSyncInFlightRef = useRef<boolean>(false);
  const agentSyncPendingPagesRef = useRef<Record<string, NotionPage> | null>(null);
  const flushInFlightRef = useRef<boolean>(false);
  const flushQueuedRef = useRef<boolean>(false);
  const lastServerSeqRef = useRef<number>(0);
  const autoSnapshotMetaRef = useRef<Record<string, { lastAt: number; lastHash: string }>>({});
  const autoSnapshotTimersRef = useRef<Record<string, number>>({});

  const [workspace, setWorkspace] = useState<WorkspaceState>(() =>
    activeWorkspaceId === 'public_sandbox_demo'
      ? createSandboxShowcaseWorkspace(deviceIdRef.current)
      : createInitialWorkspace(deviceIdRef.current)
  );
  const [activePageId, setActivePageId] = useState<string>('page_welcome');
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [displayName, setDisplayNameState] = useState<string>(() =>
    getInitialDisplayName(tabIdRef.current)
  );
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [selfClientId, setSelfClientId] = useState<string | null>(null);
  const [collaborators, setCollaborators] = useState<CollaboratorPresence[]>([]);
  const [agentBoardEventTick, setAgentBoardEventTick] = useState<number>(0);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>('synced');
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [attachmentSyncStats, setAttachmentSyncStats] = useState<{ pendingCount: number; failedCount: number }>({
    pendingCount: 0,
    failedCount: 0,
  });
  const [vaultKeyMismatch, setVaultKeyMismatch] = useState<boolean>(false);
  const [isOfflineSimulated, setIsOfflineSimulated] = useState<boolean>(false);
  const [lastSyncMs, setLastSyncMs] = useState<number | null>(null);

  // Multi-step O(1) Per-Page Delta Undo/Redo history stack (up to 40 entries, coalesced on rapid typing)
  const undoStackRef = useRef<PerPageUndoDeltaEntry[]>([]);
  const redoStackRef = useRef<PerPageUndoDeltaEntry[]>([]);
  const lastUndoPushRef = useRef<{ pageId: string; ts: number }>({ pageId: '', ts: 0 });
  const [historyMeta, setHistoryMeta] = useState<{ canUndo: boolean; canRedo: boolean; undoCount: number; redoCount: number }>({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
  });
  const [vaultState, setVaultState] = useState<VaultClientState>({
    ready: false,
    locked: false,
    hasPassphrase: false,
    fingerprint: 'INITIALIZING',
    recoveryKey: '',
    salt: '',
    keyVersion: 1,
  });

  const activePageIdRef = useRef(activePageId);
  const focusedBlockIdRef = useRef(focusedBlockId);
  const displayNameRef = useRef(displayName);
  const workspacePagesRef = useRef<Record<string, NotionPage>>(workspace.pages);
  activePageIdRef.current = activePageId;
  focusedBlockIdRef.current = focusedBlockId;
  displayNameRef.current = displayName;
  workspacePagesRef.current = workspace.pages;
  if (workspace.lastServerSeq > lastServerSeqRef.current) {
    lastServerSeqRef.current = workspace.lastServerSeq;
  }

  const setDisplayName = useCallback((name: string) => {
    const trimmed = name.trim().slice(0, 40) || 'Workspace Author';
    setDisplayNameState(trimmed);
    try {
      window.sessionStorage.setItem('folio_collab_name', trimmed);
      window.localStorage.setItem('folio_collab_name', trimmed);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const nextHlc = useCallback(() => {
    const res = tickHlc(hlcRef.current, Date.now());
    hlcRef.current = res.next;
    return res.hlc;
  }, []);

  const syncAgentIndex = useCallback(async (pagesMap: Record<string, NotionPage>) => {
    if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }

    // Coalesce concurrent calls so rapid edits/revocations never race out-of-order
    agentSyncPendingPagesRef.current = pagesMap;
    if (agentSyncInFlightRef.current) {
      return;
    }

    agentSyncInFlightRef.current = true;
    try {
      while (agentSyncPendingPagesRef.current) {
        if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          agentSyncPendingPagesRef.current = null;
          break;
        }
        const snapshot = agentSyncPendingPagesRef.current;
        agentSyncPendingPagesRef.current = null;
        const payload = buildAgentIndexSyncPayload(snapshot);
        await fetch('/api/agent-index/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pages: payload }),
        });
      }
    } catch {
      // Offline or unreachable — will retry on next sync
    } finally {
      agentSyncInFlightRef.current = false;
    }
  }, []);

  const sha256HexClient = useCallback(async (text: string): Promise<string> => {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(16, '0');
  }, []);

  const saveEncryptedPageSnapshot = useCallback(
    async (
      page: NotionPage,
      options?: {
        reason?: string;
        triggerKind?: 'auto' | 'manual' | 'pre_restore' | 'pre_trash';
      }
    ): Promise<{ ok: boolean; deduplicated?: boolean; versions?: PageVersionSnapshotRecord[]; snapshot?: PageVersionSnapshotRecord }> => {
      const key = vaultKeyRef.current;
      if (!key) return { ok: false };
      if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return { ok: false };
      }

      const triggerKind = options?.triggerKind ?? 'manual';
      const canonical = canonicalPageSnapshotSource(page);
      const contentHash = await sha256HexClient(canonical);

      if (triggerKind === 'auto') {
        const meta = autoSnapshotMetaRef.current[page.id];
        const gate = shouldTriggerAutoSnapshot({
          lastSnapshotAt: meta?.lastAt ?? null,
          lastContentHash: meta?.lastHash ?? null,
          currentContentHash: contentHash,
          now: Date.now(),
          minIntervalMs: 60_000,
        });
        if (!gate.shouldSave) {
          return { ok: true, deduplicated: true };
        }
      }

      try {
        const encrypted = await encryptJson(key, page);
        const summary = computePageSnapshotSummary(page);
        const res = await fetch(`/api/pages/${encodeURIComponent(page.id)}/versions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            snapshotMode: 'encrypted_full',
            triggerKind,
            icon: page.icon || '📄',
            authorName: displayNameRef.current || 'Workspace Author',
            reason: options?.reason,
            encryptedPayload: encrypted.ciphertext,
            payloadIv: encrypted.iv,
            keyVersion: vaultState.keyVersion,
            contentHash,
            pageType: summary.pageType,
            blockCount: summary.blockCount,
            rowCount: summary.rowCount,
          }),
        });
        if (!res.ok) return { ok: false };
        const data = await res.json();
        autoSnapshotMetaRef.current[page.id] = { lastAt: Date.now(), lastHash: contentHash };
        return {
          ok: true,
          deduplicated: Boolean(data.deduplicated),
          snapshot: data.snapshot as PageVersionSnapshotRecord | undefined,
          versions: (data.versions || []) as PageVersionSnapshotRecord[],
        };
      } catch {
        return { ok: false };
      }
    },
    [sha256HexClient, vaultState.keyVersion]
  );

  const scheduleAutoSnapshot = useCallback(
    (page: NotionPage) => {
      if (typeof window === 'undefined' || page.isTrashed) return;
      const existingTimer = autoSnapshotTimersRef.current[page.id];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }
      autoSnapshotTimersRef.current[page.id] = window.setTimeout(() => {
        delete autoSnapshotTimersRef.current[page.id];
        const latestPage = workspacePagesRef.current[page.id];
        if (!latestPage || latestPage.isTrashed) return;
        void saveEncryptedPageSnapshot(latestPage, {
          triggerKind: 'auto',
          reason: 'Automatic E2EE checkpoint',
        });
      }, 15_000);
    },
    [saveEncryptedPageSnapshot]
  );

  const decryptPageSnapshot = useCallback(
    async (snapshot: PageVersionSnapshotRecord): Promise<NotionPage | null> => {
      if (snapshot.snapshotMode !== 'encrypted_full') return null;
      const key = vaultKeyRef.current;
      if (!key || !snapshot.encryptedPayload || !snapshot.payloadIv) return null;
      try {
        const page = await decryptJson<NotionPage>(key, snapshot.payloadIv, snapshot.encryptedPayload);
        return page && page.id ? page : null;
      } catch {
        return null;
      }
    },
    []
  );

  const flushOutboxAndPull = useCallback(
    async (currentWs?: WorkspaceState) => {
      if (activeWorkspaceIdRef.current === 'public_sandbox_demo') {
        setSyncStatus('synced');
        return;
      }
      const key = vaultKeyRef.current;
      if (!key) return;
      if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setSyncStatus('offline');
        return;
      }

      if (currentWs && currentWs.lastServerSeq > lastServerSeqRef.current) {
        lastServerSeqRef.current = currentWs.lastServerSeq;
      }

      // Coalesce concurrent sync triggers so rapid edits or multi-write MCP batches never cause a request storm
      if (flushInFlightRef.current) {
        flushQueuedRef.current = true;
        return;
      }

      flushInFlightRef.current = true;
      const start = performance.now();
      setSyncStatus('syncing');

      try {
        let passes = 0;
        do {
          flushQueuedRef.current = false;
          passes += 1;

          // 1. Push any queued encrypted CRDT envelopes in bounded chunks (<= 150 per request)
          if (outboxRef.current.length > 0) {
            const pendingAll = [...outboxRef.current];
            const CHUNK_SIZE = 150;
            for (let offset = 0; offset < pendingAll.length; offset += CHUNK_SIZE) {
              const batch = pendingAll.slice(offset, offset + CHUNK_SIZE);
              const wsId = activeWorkspaceIdRef.current;
              const pushRes = await fetch('/api/sync/push', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                  workspaceId: wsId,
                  envelopes: batch,
                }),
              });
              if (!pushRes.ok) {
                break;
              }
              const pushedIds = new Set(batch.map((e) => e.opId ?? e.id));
              outboxRef.current = outboxRef.current.filter(
                (e) => !pushedIds.has(e.opId ?? e.id)
              );
              setPendingCount(outboxRef.current.length);
              await savePendingOutbox(outboxRef.current, wsId);
            }
          }

          // 2. Pull remote encrypted envelopes from SQLite (using monotonic lastServerSeqRef)
          const wsId = activeWorkspaceIdRef.current;
          const sinceSeq = Math.max(lastServerSeqRef.current, currentWs?.lastServerSeq ?? 0);
          const pullRes = await fetch(
            `/api/sync/pull?workspaceId=${encodeURIComponent(wsId)}&sinceSeq=${sinceSeq}`,
            { credentials: 'same-origin' }
          );
        if (pullRes.ok) {
          const data = (await pullRes.json()) as {
            latestSeq: number;
            envelopes: EncryptedEnvelope[];
          };

          const decryptedPages: NotionPage[] = [];
          for (const env of data.envelopes) {
            try {
              if (env.entityType === 'today_planner') {
                const plannerPayload = await decryptJson<SyncedTodayPlannerEnvelopePayload>(
                  key,
                  env.iv,
                  env.ciphertext
                );
                if (plannerPayload && plannerPayload.planner) {
                  hlcRef.current = receiveHlc(hlcRef.current, env.hlc, Date.now()).next;
                  onRemotePlannerRef.current?.(plannerPayload);
                }
                continue;
              }
              const page = await decryptJson<NotionPage>(key, env.iv, env.ciphertext);
              if (page && page.id) {
                hlcRef.current = receiveHlc(hlcRef.current, page.hlc, Date.now()).next;
                decryptedPages.push(page);
              }
            } catch {
              // Encrypted with a different vault key version; record key mismatch if newer keyVersion
              if ((env.keyVersion ?? 1) > vaultState.keyVersion) {
                setVaultKeyMismatch(true);
              }
            }
          }

          if (data.latestSeq > lastServerSeqRef.current) {
            lastServerSeqRef.current = data.latestSeq;
          }

          if (decryptedPages.length > 0 || data.latestSeq > sinceSeq) {
            setWorkspace((prev) => {
              const nextPages = { ...prev.pages };
              for (const remotePage of decryptedPages) {
                nextPages[remotePage.id] = mergePage(nextPages[remotePage.id], remotePage);
              }
              const baseUpdated: WorkspaceState = {
                ...prev,
                pages: nextPages,
                lastServerSeq: Math.max(prev.lastServerSeq, data.latestSeq),
              };
              const { updated } =
                wsId === 'default'
                  ? mergeUpgradedContinuitySeedPages(baseUpdated, deviceIdRef.current)
                  : { updated: baseUpdated };
              void saveLocalWorkspace(updated, wsId);
              return updated;
            });
          }
        }

        // 3. Pull any MCP agent handoff or Context Compactor writebacks queued for E2EE pages and merge cleanly
        const mcpWritesRes = await fetch('/api/mcp/pending-writes');
        if (mcpWritesRes.ok) {
          const mcpData = (await mcpWritesRes.json()) as { writes?: McpPendingPageWriteRecord[] };
          const pendingWrites = mcpData.writes ?? [];
          if (pendingWrites.length > 0) {
            const ackIds: string[] = [];
            const mutatedForSync: NotionPage[] = [];
            let nextPagesSnapshot: Record<string, NotionPage> | null = null;

            setWorkspace((prev) => {
              const nextPages = { ...prev.pages };
              let changed = false;
              for (const w of pendingWrites) {
                const target = nextPages[w.pageId];
                if (!target || target.isTrashed) continue;
                const parsedBlocks = markdownToBlocks(w.markdownPayload, () => nextHlc());
                if (parsedBlocks.length === 0) {
                  ackIds.push(w.id);
                  continue;
                }
                const hlc = nextHlc();

                if (w.operation === 'replace_with_digest' || w.operation === 'restore_verbatim') {
                  const replacementBlocks: Record<string, NotionBlock> = {};
                  let prevOrder: string | null = null;
                  parsedBlocks.forEach((pb, idx) => {
                    const orderKey = generateOrderKey(prevOrder, null);
                    prevOrder = orderKey;
                    const bId = `blk_cmp_${w.id.slice(-6)}_${idx}`;
                    replacementBlocks[bId] = {
                      ...pb,
                      id: bId,
                      order: orderKey,
                      hlc,
                    };
                  });

                  const rawMeta = w.meta ?? {};
                  const compactedMeta =
                    w.operation === 'replace_with_digest'
                      ? {
                          archiveId: String(w.archiveId || rawMeta.archiveId || ''),
                          originalChars: Number(rawMeta.originalChars || 0),
                          digestChars: Number(rawMeta.digestChars || w.markdownPayload.length),
                          triggerReason: String(rawMeta.triggerReason || 'auto'),
                          isShelvedFromSearch: Boolean(rawMeta.isShelvedFromSearch),
                          compactedAt: String(rawMeta.compactedAt || w.createdAt),
                          ...(typeof rawMeta.sweptTodoCount === 'number'
                            ? { sweptTodoCount: rawMeta.sweptTodoCount }
                            : {}),
                          ...(typeof rawMeta.linkedSuccessorId === 'string' && rawMeta.linkedSuccessorId
                            ? { linkedSuccessorId: rawMeta.linkedSuccessorId }
                            : {}),
                        }
                      : null;

                  const updatedPage: NotionPage = {
                    ...target,
                    blocks: replacementBlocks,
                    compactedMeta,
                    updatedAt: Date.now(),
                    hlc,
                  };
                  nextPages[w.pageId] = updatedPage;
                  mutatedForSync.push(updatedPage);
                  ackIds.push(w.id);
                  changed = true;
                  continue;
                }

                const ordered = getOrderedBlocks(target);
                let tailOrder = ordered.length > 0 ? ordered[ordered.length - 1].order : null;
                const nextBlocks = { ...target.blocks };
                parsedBlocks.forEach((pb, idx) => {
                  const orderKey = generateOrderKey(tailOrder, null);
                  tailOrder = orderKey;
                  const bId = `blk_mcp_${w.id.slice(-6)}_${idx}`;
                  nextBlocks[bId] = {
                    ...pb,
                    id: bId,
                    order: orderKey,
                    hlc,
                  };
                });
                const updatedPage: NotionPage = {
                  ...target,
                  blocks: nextBlocks,
                  updatedAt: Date.now(),
                  hlc,
                };
                nextPages[w.pageId] = updatedPage;
                mutatedForSync.push(updatedPage);
                ackIds.push(w.id);
                changed = true;
              }
              if (!changed) return prev;
              nextPagesSnapshot = nextPages;
              workspacePagesRef.current = nextPages;
              const nextWs: WorkspaceState = {
                ...prev,
                pages: nextPages,
              };
              void saveLocalWorkspace(nextWs, wsId);
              return nextWs;
            });

            // Acknowledge applied MCP writes BEFORE pushing encrypted outbox so no concurrent pull re-applies them
            const uniqueAckIds = Array.from(new Set(ackIds));
            for (const id of uniqueAckIds) {
              await fetch(`/api/mcp/pending-writes/${encodeURIComponent(id)}/ack`, {
                method: 'POST',
              }).catch(() => {});
            }

            // Encrypt mutated pages outside React state updater and coalesce into a single follow-up push
            if (mutatedForSync.length > 0) {
              const dedupedByPage = new Map<string, NotionPage>();
              for (const mp of mutatedForSync) {
                dedupedByPage.set(mp.id, mp);
              }
              const envelopes: EncryptedEnvelope[] = [];
              for (const page of dedupedByPage.values()) {
                const { iv, ciphertext } = await encryptJson(key, page);
                envelopes.push({
                  id: `rec_${page.id}`,
                  opId: `${page.id}:${page.hlc}`,
                  entityType: 'page',
                  entityId: page.id,
                  hlc: page.hlc,
                  deviceId: deviceIdRef.current,
                  keyVersion: vaultState.keyVersion,
                  iv,
                  ciphertext,
                  deleted: page.isTrashed,
                });
              }
              const touched = new Set(dedupedByPage.keys());
              outboxRef.current = [
                ...outboxRef.current.filter((e) => !touched.has(e.entityId)),
                ...envelopes,
              ];
              setPendingCount(outboxRef.current.length);
              await savePendingOutbox(outboxRef.current, wsId);
              flushQueuedRef.current = true;
            }

            if (nextPagesSnapshot) {
              void syncAgentIndex(nextPagesSnapshot);
            }
          }
        }
        } while (flushQueuedRef.current && passes < 3);

        // 4. Sync pending attachments and refresh counts
        await syncAllPendingAttachments().catch(() => {});
        const remainingAtts = await listAllPendingLocalAttachments().catch(() => []);
        setAttachmentSyncStats({
          pendingCount: remainingAtts.filter((a) => a.syncState === 'pending_upload').length,
          failedCount: remainingAtts.filter((a) => a.syncState === 'sync_error').length,
        });

        setLastSyncMs(Math.max(1, Math.round(performance.now() - start)));
        setSyncStatus(outboxRef.current.length > 0 ? 'pending' : 'synced');
      } catch {
        setSyncStatus('offline');
      } finally {
        flushInFlightRef.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nextHlc, syncAgentIndex, vaultState.keyVersion]
  );

  useEffect(() => {
    let cancelled = false;
    const refreshAttStats = async () => {
      const pending = await listAllPendingLocalAttachments().catch(() => []);
      if (cancelled) return;
      setAttachmentSyncStats({
        pendingCount: pending.filter((a) => a.syncState === 'pending_upload').length,
        failedCount: pending.filter((a) => a.syncState === 'sync_error').length,
      });
    };
    void refreshAttStats();
    const unsub = subscribeAttachmentUpdates(() => {
      void refreshAttStats();
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const enqueueEncryptedPage = useCallback(
    async (page: NotionPage, fullPagesMap: Record<string, NotionPage>) => {
      if (activeWorkspaceIdRef.current === 'public_sandbox_demo') return;
      const key = vaultKeyRef.current;
      if (!key) return;
      const { iv, ciphertext } = await encryptJson(key, page);
      const envelope: EncryptedEnvelope = {
        id: `rec_${page.id}`,
        opId: `${page.id}:${page.hlc}`,
        entityType: 'page',
        entityId: page.id,
        hlc: page.hlc,
        deviceId: deviceIdRef.current,
        keyVersion: vaultState.keyVersion,
        iv,
        ciphertext,
        deleted: page.isTrashed,
      };

      // Deduplicate outbox by entityId keeping latest HLC
      const filtered = outboxRef.current.filter((e) => e.entityId !== page.id);
      filtered.push(envelope);
      outboxRef.current = filtered;
      setPendingCount(filtered.length);
      await savePendingOutbox(filtered, activeWorkspaceIdRef.current);

      if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setSyncStatus('offline');
        return;
      }

      // Broadcast encrypted CRDT envelope immediately to live WebSocket collaborators
      if (envelope.opId) {
        seenWsOpIdsRef.current.add(envelope.opId);
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'crdt:envelope', envelope }));
        } catch {
          // Will still sync via HTTP outbox push below
        }
      }

      void flushOutboxAndPull();
      void syncAgentIndex(fullPagesMap);
    },
    [flushOutboxAndPull, syncAgentIndex, vaultState.keyVersion]
  );

  const syncEncryptedPlannerState = useCallback(
    async (planner: TodayPlannerPersistedState, updatedAtMs = Date.now()) => {
      if (activeWorkspaceIdRef.current === 'public_sandbox_demo') return;
      const key = vaultKeyRef.current;
      if (!key) return;
      const hlc = nextHlc();
      const payload: SyncedTodayPlannerEnvelopePayload = {
        schemaVersion: 1,
        updatedAtMs,
        deviceId: deviceIdRef.current,
        planner,
      };
      const { iv, ciphertext } = await encryptJson(key, payload);
      const envelope: EncryptedEnvelope = {
        id: 'rec_today_planner_v1',
        opId: `planner_v1:${hlc}`,
        entityType: 'today_planner',
        entityId: 'planner_v1',
        hlc,
        deviceId: deviceIdRef.current,
        keyVersion: vaultState.keyVersion,
        iv,
        ciphertext,
        deleted: false,
      };

      const filtered = outboxRef.current.filter(
        (e) => !(e.entityType === 'today_planner' && e.entityId === 'planner_v1')
      );
      filtered.push(envelope);
      outboxRef.current = filtered;
      setPendingCount(filtered.length);
      await savePendingOutbox(filtered, activeWorkspaceIdRef.current);

      if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setSyncStatus('offline');
        return;
      }

      if (envelope.opId) {
        seenWsOpIdsRef.current.add(envelope.opId);
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'crdt:envelope', envelope }));
        } catch {
          // Will still sync via HTTP outbox push below
        }
      }

      void flushOutboxAndPull();
    },
    [flushOutboxAndPull, nextHlc, vaultState.keyVersion]
  );

  const enqueueEncryptedPagesBatch = useCallback(
    async (pages: NotionPage[], fullPagesMap: Record<string, NotionPage>) => {
      if (pages.length === 0 || activeWorkspaceIdRef.current === 'public_sandbox_demo') return;
      const key = vaultKeyRef.current;
      if (!key) return;

      const envelopes: EncryptedEnvelope[] = [];
      const touchedIds = new Set<string>();
      for (const page of pages) {
        const { iv, ciphertext } = await encryptJson(key, page);
        touchedIds.add(page.id);
        envelopes.push({
          id: `rec_${page.id}`,
          opId: `${page.id}:${page.hlc}`,
          entityType: 'page',
          entityId: page.id,
          hlc: page.hlc,
          deviceId: deviceIdRef.current,
          keyVersion: vaultState.keyVersion,
          iv,
          ciphertext,
          deleted: page.isTrashed,
        });
      }

      const filtered = outboxRef.current.filter((e) => !touchedIds.has(e.entityId));
      filtered.push(...envelopes);
      outboxRef.current = filtered;
      setPendingCount(filtered.length);
      await savePendingOutbox(filtered);

      if (offlineSimRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setSyncStatus('offline');
        return;
      }

      for (const envelope of envelopes) {
        if (envelope.opId) {
          seenWsOpIdsRef.current.add(envelope.opId);
        }
      }
      if (
        envelopes.length <= 40 &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        for (const envelope of envelopes) {
          try {
            wsRef.current.send(JSON.stringify({ type: 'crdt:envelope', envelope }));
          } catch {
            break;
          }
        }
      }

      void flushOutboxAndPull();
      void syncAgentIndex(fullPagesMap);
    },
    [flushOutboxAndPull, syncAgentIndex, vaultState.keyVersion]
  );

  // Real-Time WebSocket Collaboration Hub (/ws/collab): Presence + Encrypted CRDT + Agent Board
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      isOfflineSimulated ||
      activeWorkspaceId === 'public_sandbox_demo'
    ) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      setCollaborators([]);
      return;
    }

    let closedByCleanup = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup || offlineSimRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/collab`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'room:join',
            workspaceId: activeWorkspaceIdRef.current,
            deviceId: deviceIdRef.current,
            displayName: displayNameRef.current,
            color: collabColorRef.current,
            pageId: activePageIdRef.current,
            focusedBlockId: focusedBlockIdRef.current,
          })
        );
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          if (msg.type === 'room:joined' && typeof msg.clientId === 'string') {
            setSelfClientId(msg.clientId);
            return;
          }
          if (msg.type === 'presence:update' && Array.isArray(msg.collaborators)) {
            setCollaborators(msg.collaborators as CollaboratorPresence[]);
            return;
          }
          if (msg.type === 'agent_board:event') {
            setAgentBoardEventTick((t) => t + 1);
            if (msg.action === 'compactor:page_write_queued') {
              void flushOutboxAndPull();
            }
            return;
          }
          if (msg.type === 'crdt:envelope' && msg.envelope && typeof msg.envelope === 'object') {
            const env = msg.envelope as EncryptedEnvelope;
            const key = vaultKeyRef.current;
            if (!key) return;
            if (env.opId && seenWsOpIdsRef.current.has(env.opId)) return;
            if (env.opId) seenWsOpIdsRef.current.add(env.opId);
            try {
              if (env.entityType === 'today_planner') {
                const plannerPayload = await decryptJson<SyncedTodayPlannerEnvelopePayload>(
                  key,
                  env.iv,
                  env.ciphertext
                );
                if (plannerPayload && plannerPayload.planner) {
                  hlcRef.current = receiveHlc(hlcRef.current, env.hlc, Date.now()).next;
                  onRemotePlannerRef.current?.(plannerPayload);
                }
                return;
              }
              const remotePage = await decryptJson<NotionPage>(key, env.iv, env.ciphertext);
              if (remotePage && remotePage.id) {
                const received = receiveHlc(hlcRef.current, remotePage.hlc, Date.now());
                hlcRef.current = received.next;
                setWorkspace((prev) => {
                  const mergedPage = mergePage(prev.pages[remotePage.id], remotePage);
                  const updated: WorkspaceState = {
                    ...prev,
                    pages: { ...prev.pages, [remotePage.id]: mergedPage },
                    lastHlc: received.hlc,
                  };
                  void saveLocalWorkspace(updated, activeWorkspaceIdRef.current);
                  return updated;
                });
              }
            } catch {
              // Envelope encrypted under a different vault key version — safely ignore
            }
          }
        } catch {
          // Ignore malformed WS messages
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (wsRef.current === ws) wsRef.current = null;
        if (!closedByCleanup && !offlineSimRef.current) {
          attempt += 1;
          const delay = Math.min(8000, 600 * Math.pow(1.6, attempt));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };

      ws.onerror = () => {
        // Handled by onclose reconnect
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isOfflineSimulated, activeWorkspaceId]);

  // Sync local cursor/page presence to live WebSocket collaborators
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !wsConnected) return;
    try {
      ws.send(
        JSON.stringify({
          type: 'presence:cursor',
          pageId: activePageId,
          focusedBlockId,
          displayName,
        })
      );
    } catch {
      // Ignore send errors on closing socket
    }
  }, [activePageId, focusedBlockId, displayName, wsConnected]);

  // Boot sequence: instant local hydration + E2EE key initialization + background SQLite sync
  useEffect(() => {
    let cancelled = false;

    async function init() {
      const wsId = activeWorkspaceId;
      const [localWs, savedOutbox, storedVault] = await Promise.all([
        loadLocalWorkspace(wsId),
        loadPendingOutbox(wsId),
        loadStoredVaultMaterial(wsId),
      ]);

      if (cancelled) return;

      const isSandboxDemo = wsId === 'public_sandbox_demo';
      const rawWs =
        localWs ??
        (isSandboxDemo
          ? createSandboxShowcaseWorkspace(deviceIdRef.current)
          : createInitialWorkspace(deviceIdRef.current));
      const { updated: initialWs, addedPages: upgradedSeedPages } =
        wsId === 'default'
          ? mergeUpgradedContinuitySeedPages(rawWs, deviceIdRef.current)
          : { updated: rawWs, addedPages: [] as NotionPage[] };
      if (initialWs.lastHlc) {
        hlcRef.current = receiveHlc(hlcRef.current, initialWs.lastHlc, Date.now()).next;
      }
      setWorkspace(initialWs);
      outboxRef.current = isSandboxDemo ? [] : savedOutbox;
      setPendingCount(isSandboxDemo ? 0 : savedOutbox.length);

      // Keep activePageId pointing to an existing non-trashed page
      const activeExists = initialWs.pages.page_welcome && !initialWs.pages.page_welcome.isTrashed;
      if (!activeExists) {
        const firstVisible = Object.values(initialWs.pages).find((p) => !p.isTrashed);
        if (firstVisible) setActivePageId(firstVisible.id);
      }

      // Initialize E2EE Vault Key
      let salt = storedVault.saltBase64 || generateSaltBase64();

      if (isSandboxDemo) {
        const generated = await generateVaultKey();
        vaultKeyRef.current = generated.key;
        setVaultState({
          ready: true,
          locked: false,
          hasPassphrase: false,
          fingerprint: generated.fingerprint,
          recoveryKey: generated.recoveryKey,
          salt,
          keyVersion: 1,
        });
        await saveLocalWorkspace(initialWs, wsId);
        setSyncStatus('synced');
        return;
      }

      // Check server vault metadata if online
      let serverVaultMeta: {
        salt: string;
        keyFingerprint: string;
        keyVersion: number;
        hasPassphrase: boolean;
        verifierIv?: string | null;
        verifierCipher?: string | null;
      } | null = null;
      let serverRecordCount = 0;

      try {
        const metaRes = await fetch(
          `/api/vault/meta?workspaceId=${encodeURIComponent(wsId)}`,
          { credentials: 'same-origin' }
        );
        if (metaRes.ok) {
          const json = await metaRes.json();
          serverVaultMeta = json.vault;
          serverRecordCount = json.stats?.encryptedRecords ?? 0;
          if (serverVaultMeta?.salt) salt = serverVaultMeta.salt;
        }
      } catch {
        // Offline boot is completely fine
      }

      if (storedVault.passphraseProtected && !storedVault.rawKeyBase64) {
        setVaultState({
          ready: true,
          locked: true,
          hasPassphrase: true,
          fingerprint: serverVaultMeta?.keyFingerprint ?? 'LOCKED',
          recoveryKey: '',
          salt,
          keyVersion: serverVaultMeta?.keyVersion ?? 1,
        });
        return;
      }

      let rawBytes: Uint8Array;
      let key: CryptoKey;
      let recoveryKey: string;
      let fingerprint: string;

      if (storedVault.rawKeyBase64) {
        rawBytes = base64ToBytes(storedVault.rawKeyBase64);
        key = await importRawAesKey(rawBytes);
        recoveryKey = formatRecoveryKey(rawBytes);
        fingerprint = await computeKeyFingerprint(rawBytes);
      } else {
        const generated = await generateVaultKey();
        rawBytes = generated.rawBytes;
        key = generated.key;
        recoveryKey = generated.recoveryKey;
        fingerprint = generated.fingerprint;
        await saveStoredVaultMaterial(
          {
            rawKeyBase64: bytesToBase64(rawBytes),
            saltBase64: salt,
            passphraseProtected: false,
          },
          wsId
        );
      }

      vaultKeyRef.current = key;
      setVaultState({
        ready: true,
        locked: false,
        hasPassphrase: storedVault.passphraseProtected,
        fingerprint,
        recoveryKey,
        salt,
        keyVersion: serverVaultMeta?.keyVersion ?? 1,
      });

      // Register vault metadata on server if first time
      if (!serverVaultMeta) {
        try {
          await fetch('/api/vault/meta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
              workspaceId: wsId,
              name: initialWs.workspaceName,
              salt,
              keyFingerprint: fingerprint,
              keyVersion: 1,
            }),
          });
        } catch {
          // Offline
        }
      }

      // If SQLite is empty, encrypt & seed initial pages into SQLite now
      if (serverRecordCount === 0) {
        const seedEnvelopes: EncryptedEnvelope[] = [];
        for (const page of Object.values(initialWs.pages)) {
          const { iv, ciphertext } = await encryptJson(key, page);
          seedEnvelopes.push({
            id: `rec_${page.id}`,
            opId: `${page.id}:${page.hlc}`,
            entityType: 'page',
            entityId: page.id,
            hlc: page.hlc,
            deviceId: deviceIdRef.current,
            keyVersion: 1,
            iv,
            ciphertext,
            deleted: page.isTrashed,
          });
        }
        outboxRef.current = [...outboxRef.current, ...seedEnvelopes];
        setPendingCount(outboxRef.current.length);
      } else if (upgradedSeedPages.length > 0) {
        const upgradeEnvelopes: EncryptedEnvelope[] = [];
        for (const page of upgradedSeedPages) {
          const { iv, ciphertext } = await encryptJson(key, page);
          upgradeEnvelopes.push({
            id: `rec_${page.id}`,
            opId: `${page.id}:${page.hlc}`,
            entityType: 'page',
            entityId: page.id,
            hlc: page.hlc,
            deviceId: deviceIdRef.current,
            keyVersion: serverVaultMeta?.keyVersion ?? 1,
            iv,
            ciphertext,
            deleted: page.isTrashed,
          });
        }
        outboxRef.current = [...outboxRef.current, ...upgradeEnvelopes];
        setPendingCount(outboxRef.current.length);
      }

      await saveLocalWorkspace(initialWs, wsId);
      await flushOutboxAndPull(initialWs);
      if (wsId === 'default') {
        await syncAgentIndex(workspacePagesRef.current);
      }
    }

    void init();

    // Cross-tab BroadcastChannel CRDT sync
    const channel = createSyncChannel((msg) => {
      if (msg.senderTabId === tabIdRef.current) return;
      setWorkspace((prev) => {
        const merged = mergeWorkspaces(prev, msg.state);
        void saveLocalWorkspace(merged, activeWorkspaceIdRef.current);
        return merged;
      });
    });
    syncChannelRef.current = channel;

    const handleOnline = () => {
      if (!offlineSimRef.current) {
        void flushOutboxAndPull();
      }
    };
    const handleOffline = () => setSyncStatus('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      cancelled = true;
      channel.close();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushOutboxAndPull, syncAgentIndex, activeWorkspaceId]);

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
      undoCount: undoStackRef.current.length,
      redoCount: redoStackRef.current.length,
    });
  }, []);

  const pushUndoSnapshot = useCallback(
    (
      pagesSnapshot: Record<string, NotionPage>,
      touchedIdsOrPrimaryId: string | readonly string[],
      label: string,
      coalesce = false
    ) => {
      const touchedIds =
        typeof touchedIdsOrPrimaryId === 'string'
          ? [touchedIdsOrPrimaryId]
          : touchedIdsOrPrimaryId;
      const primaryId = touchedIds[0] ?? '';
      const now = Date.now();
      if (
        coalesce &&
        touchedIds.length === 1 &&
        lastUndoPushRef.current.pageId === primaryId &&
        now - lastUndoPushRef.current.ts < 850 &&
        undoStackRef.current.length > 0
      ) {
        lastUndoPushRef.current.ts = now;
        return;
      }
      const deltaEntry = capturePerPageUndoDelta(pagesSnapshot, touchedIds, label);
      undoStackRef.current = [...undoStackRef.current.slice(-39), deltaEntry];
      redoStackRef.current = [];
      lastUndoPushRef.current = { pageId: primaryId, ts: now };
      syncHistoryMeta();
    },
    [syncHistoryMeta]
  );

  // Core atomic local mutation helper (0ms UI latency + CRDT + Broadcast + async E2EE sync)
  const mutatePage = useCallback(
    (
      pageId: string,
      updater: (page: NotionPage, hlc: string) => NotionPage,
      options?: { coalesceUndo?: boolean; label?: string }
    ) => {
      const hlc = nextHlc();
      setWorkspace((prev) => {
        const target = prev.pages[pageId];
        if (!target) return prev;
        const updatedPage = updater(target, hlc);
        if (updatedPage === target) return prev;

        // If this is a database row page and its title/icon changed, mirror onto parent database row
        let syncedParentDbPage: NotionPage | null = null;
        if (
          updatedPage.isDatabaseRowPage &&
          updatedPage.sourceDatabasePageId &&
          updatedPage.sourceRowId &&
          (updatedPage.title !== target.title || updatedPage.icon !== target.icon)
        ) {
          const parentDbPage = prev.pages[updatedPage.sourceDatabasePageId];
          const parentRow = parentDbPage?.database?.rows[updatedPage.sourceRowId];
          const titleProp =
            parentDbPage?.database?.properties.find((p) => p.type === 'title') ??
            parentDbPage?.database?.properties[0];
          if (parentDbPage?.database && parentRow && titleProp) {
            syncedParentDbPage = {
              ...parentDbPage,
              database: {
                ...parentDbPage.database,
                rows: {
                  ...parentDbPage.database.rows,
                  [parentRow.id]: {
                    ...parentRow,
                    icon: updatedPage.icon,
                    properties: {
                      ...parentRow.properties,
                      [titleProp.id]: updatedPage.title,
                    },
                    propertyHlcs: {
                      ...(parentRow.propertyHlcs ?? {}),
                      [titleProp.id]: hlc,
                    },
                    updatedAt: Date.now(),
                    hlc,
                  },
                },
                hlc,
              },
              updatedAt: Date.now(),
              hlc,
            };
          }
        }

        const touchedIds = syncedParentDbPage
          ? [pageId, syncedParentDbPage.id]
          : [pageId];
        pushUndoSnapshot(
          prev.pages,
          touchedIds,
          options?.label ?? 'Edit page',
          Boolean(options?.coalesceUndo)
        );
        const nextPages = {
          ...prev.pages,
          [pageId]: updatedPage,
          ...(syncedParentDbPage ? { [syncedParentDbPage.id]: syncedParentDbPage } : {}),
        };
        workspacePagesRef.current = nextPages;
        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: hlc,
        };
        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        void enqueueEncryptedPage(updatedPage, nextPages);
        if (syncedParentDbPage) {
          void enqueueEncryptedPage(syncedParentDbPage, nextPages);
        }
        scheduleAutoSnapshot(updatedPage);
        return nextWs;
      });
    },
    [enqueueEncryptedPage, nextHlc, pushUndoSnapshot, scheduleAutoSnapshot]
  );

  const undo = useCallback(() => {
    const entry = undoStackRef.current.pop();
    if (!entry) return false;
    const hlc = nextHlc();
    lastUndoPushRef.current = { pageId: '', ts: 0 };

    setWorkspace((prev) => {
      const { nextPages, inverseEntry, changedPages } = applyPerPageUndoDelta({
        currentPages: prev.pages,
        entry,
        hlc,
      });
      redoStackRef.current = [...redoStackRef.current.slice(-39), inverseEntry];
      syncHistoryMeta();
      workspacePagesRef.current = nextPages;
      const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: hlc };
      void saveLocalWorkspace(nextWs);
      syncChannelRef.current?.post({
        type: 'CRDT_WORKSPACE_UPDATE',
        deviceId: deviceIdRef.current,
        senderTabId: tabIdRef.current,
        state: nextWs,
      });
      for (const p of changedPages) {
        void enqueueEncryptedPage(p, nextPages);
      }
      return nextWs;
    });
    return true;
  }, [enqueueEncryptedPage, nextHlc, syncHistoryMeta]);

  const redo = useCallback(() => {
    const entry = redoStackRef.current.pop();
    if (!entry) return false;
    const hlc = nextHlc();
    lastUndoPushRef.current = { pageId: '', ts: 0 };

    setWorkspace((prev) => {
      const { nextPages, inverseEntry, changedPages } = applyPerPageUndoDelta({
        currentPages: prev.pages,
        entry,
        hlc,
      });
      undoStackRef.current = [...undoStackRef.current.slice(-39), inverseEntry];
      syncHistoryMeta();
      workspacePagesRef.current = nextPages;
      const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: hlc };
      void saveLocalWorkspace(nextWs);
      syncChannelRef.current?.post({
        type: 'CRDT_WORKSPACE_UPDATE',
        deviceId: deviceIdRef.current,
        senderTabId: tabIdRef.current,
        state: nextWs,
      });
      for (const p of changedPages) {
        void enqueueEncryptedPage(p, nextPages);
      }
      return nextWs;
    });
    return true;
  }, [enqueueEncryptedPage, nextHlc, syncHistoryMeta]);

  const createPage = useCallback(
    (options?: {
      parentId?: string | null;
      title?: string;
      icon?: string;
      pageType?: 'page' | 'database';
      cover?: string | null;
      blocks?: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'> & { id?: string }>;
      database?: NotionDatabase;
      mcpExposed?: boolean;
      tags?: string[];
      objectType?: ObjectTypeId;
      objectProperties?: Record<string, PropertyValue>;
      dailyDate?: string;
      skillEnabled?: boolean;
      skillUses?: number;
      skillDescription?: string;
      skillDatabaseId?: string;
      viewCount?: number;
      canvasMode?: 'document' | 'canvas';
      canvasEdges?: CanvasEdge[];
      canvasViewport?: CanvasViewport;
    }) => {
      const hlc = nextHlc();
      const id = `page_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const pageType = options?.pageType ?? 'page';

      let createdPage: NotionPage | null = null;

      setWorkspace((prev) => {
        const siblings = Object.values(prev.pages)
          .filter((p) => p.parentId === (options?.parentId ?? null) && !p.isTrashed)
          .sort((a, b) => (a.order < b.order ? -1 : 1));
        const lastOrder = siblings.length > 0 ? siblings[siblings.length - 1].order : null;
        const order = generateOrderKey(lastOrder, null);

        const initialBlocksList = options?.blocks ?? [
          { type: 'paragraph' as const, content: '' },
        ];
        const blockOrderKeys = generateSequentialOrderKeys(initialBlocksList.length);
        const blocksRecord: Record<string, NotionBlock> = {};
        initialBlocksList.forEach((b, idx) => {
          const bId =
            (typeof b.id === 'string' && b.id.trim() ? b.id.trim() : '') ||
            `blk_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
          blocksRecord[bId] = {
            ...b,
            id: bId,
            order: blockOrderKeys[idx],
            hlc,
          };
        });

        let database: NotionDatabase | undefined;
        if (options?.database) {
          database = {
            ...options.database,
            id: options.database.id || `db_${id}`,
            hlc,
          };
        } else if (pageType === 'database') {
          const rowKeys = generateSequentialOrderKeys(2);
          database = {
            id: `db_${id}`,
            title: options?.title || 'Untitled Database',
            icon: options?.icon || '🗂️',
            defaultView: 'table',
            groupByPropertyId: 'prop_status',
            hlc,
            properties: [
              { id: 'prop_title', name: 'Name', type: 'title', width: 250 },
              {
                id: 'prop_status',
                name: 'Status',
                type: 'status',
                options: ['Backlog', 'In Progress', 'In Review', 'Shipped'],
                width: 130,
              },
              {
                id: 'prop_priority',
                name: 'Priority',
                type: 'select',
                options: ['High', 'Medium', 'Low'],
                width: 110,
              },
              { id: 'prop_due', name: 'Due Date', type: 'date', width: 120 },
              { id: 'prop_done', name: 'Done', type: 'checkbox', width: 80 },
            ],
            rows: {
              [`${id}_r1`]: {
                id: `${id}_r1`,
                order: rowKeys[0],
                hlc,
                properties: {
                  prop_title: 'Define milestone scope',
                  prop_status: 'In Progress',
                  prop_priority: 'High',
                  prop_due: '2026-12-01',
                  prop_done: false,
                },
              },
              [`${id}_r2`]: {
                id: `${id}_r2`,
                order: rowKeys[1],
                hlc,
                properties: {
                  prop_title: 'Review SQLite sync benchmarks',
                  prop_status: 'Backlog',
                  prop_priority: 'Medium',
                  prop_due: '2026-12-08',
                  prop_done: false,
                },
              },
            },
          };
        }

        const isExposed = options?.mcpExposed ?? false;
        createdPage = {
          id,
          title: options?.title ?? (pageType === 'database' ? 'Untitled Database' : 'Untitled'),
          icon: options?.icon ?? (pageType === 'database' ? '🗂️' : '📄'),
          cover: options?.cover ?? null,
          parentId: options?.parentId ?? null,
          pageType,
          objectType: options?.objectType,
          objectProperties: options?.objectProperties,
          dailyDate: options?.dailyDate,
          isFavorite: false,
          isTrashed: false,
          mcpExposed: isExposed,
          mcpConsentHlc: hlc,
          skillEnabled: options?.skillEnabled ?? (options?.objectType === 'skill' ? true : undefined),
          skillUses: options?.skillUses ?? (options?.objectType === 'skill' ? 0 : undefined),
          skillDescription: options?.skillDescription,
          skillDatabaseId: options?.skillDatabaseId,
          viewCount: options?.viewCount ?? 1,
          tags: options?.tags ?? [],
          style: { font: 'sans', smallText: false, fullWidth: pageType === 'database' },
          canvasMode: options?.canvasMode,
          canvasEdges: options?.canvasEdges,
          canvasViewport: options?.canvasViewport,
          blocks: blocksRecord,
          database,
          order,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          hlc,
        };

        const nextPages = { ...prev.pages, [id]: createdPage };
        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: hlc,
        };
        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        void enqueueEncryptedPage(createdPage, nextPages);
        return nextWs;
      });

      setActivePageId(id);
      return id;
    },
    [enqueueEncryptedPage, nextHlc]
  );

  const createFromTemplate = useCallback(
    (tpl: PageTemplate) => {
      const customDb = tpl.buildDatabase ? tpl.buildDatabase(nextHlc()) : undefined;
      return createPage({
        title: tpl.name,
        icon: tpl.icon,
        pageType: tpl.pageType,
        cover: tpl.cover ?? null,
        blocks: tpl.blocks,
        database: customDb,
        mcpExposed: tpl.mcpExposed ?? false,
      });
    },
    [createPage, nextHlc]
  );

  const duplicatePage = useCallback(
    (sourceId: string) => {
      const source = workspace.pages[sourceId];
      if (!source) return;
      const ordered = getOrderedBlocks(source).map(({ id: _i, order: _o, hlc: _h, ...rest }) => rest);
      createPage({
        parentId: source.parentId,
        title: `${source.title} (Copy)`,
        icon: source.icon,
        pageType: source.pageType,
        cover: source.cover ?? null,
        blocks: ordered,
      });
    },
    [createPage, workspace.pages]
  );

  const updatePageMeta = useCallback(
    (
      pageId: string,
      patch: Partial<
        Pick<
          NotionPage,
          | 'title'
          | 'icon'
          | 'cover'
          | 'isFavorite'
          | 'isPinnedProject'
          | 'isReadOnly'
          | 'mcpExposed'
          | 'compactionImmune'
          | 'compactedMeta'
          | 'tags'
          | 'style'
          | 'parentId'
          | 'objectType'
          | 'objectProperties'
          | 'dailyDate'
          | 'lastVisitedAt'
          | 'skillEnabled'
          | 'skillUses'
          | 'skillDescription'
          | 'skillDatabaseId'
          | 'viewCount'
        >
      >
    ) => {
      mutatePage(pageId, (page, hlc) => {
        const consentChanged =
          patch.mcpExposed !== undefined && patch.mcpExposed !== page.mcpExposed;
        const patchKeys = Object.keys(patch);
        const visitOnly = patchKeys.length === 1 && patchKeys[0] === 'lastVisitedAt';
        return {
          ...page,
          ...patch,
          mcpConsentHlc: consentChanged ? hlc : page.mcpConsentHlc,
          updatedAt: visitOnly ? page.updatedAt : Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const restoreFullPageSnapshot = useCallback(
    async (pageId: string, restoredPage: NotionPage) => {
      const current = workspacePagesRef.current[pageId];
      if (current) {
        await saveEncryptedPageSnapshot(current, {
          triggerKind: 'pre_restore',
          reason: 'Safety snapshot before restore',
        });
      }
      mutatePage(
        pageId,
        (page, hlc) => ({
          ...page,
          title: restoredPage.title,
          icon: restoredPage.icon,
          cover: restoredPage.cover ?? null,
          pageType: restoredPage.pageType,
          canvasMode: restoredPage.canvasMode,
          canvasViewport: restoredPage.canvasViewport,
          canvasEdges: restoredPage.canvasEdges,
          isReadOnly: restoredPage.isReadOnly,
          tags: Array.isArray(restoredPage.tags) ? [...restoredPage.tags] : [],
          style: restoredPage.style ? { ...restoredPage.style } : page.style,
          blocks: structuredClone(restoredPage.blocks || {}),
          database: restoredPage.database ? structuredClone(restoredPage.database) : undefined,
          updatedAt: Date.now(),
          hlc,
        }),
        { label: 'Restore page snapshot' }
      );
    },
    [mutatePage, saveEncryptedPageSnapshot]
  );

  const trashPage = useCallback(
    (pageId: string) => {
      const existing = workspacePagesRef.current[pageId];
      if (existing && !existing.isTrashed) {
        void saveEncryptedPageSnapshot(existing, {
          triggerKind: 'pre_trash',
          reason: 'Safety snapshot before moving to trash',
        });
      }
      mutatePage(pageId, (page, hlc) => ({
        ...page,
        isTrashed: true,
        trashedAt: Date.now(),
        isFavorite: false,
        mcpExposed: false,
        mcpConsentHlc: page.mcpExposed ? hlc : page.mcpConsentHlc,
        updatedAt: Date.now(),
        hlc,
      }));
      if (activePageId === pageId) {
        const remaining = Object.values(workspace.pages).find(
          (p) => p.id !== pageId && !p.isTrashed
        );
        if (remaining) setActivePageId(remaining.id);
      }
    },
    [activePageId, mutatePage, saveEncryptedPageSnapshot, workspace.pages]
  );

  const restorePage = useCallback(
    (pageId: string) => {
      mutatePage(pageId, (page, hlc) => ({
        ...page,
        isTrashed: false,
        trashedAt: null,
        updatedAt: Date.now(),
        hlc,
      }));
      setActivePageId(pageId);
    },
    [mutatePage]
  );

  const addBlock = useCallback(
    (
      pageId: string,
      afterBlockId: string | null,
      initial?: Partial<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>
    ): string => {
      const newBlockId = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      mutatePage(pageId, (page, hlc) => {
        const ordered = getOrderedBlocks(page);
        let prevOrder: string | null = null;
        let nextOrder: string | null = null;

        if (afterBlockId) {
          const idx = ordered.findIndex((b) => b.id === afterBlockId);
          if (idx !== -1) {
            prevOrder = ordered[idx].order;
            nextOrder = idx + 1 < ordered.length ? ordered[idx + 1].order : null;
          } else if (ordered.length > 0) {
            prevOrder = ordered[ordered.length - 1].order;
          }
        } else if (ordered.length > 0) {
          prevOrder = ordered[ordered.length - 1].order;
        }

        const newBlock: NotionBlock = {
          id: newBlockId,
          type: initial?.type ?? 'paragraph',
          content: initial?.content ?? '',
          checked: initial?.checked,
          collapsed: initial?.collapsed,
          toggleBody: initial?.toggleBody,
          language: initial?.language,
          icon: initial?.icon,
          imageUrl: initial?.imageUrl,
          bgColor: initial?.bgColor,
          textAlign: initial?.textAlign,
          parentBlockId: initial?.parentBlockId,
          columnId: initial?.columnId,
          tableData: initial?.tableData,
          embedMeta: initial?.embedMeta,
          columns: initial?.columns,
          syncGroupId: initial?.syncGroupId,
          buttonConfig: initial?.buttonConfig,
          sketchStrokes: initial?.sketchStrokes,
          sketchHeight: initial?.sketchHeight,
          linkedDbConfig: initial?.linkedDbConfig,
          proposalConfig: initial?.proposalConfig,
          flowchartConfig: initial?.flowchartConfig,
          canvas: initial?.canvas,
          indent: initial?.indent ?? 0,
          order: generateOrderKey(prevOrder, nextOrder),
          hlc,
        };

        return {
          ...page,
          blocks: { ...page.blocks, [newBlockId]: newBlock },
          updatedAt: Date.now(),
          hlc,
        };
      });
      return newBlockId;
    },
    [mutatePage]
  );

  const updateBlock = useCallback(
    (pageId: string, blockId: string, patch: Partial<Omit<NotionBlock, 'id' | 'hlc'>>) => {
      const targetPage = workspacePagesRef.current[pageId];
      const targetBlk = targetPage?.blocks[blockId];
      const syncGroup = patch.syncGroupId ?? targetBlk?.syncGroupId;
      const touchesSyncedContent =
        Boolean(syncGroup) &&
        ('content' in patch ||
          'checked' in patch ||
          'toggleBody' in patch ||
          'columns' in patch ||
          'tableData' in patch ||
          'embedMeta' in patch ||
          'proposalConfig' in patch ||
          'flowchartConfig' in patch ||
          'textAlign' in patch);

      if (touchesSyncedContent && syncGroup) {
        const hlc = nextHlc();
        const syncedPageIds = Object.entries(workspacePagesRef.current)
          .filter(
            ([, pg]) =>
              !pg.isTrashed &&
              Object.values(pg.blocks).some((b) => !b.deleted && b.syncGroupId === syncGroup)
          )
          .map(([pId]) => pId);
        pushUndoSnapshot(
          workspacePagesRef.current,
          syncedPageIds.length > 0 ? syncedPageIds : [pageId],
          'Edit synced block',
          'content' in patch && Object.keys(patch).length === 1
        );
        setWorkspace((prev) => {
          const nextPages: Record<string, NotionPage> = { ...prev.pages };
          const modifiedPages: NotionPage[] = [];

          for (const [pId, pg] of Object.entries(prev.pages)) {
            if (pg.isTrashed) continue;
            let pageChanged = false;
            const nextBlocks: Record<string, NotionBlock> = { ...pg.blocks };

            for (const [bId, blk] of Object.entries(pg.blocks)) {
              if (blk.deleted) continue;
              if (pId === pageId && bId === blockId) {
                nextBlocks[bId] = { ...blk, ...patch, hlc };
                pageChanged = true;
              } else if (blk.syncGroupId === syncGroup) {
                nextBlocks[bId] = {
                  ...blk,
                  ...('content' in patch ? { content: patch.content ?? '' } : {}),
                  ...('checked' in patch ? { checked: patch.checked } : {}),
                  ...('toggleBody' in patch ? { toggleBody: patch.toggleBody } : {}),
                  ...('columns' in patch ? { columns: patch.columns } : {}),
                  ...('tableData' in patch ? { tableData: patch.tableData } : {}),
                  ...('embedMeta' in patch ? { embedMeta: patch.embedMeta } : {}),
                  ...('proposalConfig' in patch ? { proposalConfig: patch.proposalConfig } : {}),
                  ...('flowchartConfig' in patch ? { flowchartConfig: patch.flowchartConfig } : {}),
                  ...('textAlign' in patch ? { textAlign: patch.textAlign } : {}),
                  hlc,
                };
                pageChanged = true;
              }
            }

            if (pageChanged) {
              const updatedPg: NotionPage = {
                ...pg,
                blocks: nextBlocks,
                updatedAt: Date.now(),
                hlc,
              };
              nextPages[pId] = updatedPg;
              modifiedPages.push(updatedPg);
            }
          }

          if (modifiedPages.length === 0) return prev;
          workspacePagesRef.current = nextPages;
          const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: hlc };
          void saveLocalWorkspace(nextWs);
          syncChannelRef.current?.post({
            type: 'CRDT_WORKSPACE_UPDATE',
            deviceId: deviceIdRef.current,
            senderTabId: tabIdRef.current,
            state: nextWs,
          });
          for (const mp of modifiedPages) {
            void enqueueEncryptedPage(mp, nextPages);
          }
          return nextWs;
        });
        return;
      }

      mutatePage(
        pageId,
        (page, hlc) => {
          const existing = page.blocks[blockId];
          if (!existing) return page;
          return {
            ...page,
            blocks: {
              ...page.blocks,
              [blockId]: { ...existing, ...patch, hlc },
            },
            updatedAt: Date.now(),
            hlc,
          };
        },
        { coalesceUndo: 'content' in patch && Object.keys(patch).length === 1, label: 'Edit block' }
      );
    },
    [enqueueEncryptedPage, mutatePage, nextHlc, pushUndoSnapshot]
  );

  const splitBlockAtOffset = useCallback(
    (
      pageId: string,
      blockId: string,
      selectionStart: number,
      selectionEnd = selectionStart
    ): { nextBlockId: string; convertedOnly: boolean } | null => {
      const currentPage = workspacePagesRef.current[pageId];
      const existing = currentPage?.blocks[blockId];
      if (!currentPage || !existing || existing.deleted) return null;

      const plan = splitBlockContentAtCursor(existing, selectionStart, selectionEnd);
      if (plan.convertCurrentToParagraphOnly) {
        mutatePage(
          pageId,
          (page, hlc) => {
            const blk = page.blocks[blockId];
            if (!blk) return page;
            return {
              ...page,
              blocks: {
                ...page.blocks,
                [blockId]: { ...blk, type: 'paragraph', content: '', checked: undefined, hlc },
              },
              updatedAt: Date.now(),
              hlc,
            };
          },
          { label: 'Convert list block to paragraph' }
        );
        return { nextBlockId: blockId, convertedOnly: true };
      }

      const newBlockId = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      mutatePage(
        pageId,
        (page, hlc) => {
          const blk = page.blocks[blockId];
          if (!blk) return page;
          const ordered = getOrderedBlocks(page);
          const idx = ordered.findIndex((b) => b.id === blockId);
          const prevOrder = blk.order;
          const nextOrder = idx !== -1 && idx + 1 < ordered.length ? ordered[idx + 1].order : null;
          const newBlock: NotionBlock = {
            id: newBlockId,
            type: plan.nextBlockType,
            content: plan.afterContent,
            checked: plan.nextBlockType === 'todo' ? false : undefined,
            indent: blk.indent ?? 0,
            order: generateOrderKey(prevOrder, nextOrder),
            hlc,
          };
          return {
            ...page,
            blocks: {
              ...page.blocks,
              [blockId]: { ...blk, content: plan.beforeContent, hlc },
              [newBlockId]: newBlock,
            },
            updatedAt: Date.now(),
            hlc,
          };
        },
        { label: 'Split block' }
      );
      return { nextBlockId: newBlockId, convertedOnly: false };
    },
    [mutatePage]
  );

  const mergeBlockIntoPrevious = useCallback(
    (pageId: string, blockId: string): { prevBlockId: string; cursorOffset: number } | null => {
      const currentPage = workspacePagesRef.current[pageId];
      if (!currentPage) return null;
      const ordered = getOrderedBlocks(currentPage);
      const idx = ordered.findIndex((b) => b.id === blockId);
      if (idx <= 0) return null;
      const prevBlock = ordered[idx - 1];
      const curBlock = ordered[idx];
      if (
        prevBlock.type === 'divider' ||
        prevBlock.type === 'image' ||
        prevBlock.type === 'sketch' ||
        prevBlock.type === 'linked_database' ||
        prevBlock.type === 'database' ||
        prevBlock.type === 'button' ||
        prevBlock.type === 'columns'
      ) {
        return null;
      }
      const { mergedContent, cursorOffset } = mergeBlocksContent(prevBlock, curBlock);
      mutatePage(
        pageId,
        (page, hlc) => {
          const pBlk = page.blocks[prevBlock.id];
          const cBlk = page.blocks[curBlock.id];
          if (!pBlk || !cBlk) return page;
          return {
            ...page,
            blocks: {
              ...page.blocks,
              [prevBlock.id]: { ...pBlk, content: mergedContent, hlc },
              [curBlock.id]: { ...cBlk, deleted: true, hlc },
            },
            updatedAt: Date.now(),
            hlc,
          };
        },
        { label: 'Merge block into previous' }
      );
      return { prevBlockId: prevBlock.id, cursorOffset };
    },
    [mutatePage]
  );

  const deleteBlock = useCallback(
    (pageId: string, blockId: string) => {
      mutatePage(pageId, (page, hlc) => {
        const existing = page.blocks[blockId];
        if (!existing) return page;
        const descendants = collectDescendantBlockIds(page.blocks, blockId);
        const nextBlocks: Record<string, NotionBlock> = {
          ...page.blocks,
          [blockId]: { ...existing, deleted: true, hlc },
        };
        for (const childId of descendants) {
          const childBlk = nextBlocks[childId];
          if (childBlk) {
            nextBlocks[childId] = { ...childBlk, deleted: true, hlc };
          }
        }
        return {
          ...page,
          blocks: nextBlocks,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const moveBlock = useCallback(
    (pageId: string, blockId: string, targetIndex: number) => {
      mutatePage(pageId, (page, hlc) => {
        const ordered = getOrderedBlocks(page).filter((b) => b.id !== blockId);
        const existing = page.blocks[blockId];
        if (!existing) return page;

        const clamped = Math.max(0, Math.min(ordered.length, targetIndex));
        const prevOrder = clamped > 0 ? ordered[clamped - 1].order : null;
        const nextOrder = clamped < ordered.length ? ordered[clamped].order : null;
        const newOrder = generateOrderKey(prevOrder, nextOrder);

        return {
          ...page,
          blocks: {
            ...page.blocks,
            [blockId]: { ...existing, order: newOrder, hlc },
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const batchDeleteBlocks = useCallback(
    (pageId: string, blockIds: string[]) => {
      if (blockIds.length === 0) return;
      const targetSet = new Set(blockIds);
      mutatePage(pageId, (page, hlc) => {
        const nextBlocks: Record<string, NotionBlock> = { ...page.blocks };
        for (const id of targetSet) {
          const existing = nextBlocks[id];
          if (existing) {
            nextBlocks[id] = { ...existing, deleted: true, hlc };
            for (const childId of collectDescendantBlockIds(page.blocks, id)) {
              const childBlk = nextBlocks[childId];
              if (childBlk) {
                nextBlocks[childId] = { ...childBlk, deleted: true, hlc };
              }
            }
          }
        }
        // Never leave a page with zero editable blocks
        const remainingLive = Object.values(nextBlocks).filter((b) => !b.deleted);
        if (remainingLive.length === 0) {
          const fallbackId = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          nextBlocks[fallbackId] = {
            id: fallbackId,
            type: 'paragraph',
            content: '',
            order: generateOrderKey(null, null),
            hlc,
          };
        }
        return {
          ...page,
          blocks: nextBlocks,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const batchApplyBlockStyle = useCallback(
    (pageId: string, blockIds: string[], action: BatchStyleAction) => {
      if (blockIds.length === 0) return;
      const targetSet = new Set(blockIds);
      mutatePage(pageId, (page, hlc) => {
        const nextBlocks: Record<string, NotionBlock> = { ...page.blocks };
        let changed = false;
        for (const id of targetSet) {
          const existing = nextBlocks[id];
          if (!existing || existing.deleted) continue;
          const patch = planBatchStylePatch(existing, action);
          if (patch) {
            nextBlocks[id] = { ...existing, ...patch, hlc };
            changed = true;
          }
        }
        if (!changed) return page;
        return {
          ...page,
          blocks: nextBlocks,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const batchMoveBlocks = useCallback(
    (pageId: string, blockIds: string[], target: BatchMoveTarget) => {
      if (blockIds.length === 0) return;
      mutatePage(pageId, (page, hlc) => {
        const ordered = getOrderedBlocks(page);
        const orderUpdates = planBatchMoveOrders(ordered, blockIds, target);
        const entries = Object.entries(orderUpdates);
        if (entries.length === 0) return page;
        const nextBlocks: Record<string, NotionBlock> = { ...page.blocks };
        for (const [id, order] of entries) {
          const existing = nextBlocks[id];
          if (existing) {
            nextBlocks[id] = { ...existing, order, hlc };
          }
        }
        return {
          ...page,
          blocks: nextBlocks,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const batchMoveBlocksToPage = useCallback(
    (sourcePageId: string, targetPageId: string, blockIds: string[]) => {
      if (!blockIds.length || sourcePageId === targetPageId) return;
      const hlc = nextHlc();
      const targetSet = new Set(blockIds);

      setWorkspace((prev) => {
        const sourcePage = prev.pages[sourcePageId];
        const targetPage = prev.pages[targetPageId];
        if (!sourcePage || !targetPage || targetPage.isTrashed) return prev;

        const movingBlocks = getOrderedBlocks(sourcePage).filter((b) => targetSet.has(b.id));
        if (movingBlocks.length === 0) return prev;

        // 1. Append cloned blocks to targetPage with fresh IDs and order keys
        const targetOrdered = getOrderedBlocks(targetPage);
        let cursor = targetOrdered.length > 0 ? targetOrdered[targetOrdered.length - 1].order : null;
        const nextTargetBlocks: Record<string, NotionBlock> = { ...targetPage.blocks };
        movingBlocks.forEach((blk, idx) => {
          const clonedId = `blk_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
          const newOrder = generateOrderKey(cursor, null);
          cursor = newOrder;
          nextTargetBlocks[clonedId] = {
            ...blk,
            id: clonedId,
            order: newOrder,
            hlc,
            deleted: undefined,
          };
        });

        // 2. Soft-delete moved blocks from sourcePage (preserve at least 1 editable paragraph)
        const nextSourceBlocks: Record<string, NotionBlock> = { ...sourcePage.blocks };
        for (const blk of movingBlocks) {
          nextSourceBlocks[blk.id] = { ...blk, deleted: true, hlc };
        }
        if (Object.values(nextSourceBlocks).filter((b) => !b.deleted).length === 0) {
          const fallbackId = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          nextSourceBlocks[fallbackId] = {
            id: fallbackId,
            type: 'paragraph',
            content: '',
            order: generateOrderKey(null, null),
            hlc,
          };
        }

        const now = Date.now();
        const updatedSource: NotionPage = {
          ...sourcePage,
          blocks: nextSourceBlocks,
          updatedAt: now,
          hlc,
        };
        const updatedTarget: NotionPage = {
          ...targetPage,
          blocks: nextTargetBlocks,
          updatedAt: now,
          hlc,
        };

        const nextPages = {
          ...prev.pages,
          [sourcePageId]: updatedSource,
          [targetPageId]: updatedTarget,
        };
        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: hlc,
        };

        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        void enqueueEncryptedPage(updatedSource, nextPages);
        void enqueueEncryptedPage(updatedTarget, nextPages);
        return nextWs;
      });
    },
    [enqueueEncryptedPage, nextHlc]
  );

  const replacePageBlocksFromMarkdown = useCallback(
    (pageId: string, markdownText: string) => {
      mutatePage(pageId, (page, hlc) => {
        // Soft-delete existing blocks cleanly for CRDT tombstones
        const nextBlocks: Record<string, NotionBlock> = {};
        for (const [id, blk] of Object.entries(page.blocks)) {
          nextBlocks[id] = { ...blk, deleted: true, hlc };
        }
        const parsed = markdownToBlocks(markdownText, nextHlc);
        for (const b of parsed) {
          nextBlocks[b.id] = b;
        }
        return {
          ...page,
          blocks: nextBlocks,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage, nextHlc]
  );

  // Database mutations
  const addDatabaseRow = useCallback(
    (
      pageId: string,
      initialProps?: Record<string, PropertyValue>,
      options?: { parentRowId?: string | null; template?: DatabaseRowTemplate }
    ) => {
      const rowId = `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const templateBody = options?.template?.bodyMarkdown?.trim() || '';
      const rowPageId = templateBody ? `rowpage_${pageId}_${rowId}` : undefined;

      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const rows = getOrderedRows(page.database);
        const lastOrder = rows.length > 0 ? rows[rows.length - 1].order : null;
        const nowIso = new Date().toISOString().slice(0, 10);
        const defaults: Record<string, PropertyValue> = {};
        let nextSeq = page.database.nextUniqueIdSeq;

        for (const prop of page.database.properties) {
          if (prop.type === 'title') defaults[prop.id] = 'New Item';
          else if (prop.type === 'status' || prop.type === 'select') {
            defaults[prop.id] = prop.options?.[0] ?? '';
          } else if (prop.type === 'checkbox') defaults[prop.id] = false;
          else if (prop.type === 'number') defaults[prop.id] = 1;
          else if (prop.type === 'date' || prop.type === 'created_time' || prop.type === 'last_edited_time') {
            defaults[prop.id] = nowIso;
          } else if (prop.type === 'unique_id') {
            const alloc = allocateNextUniqueId({ ...page.database, nextUniqueIdSeq: nextSeq }, prop);
            defaults[prop.id] = alloc.formattedId;
            nextSeq = alloc.nextSeq;
          } else if (prop.type === 'files' || prop.type === 'multi_select') {
            defaults[prop.id] = [];
          } else {
            defaults[prop.id] = '';
          }
        }

        const mergedProps: Record<string, PropertyValue> = {
          ...defaults,
          ...(options?.template?.defaultProperties ?? {}),
          ...(initialProps ?? {}),
        };

        const newRow: DatabaseRow = {
          id: rowId,
          pageId: rowPageId,
          parentRowId: options?.parentRowId ?? undefined,
          icon: options?.template?.icon,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          order: generateOrderKey(lastOrder, null),
          hlc,
          properties: mergedProps,
        };

        return {
          ...page,
          database: {
            ...page.database,
            nextUniqueIdSeq: nextSeq,
            rows: { ...page.database.rows, [rowId]: newRow },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });

      // Materialize starter page blocks immediately when created from a Row Template
      if (rowPageId && templateBody) {
        const tplHlc = nextHlc();
        setWorkspace((prev) => {
          const curDbPage = prev.pages[pageId];
          const curRow = curDbPage?.database?.rows[rowId];
          if (!curDbPage?.database || !curRow) return prev;
          const baseRowPage = buildInitialDatabaseRowPage({
            databasePage: curDbPage,
            row: curRow,
            rowPageId,
            hlc: tplHlc,
          });
          const parsedBlocks = markdownToBlocks(templateBody, () => nextHlc());
          const blocksMap: Record<string, NotionBlock> = {};
          for (const b of parsedBlocks) {
            blocksMap[b.id] = b;
          }
          const hydratedRowPage: NotionPage = {
            ...baseRowPage,
            icon: options?.template?.icon || baseRowPage.icon,
            blocks: Object.keys(blocksMap).length > 0 ? blocksMap : baseRowPage.blocks,
          };
          const nextPages = { ...prev.pages, [rowPageId]: hydratedRowPage };
          workspacePagesRef.current = nextPages;
          const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: tplHlc };
          void saveLocalWorkspace(nextWs);
          void enqueueEncryptedPage(hydratedRowPage, nextPages);
          return nextWs;
        });
      }

      return rowId;
    },
    [enqueueEncryptedPage, mutatePage, nextHlc]
  );

  const updateDatabaseRow = useCallback(
    (pageId: string, rowId: string, propId: string, value: PropertyValue) => {
      let notificationsToEmit: Array<{ recipient: string; title: string; body: string }> = [];
      let prevRelationValue: PropertyValue | undefined;
      let relationPropSpec: DatabaseProperty | undefined;

      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const row = page.database.rows[rowId];
        if (!row) return page;
        const editedProp = page.database.properties.find((p) => p.id === propId);
        if (editedProp?.type === 'relation' && editedProp.relationDatabasePageId && editedProp.pairedRelationPropId) {
          prevRelationValue = row.properties[propId];
          relationPropSpec = editedProp;
        }
        const candidateProps: Record<string, PropertyValue> = {
          ...row.properties,
          [propId]: value,
        };
        const autoRes = evaluateDatabaseRowChangeAutomations(
          page.database,
          row.properties,
          candidateProps,
          propId
        );
        notificationsToEmit = autoRes.inboxNotifications;
        const nextPropertyHlcs: Record<string, string> = {
          ...(row.propertyHlcs ?? {}),
          [propId]: hlc,
        };
        for (const autoPropId of Object.keys(autoRes.propertyPatch)) {
          nextPropertyHlcs[autoPropId] = hlc;
        }
        return {
          ...page,
          database: {
            ...page.database,
            rows: {
              ...page.database.rows,
              [rowId]: {
                ...row,
                properties: {
                  ...candidateProps,
                  ...autoRes.propertyPatch,
                },
                propertyHlcs: nextPropertyHlcs,
                updatedAt: Date.now(),
                hlc,
              },
            },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });

      // Atomic Two-Way Relation backlink sync across target database
      if (
        relationPropSpec?.relationDatabasePageId &&
        relationPropSpec.pairedRelationPropId &&
        !(relationPropSpec.relationDatabasePageId === pageId && relationPropSpec.pairedRelationPropId === propId)
      ) {
        const targetDbPageId = relationPropSpec.relationDatabasePageId;
        const pairedPropId = relationPropSpec.pairedRelationPropId;
        const targetPageSnap = workspacePagesRef.current[targetDbPageId];
        if (targetPageSnap?.database) {
          const reciprocalUpdates = computeBidirectionalRelationPatch({
            sourceRowId: rowId,
            previousValue: prevRelationValue,
            nextValue: value,
            targetRows: targetPageSnap.database.rows,
            pairedTargetPropId: pairedPropId,
          });
          if (reciprocalUpdates.length > 0) {
            mutatePage(targetDbPageId, (tPage, tHlc) => {
              if (!tPage.database) return tPage;
              const nextRows: Record<string, DatabaseRow> = { ...tPage.database.rows };
              for (const upd of reciprocalUpdates) {
                const tr = nextRows[upd.rowId];
                if (!tr) continue;
                nextRows[upd.rowId] = {
                  ...tr,
                  properties: {
                    ...tr.properties,
                    [pairedPropId]: upd.nextLinkedIds,
                  },
                  propertyHlcs: {
                    ...(tr.propertyHlcs ?? {}),
                    [pairedPropId]: tHlc,
                  },
                  updatedAt: Date.now(),
                  hlc: tHlc,
                };
              }
              return {
                ...tPage,
                database: {
                  ...tPage.database,
                  rows: nextRows,
                  hlc: tHlc,
                },
                updatedAt: Date.now(),
                hlc: tHlc,
              };
            });
          }
        }
      }

      // Mirror title edits onto linked database row page if one exists
      const latestDbPage = workspacePagesRef.current[pageId];
      const latestRow = latestDbPage?.database?.rows[rowId];
      const titleProp =
        latestDbPage?.database?.properties.find((p) => p.type === 'title') ??
        latestDbPage?.database?.properties[0];
      if (
        latestRow?.pageId &&
        titleProp?.id === propId &&
        typeof value === 'string' &&
        workspacePagesRef.current[latestRow.pageId]
      ) {
        const rowPageId = latestRow.pageId;
        const mirrorHlc = nextHlc();
        setWorkspace((prev) => {
          const rp = prev.pages[rowPageId];
          if (!rp || rp.title === value) return prev;
          const updatedRp: NotionPage = {
            ...rp,
            title: value,
            updatedAt: Date.now(),
            hlc: mirrorHlc,
          };
          const nextPages = { ...prev.pages, [rowPageId]: updatedRp };
          workspacePagesRef.current = nextPages;
          const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: mirrorHlc };
          void saveLocalWorkspace(nextWs);
          void enqueueEncryptedPage(updatedRp, nextPages);
          return nextWs;
        });
      }

      if (notificationsToEmit.length > 0 && !offlineSimRef.current) {
        for (const n of notificationsToEmit) {
          void fetch('/api/notifications/emit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              recipient: n.recipient,
              kind: 'db_automation',
              title: n.title,
              body: n.body,
              pageId,
              actorName: 'Database Automation',
            }),
          }).catch(() => {});
        }
      }
    },
    [enqueueEncryptedPage, mutatePage, nextHlc]
  );

  const deleteDatabaseRow = useCallback(
    (pageId: string, rowId: string) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const row = page.database.rows[rowId];
        if (!row) return page;
        return {
          ...page,
          database: {
            ...page.database,
            rows: {
              ...page.database.rows,
              [rowId]: { ...row, deleted: true, hlc },
            },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const propIdSeqRef = useRef<number>(0);

  const addDatabaseProperty = useCallback(
    (pageId: string, prop: Omit<DatabaseProperty, 'id'>) => {
      propIdSeqRef.current += 1;
      const suffix = `${propIdSeqRef.current.toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const id = `prop_${Date.now().toString(36)}_${suffix}`;
      const wantsTwoWay =
        prop.type === 'relation' &&
        Boolean(prop.twoWayRelation) &&
        Boolean(prop.relationDatabasePageId);
      const pairedId = wantsTwoWay ? `prop_back_${Date.now().toString(36)}_${suffix}` : undefined;
      const sourcePageTitle = workspacePagesRef.current[pageId]?.title || 'Related Items';

      mutatePage(pageId, (page, hlc) => {
        if (!page.database || page.database.schemaLocked) return page;
        const createdProp: DatabaseProperty = {
          ...prop,
          id,
          pairedRelationPropId: pairedId ?? prop.pairedRelationPropId,
        };
        let nextRows = page.database.rows;
        let nextSeq = page.database.nextUniqueIdSeq;
        if (createdProp.type === 'unique_id') {
          nextRows = { ...page.database.rows };
          for (const orderedRow of getOrderedRows(page.database)) {
            const alloc = allocateNextUniqueId(
              { ...page.database, rows: nextRows, nextUniqueIdSeq: nextSeq },
              createdProp
            );
            nextSeq = alloc.nextSeq;
            nextRows[orderedRow.id] = {
              ...orderedRow,
              properties: {
                ...orderedRow.properties,
                [createdProp.id]: alloc.formattedId,
              },
              propertyHlcs: {
                ...(orderedRow.propertyHlcs ?? {}),
                [createdProp.id]: hlc,
              },
              hlc,
            };
          }
        }
        return {
          ...page,
          database: {
            ...page.database,
            nextUniqueIdSeq: nextSeq,
            rows: nextRows,
            properties: [...page.database.properties, createdProp],
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });

      if (wantsTwoWay && prop.relationDatabasePageId && pairedId) {
        const targetDbPageId = prop.relationDatabasePageId;
        mutatePage(targetDbPageId, (tPage, tHlc) => {
          if (!tPage.database) return tPage;
          if (tPage.database.properties.some((p) => p.id === pairedId)) return tPage;
          const reciprocalProp: DatabaseProperty = {
            id: pairedId,
            name: `Related ${sourcePageTitle}`,
            type: 'relation',
            relationDatabasePageId: pageId,
            twoWayRelation: true,
            pairedRelationPropId: id,
            width: 160,
          };
          return {
            ...tPage,
            database: {
              ...tPage.database,
              properties: [...tPage.database.properties, reciprocalProp],
              hlc: tHlc,
            },
            updatedAt: Date.now(),
            hlc: tHlc,
          };
        });
      }
    },
    [mutatePage]
  );

  const updateDatabaseProperty = useCallback(
    (pageId: string, propId: string, patch: Partial<Omit<DatabaseProperty, 'id'>>) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database || page.database.schemaLocked) return page;
        const nextProps = page.database.properties.map((p) =>
          p.id === propId ? { ...p, ...patch } : p
        );
        return {
          ...page,
          database: {
            ...page.database,
            properties: nextProps,
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const updateDatabaseMeta = useCallback(
    (
      pageId: string,
      patch: Partial<
        Pick<
          NotionDatabase,
          | 'defaultView'
          | 'groupByPropertyId'
          | 'canvasConfig'
          | 'snapshots'
          | 'title'
          | 'description'
          | 'automations'
          | 'savedViews'
          | 'activeViewId'
          | 'templates'
          | 'formConfig'
          | 'syncSource'
          | 'schemaLocked'
          | 'nextUniqueIdSeq'
        >
      >
    ) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        return {
          ...page,
          database: {
            ...page.database,
            ...patch,
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const ensureDatabaseRowPage = useCallback(
    (databasePageId: string, rowId: string): string | null => {
      const dbPage = workspacePagesRef.current[databasePageId];
      const row = dbPage?.database?.rows[rowId];
      if (!dbPage || !dbPage.database || !row || row.deleted) return null;

      if (row.pageId && workspacePagesRef.current[row.pageId] && !workspacePagesRef.current[row.pageId].isTrashed) {
        return row.pageId;
      }

      const rowPageId = row.pageId || `rowpage_${databasePageId}_${rowId}`;
      const hlc = nextHlc();

      setWorkspace((prev) => {
        const curDbPage = prev.pages[databasePageId];
        const curRow = curDbPage?.database?.rows[rowId];
        if (!curDbPage?.database || !curRow) return prev;
        if (curRow.pageId && prev.pages[curRow.pageId] && !prev.pages[curRow.pageId].isTrashed) {
          return prev;
        }

        const newRowPage = buildInitialDatabaseRowPage({
          databasePage: curDbPage,
          row: curRow,
          rowPageId,
          hlc,
        });

        const updatedDbPage: NotionPage = {
          ...curDbPage,
          database: {
            ...curDbPage.database,
            rows: {
              ...curDbPage.database.rows,
              [rowId]: {
                ...curRow,
                pageId: rowPageId,
                hlc,
              },
            },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };

        const nextPages: Record<string, NotionPage> = {
          ...prev.pages,
          [databasePageId]: updatedDbPage,
          [rowPageId]: newRowPage,
        };
        workspacePagesRef.current = nextPages;
        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: hlc,
        };
        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        void enqueueEncryptedPage(updatedDbPage, nextPages);
        void enqueueEncryptedPage(newRowPage, nextPages);
        return nextWs;
      });

      return rowPageId;
    },
    [enqueueEncryptedPage, nextHlc]
  );

  const duplicateDatabaseRow = useCallback(
    (pageId: string, sourceRowId: string) => {
      const newRowId = `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const source = page.database.rows[sourceRowId];
        if (!source) return page;
        const ordered = getOrderedRows(page.database);
        const idx = ordered.findIndex((r) => r.id === sourceRowId);
        const nextOrder =
          idx >= 0 && idx + 1 < ordered.length ? ordered[idx + 1].order : null;
        const titleProp = page.database.properties.find((p) => p.type === 'title');
        const clonedProps: Record<string, PropertyValue> = { ...source.properties };
        if (titleProp) {
          clonedProps[titleProp.id] = `${String(source.properties[titleProp.id] || 'Untitled')} (Copy)`;
        }
        const copyRow: DatabaseRow = {
          ...source,
          id: newRowId,
          properties: clonedProps,
          order: generateOrderKey(source.order, nextOrder),
          updatedAt: Date.now(),
          hlc,
        };
        return {
          ...page,
          database: {
            ...page.database,
            rows: { ...page.database.rows, [newRowId]: copyRow },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
      return newRowId;
    },
    [mutatePage]
  );

  const updateDatabaseRowMeta = useCallback(
    (
      pageId: string,
      rowId: string,
      patch: Partial<
        Pick<
          DatabaseRow,
          'isFavorite' | 'icon' | 'notes' | 'comments' | 'cover' | 'parentRowId' | 'blockedByRowIds'
        >
      >
    ) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const row = page.database.rows[rowId];
        if (!row) return page;
        return {
          ...page,
          database: {
            ...page.database,
            rows: {
              ...page.database.rows,
              [rowId]: {
                ...row,
                ...patch,
                updatedAt: Date.now(),
                hlc,
              },
            },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const deleteDatabaseProperty = useCallback(
    (pageId: string, propId: string) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database || page.database.schemaLocked) return page;
        const target = page.database.properties.find((p) => p.id === propId);
        if (!target || target.type === 'title') return page;
        return {
          ...page,
          database: {
            ...page.database,
            properties: page.database.properties.filter((p) => p.id !== propId),
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const duplicateDatabaseProperty = useCallback(
    (pageId: string, propId: string) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const idx = page.database.properties.findIndex((p) => p.id === propId);
        if (idx < 0) return page;
        const src = page.database.properties[idx];
        if (src.type === 'title') return page;
        const newId = `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        const clonedProp: DatabaseProperty = {
          ...src,
          id: newId,
          name: `${src.name} (copy)`,
        };
        const nextProps = [...page.database.properties];
        nextProps.splice(idx + 1, 0, clonedProp);
        const nextRows: Record<string, DatabaseRow> = {};
        for (const [rId, row] of Object.entries(page.database.rows)) {
          nextRows[rId] = {
            ...row,
            properties: {
              ...row.properties,
              [newId]: row.properties[propId] ?? '',
            },
          };
        }
        return {
          ...page,
          database: {
            ...page.database,
            properties: nextProps,
            rows: nextRows,
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const insertDatabasePropertyRelative = useCallback(
    (
      pageId: string,
      anchorPropId: string,
      direction: 'left' | 'right',
      propSpec?: Partial<Omit<DatabaseProperty, 'id'>>
    ) => {
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const idx = page.database.properties.findIndex((p) => p.id === anchorPropId);
        if (idx < 0) return page;
        const newId = `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        const newProp: DatabaseProperty = {
          id: newId,
          name: propSpec?.name || 'New property',
          type: propSpec?.type || 'person',
          options: propSpec?.options,
          optionColors: propSpec?.optionColors,
          width: propSpec?.width ?? 150,
        };
        const insertAt = direction === 'left' ? Math.max(1, idx) : idx + 1;
        const nextProps = [...page.database.properties];
        nextProps.splice(insertAt, 0, newProp);
        return {
          ...page,
          database: {
            ...page.database,
            properties: nextProps,
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  // Spatial Canvas persistence mutations (coordinates, dimensions, viewport, connections)
  const setPageCanvasMode = useCallback(
    (pageId: string, mode: 'document' | 'canvas') => {
      mutatePage(pageId, (page, hlc) => ({
        ...page,
        canvasMode: mode,
        updatedAt: Date.now(),
        hlc,
      }));
    },
    [mutatePage]
  );

  const updateBlockSpatial = useCallback(
    (pageId: string, blockId: string, spatial: SpatialBox) => {
      const clamped = clampSpatialBox(spatial, false);
      mutatePage(pageId, (page, hlc) => {
        const blk = page.blocks[blockId];
        if (!blk) return page;
        return {
          ...page,
          blocks: {
            ...page.blocks,
            [blockId]: {
              ...blk,
              canvas: clamped,
              hlc,
            },
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const batchUpdateBlocksSpatial = useCallback(
    (pageId: string, updates: Record<string, SpatialBox>) => {
      const entries = Object.entries(updates);
      if (entries.length === 0) return;
      mutatePage(pageId, (page, hlc) => {
        const nextBlocks = { ...page.blocks };
        let changed = false;
        for (const [blockId, box] of entries) {
          const blk = nextBlocks[blockId];
          if (!blk) continue;
          nextBlocks[blockId] = {
            ...blk,
            canvas: clampSpatialBox(box, false),
            hlc,
          };
          changed = true;
        }
        if (!changed) return page;
        return {
          ...page,
          blocks: nextBlocks,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const updateDatabaseRowSpatial = useCallback(
    (pageId: string, rowId: string, spatial: SpatialBox) => {
      const clamped = clampSpatialBox(spatial, false);
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const row = page.database.rows[rowId];
        if (!row) return page;
        return {
          ...page,
          database: {
            ...page.database,
            rows: {
              ...page.database.rows,
              [rowId]: {
                ...row,
                canvas: clamped,
                hlc,
              },
            },
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const batchUpdateRowsSpatial = useCallback(
    (pageId: string, updates: Record<string, SpatialBox>) => {
      const entries = Object.entries(updates);
      if (entries.length === 0) return;
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const nextRows = { ...page.database.rows };
        let changed = false;
        for (const [rowId, box] of entries) {
          const row = nextRows[rowId];
          if (!row) continue;
          nextRows[rowId] = {
            ...row,
            canvas: clampSpatialBox(box, false),
            hlc,
          };
          changed = true;
        }
        if (!changed) return page;
        return {
          ...page,
          database: {
            ...page.database,
            rows: nextRows,
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const updatePageCanvasViewport = useCallback(
    (pageId: string, viewport: CanvasViewport) => {
      const clamped = clampViewport(viewport);
      mutatePage(pageId, (page, hlc) => ({
        ...page,
        canvasViewport: clamped,
        updatedAt: Date.now(),
        hlc,
      }));
    },
    [mutatePage]
  );

  const addCanvasEdge = useCallback(
    (
      pageId: string,
      fromId: string,
      toId: string,
      label?: string,
      kind?: 'manual' | 'mindmap'
    ) => {
      if (!fromId || !toId || fromId === toId) return;
      mutatePage(pageId, (page, hlc) => {
        const existing = page.canvasEdges ?? [];
        if (existing.some((e) => e.fromId === fromId && e.toId === toId)) return page;
        const edge: CanvasEdge = {
          id: `edge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          fromId,
          toId,
          label: label?.trim() || undefined,
          kind: kind ?? 'manual',
        };
        return {
          ...page,
          canvasEdges: [...existing, edge],
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const setCanvasEdges = useCallback(
    (pageId: string, nextEdges: CanvasEdge[]) => {
      mutatePage(pageId, (page, hlc) => ({
        ...page,
        canvasEdges: nextEdges,
        updatedAt: Date.now(),
        hlc,
      }));
    },
    [mutatePage]
  );

  const updateCanvasEdgeLabel = useCallback(
    (pageId: string, edgeId: string, label: string) => {
      mutatePage(pageId, (page, hlc) => {
        const existing = page.canvasEdges ?? [];
        let changed = false;
        const trimmed = label.trim();
        const next = existing.map((e) => {
          if (e.id !== edgeId) return e;
          changed = true;
          return {
            ...e,
            label: trimmed || undefined,
          };
        });
        if (!changed) return page;
        return {
          ...page,
          canvasEdges: next,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const removeCanvasEdge = useCallback(
    (pageId: string, edgeId: string) => {
      mutatePage(pageId, (page, hlc) => {
        const existing = page.canvasEdges ?? [];
        const next = existing.filter((e) => e.id !== edgeId);
        if (next.length === existing.length) return page;
        return {
          ...page,
          canvasEdges: next,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const importCsvIntoDatabase = useCallback(
    (pageId: string, csvText: string): number => {
      let importedCount = 0;
      mutatePage(pageId, (page, hlc) => {
        if (!page.database) return page;
        const parsed = parseCsvToDatabase(page.database.title, csvText, hlc);
        const importedRows = getOrderedRows(parsed);
        if (importedRows.length === 0) return page;

        const existingProps = [...page.database.properties];
        const propByLower = new Map(existingProps.map((p) => [p.name.toLowerCase(), p]));
        const colMapping = new Map<string, DatabaseProperty>();

        parsed.properties.forEach((p, idx) => {
          const match =
            propByLower.get(p.name.toLowerCase()) ??
            (idx === 0 ? existingProps.find((ep) => ep.type === 'title') : undefined);
          if (match) {
            colMapping.set(p.id, match);
          } else {
            const addedProp: DatabaseProperty = {
              ...p,
              id: `prop_csv_${Date.now().toString(36)}_${idx}`,
            };
            existingProps.push(addedProp);
            propByLower.set(addedProp.name.toLowerCase(), addedProp);
            colMapping.set(p.id, addedProp);
          }
        });

        const existingRows = getOrderedRows(page.database);
        let lastOrder = existingRows.length > 0 ? existingRows[existingRows.length - 1].order : null;
        const nextRows = { ...page.database.rows };

        importedRows.forEach((srcRow, idx) => {
          const rowId = `row_csv_${Date.now().toString(36)}_${idx}`;
          const order = generateOrderKey(lastOrder, null);
          lastOrder = order;
          const mappedProps: Record<string, PropertyValue> = {};
          for (const [srcPropId, rawVal] of Object.entries(srcRow.properties)) {
            const targetProp = colMapping.get(srcPropId);
            if (!targetProp || targetProp.type === 'formula') continue;
            if (targetProp.type === 'number') {
              const cleaned = Number(String(rawVal).replace(/[$,%\s,]/g, ''));
              mappedProps[targetProp.id] = Number.isFinite(cleaned) ? cleaned : 0;
            } else if (targetProp.type === 'checkbox') {
              mappedProps[targetProp.id] = Boolean(rawVal);
            } else {
              mappedProps[targetProp.id] = rawVal;
            }
          }
          nextRows[rowId] = {
            id: rowId,
            order,
            hlc,
            properties: mappedProps,
          };
          importedCount += 1;
        });

        return {
          ...page,
          database: {
            ...page.database,
            properties: existingProps,
            rows: nextRows,
            hlc,
          },
          updatedAt: Date.now(),
          hlc,
        };
      });
      return importedCount;
    },
    [mutatePage]
  );

  const attachInlineDatabase = useCallback(
    (pageId: string, title = 'Inline Database') => {
      mutatePage(pageId, (page, hlc) => {
        if (page.database) return page;
        const rowKeys = generateSequentialOrderKeys(2);
        const inlineDb: NotionDatabase = {
          id: `db_inline_${pageId}`,
          title,
          icon: '🗂️',
          defaultView: 'table',
          groupByPropertyId: 'prop_status',
          hlc,
          properties: [
            { id: 'prop_title', name: 'Name', type: 'title', width: 240 },
            {
              id: 'prop_status',
              name: 'Status',
              type: 'status',
              options: ['Backlog', 'In Progress', 'In Review', 'Done'],
              width: 130,
            },
            {
              id: 'prop_priority',
              name: 'Priority',
              type: 'select',
              options: ['High', 'Medium', 'Low'],
              width: 100,
            },
            { id: 'prop_done', name: 'Done', type: 'checkbox', width: 70 },
          ],
          rows: {
            [`${pageId}_ir1`]: {
              id: `${pageId}_ir1`,
              order: rowKeys[0],
              hlc,
              properties: {
                prop_title: 'Verify CRDT convergence across WebSocket peers',
                prop_status: 'In Progress',
                prop_priority: 'High',
                prop_done: false,
              },
            },
            [`${pageId}_ir2`]: {
              id: `${pageId}_ir2`,
              order: rowKeys[1],
              hlc,
              properties: {
                prop_title: 'Audit AES-256-GCM encryption on inline database rows',
                prop_status: 'Backlog',
                prop_priority: 'Medium',
                prop_done: false,
              },
            },
          },
        };
        return {
          ...page,
          database: inlineDb,
          updatedAt: Date.now(),
          hlc,
        };
      });
    },
    [mutatePage]
  );

  const movePageToParent = useCallback(
    (pageId: string, newParentId: string | null): boolean => {
      if (newParentId !== null) {
        const validIds = new Set(getValidMoveTargets(workspace.pages, pageId).map((p) => p.id));
        if (!validIds.has(newParentId)) return false;
      }
      mutatePage(
        pageId,
        (page, hlc) => ({
          ...page,
          parentId: newParentId,
          updatedAt: Date.now(),
          hlc,
        }),
        { label: 'Move page' }
      );
      return true;
    },
    [mutatePage, workspace.pages]
  );

  const convertPageToDatabase = useCallback(
    (pageId: string) => {
      mutatePage(
        pageId,
        (page, hlc) => {
          if (page.pageType === 'database' && page.database) return page;
          const liveBlocks = getOrderedBlocks(page).filter((b) => b.content.trim().length > 0);
          const seedTitles =
            liveBlocks.length > 0
              ? liveBlocks.slice(0, 12).map((b) => ({
                  title: b.content.trim().slice(0, 140),
                  done: b.type === 'todo' ? Boolean(b.checked) : false,
                  points: b.type.startsWith('heading') ? 5 : 2,
                }))
              : [
                  { title: 'Initial milestone item', done: false, points: 3 },
                  { title: 'Follow-up review task', done: false, points: 2 },
                ];

          const rowKeys = generateSequentialOrderKeys(seedTitles.length);
          const rows: Record<string, DatabaseRow> = {};
          const todayIso = new Date().toISOString().slice(0, 10);
          seedTitles.forEach((item, idx) => {
            const rowId = `${pageId}_conv_${idx}`;
            const targetDate = new Date(Date.now() + (idx + 2) * 86400 * 1000)
              .toISOString()
              .slice(0, 10);
            rows[rowId] = {
              id: rowId,
              order: rowKeys[idx],
              hlc,
              properties: {
                prop_title: item.title,
                prop_status: item.done ? 'Shipped' : idx === 0 ? 'In Progress' : 'Backlog',
                prop_points: item.points,
                prop_due: idx === 0 ? todayIso : targetDate,
                prop_done: item.done,
              },
            };
          });

          const convertedDb: NotionDatabase = page.database ?? {
            id: `db_${pageId}`,
            title: page.title || 'Converted Database',
            icon: '🗂️',
            defaultView: 'table',
            groupByPropertyId: 'prop_status',
            hlc,
            properties: [
              { id: 'prop_title', name: 'Name', type: 'title', width: 250 },
              {
                id: 'prop_status',
                name: 'Status',
                type: 'status',
                options: ['Backlog', 'In Progress', 'In Review', 'Shipped'],
                width: 130,
              },
              { id: 'prop_points', name: 'Points', type: 'number', width: 90 },
              { id: 'prop_due', name: 'Due Date', type: 'date', width: 120 },
              { id: 'prop_done', name: 'Done', type: 'checkbox', width: 76 },
              {
                id: 'prop_score',
                name: 'Weighted',
                type: 'formula',
                formula: 'if(Done, Points * 10, Points * 2)',
                width: 110,
              },
            ],
            rows,
          };

          return {
            ...page,
            pageType: 'database',
            icon: page.icon === '📄' ? '🗂️' : page.icon,
            style: { ...page.style, fullWidth: true },
            database: convertedDb,
            updatedAt: Date.now(),
            hlc,
          };
        },
        { label: 'Convert page to database' }
      );
    },
    [mutatePage]
  );

  const openOrCreateDailyNote = useCallback(
    (dateKey?: string): string => {
      const targetDate = dateKey || formatDailyDateKey(new Date());
      const existing = Object.values(workspacePagesRef.current).find(
        (p) => !p.isTrashed && p.dailyDate === targetDate
      );
      if (existing) {
        setActivePageId(existing.id);
        return existing.id;
      }

      return createPage({
        parentId: null,
        title: formatDailyNoteTitle(targetDate),
        icon: '📅',
        pageType: 'page',
        objectType: 'daily_note',
        dailyDate: targetDate,
        objectProperties: {
          mood: 'Focused',
          focus: 'Top priority milestone',
        },
        tags: ['daily'],
        blocks: [
          {
            type: 'heading2',
            content: 'Priorities & Outcomes',
          },
          {
            type: 'todo',
            content: 'Review open sprint relations & agent handoffs',
            checked: false,
          },
          {
            type: 'heading2',
            content: 'Notes & Decisions',
          },
          {
            type: 'bulleted_list',
            content: '',
          },
        ],
      });
    },
    [createPage]
  );

  const appendToDailyNote = useCallback(
    (dateKey: string, text: string, asTodo = true): string => {
      const cleaned = text.trim();
      if (!cleaned) return '';
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const existing = Object.values(workspacePagesRef.current).find(
        (p) => !p.isTrashed && p.dailyDate === dateKey
      );
      const blockInit: Partial<Omit<NotionBlock, 'id' | 'order' | 'hlc'>> = asTodo
        ? { type: 'todo', content: `${cleaned} (${stamp})`, checked: false }
        : { type: 'bulleted_list', content: `${cleaned} (${stamp})` };

      if (existing) {
        addBlock(existing.id, null, blockInit);
        return existing.id;
      }

      return createPage({
        parentId: null,
        title: formatDailyNoteTitle(dateKey),
        icon: '📅',
        pageType: 'page',
        objectType: 'daily_note',
        dailyDate: dateKey,
        objectProperties: { mood: 'Focused', focus: cleaned.slice(0, 60) },
        tags: ['daily'],
        blocks: [
          { type: 'heading2', content: 'Daily Log' },
          {
            type: blockInit.type ?? 'todo',
            content: blockInit.content ?? cleaned,
            checked: blockInit.checked,
          },
        ],
      });
    },
    [addBlock, createPage]
  );

  const quickCaptureToInbox = useCallback(
    (
      text: string,
      mode: 'note' | 'todo' | 'link' = 'note',
      destination: string = 'inbox'
    ): string => {
      const cleaned = text.trim();
      if (!cleaned) return '';

      if (destination === 'daily_today') {
        const todayKey = formatDailyDateKey(new Date());
        return appendToDailyNote(todayKey, cleaned, mode === 'todo');
      }

      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const blockInit: Partial<Omit<NotionBlock, 'id' | 'order' | 'hlc'>> =
        mode === 'todo'
          ? { type: 'todo', content: `${cleaned} (${stamp})`, checked: false }
          : mode === 'link'
            ? { type: 'callout', icon: '🔗', content: `${cleaned} — captured ${stamp}` }
            : { type: 'bulleted_list', content: `${cleaned} (${stamp})` };

      if (destination.startsWith('project:')) {
        const targetProjId = destination.slice('project:'.length).trim();
        const targetProj = workspace.pages[targetProjId];
        if (targetProj && !targetProj.isTrashed) {
          addBlock(targetProj.id, null, blockInit);
          return targetProj.id;
        }
      }

      const existingInbox = Object.values(workspace.pages).find(
        (p) => !p.isTrashed && p.title.toLowerCase() === 'daily inbox'
      );

      if (existingInbox) {
        addBlock(existingInbox.id, null, blockInit);
        return existingInbox.id;
      }

      const inboxId = createPage({
        parentId: null,
        title: 'Daily Inbox',
        icon: '📥',
        pageType: 'page',
        blocks: [
          {
            type: 'callout',
            icon: '⚡',
            content: 'Zero-latency local-first Quick Capture inbox. Everything added via ⌘⇧N lands here encrypted.',
          },
          {
            type: blockInit.type ?? 'bulleted_list',
            content: blockInit.content ?? cleaned,
            checked: blockInit.checked,
            icon: blockInit.icon,
          },
        ],
      });
      return inboxId;
    },
    [addBlock, appendToDailyNote, createPage, workspace.pages]
  );

  const createTypedObjectPage = useCallback(
    (objectType: ObjectTypeId, customTitle?: string): string => {
      if (objectType === 'daily_note') {
        return openOrCreateDailyNote(formatDailyDateKey(new Date()));
      }
      const def = getObjectTypeDefinition(objectType);
      const initialProps: Record<string, PropertyValue> = {};
      for (const field of def?.fields ?? []) {
        if (field.inputType === 'select' && field.options?.[0]) {
          initialProps[field.key] = field.options[0];
        } else if (field.inputType === 'date') {
          initialProps[field.key] = formatDailyDateKey(new Date());
        } else {
          initialProps[field.key] = '';
        }
      }
      return createPage({
        parentId: null,
        title: customTitle?.trim() || `Untitled ${def?.label || 'Object'}`,
        icon: def?.icon || '📄',
        pageType: 'page',
        objectType,
        objectProperties: initialProps,
        tags: [objectType],
        blocks: [
          {
            type: 'heading2',
            content: `${def?.label || 'Object'} Context`,
          },
          {
            type: 'paragraph',
            content: '',
          },
        ],
      });
    },
    [createPage, openOrCreateDailyNote]
  );

  const createSyncedBlockMirror = useCallback(
    (sourcePageId: string, sourceBlockId: string, targetPageId: string): string | null => {
      const sourcePage = workspacePagesRef.current[sourcePageId];
      const targetPage = workspacePagesRef.current[targetPageId];
      const sourceBlk = sourcePage?.blocks[sourceBlockId];
      if (!sourcePage || !targetPage || !sourceBlk || targetPage.isTrashed) return null;

      const syncGroupId =
        sourceBlk.syncGroupId ||
        `sync_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

      if (!sourceBlk.syncGroupId || sourceBlk.type !== 'synced_block') {
        updateBlock(sourcePageId, sourceBlockId, {
          type: 'synced_block',
          syncGroupId,
        });
      }

      return addBlock(targetPageId, null, {
        type: 'synced_block',
        syncGroupId,
        content: sourceBlk.content,
        textAlign: sourceBlk.textAlign,
      });
    },
    [addBlock, updateBlock]
  );

  const executeButtonAutomation = useCallback(
    (
      spec: ButtonAutomationSpec,
      ctx: { pageId: string; rowId?: string }
    ): { matched: boolean; executedCount: number; summary: string } => {
      const pagesSnapshot = workspacePagesRef.current;
      const currentPage = pagesSnapshot[ctx.pageId];
      const currentDb = currentPage?.database;
      const currentRow = ctx.rowId && currentDb ? currentDb.rows[ctx.rowId] : undefined;

      const { matched, actionsToRun } = planButtonExecution(spec, {
        row: currentRow,
        page: currentPage,
      });

      const summaries: string[] = [];

      for (const act of actionsToRun) {
        if (act.kind === 'set_row_property' && ctx.rowId && currentDb) {
          const targetProp =
            currentDb.properties.find((p) => p.id === act.propId) ??
            currentDb.properties.find(
              (p) => p.name.toLowerCase() === act.propId.toLowerCase()
            );
          if (targetProp) {
            let parsedVal: PropertyValue = act.value;
            if (targetProp.type === 'checkbox') {
              parsedVal =
                typeof act.value === 'boolean'
                  ? act.value
                  : String(act.value).toLowerCase() === 'true';
            } else if (targetProp.type === 'number') {
              parsedVal = Number(act.value ?? 0);
            }
            updateDatabaseRow(ctx.pageId, ctx.rowId, targetProp.id, parsedVal);
            summaries.push(`${targetProp.name} → ${String(parsedVal)}`);
          }
        } else if (act.kind === 'append_block_to_page') {
          const rendered = interpolateButtonTemplate(act.template || spec.label, {
            row: currentRow,
            database: currentDb,
            page: currentPage,
          });
          if (act.targetPageId === 'daily_today') {
            appendToDailyNote(
              formatDailyDateKey(new Date()),
              rendered,
              (act.blockType ?? 'todo') === 'todo'
            );
            summaries.push("Logged to Today's Note");
          } else {
            const destPageId =
              !act.targetPageId || act.targetPageId === 'self'
                ? ctx.pageId
                : pagesSnapshot[act.targetPageId]
                  ? act.targetPageId
                  : ctx.pageId;
            const bType = act.blockType || 'todo';
            addBlock(destPageId, null, {
              type: bType,
              content: rendered,
              checked: bType === 'todo' ? false : undefined,
            });
            summaries.push(`Appended ${bType} block`);
          }
        } else if (act.kind === 'add_database_row') {
          const destPageId =
            act.targetDatabasePageId && pagesSnapshot[act.targetDatabasePageId]?.database
              ? act.targetDatabasePageId
              : ctx.pageId;
          const destDb = pagesSnapshot[destPageId]?.database;
          if (destDb) {
            const titleCol =
              destDb.properties.find((p) => p.type === 'title') ?? destDb.properties[0];
            const statusCol = destDb.properties.find(
              (p) => p.type === 'status' || p.type === 'select'
            );
            const rendered = interpolateButtonTemplate(act.initialTitle || 'Automated item', {
              row: currentRow,
              database: currentDb,
              page: currentPage,
            });
            addDatabaseRow(destPageId, {
              ...(titleCol ? { [titleCol.id]: rendered } : {}),
              ...(statusCol && act.statusValue ? { [statusCol.id]: act.statusValue } : {}),
            });
            summaries.push(`Added row to ${destDb.title}`);
          }
        } else if (act.kind === 'add_page_tag' && currentPage) {
          const cleanedTag = act.tag.trim().toLowerCase();
          if (cleanedTag) {
            const merged = Array.from(new Set([...(currentPage.tags ?? []), cleanedTag]));
            updatePageMeta(ctx.pageId, { tags: merged });
            summaries.push(`Tagged #${cleanedTag}`);
          }
        }
      }

      return {
        matched,
        executedCount: actionsToRun.length,
        summary:
          summaries.length > 0
            ? summaries.join(' · ')
            : matched
              ? 'Executed rule'
              : 'Condition not met',
      };
    },
    [addBlock, addDatabaseRow, appendToDailyNote, updateDatabaseRow, updatePageMeta]
  );

  const updatePageCanvasStrokes = useCallback(
    (pageId: string, strokes: CanvasInkStroke[]) => {
      const stamp = nextHlc();
      mutatePage(
        pageId,
        (page, hlc) => ({
          ...page,
          canvasStrokes: strokes.map((s) => ({ ...s, hlc: s.hlc || stamp })),
          updatedAt: Date.now(),
          hlc,
        }),
        { coalesceUndo: true, label: 'Draw canvas ink' }
      );
    },
    [mutatePage, nextHlc]
  );

  const bulkGenerateDatabaseRows = useCallback(
    (pageId: string, count = 10000): number => {
      const clampedCount = Math.max(1, Math.min(20000, count));
      let added = 0;
      mutatePage(
        pageId,
        (page, hlc) => {
          if (!page.database) return page;
          const db = page.database;
          const existingOrdered = getOrderedRows(db);
          const lastOrder =
            existingOrdered.length > 0 ? existingOrdered[existingOrdered.length - 1].order : null;
          const keys = generateSequentialOrderKeys(clampedCount, lastOrder);
          const nextRows: Record<string, DatabaseRow> = { ...db.rows };
          const titleProp = db.properties.find((p) => p.type === 'title') ?? db.properties[0];
          const statusProp = db.properties.find((p) => p.type === 'status' || p.type === 'select');
          const numProp = db.properties.find((p) => p.type === 'number');
          const checkProp = db.properties.find((p) => p.type === 'checkbox');
          const dateProp = db.properties.find((p) => p.type === 'date');
          const statusChoices = statusProp?.options ?? ['Backlog', 'In Progress', 'Shipped'];
          const prefix = Date.now().toString(36);

          for (let i = 0; i < clampedCount; i += 1) {
            const rowId = `row_bulk_${prefix}_${i}`;
            const props: Record<string, PropertyValue> = {};
            if (titleProp) {
              props[titleProp.id] = `Benchmark Record #${existingOrdered.length + i + 1}`;
            }
            if (statusProp) {
              props[statusProp.id] = statusChoices[i % statusChoices.length];
            }
            if (numProp) {
              props[numProp.id] = ((i % 13) + 1) * 2;
            }
            if (checkProp) {
              props[checkProp.id] = i % 3 === 0;
            }
            if (dateProp) {
              const day = String((i % 28) + 1).padStart(2, '0');
              props[dateProp.id] = `2026-12-${day}`;
            }
            nextRows[rowId] = {
              id: rowId,
              order: keys[i],
              hlc,
              properties: props,
            };
            added += 1;
          }

          return {
            ...page,
            database: {
              ...db,
              rows: nextRows,
              hlc,
            },
            updatedAt: Date.now(),
            hlc,
          };
        },
        { label: `Generate ${clampedCount} benchmark rows` }
      );
      return added;
    },
    [mutatePage]
  );

  const linkUnlinkedMention = useCallback(
    (sourcePageId: string, targetTitle: string, matchedTerm?: string, blockId?: string) => {
      const trimmedTarget = targetTitle.trim();
      if (!trimmedTarget) return;
      const termToLink = matchedTerm?.trim() || trimmedTarget;
      mutatePage(
        sourcePageId,
        (page, hlc) => {
          let replaced = false;
          const nextBlocks: Record<string, NotionBlock> = { ...page.blocks };
          const ordered = getOrderedBlocks(page);
          const candidateBlocks =
            blockId && page.blocks[blockId]
              ? [page.blocks[blockId], ...ordered.filter((b) => b.id !== blockId)]
              : ordered;

          for (const blk of candidateBlocks) {
            if (replaced || blk.type === 'code') continue;
            const nextContent = autoLinkTermInText(blk.content, termToLink, trimmedTarget);
            if (nextContent !== blk.content) {
              nextBlocks[blk.id] = {
                ...blk,
                content: nextContent,
                hlc,
              };
              replaced = true;
            }
          }
          if (!replaced) return page;
          return {
            ...page,
            blocks: nextBlocks,
            updatedAt: Date.now(),
            hlc,
          };
        },
        { label: `Link mention [[${trimmedTarget}]]` }
      );
    },
    [mutatePage]
  );

  const linkAllUnlinkedMentions = useCallback(
    (
      mentions: Array<{
        sourcePageId: string;
        targetPageTitle: string;
        matchedTerm?: string;
        blockId?: string;
      }>
    ): number => {
      if (mentions.length === 0) return 0;
      const bySource = new Map<
        string,
        Array<{ targetPageTitle: string; matchedTerm?: string; blockId?: string }>
      >();
      for (const m of mentions) {
        const list = bySource.get(m.sourcePageId) ?? [];
        list.push(m);
        bySource.set(m.sourcePageId, list);
      }

      let linkedTotal = 0;
      for (const [sourcePageId, items] of bySource.entries()) {
        mutatePage(
          sourcePageId,
          (page, hlc) => {
            const nextBlocks: Record<string, NotionBlock> = { ...page.blocks };
            let pageChanged = false;
            for (const item of items) {
              const trimmedTarget = item.targetPageTitle.trim();
              if (!trimmedTarget) continue;
              const termToLink = item.matchedTerm?.trim() || trimmedTarget;
              const ordered = Object.values(nextBlocks).sort((a, b) => (a.order < b.order ? -1 : 1));
              const candidateBlocks =
                item.blockId && nextBlocks[item.blockId]
                  ? [nextBlocks[item.blockId], ...ordered.filter((b) => b.id !== item.blockId)]
                  : ordered;
              for (const blk of candidateBlocks) {
                if (blk.type === 'code') continue;
                const nextContent = autoLinkTermInText(blk.content, termToLink, trimmedTarget);
                if (nextContent !== blk.content) {
                  nextBlocks[blk.id] = {
                    ...blk,
                    content: nextContent,
                    hlc,
                  };
                  pageChanged = true;
                  linkedTotal += 1;
                  break;
                }
              }
            }
            if (!pageChanged) return page;
            return {
              ...page,
              blocks: nextBlocks,
              updatedAt: Date.now(),
              hlc,
            };
          },
          { label: `Auto-link ${items.length} mention(s)` }
        );
      }
      return linkedTotal;
    },
    [mutatePage]
  );

  const importPagesBatch = useCallback(
    (docs: ImportedPagePayload[]): string[] => {
      if (docs.length === 0) return [];
      const createdIds: string[] = [];
      const hlc = nextHlc();

      const preallocatedIds = docs.map(
        (_, idx) => `page_imp_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`
      );

      setWorkspace((prev) => {
        pushUndoSnapshot(prev.pages, preallocatedIds, `Import ${docs.length} document(s)`, false);
        const nextPages: Record<string, NotionPage> = { ...prev.pages };
        const rootSiblings = Object.values(nextPages)
          .filter((p) => p.parentId === null && !p.isTrashed)
          .sort((a, b) => (a.order < b.order ? -1 : 1));
        let lastOrder = rootSiblings.length > 0 ? rootSiblings[rootSiblings.length - 1].order : null;
        const newlyCreated: NotionPage[] = [];

        docs.forEach((doc, idx) => {
          const id = preallocatedIds[idx];
          const order = generateOrderKey(lastOrder, null);
          lastOrder = order;

          const blockList =
            doc.blocks.length > 0
              ? doc.blocks
              : [{ type: 'paragraph' as const, content: '' }];
          const blockOrderKeys = generateSequentialOrderKeys(blockList.length);
          const blocksRecord: Record<string, NotionBlock> = {};
          blockList.forEach((b, bIdx) => {
            const bId = `blk_${id}_${bIdx}`;
            blocksRecord[bId] = {
              ...b,
              id: bId,
              order: blockOrderKeys[bIdx],
              hlc,
            };
          });

          const database: NotionDatabase | undefined = doc.database
            ? {
                ...doc.database,
                id: doc.database.id || `db_${id}`,
                hlc,
              }
            : undefined;

          const newPage: NotionPage = {
            id,
            title: doc.title,
            icon: doc.icon,
            cover: null,
            parentId: null,
            pageType: doc.pageType,
            isFavorite: false,
            isTrashed: false,
            mcpExposed: false,
            tags: doc.tags,
            style: { font: 'sans', smallText: false, fullWidth: doc.pageType === 'database' },
            blocks: blocksRecord,
            database,
            order,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            hlc,
          };

          nextPages[id] = newPage;
          createdIds.push(id);
          newlyCreated.push(newPage);
        });

        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: hlc,
        };
        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        void enqueueEncryptedPagesBatch(newlyCreated, nextPages);
        return nextWs;
      });

      if (createdIds.length > 0) {
        setActivePageId(createdIds[0]);
      }
      return createdIds;
    },
    [enqueueEncryptedPagesBatch, nextHlc, pushUndoSnapshot]
  );

  const applyProjectMigrationPlan = useCallback(
    async (
      report: MigrationDryRunReport
    ): Promise<{ pageIds: string[]; attachmentsSaved: number }> => {
      if (report.plannedPages.length === 0) {
        return { pageIds: [], attachmentsSaved: 0 };
      }
      const hlc = nextHlc();
      const targetIds = report.plannedPages.map((p) => p.targetPageId);

      setWorkspace((prev) => {
        pushUndoSnapshot(
          prev.pages,
          targetIds,
          `Migrate ${report.projectName}`,
          false
        );
        const nextPages: Record<string, NotionPage> = { ...prev.pages };
        const touched: NotionPage[] = [];

        for (const planned of report.plannedPages) {
          const stamped: NotionPage = {
            ...planned.pageObject,
            mcpConsentHlc:
              planned.pageObject.mcpExposed && !prev.pages[planned.targetPageId]?.mcpExposed
                ? hlc
                : planned.pageObject.mcpConsentHlc,
            updatedAt: Date.now(),
            hlc,
          };
          nextPages[planned.targetPageId] = stamped;
          touched.push(stamped);
        }

        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: hlc,
        };
        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        void enqueueEncryptedPagesBatch(touched, nextPages);
        return nextWs;
      });

      let attachmentsSaved = 0;
      for (const att of report.verifiedAttachments) {
        const saved = await createOfflineFirstAttachment({
          clientTempId: `att_mig_${att.sourceAttachmentId}`,
          targetType: 'page',
          targetId: att.targetPageId,
          fileName: att.fileName,
          mimeType: att.mimeType,
          contentBase64: att.contentBase64,
          description: `Migrated from ${report.projectName} (SHA-256 verified)`,
          uploadedBy: displayNameRef.current || 'Migration Importer',
          uploaderType: 'user',
        });
        if (saved.ok) {
          attachmentsSaved += 1;
        }
      }

      if (targetIds.length > 0) {
        setActivePageId(targetIds[0]);
      }
      return { pageIds: targetIds, attachmentsSaved };
    },
    [enqueueEncryptedPage, nextHlc, pushUndoSnapshot]
  );

  const retryPendingAttachments = useCallback(async () => {
    const res = await syncAllPendingAttachments();
    const pending = await listAllPendingLocalAttachments().catch(() => []);
    setAttachmentSyncStats({
      pendingCount: pending.filter((a) => a.syncState === 'pending_upload').length,
      failedCount: pending.filter((a) => a.syncState === 'sync_error').length,
    });
    return res;
  }, []);

  const toggleOfflineSimulation = useCallback(() => {
    setIsOfflineSimulated((prev) => {
      const next = !prev;
      offlineSimRef.current = next;
      if (next) {
        setSyncStatus('offline');
      } else {
        void flushOutboxAndPull(workspace);
        void syncAgentIndex(workspace.pages);
      }
      return next;
    });
  }, [flushOutboxAndPull, syncAgentIndex, workspace]);

  // Vault Security Controls (Passphrase, Lock, Unlock, Recovery Key Pair)
  const setVaultPassphrase = useCallback(
    async (passphrase: string): Promise<{ ok: boolean; error?: string }> => {
      if (passphrase.trim().length < 6) {
        return { ok: false, error: 'Passphrase must be at least 6 characters.' };
      }
      const salt = vaultState.salt || generateSaltBase64();
      const derived = await deriveKeyFromPassphrase(passphrase, salt);
      const verifier = await createVaultVerifier(derived.key);

      vaultKeyRef.current = derived.key;
      const nextVersion = vaultState.keyVersion + 1;

      await saveStoredVaultMaterial({
        rawKeyBase64: bytesToBase64(derived.rawBytes),
        saltBase64: salt,
        passphraseProtected: true,
      });

      setVaultState({
        ready: true,
        locked: false,
        hasPassphrase: true,
        fingerprint: derived.fingerprint,
        recoveryKey: derived.recoveryKey,
        salt,
        keyVersion: nextVersion,
      });

      // Re-encrypt all pages under the new key and update server metadata
      try {
        await fetch('/api/vault/meta', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: workspace.workspaceName,
            salt,
            keyFingerprint: derived.fingerprint,
            keyVersion: nextVersion,
            verifierIv: verifier.iv,
            verifierCipher: verifier.ciphertext,
          }),
        });
      } catch {
        // Offline safe
      }

      const reEncrypted: EncryptedEnvelope[] = [];
      for (const page of Object.values(workspace.pages)) {
        const { iv, ciphertext } = await encryptJson(derived.key, page);
        reEncrypted.push({
          id: `rec_${page.id}`,
          opId: `${page.id}:${nextHlc()}`,
          entityType: 'page',
          entityId: page.id,
          hlc: page.hlc,
          deviceId: deviceIdRef.current,
          keyVersion: nextVersion,
          iv,
          ciphertext,
          deleted: page.isTrashed,
        });
      }
      outboxRef.current = reEncrypted;
      setPendingCount(reEncrypted.length);
      await savePendingOutbox(reEncrypted);
      await flushOutboxAndPull(workspace);

      return { ok: true };
    },
    [flushOutboxAndPull, nextHlc, vaultState.keyVersion, vaultState.salt, workspace]
  );

  const lockVault = useCallback(async () => {
    vaultKeyRef.current = null;
    await saveStoredVaultMaterial({
      rawKeyBase64: null,
      saltBase64: vaultState.salt || generateSaltBase64(),
      passphraseProtected: true,
    });
    setVaultState((prev) => ({ ...prev, locked: true }));
  }, [vaultState.salt]);

  const unlockVaultWithPassphrase = useCallback(
    async (passphrase: string): Promise<{ ok: boolean; error?: string }> => {
      const salt = vaultState.salt;
      if (!salt) return { ok: false, error: 'Missing vault salt.' };
      const derived = await deriveKeyFromPassphrase(passphrase, salt);

      try {
        const metaRes = await fetch('/api/vault/meta');
        if (metaRes.ok) {
          const { vault } = await metaRes.json();
          if (vault?.verifierIv && vault?.verifierCipher) {
            const valid = await verifyVaultKey(derived.key, vault.verifierIv, vault.verifierCipher);
            if (!valid) {
              return { ok: false, error: 'Incorrect passphrase — decryption verifier failed.' };
            }
          }
        }
      } catch {
        // Proceed locally if offline
      }

      vaultKeyRef.current = derived.key;
      await saveStoredVaultMaterial({
        rawKeyBase64: bytesToBase64(derived.rawBytes),
        saltBase64: salt,
        passphraseProtected: true,
      });
      setVaultState((prev) => ({
        ...prev,
        locked: false,
        fingerprint: derived.fingerprint,
        recoveryKey: derived.recoveryKey,
      }));
      await flushOutboxAndPull(workspace);
      return { ok: true };
    },
    [flushOutboxAndPull, vaultState.salt, workspace]
  );

  const importRecoveryKeyAndSync = useCallback(
    async (recoveryKeyInput: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const rawBytes = parseRecoveryKey(recoveryKeyInput);
        const key = await importRawAesKey(rawBytes);
        const fingerprint = await computeKeyFingerprint(rawBytes);
        const normalized = formatRecoveryKey(rawBytes);
        vaultKeyRef.current = key;

        await saveStoredVaultMaterial({
          rawKeyBase64: bytesToBase64(rawBytes),
          saltBase64: vaultState.salt || generateSaltBase64(),
          passphraseProtected: vaultState.hasPassphrase,
        });

        setVaultState((prev) => ({
          ...prev,
          locked: false,
          fingerprint,
          recoveryKey: normalized,
        }));

        await flushOutboxAndPull({ ...workspace, lastServerSeq: 0 });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid recovery key.',
        };
      }
    },
    [flushOutboxAndPull, vaultState.hasPassphrase, vaultState.salt, workspace]
  );

  const rotateVaultMasterKey = useCallback(async (): Promise<{
    ok: boolean;
    keyVersion?: number;
    recoveryKey?: string;
    error?: string;
  }> => {
    try {
      const salt = generateSaltBase64();
      const generated = await generateVaultKey();
      const verifier = await createVaultVerifier(generated.key);

      let nextVersion = vaultState.keyVersion + 1;
      try {
        const res = await fetch('/api/vault/rotate-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            salt,
            keyFingerprint: generated.fingerprint,
            verifierIv: verifier.iv,
            verifierCipher: verifier.ciphertext,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.vault?.keyVersion === 'number') {
            nextVersion = data.vault.keyVersion;
          }
        }
      } catch {
        // Offline safe
      }

      vaultKeyRef.current = generated.key;
      await saveStoredVaultMaterial({
        rawKeyBase64: bytesToBase64(generated.rawBytes),
        saltBase64: salt,
        passphraseProtected: false,
      });

      setVaultState({
        ready: true,
        locked: false,
        hasPassphrase: false,
        fingerprint: generated.fingerprint,
        recoveryKey: generated.recoveryKey,
        salt,
        keyVersion: nextVersion,
      });

      const reEncrypted: EncryptedEnvelope[] = [];
      for (const page of Object.values(workspace.pages)) {
        const { iv, ciphertext } = await encryptJson(generated.key, page);
        reEncrypted.push({
          id: `rec_${page.id}`,
          opId: `${page.id}:${nextHlc()}`,
          entityType: 'page',
          entityId: page.id,
          hlc: page.hlc,
          deviceId: deviceIdRef.current,
          keyVersion: nextVersion,
          iv,
          ciphertext,
          deleted: page.isTrashed,
        });
      }
      outboxRef.current = reEncrypted;
      setPendingCount(reEncrypted.length);
      await savePendingOutbox(reEncrypted);
      await flushOutboxAndPull(workspace);

      return { ok: true, keyVersion: nextVersion, recoveryKey: generated.recoveryKey };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Vault key rotation failed.',
      };
    }
  }, [flushOutboxAndPull, nextHlc, vaultState.keyVersion, workspace]);

  const honestSyncSummary = computeHonestSyncSummary({
    syncStatus: isOfflineSimulated || syncStatus === 'offline' ? 'offline' : syncStatus,
    pendingOutboxCount: pendingCount,
    pendingAttachmentCount: attachmentSyncStats.pendingCount,
    failedAttachmentCount: attachmentSyncStats.failedCount,
    vaultKeyMismatch,
  });

  const applyProposalLocally = useCallback(
    async (
      proposal: ChangeProposalItem
    ): Promise<{ ok: boolean; resultingRevision: string | null }> => {
      const targetPage = workspacePagesRef.current[proposal.targetPageId];
      if (!targetPage || targetPage.isTrashed) {
        return { ok: false, resultingRevision: null };
      }
      const resultingRevision = nextHlc();
      let updatedTarget: NotionPage | null = null;

      setWorkspace((prev) => {
        pushUndoSnapshot(
          prev.pages,
          proposal.targetPageId,
          `Apply proposal: ${proposal.title}`,
          false
        );
        const nextPages = applyVerifiedProposalMutation(
          prev.pages,
          proposal,
          resultingRevision,
          Date.now()
        );
        updatedTarget = nextPages[proposal.targetPageId] ?? null;
        workspacePagesRef.current = nextPages;
        const nextWs: WorkspaceState = {
          ...prev,
          pages: nextPages,
          lastHlc: resultingRevision,
        };
        void saveLocalWorkspace(nextWs);
        syncChannelRef.current?.post({
          type: 'CRDT_WORKSPACE_UPDATE',
          deviceId: deviceIdRef.current,
          senderTabId: tabIdRef.current,
          state: nextWs,
        });
        if (updatedTarget) {
          void enqueueEncryptedPage(updatedTarget, nextPages);
        }
        return nextWs;
      });

      return { ok: true, resultingRevision };
    },
    [enqueueEncryptedPage, nextHlc, pushUndoSnapshot]
  );

  const startEmptyWorkspace = useCallback(() => {
    try {
      window.localStorage.setItem('folio_empty_workspace_mode', '1');
    } catch {
      // Ignore storage error
    }
    const hlc = nextHlc();
    setWorkspace((prev) => {
      const projectIdsToTrash = Object.values(prev.pages)
        .filter((p) => p.objectType === 'project' && !p.isTrashed)
        .map((p) => p.id);
      pushUndoSnapshot(prev.pages, projectIdsToTrash, 'Switch to empty workspace', false);
      const nextPages: Record<string, NotionPage> = {};
      const touched: NotionPage[] = [];
      for (const [id, p] of Object.entries(prev.pages)) {
        if (p.objectType === 'project' && !p.isTrashed) {
          const trashedProj: NotionPage = { ...p, isTrashed: true, updatedAt: Date.now(), hlc };
          nextPages[id] = trashedProj;
          touched.push(trashedProj);
        } else {
          nextPages[id] = p;
        }
      }
      workspacePagesRef.current = nextPages;
      const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: hlc };
      void saveLocalWorkspace(nextWs);
      for (const tp of touched) {
        void enqueueEncryptedPage(tp, nextPages);
      }
      return nextWs;
    });
  }, [enqueueEncryptedPage, nextHlc, pushUndoSnapshot]);

  const startCleanSlateWorkspace = useCallback(() => {
    try {
      window.localStorage.setItem('folio_empty_workspace_mode', '1');
    } catch {
      // Ignore storage error
    }
    const hlc = nextHlc();
    setWorkspace((prev) => {
      const idsToTrash = Object.values(prev.pages)
        .filter((p) => !p.isTrashed)
        .map((p) => p.id);
      if (idsToTrash.length > 0) {
        pushUndoSnapshot(prev.pages, idsToTrash, 'Start fresh workspace', false);
      }
      const nextPages: Record<string, NotionPage> = {};
      const touched: NotionPage[] = [];
      const now = Date.now();
      for (const [id, p] of Object.entries(prev.pages)) {
        if (!p.isTrashed) {
          const trashedPage: NotionPage = {
            ...p,
            isFavorite: false,
            isPinnedProject: false,
            isTrashed: true,
            updatedAt: now,
            hlc,
          };
          nextPages[id] = trashedPage;
          touched.push(trashedPage);
        } else {
          nextPages[id] = p;
        }
      }
      workspacePagesRef.current = nextPages;
      const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: hlc };
      void saveLocalWorkspace(nextWs);
      void enqueueEncryptedPagesBatch(touched, nextPages);
      return nextWs;
    });
  }, [enqueueEncryptedPagesBatch, nextHlc, pushUndoSnapshot]);

  const loadSampleContinuityProjects = useCallback(() => {
    try {
      window.localStorage.removeItem('folio_empty_workspace_mode');
    } catch {
      // Ignore storage error
    }
    const hlc = nextHlc();
    const freshSeed = createInitialWorkspace(deviceIdRef.current);
    setWorkspace((prev) => {
      const nextPages: Record<string, NotionPage> = { ...prev.pages };
      const touched: NotionPage[] = [];
      for (const id of [...CONTINUITY_SEED_IDS, 'page_sprints']) {
        const seedPage = freshSeed.pages[id];
        if (!seedPage) continue;
        const restored: NotionPage = {
          ...(nextPages[id] ?? seedPage),
          ...seedPage,
          isTrashed: false,
          updatedAt: Date.now(),
          hlc,
        };
        nextPages[id] = restored;
        touched.push(restored);
      }
      workspacePagesRef.current = nextPages;
      const nextWs: WorkspaceState = { ...prev, pages: nextPages, lastHlc: hlc };
      void saveLocalWorkspace(nextWs);
      for (const tp of touched) {
        void enqueueEncryptedPage(tp, nextPages);
      }
      return nextWs;
    });
  }, [enqueueEncryptedPage, nextHlc]);

  return {
    workspace,
    activePageId,
    setActivePageId,
    activePage: workspace.pages[activePageId] ?? Object.values(workspace.pages).find((p) => !p.isTrashed) ?? null,
    deviceId: deviceIdRef.current,
    wsConnected,
    collaborators,
    selfClientId,
    displayName,
    setDisplayName,
    focusedBlockId,
    setFocusedBlockId,
    agentBoardEventTick,
    syncStatus,
    pendingCount,
    attachmentSyncStats,
    vaultKeyMismatch,
    honestSyncSummary,
    lastSyncMs,
    isOfflineSimulated,
    vaultState,
    createPage,
    createFromTemplate,
    duplicatePage,
    updatePageMeta,
    trashPage,
    restorePage,
    addBlock,
    updateBlock,
    splitBlockAtOffset,
    mergeBlockIntoPrevious,
    deleteBlock,
    moveBlock,
    batchDeleteBlocks,
    batchApplyBlockStyle,
    batchMoveBlocks,
    batchMoveBlocksToPage,
    replacePageBlocksFromMarkdown,
    saveEncryptedPageSnapshot,
    decryptPageSnapshot,
    restoreFullPageSnapshot,
    addDatabaseRow,
    updateDatabaseRow,
    deleteDatabaseRow,
    duplicateDatabaseRow,
    updateDatabaseRowMeta,
    ensureDatabaseRowPage,
    addDatabaseProperty,
    updateDatabaseProperty,
    deleteDatabaseProperty,
    duplicateDatabaseProperty,
    insertDatabasePropertyRelative,
    updateDatabaseMeta,
    importCsvIntoDatabase,
    setPageCanvasMode,
    updateBlockSpatial,
    batchUpdateBlocksSpatial,
    updateDatabaseRowSpatial,
    batchUpdateRowsSpatial,
    updatePageCanvasViewport,
    addCanvasEdge,
    setCanvasEdges,
    updateCanvasEdgeLabel,
    removeCanvasEdge,
    attachInlineDatabase,
    movePageToParent,
    convertPageToDatabase,
    openOrCreateDailyNote,
    appendToDailyNote,
    quickCaptureToInbox,
    createTypedObjectPage,
    createSyncedBlockMirror,
    executeButtonAutomation,
    updatePageCanvasStrokes,
    bulkGenerateDatabaseRows,
    linkUnlinkedMention,
    linkAllUnlinkedMentions,
    importPagesBatch,
    applyProjectMigrationPlan,
    applyProposalLocally,
    startEmptyWorkspace,
    startCleanSlateWorkspace,
    loadSampleContinuityProjects,
    retryPendingAttachments,
    canUndo: historyMeta.canUndo,
    canRedo: historyMeta.canRedo,
    undoCount: historyMeta.undoCount,
    redoCount: historyMeta.redoCount,
    undo,
    redo,
    forceSyncNow: () => flushOutboxAndPull(workspace),
    syncEncryptedPlannerState,
    toggleOfflineSimulation,
    setVaultPassphrase,
    lockVault,
    unlockVaultWithPassphrase,
    importRecoveryKeyAndSync,
    rotateVaultMasterKey,
  };
}
