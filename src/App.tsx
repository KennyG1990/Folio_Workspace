import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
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
import type { SettingsModalTab } from './components/SettingsModal';
import { VaultLockScreen } from './components/VaultLockScreen';
import type { EnterpriseTab } from './components/EnterpriseHubView';
import type { GuideTargetDestination } from './components/GuideHubView';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { PublicSnapshotViewer } from './components/PublicSnapshotViewer';
import { AuthScreen } from './components/AuthScreen';
import { PageCommentsDrawer } from './components/PageCommentsDrawer';
import { PageUpdatesAnalyticsDrawer } from './components/PageUpdatesAnalyticsDrawer';
import { JarvisFloatingOrb } from './components/JarvisEnergyOrb';
import { JarvisWorkspaceScreen } from './components/JarvisWorkspaceScreen';
import { TodayTimeboxSection } from './components/TodayTimeboxSection';
import type { ClippedArticlePayload } from './components/WebClipperModal';
import { useJarvisRuntime } from './hooks/useJarvisRuntime';
import { shouldShowAmbientOrb } from './lib/jarvisOrbPhysics';
import {
  JARVIS_ALLOWED_VIEWS,
  isValidAppViewId,
  type JarvisClientAction,
  type JarvisWorkspaceEntityDigest,
} from './lib/jarvisHarness';
import {
  computeTodayFocusSummary,
  cycleLinearPriority,
  extractActionableWorkspaceTasks,
  extractCalendarBusyRangesForDate,
  filterCalendarEventsForDate,
  formatDateKeyLocal,
  formatMinutesAsClock,
  insertTaskAtTimelineIndex,
  reconcilePlannerWithWorkspacePages,
  reorderScheduledBlocksWithCascade,
  rolloverUnfinishedBlocks,
  scheduleTaskIntoToday,
  type LinearQuickIssueDraft,
  type TodayPlannerPersistedState,
  type TodayScheduledBlock,
  type WorkspaceActionableTask,
} from './lib/todayAndLinearEngine';
import {
  clearCachedWorkspaceAccessToken,
  subscribeGoogleWorkspaceAuth,
} from './lib/googleDriveAuth';
import {
  fetchUpcomingGoogleCalendarEvents,
  GoogleCalendarAuthError,
} from './lib/googleCalendar';
import {
  resolveAppearanceDescriptor,
  type JarvisEnvironmentTelemetry,
} from './lib/jarvisOmniscience';
import {
  applyPersonaSelection,
  buildMeetingNoteBlocksFromSynthesis,
  DEFAULT_PERSONA_PREFERENCES,
  WORKSPACE_PERSONAS,
  type MeetingActionItemDraft,
  type MeetingSynthesisResult,
  type WorkspacePersonaId,
  type WorkspacePersonaPreferences,
} from './lib/meetingAndPersonaEngine';
import {
  buildWeeklyResetNoteBlocks,
  type StartFreshWorkspacePlan,
} from './lib/saasSuiteEngine';
import { StartFreshJarvisModal } from './components/StartFreshJarvisModal';
import { WeeklyResetCoachModal } from './components/WeeklyResetCoachModal';
import {
  getOrCreateInMemoryOwnerKey,
  PublicBookingPageView,
  PublicIntakeFormView,
} from './components/PublicFormAndBookingViews';
import {
  ClientPortalPublishModal,
  PublicClientPortalGuestView,
  PublicProposalGuestView,
} from './components/PublicProposalAndPortalViews';
import {
  createDefaultFlowchartConfig,
  createDefaultProposalEstimateConfig,
  formatProposalMoney,
} from './lib/clientsAndFlowchartEngine';
import { MobileBottomNav } from './components/JarvisCommuteModal';
import { OfflineIndicator } from './components/PWAInstallBanner';
import { PublicSaasLandingPage } from './components/PublicSaasLandingPage';
import { PublicTrustCenterModal } from './components/PublicTrustCenterModal';
import {
  WorkspaceBillingAndTeamModal,
  type SaasWorkspaceListItemDto,
  type WorkspaceAdminTabId,
} from './components/WorkspaceBillingAndTeamModal';
import {
  SelfHostedUpdateModal,
  type ClientUpdateStatusDto,
} from './components/SelfHostedUpdateModal';
import type { ImportModalTabId } from './components/NotionObsidianImportModal';
import {
  buildPortableWorkspaceExportBundle,
  mergeTodayPlannerStates,
  SAAS_PLAN_DEFINITIONS,
  type SaasPlanTierId,
  type SyncedTodayPlannerEnvelopePayload,
} from './lib/saasSwitchingEngine';

const ClientsHubView = React.lazy(() =>
  import('./components/ClientsHubView').then((m) => ({ default: m.ClientsHubView }))
);

const JarvisCommuteModal = React.lazy(() =>
  import('./components/JarvisCommuteModal').then((m) => ({ default: m.JarvisCommuteModal }))
);

const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const TemplatesModal = React.lazy(() =>
  import('./components/TemplatesModal').then((m) => ({ default: m.TemplatesModal }))
);
const AiAssistPanel = React.lazy(() =>
  import('./components/AiAssistPanel').then((m) => ({ default: m.AiAssistPanel }))
);
const AgentBoardView = React.lazy(() =>
  import('./components/AgentBoardView').then((m) => ({ default: m.AgentBoardView }))
);
const GitHubHubView = React.lazy(() =>
  import('./components/GitHubHubView').then((m) => ({ default: m.GitHubHubView }))
);
const EnterpriseHubView = React.lazy(() =>
  import('./components/EnterpriseHubView').then((m) => ({ default: m.EnterpriseHubView }))
);
const GuideHubView = React.lazy(() =>
  import('./components/GuideHubView').then((m) => ({ default: m.GuideHubView }))
);
const DiscordBotsView = React.lazy(() =>
  import('./components/DiscordBotsView').then((m) => ({ default: m.DiscordBotsView }))
);
const ApiRegistryView = React.lazy(() =>
  import('./components/ApiRegistryView').then((m) => ({ default: m.ApiRegistryView }))
);
const ExternalDatabasesView = React.lazy(() =>
  import('./components/ExternalDatabasesView').then((m) => ({ default: m.ExternalDatabasesView }))
);
const OnboardingWalkthroughModal = React.lazy(() =>
  import('./components/OnboardingWalkthroughModal').then((m) => ({
    default: m.OnboardingWalkthroughModal,
  }))
);
const PageHistoryModal = React.lazy(() =>
  import('./components/PageHistoryModal').then((m) => ({ default: m.PageHistoryModal }))
);
const WorkspaceGraphView = React.lazy(() =>
  import('./components/WorkspaceGraphView').then((m) => ({ default: m.WorkspaceGraphView }))
);
const LlmWikiView = React.lazy(() =>
  import('./components/LlmWikiView').then((m) => ({ default: m.LlmWikiView }))
);
const NotebookLmView = React.lazy(() =>
  import('./components/NotebookLmView').then((m) => ({ default: m.NotebookLmView }))
);
const NotionObsidianImportModal = React.lazy(() =>
  import('./components/NotionObsidianImportModal').then((m) => ({
    default: m.NotionObsidianImportModal,
  }))
);
const PublicPublishModal = React.lazy(() =>
  import('./components/PublicPublishModal').then((m) => ({ default: m.PublicPublishModal }))
);
const CanvasView = React.lazy(() =>
  import('./components/CanvasView').then((m) => ({ default: m.CanvasView }))
);
const DailyNotesView = React.lazy(() =>
  import('./components/DailyNotesView').then((m) => ({ default: m.DailyNotesView }))
);
const TypedObjectsView = React.lazy(() =>
  import('./components/TypedObjectsView').then((m) => ({ default: m.TypedObjectsView }))
);
const ActiveProjectReadinessView = React.lazy(() =>
  import('./components/ActiveProjectReadinessView').then((m) => ({
    default: m.ActiveProjectReadinessView,
  }))
);
const LinearQuickIssueModal = React.lazy(() =>
  import('./components/LinearQuickIssueModal').then((m) => ({
    default: m.LinearQuickIssueModal,
  }))
);
const WebClipperModal = React.lazy(() =>
  import('./components/WebClipperModal').then((m) => ({ default: m.WebClipperModal }))
);
const ContextCompactorView = React.lazy(() =>
  import('./components/ContextCompactorView').then((m) => ({ default: m.ContextCompactorView }))
);
const GuardrailsView = React.lazy(() =>
  import('./components/GuardrailsView').then((m) => ({ default: m.GuardrailsView }))
);
import { ColdArchiveInspectorDrawer } from './components/ColdArchiveInspectorDrawer';

function ViewLoadingFallback() {
  return (
    <div className="mx-auto max-w-[1120px] space-y-4 px-8 py-10">
      <div className="h-6 w-48 animate-pulse rounded-md bg-black/[0.06] dark:bg-white/[0.08]" />
      <div className="h-28 w-full animate-pulse rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="h-44 animate-pulse rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]" />
        <div className="h-44 animate-pulse rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]" />
      </div>
    </div>
  );
}
import { ChevronsRight, Maximize2, Share2, Star } from 'lucide-react';
import { getOrderedBlocks, getOrderedRows } from './lib/crdt';
import {
  compileMarkdownToMindMapGraph,
  computeMindMapTreeLayout,
  inferBlockMindMapEdges,
  inferDatabaseMindMapEdges,
  type MindMapDirection,
} from './lib/mindMapEngine';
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
  GitHubMirroredDocRecord,
  GitHubTrackedItemRecord,
  NotionPage,
  PageCommentThreadRecord,
  PropertyValue,
  SpatialBox,
  WorkspaceNotificationRecord,
} from './types/notion';

function getPlannerStorageKey(workspaceId: string): string {
  const normalized = (workspaceId || 'default').trim() || 'default';
  return normalized === 'default'
    ? 'folio_today_planner_v1'
    : `folio_today_planner_v1::${normalized}`;
}

function loadPlannerStateFromStorage(workspaceId: string): TodayPlannerPersistedState {
  if (typeof window === 'undefined') {
    return { dailyCapacityMinutes: 360, blocksByDate: {} };
  }
  try {
    const raw = localStorage.getItem(getPlannerStorageKey(workspaceId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TodayPlannerPersistedState>;
      return {
        dailyCapacityMinutes:
          typeof parsed.dailyCapacityMinutes === 'number' && parsed.dailyCapacityMinutes >= 60
            ? parsed.dailyCapacityMinutes
            : 360,
        blocksByDate:
          parsed.blocksByDate && typeof parsed.blocksByDate === 'object'
            ? parsed.blocksByDate
            : {},
      };
    }
  } catch {
    // Ignore storage parse error
  }
  return { dailyCapacityMinutes: 360, blocksByDate: {} };
}

export default function App() {
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'default';
    return sessionStorage.getItem('folio_active_workspace_id') || 'default';
  });
  // Self-hosted User Account & Session State (token held strictly in React memory + HttpOnly cookie)
  const [authLoaded, setAuthLoaded] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [accountCount, setAccountCount] = useState<number>(0);
  const [publicDemoMode, setPublicDemoMode] = useState<boolean>(false);
  const [updateStatus, setUpdateStatus] = useState<ClientUpdateStatusDto | null>(null);
  const [selfHostModal, setSelfHostModal] = useState<{
    open: boolean;
    tab: 'updates' | 'license' | 'setup';
  }>({ open: false, tab: 'updates' });
  const [sandboxActive, setSandboxActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('sandbox') === '1';
  });

  const isPublicSandboxSession = sandboxActive && !authUser;
  const effectiveWorkspaceId = isPublicSandboxSession
    ? 'public_sandbox_demo'
    : activeWorkspaceId;

  const plannerUpdatedAtRef = useRef<number>(Date.now());
  const skipNextPlannerPushRef = useRef<boolean>(false);

  const [todayPlannerState, setTodayPlannerState] = useState<TodayPlannerPersistedState>(() =>
    loadPlannerStateFromStorage(
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('sandbox') === '1'
          ? 'public_sandbox_demo'
          : sessionStorage.getItem('folio_active_workspace_id') || 'default'
        : 'default'
    )
  );

  const handleRemotePlannerPayload = (remote: SyncedTodayPlannerEnvelopePayload) => {
    setTodayPlannerState((prev) => {
      const res = mergeTodayPlannerStates(prev, plannerUpdatedAtRef.current, remote);
      if (!res.changed) return prev;
      plannerUpdatedAtRef.current = res.mergedUpdatedAtMs;
      skipNextPlannerPushRef.current = true;
      return res.merged;
    });
  };

  const engine = useWorkspaceEngine({
    workspaceId: effectiveWorkspaceId,
    onRemotePlannerPayload: handleRemotePlannerPayload,
  });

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
      const v = params.get('view');
      if (isValidAppViewId(v)) {
        return v as AppViewId;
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
  const [importInitialTab, setImportInitialTab] = useState<ImportModalTabId>('notion');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [quickIssueOpen, setQuickIssueOpen] = useState(false);
  const [webClipperOpen, setWebClipperOpen] = useState(false);
  const [commuteVoiceOpen, setCommuteVoiceOpen] = useState(false);
  const [globalArchiveInspectorId, setGlobalArchiveInspectorId] = useState<string | null>(null);
  const [personaPrefs, setPersonaPrefs] = useState<WorkspacePersonaPreferences>(() => {
    if (typeof window === 'undefined') return DEFAULT_PERSONA_PREFERENCES;
    try {
      const raw = localStorage.getItem('folio_workspace_persona_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WorkspacePersonaPreferences>;
        const pid = parsed.personaId;
        if (pid === 'business' || pid === 'creator' || pid === 'personal' || pid === 'software') {
          return {
            personaId: pid,
            developerToolsEnabled: Boolean(parsed.developerToolsEnabled),
            onboardingCompleted: Boolean(parsed.onboardingCompleted),
          };
        }
      }
    } catch {
      // Ignore storage error
    }
    return DEFAULT_PERSONA_PREFERENCES;
  });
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

  const [initialMagicToken, setInitialMagicToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('magicToken');
  });
  const [initialResetToken, setInitialResetToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('resetToken');
  });
  const [showAuthScreen, setShowAuthScreen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = new URLSearchParams(window.location.search);
    return Boolean(p.get('login') === '1' || p.get('magicToken') || p.get('resetToken'));
  });
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const [pendingPlanSelection, setPendingPlanSelection] = useState<{
    tier: SaasPlanTierId;
    cadence: 'monthly' | 'annual';
  } | null>(null);
  const [trustCenterOpen, setTrustCenterOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('trust') === '1';
  });
  const [workspaceAdminModal, setWorkspaceAdminModal] = useState<{
    open: boolean;
    tab: WorkspaceAdminTabId;
  }>({ open: false, tab: 'workspaces' });
  const [saasWorkspaces, setSaasWorkspaces] = useState<SaasWorkspaceListItemDto[]>([]);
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
  const [publicFormToken, setPublicFormToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('publicForm');
  });
  const [publicBookingToken, setPublicBookingToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('publicBooking');
  });
  const [publicProposalToken, setPublicProposalToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('publicProposal');
  });
  const [clientPortalToken, setClientPortalToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('clientPortal');
  });
  const [portalModalState, setPortalModalState] = useState<{
    open: boolean;
    project: NotionPage | null;
  }>({ open: false, project: null });
  const [meetingsActiveTab, setMeetingsActiveTab] = useState<'meetings' | 'booking'>('meetings');
  const [publishedBookingToken, setPublishedBookingToken] = useState<string | null>(null);

  useEffect(() => {
    const handleOpenPreview = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          publicForm?: string;
          publicBooking?: string;
          publicProposal?: string;
          clientPortal?: string;
        }>
      ).detail;
      if (detail?.publicForm) {
        setPublicBookingToken(null);
        setPublicProposalToken(null);
        setClientPortalToken(null);
        setPublicFormToken(detail.publicForm);
      } else if (detail?.publicBooking) {
        setPublicFormToken(null);
        setPublicProposalToken(null);
        setClientPortalToken(null);
        setActiveView('meetings');
        setMeetingsActiveTab('booking');
        setPublicBookingToken(detail.publicBooking);
      } else if (detail?.publicProposal) {
        setPublicFormToken(null);
        setPublicBookingToken(null);
        setClientPortalToken(null);
        setPublicProposalToken(detail.publicProposal);
      } else if (detail?.clientPortal) {
        setPublicFormToken(null);
        setPublicBookingToken(null);
        setPublicProposalToken(null);
        setClientPortalToken(detail.clientPortal);
      }
    };
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      setPublicFormToken(params.get('publicForm'));
      setPublicBookingToken(params.get('publicBooking'));
      setPublicProposalToken(params.get('publicProposal'));
      setClientPortalToken(params.get('clientPortal'));
    };
    window.addEventListener('folio:open-public-preview', handleOpenPreview);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('folio:open-public-preview', handleOpenPreview);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const [startFreshModalOpen, setStartFreshModalOpen] = useState(false);
  const [weeklyResetModalOpen, setWeeklyResetModalOpen] = useState(false);
  const [enterpriseInitialTab, setEnterpriseInitialTab] = useState<EnterpriseTab>('storage');
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: SettingsModalTab;
  }>({ open: false, tab: 'mcp' });

  const [aiPanel, setAiPanel] = useState<{
    open: boolean;
    mode?: 'delegate' | 'write';
    task: AiTaskType;
    targetBlockId: string | null;
    sourceText: string;
  }>({
    open: false,
    mode: 'delegate',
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
      .then(
        (
          data: {
            accountCount?: number;
            authenticated?: boolean;
            publicDemoMode?: boolean;
            user?: AuthUserProfile | null;
          } | null
        ) => {
          if (!active) return;
          if (data) {
            setAccountCount(typeof data.accountCount === 'number' ? data.accountCount : 0);
            setPublicDemoMode(Boolean(data.publicDemoMode));
            if (data.authenticated && data.user) {
              setAuthUser(data.user);
              engine.setDisplayName(data.user.displayName);
            }
          }
          setAuthLoaded(true);
        }
      )
      .catch(() => {
        if (!active) return;
        setAuthLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Poll self-hosted update status on boot and every 15 minutes so online hosts surface
  // "Update vX.Y.Z Available — Click to Update" automatically.
  useEffect(() => {
    let cancelled = false;
    const checkUpdates = () => {
      fetch('/api/system/update/status', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: ClientUpdateStatusDto | null) => {
          if (!cancelled && data && typeof data.installedVersion === 'string') {
            setUpdateStatus(data);
          }
        })
        .catch(() => {
          // Offline / LAN-only environment — manual .tar.gz update remains available
        });
    };
    checkUpdates();
    const timer = window.setInterval(checkUpdates, 15 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Initial load of open blocker count + reviewable proposals + continuity signals
  const refreshContinuityState = () => {
    if (isPublicSandboxSession) {
      setProposals([]);
      setOpenCommentThreads([]);
      setUnreadMentions([]);
      return;
    }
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
    if (isPublicSandboxSession) {
      setProposals([]);
      setOpenCommentThreads([]);
      setUnreadMentions([]);
      setOpenAgentBlockers(0);
      return;
    }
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
  }, [engine.agentBoardEventTick, inboxRefreshTick, isPublicSandboxSession]);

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
      if (state?.view && isValidAppViewId(state.view)) {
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
        const nextView = urlParams.get('view');
        setActiveView(isValidAppViewId(nextView) ? (nextView as AppViewId) : 'home');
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

  const [workspaceCalendarEvents, setWorkspaceCalendarEvents] = useState<SidebarCalendarEvent[]>(
    []
  );

  useEffect(() => {
    let cancelled = false;
    const unsubscribe = subscribeGoogleWorkspaceAuth((state) => {
      if (!state.accessToken || state.needsAuth) {
        if (!cancelled) setWorkspaceCalendarEvents([]);
        return;
      }
      fetchUpcomingGoogleCalendarEvents(state.accessToken, {
        maxResults: 30,
        daysAhead: 14,
      })
        .then((events) => {
          if (!cancelled) setWorkspaceCalendarEvents(events);
        })
        .catch((err) => {
          if (err instanceof GoogleCalendarAuthError) {
            clearCachedWorkspaceAccessToken();
          }
          if (!cancelled) setWorkspaceCalendarEvents([]);
        });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const refreshSaasWorkspaces = () => {
    if (isPublicSandboxSession) {
      setSaasWorkspaces([]);
      return;
    }
    fetch('/api/saas/workspaces', {
      credentials: 'same-origin',
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { workspaces?: SaasWorkspaceListItemDto[] } | null) => {
        if (Array.isArray(data?.workspaces)) {
          setSaasWorkspaces(data.workspaces);
        }
      })
      .catch(() => null);
  };

  useEffect(() => {
    if (!authLoaded) return;
    refreshSaasWorkspaces();
  }, [authLoaded, authUser?.id, authToken, isPublicSandboxSession]);

  useEffect(() => {
    if (!isPublicSandboxSession) {
      try {
        sessionStorage.setItem('folio_active_workspace_id', activeWorkspaceId);
      } catch {
        // Ignore storage failure
      }
    }
    skipNextPlannerPushRef.current = true;
    setTodayPlannerState(loadPlannerStateFromStorage(effectiveWorkspaceId));
  }, [activeWorkspaceId, effectiveWorkspaceId, isPublicSandboxSession]);

  useEffect(() => {
    setTodayPlannerState((prev) =>
      reconcilePlannerWithWorkspacePages(prev, engine.workspace.pages)
    );
  }, [engine.workspace.pages]);

  useEffect(() => {
    try {
      localStorage.setItem(
        getPlannerStorageKey(effectiveWorkspaceId),
        JSON.stringify(todayPlannerState)
      );
    } catch {
      // Ignore storage quota failure
    }
    if (skipNextPlannerPushRef.current || isPublicSandboxSession) {
      skipNextPlannerPushRef.current = false;
      return;
    }
    plannerUpdatedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      void engine.syncEncryptedPlannerState(todayPlannerState);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    effectiveWorkspaceId,
    isPublicSandboxSession,
    engine.syncEncryptedPlannerState,
    todayPlannerState,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem('folio_workspace_persona_v1', JSON.stringify(personaPrefs));
    } catch {
      // Ignore storage quota failure
    }
  }, [personaPrefs]);

  // Global Cmd+K Quick Search, Cmd+/ Shortcuts Help, Cmd+\ Sidebar Toggle, Cmd+Shift+N Quick Capture, Cmd+Z Undo/Redo, plus single-key C/U/T triage
  useEffect(() => {
    const anyModalOpen =
      searchOpen ||
      templatesOpen ||
      onboardingOpen ||
      historyOpen ||
      importOpen ||
      captureOpen ||
      publishOpen ||
      settingsModal.open ||
      selfHostModal.open ||
      aiPanel.open ||
      quickIssueOpen ||
      webClipperOpen ||
      commuteVoiceOpen;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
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
      } else if (!isTextInput && !e.metaKey && !e.ctrlKey && !e.altKey && !anyModalOpen) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'c') {
          e.preventDefault();
          setQuickIssueOpen(true);
          return;
        }
        if (keyLower === 'u') {
          e.preventDefault();
          setWebClipperOpen(true);
          return;
        }
        if (keyLower === 't') {
          e.preventDefault();
          setActiveView('home');
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.delete('page');
            url.searchParams.delete('view');
            window.history.pushState({ view: 'home' }, '', url.toString());
          }
          showCommandToast('Jumped to Today time-blocking');
          return;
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
  }, [
    aiPanel.open,
    captureOpen,
    engine.redo,
    engine.undo,
    historyOpen,
    importOpen,
    onboardingOpen,
    publishOpen,
    quickIssueOpen,
    searchOpen,
    settingsModal.open,
    templatesOpen,
    webClipperOpen,
    commuteVoiceOpen,
  ]);

  useEffect(() => {
    if (activeView !== 'jarvis-agent') {
      lastWorkspaceViewRef.current = activeView;
    }
  }, [activeView]);

  const jarvisWorkspaceEntities = useMemo<JarvisWorkspaceEntityDigest[]>(() => {
    const pages = Object.values(engine.workspace.pages)
      .filter((p) => !p.isTrashed && !p.isDatabaseRowPage && p.mcpExposed !== false)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 60);

    return pages.map((p) => {
      const orderedBlocks = getOrderedBlocks(p);
      let openTaskCount = 0;
      let totalTaskCount = 0;
      const todoPreview: string[] = [];
      for (const blk of orderedBlocks) {
        if (blk.type === 'todo') {
          totalTaskCount += 1;
          if (!blk.checked) {
            openTaskCount += 1;
            const cleanTodo = blk.content.trim();
            if (cleanTodo && todoPreview.length < 4) {
              todoPreview.push(cleanTodo.slice(0, 140));
            }
          }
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
      const rawBlocker =
        typeof props.blockerSummary === 'string' && props.blockerSummary.trim()
          ? props.blockerSummary.trim()
          : typeof props.blockers === 'string' && props.blockers.trim()
            ? props.blockers.trim()
            : undefined;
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
        blockerSummary: rawBlocker ? rawBlocker.slice(0, 260) : undefined,
        openTaskCount,
        totalTaskCount,
        todoPreview: todoPreview.length > 0 ? todoPreview : undefined,
        blockSnippet: snippet || undefined,
      };
    });
  }, [engine.workspace.pages]);

  const jarvisPrivateVaultTitles = useMemo<string[]>(() => {
    return Object.values(engine.workspace.pages)
      .filter((p) => !p.isTrashed && p.mcpExposed === false)
      .map((p) => (p.title || '').trim().slice(0, 180))
      .filter(Boolean)
      .slice(0, 20);
  }, [engine.workspace.pages]);

  const jarvisEnvironmentTelemetry = useMemo<JarvisEnvironmentTelemetry>(() => {
    const allPages = Object.values(engine.workspace.pages);
    let privateVaultPageCount = 0;
    let trashedPageCount = 0;
    for (const p of allPages) {
      if (p.isTrashed) {
        trashedPageCount += 1;
      } else if (p.mcpExposed === false) {
        privateVaultPageCount += 1;
      }
    }
    const appearance = resolveAppearanceDescriptor(darkMode, aeroGlassMode);
    const splitCandidate =
      splitPageId &&
      engine.workspace.pages[splitPageId] &&
      !engine.workspace.pages[splitPageId].isTrashed &&
      engine.workspace.pages[splitPageId].mcpExposed !== false
        ? engine.workspace.pages[splitPageId].title || null
        : null;
    const openProposalsCount = proposals.filter(
      (pr) =>
        pr.status === 'pending' ||
        pr.status === 'approved_awaiting_client' ||
        pr.status === 'conflict'
    ).length;

    const todayKey = formatDateKeyLocal();
    const todayBlocks = todayPlannerState.blocksByDate[todayKey] ?? [];
    const todayCalEvents = filterCalendarEventsForDate(workspaceCalendarEvents, todayKey);
    const todaySummary = computeTodayFocusSummary(
      todayBlocks,
      todayCalEvents,
      todayPlannerState.dailyCapacityMinutes || 360
    );
    const nextOpenBlock = todayBlocks.find((b) => !b.completed) ?? null;
    const todayNextBlockSummary = nextOpenBlock
      ? `${formatMinutesAsClock(nextOpenBlock.startMinutes)} ${nextOpenBlock.title} (${nextOpenBlock.durationMinutes}m)`
      : null;

    return {
      workspaceName: (engine.workspace.workspaceName || 'Folio Workspace').slice(0, 120),
      themeMode: appearance.themeMode,
      aeroGlassEnabled: appearance.aeroGlassEnabled,
      aeroVariant: appearance.aeroVariant,
      sidebarOpen,
      editorMode,
      splitPeekTitle: splitCandidate ? splitCandidate.slice(0, 160) : null,
      syncStatus: String(engine.syncStatus).slice(0, 80),
      vaultLocked: Boolean(engine.vaultState.locked),
      privateVaultPageCount,
      trashedPageCount,
      openProposalsCount,
      openAgentBlockers,
      unreadMentionsCount: unreadMentions.length,
      localTimeLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      recentUiEvents: [],
      todayScheduledCount: todaySummary.totalBlocksCount,
      todayCompletedCount: todaySummary.completedBlocksCount,
      todayTaskCompletionPct: todaySummary.taskCompletionPercent,
      todayFocusCompletionPct: todaySummary.focusCompletionPercent,
      todayNextBlockSummary,
    };
  }, [
    aeroGlassMode,
    darkMode,
    editorMode,
    engine.syncStatus,
    engine.vaultState.locked,
    engine.workspace.pages,
    engine.workspace.workspaceName,
    openAgentBlockers,
    proposals,
    sidebarOpen,
    splitPageId,
    todayPlannerState.blocksByDate,
    todayPlannerState.dailyCapacityMinutes,
    unreadMentions.length,
    workspaceCalendarEvents,
  ]);

  const executeJarvisActionsRef = useRef<(actions: JarvisClientAction[]) => void>(() => {});
  const jarvisRuntime = useJarvisRuntime({
    activeView,
    activePageId:
      engine.activePage && engine.activePage.mcpExposed !== false ? engine.activePage.id : null,
    darkMode,
    aeroGlassMode,
    environmentTelemetry: jarvisEnvironmentTelemetry,
    privateVaultTitles: jarvisPrivateVaultTitles,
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

  const handleSyncPublicFormSubmissions = async (): Promise<number> => {
    try {
      const resp = await fetch('/api/public-forms/drain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({}),
      });
      if (!resp.ok) return 0;
      const data = (await resp.json().catch(() => ({}))) as {
        submissions?: Array<{
          id: string;
          databaseId: string;
          databasePageId: string;
          title: string;
          properties: Record<string, PropertyValue>;
          submitterEmail: string;
          notes: string;
        }>;
      };
      const submissions = Array.isArray(data.submissions) ? data.submissions : [];
      if (submissions.length === 0) return 0;

      let added = 0;
      for (const sub of submissions) {
        const targetPage =
          (sub.databasePageId && engine.workspace.pages[sub.databasePageId]) ||
          Object.values(engine.workspace.pages).find(
            (p) => !p.isTrashed && p.database?.id === sub.databaseId
          );
        if (!targetPage || !targetPage.database) continue;

        const titleProp = targetPage.database.properties.find((p) => p.type === 'title');
        const initialProps: Record<string, PropertyValue> = { ...sub.properties };
        if (titleProp && sub.title) {
          initialProps[titleProp.id] = sub.title;
        }
        const statusProp = targetPage.database.properties.find((p) => p.type === 'status');
        if (statusProp && !initialProps[statusProp.id] && statusProp.options?.[0]) {
          initialProps[statusProp.id] = statusProp.options[0];
        }

        const newRowId = engine.addDatabaseRow(targetPage.id, initialProps);
        const noteLines = [
          sub.submitterEmail ? `Submitted by: ${sub.submitterEmail}` : '',
          sub.notes || '',
        ]
          .filter(Boolean)
          .join('\n\n');
        if (noteLines) {
          engine.updateDatabaseRowMeta(targetPage.id, newRowId, { notes: noteLines });
        }
        added += 1;
      }

      if (added > 0) {
        showCommandToast(
          `Received ${added} new form submission${added === 1 ? '' : 's'} into your board`
        );
      }
      return added;
    } catch {
      return 0;
    }
  };

  const handleSyncConfirmedBookings = async (): Promise<number> => {
    try {
      const resp = await fetch('/api/public-bookings/owner/drain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({}),
      });
      if (!resp.ok) return 0;
      const data = (await resp.json().catch(() => ({}))) as {
        bookings?: Array<{
          id: string;
          dateKey: string;
          startMinutes: number;
          durationMinutes: number;
          guestName: string;
          guestEmail: string;
          topic: string;
        }>;
      };
      const bookings = Array.isArray(data.bookings) ? data.bookings : [];
      if (bookings.length === 0) return 0;

      for (const bk of bookings) {
        const meetingTitle = `${bk.guestName} — ${bk.topic || 'Booked Meeting'}`;
        const createdPageId = engine.createPage({
          title: meetingTitle,
          icon: '📅',
          pageType: 'page',
          objectType: 'meeting',
          blocks: [
            {
              type: 'callout',
              icon: '📅',
              bgColor: 'blue',
              content: `Booked via Shareable Link · ${bk.dateKey} at ${formatMinutesAsClock(
                bk.startMinutes
              )} (${bk.durationMinutes}m) · Guest: ${bk.guestName} (${bk.guestEmail})`,
            },
            {
              type: 'heading2',
              content: 'Agenda & Discussion Notes',
            },
            {
              type: 'paragraph',
              content: bk.topic || 'Walkthrough and next steps.',
            },
          ],
        });

        setTodayPlannerState((prev) => {
          const existing = prev.blocksByDate[bk.dateKey] || [];
          const bookingBlkId = `booking_blk_${bk.id}`;
          if (existing.some((b) => b.id === bookingBlkId)) {
            return prev;
          }
          const nextBlock: TodayScheduledBlock = {
            id: bookingBlkId,
            dateKey: bk.dateKey,
            taskId: null,
            pageId: createdPageId,
            projectId: null,
            projectTitle: 'Meetings',
            projectIcon: '📅',
            title: meetingTitle,
            startMinutes: bk.startMinutes,
            durationMinutes: bk.durationMinutes,
            priority: 'high',
            completed: false,
            rolledOverCount: 0,
            isFixedTimeSlot: true,
          };
          return {
            ...prev,
            blocksByDate: {
              ...prev.blocksByDate,
              [bk.dateKey]: [...existing, nextBlock].sort(
                (a, b) => a.startMinutes - b.startMinutes
              ),
            },
          };
        });
      }

      showCommandToast(
        `Synced ${bookings.length} new guest booking${bookings.length === 1 ? '' : 's'} onto your schedule`
      );
      return bookings.length;
    } catch {
      return 0;
    }
  };

  const handleSyncProposalSignatures = async (): Promise<number> => {
    try {
      const resp = await fetch('/api/public-proposals/drain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({}),
      });
      if (!resp.ok) return 0;
      const data = await resp.json().catch(() => ({}));
      const events = Array.isArray(data?.events) ? data.events : [];
      if (events.length === 0) return 0;

      for (const ev of events) {
        if (ev.sourcePageId && ev.sourceBlockId) {
          const srcPage = engine.workspace.pages[ev.sourcePageId];
          const srcBlk = srcPage?.blocks?.[ev.sourceBlockId];
          if (srcPage && srcBlk?.proposalConfig) {
            engine.updateBlock(srcPage.id, srcBlk.id, {
              proposalConfig: {
                ...srcBlk.proposalConfig,
                publishedToken: ev.token,
                status: 'signed',
                signatureReceipt: ev.receipt,
              },
            });
          }
        }
        const targetActionPage =
          (ev.linkedProjectId && engine.workspace.pages[ev.linkedProjectId]) ||
          (ev.sourcePageId && engine.workspace.pages[ev.sourcePageId]) ||
          null;
        if (targetActionPage && !targetActionPage.isTrashed && !targetActionPage.isReadOnly) {
          const ordered = getOrderedBlocks(targetActionPage);
          const lastBlkId = ordered.length > 0 ? ordered[ordered.length - 1].id : null;
          const calloutId = engine.addBlock(targetActionPage.id, lastBlkId, {
            type: 'callout',
            icon: '✅',
            bgColor: 'green',
            content: `Proposal "${ev.proposalTitle}" signed by ${ev.receipt.signerName} (${formatProposalMoney(
              ev.receipt.acceptedTotal,
              ev.currency || 'USD'
            )})`,
          });
          engine.addBlock(targetActionPage.id, calloutId, {
            type: 'todo',
            content: `Kickoff: ${ev.proposalTitle} (${ev.receipt.signerName})`,
            checked: false,
          });
        }
      }

      showCommandToast(
        `Synced ${events.length} signed client proposal${events.length === 1 ? '' : 's'}`
      );
      return events.length;
    } catch {
      return 0;
    }
  };

  const handleSyncClientPortalResponses = async (): Promise<number> => {
    try {
      const resp = await fetch('/api/client-portals/drain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({}),
      });
      if (!resp.ok) return 0;
      const data = await resp.json().catch(() => ({}));
      const events = Array.isArray(data?.events) ? data.events : [];
      if (events.length === 0) return 0;

      for (const ev of events) {
        const proj = engine.workspace.pages[ev.projectId];
        if (!proj || proj.isTrashed || proj.isReadOnly) continue;
        const ordered = getOrderedBlocks(proj);
        const lastBlkId = ordered.length > 0 ? ordered[ordered.length - 1].id : null;

        if (ev.item?.kind === 'approve_milestone') {
          const rawBlkId =
            typeof ev.item.milestoneId === 'string' && ev.item.milestoneId.startsWith('ms_')
              ? ev.item.milestoneId.slice(3)
              : '';
          if (rawBlkId && proj.blocks[rawBlkId] && proj.blocks[rawBlkId].type === 'todo') {
            engine.updateBlock(proj.id, rawBlkId, { checked: true });
          }
          engine.addBlock(proj.id, lastBlkId, {
            type: 'callout',
            icon: '✅',
            bgColor: 'green',
            content: `Client milestone approved by ${ev.item.authorName}: ${ev.item.milestoneTitle || 'Deliverable'}`,
          });
        } else if (ev.item) {
          const noteBlkId = engine.addBlock(proj.id, lastBlkId, {
            type: 'callout',
            icon: '💬',
            bgColor: 'blue',
            content: `Client note from ${ev.item.authorName} (${ev.item.authorEmail}): ${ev.item.message}`,
          });
          const snippet = String(ev.item.message || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 96);
          if (snippet) {
            engine.addBlock(proj.id, noteBlkId, {
              type: 'todo',
              content: `Reply to ${ev.item.authorName}: ${snippet}`,
              checked: false,
            });
          }
        }
      }

      showCommandToast(
        `Synced ${events.length} client portal update${events.length === 1 ? '' : 's'}`
      );
      return events.length;
    } catch {
      return 0;
    }
  };

  const clientSyncInFlightRef = useRef(false);
  const handleSyncAllClientActivity = async (): Promise<number> => {
    if (clientSyncInFlightRef.current) return 0;
    clientSyncInFlightRef.current = true;
    try {
      const [a, b, c, d] = await Promise.all([
        handleSyncPublicFormSubmissions(),
        handleSyncConfirmedBookings(),
        handleSyncProposalSignatures(),
        handleSyncClientPortalResponses(),
      ]);
      return a + b + c + d;
    } finally {
      clientSyncInFlightRef.current = false;
    }
  };
  const latestClientSyncRef = useRef(handleSyncAllClientActivity);
  latestClientSyncRef.current = handleSyncAllClientActivity;

  useEffect(() => {
    if (
      publicFormToken ||
      publicBookingToken ||
      publicProposalToken ||
      clientPortalToken ||
      publicSnapshotParams
    ) {
      return;
    }
    if (!authUser && !offlineBypass) return;

    const runSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void latestClientSyncRef.current();
    };
    runSync();
    window.addEventListener('focus', runSync);
    document.addEventListener('visibilitychange', runSync);
    const intervalId = window.setInterval(runSync, 20000);
    return () => {
      window.removeEventListener('focus', runSync);
      document.removeEventListener('visibilitychange', runSync);
      window.clearInterval(intervalId);
    };
  }, [
    authUser,
    clientPortalToken,
    offlineBypass,
    publicBookingToken,
    publicFormToken,
    publicProposalToken,
    publicSnapshotParams,
  ]);

  const handleApplyStartFreshPlan = (
    chosenPersonaId: WorkspacePersonaId,
    plan: StartFreshWorkspacePlan
  ) => {
    const nextPrefs = applyPersonaSelection(chosenPersonaId);
    setPersonaPrefs(nextPrefs);
    engine.startCleanSlateWorkspace();
    setProposals([]);
    setOpenCommentThreads([]);
    setUnreadMentions([]);
    setOpenAgentBlockers(0);
    setSplitPageId(null);

    const ownerName = authUser?.displayName || engine.displayName || 'Owner';
    const createdProjectByTitle = new Map<string, { id: string; icon: string }>();
    let firstProjId: string | null = null;

    for (const proj of plan.projects) {
      const projId = engine.createPage({
        title: proj.title,
        icon: proj.icon || '📁',
        pageType: 'page',
        objectType: 'project',
        mcpExposed: true,
        objectProperties: {
          status: 'On Track',
          owner: ownerName,
          outcome: proj.outcome,
          nextAction: proj.nextAction,
          blockerSummary: '',
        },
        blocks: [
          {
            type: 'callout',
            icon: proj.icon || '✨',
            bgColor: 'green',
            content: proj.outcome,
          },
          {
            type: 'heading2',
            content: 'Actionable Tasks',
          },
          ...proj.tasks.map((t) => ({
            type: 'todo' as const,
            content: t.title,
            checked: false,
          })),
        ],
      });
      engine.updatePageMeta(projId, { isPinnedProject: true });
      createdProjectByTitle.set(proj.title, { id: projId, icon: proj.icon || '📁' });
      if (!firstProjId) firstProjId = projId;
    }

    // Create a clean, ready-to-share Intake Board with plain-English fields and zero technical sample clutter
    engine.createPage({
      title: plan.intakeBoardTitle,
      icon: '📥',
      pageType: 'database',
      database: {
        id: `db_fresh_${Date.now().toString(36)}`,
        title: plan.intakeBoardTitle,
        icon: '📥',
        defaultView: 'table',
        groupByPropertyId: 'prop_status',
        hlc: '',
        properties: [
          { id: 'prop_title', name: 'Name', type: 'title', width: 250 },
          {
            id: 'prop_status',
            name: 'Status',
            type: 'status',
            options: ['New', 'In Progress', 'Needs Follow-Up', 'Completed'],
            width: 135,
          },
          {
            id: 'prop_category',
            name: 'Category',
            type: 'select',
            options: ['New Inquiry', 'Feedback', 'Partnership', 'Follow-Up'],
            width: 135,
          },
          { id: 'prop_email', name: 'Contact Email', type: 'email', width: 190 },
          { id: 'prop_due', name: 'Target Date', type: 'date', width: 125 },
        ],
        rows: {},
      },
    });

    const todayKey = formatDateKeyLocal();
    const freshBlocks: TodayScheduledBlock[] = plan.todayFocusBlocks.map((blk, index) => {
      const matched =
        createdProjectByTitle.get(blk.projectTitle) ||
        (firstProjId ? { id: firstProjId, icon: plan.projects[0]?.icon || '📁' } : null);
      return {
        id: `fresh_blk_${Date.now()}_${index}`,
        dateKey: todayKey,
        taskId: null,
        pageId: matched?.id ?? null,
        projectId: matched?.id ?? null,
        projectTitle: blk.projectTitle || plan.projects[0]?.title || 'Focus',
        projectIcon: matched?.icon || '📁',
        title: blk.title,
        startMinutes: blk.startMinutes,
        durationMinutes: blk.durationMinutes,
        priority: blk.priority,
        completed: false,
        rolledOverCount: 0,
      };
    });

    setTodayPlannerState({
      dailyCapacityMinutes: 360,
      blocksByDate: {
        [todayKey]: freshBlocks,
      },
    });

    if (firstProjId) {
      setLastActiveProjectId(firstProjId);
      setLastActiveDocId(firstProjId);
    }
    setOfflineBypass(true);
    setShowAuthScreen(false);
    setActiveView('home');
    showCommandToast('Clean workspace built with Jarvis');
  };

  if (publicFormToken) {
    return (
      <PublicIntakeFormView
        token={publicFormToken}
        onExitToWorkspace={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('publicForm');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
          setPublicFormToken(null);
          void handleSyncPublicFormSubmissions();
        }}
      />
    );
  }

  if (publicBookingToken) {
    return (
      <PublicBookingPageView
        token={publicBookingToken}
        onExitToWorkspace={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('publicBooking');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
          setPublicBookingToken(null);
          void handleSyncConfirmedBookings();
        }}
      />
    );
  }

  if (publicProposalToken) {
    return (
      <PublicProposalGuestView
        token={publicProposalToken}
        onExitToWorkspace={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('publicProposal');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
          setPublicProposalToken(null);
          void handleSyncProposalSignatures();
        }}
      />
    );
  }

  if (clientPortalToken) {
    return (
      <PublicClientPortalGuestView
        token={clientPortalToken}
        onExitToWorkspace={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('clientPortal');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
          setClientPortalToken(null);
          void handleSyncClientPortalResponses();
        }}
      />
    );
  }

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

  const handleSelectPersonaPreferences = (
    nextPersonaId: WorkspacePersonaId,
    createStarterProject = false
  ) => {
    const nextPrefs = applyPersonaSelection(nextPersonaId);
    setPersonaPrefs(nextPrefs);

    if (createStarterProject) {
      const cfg = WORKSPACE_PERSONAS[nextPersonaId] ?? WORKSPACE_PERSONAS.business;
      const starter = cfg.starterProject;
      const ownerName = authUser?.displayName || engine.displayName || 'Owner';
      const createdProjId = engine.createPage({
        title: starter.title,
        icon: starter.icon,
        pageType: 'page',
        objectType: 'project',
        mcpExposed: true,
        objectProperties: {
          status: 'On Track',
          owner: ownerName,
          outcome: starter.outcome,
          nextAction: starter.nextAction,
          blockerSummary: '',
        },
        blocks: [
          { type: 'callout', content: starter.outcome },
          { type: 'heading2', content: 'Starter Tasks' },
          ...starter.tasks.map((t) => ({
            type: 'todo' as const,
            content: t.title,
            checked: false,
          })),
        ],
      });
      engine.updatePageMeta(createdProjId, { isPinnedProject: true });
      setLastActiveProjectId(createdProjId);

      const firstTask = starter.tasks[0];
      if (firstTask) {
        const todayKey = formatDateKeyLocal();
        setTodayPlannerState((prev) =>
          scheduleTaskIntoToday(prev, todayKey, {
            taskId: null,
            pageId: createdProjId,
            projectId: createdProjId,
            projectTitle: starter.title,
            projectIcon: starter.icon,
            title: firstTask.title,
            durationMinutes: firstTask.durationMinutes,
            priority: firstTask.priority,
          })
        );
      }
    }
  };

  const handleQuickDownloadPortableBundle = () => {
    const activeWsName =
      saasWorkspaces.find((w) => w.id === activeWorkspaceId)?.name ||
      engine.workspace.workspaceName ||
      'Folio Workspace';
    const bundle = buildPortableWorkspaceExportBundle({
      workspaceId: activeWorkspaceId,
      workspaceName: activeWsName,
      pages: engine.workspace.pages,
      todayPlannerState,
      exportedBy: authUser?.displayName || engine.displayName || 'Workspace Owner',
    });
    const slug = activeWsName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug || 'folio-workspace'}-${new Date().toISOString().slice(0, 10)}.folio-portable.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showCommandToast('Downloaded zero-lock-in Portable Workspace Export (.json)');
  };

  const clearUrlAuthTokens = () => {
    setInitialMagicToken(null);
    setInitialResetToken(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('magicToken');
      url.searchParams.delete('resetToken');
      url.searchParams.delete('login');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  };

  if (!authLoaded && !offlineBypass && !sandboxActive) {
    return (
      <div
        data-testid="auth-bootstrap-shell"
        className="min-h-screen bg-[#FBFbfa] dark:bg-[#191919]"
        aria-busy="true"
      />
    );
  }

  if (authLoaded && !authUser && !offlineBypass && !sandboxActive && !showAuthScreen) {
    return (
      <>
        <PublicSaasLandingPage
          darkMode={darkMode}
          publicDemoMode={publicDemoMode}
          accountCount={accountCount}
          onLaunchSandbox={() => {
            setSandboxActive(true);
            setShowAuthScreen(false);
            if (typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              url.searchParams.set('sandbox', '1');
              window.history.replaceState(null, '', url.pathname + url.search + url.hash);
            }
          }}
          onLaunchImporterInSandbox={() => {
            setSandboxActive(true);
            setShowAuthScreen(false);
            setImportInitialTab('switchers');
            setImportOpen(true);
          }}
          onOpenTrustCenter={() => setTrustCenterOpen(true)}
          onOpenAuth={(mode, selectedPlan, cadence) => {
            setAuthInitialMode(mode);
            setPendingPlanSelection(
              selectedPlan ? { tier: selectedPlan, cadence: cadence || 'annual' } : null
            );
            setShowAuthScreen(true);
          }}
        />
        <PublicTrustCenterModal
          isOpen={trustCenterOpen}
          onClose={() => setTrustCenterOpen(false)}
          onDownloadPortableExport={handleQuickDownloadPortableBundle}
          workspacePageCount={
            Object.values(engine.workspace.pages).filter((p) => !p.isTrashed).length
          }
        />
      </>
    );
  }

  if (authLoaded && showAuthScreen) {
    return (
      <>
        <AuthScreen
          initialMode={
            initialMagicToken || initialResetToken
              ? 'login'
              : authInitialMode || (accountCount === 0 ? 'register' : 'login')
          }
          accountCount={accountCount}
          darkMode={darkMode}
          selectedPersonaId={personaPrefs.personaId}
          onSelectPersona={handleSelectPersonaPreferences}
          onBackToLanding={() => {
            clearUrlAuthTokens();
            setShowAuthScreen(false);
            setSandboxActive(false);
          }}
          onLaunchSandbox={() => {
            clearUrlAuthTokens();
            setShowAuthScreen(false);
            setSandboxActive(true);
          }}
          initialMagicToken={initialMagicToken}
          initialResetToken={initialResetToken}
          pendingPlanLabel={
            pendingPlanSelection
              ? SAAS_PLAN_DEFINITIONS[pendingPlanSelection.tier]?.name ?? null
              : null
          }
          onClearUrlTokens={clearUrlAuthTokens}
          onStartFreshWithJarvis={(pid) => {
            setPersonaPrefs(applyPersonaSelection(pid));
            setStartFreshModalOpen(true);
          }}
          onAuthenticated={(user, token) => {
            setAuthUser(user);
            setAuthToken(token);
            setAccountCount((c) => Math.max(c, 1));
            setShowAuthScreen(false);
            setSandboxActive(false);
            setOfflineBypass(false);
            engine.setDisplayName(user.displayName);
            showCommandToast(`Signed in as ${user.displayName}`);
            if (pendingPlanSelection && pendingPlanSelection.tier !== 'free_trial') {
              setWorkspaceAdminModal({ open: true, tab: 'billing' });
            }
          }}
          onContinueOffline={() => {
            setOfflineBypass(true);
            setShowAuthScreen(false);
          }}
        />
        <StartFreshJarvisModal
          isOpen={startFreshModalOpen}
          initialPersonaId={personaPrefs.personaId}
          authToken={authToken}
          onClose={() => setStartFreshModalOpen(false)}
          onApplyPlan={handleApplyStartFreshPlan}
        />
      </>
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

  const arrangePageAsEdgelessMindMap = (
    targetPage: NotionPage,
    direction: MindMapDirection = 'LR'
  ) => {
    if (targetPage.isReadOnly) {
      showCommandToast(`"${targetPage.title}" is locked in read-only mode`);
      return;
    }

    if (targetPage.pageType === 'database' && targetPage.database) {
      const orderedRows = getOrderedRows(targetPage.database);
      const currentBoxes: Record<string, SpatialBox> = {};
      for (const row of orderedRows) {
        if (row.canvas) currentBoxes[row.id] = row.canvas;
      }
      const edges = inferDatabaseMindMapEdges(
        orderedRows,
        targetPage.database.properties,
        targetPage.canvasEdges ?? []
      );
      const boxes = computeMindMapTreeLayout(
        orderedRows.map((r) => r.id),
        edges,
        currentBoxes,
        { direction, applyPillStyle: true }
      );
      engine.batchUpdateRowsSpatial(targetPage.id, boxes);
      engine.setCanvasEdges(targetPage.id, edges);
      engine.setPageCanvasMode(targetPage.id, 'canvas');
      navigateToPage(targetPage.id);
      showCommandToast(
        `Arranged "${targetPage.title}" as ${direction === 'TB' ? 'Top-Down' : 'Horizontal'} Edgeless Mind Map`
      );
      return;
    }

    const orderedBlocks = getOrderedBlocks(targetPage).filter(
      (b) => !b.deleted && b.type !== 'divider'
    );
    const currentBoxes: Record<string, SpatialBox> = {};
    for (const blk of orderedBlocks) {
      if (blk.canvas) currentBoxes[blk.id] = blk.canvas;
    }
    const edges = inferBlockMindMapEdges(orderedBlocks, targetPage.canvasEdges ?? []);
    const boxes = computeMindMapTreeLayout(
      orderedBlocks.map((b) => b.id),
      edges,
      currentBoxes,
      { direction, applyPillStyle: true }
    );
    engine.batchUpdateBlocksSpatial(targetPage.id, boxes);
    engine.setCanvasEdges(targetPage.id, edges);
    engine.setPageCanvasMode(targetPage.id, 'canvas');
    navigateToPage(targetPage.id);
    showCommandToast(
      `Arranged "${targetPage.title}" as ${direction === 'TB' ? 'Top-Down' : 'Horizontal'} Edgeless Mind Map`
    );
  };

  const handlePromoteMirroredDocToEdgelessPage = (
    doc: GitHubMirroredDocRecord,
    direction: MindMapDirection = 'LR'
  ) => {
    const compiled = compileMarkdownToMindMapGraph(
      doc.rawMarkdown || doc.formattedMarkdown,
      {
        direction,
        fallbackTitle: doc.title,
        idPrefix: `gh_edgeless_${Date.now().toString(36)}`,
      }
    );
    if (!compiled.ok) {
      showCommandToast(compiled.error);
      return;
    }

    const createdId = engine.createPage({
      title: `${doc.title}`,
      icon: doc.docKind === 'overview' ? '📦' : '🧠',
      pageType: 'page',
      tags: ['github-mirror', 'mindmap', doc.repoFullName.replace('/', '-').toLowerCase()],
      canvasMode: 'canvas',
      canvasEdges: compiled.edges,
      blocks: compiled.blocks,
    });
    navigateToPage(createdId);
    showCommandToast(`Opened "${doc.title}" in Edgeless Mind Map (${compiled.nodes.length} nodes)`);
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
      case 'edgeless': {
        if (!activePage) return;
        const nextMode = activePage.canvasMode === 'canvas' ? 'document' : 'canvas';
        engine.setPageCanvasMode(activePage.id, nextMode);
        setActiveView('page');
        showCommandToast(
          nextMode === 'canvas'
            ? `Switched "${activePage.title}" to Edgeless Canvas`
            : `Switched "${activePage.title}" to Document view`
        );
        return;
      }
      case 'mindmap': {
        if (!activePage) return;
        arrangePageAsEdgelessMindMap(activePage, 'LR');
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
        navigateToView('knowledge-graph');
        return;
      }
      case 'github': {
        navigateToView('github-hub');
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

  const handleTogglePageCompactionImmune = async (targetPage: NotionPage) => {
    const nextImmune = !targetPage.compactionImmune;
    engine.updatePageMeta(targetPage.id, { compactionImmune: nextImmune });
    try {
      await fetch(`/api/compactor/pages/${encodeURIComponent(targetPage.id)}/immunity`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ compactionImmune: nextImmune }),
      });
    } catch {
      // Local state already persisted in encrypted CRDT workspace
    }
    showCommandToast(
      nextImmune
        ? `Keep Full enabled on "${targetPage.title}" — skipped by auto-compactor`
        : `Auto-compaction re-enabled for "${targetPage.title}"`
    );
  };

  const handleRestoreColdArchiveById = async (archiveId: string) => {
    try {
      const resp = await fetch(
        `/api/compactor/archives/${encodeURIComponent(archiveId)}/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actorName: effectiveViewerName || 'Owner' }),
        }
      );
      const body = await resp.json().catch(() => ({}));
      const result = body?.result ?? body;
      if (!resp.ok || !result?.ok) {
        showCommandToast(body?.error || 'Could not restore archived snapshot');
        return;
      }
      await engine.forceSyncNow();
      setGlobalArchiveInspectorId(null);
      if (
        result.sourceKind === 'page' &&
        result.restoredMarkdown &&
        engine.workspace.pages[result.sourceId]
      ) {
        engine.replacePageBlocksFromMarkdown(result.sourceId, String(result.restoredMarkdown));
        engine.updatePageMeta(result.sourceId, { compactedMeta: null });
      }
      showCommandToast(
        `Restored full verbatim page (${Number(result.restoredChars || 0).toLocaleString()} chars)`
      );
    } catch {
      showCommandToast('Failed to reach Cold Archive restore endpoint');
    }
  };

  const handleSweepCompletedTodosOnPage = async (targetPage: NotionPage) => {
    const ordered = getOrderedBlocks(targetPage);
    const completedBlocks = ordered.filter((b) => b.type === 'todo' && Boolean(b.checked));
    if (completedBlocks.length === 0) {
      showCommandToast('No checked [x] tasks to sweep on this page');
      return;
    }

    if (targetPage.mcpExposed) {
      try {
        await engine.forceSyncNow();
        const resp = await fetch(
          `/api/compactor/pages/${encodeURIComponent(targetPage.id)}/compact`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              triggerReason: 'completed_tasks',
              actorName: effectiveViewerName || 'Owner',
            }),
          }
        );
        const data = await resp.json().catch(() => ({}));
        const result = data?.result ?? data;
        if (resp.ok && result?.ok && result?.digestMarkdown) {
          await engine.forceSyncNow();
          engine.replacePageBlocksFromMarkdown(targetPage.id, String(result.digestMarkdown));
          engine.updatePageMeta(targetPage.id, {
            compactedMeta: {
              archiveId: String(result.archiveId),
              originalChars: Number(result.originalChars || 0),
              digestChars: Number(result.digestChars || String(result.digestMarkdown).length),
              triggerReason: String(result.triggerReason || 'completed_tasks'),
              isShelvedFromSearch: Boolean(result.isColdArchived),
              compactedAt: new Date().toISOString(),
              sweptTodoCount: completedBlocks.length,
            },
          });
          showCommandToast(
            `Swept ${completedBlocks.length} completed task${
              completedBlocks.length === 1 ? '' : 's'
            } into Cold Archive (${result.archiveId})`
          );
          return;
        }
      } catch {
        // Fall through to local non-destructive toggle rollup
      }
    }

    // Local private-page fallback: roll completed [x] tasks into a collapsed archive toggle block
    const stamp = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const rollupLines = completedBlocks.map((b) => `• [x] ${b.content}`).join('\n');
    const keptAnchor = ordered.find((b) => !(b.type === 'todo' && b.checked));
    engine.batchDeleteBlocks(
      targetPage.id,
      completedBlocks.map((b) => b.id)
    );
    engine.addBlock(targetPage.id, keptAnchor?.id ?? null, {
      type: 'toggle',
      collapsed: true,
      content: `Completed Tasks Archive (${completedBlocks.length} swept ${stamp})\n${rollupLines}`,
    });
    showCommandToast(
      `Rolled up ${completedBlocks.length} completed task${completedBlocks.length === 1 ? '' : 's'} into collapsed archive toggle`
    );
  };

  const resolveConsentedPageTarget = (
    pageId?: string,
    titleQuery?: string,
    includeTrashed = false
  ): NotionPage | null => {
    if (pageId && engine.workspace.pages[pageId]) {
      const direct = engine.workspace.pages[pageId];
      if (direct.mcpExposed !== false && (includeTrashed || !direct.isTrashed)) {
        return direct;
      }
      return null;
    }
    const needle = (titleQuery || '').trim().toLowerCase();
    if (needle) {
      const match = Object.values(engine.workspace.pages).find(
        (p) =>
          p.mcpExposed !== false &&
          (includeTrashed || !p.isTrashed) &&
          p.title.toLowerCase().includes(needle)
      );
      if (match) return match;
    }
    if (activePage && activePage.mcpExposed !== false && (includeTrashed || !activePage.isTrashed)) {
      return activePage;
    }
    return null;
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
          const targetPage = resolveConsentedPageTarget(action.pageId, action.title);
          if (targetPage) {
            navigateToPage(
              targetPage.id,
              targetPage.objectType === 'project' ? targetPage.id : undefined
            );
            showCommandToast(`Opened "${targetPage.title}"`);
          }
          break;
        }
        case 'navigate_view': {
          if (action.view) {
            if (action.view === 'library') {
              setLibraryInitialTab('recents');
            }
            navigateToView(action.view as AppViewId);
            showCommandToast(`Switched to ${action.view}`);
          }
          break;
        }
        case 'set_ui_preferences': {
          const changes: string[] = [];
          if (action.theme === 'day' && darkMode) {
            handleToggleDarkMode();
            changes.push('Daytime');
          } else if (action.theme === 'night' && !darkMode) {
            handleToggleDarkMode();
            changes.push('Nighttime');
          } else if (action.theme === 'toggle') {
            handleToggleDarkMode();
            changes.push(darkMode ? 'Daytime' : 'Nighttime');
          }

          if (action.aeroGlass === 'on' && !aeroGlassMode) {
            handleToggleAeroGlass();
            changes.push('Aero Glass on');
          } else if (action.aeroGlass === 'off' && aeroGlassMode) {
            handleToggleAeroGlass();
            changes.push('Solid panels');
          } else if (action.aeroGlass === 'toggle') {
            handleToggleAeroGlass();
            changes.push(aeroGlassMode ? 'Solid panels' : 'Aero Glass on');
          }

          if (action.sidebar === 'open') {
            setSidebarOpen(true);
            changes.push('Sidebar open');
          } else if (action.sidebar === 'collapsed') {
            setSidebarOpen(false);
            changes.push('Sidebar collapsed');
          } else if (action.sidebar === 'toggle') {
            setSidebarOpen((v) => !v);
            changes.push('Sidebar toggled');
          }

          if (action.editorMode === 'blocks' || action.editorMode === 'markdown') {
            setEditorMode(action.editorMode);
            changes.push(`Editor: ${action.editorMode}`);
          }

          if (
            typeof action.fullWidth === 'boolean' &&
            activePage &&
            !activePage.isReadOnly &&
            activePage.mcpExposed !== false
          ) {
            engine.updatePageMeta(activePage.id, {
              style: { ...activePage.style, fullWidth: action.fullWidth },
            });
            changes.push(action.fullWidth ? 'Full width' : 'Standard width');
          }

          if (action.splitPeek === 'close') {
            setSplitPageId(null);
            changes.push('Closed split peek');
          } else if (action.splitPeek === 'open') {
            const candidateSplitId = action.splitPageId || lastActiveDocId;
            const splitTarget = candidateSplitId ? engine.workspace.pages[candidateSplitId] : null;
            if (splitTarget && !splitTarget.isTrashed && splitTarget.mcpExposed !== false) {
              setSplitPageId(splitTarget.id);
              changes.push(`Split peek: ${splitTarget.title}`);
            }
          }

          if (changes.length > 0) {
            showCommandToast(`Updated UI: ${changes.join(' · ')}`);
          }
          break;
        }
        case 'open_workspace_modal': {
          if (action.modal === 'search') {
            setSearchModalMode('search');
            setSearchInitialTag(null);
            setSearchOpen(true);
          } else if (action.modal === 'help') {
            setSearchModalMode('help');
            setSearchInitialTag(null);
            setSearchOpen(true);
          } else if (action.modal === 'quick-capture') {
            setCaptureOpen(true);
          } else if (action.modal === 'quick-issue') {
            setQuickIssueOpen(true);
          } else if (action.modal === 'web-clipper') {
            setWebClipperOpen(true);
          } else if (action.modal === 'templates') {
            setTemplatesOpen(true);
          } else if (action.modal === 'import') {
            setImportOpen(true);
          } else if (action.modal === 'history') {
            setHistoryOpen(true);
          } else if (action.modal === 'comments') {
            setCommentsDrawer({ open: true, blockId: null, quote: '' });
          } else if (action.modal === 'updates') {
            setUpdatesDrawerOpen(true);
          }
          if (action.modal) {
            showCommandToast(`Opened ${action.modal}`);
          }
          break;
        }
        case 'create_project': {
          const title = (action.title || 'New Active Project').trim();
          const parsedBlocks = action.initialMarkdown
            ? markdownToBlocks(action.initialMarkdown, () => `${Date.now()}`).map(
                ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
              )
            : [
                { type: 'heading2' as const, content: 'Project Context & Working Docs' },
                {
                  type: 'paragraph' as const,
                  content:
                    action.outcome ||
                    'Define the measurable outcome, key milestones, and working documents.',
                },
                ...(action.nextAction
                  ? [{ type: 'todo' as const, content: action.nextAction, checked: false }]
                  : []),
              ];
          const createdId = engine.createPage({
            title,
            icon: action.icon || '🚀',
            pageType: 'page',
            objectType: 'project',
            objectProperties: {
              status: action.status || 'On Track',
              owner: action.owner || effectiveViewerName,
              outcome:
                action.outcome || 'Define the one-sentence measurable project outcome.',
              nextAction:
                action.nextAction || 'Capture the first concrete deliverable or milestone check.',
            },
            blocks: parsedBlocks,
            mcpExposed: true,
          });
          navigateToPage(createdId, createdId);
          showCommandToast(`Created project "${title}"`);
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
            icon: action.icon || (action.pageType === 'database' ? '🗃️' : '📄'),
            blocks: parsedBlocks,
            mcpExposed: true,
          });
          navigateToPage(createdId);
          showCommandToast(`Created "${title}"`);
          break;
        }
        case 'update_page_properties': {
          const targetPage = resolveConsentedPageTarget(
            action.pageId,
            action.title,
            Boolean(action.restoreFromTrash)
          );
          if (targetPage && !targetPage.isReadOnly) {
            if (action.moveToTrash) {
              engine.trashPage(targetPage.id);
              showCommandToast(`Moved "${targetPage.title}" to Trash`);
              break;
            }
            if (action.restoreFromTrash && targetPage.isTrashed) {
              engine.restorePage(targetPage.id);
              navigateToPage(targetPage.id);
              showCommandToast(`Restored "${targetPage.title}"`);
              break;
            }
            const nextObjProps: Record<string, PropertyValue> = {
              ...(targetPage.objectProperties ?? {}),
            };
            let hasObjPropChange = false;
            if (typeof action.status === 'string') {
              nextObjProps.status = action.status;
              hasObjPropChange = true;
            }
            if (typeof action.owner === 'string') {
              nextObjProps.owner = action.owner;
              hasObjPropChange = true;
            }
            if (typeof action.outcome === 'string') {
              nextObjProps.outcome = action.outcome;
              hasObjPropChange = true;
            }
            if (typeof action.nextAction === 'string') {
              nextObjProps.nextAction = action.nextAction;
              hasObjPropChange = true;
            }
            engine.updatePageMeta(targetPage.id, {
              ...(action.title && action.pageId ? { title: action.title } : {}),
              ...(action.icon ? { icon: action.icon } : {}),
              ...(typeof action.favorite === 'boolean' ? { isFavorite: action.favorite } : {}),
              ...(hasObjPropChange ? { objectProperties: nextObjProps } : {}),
            });
            showCommandToast(`Updated "${targetPage.title}"`);
          }
          break;
        }
        case 'append_block': {
          const targetPage = resolveConsentedPageTarget(action.pageId, action.title);
          if (targetPage && !targetPage.isReadOnly && (action.content || action.blockType === 'divider')) {
            const ordered = getOrderedBlocks(targetPage);
            const lastBlockId = ordered.length > 0 ? ordered[ordered.length - 1].id : null;
            const blockTypeMap: Record<string, BlockType> = {
              paragraph: 'paragraph',
              todo: 'todo',
              h1: 'heading1',
              h2: 'heading2',
              h3: 'heading3',
              bullet: 'bulleted_list',
              numbered: 'numbered_list',
              quote: 'quote',
              callout: 'callout',
              code: 'code',
              divider: 'divider',
            };
            const mappedType: BlockType =
              (action.blockType && blockTypeMap[action.blockType]) || 'paragraph';
            engine.addBlock(targetPage.id, lastBlockId, {
              type: mappedType,
              content: mappedType === 'divider' ? '' : action.content || '',
              checked: mappedType === 'todo' ? false : undefined,
            });
            navigateToPage(targetPage.id);
            showCommandToast(`Added ${mappedType} to "${targetPage.title}"`);
          }
          break;
        }
        case 'toggle_todo_item': {
          const query = (action.todoQuery || '').trim().toLowerCase();
          if (!query) break;
          const preferredPage = resolveConsentedPageTarget(action.pageId, action.title);
          const candidatePages = preferredPage
            ? [
                preferredPage,
                ...Object.values(engine.workspace.pages).filter(
                  (p) => !p.isTrashed && p.mcpExposed !== false && p.id !== preferredPage.id
                ),
              ]
            : Object.values(engine.workspace.pages).filter(
                (p) => !p.isTrashed && p.mcpExposed !== false
              );
          let matched = false;
          for (const page of candidatePages) {
            if (page.isReadOnly) continue;
            const ordered = getOrderedBlocks(page);
            const todoBlk = ordered.find(
              (b) => b.type === 'todo' && b.content.toLowerCase().includes(query)
            );
            if (todoBlk) {
              const nextChecked =
                typeof action.checked === 'boolean' ? action.checked : !todoBlk.checked;
              engine.updateBlock(page.id, todoBlk.id, { checked: nextChecked });
              navigateToPage(page.id);
              showCommandToast(
                `${nextChecked ? 'Completed' : 'Reopened'} "${todoBlk.content.slice(0, 48)}"`
              );
              matched = true;
              break;
            }
          }
          if (!matched) {
            showCommandToast(`No matching to-do found for "${action.todoQuery}"`);
          }
          break;
        }
        case 'add_database_row': {
          const candidateId =
            (action.pageId &&
            engine.workspace.pages[action.pageId]?.database &&
            engine.workspace.pages[action.pageId]?.mcpExposed !== false
              ? action.pageId
              : activePage?.database && activePage.mcpExposed !== false
                ? activePage.id
                : Object.values(engine.workspace.pages).find(
                    (p) => !p.isTrashed && p.mcpExposed !== false && p.database
                  )?.id) ?? null;
          if (candidateId) {
            const dbPage = engine.workspace.pages[candidateId];
            const db = dbPage?.database;
            if (db && !dbPage.isReadOnly) {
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
        case 'update_database_row': {
          const rowNeedle = (action.rowQuery || '').trim().toLowerCase();
          if (!rowNeedle) break;
          const dbPages =
            action.pageId &&
            engine.workspace.pages[action.pageId]?.database &&
            engine.workspace.pages[action.pageId]?.mcpExposed !== false
              ? [engine.workspace.pages[action.pageId]]
              : Object.values(engine.workspace.pages).filter(
                  (p) => !p.isTrashed && p.mcpExposed !== false && !p.isReadOnly && Boolean(p.database)
                );
          for (const dbPage of dbPages) {
            const db = dbPage.database;
            if (!db) continue;
            const titleProp = db.properties.find(
              (prop: DatabaseProperty) => prop.type === 'title'
            );
            const statusProp = db.properties.find(
              (prop: DatabaseProperty) => prop.type === 'status' || prop.type === 'select'
            );
            if (!titleProp) continue;
            const rowMatch = Object.values(db.rows).find((r) => {
              if (r.deleted) return false;
              const rowTitle = String(r.properties[titleProp.id] ?? '').toLowerCase();
              return rowTitle.includes(rowNeedle);
            });
            if (rowMatch) {
              if (action.title) {
                engine.updateDatabaseRow(dbPage.id, rowMatch.id, titleProp.id, action.title);
              }
              if (action.status && statusProp) {
                engine.updateDatabaseRow(dbPage.id, rowMatch.id, statusProp.id, action.status);
              }
              setInboxRefreshTick((t) => t + 1);
              navigateToPage(dbPage.id);
              showCommandToast(`Updated database row in "${dbPage.title}"`);
              break;
            }
          }
          break;
        }
        case 'switch_database_view': {
          const targetPage =
            (action.pageId &&
            engine.workspace.pages[action.pageId] &&
            engine.workspace.pages[action.pageId].mcpExposed !== false
              ? engine.workspace.pages[action.pageId]
              : activePage && activePage.mcpExposed !== false
                ? activePage
                : Object.values(engine.workspace.pages).find(
                    (p) => !p.isTrashed && p.mcpExposed !== false && p.database
                  )) ?? null;
          if (targetPage && typeof action.canvasMode === 'boolean' && !targetPage.isReadOnly) {
            engine.setPageCanvasMode(targetPage.id, action.canvasMode ? 'canvas' : 'document');
            navigateToPage(targetPage.id);
            showCommandToast(
              action.canvasMode ? 'Switched page to Spatial Canvas' : 'Switched page to Document mode'
            );
          }
          if (targetPage?.database && action.layout && !targetPage.isReadOnly) {
            const db = targetPage.database;
            const nextLayout = action.layout as DatabaseViewType;
            const updatedSavedViews = db.savedViews?.map((sv) =>
              sv.id === db.activeViewId ? { ...sv, layout: nextLayout } : sv
            );
            engine.updateDatabaseMeta(targetPage.id, {
              defaultView: nextLayout,
              ...(updatedSavedViews ? { savedViews: updatedSavedViews } : {}),
            });
            navigateToPage(targetPage.id);
            showCommandToast(`Switched database view to ${nextLayout}`);
          }
          break;
        }
        case 'quick_capture': {
          if (action.content && action.content.trim()) {
            engine.quickCaptureToInbox(
              action.content.trim(),
              action.captureMode ?? 'note',
              action.destination ?? 'inbox'
            );
            showCommandToast('Captured to Inbox');
          }
          break;
        }
        case 'dispatch_agent_handoff': {
          if (action.handoffTitle && action.handoffBody) {
            const title = action.handoffTitle;
            const bodyMarkdown = action.handoffBody;
            const priority = action.priority ?? 'medium';
            void (async () => {
              try {
                const chRes = await fetch('/api/agents/channels');
                const chJson = chRes.ok ? await chRes.json() : null;
                const channelId = chJson?.channels?.[0]?.id || 'ch_engineering';
                await fetch('/api/agents/threads', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    channelId,
                    title: title.slice(0, 160),
                    kind: 'handoff',
                    priority,
                    fromAgent: jarvisRuntime.persona.agentName || 'Jarvis',
                    toAgent: 'codex-swe',
                    senderProvider: 'gemini',
                    filePaths: [],
                    bodyMarkdown,
                  }),
                });
                showCommandToast(`Dispatched "${title.slice(0, 40)}" to Agent Board`);
              } catch {
                showCommandToast('Could not reach Agent Board');
              }
            })();
          }
          break;
        }
        case 'undo_redo_workspace': {
          if (action.direction === 'redo') {
            if (engine.redo()) showCommandToast('Redid workspace edit');
          } else if (engine.undo()) {
            showCommandToast('Undid last workspace edit');
          }
          break;
        }
        case 'schedule_today_block': {
          const blockTitle = (action.title || '').trim();
          if (!blockTitle) break;
          const todayKey = formatDateKeyLocal();
          const busyRanges = extractCalendarBusyRangesForDate(workspaceCalendarEvents, todayKey);
          const matchedTask = extractActionableWorkspaceTasks(engine.workspace.pages).find(
            (t) =>
              !t.completed &&
              ((action.pageId && t.pageId === action.pageId) ||
                t.title.toLowerCase().includes(blockTitle.toLowerCase()))
          );
          const preferredStart =
            typeof action.startHour === 'number'
              ? Math.round(action.startHour * 60)
              : 9 * 60;
          setTodayPlannerState((prev) =>
            scheduleTaskIntoToday(prev, todayKey, {
              taskId: matchedTask?.id ?? null,
              pageId: matchedTask?.pageId ?? action.pageId ?? null,
              blockId: matchedTask?.blockId,
              rowId: matchedTask?.rowId,
              statusPropId: matchedTask?.statusPropId,
              doneStatusValue: matchedTask?.doneStatusValue,
              projectId: matchedTask?.projectId ?? lastActiveProjectId,
              projectTitle:
                matchedTask?.projectTitle ??
                (lastActiveProjectId && engine.workspace.pages[lastActiveProjectId]?.title) ??
                'Workspace',
              projectIcon:
                matchedTask?.projectIcon ??
                (lastActiveProjectId && engine.workspace.pages[lastActiveProjectId]?.icon) ??
                '📁',
              title: matchedTask?.title ?? blockTitle,
              durationMinutes: action.durationMinutes ?? 60,
              preferredStartMinutes: preferredStart,
              priority: action.priority ?? matchedTask?.priority ?? 'medium',
              calendarBusyRanges: busyRanges,
            })
          );
          navigateToView('home');
          showCommandToast(`Scheduled "${(matchedTask?.title ?? blockTitle).slice(0, 42)}" on Today`);
          break;
        }
        case 'complete_today_block': {
          const query = (action.title || action.todoQuery || '').trim().toLowerCase();
          if (!query) break;
          const todayKey = formatDateKeyLocal();
          const todayBlocks = todayPlannerState.blocksByDate[todayKey] ?? [];
          const nextChecked = action.checked !== false;
          const targetBlk =
            todayBlocks.find(
              (b) => b.completed !== nextChecked && b.title.toLowerCase().includes(query)
            ) ?? todayBlocks.find((b) => b.title.toLowerCase().includes(query));
          if (targetBlk) {
            handleToggleTodayBlockComplete(targetBlk, nextChecked);
          }
          break;
        }
        case 'build_mind_map': {
          const dir: MindMapDirection = action.mindMapDirection === 'TB' ? 'TB' : 'LR';
          if (action.outlineMarkdown && action.outlineMarkdown.trim()) {
            const compiled = compileMarkdownToMindMapGraph(action.outlineMarkdown, {
              direction: dir,
              fallbackTitle: action.title,
              idPrefix: `jarvis_mm_${Date.now().toString(36)}`,
            });
            if (compiled.ok) {
              const newTitle =
                action.title?.trim() ||
                compiled.nodes[0]?.text ||
                'Edgeless Architecture Mind Map';
              const createdId = engine.createPage({
                title: newTitle,
                icon: '🧠',
                pageType: 'page',
                mcpExposed: true,
                tags: ['mindmap'],
                canvasMode: 'canvas',
                canvasEdges: compiled.edges,
                blocks: compiled.blocks,
              });
              navigateToPage(createdId);
              showCommandToast(`Built ${compiled.nodes.length}-node Edgeless Mind Map "${newTitle}"`);
              break;
            }
          }

          const queryLower = (action.pageQuery || action.title || '').trim().toLowerCase();
          const targetPage =
            (action.pageId &&
            engine.workspace.pages[action.pageId] &&
            engine.workspace.pages[action.pageId].mcpExposed !== false
              ? engine.workspace.pages[action.pageId]
              : queryLower && queryLower !== 'active'
                ? Object.values(engine.workspace.pages).find(
                    (p) =>
                      !p.isTrashed &&
                      p.mcpExposed !== false &&
                      p.title.toLowerCase().includes(queryLower)
                  )
                : activePage && activePage.mcpExposed !== false
                  ? activePage
                  : null) ?? null;

          if (targetPage) {
            arrangePageAsEdgelessMindMap(targetPage, dir);
          } else if (action.title) {
            const fallbackOutline = `# ${action.title}\n## Scope & Architecture\n- Core components\n## Next Actions\n- [ ] Verify end-to-end state`;
            const compiled = compileMarkdownToMindMapGraph(fallbackOutline, {
              direction: dir,
              idPrefix: `jarvis_mm_${Date.now().toString(36)}`,
            });
            if (compiled.ok) {
              const createdId = engine.createPage({
                title: action.title,
                icon: '🧠',
                pageType: 'page',
                mcpExposed: true,
                tags: ['mindmap'],
                canvasMode: 'canvas',
                canvasEdges: compiled.edges,
                blocks: compiled.blocks,
              });
              navigateToPage(createdId);
              showCommandToast(`Created Edgeless Mind Map "${action.title}"`);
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
      (authUser?.displayName || effectiveViewerName || 'Owner');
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

  const handleSaveSynthesizedMeeting = (payload: {
    synthesis: MeetingSynthesisResult;
    roughNotes: string;
    transcript: string;
    projectId: string | null;
    selectedActions: MeetingActionItemDraft[];
    scheduleSelectedIntoToday: boolean;
  }) => {
    const todayKey = formatDateKeyLocal();
    const targetProject =
      payload.projectId && engine.workspace.pages[payload.projectId]
        ? engine.workspace.pages[payload.projectId]
        : null;
    const compiledBlocks = buildMeetingNoteBlocksFromSynthesis(
      payload.synthesis,
      payload.roughNotes,
      payload.transcript
    );
    const attendeeStr = authUser?.displayName || effectiveViewerName || 'Owner';

    const createdMeetingId = engine.createPage({
      title: payload.synthesis.title,
      icon: '🎙️',
      parentId: targetProject?.id ?? null,
      pageType: 'page',
      objectType: 'meeting',
      mcpExposed: true,
      objectProperties: {
        date: todayKey,
        meeting_date: todayKey,
        attendees: attendeeStr,
        project_ref: targetProject?.title || 'Folio Workspace',
      },
      blocks: compiledBlocks,
    });

    if (targetProject && !targetProject.isReadOnly) {
      const ordered = getOrderedBlocks(targetProject);
      const afterId = ordered.length > 0 ? ordered[ordered.length - 1].id : null;
      const actionSummary =
        payload.selectedActions.length > 0
          ? ` — ${payload.selectedActions.length} follow-up task${payload.selectedActions.length === 1 ? '' : 's'} tracked`
          : '';
      engine.addBlock(targetProject.id, afterId, {
        type: 'bulleted_list',
        content: `🎙️ [[${payload.synthesis.title}]] (${todayKey})${actionSummary}`,
      });
    }

    if (payload.scheduleSelectedIntoToday && payload.selectedActions.length > 0) {
      const busyRanges = extractCalendarBusyRangesForDate(workspaceCalendarEvents, todayKey);
      setTodayPlannerState((prev) => {
        let next = prev;
        for (const act of payload.selectedActions) {
          const linkedMeetingBlk = compiledBlocks.find((b) => b.actionItemId === act.id);
          const linkedBlockId = linkedMeetingBlk?.id;
          next = scheduleTaskIntoToday(next, todayKey, {
            taskId: linkedBlockId ? `todo_${createdMeetingId}_${linkedBlockId}` : null,
            pageId: createdMeetingId,
            blockId: linkedBlockId,
            projectId: targetProject?.id ?? lastActiveProjectId,
            projectTitle: targetProject?.title || 'Meeting Follow-Ups',
            projectIcon: targetProject?.icon || '🎙️',
            title: act.title,
            durationMinutes: act.durationMinutes,
            priority: act.priority,
            calendarBusyRanges: busyRanges,
          });
        }
        return next;
      });
    }

    navigateToPage(createdMeetingId, targetProject?.id ?? undefined);
    const taskSuffix =
      payload.selectedActions.length > 0
        ? ` & ${payload.selectedActions.length} follow-up task${payload.selectedActions.length === 1 ? '' : 's'}`
        : '';
    showCommandToast(`Saved "${payload.synthesis.title.slice(0, 38)}"${taskSuffix}`);
  };

  const effectiveViewerName = isPublicSandboxSession
    ? 'Guest'
    : authUser?.displayName ||
      (engine.displayName && !engine.displayName.startsWith('Author ')
        ? engine.displayName
        : 'Owner');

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

  const handleScheduleTaskIntoToday = (
    task: WorkspaceActionableTask,
    durationMinutes: number,
    targetDateKey: string = formatDateKeyLocal()
  ) => {
    const busyRanges = extractCalendarBusyRangesForDate(workspaceCalendarEvents, targetDateKey);
    setTodayPlannerState((prev) =>
      scheduleTaskIntoToday(prev, targetDateKey, {
        taskId: task.id,
        pageId: task.pageId,
        blockId: task.blockId,
        rowId: task.rowId,
        statusPropId: task.statusPropId,
        doneStatusValue: task.doneStatusValue,
        projectId: task.projectId,
        projectTitle: task.projectTitle,
        projectIcon: task.projectIcon,
        title: task.title,
        durationMinutes,
        priority: task.priority,
        calendarBusyRanges: busyRanges,
      })
    );
    showCommandToast(`Scheduled "${task.title.slice(0, 42)}" (${durationMinutes}m)`);
  };

  const handleAddCustomTodayBlock = (
    title: string,
    durationMinutes: number,
    targetDateKey: string = formatDateKeyLocal()
  ) => {
    const busyRanges = extractCalendarBusyRangesForDate(workspaceCalendarEvents, targetDateKey);
    const activeProj =
      (lastActiveProjectId && engine.workspace.pages[lastActiveProjectId]) || null;
    setTodayPlannerState((prev) =>
      scheduleTaskIntoToday(prev, targetDateKey, {
        taskId: null,
        pageId: activeProj?.id ?? null,
        projectId: activeProj?.id ?? null,
        projectTitle: activeProj?.title || 'Focus Block',
        projectIcon: activeProj?.icon || '⏱️',
        title,
        durationMinutes,
        priority: 'medium',
        calendarBusyRanges: busyRanges,
      })
    );
    showCommandToast(`Blocked ${durationMinutes}m for "${title.slice(0, 42)}"`);
  };

  const handleReorderTodayBlock = (
    dateKey: string,
    blockId: string,
    targetIndex: number
  ) => {
    const busyRanges = extractCalendarBusyRangesForDate(workspaceCalendarEvents, dateKey);
    setTodayPlannerState((prev) =>
      reorderScheduledBlocksWithCascade(prev, dateKey, blockId, targetIndex, busyRanges)
    );
  };

  const handleDropTaskIntoTodayAtIndex = (
    dateKey: string,
    task: WorkspaceActionableTask,
    targetIndex: number,
    durationMinutes = 60
  ) => {
    const busyRanges = extractCalendarBusyRangesForDate(workspaceCalendarEvents, dateKey);
    setTodayPlannerState((prev) =>
      insertTaskAtTimelineIndex(
        prev,
        dateKey,
        {
          taskId: task.id,
          pageId: task.pageId,
          blockId: task.blockId,
          rowId: task.rowId,
          statusPropId: task.statusPropId,
          doneStatusValue: task.doneStatusValue,
          projectId: task.projectId,
          projectTitle: task.projectTitle,
          projectIcon: task.projectIcon,
          title: task.title,
          durationMinutes,
          priority: task.priority,
        },
        targetIndex,
        busyRanges
      )
    );
    showCommandToast(`Scheduled "${task.title.slice(0, 42)}" (${durationMinutes}m)`);
  };

  function handleToggleTodayBlockComplete(
    blk: TodayScheduledBlock,
    nextCompleted: boolean
  ) {
    setTodayPlannerState((prev) => {
      const nextByDate: Record<string, TodayScheduledBlock[]> = { ...prev.blocksByDate };
      const list = nextByDate[blk.dateKey] ?? [];
      nextByDate[blk.dateKey] = list.map((item) =>
        item.id === blk.id ? { ...item, completed: nextCompleted } : item
      );
      return { ...prev, blocksByDate: nextByDate };
    });

    if (blk.pageId && blk.blockId && engine.workspace.pages[blk.pageId]) {
      engine.updateBlock(blk.pageId, blk.blockId, { checked: nextCompleted });
    } else if (
      blk.pageId &&
      blk.rowId &&
      blk.statusPropId &&
      engine.workspace.pages[blk.pageId]?.database
    ) {
      engine.updateDatabaseRow(
        blk.pageId,
        blk.rowId,
        blk.statusPropId,
        nextCompleted ? blk.doneStatusValue || 'Done' : 'Todo'
      );
      setInboxRefreshTick((t) => t + 1);
    }

    showCommandToast(
      nextCompleted
        ? `Completed "${blk.title.slice(0, 38)}"`
        : `Reopened "${blk.title.slice(0, 38)}"`
    );
  }

  const handleAdjustTodayBlockTiming = (
    blockId: string,
    patch: { startMinutes?: number; durationMinutes?: number }
  ) => {
    setTodayPlannerState((prev) => {
      const nextByDate: Record<string, TodayScheduledBlock[]> = {};
      for (const [dateKey, list] of Object.entries(prev.blocksByDate)) {
        nextByDate[dateKey] = list
          .map((item) => (item.id === blockId ? { ...item, ...patch } : item))
          .sort((a, b) => a.startMinutes - b.startMinutes);
      }
      return { ...prev, blocksByDate: nextByDate };
    });
  };

  const handleRemoveTodayBlock = (blockId: string) => {
    setTodayPlannerState((prev) => {
      const nextByDate: Record<string, TodayScheduledBlock[]> = {};
      for (const [dateKey, list] of Object.entries(prev.blocksByDate)) {
        nextByDate[dateKey] = list.filter((item) => item.id !== blockId);
      }
      return { ...prev, blocksByDate: nextByDate };
    });
  };

  const handleRolloverUnfinishedToday = (fromDateKey: string, toDateKey: string) => {
    setTodayPlannerState((prev) => {
      const { nextState, movedCount } = rolloverUnfinishedBlocks(prev, fromDateKey, toDateKey);
      if (movedCount > 0) {
        showCommandToast(`Rolled over ${movedCount} unfinished focus block(s) to tomorrow`);
      }
      return nextState;
    });
  };

  const handleCycleTaskPriority = (task: WorkspaceActionableTask) => {
    if (
      task.sourceKind === 'database_row' &&
      task.rowId &&
      task.priorityPropId &&
      engine.workspace.pages[task.pageId]?.database
    ) {
      const nextPrio = cycleLinearPriority(task.priority, 1);
      const formatted = nextPrio.charAt(0).toUpperCase() + nextPrio.slice(1);
      engine.updateDatabaseRow(task.pageId, task.rowId, task.priorityPropId, formatted);
      showCommandToast(`Priority → ${formatted}`);
    }
  };

  const handleCreateLinearQuickIssue = (issue: LinearQuickIssueDraft) => {
    const projPage = engine.workspace.pages[issue.projectId];
    if (!projPage || projPage.isTrashed) return;

    const dbPage = Object.values(engine.workspace.pages).find(
      (p) =>
        !p.isTrashed &&
        !p.isReadOnly &&
        Boolean(p.database) &&
        (p.id === projPage.id ||
          resolveOwningProjectId(p.id, engine.workspace.pages) === projPage.id)
    );

    let createdTaskId: string | null = null;
    let targetPageId = projPage.id;
    let createdBlockId: string | undefined;
    let createdRowId: string | undefined;
    let statusPropId: string | undefined;
    let doneStatusValue = 'Done';

    if (dbPage?.database) {
      targetPageId = dbPage.id;
      const db = dbPage.database;
      const titleProp = db.properties.find((prop) => prop.type === 'title');
      const statusProp = db.properties.find(
        (prop) => prop.type === 'status' || (prop.type === 'select' && /status|state/i.test(prop.name))
      );
      const priorityProp = db.properties.find(
        (prop) => prop.type === 'select' && /priority|severity|urgency/i.test(prop.name)
      );
      const initialProps: Record<string, PropertyValue> = {};
      if (titleProp) initialProps[titleProp.id] = issue.title;
      if (statusProp) initialProps[statusProp.id] = issue.status;
      if (priorityProp) {
        initialProps[priorityProp.id] =
          issue.priority.charAt(0).toUpperCase() + issue.priority.slice(1);
      }
      createdRowId = engine.addDatabaseRow(
        dbPage.id,
        initialProps,
        issue.description
          ? {
              template: {
                id: 'quick_issue_inline',
                name: 'Issue Context',
                icon: '🎯',
                defaultProperties: {},
                bodyMarkdown: issue.description,
              },
            }
          : undefined
      );
      statusPropId = statusProp?.id;
      doneStatusValue = statusProp?.statusGroups?.complete?.[0] ?? 'Done';
      createdTaskId = `dbrow_${dbPage.id}_${createdRowId}`;
      setInboxRefreshTick((t) => t + 1);
    } else {
      const ordered = getOrderedBlocks(projPage);
      const afterId = ordered.length > 0 ? ordered[ordered.length - 1].id : null;
      const prefix =
        issue.priority === 'urgent' || issue.priority === 'high'
          ? `[${issue.priority.toUpperCase()}] `
          : '';
      createdBlockId = engine.addBlock(projPage.id, afterId, {
        type: 'todo',
        content: `${prefix}${issue.title}${issue.description ? ` — ${issue.description}` : ''}`,
        checked: issue.status === 'Done',
      });
      createdTaskId = `todo_${projPage.id}_${createdBlockId}`;
    }

    if (issue.scheduleToday && issue.status !== 'Done') {
      const todayKey = formatDateKeyLocal();
      setTodayPlannerState((prev) =>
        scheduleTaskIntoToday(prev, todayKey, {
          taskId: createdTaskId,
          pageId: targetPageId,
          blockId: createdBlockId,
          rowId: createdRowId,
          statusPropId,
          doneStatusValue,
          projectId: projPage.id,
          projectTitle: projPage.title || 'Project',
          projectIcon: projPage.icon || '📁',
          title: issue.title,
          durationMinutes: issue.todayDurationMinutes ?? 60,
          priority: issue.priority,
        })
      );
    }

    setLastActiveProjectId(projPage.id);
    showCommandToast(
      issue.scheduleToday
        ? `Created issue in "${projPage.title}" & scheduled Today`
        : `Created issue in "${projPage.title}"`
    );
  };

  const handleSaveClippedWebPage = (payload: ClippedArticlePayload) => {
    const parsedBlocks = markdownToBlocks(payload.markdown, () => `${Date.now()}`).map(
      ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
    );
    const createdId = engine.createPage({
      title: payload.title,
      icon: '🌐',
      parentId: payload.targetProjectId ?? null,
      pageType: 'page',
      mcpExposed: true,
      blocks:
        parsedBlocks.length > 0
          ? parsedBlocks
          : [{ type: 'paragraph', content: payload.markdown }],
    });
    navigateToPage(createdId, payload.targetProjectId ?? undefined);
    showCommandToast(`Clipped "${payload.title.slice(0, 42)}" to Library (${payload.wordCount} words)`);
  };

  const handleCreateDecisionForProject = (projectId: string) => {
    const proj = engine.workspace.pages[projectId];
    const reviewer = authUser?.displayName || engine.displayName || 'Owner';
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
          fromAgent: authUser?.displayName || engine.displayName || 'Owner',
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
    const actorName = authUser?.displayName || engine.displayName || 'Owner';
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

  const handleCreateProposalDocument = () => {
    const defaultLinkedProjectId = projectPagesList[0]?.id ?? null;
    const newPageId = engine.createPage({
      title: 'Client Proposal & Delivery Plan',
      icon: '📄',
      pageType: 'page',
      mcpExposed: false,
      blocks: [
        {
          type: 'paragraph',
          content:
            'Customize line items, optional add-ons, and the delivery roadmap below, then publish a shareable client sign-off link.',
        },
        {
          type: 'proposal_estimate',
          content: '',
          proposalConfig: createDefaultProposalEstimateConfig({
            linkedProjectId: defaultLinkedProjectId,
          }),
        },
        {
          type: 'heading2',
          content: 'Delivery Process & Sign-Off Gates',
        },
        {
          type: 'flowchart',
          content: '',
          flowchartConfig: createDefaultFlowchartConfig({
            title: 'Client Delivery Workflow',
          }),
        },
      ],
    });
    navigateToPage(newPageId);
    showCommandToast('Created interactive Proposal & Estimate page');
  };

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
        onSelectClients={() => navigateToView('clients')}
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
        onSelectContextCompactor={() => navigateToView('context-compactor')}
        onSelectGuardrails={() => navigateToView('guardrails')}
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
        onOpenImport={() => {
          setImportInitialTab('notion');
          setImportOpen(true);
        }}
        onOpenTemplates={() => setTemplatesOpen(true)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        onOpenSettings={(tab = 'mcp') => setSettingsModal({ open: true, tab })}
        onSelectJarvisAgent={() => navigateToView('jarvis-agent')}
        jarvisAgentName={jarvisRuntime.persona.agentName || 'Agent'}
        authUser={authUser}
        onOpenAuth={() => {
          setAuthInitialMode('login');
          setShowAuthScreen(true);
        }}
        onLogout={handleLogout}
        personaPrefs={personaPrefs}
        onChangePersona={(pid) => {
          const next = applyPersonaSelection(pid);
          setPersonaPrefs(next);
          showCommandToast(`Switched workspace focus to ${WORKSPACE_PERSONAS[pid].label}`);
        }}
        onToggleDeveloperTools={(enabled) => {
          setPersonaPrefs((prev) => ({ ...prev, developerToolsEnabled: enabled }));
          showCommandToast(
            enabled ? 'Enabled developer & engineering hubs' : 'Simplified sidebar for everyday focus'
          );
        }}
        workspacesList={saasWorkspaces}
        activeWorkspaceId={activeWorkspaceId}
        onSwitchWorkspace={(wsId) => {
          setActiveWorkspaceId(wsId);
          setActiveView('home');
          const targetName =
            saasWorkspaces.find((w) => w.id === wsId)?.name || 'Workspace';
          showCommandToast(`Switched to ${targetName}`);
        }}
        onOpenWorkspaceAdmin={(tab = 'workspaces') =>
          setWorkspaceAdminModal({ open: true, tab })
        }
        onOpenTrustCenter={() => setTrustCenterOpen(true)}
        availableUpdateVersion={
          updateStatus?.updateAvailable ? updateStatus.latestVersion : null
        }
        onOpenSelfHostedUpdater={() => setSelfHostModal({ open: true, tab: 'updates' })}
      />

      <div className="folio-aero-window relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {sandboxActive && !authUser && (
          <div
            data-testid="sandbox-conversion-bar"
            className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-black/[0.08] bg-[#F7F6F3] px-3.5 py-1.5 text-xs text-[#37352F] dark:border-white/[0.1] dark:bg-[#222220] dark:text-[#E6E5E1]"
          >
            <div className="flex min-w-0 items-center gap-2 truncate">
              <span className="font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                Isolated Browser Sandbox
              </span>
              <span className="hidden text-[#6B6963] sm:inline dark:text-[#A8A7A2]">
                · Changes stay in your browser only — explore projects, Today time-blocking &amp; portals freely.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                data-testid="sandbox-open-switchers-btn"
                onClick={() => {
                  setImportInitialTab('switchers');
                  setImportOpen(true);
                }}
                className="whitespace-nowrap rounded-md border border-black/[0.12] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#37352F] hover:bg-black/[0.03] dark:border-white/[0.14] dark:bg-[#2B2B29] dark:text-[#E6E5E1]"
              >
                Import Linear / Trello
              </button>
              <button
                type="button"
                data-testid="sandbox-exit-overview-btn"
                onClick={() => {
                  setSandboxActive(false);
                  if (typeof window !== 'undefined') {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('sandbox');
                    window.history.replaceState(null, '', url.pathname + url.search + '#calculator');
                  }
                }}
                className="whitespace-nowrap px-2 py-1 text-[11.5px] text-[#6B6963] hover:text-[#37352F] dark:text-[#A8A7A2] dark:hover:text-white"
              >
                Payback Calculator
              </button>
              <button
                type="button"
                data-testid="sandbox-save-account-btn"
                onClick={() => {
                  setSandboxActive(false);
                  if (typeof window !== 'undefined') {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('sandbox');
                    window.history.replaceState(null, '', url.pathname + url.search + '#pricing');
                  }
                }}
                className="whitespace-nowrap rounded-md bg-[#2383E2] px-3 py-1 text-[11.5px] font-semibold text-white transition-colors hover:bg-[#1A73CC]"
              >
                Get Launch License — $19
              </button>
            </div>
          </div>
        )}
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
          availableUpdateVersion={
            updateStatus?.updateAvailable ? updateStatus.latestVersion : null
          }
          onOpenSelfHostedUpdater={() => setSelfHostModal({ open: true, tab: 'updates' })}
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
          onToggleCompactionImmune={
            activePage ? () => void handleTogglePageCompactionImmune(activePage) : undefined
          }
          onOpenContextCompactor={() => navigateToView('context-compactor')}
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
            onSetCanvasMode={(mode) => engine.setPageCanvasMode(activePage.id, mode)}
          />
        )}

        <div className="relative flex flex-1 min-h-0 overflow-hidden">
          <main className="flex-1 min-w-0 overflow-y-auto pb-20 md:pb-0">
          <Suspense fallback={<ViewLoadingFallback />}>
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
              onOpenWeeklyReset={() => setWeeklyResetModalOpen(true)}
              onOpenStartFreshWithJarvis={() => setStartFreshModalOpen(true)}
              renderTodayPlanner={(allowedProjectIds) => (
                <TodayTimeboxSection
                  pages={engine.workspace.pages}
                  allowedProjectIds={allowedProjectIds}
                  plannerState={todayPlannerState}
                  calendarEvents={workspaceCalendarEvents}
                  onScheduleTask={handleScheduleTaskIntoToday}
                  onAddCustomBlock={handleAddCustomTodayBlock}
                  onReorderBlock={handleReorderTodayBlock}
                  onDropTaskAtIndex={handleDropTaskIntoTodayAtIndex}
                  onToggleBlockComplete={handleToggleTodayBlockComplete}
                  onAdjustBlockTiming={handleAdjustTodayBlockTiming}
                  onRemoveBlock={handleRemoveTodayBlock}
                  onRolloverUnfinished={handleRolloverUnfinishedToday}
                  onCycleTaskPriority={handleCycleTaskPriority}
                  onOpenPage={(pageId, projectId) => navigateToPage(pageId, projectId)}
                  onOpenQuickIssue={() => setQuickIssueOpen(true)}
                />
              )}
            />
          ) : activeView === 'library' ? (
            <LibraryView
              pages={engine.workspace.pages}
              authorName={effectiveViewerName === 'Owner' ? 'Workspace Owner' : effectiveViewerName}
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
              onOpenWebClipper={() => setWebClipperOpen(true)}
            />
          ) : activeView === 'meetings' ? (
            <MeetingsCalendarView
              pages={engine.workspace.pages}
              personaId={personaPrefs.personaId}
              authToken={authToken}
              hostName={effectiveViewerName}
              blocksByDate={todayPlannerState.blocksByDate}
              activeTab={meetingsActiveTab}
              onChangeTab={setMeetingsActiveTab}
              publishedBookingToken={publishedBookingToken}
              onPublishedBookingTokenChange={setPublishedBookingToken}
              onSyncConfirmedBookings={handleSyncConfirmedBookings}
              onOpenPage={(pageId) => navigateToPage(pageId)}
              onCreateMeetingNoteFromEvent={handleCreateMeetingNoteFromEvent}
              onSaveSynthesizedMeeting={handleSaveSynthesizedMeeting}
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
          ) : activeView === 'clients' ? (
            <ClientsHubView
              pages={engine.workspace.pages}
              authToken={authToken}
              onOpenPage={(pageId) => navigateToPage(pageId)}
              onCreateProposalDocument={handleCreateProposalDocument}
              onOpenPublishPortalModal={(proj) =>
                setPortalModalState({ open: true, project: proj ?? projectPagesList[0] ?? null })
              }
              onOpenBookingSetup={() => {
                setMeetingsActiveTab('booking');
                navigateToView('meetings');
              }}
              onSyncAllClientActivity={handleSyncAllClientActivity}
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
              onOpenLinkedPage={(pageId) => navigateToPage(pageId)}
              onPromoteMirroredDocToEdgelessPage={handlePromoteMirroredDocToEdgelessPage}
              onOpenDelegate={() =>
                setAiPanel({
                  open: true,
                  mode: 'delegate',
                  task: 'generate',
                  targetBlockId: null,
                  sourceText: '',
                })
              }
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
                  `Verified Sample Project Pack (${res.pageIds.length} pages, ${res.attachmentsSaved} SHA-256 attachments)`
                );
                return res;
              }}
              onForceSyncNow={engine.forceSyncNow}
              onOpenImportModal={() => setImportOpen(true)}
            />
          ) : activeView === 'guardrails' ? (
            <GuardrailsView
              wsEventTick={engine.agentBoardEventTick}
              onOpenDelegate={() =>
                setAiPanel({
                  open: true,
                  mode: 'delegate',
                  task: 'generate',
                  targetBlockId: null,
                  sourceText: '',
                })
              }
              onOpenPermissions={() => setSettingsModal({ open: true, tab: 'mcp' })}
            />
          ) : activeView === 'context-compactor' ? (
            <ContextCompactorView
              wsEventTick={engine.agentBoardEventTick}
              onOpenDelegate={() =>
                setAiPanel({
                  open: true,
                  mode: 'delegate',
                  task: 'generate',
                  targetBlockId: null,
                  sourceText: '',
                })
              }
              onOpenPermissions={() => setSettingsModal({ open: true, tab: 'mcp' })}
              onOpenPage={(pageId) => {
                if (engine.workspace.pages[pageId]) {
                  navigateToPage(pageId);
                } else {
                  showCommandToast(
                    'Exit Sandbox mode to open this workspace page directly in the editor'
                  );
                }
              }}
              onToggleLocalPageImmunity={(pageId, immune) => {
                if (engine.workspace.pages[pageId]) {
                  engine.updatePageMeta(pageId, { compactionImmune: immune });
                }
              }}
              onApplyLocalCompact={(res) => {
                const existing = engine.workspace.pages[res.pageId];
                if (existing && existing.compactedMeta?.archiveId !== res.archiveId) {
                  engine.replacePageBlocksFromMarkdown(res.pageId, res.digestMarkdown);
                  engine.updatePageMeta(res.pageId, {
                    compactedMeta: {
                      archiveId: res.archiveId,
                      originalChars: res.originalChars,
                      digestChars: res.digestChars,
                      triggerReason: res.triggerReason,
                      isShelvedFromSearch: res.isColdArchived,
                      compactedAt: new Date().toISOString(),
                    },
                  });
                }
              }}
              onApplyLocalRestore={(res) => {
                const existing = engine.workspace.pages[res.sourceId];
                if (res.sourceKind === 'page' && existing && existing.compactedMeta !== null) {
                  engine.replacePageBlocksFromMarkdown(res.sourceId, res.restoredMarkdown);
                  engine.updatePageMeta(res.sourceId, { compactedMeta: null });
                }
              }}
              onForceSyncNow={engine.forceSyncNow}
              onShowToast={showCommandToast}
            />
          ) : activePage ? (
            <div className="h-full">
              {activePage.canvasMode === 'canvas' ? (
                <CanvasView
                  page={activePage}
                  allPages={engine.workspace.pages}
                  readOnly={Boolean(activePage.isReadOnly)}
                  onExitCanvas={() => engine.setPageCanvasMode(activePage.id, 'document')}
                  onOpenLinkedPage={(targetPageId) => navigateToPage(targetPageId)}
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
                  onAddEdge={(fromId, toId, label, kind) =>
                    engine.addCanvasEdge(activePage.id, fromId, toId, label, kind)
                  }
                  onSetEdges={(nextEdges) => engine.setCanvasEdges(activePage.id, nextEdges)}
                  onUpdateEdgeLabel={(edgeId, label) =>
                    engine.updateCanvasEdgeLabel(activePage.id, edgeId, label)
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
                  authToken={authToken}
                  onOpenClientPortalForProject={(proj) =>
                    setPortalModalState({ open: true, project: proj })
                  }
                  onInspectColdArchive={(archiveId) => setGlobalArchiveInspectorId(archiveId)}
                  onRestoreColdArchive={(archiveId) => handleRestoreColdArchiveById(archiveId)}
                  onToggleCompactionImmune={() =>
                    void handleTogglePageCompactionImmune(activePage)
                  }
                  onSweepCompletedTodosOnPage={() =>
                    handleSweepCompletedTodosOnPage(activePage)
                  }
                >
                  {activePage.database && (
                    <DatabaseView
                      database={activePage.database}
                      databasePageId={activePage.id}
                      pageTitle={activePage.title}
                      authToken={authToken}
                      onSyncPublicForms={handleSyncPublicFormSubmissions}
                      allPages={engine.workspace.pages}
                      readOnly={Boolean(activePage.isReadOnly)}
                      authorName={effectiveViewerName === 'Owner' ? 'Workspace Owner' : effectiveViewerName}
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
          </Suspense>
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
                {/* Side-Peek Top Controls (`»` close, `⤢` expand to full page, switcher, Share, Star) */}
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
                    onInspectColdArchive={(archiveId) => setGlobalArchiveInspectorId(archiveId)}
                    onRestoreColdArchive={(archiveId) => handleRestoreColdArchiveById(archiveId)}
                    onToggleCompactionImmune={() =>
                      void handleTogglePageCompactionImmune(renderedSplitPage)
                    }
                    onSweepCompletedTodosOnPage={() =>
                      handleSweepCompletedTodosOnPage(renderedSplitPage)
                    }
                  >
                    {renderedSplitPage.database && (
                      <DatabaseView
                        database={renderedSplitPage.database}
                        databasePageId={renderedSplitPage.id}
                        pageTitle={renderedSplitPage.title}
                        authToken={authToken}
                        onSyncPublicForms={handleSyncPublicFormSubmissions}
                        allPages={engine.workspace.pages}
                        readOnly={Boolean(renderedSplitPage.isReadOnly)}
                        authorName={effectiveViewerName === 'Owner' ? 'Workspace Owner' : effectiveViewerName}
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
              authorName={effectiveViewerName === 'Owner' ? 'Workspace Owner' : effectiveViewerName}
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

      {aiPanel.open && (
        <Suspense fallback={null}>
          <AiAssistPanel
            isOpen={aiPanel.open}
            initialMode={aiPanel.mode || 'delegate'}
            initialTask={aiPanel.task}
            sourceText={aiPanel.sourceText}
            pageTitle={activePage?.title}
            canReplaceBlock={Boolean(aiPanel.targetBlockId)}
            onClose={() => setAiPanel((prev) => ({ ...prev, open: false }))}
            onInsertBelow={handleInsertAiMarkdown}
            onReplaceBlock={handleReplaceAiBlock}
            onSendToAgentBoard={handleSendAiDraftToAgentBoard}
            onOpenPermissions={() => setSettingsModal({ open: true, tab: 'mcp' })}
          />
        </Suspense>
      )}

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

      {importOpen && (
        <Suspense fallback={null}>
          <NotionObsidianImportModal
            isOpen={importOpen}
            initialTab={importInitialTab}
            existingPages={engine.workspace.pages}
            workspaceId={activeWorkspaceId}
            workspaceName={
              saasWorkspaces.find((w) => w.id === activeWorkspaceId)?.name ||
              engine.workspace.workspaceName
            }
            todayPlannerState={todayPlannerState}
            exportedBy={authUser?.displayName || engine.displayName || 'Workspace Owner'}
            onClose={() => setImportOpen(false)}
            onQueueTodayBacklogItems={(items) => {
              const todayKey = formatDateKeyLocal();
              setTodayPlannerState((prev) =>
                items.slice(0, 3).reduce(
                  (acc, item) =>
                    scheduleTaskIntoToday(acc, todayKey, {
                      taskId: null,
                      pageId: null,
                      projectId: null,
                      projectTitle: item.projectName,
                      projectIcon: '📐',
                      title: item.title,
                      durationMinutes: item.durationMinutes,
                      priority: item.priority,
                    }),
                  prev
                )
              );
            }}
            onImportPages={(docs) => {
              const ids = engine.importPagesBatch(docs);
              setActiveView('page');
              showCommandToast(
                `Imported ${ids.length} document${ids.length === 1 ? '' : 's'} into E2EE vault`
              );
              return ids;
            }}
            onApplyMigrationPlan={async (report) => {
              const res = await engine.applyProjectMigrationPlan(report);
              if (res.pageIds[0]) {
                engine.setActivePageId(res.pageIds[0]);
              }
              setActiveView('page');
              const attachmentSuffix =
                res.attachmentsSaved > 0
                  ? `, ${res.attachmentsSaved} verified attachments`
                  : '';
              showCommandToast(
                `Imported ${report.projectName} (${res.pageIds.length} item${res.pageIds.length === 1 ? '' : 's'}${attachmentSuffix})`
              );
              return res;
            }}
          />
        </Suspense>
      )}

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

      {quickIssueOpen && (
        <Suspense fallback={null}>
          <LinearQuickIssueModal
            isOpen={quickIssueOpen}
            projects={projectPagesList}
            defaultProjectId={lastActiveProjectId}
            onClose={() => setQuickIssueOpen(false)}
            onCreateIssue={handleCreateLinearQuickIssue}
          />
        </Suspense>
      )}

      {webClipperOpen && (
        <Suspense fallback={null}>
          <WebClipperModal
            isOpen={webClipperOpen}
            projects={projectPagesList}
            defaultProjectId={lastActiveProjectId}
            authToken={authToken}
            onClose={() => setWebClipperOpen(false)}
            onSaveClippedPage={handleSaveClippedWebPage}
          />
        </Suspense>
      )}

      {publishOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {templatesOpen && (
        <Suspense fallback={null}>
          <TemplatesModal
            isOpen={templatesOpen}
            onClose={() => setTemplatesOpen(false)}
            onSelectTemplate={(tpl) => {
              engine.createFromTemplate(tpl);
              setActiveView('page');
            }}
          />
        </Suspense>
      )}

      {settingsModal.open && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {historyOpen && (
        <Suspense fallback={null}>
          <PageHistoryModal
            isOpen={historyOpen}
            page={activePage}
            authorName={engine.displayName}
            onClose={() => setHistoryOpen(false)}
            onSaveEncryptedSnapshot={engine.saveEncryptedPageSnapshot}
            onDecryptSnapshot={engine.decryptPageSnapshot}
            onRestoreFullPage={async (pageId, restoredPage) => {
              await engine.restoreFullPageSnapshot(pageId, restoredPage);
              showCommandToast(
                `Restored full page snapshot for "${restoredPage.title || activePage?.title || 'Untitled'}"`
              );
            }}
            onRestoreMarkdown={(md) => {
              if (activePage) engine.replacePageBlocksFromMarkdown(activePage.id, md);
            }}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingWalkthroughModal
            isOpen={onboardingOpen}
            onClose={() => setOnboardingOpen(false)}
            onNavigate={handleGuideNavigate}
          />
        </Suspense>
      )}

      <OfflineIndicator simulatedOffline={engine.isOfflineSimulated} />

      <MobileBottomNav
        activeView={activeView}
        homeBadgeCount={pendingProposalsCount + openCommentThreads.length}
        onSelectHome={() => navigateToView('home')}
        onSelectProjects={() => navigateToView('projects')}
        onOpenCommuteVoice={() => setCommuteVoiceOpen(true)}
        onSelectMeetings={() => navigateToView('meetings')}
        onSelectLibrary={() => {
          setLibraryInitialTab('recents');
          navigateToView('library');
        }}
      />

      {commuteVoiceOpen && (
        <Suspense fallback={null}>
          <JarvisCommuteModal
            isOpen={commuteVoiceOpen}
            runtime={jarvisRuntime}
            onClose={() => setCommuteVoiceOpen(false)}
            onOpenFullWorkspaceScreen={() => navigateToView('jarvis-agent')}
          />
        </Suspense>
      )}

      {shouldShowAmbientOrb(activeView) && (
        <JarvisFloatingOrb
          agentName={jarvisRuntime.persona.agentName || 'Jarvis'}
          mode={jarvisRuntime.orbMode}
          isRecordingStt={jarvisRuntime.isRecordingStt}
          liveConnected={jarvisRuntime.liveConnected}
          sendingTurn={jarvisRuntime.sendingTurn}
          errorBanner={jarvisRuntime.errorBanner}
          ambientCommentBubble={jarvisRuntime.ambientCommentBubble}
          analyserRef={jarvisRuntime.analyserRef}
          onPrimaryOrbClick={jarvisRuntime.handleOrbPrimaryClick}
          onToggleLiveVoice={() => void jarvisRuntime.toggleLiveVoiceSession()}
          onOpenAgentScreen={() => navigateToView('jarvis-agent')}
          onOpenCommuteMode={() => setCommuteVoiceOpen(true)}
          onQuickSendText={(text) => jarvisRuntime.submitMessageTurn(text, 'text')}
          onDismissError={() => jarvisRuntime.setErrorBanner(null)}
          onDismissAmbientComment={jarvisRuntime.dismissAmbientComment}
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

      <StartFreshJarvisModal
        isOpen={startFreshModalOpen}
        initialPersonaId={personaPrefs.personaId}
        authToken={authToken}
        onClose={() => setStartFreshModalOpen(false)}
        onApplyPlan={handleApplyStartFreshPlan}
      />

      <WeeklyResetCoachModal
        isOpen={weeklyResetModalOpen}
        todayKey={formatDateKeyLocal()}
        blocksByDate={todayPlannerState.blocksByDate}
        actionableTasks={extractActionableWorkspaceTasks(engine.workspace.pages)}
        onClose={() => setWeeklyResetModalOpen(false)}
        onSeedSampleRollover={() => {
          const todayKey = formatDateKeyLocal();
          setTodayPlannerState((prev) => {
            const existing = prev.blocksByDate[todayKey] || [];
            if (existing.some((b) => b.rolledOverCount >= 3 && !b.completed)) return prev;
            const sampleRollover: TodayScheduledBlock = {
              id: `rollover_demo_${Date.now()}`,
              dateKey: todayKey,
              taskId: null,
              pageId: null,
              projectId: null,
              projectTitle: 'Operations',
              projectIcon: '📋',
              title: 'Reconcile Q3 vendor receipts & send summary',
              startMinutes: 15 * 60,
              durationMinutes: 90,
              priority: 'medium',
              completed: false,
              rolledOverCount: 3,
            };
            return {
              ...prev,
              blocksByDate: {
                ...prev.blocksByDate,
                [todayKey]: [...existing, sampleRollover],
              },
            };
          });
        }}
        onCompleteReset={({
          mondayDateKey,
          triagedBlocksById,
          triageDecisions,
          mondayPriorities,
          completedTitles,
        }) => {
          const noteBlocks = buildWeeklyResetNoteBlocks({
            weekLabel: `Week ending ${formatDateKeyLocal()}`,
            completedTitles,
            triageDecisions,
            mondayPriorities,
          });
          const resetPageId = engine.createPage({
            title: `Weekly Reset — ${formatDateKeyLocal()}`,
            icon: '🌿',
            pageType: 'page',
            blocks: noteBlocks.map((b) => ({
              type: b.type,
              content: b.content,
              checked: b.checked,
              icon: b.icon,
              bgColor: b.bgColor,
            })),
          });

          setTodayPlannerState((prev) => {
            const nextByDate: Record<string, TodayScheduledBlock[]> = {};
            const movedToMonday: TodayScheduledBlock[] = [];

            for (const [dKey, list] of Object.entries(prev.blocksByDate)) {
              const kept: TodayScheduledBlock[] = [];
              for (const blk of list) {
                if (Object.prototype.hasOwnProperty.call(triagedBlocksById, blk.id)) {
                  const replacement = triagedBlocksById[blk.id];
                  if (replacement) {
                    movedToMonday.push(replacement);
                  }
                } else {
                  kept.push(blk);
                }
              }
              nextByDate[dKey] = kept;
            }

            const existingMonday = nextByDate[mondayDateKey] || [];
            const priorityBlocks: TodayScheduledBlock[] = mondayPriorities
              .slice(0, 3)
              .map((goal, idx) => ({
                id: `mon_top_${Date.now()}_${idx}`,
                dateKey: mondayDateKey,
                taskId: null,
                pageId: resetPageId,
                projectId: null,
                projectTitle: 'Monday Top 3',
                projectIcon: '🌿',
                title: goal,
                startMinutes: 9 * 60 + 30 + idx * 90,
                durationMinutes: 60,
                priority: idx === 0 ? 'high' : 'medium',
                completed: false,
                rolledOverCount: 0,
              }));

            nextByDate[mondayDateKey] = [
              ...existingMonday,
              ...movedToMonday,
              ...priorityBlocks,
            ].sort((a, b) => a.startMinutes - b.startMinutes);

            return {
              ...prev,
              blocksByDate: nextByDate,
            };
          });

          navigateToPage(resetPageId);
          showCommandToast(`Monday Top 3 locked (${mondayDateKey}) & Weekly Reset saved`);
        }}
      />

      <ClientPortalPublishModal
        isOpen={portalModalState.open}
        initialProjectPage={portalModalState.project}
        projects={projectPagesList}
        hostName={effectiveViewerName}
        authToken={authToken}
        onClose={() => setPortalModalState({ open: false, project: null })}
        onPublished={() => {
          showCommandToast('Published clean Client Portal snapshot');
        }}
      />

      <PublicTrustCenterModal
        isOpen={trustCenterOpen}
        onClose={() => setTrustCenterOpen(false)}
        onDownloadPortableExport={handleQuickDownloadPortableBundle}
        workspacePageCount={
          Object.values(engine.workspace.pages).filter((p) => !p.isTrashed).length
        }
      />

      <WorkspaceBillingAndTeamModal
        isOpen={workspaceAdminModal.open}
        initialTab={workspaceAdminModal.tab}
        activeWorkspaceId={activeWorkspaceId}
        workspaces={saasWorkspaces}
        authToken={authToken}
        isAuthenticated={Boolean(authUser)}
        onClose={() => setWorkspaceAdminModal((prev) => ({ ...prev, open: false }))}
        onSelectWorkspace={(wsId) => {
          setActiveWorkspaceId(wsId);
          setActiveView('home');
        }}
        onWorkspacesChanged={refreshSaasWorkspaces}
        onOpenAuth={() => {
          setWorkspaceAdminModal((prev) => ({ ...prev, open: false }));
          setAuthInitialMode('register');
          setShowAuthScreen(true);
        }}
      />

      <SelfHostedUpdateModal
        isOpen={selfHostModal.open}
        initialTab={selfHostModal.tab}
        authToken={authToken}
        isAuthenticated={Boolean(authUser) || (accountCount === 0 && !publicDemoMode)}
        onClose={() => setSelfHostModal((prev) => ({ ...prev, open: false }))}
        onStatusUpdated={setUpdateStatus}
        onDownloadPortableExport={handleQuickDownloadPortableBundle}
      />

      <ColdArchiveInspectorDrawer
        archiveId={globalArchiveInspectorId}
        onClose={() => setGlobalArchiveInspectorId(null)}
        onOpenPage={(pageId) => {
          setGlobalArchiveInspectorId(null);
          if (engine.workspace.pages[pageId]) {
            navigateToPage(pageId);
          }
        }}
        onRestored={(res) => {
          void engine.forceSyncNow();
          if (res.sourceKind === 'page' && engine.workspace.pages[res.sourceId]) {
            engine.replacePageBlocksFromMarkdown(res.sourceId, res.restoredMarkdown);
            engine.updatePageMeta(res.sourceId, { compactedMeta: null });
          }
          setGlobalArchiveInspectorId(null);
          showCommandToast(
            `Restored full verbatim page (${res.restoredChars.toLocaleString()} chars)`
          );
        }}
      />

      <DayNightTransitionVeil state={dayNightTransition} />
      </div>
    </>
  );
}
