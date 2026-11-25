import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceEngine } from './hooks/useWorkspaceEngine';
import { usePresenceTransition } from './hooks/usePresenceTransition';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { PageBreadcrumbBar } from './components/PageBreadcrumbBar';
import { DayNightTransitionVeil } from './components/DayNightTransitionVeil';
import { AeroBackdropLayer } from './components/AeroBackdropLayer';
import {
  FOLIO_AERO_GLASS_STORAGE_KEY,
  parseAeroGlassStorageValue,
  resolveAeroGlassRootAttributes,
  serializeAeroGlassStorageValue,
} from './lib/aeroGlassMode';
import {
  INITIAL_DAY_NIGHT_TRANSITION_STATE,
  advanceDayNightTransition,
  completeDayNightTransitionIfCurrent,
  type DayNightTransitionState,
} from './lib/dayNightTransition';
import { BlockEditor } from './components/BlockEditor';
import { DatabaseView } from './components/DatabaseView';
import { QuickSearchModal } from './components/QuickSearchModal';
import { SettingsModal, type SettingsModalTab } from './components/SettingsModal';
import { TemplatesModal } from './components/TemplatesModal';
import { VaultLockScreen } from './components/VaultLockScreen';
import { AiAssistPanel } from './components/AiAssistPanel';
import { AgentBoardView } from './components/AgentBoardView';
import { GitHubHubView } from './components/GitHubHubView';
import { EnterpriseHubView, type EnterpriseTab } from './components/EnterpriseHubView';
import { GuideHubView, type GuideTargetDestination } from './components/GuideHubView';
import { DiscordBotsView } from './components/DiscordBotsView';
import { ApiRegistryView } from './components/ApiRegistryView';
import { ExternalDatabasesView } from './components/ExternalDatabasesView';
import { OnboardingWalkthroughModal } from './components/OnboardingWalkthroughModal';
import { PageHistoryModal } from './components/PageHistoryModal';
import { WorkspaceGraphView } from './components/WorkspaceGraphView';
import { LlmWikiView } from './components/LlmWikiView';
import { NotebookLmView } from './components/NotebookLmView';
import { NotionObsidianImportModal } from './components/NotionObsidianImportModal';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { PublicPublishModal } from './components/PublicPublishModal';
import { PublicSnapshotViewer } from './components/PublicSnapshotViewer';
import { CanvasView } from './components/CanvasView';
import { AuthScreen } from './components/AuthScreen';
import { DailyNotesView } from './components/DailyNotesView';
import { TypedObjectsView } from './components/TypedObjectsView';
import { ActiveProjectReadinessView } from './components/ActiveProjectReadinessView';
import { PageCommentsDrawer } from './components/PageCommentsDrawer';
import { PageUpdatesAnalyticsDrawer } from './components/PageUpdatesAnalyticsDrawer';
import { JarvisFloatingOrb } from './components/JarvisEnergyOrb';
import { JarvisWorkspaceScreen } from './components/JarvisWorkspaceScreen';
import { useJarvisRuntime } from './hooks/useJarvisRuntime';
import { shouldShowAmbientOrb } from './lib/jarvisOrbPhysics';
import {
  type JarvisClientAction,
  type JarvisWorkspaceEntityDigest,
} from './lib/jarvisHarness';
import { OfflineIndicator } from './components/PWAInstallBanner';
import { ChevronsRight, Maximize2, Share2, Star } from 'lucide-react';
import { getOrderedBlocks } from './lib/crdt';
import { markdownToBlocks, pageToMarkdown } from './lib/markdown';
import { parsePublicSnapshotFragment } from './lib/notionFeatures';
import { syncAllPendingAttachments } from './lib/attachmentStore';
import type { CommandActionId } from './lib/commandActions';
import { HomeContinuityView, type ProposalReviewOutcome } from './components/HomeContinuityView';
import { ProjectsDirectoryView } from './components/ProjectsDirectoryView';
import { LibraryView } from './components/LibraryView';
import { MeetingsCalendarView } from './components/MeetingsCalendarView';
import {
  clampSidebarWidth,
  formatCompactSidebarEvents,
  SIDEBAR_DEFAULT_WIDTH,
  type LibraryTabId,
  type SidebarCalendarEvent,
} from './lib/notionOverhaul';
import {
  computeTargetCurrentRevision,
  resolveOwningProjectId,
} from './lib/workspaceSwitchContinuity';
import { planSkillExecutionProposal } from './lib/betterThanNotion';
import type {
  AgentThreadRecord,
  AiTaskType,
  AppViewId,
  AuthUserProfile,
  BlockType,
  ChangeProposalItem,
  DatabaseProperty,
  DatabaseViewType,
  GitHubTrackedItemRecord,
  NotionPage,
  PageCommentThreadRecord,
  PropertyValue,
  WorkspaceNotificationRecord,
} from './types/notion';

export default function App() {
  const engine = useWorkspaceEngine();

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return SIDEBAR_DEFAULT_WIDTH;
    const saved = Number(localStorage.getItem('folio_sidebar_width_v1'));
    return Number.isFinite(saved) && saved > 0 ? clampSidebarWidth(saved) : SIDEBAR_DEFAULT_WIDTH;
  });
  const [splitPaneWidthPct, setSplitPaneWidthPct] = useState<number>(56);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let wasDesktop = window.innerWidth >= 1024;
    const onResize = () => {
      const isDesktop = window.innerWidth >= 1024;
      if (wasDesktop && !isDesktop) {
        setSidebarOpen(false);
      } else if (!wasDesktop && isDesktop) {
        setSidebarOpen(true);
      }
      wasDesktop = isDesktop;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [activeView, setActiveView] = useState<AppViewId>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('jarvis') === '1') return 'jarvis-agent';
      if (params.get('page')) return 'page';
      const v = params.get('view') as AppViewId | null;
      if (
        v === 'projects' ||
        v === 'home' ||
        v === 'library' ||
        v === 'meetings' ||
        v === 'jarvis-agent' ||
        v === 'active-project-readiness'
      ) {
        return v;
      }
    }
    return 'home';
  });
  const [openAgentBlockers, setOpenAgentBlockers] = useState<number>(0);
  const [proposals, setProposals] = useState<ChangeProposalItem[]>([]);
  const [openCommentThreads, setOpenCommentThreads] = useState<PageCommentThreadRecord[]>([]);
  const [unreadMentions, setUnreadMentions] = useState<WorkspaceNotificationRecord[]>([]);
  const [lastActiveProjectId, setLastActiveProjectId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return 'page_proj_folio_rollout';
    return localStorage.getItem('folio_last_active_project_id') || 'page_proj_folio_rollout';
  });
  const [lastActiveDocId, setLastActiveDocId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return 'page_runtime_check_spec';
    return localStorage.getItem('folio_last_active_doc_id') || 'page_runtime_check_spec';
  });
  const [externalOpenInboxTick, setExternalOpenInboxTick] = useState<number>(0);
  const [editorMode, setEditorMode] = useState<'blocks' | 'markdown'>('blocks');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchModalMode, setSearchModalMode] = useState<'search' | 'help'>('search');
  const [searchInitialTag, setSearchInitialTag] = useState<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [commentsDrawer, setCommentsDrawer] = useState<{
    open: boolean;
    blockId: string | null;
    quote: string;
  }>({ open: false, blockId: null, quote: '' });
  const [inboxRefreshTick, setInboxRefreshTick] = useState<number>(0);
  const [splitPageId, setSplitPageId] = useState<string | null>(null);
  const [updatesDrawerOpen, setUpdatesDrawerOpen] = useState<boolean>(false);
  const lastWorkspaceViewRef = useRef<AppViewId>('projects');
  const [libraryInitialTab, setLibraryInitialTab] = useState<LibraryTabId>('recents');
  const [commandToast, setCommandToast] = useState<string | null>(null);

  // Self-hosted User Account & Session State (token held strictly in React memory + HttpOnly cookie)
  const [authLoaded, setAuthLoaded] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [accountCount, setAccountCount] = useState<number>(0);
  const [showAuthScreen, setShowAuthScreen] = useState<boolean>(false);
  const [offlineBypass, setOfflineBypass] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  });
  const [publicSnapshotParams, setPublicSnapshotParams] = useState<{
    slug: string;
    keyBase64: string;
  } | null>(() =>
    typeof window !== 'undefined' ? parsePublicSnapshotFragment(window.location.hash) : null
  );
  const [enterpriseInitialTab, setEnterpriseInitialTab] = useState<EnterpriseTab>('storage');
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: SettingsModalTab;
  }>({ open: false, tab: 'mcp' });

  const [aiPanel, setAiPanel] = useState<{
    open: boolean;
    task: AiTaskType;
    targetBlockId: string | null;
    sourceText: string;
  }>({
    open: false,
    task: 'generate',
    targetBlockId: null,
    sourceText: '',
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem('folio_theme');
    return saved ? saved === 'dark' : true;
  });
  const [aeroGlassMode, setAeroGlassMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return parseAeroGlassStorageValue(localStorage.getItem(FOLIO_AERO_GLASS_STORAGE_KEY));
    } catch {
      return true;
    }
  });
  const [dayNightTransition, setDayNightTransition] = useState<DayNightTransitionState>(
    INITIAL_DAY_NIGHT_TRANSITION_STATE
  );

  const aeroGlassAttrs = resolveAeroGlassRootAttributes(aeroGlassMode, darkMode);

  const handleToggleAeroGlass = () => {
    setAeroGlassMode((prev) => {
      const next = !prev;
      showCommandToast(
        next ? 'Aero glass panels enabled' : 'Switched to classic solid panels'
      );
      return next;
    });
  };

  const handleToggleDarkMode = () => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    setDarkMode((prevDark) => {
      const nextDark = !prevDark;
      setDayNightTransition((prevTransition) =>
        advanceDayNightTransition(prevTransition, {
          fromDark: prevDark,
          toDark: nextDark,
          prefersReducedMotion,
          nowMs: Date.now(),
        })
      );
      return nextDark;
    });
  };

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('folio_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('folio_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle(aeroGlassAttrs.rootClassName, aeroGlassAttrs.active);
    if (aeroGlassAttrs.active) {
      root.setAttribute('data-aero-variant', aeroGlassAttrs.backdropVariant);
    } else {
      root.removeAttribute('data-aero-variant');
    }
    try {
      localStorage.setItem(
        FOLIO_AERO_GLASS_STORAGE_KEY,
        serializeAeroGlassStorageValue(aeroGlassMode)
      );
    } catch {
      // Ignore storage quota failure
    }
  }, [aeroGlassAttrs.active, aeroGlassAttrs.backdropVariant, aeroGlassAttrs.rootClassName, aeroGlassMode]);

  useEffect(() => {
    const root = document.documentElement;
    if (!dayNightTransition.active || !dayNightTransition.direction) {
      root.classList.remove('folio-theme-shifting');
      root.removeAttribute('data-theme-transition');
      return;
    }

    root.classList.add('folio-theme-shifting');
    root.setAttribute('data-theme-transition', dayNightTransition.direction);

    const activeRunId = dayNightTransition.runId;
    const timer = window.setTimeout(() => {
      setDayNightTransition((cur) => completeDayNightTransitionIfCurrent(cur, activeRunId));
    }, dayNightTransition.durationMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [dayNightTransition]);

  // Bootstrap self-hosted auth session via HttpOnly cookie or server status
  useEffect(() => {
    let active = true;
    fetch('/api/auth/status', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { accountCount?: number; authenticated?: boolean; user?: AuthUserProfile | null } | null) => {
        if (!active) return;
        if (data) {
          setAccountCount(typeof data.accountCount === 'number' ? data.accountCount : 0);
          if (data.authenticated && data.user) {
            setAuthUser(data.user);
            engine.setDisplayName(data.user.displayName);
          }
        }
        setAuthLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setAuthLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Initial load of open blocker count + reviewable proposals + continuity signals
  const refreshContinuityState = () => {
    fetch('/api/proposals')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.proposals)) {
          setProposals(data.proposals as ChangeProposalItem[]);
        }
      })
      .catch(() => null);

    fetch('/api/continuity/signals')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.openThreads)) {
          setOpenCommentThreads(data.openThreads as PageCommentThreadRecord[]);
        }
        if (Array.isArray(data?.unreadMentions)) {
          setUnreadMentions(data.unreadMentions as WorkspaceNotificationRecord[]);
        }
      })
      .catch(() => null);
  };

  useEffect(() => {
    refreshContinuityState();
    fetch('/api/agents/channels')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.channels)) {
          const total = data.channels.reduce(
            (acc: number, c: { openBlockers?: number }) => acc + (c.openBlockers || 0),
            0
          );
          setOpenAgentBlockers(total);
        }
      })
      .catch(() => {
        // Offline safe
      });
  }, [engine.agentBoardEventTick, inboxRefreshTick]);

  // Browser Back / Forward navigation synchronization
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const initialPage = params.get('page');
    if (initialPage && engine.workspace.pages[initialPage]) {
      engine.setActivePageId(initialPage);
      setActiveView('page');
    }
    const onPopState = (ev: PopStateEvent) => {
      const state = ev.state as { view?: AppViewId; pageId?: string } | null;
      if (state?.view) {
        if (state.view === 'page' && state.pageId) {
          engine.setActivePageId(state.pageId);
        }
        setActiveView(state.view);
        return;
      }
      const urlParams = new URLSearchParams(window.location.search);
      const pId = urlParams.get('page');
      if (pId) {
        engine.setActivePageId(pId);
        setActiveView('page');
      } else {
        setActiveView((urlParams.get('view') as AppViewId) || 'home');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Detect #folio-pub=<slug>&key=<base64url> zero-knowledge share URLs
  useEffect(() => {
    const syncHash = () => {
      setPublicSnapshotParams(parsePublicSnapshotFragment(window.location.hash));
    };
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  // Automatically flush any queued offline file attachments on boot & reconnect
  useEffect(() => {
    const flush = () => {
      void syncAllPendingAttachments();
    };
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, []);

  const showCommandToast = (msg: string) => {
    setCommandToast(msg);
    window.setTimeout(() => {
      setCommandToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  };

  // Global Cmd+K Quick Search, Cmd+/ Shortcuts Help, Cmd+\ Sidebar Toggle, Cmd+Shift+N Quick Capture, Cmd+Z Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalMode('search');
        setSearchInitialTag(null);
        setSearchOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setSearchModalMode('help');
        setSearchInitialTag(null);
        setSearchOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setCaptureOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isTextInput) {
        e.preventDefault();
        if (e.shiftKey) {
          if (engine.redo()) showCommandToast('Redid workspace edit');
        } else if (engine.undo()) {
          showCommandToast('Undid last workspace edit');
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setActiveView((prev) =>
          prev === 'jarvis-agent' ? lastWorkspaceViewRef.current : 'jarvis-agent'
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine.undo, engine.redo]);

  useEffect(() => {
    if (activeView !== 'jarvis-agent') {
      lastWorkspaceViewRef.current = activeView;
    }
  }, [activeView]);

  const jarvisWorkspaceEntities = useMemo<JarvisWorkspaceEntityDigest[]>(() => {
    const pages = Object.values(engine.workspace.pages)
      .filter((p) => !p.isTrashed && !p.isDatabaseRowPage)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 60);

    return pages.map((p) => {
      const orderedBlocks = getOrderedBlocks(p);
      let openTaskCount = 0;
      let totalTaskCount = 0;
      for (const blk of orderedBlocks) {
        if (blk.type === 'todo') {
          totalTaskCount += 1;
          if (!blk.checked) openTaskCount += 1;
        }
      }
      if (p.database) {
        const statusProp = p.database.properties.find((prop) => prop.type === 'status');
        const doneLabels = new Set(
          (statusProp?.statusGroups?.complete ?? ['Done', 'Completed', 'Shipped']).map((s) =>
            s.toLowerCase()
          )
        );
        for (const row of Object.values(p.database.rows)) {
          if (row.deleted) continue;
          totalTaskCount += 1;
          const rowStatus = statusProp ? String(row.properties[statusProp.id] ?? '') : '';
          if (!doneLabels.has(rowStatus.toLowerCase())) {
            openTaskCount += 1;
          }
        }
      }

      const snippet = orderedBlocks
        .map((b) => b.content.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(' · ')
        .slice(0, 220);

      const props = p.objectProperties ?? {};
      const rawIcon = p.icon && p.icon.length <= 16 ? p.icon : p.pageType === 'database' ? '🗃️' : '📄';
      return {
        id: p.id.slice(0, 150),
        title: (p.title || 'Untitled').slice(0, 220),
        icon: rawIcon,
        pageType: p.pageType,
        objectType: p.objectType ? String(p.objectType).slice(0, 40) : null,
        status: typeof props.status === 'string' ? props.status.slice(0, 72) : undefined,
        owner: typeof props.owner === 'string' ? props.owner.slice(0, 72) : undefined,
        outcome: typeof props.outcome === 'string' ? props.outcome.slice(0, 360) : undefined,
        nextAction:
          typeof props.nextAction === 'string' ? props.nextAction.slice(0, 360) : undefined,
        openTaskCount,
        totalTaskCount,
        blockSnippet: snippet || undefined,
      };
    });
  }, [engine.workspace.pages]);

  const executeJarvisActionsRef = useRef<(actions: JarvisClientAction[]) => void>(() => {});
  const jarvisRuntime = useJarvisRuntime({
    activeView,
    activePageId: engine.activePage?.id ?? null,
    workspaceEntities: jarvisWorkspaceEntities,
    onExecuteClientActions: (actions) => executeJarvisActionsRef.current(actions),
  });

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      });
    } catch {
      // Clear local session state regardless of network failure
    }
    setAuthUser(null);
    setAuthToken(null);
    setOfflineBypass(false);
    setShowAuthScreen(true);
  };

  const handleChangePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const resp = await fetch('/api/auth/change-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok) {
        return { ok: false, error: data.error || 'Could not update password.' };
      }
      showCommandToast('Account password updated');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating password.' };
    }
  };

  const candidateSplitPage =
    splitPageId && engine.workspace.pages[splitPageId] && !engine.workspace.pages[splitPageId].isTrashed
      ? engine.workspace.pages[splitPageId]
      : null;
  const splitPresence = usePresenceTransition(candidateSplitPage, 175);

  if (publicSnapshotParams) {
    return (
      <PublicSnapshotViewer
        slug={publicSnapshotParams.slug}
        keyBase64={publicSnapshotParams.keyBase64}
        onExitToWorkspace={() => {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
          setPublicSnapshotParams(null);
        }}
      />
    );
  }

  if (authLoaded && (showAuthScreen || (!authUser && !offlineBypass))) {
    return (
      <AuthScreen
        initialMode={accountCount === 0 ? 'register' : 'login'}
        accountCount={accountCount}
        darkMode={darkMode}
        onAuthenticated={(user, token) => {
          setAuthUser(user);
          setAuthToken(token);
          setAccountCount((c) => Math.max(c, 1));
          setShowAuthScreen(false);
          setOfflineBypass(false);
          engine.setDisplayName(user.displayName);
          showCommandToast(`Signed in as ${user.displayName}`);
        }}
        onContinueOffline={() => {
          setOfflineBypass(true);
          setShowAuthScreen(false);
        }}
      />
    );
  }

  if (engine.vaultState.ready && engine.vaultState.locked) {
    return (
      <VaultLockScreen
        fingerprint={engine.vaultState.fingerprint}
        onUnlockPassphrase={engine.unlockVaultWithPassphrase}
        onUnlockRecoveryKey={engine.importRecoveryKeyAndSync}
      />
    );
  }

  const activePage = engine.activePage;
  const splitPage = candidateSplitPage;
  const renderedSplitPage = splitPresence.retainedValue;

  const openPageInSidePeek = (pageId: string) => {
    if (!engine.workspace.pages[pageId]) return;
    engine.updatePageMeta(pageId, { lastVisitedAt: Date.now() });
    setSplitPageId(pageId);
  };

  const handleToggleSplitPane = () => {
    if (splitPage) {
      setSplitPageId(null);
      return;
    }
    const preferredBoard = Object.values(engine.workspace.pages).find(
      (p) => !p.isTrashed && Boolean(p.database) && p.id !== activePage?.id
    );
    const candidate =
      preferredBoard ??
      Object.values(engine.workspace.pages).find(
        (p) => !p.isTrashed && p.id !== activePage?.id
      );
    if (candidate) {
      openPageInSidePeek(candidate.id);
    } else if (activePage) {
      openPageInSidePeek(activePage.id);
    }
  };

  const handleExecuteCommandAction = (
    actionId: CommandActionId,
    payload?: { targetParentId?: string | null }
  ) => {
    switch (actionId) {
      case 'move': {
        if (!activePage) return;
        const targetId = payload?.targetParentId ?? null;
        const ok = engine.movePageToParent(activePage.id, targetId);
        if (ok) {
          const destName = targetId
            ? engine.workspace.pages[targetId]?.title || 'Selected page'
            : 'Workspace Root';
          showCommandToast(`Moved "${activePage.title}" → ${destName}`);
        }
        return;
      }
      case 'convert': {
        if (!activePage) return;
        engine.convertPageToDatabase(activePage.id);
        setActiveView('page');
        showCommandToast(`Converted "${activePage.title}" into a live Database`);
        return;
      }
      case 'export': {
        if (!activePage) return;
        const md = `# ${activePage.title}\n\n${pageToMarkdown(activePage)}\n`;
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${activePage.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'page'}.md`;
        a.click();
        URL.revokeObjectURL(url);
        showCommandToast(`Exported "${activePage.title}.md"`);
        return;
      }
      case 'duplicate': {
        if (!activePage) return;
        engine.duplicatePage(activePage.id);
        setActiveView('page');
        showCommandToast(`Duplicated "${activePage.title}"`);
        return;
      }
      case 'trash': {
        if (!activePage) return;
        const name = activePage.title;
        engine.trashPage(activePage.id);
        showCommandToast(`Moved "${name}" to Trash`);
        return;
      }
      case 'favorite': {
        if (!activePage) return;
        const nextFav = !activePage.isFavorite;
        engine.updatePageMeta(activePage.id, { isFavorite: nextFav });
        showCommandToast(nextFav ? `Starred "${activePage.title}"` : `Unstarred "${activePage.title}"`);
        return;
      }
      case 'width': {
        if (!activePage) return;
        const nextWidth = !activePage.style.fullWidth;
        engine.updatePageMeta(activePage.id, {
          style: { ...activePage.style, fullWidth: nextWidth },
        });
        showCommandToast(nextWidth ? 'Switched to Full Width' : 'Switched to Standard Width');
        return;
      }
      case 'split': {
        handleToggleSplitPane();
        return;
      }
      case 'capture': {
        setCaptureOpen(true);
        return;
      }
      case 'import': {
        setImportOpen(true);
        return;
      }
      case 'graph': {
        setActiveView('knowledge-graph');
        return;
      }
      case 'publish': {
        if (activePage) setPublishOpen(true);
        return;
      }
      case 'readonly': {
        if (!activePage) return;
        const nextReadOnly = !activePage.isReadOnly;
        engine.updatePageMeta(activePage.id, { isReadOnly: nextReadOnly });
        showCommandToast(
          nextReadOnly
            ? `Locked "${activePage.title}" in read-only view`
            : `Unlocked "${activePage.title}" for editing`
        );
        return;
      }
      case 'undo': {
        if (engine.undo()) showCommandToast('Undid last workspace edit');
        else showCommandToast('Nothing to undo');
        return;
      }
      case 'redo': {
        if (engine.redo()) showCommandToast('Redid workspace edit');
        else showCommandToast('Nothing to redo');
        return;
      }
      case 'glass': {
        handleToggleAeroGlass();
        return;
      }
      default:
        return;
    }
  };

  const handleOpenPageAi = () => {
    if (!activePage) return;
    setAiPanel({
      open: true,
      task: 'summarize',
      targetBlockId: null,
      sourceText: pageToMarkdown(activePage),
    });
  };

  const handleInsertAiMarkdown = (markdown: string) => {
    if (!activePage) return;
    const parsed = markdownToBlocks(markdown, () => `${Date.now()}`);
    const ordered = getOrderedBlocks(activePage);
    let afterId = aiPanel.targetBlockId ?? (ordered[ordered.length - 1]?.id ?? null);
    for (const blk of parsed) {
      const { id: _id, order: _order, hlc: _hlc, ...rest } = blk;
      afterId = engine.addBlock(activePage.id, afterId, rest);
    }
  };

  const handleReplaceAiBlock = (markdown: string) => {
    if (!activePage || !aiPanel.targetBlockId) return;
    engine.updateBlock(activePage.id, aiPanel.targetBlockId, { content: markdown.trim() });
  };

  const handleSendAiDraftToAgentBoard = async (markdown: string, summaryTitle: string) => {
    try {
      const chRes = await fetch('/api/agents/channels');
      if (!chRes.ok) return;
      const { channels } = await chRes.json();
      const targetChannel = channels?.[0];
      if (!targetChannel) return;

      await fetch('/api/agents/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: targetChannel.id,
          title: summaryTitle.slice(0, 160),
          kind: 'handoff',
          priority: 'medium',
          fromAgent: engine.displayName || 'human-lead',
          toAgent: 'codex-swe',
          senderProvider: 'human',
          linkedPageId: activePage?.id ?? null,
          filePaths: [],
          bodyMarkdown: markdown,
        }),
      });
      setActiveView('agent-board');
    } catch {
      // Offline safe
    }
  };

  const handlePromoteThreadToPage = (thread: AgentThreadRecord) => {
    const transcriptMd = [
      `## Agent Handoff Summary (${thread.kind.toUpperCase()} · ${thread.status})`,
      `- **From:** \`${thread.fromAgent}\` → **To:** \`${thread.toAgent}\``,
      thread.gitBranch ? `- **Branch:** \`${thread.gitBranch}\`` : '',
      thread.filePaths.length > 0 ? `- **Files:** ${thread.filePaths.map((f) => `\`${f}\``).join(', ')}` : '',
      thread.reproSteps ? `### Reproduction Steps\n${thread.reproSteps}` : '',
      thread.acceptanceCriteria ? `### Acceptance Criteria\n${thread.acceptanceCriteria}` : '',
      `### Transcript`,
      ...(thread.messages ?? []).map(
        (m) => `> **${m.senderAgent}** (${m.messageType}): ${m.bodyMarkdown.replace(/\n/g, ' ')}`
      ),
    ]
      .filter(Boolean)
      .join('\n\n');

    const blocks = markdownToBlocks(transcriptMd, () => `${Date.now()}`).map(
      ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
    );

    engine.createPage({
      title: `Handoff: ${thread.title}`,
      icon: '🤖',
      pageType: 'page',
      blocks,
    });
    setActiveView('page');
  };

  const handleHandOffGitHubItemToAgents = async (item: GitHubTrackedItemRecord) => {
    try {
      const chRes = await fetch('/api/agents/channels');
      if (!chRes.ok) return;
      const { channels } = await chRes.json();
      const targetChannel = channels?.[0];
      if (!targetChannel) return;

      const isPr = item.kind === 'pull_request';
      const bodyParts = [
        `### GitHub ${isPr ? 'Pull Request' : 'Issue'} #${item.number} (${item.repoFullName})`,
        item.headBranch && item.baseBranch
          ? `- **Branches:** \`${item.headBranch}\` → \`${item.baseBranch}\``
          : '',
        `- **Status:** ${item.state} · **Review:** ${item.reviewState}`,
        item.labels.length > 0 ? `- **Labels:** ${item.labels.join(', ')}` : '',
        item.bodyMarkdown ? `\n${item.bodyMarkdown}` : '',
      ].filter(Boolean);

      await fetch('/api/agents/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: targetChannel.id,
          title: `[GH #${item.number}] ${item.title}`.slice(0, 160),
          kind: isPr ? 'handoff' : 'issue',
          priority: item.labels.includes('blocker') || item.labels.includes('security') ? 'high' : 'medium',
          fromAgent: engine.displayName || 'github-sync',
          toAgent: 'codex-swe',
          senderProvider: 'human',
          gitBranch: item.headBranch || undefined,
          filePaths: [],
          bodyMarkdown: bodyParts.join('\n'),
        }),
      });
      setActiveView('agent-board');
    } catch {
      // Offline safe
    }
  };

  const handleGuideNavigate = (dest: GuideTargetDestination) => {
    if (dest === 'page') setActiveView('page');
    else if (dest === 'agent-board') setActiveView('agent-board');
    else if (dest === 'github-hub') setActiveView('github-hub');
    else if (dest === 'discord-bots') setActiveView('discord-bots');
    else if (dest === 'api-registry') setActiveView('api-registry');
    else if (dest === 'external-databases') setActiveView('external-databases');
    else if (dest === 'settings-mcp') setSettingsModal({ open: true, tab: 'mcp' });
    else if (dest === 'settings-vault') setSettingsModal({ open: true, tab: 'vault' });
    else if (dest === 'enterprise-storage') {
      setEnterpriseInitialTab('storage');
      setActiveView('enterprise-hub');
    } else if (dest === 'enterprise-clerk') {
      setEnterpriseInitialTab('clerk');
      setActiveView('enterprise-hub');
    } else if (dest === 'enterprise-builder') {
      setEnterpriseInitialTab('builder');
      setActiveView('enterprise-hub');
    } else if (dest === 'enterprise-logs') {
      setEnterpriseInitialTab('logs');
      setActiveView('enterprise-hub');
    } else if (dest === 'enterprise-queue') {
      setEnterpriseInitialTab('queue');
      setActiveView('enterprise-hub');
    }
  };

  const navigateToView = (nextView: AppViewId) => {
    setActiveView(nextView);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('page');
      if (nextView === 'home') {
        url.searchParams.delete('view');
      } else {
        url.searchParams.set('view', nextView);
      }
      window.history.pushState({ view: nextView }, '', url.toString());
    }
  };

  const navigateToPage = (pageId: string, explicitProjectId?: string | null) => {
    engine.setActivePageId(pageId);
    engine.updatePageMeta(pageId, { lastVisitedAt: Date.now() });
    setActiveView('page');
    const target = engine.workspace.pages[pageId];
    const resolvedProj =
      explicitProjectId ||
      (target ? resolveOwningProjectId(pageId, engine.workspace.pages) : null);
    if (resolvedProj) {
      setLastActiveProjectId(resolvedProj);
      try {
        localStorage.setItem('folio_last_active_project_id', resolvedProj);
      } catch {
        // Ignore storage error
      }
    }
    if (target && target.objectType !== 'project') {
      setLastActiveDocId(pageId);
      try {
        localStorage.setItem('folio_last_active_doc_id', pageId);
      } catch {
        // Ignore storage error
      }
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('view');
      url.searchParams.set('page', pageId);
      window.history.pushState({ view: 'page', pageId }, '', url.toString());
    }
  };

  const handleExecuteJarvisClientActions = (actions: JarvisClientAction[]) => {
      for (const action of actions) {
        switch (action.type) {
          case 'set_agent_identity': {
            if (action.userName && action.userName.trim()) {
              engine.setDisplayName(action.userName.trim());
            }
            const label = action.agentName
              ? `Agent identity updated to ${action.agentName}`
              : 'Voice profile updated';
            showCommandToast(label);
            break;
          }
          case 'open_project':
          case 'open_page': {
            let targetId = action.pageId ?? null;
            if (!targetId || !engine.workspace.pages[targetId]) {
              const needle = (action.title || '').trim().toLowerCase();
              if (needle) {
                const match = Object.values(engine.workspace.pages).find(
                  (p) => !p.isTrashed && p.title.toLowerCase().includes(needle)
                );
                if (match) targetId = match.id;
              }
            }
            if (targetId && engine.workspace.pages[targetId]) {
              const targetPage = engine.workspace.pages[targetId];
              navigateToPage(
                targetId,
                targetPage.objectType === 'project' ? targetId : undefined
              );
              showCommandToast(`Opened "${targetPage.title}"`);
            }
            break;
          }
          case 'navigate_view': {
            if (action.view) {
              navigateToView(action.view);
              showCommandToast(`Switched to ${action.view}`);
            }
            break;
          }
          case 'create_page': {
            const title = (action.title || 'New Page').trim();
            const parsedBlocks = action.initialMarkdown
              ? markdownToBlocks(action.initialMarkdown, () => `${Date.now()}`).map(
                  ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
                )
              : undefined;
            const createdId = engine.createPage({
              title,
              pageType: action.pageType ?? 'page',
              parentId: action.parentId ?? null,
              icon: action.pageType === 'database' ? '🗃️' : '📄',
              blocks: parsedBlocks,
              mcpExposed: true,
            });
            navigateToPage(createdId);
            showCommandToast(`Created "${title}"`);
            break;
          }
          case 'append_block': {
            const targetId =
              (action.pageId && engine.workspace.pages[action.pageId]
                ? action.pageId
                : activePage?.id) ?? null;
            if (targetId && action.content) {
              const targetPage = engine.workspace.pages[targetId];
              const ordered = targetPage ? getOrderedBlocks(targetPage) : [];
              const lastBlockId = ordered.length > 0 ? ordered[ordered.length - 1].id : null;
              const blockTypeMap: Record<string, BlockType> = {
                paragraph: 'paragraph',
                todo: 'todo',
                h2: 'heading2',
                bullet: 'bulleted_list',
                callout: 'callout',
              };
              const mappedType: BlockType =
                (action.blockType && blockTypeMap[action.blockType]) || 'paragraph';
              engine.addBlock(targetId, lastBlockId, {
                type: mappedType,
                content: action.content,
                checked: mappedType === 'todo' ? false : undefined,
              });
              navigateToPage(targetId);
              showCommandToast(`Added ${mappedType} to "${targetPage?.title || 'page'}"`);
            }
            break;
          }
          case 'add_database_row': {
            const candidateId =
              (action.pageId && engine.workspace.pages[action.pageId]?.database
                ? action.pageId
                : activePage?.database
                  ? activePage.id
                  : Object.values(engine.workspace.pages).find((p) => !p.isTrashed && p.database)
                      ?.id) ?? null;
            if (candidateId) {
              const dbPage = engine.workspace.pages[candidateId];
              const db = dbPage?.database;
              if (db) {
                const initialProps: Record<string, PropertyValue> = {};
                const titleProp = db.properties.find(
                  (prop: DatabaseProperty) => prop.type === 'title'
                );
                if (titleProp && action.title) {
                  initialProps[titleProp.id] = action.title;
                }
                const statusProp = db.properties.find(
                  (prop: DatabaseProperty) => prop.type === 'status' || prop.type === 'select'
                );
                if (statusProp && action.status) {
                  initialProps[statusProp.id] = action.status;
                }
                engine.addDatabaseRow(candidateId, initialProps);
                navigateToPage(candidateId);
                showCommandToast(`Added "${action.title || 'New Item'}" to ${dbPage.title}`);
              }
            }
            break;
          }
          case 'switch_database_view': {
            const dbPageId = activePage?.database
              ? activePage.id
              : Object.values(engine.workspace.pages).find((p) => !p.isTrashed && p.database)?.id ??
                null;
            if (dbPageId && action.layout) {
              const dbPage = engine.workspace.pages[dbPageId];
              const db = dbPage?.database;
              const nextLayout = action.layout as DatabaseViewType;
              if (db) {
                const updatedSavedViews = db.savedViews?.map((sv) =>
                  sv.id === db.activeViewId ? { ...sv, layout: nextLayout } : sv
                );
                engine.updateDatabaseMeta(dbPageId, {
                  defaultView: nextLayout,
                  ...(updatedSavedViews ? { savedViews: updatedSavedViews } : {}),
                });
                navigateToPage(dbPageId);
                showCommandToast(`Switched database view to ${nextLayout}`);
              }
            }
            break;
          }
        }
      }
  };
  executeJarvisActionsRef.current = handleExecuteJarvisClientActions;

  const handleCreateMeetingNoteFromEvent = (event: SidebarCalendarEvent) => {
    const dateKey = event.startIso.slice(0, 10);
    const timeLabel =
      formatCompactSidebarEvents([event])[0]?.compactTimeLabel || dateKey;
    const attendeeStr =
      (authUser?.displayName || effectiveViewerName || 'Riley');
    const createdId = engine.createPage({
      title: `${event.title} — Meeting Notes`,
      icon: '📅',
      pageType: 'page',
      objectType: 'meeting',
      objectProperties: {
        meeting_date: dateKey,
        attendees: attendeeStr,
        project_ref: 'Folio Workspace',
      },
      blocks: [
        { type: 'heading2', content: 'Agenda & Context' },
        {
          type: 'bulleted_list',
          content: `Scheduled: ${timeLabel} (${dateKey})`,
        },
        { type: 'heading2', content: 'Decisions & Action Items' },
        { type: 'todo', content: 'Capture follow-up action item', checked: false },
      ],
    });
    navigateToPage(createdId);
    showCommandToast(`Created meeting note for "${event.title}"`);
  };

  const effectiveViewerName =
    authUser?.displayName ||
    (engine.displayName && !engine.displayName.startsWith('Author ')
      ? engine.displayName
      : 'Riley');

  const handleCreateProject = () => {
    const reviewer = effectiveViewerName;
    const createdId = engine.createPage({
      title: 'New Active Project',
      icon: '🚀',
      pageType: 'page',
      objectType: 'project',
      objectProperties: {
        status: 'On Track',
        owner: reviewer,
        outcome: 'Define the one-sentence measurable project outcome.',
        nextAction: 'Capture the first concrete deliverable or milestone check.',
        blockerSummary: '',
        blockerUnblocker: '',
      },
      blocks: [
        { type: 'heading2', content: 'Project Context & Working Docs' },
        {
          type: 'paragraph',
          content:
            'Link specs, decisions, and milestone verification items with [[Page Title]] so Home and the Shared Resume Brief track progress automatically.',
        },
      ],
    });
    engine.updatePageMeta(createdId, { isPinnedProject: true });
    navigateToPage(createdId, createdId);
    showCommandToast('Created new active project');
  };

  const handleCreateDecisionForProject = (projectId: string) => {
    const proj = engine.workspace.pages[projectId];
    const reviewer = authUser?.displayName || engine.displayName || 'Riley';
    const createdId = engine.createPage({
      title: `${proj ? proj.title : 'Project'} · Decision`,
      icon: '⚖️',
      parentId: projectId,
      pageType: 'page',
      objectType: 'decision',
      objectProperties: {
        status: 'Proposed',
        owner: reviewer,
        decided_date: new Date().toISOString().slice(0, 10),
        rationale: 'State the trade-off, options considered, and why this path is recommended.',
        project_id: projectId,
      },
      blocks: [
        { type: 'heading2', content: 'Context & Options' },
        { type: 'paragraph', content: 'Document the decision context and affected pages.' },
      ],
    });
    navigateToPage(createdId, projectId);
    showCommandToast('Created Proposed decision linked to project');
  };

  const handleHandBriefToAgentBoard = async (projectTitle: string, briefMarkdown: string) => {
    try {
      const chRes = await fetch('/api/agents/channels');
      if (!chRes.ok) return;
      const { channels } = await chRes.json();
      const targetChannel = channels?.[0];
      if (!targetChannel) return;
      await fetch('/api/agents/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: targetChannel.id,
          title: `[Resume Brief] ${projectTitle}`.slice(0, 160),
          kind: 'handoff',
          priority: 'medium',
          fromAgent: authUser?.displayName || engine.displayName || 'Riley',
          toAgent: 'codex-swe',
          senderProvider: 'human',
          filePaths: [],
          bodyMarkdown: briefMarkdown,
        }),
      });
      navigateToView('agent-board');
      showCommandToast('Posted scoped Resume Brief to Agent Board');
    } catch {
      showCommandToast('Could not reach Agent Board while offline');
    }
  };

  const handleReviewProposal = async (
    proposal: ChangeProposalItem,
    decision: 'approve' | 'request_revision' | 'dismiss',
    reviewerNote?: string
  ): Promise<ProposalReviewOutcome> => {
    const actorName = authUser?.displayName || engine.displayName || 'Riley';
    const targetPage = engine.workspace.pages[proposal.targetPageId];
    const accessRevoked = Boolean(
      !targetPage || targetPage.isTrashed || targetPage.isReadOnly
    );
    const liveRev = computeTargetCurrentRevision(
      proposal,
      engine.workspace.pages
    );

    try {
      const res = await fetch(`/api/proposals/${encodeURIComponent(proposal.id)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          actorName,
          reviewerNote,
          currentTargetRevision: liveRev.currentRevision || undefined,
          currentTargetSummary: liveRev.currentSummary || undefined,
          accessRevoked,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 403) {
        refreshContinuityState();
        return {
          ok: false,
          status: 403,
          denied: true,
          proposal: data?.proposal,
          message: data?.error || 'Permission denied: target page is read-only or outside scope.',
        };
      }

      if (res.status === 409) {
        if (data?.proposal) {
          setProposals((prev) =>
            prev.map((p) => (p.id === proposal.id ? (data.proposal as ChangeProposalItem) : p))
          );
        } else {
          refreshContinuityState();
        }
        return {
          ok: false,
          status: 409,
          conflict: true,
          proposal: data?.proposal,
          message:
            data?.proposal?.conflictSummary ||
            'Target changed since proposal was drafted. Review the refreshed diff before applying.',
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          message: data?.error || 'Could not process proposal review.',
        };
      }

      if (decision !== 'approve') {
        refreshContinuityState();
        return {
          ok: true,
          status: 200,
          proposal: data?.proposal,
          message:
            decision === 'request_revision'
              ? 'Requested revision and recorded feedback receipt.'
              : 'Dismissed proposal without mutating page.',
        };
      }

      if (data?.alreadyAppliedReplay) {
        refreshContinuityState();
        return {
          ok: true,
          status: 200,
          alreadyAppliedReplay: true,
          proposal: data?.proposal,
          receipt: data?.proposal?.receipt ?? undefined,
          message: 'Proposal was already applied (idempotent replay verified; no duplicate edit).',
        };
      }

      // Apply mutation locally into E2EE CRDT workspace and confirm durable HLC receipt
      const localApply = await engine.applyProposalLocally(proposal);
      if (!localApply.ok || !localApply.resultingRevision) {
        refreshContinuityState();
        return {
          ok: false,
          status: 422,
          message: 'Target block/row could not be mutated locally.',
        };
      }

      const confirmRes = await fetch(
        `/api/proposals/${encodeURIComponent(proposal.id)}/confirm-applied`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resultingRevision: localApply.resultingRevision,
            actorName,
          }),
        }
      );
      const confirmData = await confirmRes.json().catch(() => ({}));
      refreshContinuityState();
      setInboxRefreshTick((t) => t + 1);

      return {
        ok: true,
        status: 200,
        proposal: confirmData?.proposal ?? data?.proposal,
        receipt: confirmData?.proposal?.receipt ?? undefined,
        message: `Applied ${proposal.proposalType.replace('_', ' ')} · Confirmed @ ${localApply.resultingRevision.slice(0, 18)}`,
      };
    } catch {
      return {
        ok: false,
        status: 0,
        message: 'Network unavailable — proposal not applied.',
      };
    }
  };

  const handleRunSkillOnPage = async (
    skillPage: NotionPage
  ): Promise<{ ok: boolean; banner: string }> => {
    const plan = planSkillExecutionProposal({
      skillPage,
      allPages: engine.workspace.pages,
      existingPendingProposals: proposals,
    });
    if (!plan.ok) {
      return { ok: false, banner: plan.reason };
    }

    engine.updatePageMeta(skillPage.id, { skillUses: plan.nextSkillUses });

    try {
      const res = await fetch('/api/proposals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(plan.proposalPayload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return {
          ok: false,
          banner: errData?.error || `Skill run recorded (${plan.nextSkillUses} uses), but proposal staging failed.`,
        };
      }
      refreshContinuityState();
      setInboxRefreshTick((t) => t + 1);
      return { ok: true, banner: plan.summaryBanner };
    } catch {
      return {
        ok: false,
        banner: `Skill run recorded (${plan.nextSkillUses} uses) · Offline — connect to stage server proposal.`,
      };
    }
  };

  const renderEmbeddedRowPageEditor = (rowPageId: string) => {
    const rowPage = engine.workspace.pages[rowPageId];
    if (!rowPage || rowPage.isTrashed) return null;
    return (
      <BlockEditor
        page={rowPage}
        allPages={engine.workspace.pages}
        editorMode="blocks"
        compactSidePeek
        embeddedInRowSheet
        collaborators={engine.collaborators}
        selfClientId={engine.selfClientId}
        onSplitBlock={(blockId, start, end) =>
          engine.splitBlockAtOffset(rowPage.id, blockId, start, end)
        }
        onMergeBlockIntoPrevious={(blockId) =>
          engine.mergeBlockIntoPrevious(rowPage.id, blockId)
        }
        onUpdatePageMeta={(patch) => engine.updatePageMeta(rowPage.id, patch)}
        onAddBlock={(afterId, initial) => engine.addBlock(rowPage.id, afterId, initial)}
        onUpdateBlock={(blockId, patch) => engine.updateBlock(rowPage.id, blockId, patch)}
        onDeleteBlock={(blockId) => engine.deleteBlock(rowPage.id, blockId)}
        onMoveBlock={(blockId, targetIdx) => engine.moveBlock(rowPage.id, blockId, targetIdx)}
        onBatchDeleteBlocks={(blockIds) => engine.batchDeleteBlocks(rowPage.id, blockIds)}
        onBatchApplyStyle={(blockIds, action) =>
          engine.batchApplyBlockStyle(rowPage.id, blockIds, action)
        }
        onBatchMoveBlocks={(blockIds, target) =>
          engine.batchMoveBlocks(rowPage.id, blockIds, target)
        }
        onBatchMoveBlocksToPage={(targetPageId, blockIds) =>
          engine.batchMoveBlocksToPage(rowPage.id, targetPageId, blockIds)
        }
        onReplaceBlocksFromMarkdown={(md) =>
          engine.replacePageBlocksFromMarkdown(rowPage.id, md)
        }
        onNavigatePage={(pageId) => navigateToPage(pageId)}
        onOpenInSplit={(pageId) => openPageInSidePeek(pageId)}
        onCreateSyncedMirror={(sourceBlockId, targetPageId) =>
          engine.createSyncedBlockMirror(rowPage.id, sourceBlockId, targetPageId)
        }
        onExecuteBlockButton={(spec) =>
          engine.executeButtonAutomation(spec, { pageId: rowPage.id })
        }
        onEnsureSourceDbRowPage={(srcPageId, rId) =>
          engine.ensureDatabaseRowPage(srcPageId, rId)
        }
      />
    );
  };

  const pendingProposalsCount = proposals.filter(
    (p) => p.status === 'pending' || p.status === 'conflict'
  ).length;

  const projectPagesList = Object.values(engine.workspace.pages)
    .filter((p) => !p.isTrashed && p.objectType === 'project')
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <>
      <AeroBackdropLayer
        enabled={aeroGlassMode}
        darkMode={darkMode}
        variant={aeroGlassAttrs.backdropVariant}
      />
      <div className="folio-aero-shell relative z-10 flex h-screen w-full overflow-hidden bg-white text-[#37352F] dark:bg-[#191919] dark:text-[#E6E5E1]">
      <Sidebar
        workspaceName={engine.workspace.workspaceName}
        pages={engine.workspace.pages}
        activePageId={activePage?.id ?? ''}
        activeSidePeekPageId={splitPage?.id ?? null}
        activeView={activeView}
        width={sidebarWidth}
        onResizeWidth={(nextW) => {
          const clamped = clampSidebarWidth(nextW);
          setSidebarWidth(clamped);
          try {
            localStorage.setItem('folio_sidebar_width_v1', String(clamped));
          } catch {
            // Ignore storage quota failure
          }
        }}
        openAgentBlockers={openAgentBlockers}
        homeAttentionCount={pendingProposalsCount + openCommentThreads.length}
        isOpen={sidebarOpen}
        syncStatus={engine.syncStatus}
        pendingCount={engine.pendingCount}
        honestSyncSummary={engine.honestSyncSummary}
        onRetryPendingAttachments={() => {
          void engine.retryPendingAttachments();
          showCommandToast('Retrying queued attachment uploads…');
        }}
        onCloseMobile={() => {
          if (window.innerWidth < 1024) setSidebarOpen(false);
        }}
        onToggleCollapse={() => setSidebarOpen(false)}
        onSelectHome={() => navigateToView('home')}
        onSelectProjects={() => navigateToView('projects')}
        onSelectLibrary={() => {
          setLibraryInitialTab('recents');
          navigateToView('library');
        }}
        onSelectSkills={() => {
          setLibraryInitialTab('skills');
          navigateToView('library');
        }}
        onSelectMeetings={() => navigateToView('meetings')}
        onOpenInbox={() => setExternalOpenInboxTick((t) => t + 1)}
        onSelectPage={(id) => navigateToPage(id)}
        onOpenPageInSidePeek={(id) => openPageInSidePeek(id)}
        onSelectActiveProjectReadiness={() => navigateToView('active-project-readiness')}
        onSelectDailyNotes={() => navigateToView('daily-notes')}
        onSelectTypedObjects={() => navigateToView('typed-objects')}
        onSelectKnowledgeGraph={() => navigateToView('knowledge-graph')}
        onSelectLlmWiki={() => navigateToView('llm-wiki')}
        onSelectNotebookLm={() => navigateToView('notebooklm')}
        onSelectAgentBoard={() => navigateToView('agent-board')}
        onSelectGitHubHub={() => navigateToView('github-hub')}
        onSelectEnterpriseHub={() => navigateToView('enterprise-hub')}
        onSelectExternalDatabases={() => navigateToView('external-databases')}
        onSelectGuide={() => navigateToView('guide')}
        onSelectDiscordBots={() => navigateToView('discord-bots')}
        onSelectApiRegistry={() => navigateToView('api-registry')}
        onCreatePage={(parentId, pageType) => {
          const id = engine.createPage({ parentId: parentId ?? null, pageType: pageType ?? 'page' });
          navigateToPage(id);
        }}
        onDuplicatePage={(id) => {
          engine.duplicatePage(id);
          navigateToView('page');
        }}
        onToggleFavorite={(id, isFavorite) => engine.updatePageMeta(id, { isFavorite })}
        onTogglePinProject={(id, isPinnedProject) => {
          engine.updatePageMeta(id, { isPinnedProject });
          showCommandToast(isPinnedProject ? 'Pinned to Projects' : 'Unpinned from Projects');
        }}
        onTrashPage={(id) => engine.trashPage(id)}
        onRestorePage={(id) => {
          engine.restorePage(id);
          navigateToPage(id);
        }}
        onOpenSearch={() => {
          setSearchModalMode('search');
          setSearchInitialTag(null);
          setSearchOpen(true);
        }}
        onOpenQuickCapture={() => setCaptureOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onOpenTemplates={() => setTemplatesOpen(true)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        onOpenSettings={(tab = 'mcp') => setSettingsModal({ open: true, tab })}
        onSelectJarvisAgent={() => navigateToView('jarvis-agent')}
        jarvisAgentName={jarvisRuntime.persona.agentName || 'Agent'}
        authUser={authUser}
        onOpenAuth={() => setShowAuthScreen(true)}
        onLogout={handleLogout}
      />

      <div className="folio-aero-window relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          page={activePage}
          pages={engine.workspace.pages}
          activeView={activeView}
          sidebarOpen={sidebarOpen}
          editorMode={editorMode}
          darkMode={darkMode}
          aeroGlassMode={aeroGlassMode}
          wsConnected={engine.wsConnected}
          collaborators={engine.collaborators}
          selfClientId={engine.selfClientId}
          displayName={engine.displayName}
          canUndo={engine.canUndo}
          canRedo={engine.canRedo}
          splitActive={Boolean(splitPage)}
          isCanvasMode={activePage?.canvasMode === 'canvas'}
          updatesDrawerOpen={updatesDrawerOpen}
          agentDisplayName={jarvisRuntime.persona.agentName || 'Agent'}
          authUser={authUser}
          inboxRefreshTick={inboxRefreshTick}
          externalOpenInboxTick={externalOpenInboxTick}
          onUndo={() => {
            if (engine.undo()) showCommandToast('Undid last workspace edit');
          }}
          onRedo={() => {
            if (engine.redo()) showCommandToast('Redid workspace edit');
          }}
          onToggleSplit={handleToggleSplitPane}
          onToggleUpdatesDrawer={() => setUpdatesDrawerOpen((v) => !v)}
          onToggleCanvasMode={() => {
            if (!activePage) return;
            const nextMode = activePage.canvasMode === 'canvas' ? 'document' : 'canvas';
            engine.setPageCanvasMode(activePage.id, nextMode);
            showCommandToast(
              nextMode === 'canvas' ? 'Switched to Spatial Canvas view' : 'Switched to Standard view'
            );
          }}
          onSetCanvasMode={(mode) => {
            if (!activePage) return;
            engine.setPageCanvasMode(activePage.id, mode);
          }}
          onOpenPublish={() => setPublishOpen(true)}
          onOpenComments={() =>
            setCommentsDrawer({ open: true, blockId: null, quote: '' })
          }
          onTogglePinProject={() => {
            if (!activePage) return;
            const nextPinned = !activePage.isPinnedProject;
            engine.updatePageMeta(activePage.id, { isPinnedProject: nextPinned });
            showCommandToast(nextPinned ? 'Pinned to Projects' : 'Unpinned from Projects');
          }}
          onOpenAuth={() => setShowAuthScreen(true)}
          onLogout={handleLogout}
          onChangePassword={handleChangePassword}
          onChangeDisplayName={engine.setDisplayName}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          onSelectPage={(id) => {
            engine.setActivePageId(id);
            setActiveView('page');
          }}
          onSetEditorMode={setEditorMode}
          onOpenAiAssist={handleOpenPageAi}
          onOpenHistory={() => setHistoryOpen(true)}
          onToggleFavorite={() => {
            if (activePage) {
              engine.updatePageMeta(activePage.id, { isFavorite: !activePage.isFavorite });
            }
          }}
          onUpdateStyle={(style) => {
            if (activePage) {
              engine.updatePageMeta(activePage.id, { style });
            }
          }}
          onToggleMcpExposed={() => {
            if (activePage) {
              engine.updatePageMeta(activePage.id, { mcpExposed: !activePage.mcpExposed });
            }
          }}
          onToggleReadOnly={() => {
            if (activePage) {
              const nextReadOnly = !activePage.isReadOnly;
              engine.updatePageMeta(activePage.id, { isReadOnly: nextReadOnly });
              showCommandToast(
                nextReadOnly
                  ? `Locked "${activePage.title}" in read-only view`
                  : `Unlocked "${activePage.title}" for editing`
              );
            }
          }}
          onToggleDarkMode={handleToggleDarkMode}
          onToggleAeroGlass={handleToggleAeroGlass}
          onDuplicatePage={() => {
            if (activePage) engine.duplicatePage(activePage.id);
          }}
          onTrashPage={() => {
            if (activePage) engine.trashPage(activePage.id);
          }}
          onImportMarkdown={(md) => {
            if (activePage) engine.replacePageBlocksFromMarkdown(activePage.id, md);
          }}
        />

        {activeView === 'page' && activePage && (
          <PageBreadcrumbBar
            page={activePage}
            pages={engine.workspace.pages}
            onSelectHome={() => navigateToView('home')}
            onSelectProjects={() => navigateToView('projects')}
            onSelectPage={(id) => navigateToPage(id)}
          />
        )}

        <div className="relative flex flex-1 min-h-0 overflow-hidden">
          <main className="flex-1 min-w-0 overflow-y-auto">
          {activeView === 'home' ? (
            <HomeContinuityView
              pages={engine.workspace.pages}
              proposals={proposals}
              currentUserName={effectiveViewerName}
              lastActiveProjectId={lastActiveProjectId}
              lastActivePageId={lastActiveDocId}
              openCommentThreads={openCommentThreads}
              unreadMentions={unreadMentions}
              onOpenPage={(pageId, projectId) => navigateToPage(pageId, projectId)}
              onOpenCommentsOnPage={(pageId, projectId) => {
                navigateToPage(pageId, projectId);
                setCommentsDrawer({ open: true, blockId: null, quote: '' });
              }}
              onOpenProjectsDirectory={() => navigateToView('projects')}
              onCreateProject={handleCreateProject}
              onStartEmptyWorkspace={() => {
                engine.startEmptyWorkspace();
                showCommandToast('Switched to clean empty workspace');
              }}
              onLoadSampleProjects={() => {
                engine.loadSampleContinuityProjects();
                setLastActiveProjectId('page_proj_folio_rollout');
                refreshContinuityState();
                showCommandToast('Loaded sample continuity projects');
              }}
              onReviewProposal={handleReviewProposal}
              onRefreshProposals={refreshContinuityState}
              onOpenImport={() => setImportOpen(true)}
            />
          ) : activeView === 'library' ? (
            <LibraryView
              pages={engine.workspace.pages}
              authorName={effectiveViewerName === 'Riley' ? 'Riley Park' : effectiveViewerName}
              activeSidePeekPageId={splitPage?.id ?? null}
              initialTab={libraryInitialTab}
              onOpenPageFull={(pageId) => {
                setSplitPageId(null);
                navigateToPage(pageId);
              }}
              onOpenPageInSidePeek={(pageId) => openPageInSidePeek(pageId)}
              onCreatePage={(pageType = 'page') => {
                const id = engine.createPage({ pageType });
                if (pageType === 'database') {
                  openPageInSidePeek(id);
                } else {
                  navigateToPage(id);
                }
              }}
              onCreateSkill={() => {
                const id = engine.createPage({
                  title: 'Untitled Skill',
                  icon: '📋',
                  pageType: 'page',
                  objectType: 'skill',
                  skillEnabled: true,
                  skillUses: 0,
                  viewCount: 1,
                  mcpExposed: true,
                  blocks: [
                    {
                      type: 'paragraph',
                      content:
                        'Define reusable step-by-step instructions, required inputs, and verification evidence for connected coding agents.',
                    },
                    { type: 'heading2', content: 'Required inputs' },
                    { type: 'bulleted_list', content: 'Project Hub & canonical decision ledger' },
                    { type: 'heading2', content: 'Procedure' },
                    { type: 'numbered_list', content: 'Inspect live state before proposing changes.' },
                  ],
                });
                navigateToPage(id);
              }}
              onToggleSkillEnabled={(pageId, enabled) => {
                engine.updatePageMeta(pageId, { skillEnabled: enabled });
              }}
            />
          ) : activeView === 'meetings' ? (
            <MeetingsCalendarView
              pages={engine.workspace.pages}
              onOpenPage={(pageId) => navigateToPage(pageId)}
              onCreateMeetingNoteFromEvent={handleCreateMeetingNoteFromEvent}
            />
          ) : activeView === 'projects' ? (
            <ProjectsDirectoryView
              pages={engine.workspace.pages}
              proposals={proposals}
              onOpenPage={(pId, projId) => navigateToPage(pId, projId)}
              onCreateProject={handleCreateProject}
              onLoadSampleProjects={() => {
                engine.loadSampleContinuityProjects();
                setLastActiveProjectId('page_proj_folio_rollout');
                refreshContinuityState();
                showCommandToast('Loaded sample continuity projects');
              }}
            />
          ) : activeView === 'jarvis-agent' ? (
            <JarvisWorkspaceScreen
              runtime={jarvisRuntime}
              onOpenPage={(pageId) => navigateToPage(pageId)}
            />
          ) : activeView === 'agent-board' ? (
            <AgentBoardView
              pages={engine.workspace.pages}
              wsEventTick={engine.agentBoardEventTick}
              onNavigatePage={(pageId) => navigateToPage(pageId)}
              onPromoteThreadToPage={handlePromoteThreadToPage}
              onCountsChange={setOpenAgentBlockers}
              onOpenGitHubHub={() => navigateToView('github-hub')}
            />
          ) : activeView === 'github-hub' ? (
            <GitHubHubView
              pages={engine.workspace.pages}
              displayName={engine.displayName}
              onHandOffItemToAgents={handleHandOffGitHubItemToAgents}
              onOpenAgentBoard={() => setActiveView('agent-board')}
            />
          ) : activeView === 'enterprise-hub' ? (
            <EnterpriseHubView
              displayName={engine.displayName}
              initialTab={enterpriseInitialTab}
              onBoardChanged={() => {
                fetch('/api/agents/channels')
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data) => {
                    if (Array.isArray(data?.channels)) {
                      const total = data.channels.reduce(
                        (acc: number, c: { openBlockers?: number }) => acc + (c.openBlockers || 0),
                        0
                      );
                      setOpenAgentBlockers(total);
                    }
                  })
                  .catch(() => null);
              }}
            />
          ) : activeView === 'external-databases' ? (
            <ExternalDatabasesView
              onCreateFolioDatabasePage={(payload) => {
                engine.createPage({
                  title: payload.title,
                  icon: payload.icon,
                  pageType: 'database',
                  blocks: payload.blocks,
                  database: payload.database,
                });
                setActiveView('page');
              }}
            />
          ) : activeView === 'guide' ? (
            <GuideHubView
              onNavigate={handleGuideNavigate}
              onStartOnboarding={() => setOnboardingOpen(true)}
            />
          ) : activeView === 'discord-bots' ? (
            <DiscordBotsView
              displayName={engine.displayName}
              onOpenSecretsVault={() => setActiveView('github-hub')}
            />
          ) : activeView === 'knowledge-graph' ? (
            <WorkspaceGraphView
              pages={engine.workspace.pages}
              activePageId={activePage?.id ?? ''}
              onSelectPage={(pageId) => {
                engine.setActivePageId(pageId);
                setActiveView('page');
              }}
              onOpenInSplit={(pageId) => {
                setSplitPageId(pageId);
                setActiveView('page');
              }}
              onLinkUnlinkedMention={(sourcePageId, targetTitle, matchedTerm, blockId) => {
                engine.linkUnlinkedMention(sourcePageId, targetTitle, matchedTerm, blockId);
                showCommandToast(`Linked [[${targetTitle}]]`);
              }}
              onLinkAllUnlinkedMentions={(mentions) => {
                const count = engine.linkAllUnlinkedMentions(mentions);
                showCommandToast(`Auto-linked ${count || mentions.length} unlinked mention(s)`);
              }}
            />
          ) : activeView === 'llm-wiki' ? (
            <LlmWikiView
              pages={engine.workspace.pages}
              displayName={engine.displayName}
              eventTick={engine.agentBoardEventTick}
              onExportArticleToFolioPage={(payload) => {
                const blocks = markdownToBlocks(payload.markdown, () => `${Date.now()}-0-wiki`).map(
                  ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
                );
                engine.createPage({
                  title: payload.title,
                  icon: '📚',
                  pageType: 'page',
                  blocks: blocks.length > 0 ? blocks : [{ type: 'paragraph', content: payload.markdown }],
                });
                setActiveView('page');
                showCommandToast(`Exported "${payload.title}" to Folio Pages`);
              }}
              onOpenApiRegistry={() => setActiveView('api-registry')}
            />
          ) : activeView === 'notebooklm' ? (
            <NotebookLmView
              pages={engine.workspace.pages}
              displayName={engine.displayName}
              onImportToFolioPage={(payload) => {
                const blocks = markdownToBlocks(payload.markdown, () => `${Date.now()}-0-nlm`).map(
                  ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
                );
                engine.createPage({
                  title: payload.title,
                  icon: '📓',
                  pageType: 'page',
                  blocks: blocks.length > 0 ? blocks : [{ type: 'paragraph', content: payload.markdown }],
                });
                setActiveView('page');
                showCommandToast(`Imported "${payload.title}" into Folio Pages`);
              }}
              onOpenAgentBoard={() => setActiveView('agent-board')}
              onOpenApiRegistry={() => setActiveView('api-registry')}
            />
          ) : activeView === 'api-registry' ? (
            <ApiRegistryView
              onOpenOAuthSettings={() => setSettingsModal({ open: true, tab: 'mcp' })}
              onOpenAuditTrail={() => {
                setEnterpriseInitialTab('audit');
                setActiveView('enterprise-hub');
              }}
            />
          ) : activeView === 'daily-notes' ? (
            <DailyNotesView
              pages={engine.workspace.pages}
              onOpenOrCreateDailyNote={(dateKey) => {
                const id = engine.openOrCreateDailyNote(dateKey);
                engine.setActivePageId(id);
                setActiveView('page');
                return id;
              }}
              onAppendToDailyNote={(dateKey, text, asTodo) => {
                const id = engine.appendToDailyNote(dateKey, text, asTodo);
                showCommandToast(`Logged entry to Daily Note (${dateKey})`);
                return id;
              }}
              onSelectPage={(pageId) => {
                engine.setActivePageId(pageId);
                setActiveView('page');
              }}
            />
          ) : activeView === 'typed-objects' ? (
            <TypedObjectsView
              pages={engine.workspace.pages}
              onSelectPage={(pageId) => {
                engine.setActivePageId(pageId);
                setActiveView('page');
              }}
              onCreateTypedObject={(objectType, title) =>
                engine.createTypedObjectPage(objectType, title)
              }
            />
          ) : activeView === 'active-project-readiness' ? (
            <ActiveProjectReadinessView
              pages={engine.workspace.pages}
              vaultFingerprint={engine.vaultState.fingerprint}
              honestSyncSummary={engine.honestSyncSummary}
              onBackToPage={() => setActiveView('page')}
              onSelectPage={(pageId) => {
                engine.setActivePageId(pageId);
                setActiveView('page');
              }}
              onApplyMigrationPlan={async (report) => {
                const res = await engine.applyProjectMigrationPlan(report);
                showCommandToast(
                  `Verified KotOR Project Pack (${res.pageIds.length} pages, ${res.attachmentsSaved} SHA-256 attachments)`
                );
                return res;
              }}
              onForceSyncNow={engine.forceSyncNow}
              onOpenImportModal={() => setImportOpen(true)}
            />
          ) : activePage ? (
            <div className="h-full">
              {activePage.canvasMode === 'canvas' ? (
                <CanvasView
                  page={activePage}
                  readOnly={Boolean(activePage.isReadOnly)}
                  onExitCanvas={() => engine.setPageCanvasMode(activePage.id, 'document')}
                  onAddBlock={(afterId, initial) => engine.addBlock(activePage.id, afterId, initial)}
                  onUpdateBlock={(blockId, patch) => engine.updateBlock(activePage.id, blockId, patch)}
                  onDeleteBlock={(blockId) => engine.deleteBlock(activePage.id, blockId)}
                  onUpdateBlockSpatial={(blockId, box) =>
                    engine.updateBlockSpatial(activePage.id, blockId, box)
                  }
                  onBatchUpdateBlocksSpatial={(updates) =>
                    engine.batchUpdateBlocksSpatial(activePage.id, updates)
                  }
                  onAddDatabaseRow={
                    activePage.database
                      ? (initialProps) => engine.addDatabaseRow(activePage.id, initialProps)
                      : undefined
                  }
                  onUpdateDatabaseRow={
                    activePage.database
                      ? (rowId, propId, value) =>
                          engine.updateDatabaseRow(activePage.id, rowId, propId, value)
                      : undefined
                  }
                  onDeleteDatabaseRow={
                    activePage.database
                      ? (rowId) => engine.deleteDatabaseRow(activePage.id, rowId)
                      : undefined
                  }
                  onUpdateDatabaseRowSpatial={
                    activePage.database
                      ? (rowId, box) => engine.updateDatabaseRowSpatial(activePage.id, rowId, box)
                      : undefined
                  }
                  onBatchUpdateRowsSpatial={
                    activePage.database
                      ? (updates) => engine.batchUpdateRowsSpatial(activePage.id, updates)
                      : undefined
                  }
                  onUpdateViewport={(vp) => engine.updatePageCanvasViewport(activePage.id, vp)}
                  onUpdateCanvasStrokes={(strokes) =>
                    engine.updatePageCanvasStrokes(activePage.id, strokes)
                  }
                  onAddEdge={(fromId, toId, label) =>
                    engine.addCanvasEdge(activePage.id, fromId, toId, label)
                  }
                  onRemoveEdge={(edgeId) => engine.removeCanvasEdge(activePage.id, edgeId)}
                />
              ) : (
                <BlockEditor
                  page={activePage}
                  allPages={engine.workspace.pages}
                  editorMode={editorMode}
                  collaborators={engine.collaborators}
                  selfClientId={engine.selfClientId}
                  onFocusBlockChange={engine.setFocusedBlockId}
                  onAttachInlineDatabase={() =>
                    engine.attachInlineDatabase(activePage.id, `${activePage.title} · Database`)
                  }
                  onOpenAiForBlock={(blockId, text) =>
                    setAiPanel({
                      open: true,
                      task: text.trim() ? 'rephrase' : 'generate',
                      targetBlockId: blockId,
                      sourceText: text,
                    })
                  }
                  onOpenCommentsForBlock={(blockId, quote) =>
                    setCommentsDrawer({ open: true, blockId, quote })
                  }
                  onUpdateSourceDbRow={(sourcePageId, rowId, propId, value) => {
                    engine.updateDatabaseRow(sourcePageId, rowId, propId, value);
                    setInboxRefreshTick((t) => t + 1);
                  }}
                  onAddSourceDbRow={(sourcePageId, initialProps) =>
                    engine.addDatabaseRow(sourcePageId, initialProps)
                  }
                  onUpdateSourceDbProperty={(sourcePageId, propId, patch) =>
                    engine.updateDatabaseProperty(sourcePageId, propId, patch)
                  }
                  onEnsureSourceDbRowPage={(sourcePageId, rowId) =>
                    engine.ensureDatabaseRowPage(sourcePageId, rowId)
                  }
                  onUpdatePageMeta={(patch) => engine.updatePageMeta(activePage.id, patch)}
                  onSplitBlock={(blockId, start, end) =>
                    engine.splitBlockAtOffset(activePage.id, blockId, start, end)
                  }
                  onMergeBlockIntoPrevious={(blockId) =>
                    engine.mergeBlockIntoPrevious(activePage.id, blockId)
                  }
                  onRunSkill={() => handleRunSkillOnPage(activePage)}
                  onNavigateToHomeWaiting={() => setActiveView('home')}
                  onAddBlock={(afterId, initial) => engine.addBlock(activePage.id, afterId, initial)}
                  onUpdateBlock={(blockId, patch) => engine.updateBlock(activePage.id, blockId, patch)}
                  onDeleteBlock={(blockId) => engine.deleteBlock(activePage.id, blockId)}
                  onMoveBlock={(blockId, targetIdx) => engine.moveBlock(activePage.id, blockId, targetIdx)}
                  onBatchDeleteBlocks={(blockIds) => engine.batchDeleteBlocks(activePage.id, blockIds)}
                  onBatchApplyStyle={(blockIds, action) =>
                    engine.batchApplyBlockStyle(activePage.id, blockIds, action)
                  }
                  onBatchMoveBlocks={(blockIds, target) =>
                    engine.batchMoveBlocks(activePage.id, blockIds, target)
                  }
                  onBatchMoveBlocksToPage={(targetPageId, blockIds) =>
                    engine.batchMoveBlocksToPage(activePage.id, targetPageId, blockIds)
                  }
                  onReplaceBlocksFromMarkdown={(md) =>
                    engine.replacePageBlocksFromMarkdown(activePage.id, md)
                  }
                  onNavigatePage={(pageId) => navigateToPage(pageId)}
                  onOpenInSplit={(pageId) => openPageInSidePeek(pageId)}
                  onSelectTag={(tag) => {
                    setSearchModalMode('search');
                    setSearchInitialTag(tag);
                    setSearchOpen(true);
                  }}
                  onCreateSyncedMirror={(sourceBlockId, targetPageId) =>
                    engine.createSyncedBlockMirror(activePage.id, sourceBlockId, targetPageId)
                  }
                  onExecuteBlockButton={(spec) =>
                    engine.executeButtonAutomation(spec, { pageId: activePage.id })
                  }
                  proposals={proposals}
                  currentUserName={effectiveViewerName}
                  honestSyncHeadline={engine.honestSyncSummary.headline}
                  onReviewProposal={handleReviewProposal}
                  onCreateDecisionForProject={handleCreateDecisionForProject}
                  onHandBriefToAgentBoard={handleHandBriefToAgentBoard}
                >
                  {activePage.database && (
                    <DatabaseView
                      database={activePage.database}
                      allPages={engine.workspace.pages}
                      readOnly={Boolean(activePage.isReadOnly)}
                      authorName={effectiveViewerName === 'Riley' ? 'Riley Park' : effectiveViewerName}
                      onAddRow={(initialProps, options) =>
                        engine.addDatabaseRow(activePage.id, initialProps, options)
                      }
                      onUpdateRow={(rowId, propId, value) => {
                        engine.updateDatabaseRow(activePage.id, rowId, propId, value);
                        setInboxRefreshTick((t) => t + 1);
                      }}
                      onDeleteRow={(rowId) => engine.deleteDatabaseRow(activePage.id, rowId)}
                      onDuplicateRow={(rowId) => engine.duplicateDatabaseRow(activePage.id, rowId)}
                      onUpdateRowMeta={(rowId, patch) =>
                        engine.updateDatabaseRowMeta(activePage.id, rowId, patch)
                      }
                      onAddProperty={(prop) => engine.addDatabaseProperty(activePage.id, prop)}
                      onUpdateProperty={(propId, patch) =>
                        engine.updateDatabaseProperty(activePage.id, propId, patch)
                      }
                      onDeleteProperty={(propId) =>
                        engine.deleteDatabaseProperty(activePage.id, propId)
                      }
                      onDuplicateProperty={(propId) =>
                        engine.duplicateDatabaseProperty(activePage.id, propId)
                      }
                      onInsertPropertyRelative={(anchorPropId, direction, spec) =>
                        engine.insertDatabasePropertyRelative(
                          activePage.id,
                          anchorPropId,
                          direction,
                          spec
                        )
                      }
                      onUpdateDatabaseMeta={(patch) => engine.updateDatabaseMeta(activePage.id, patch)}
                      onImportCsv={(csvText) => engine.importCsvIntoDatabase(activePage.id, csvText)}
                      onExecuteButton={(spec, rowId) =>
                        engine.executeButtonAutomation(spec, { pageId: activePage.id, rowId })
                      }
                      onBulkGenerateRows={(count) =>
                        engine.bulkGenerateDatabaseRows(activePage.id, count)
                      }
                      onNavigatePage={(pageId) => {
                        engine.setActivePageId(pageId);
                        setActiveView('page');
                      }}
                      onEnsureRowPage={(rowId) =>
                        engine.ensureDatabaseRowPage(activePage.id, rowId)
                      }
                      renderRowPageEditor={renderEmbeddedRowPageEditor}
                    />
                  )}
                </BlockEditor>
              )}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <p className="text-sm text-[#787774]">No active page selected.</p>
              <button
                type="button"
                onClick={() => engine.createPage({ title: 'Untitled' })}
                className="mt-3 rounded-md bg-[#37352F] px-4 py-2 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                Create your first page
              </button>
            </div>
          )}
          </main>

          {/* Global Side-by-Side Board / Page Peek (works alongside Library, Home, Projects, or Page) */}
          {splitPresence.shouldRender && renderedSplitPage && (
            <>
              {!splitPresence.isExiting && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize side peek pane"
                  data-testid="split-pane-resizer"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const parent = e.currentTarget.parentElement;
                    if (!parent) return;
                    const rect = parent.getBoundingClientRect();
                    const onMove = (ev: PointerEvent) => {
                      const rightPx = rect.right - ev.clientX;
                      const pct = Math.max(32, Math.min(72, (rightPx / Math.max(1, rect.width)) * 100));
                      setSplitPaneWidthPct(Math.round(pct * 10) / 10);
                    };
                    const onUp = () => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                    };
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                  }}
                  className="group relative z-20 hidden w-[1px] shrink-0 cursor-col-resize bg-black/[0.08] transition-colors hover:bg-[#2383E2]/70 lg:block dark:bg-white/[0.09] dark:hover:bg-[#529CCA]/70"
                >
                  <span className="absolute inset-y-0 -left-1.5 -right-1.5" />
                </div>
              )}

              <aside
                data-testid="split-pane-right"
                data-presence-stage={splitPresence.stage}
                aria-hidden={splitPresence.isExiting ? true : undefined}
                aria-label={`Side peek: ${renderedSplitPage.title || 'Untitled'}`}
                style={{ width: `${splitPaneWidthPct}%` }}
                className={`folio-peek-right folio-aero-peek flex h-full min-w-[320px] shrink-0 flex-col overflow-hidden border-l border-black/[0.07] bg-white lg:border-l-0 dark:border-white/[0.08] dark:bg-[#191919] ${
                  splitPresence.stage === 'entered'
                    ? 'folio-peek-right-entered'
                    : splitPresence.stage === 'exiting'
                      ? 'folio-peek-right-exiting pointer-events-none absolute inset-y-0 right-0 z-30 lg:border-l'
                      : 'folio-peek-right-entering'
                }`}
              >
                {/* Notion Side-Peek Top Controls (`»` close, `⤢` expand to full page, switcher, Share, Star) */}
                <div className="flex h-10 shrink-0 items-center justify-between gap-2 px-3 text-[12px]">
                  <div className="flex min-w-0 items-center gap-1">
                    <button
                      type="button"
                      data-testid="close-split-pane-btn"
                      onClick={() => setSplitPageId(null)}
                      title="Close side view"
                      aria-label="Close split pane"
                      className="flex h-6 w-6 items-center justify-center rounded text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-[#E6E5E1]"
                    >
                      <ChevronsRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      data-testid="expand-split-pane-btn"
                      onClick={() => {
                        const targetId = renderedSplitPage.id;
                        setSplitPageId(null);
                        navigateToPage(targetId);
                      }}
                      title="Open in full page"
                      aria-label="Open side pane in full page"
                      className="flex h-6 w-6 items-center justify-center rounded text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-[#E6E5E1]"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                    <span aria-hidden="true" className="mx-1 h-3.5 w-[1px] bg-black/[0.09] dark:bg-white/[0.1]" />
                    <select
                      aria-label="Choose split pane page"
                      data-testid="split-pane-select"
                      value={renderedSplitPage.id}
                      onChange={(e) => openPageInSidePeek(e.target.value)}
                      className="max-w-[230px] truncate rounded px-1.5 py-0.5 text-[12px] font-medium text-[#5A5852] outline-none hover:bg-black/[0.04] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06]"
                    >
                      {Object.values(engine.workspace.pages)
                        .filter((p) => !p.isTrashed)
                        .map((p) => (
                          <option
                            key={p.id}
                            value={p.id}
                            className="bg-white text-[#37352F] dark:bg-[#222222] dark:text-[#E6E5E1]"
                          >
                            {p.icon} {p.title || 'Untitled'}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        engine.setActivePageId(renderedSplitPage.id);
                        setPublishOpen(true);
                      }}
                      className="inline-flex h-6 items-center gap-1 rounded px-2 text-[12px] font-medium text-[#5A5852] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      Share
                    </button>
                    <button
                      type="button"
                      aria-label={
                        renderedSplitPage.isFavorite
                          ? 'Remove side page from favorites'
                          : 'Add side page to favorites'
                      }
                      onClick={() =>
                        engine.updatePageMeta(renderedSplitPage.id, {
                          isFavorite: !renderedSplitPage.isFavorite,
                        })
                      }
                      className={`flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07] ${
                        renderedSplitPage.isFavorite
                          ? 'text-amber-500'
                          : 'text-[#787774] dark:text-[#9B9A97]'
                      }`}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${renderedSplitPage.isFavorite ? 'fill-current' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                <div key={renderedSplitPage.id} className="folio-peek-swap flex-1 overflow-y-auto">
                  <BlockEditor
                    page={renderedSplitPage}
                    allPages={engine.workspace.pages}
                    editorMode="blocks"
                    compactSidePeek
                    collaborators={engine.collaborators}
                    selfClientId={engine.selfClientId}
                    onAttachInlineDatabase={() =>
                      engine.attachInlineDatabase(
                        renderedSplitPage.id,
                        `${renderedSplitPage.title} · Database`
                      )
                    }
                    onUpdateSourceDbRow={(sourcePageId, rowId, propId, value) => {
                      engine.updateDatabaseRow(sourcePageId, rowId, propId, value);
                      setInboxRefreshTick((t) => t + 1);
                    }}
                    onAddSourceDbRow={(sourcePageId, initialProps) =>
                      engine.addDatabaseRow(sourcePageId, initialProps)
                    }
                    onUpdateSourceDbProperty={(sourcePageId, propId, patch) =>
                      engine.updateDatabaseProperty(sourcePageId, propId, patch)
                    }
                    onEnsureSourceDbRowPage={(sourcePageId, rowId) =>
                      engine.ensureDatabaseRowPage(sourcePageId, rowId)
                    }
                    onUpdatePageMeta={(patch) => engine.updatePageMeta(renderedSplitPage.id, patch)}
                    onSplitBlock={(blockId, start, end) =>
                      engine.splitBlockAtOffset(renderedSplitPage.id, blockId, start, end)
                    }
                    onMergeBlockIntoPrevious={(blockId) =>
                      engine.mergeBlockIntoPrevious(renderedSplitPage.id, blockId)
                    }
                    onRunSkill={() => handleRunSkillOnPage(renderedSplitPage)}
                    onNavigateToHomeWaiting={() => setActiveView('home')}
                    onAddBlock={(afterId, initial) =>
                      engine.addBlock(renderedSplitPage.id, afterId, initial)
                    }
                    onUpdateBlock={(blockId, patch) =>
                      engine.updateBlock(renderedSplitPage.id, blockId, patch)
                    }
                    onDeleteBlock={(blockId) =>
                      engine.deleteBlock(renderedSplitPage.id, blockId)
                    }
                    onMoveBlock={(blockId, targetIdx) =>
                      engine.moveBlock(renderedSplitPage.id, blockId, targetIdx)
                    }
                    onBatchDeleteBlocks={(blockIds) =>
                      engine.batchDeleteBlocks(renderedSplitPage.id, blockIds)
                    }
                    onBatchApplyStyle={(blockIds, action) =>
                      engine.batchApplyBlockStyle(renderedSplitPage.id, blockIds, action)
                    }
                    onBatchMoveBlocks={(blockIds, target) =>
                      engine.batchMoveBlocks(renderedSplitPage.id, blockIds, target)
                    }
                    onBatchMoveBlocksToPage={(targetPageId, blockIds) =>
                      engine.batchMoveBlocksToPage(
                        renderedSplitPage.id,
                        targetPageId,
                        blockIds
                      )
                    }
                    onReplaceBlocksFromMarkdown={(md) =>
                      engine.replacePageBlocksFromMarkdown(renderedSplitPage.id, md)
                    }
                    onNavigatePage={(pageId) => openPageInSidePeek(pageId)}
                    onSelectTag={(tag) => {
                      setSearchModalMode('search');
                      setSearchInitialTag(tag);
                      setSearchOpen(true);
                    }}
                    onCreateSyncedMirror={(sourceBlockId, targetPageId) =>
                      engine.createSyncedBlockMirror(
                        renderedSplitPage.id,
                        sourceBlockId,
                        targetPageId
                      )
                    }
                    onExecuteBlockButton={(spec) =>
                      engine.executeButtonAutomation(spec, { pageId: renderedSplitPage.id })
                    }
                    proposals={proposals}
                    currentUserName={effectiveViewerName}
                    onReviewProposal={handleReviewProposal}
                    onCreateDecisionForProject={handleCreateDecisionForProject}
                    onHandBriefToAgentBoard={handleHandBriefToAgentBoard}
                  >
                    {renderedSplitPage.database && (
                      <DatabaseView
                        database={renderedSplitPage.database}
                        allPages={engine.workspace.pages}
                        readOnly={Boolean(renderedSplitPage.isReadOnly)}
                        authorName={effectiveViewerName === 'Riley' ? 'Riley Park' : effectiveViewerName}
                        onAddRow={(initialProps, options) =>
                          engine.addDatabaseRow(renderedSplitPage.id, initialProps, options)
                        }
                        onUpdateRow={(rowId, propId, value) => {
                          engine.updateDatabaseRow(renderedSplitPage.id, rowId, propId, value);
                          setInboxRefreshTick((t) => t + 1);
                        }}
                        onDeleteRow={(rowId) =>
                          engine.deleteDatabaseRow(renderedSplitPage.id, rowId)
                        }
                        onDuplicateRow={(rowId) =>
                          engine.duplicateDatabaseRow(renderedSplitPage.id, rowId)
                        }
                        onUpdateRowMeta={(rowId, patch) =>
                          engine.updateDatabaseRowMeta(renderedSplitPage.id, rowId, patch)
                        }
                        onAddProperty={(prop) =>
                          engine.addDatabaseProperty(renderedSplitPage.id, prop)
                        }
                        onUpdateProperty={(propId, patch) =>
                          engine.updateDatabaseProperty(renderedSplitPage.id, propId, patch)
                        }
                        onDeleteProperty={(propId) =>
                          engine.deleteDatabaseProperty(renderedSplitPage.id, propId)
                        }
                        onDuplicateProperty={(propId) =>
                          engine.duplicateDatabaseProperty(renderedSplitPage.id, propId)
                        }
                        onInsertPropertyRelative={(anchorPropId, direction, spec) =>
                          engine.insertDatabasePropertyRelative(
                            renderedSplitPage.id,
                            anchorPropId,
                            direction,
                            spec
                          )
                        }
                        onUpdateDatabaseMeta={(patch) =>
                          engine.updateDatabaseMeta(renderedSplitPage.id, patch)
                        }
                        onImportCsv={(csvText) =>
                          engine.importCsvIntoDatabase(renderedSplitPage.id, csvText)
                        }
                        onExecuteButton={(spec, rowId) =>
                          engine.executeButtonAutomation(spec, {
                            pageId: renderedSplitPage.id,
                            rowId,
                          })
                        }
                        onBulkGenerateRows={(count) =>
                          engine.bulkGenerateDatabaseRows(renderedSplitPage.id, count)
                        }
                        onNavigatePage={(pageId) => {
                          engine.setActivePageId(pageId);
                          setActiveView('page');
                          setSplitPageId(null);
                        }}
                        onEnsureRowPage={(rowId) =>
                          engine.ensureDatabaseRowPage(renderedSplitPage.id, rowId)
                        }
                        renderRowPageEditor={renderEmbeddedRowPageEditor}
                      />
                    )}
                  </BlockEditor>
                </div>
              </aside>
            </>
          )}

          {activeView === 'page' && activePage && updatesDrawerOpen && (
            <PageUpdatesAnalyticsDrawer
              page={activePage}
              pages={engine.workspace.pages}
              authorName={effectiveViewerName === 'Riley' ? 'Riley Park' : effectiveViewerName}
              proposals={proposals}
              initialTab={activePage.objectType === 'skill' ? 'analytics' : 'updates'}
              onClose={() => setUpdatesDrawerOpen(false)}
              onToggleFavorite={() =>
                engine.updatePageMeta(activePage.id, { isFavorite: !activePage.isFavorite })
              }
              onOpenShare={() => setPublishOpen(true)}
              onOpenPage={(pageId) => navigateToPage(pageId)}
            />
          )}

          <PageCommentsDrawer
            isOpen={commentsDrawer.open && activeView === 'page'}
            page={activePage}
            activeAuthorName={authUser?.displayName || engine.displayName || 'Collaborator'}
            draftAnchorBlockId={commentsDrawer.blockId}
            draftAnchorQuote={commentsDrawer.quote}
            onClearDraftAnchor={() =>
              setCommentsDrawer((prev) => ({ ...prev, blockId: null, quote: '' }))
            }
            onClose={() => setCommentsDrawer({ open: false, blockId: null, quote: '' })}
            onNotificationsChanged={() => setInboxRefreshTick((t) => t + 1)}
          />
        </div>
      </div>

      <AiAssistPanel
        isOpen={aiPanel.open}
        initialTask={aiPanel.task}
        sourceText={aiPanel.sourceText}
        pageTitle={activePage?.title}
        canReplaceBlock={Boolean(aiPanel.targetBlockId)}
        onClose={() => setAiPanel((prev) => ({ ...prev, open: false }))}
        onInsertBelow={handleInsertAiMarkdown}
        onReplaceBlock={handleReplaceAiBlock}
        onSendToAgentBoard={handleSendAiDraftToAgentBoard}
      />

      <QuickSearchModal
        isOpen={searchOpen}
        initialMode={searchModalMode}
        initialTag={searchInitialTag}
        pages={engine.workspace.pages}
        activePage={activePage}
        onClose={() => {
          setSearchOpen(false);
          setSearchInitialTag(null);
        }}
        onSelectPage={(id) => {
          engine.setActivePageId(id);
          setActiveView('page');
        }}
        onCreatePage={(pageType) => {
          engine.createPage({ pageType });
          setActiveView('page');
        }}
        onToggleDarkMode={handleToggleDarkMode}
        onOpenSettings={(tab) => setSettingsModal({ open: true, tab })}
        onExecuteCommand={handleExecuteCommandAction}
      />

      <NotionObsidianImportModal
        isOpen={importOpen}
        existingPages={engine.workspace.pages}
        onClose={() => setImportOpen(false)}
        onImportPages={(docs) => {
          const ids = engine.importPagesBatch(docs);
          setActiveView('page');
          showCommandToast(`Imported ${ids.length} document${ids.length === 1 ? '' : 's'} into E2EE vault`);
          return ids;
        }}
        onApplyMigrationPlan={async (report) => {
          const res = await engine.applyProjectMigrationPlan(report);
          if (res.pageIds[0]) {
            engine.setActivePageId(res.pageIds[0]);
          }
          setActiveView('page');
          const attachmentSuffix =
            res.attachmentsSaved > 0 ? `, ${res.attachmentsSaved} verified attachments` : '';
          showCommandToast(
            `Imported ${report.projectName} (${res.pageIds.length} item${res.pageIds.length === 1 ? '' : 's'}${attachmentSuffix})`
          );
          return res;
        }}
      />



      <QuickCaptureModal
        isOpen={captureOpen}
        projects={projectPagesList}
        defaultProjectId={lastActiveProjectId}
        onClose={() => setCaptureOpen(false)}
        onCapture={(text, mode, destination) =>
          engine.quickCaptureToInbox(text, mode, destination)
        }
        onOpenInbox={(targetPageId) => navigateToPage(targetPageId)}
      />

      <PublicPublishModal
        isOpen={publishOpen}
        page={activePage}
        allPages={engine.workspace.pages}
        onClose={() => setPublishOpen(false)}
        onOpenPreviewHash={(fragment) => {
          window.location.hash = fragment;
          setPublicSnapshotParams(parsePublicSnapshotFragment(fragment));
        }}
      />

      <TemplatesModal
        isOpen={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={(tpl) => {
          engine.createFromTemplate(tpl);
          setActiveView('page');
        }}
      />

      <SettingsModal
        isOpen={settingsModal.open}
        initialTab={settingsModal.tab}
        pages={engine.workspace.pages}
        deviceId={engine.deviceId}
        syncStatus={engine.syncStatus}
        pendingCount={engine.pendingCount}
        lastSyncMs={engine.lastSyncMs}
        isOfflineSimulated={engine.isOfflineSimulated}
        vaultState={engine.vaultState}
        onClose={() => setSettingsModal((prev) => ({ ...prev, open: false }))}
        onOpenWorkflowBuilder={() => {
          setSettingsModal((prev) => ({ ...prev, open: false }));
          setEnterpriseInitialTab('builder');
          setActiveView('enterprise-hub');
        }}
        onForceSync={engine.forceSyncNow}
        onToggleOffline={engine.toggleOfflineSimulation}
        onSetPassphrase={engine.setVaultPassphrase}
        onLockVault={engine.lockVault}
        onImportRecoveryKey={engine.importRecoveryKeyAndSync}
        onRotateVaultKey={engine.rotateVaultMasterKey}
      />

      <PageHistoryModal
        isOpen={historyOpen}
        page={activePage}
        authorName={engine.displayName}
        onClose={() => setHistoryOpen(false)}
        onSaveEncryptedSnapshot={engine.saveEncryptedPageSnapshot}
        onDecryptSnapshot={engine.decryptPageSnapshot}
        onRestoreFullPage={async (pageId, restoredPage) => {
          await engine.restoreFullPageSnapshot(pageId, restoredPage);
          showCommandToast(`Restored full page snapshot for "${restoredPage.title || activePage?.title || 'Untitled'}"`);
        }}
        onRestoreMarkdown={(md) => {
          if (activePage) engine.replacePageBlocksFromMarkdown(activePage.id, md);
        }}
      />

      <OnboardingWalkthroughModal
        isOpen={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onNavigate={handleGuideNavigate}
      />

      <OfflineIndicator simulatedOffline={engine.isOfflineSimulated} />

      {shouldShowAmbientOrb(activeView) && (
        <JarvisFloatingOrb
          agentName={jarvisRuntime.persona.agentName || 'Jarvis'}
          mode={jarvisRuntime.orbMode}
          isRecordingStt={jarvisRuntime.isRecordingStt}
          liveConnected={jarvisRuntime.liveConnected}
          sendingTurn={jarvisRuntime.sendingTurn}
          errorBanner={jarvisRuntime.errorBanner}
          analyserRef={jarvisRuntime.analyserRef}
          onPrimaryOrbClick={jarvisRuntime.handleOrbPrimaryClick}
          onToggleLiveVoice={() => void jarvisRuntime.toggleLiveVoiceSession()}
          onOpenAgentScreen={() => navigateToView('jarvis-agent')}
          onQuickSendText={(text) => jarvisRuntime.submitMessageTurn(text, 'text')}
          onDismissError={() => jarvisRuntime.setErrorBanner(null)}
        />
      )}

      {commandToast && (
        <div
          role="status"
          data-testid="command-action-toast"
          className={`folio-aero-popover fixed bottom-5 z-50 rounded-2xl border border-black/[0.1] bg-[#37352F] px-3.5 py-2 text-xs font-medium text-white shadow-lg transition-all dark:border-white/[0.12] dark:bg-[#222220] dark:text-[#F1F1EF] ${
            shouldShowAmbientOrb(activeView) ? 'right-28' : 'right-5'
          }`}
        >
          {commandToast}
        </div>
      )}

      <DayNightTransitionVeil state={dayNightTransition} />
      </div>
    </>
  );
}
