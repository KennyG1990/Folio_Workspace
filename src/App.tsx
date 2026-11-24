import React, { useEffect, useState } from 'react';
import { useWorkspaceEngine } from './hooks/useWorkspaceEngine';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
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
import { HomeContinuityView } from './components/HomeContinuityView';
import { ProjectsDirectoryView } from './components/ProjectsDirectoryView';
import { OfflineIndicator } from './components/PWAInstallBanner';
import { Columns2, X } from 'lucide-react';
import { getOrderedBlocks } from './lib/crdt';
import { markdownToBlocks, pageToMarkdown } from './lib/markdown';
import { parsePublicSnapshotFragment } from './lib/notionFeatures';
import { syncAllPendingAttachments } from './lib/attachmentStore';
import { resolveOwningProjectId } from './lib/workspaceSwitchContinuity';
import type { CommandActionId } from './lib/commandActions';
import type {
  AgentThreadRecord,
  AiTaskType,
  AuthUserProfile,
  ChangeProposalItem,
  GitHubTrackedItemRecord,
} from './types/notion';

export default function App() {
  const engine = useWorkspaceEngine();

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [activeView, setActiveView] = useState<
    | 'page'
    | 'home'
    | 'projects'
    | 'active-project-readiness'
    | 'daily-notes'
    | 'typed-objects'
    | 'knowledge-graph'
    | 'llm-wiki'
    | 'notebooklm'
    | 'agent-board'
    | 'github-hub'
    | 'enterprise-hub'
    | 'external-databases'
    | 'guide'
    | 'discord-bots'
    | 'api-registry'
  >('page');
  const [openAgentBlockers, setOpenAgentBlockers] = useState<number>(0);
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
  const [inboxOpenTick, setInboxOpenTick] = useState(0);
  const [proposalRefreshTick, setProposalRefreshTick] = useState(0);
  const [proposalFeed, setProposalFeed] = useState<{
    userId: string;
    items: ChangeProposalItem[];
    failed: boolean;
  } | null>(null);
  const [splitPageId, setSplitPageId] = useState<string | null>(null);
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
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('folio_theme') === 'dark';
  });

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

  // Initial load of open blocker count for sidebar indicator
  useEffect(() => {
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
  }, [engine.agentBoardEventTick]);

  const proposalViewerId = authUser?.id;
  const isContinuityView = activeView === 'home' || activeView === 'projects';
  useEffect(() => {
    if (!proposalViewerId || !isContinuityView) return;

    const controller = new AbortController();
    fetch('/api/proposals', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load project proposals');
        const data = (await response.json()) as { proposals?: ChangeProposalItem[] };
        if (!controller.signal.aborted) {
          setProposalFeed({ userId: proposalViewerId, items: data.proposals ?? [], failed: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProposalFeed((previous) => ({
            userId: proposalViewerId,
            items: previous?.userId === proposalViewerId ? previous.items : [],
            failed: true,
          }));
        }
      });
    return () => controller.abort();
  }, [proposalViewerId, isContinuityView, proposalRefreshTick, engine.agentBoardEventTick]);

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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine.undo, engine.redo]);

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
  const pages = engine.workspace.pages;
  const currentProposalFeed = proposalFeed?.userId === proposalViewerId ? proposalFeed : null;
  const visibleProposals = currentProposalFeed?.items.filter((proposal) => {
    const project = pages[proposal.projectId];
    const target = pages[proposal.targetPageId];
    return project && !project.isTrashed && target && !target.isTrashed;
  }) ?? [];

  const openWorkspacePage = (pageId: string) => {
    const page = pages[pageId];
    if (!page || page.isTrashed) return;
    engine.setActivePageId(pageId);
    setActiveView('page');
  };

  const createProject = () => {
    engine.createTypedObjectPage('project');
    setActiveView('page');
  };
  const splitPage =
    splitPageId && engine.workspace.pages[splitPageId] && !engine.workspace.pages[splitPageId].isTrashed
      ? engine.workspace.pages[splitPageId]
      : null;

  const handleToggleSplitPane = () => {
    if (splitPage) {
      setSplitPageId(null);
      return;
    }
    const candidate = Object.values(engine.workspace.pages).find(
      (p) => !p.isTrashed && p.id !== activePage?.id
    );
    if (candidate) {
      setSplitPageId(candidate.id);
      setActiveView('page');
    } else if (activePage) {
      setSplitPageId(activePage.id);
      setActiveView('page');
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

  return (
    <div className="flex h-screen w-full overflow-hidden bg-white text-[#37352F] dark:bg-[#191919] dark:text-[#E6E5E1]">
      <Sidebar
        workspaceName={engine.workspace.workspaceName}
        pages={engine.workspace.pages}
        activePageId={activePage?.id ?? ''}
        activeView={activeView}
        openAgentBlockers={openAgentBlockers}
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
        onSelectHome={() => setActiveView('home')}
        onSelectProjects={() => setActiveView('projects')}
        onOpenInbox={() => setInboxOpenTick((tick) => tick + 1)}
        onSelectPage={openWorkspacePage}
        onSelectActiveProjectReadiness={() => setActiveView('active-project-readiness')}
        onSelectDailyNotes={() => setActiveView('daily-notes')}
        onSelectTypedObjects={() => setActiveView('typed-objects')}
        onSelectKnowledgeGraph={() => setActiveView('knowledge-graph')}
        onSelectLlmWiki={() => setActiveView('llm-wiki')}
        onSelectNotebookLm={() => setActiveView('notebooklm')}
        onSelectAgentBoard={() => setActiveView('agent-board')}
        onSelectGitHubHub={() => setActiveView('github-hub')}
        onSelectEnterpriseHub={() => setActiveView('enterprise-hub')}
        onSelectExternalDatabases={() => setActiveView('external-databases')}
        onSelectGuide={() => setActiveView('guide')}
        onSelectDiscordBots={() => setActiveView('discord-bots')}
        onSelectApiRegistry={() => setActiveView('api-registry')}
        onCreatePage={(parentId, pageType) => {
          engine.createPage({ parentId: parentId ?? null, pageType: pageType ?? 'page' });
          setActiveView('page');
        }}
        onDuplicatePage={(id) => {
          engine.duplicatePage(id);
          setActiveView('page');
        }}
        onToggleFavorite={(id, isFavorite) => engine.updatePageMeta(id, { isFavorite })}
        onTogglePinProject={(id, isPinnedProject) => {
          engine.updatePageMeta(id, { isPinnedProject });
          showCommandToast(isPinnedProject ? 'Pinned to Projects' : 'Unpinned from Projects');
        }}
        onTrashPage={(id) => engine.trashPage(id)}
        onRestorePage={(id) => {
          engine.restorePage(id);
          setActiveView('page');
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
        authUser={authUser}
        onOpenAuth={() => setShowAuthScreen(true)}
        onLogout={handleLogout}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          page={activePage}
          pages={engine.workspace.pages}
          activeView={activeView}
          sidebarOpen={sidebarOpen}
          editorMode={editorMode}
          darkMode={darkMode}
          wsConnected={engine.wsConnected}
          collaborators={engine.collaborators}
          selfClientId={engine.selfClientId}
          displayName={engine.displayName}
          canUndo={engine.canUndo}
          canRedo={engine.canRedo}
          splitActive={Boolean(splitPage)}
          isCanvasMode={activePage?.canvasMode === 'canvas'}
          authUser={authUser}
          inboxRefreshTick={inboxRefreshTick}
          externalOpenInboxTick={inboxOpenTick}
          onUndo={() => {
            if (engine.undo()) showCommandToast('Undid last workspace edit');
          }}
          onRedo={() => {
            if (engine.redo()) showCommandToast('Redid workspace edit');
          }}
          onToggleSplit={handleToggleSplitPane}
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
          onSelectPage={openWorkspacePage}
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
          onToggleDarkMode={() => setDarkMode((d) => !d)}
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

        <div className="flex flex-1 min-h-0 overflow-hidden">
          <main className="flex-1 min-w-0 overflow-y-auto">
          {isContinuityView && currentProposalFeed?.failed && (
            <p role="status" className="mx-auto max-w-[1140px] px-4 pt-4 text-sm text-amber-700 dark:text-amber-400">
              Could not refresh project proposals.
            </p>
          )}
          {activeView === 'home' ? (
            <HomeContinuityView
              pages={pages}
              proposals={visibleProposals}
              currentUserName={authUser?.displayName ?? engine.displayName}
              lastActiveProjectId={activePage ? resolveOwningProjectId(activePage.id, pages) : null}
              lastActivePageId={activePage?.id ?? null}
              onOpenPage={openWorkspacePage}
              onOpenProjectsDirectory={() => setActiveView('projects')}
              onCreateProject={createProject}
              onRefreshProposals={proposalViewerId ? () => setProposalRefreshTick((tick) => tick + 1) : undefined}
            />
          ) : activeView === 'projects' ? (
            <ProjectsDirectoryView
              pages={pages}
              proposals={visibleProposals}
              onOpenPage={openWorkspacePage}
              onCreateProject={createProject}
            />
          ) : activeView === 'agent-board' ? (
            <AgentBoardView
              pages={engine.workspace.pages}
              wsEventTick={engine.agentBoardEventTick}
              onNavigatePage={(pageId) => {
                engine.setActivePageId(pageId);
                setActiveView('page');
              }}
              onPromoteThreadToPage={handlePromoteThreadToPage}
              onCountsChange={setOpenAgentBlockers}
              onOpenGitHubHub={() => setActiveView('github-hub')}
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
            <div
              className={
                splitPage
                  ? 'grid h-full grid-cols-1 divide-y divide-black/[0.08] xl:grid-cols-2 xl:divide-x xl:divide-y-0 dark:divide-white/[0.09]'
                  : 'h-full'
              }
            >
              <div className={splitPage ? 'h-full overflow-y-auto' : 'h-full'}>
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
                    onUpdatePageMeta={(patch) => engine.updatePageMeta(activePage.id, patch)}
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
                    onNavigatePage={(pageId) => {
                      engine.setActivePageId(pageId);
                      setActiveView('page');
                    }}
                    onOpenInSplit={(pageId) => setSplitPageId(pageId)}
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
                  >
                    {activePage.database && (
                      <DatabaseView
                        database={activePage.database}
                        allPages={engine.workspace.pages}
                        readOnly={Boolean(activePage.isReadOnly)}
                        onAddRow={(initialProps) => engine.addDatabaseRow(activePage.id, initialProps)}
                        onUpdateRow={(rowId, propId, value) => {
                          engine.updateDatabaseRow(activePage.id, rowId, propId, value);
                          setInboxRefreshTick((t) => t + 1);
                        }}
                        onDeleteRow={(rowId) => engine.deleteDatabaseRow(activePage.id, rowId)}
                        onAddProperty={(prop) => engine.addDatabaseProperty(activePage.id, prop)}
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
                      />
                    )}
                  </BlockEditor>
                )}
              </div>

              {splitPage && (
                <div
                  data-testid="split-pane-right"
                  className="flex h-full flex-col overflow-hidden bg-[#FCFCFB] dark:bg-[#171717]"
                >
                  <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-black/[0.07] px-3 text-xs dark:border-white/[0.08]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Columns2 className="h-3.5 w-3.5 shrink-0 text-[#2383E2]" />
                      <select
                        aria-label="Choose split pane page"
                        data-testid="split-pane-select"
                        value={splitPage.id}
                        onChange={(e) => setSplitPageId(e.target.value)}
                        className="max-w-[240px] truncate bg-transparent font-medium text-[#37352F] outline-none dark:text-[#E6E5E1]"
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
                    <button
                      type="button"
                      data-testid="close-split-pane-btn"
                      onClick={() => setSplitPageId(null)}
                      aria-label="Close split pane"
                      className="rounded p-1 text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto">
                    <BlockEditor
                      page={splitPage}
                      allPages={engine.workspace.pages}
                      editorMode="blocks"
                      collaborators={engine.collaborators}
                      selfClientId={engine.selfClientId}
                      onAttachInlineDatabase={() =>
                        engine.attachInlineDatabase(splitPage.id, `${splitPage.title} · Database`)
                      }
                      onUpdateSourceDbRow={(sourcePageId, rowId, propId, value) => {
                        engine.updateDatabaseRow(sourcePageId, rowId, propId, value);
                        setInboxRefreshTick((t) => t + 1);
                      }}
                      onAddSourceDbRow={(sourcePageId, initialProps) =>
                        engine.addDatabaseRow(sourcePageId, initialProps)
                      }
                      onUpdatePageMeta={(patch) => engine.updatePageMeta(splitPage.id, patch)}
                      onAddBlock={(afterId, initial) => engine.addBlock(splitPage.id, afterId, initial)}
                      onUpdateBlock={(blockId, patch) => engine.updateBlock(splitPage.id, blockId, patch)}
                      onDeleteBlock={(blockId) => engine.deleteBlock(splitPage.id, blockId)}
                      onMoveBlock={(blockId, targetIdx) => engine.moveBlock(splitPage.id, blockId, targetIdx)}
                      onBatchDeleteBlocks={(blockIds) => engine.batchDeleteBlocks(splitPage.id, blockIds)}
                      onBatchApplyStyle={(blockIds, action) =>
                        engine.batchApplyBlockStyle(splitPage.id, blockIds, action)
                      }
                      onBatchMoveBlocks={(blockIds, target) =>
                        engine.batchMoveBlocks(splitPage.id, blockIds, target)
                      }
                      onBatchMoveBlocksToPage={(targetPageId, blockIds) =>
                        engine.batchMoveBlocksToPage(splitPage.id, targetPageId, blockIds)
                      }
                      onReplaceBlocksFromMarkdown={(md) =>
                        engine.replacePageBlocksFromMarkdown(splitPage.id, md)
                      }
                      onNavigatePage={(pageId) => setSplitPageId(pageId)}
                      onSelectTag={(tag) => {
                        setSearchModalMode('search');
                        setSearchInitialTag(tag);
                        setSearchOpen(true);
                      }}
                      onCreateSyncedMirror={(sourceBlockId, targetPageId) =>
                        engine.createSyncedBlockMirror(splitPage.id, sourceBlockId, targetPageId)
                      }
                      onExecuteBlockButton={(spec) =>
                        engine.executeButtonAutomation(spec, { pageId: splitPage.id })
                      }
                    >
                      {splitPage.database && (
                        <DatabaseView
                          database={splitPage.database}
                          allPages={engine.workspace.pages}
                          readOnly={Boolean(splitPage.isReadOnly)}
                          onAddRow={(initialProps) => engine.addDatabaseRow(splitPage.id, initialProps)}
                          onUpdateRow={(rowId, propId, value) =>
                            engine.updateDatabaseRow(splitPage.id, rowId, propId, value)
                          }
                          onDeleteRow={(rowId) => engine.deleteDatabaseRow(splitPage.id, rowId)}
                          onAddProperty={(prop) => engine.addDatabaseProperty(splitPage.id, prop)}
                          onUpdateDatabaseMeta={(patch) => engine.updateDatabaseMeta(splitPage.id, patch)}
                          onImportCsv={(csvText) => engine.importCsvIntoDatabase(splitPage.id, csvText)}
                          onExecuteButton={(spec, rowId) =>
                            engine.executeButtonAutomation(spec, { pageId: splitPage.id, rowId })
                          }
                          onBulkGenerateRows={(count) =>
                            engine.bulkGenerateDatabaseRows(splitPage.id, count)
                          }
                          onNavigatePage={(pageId) => setSplitPageId(pageId)}
                        />
                      )}
                    </BlockEditor>
                  </div>
                </div>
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
        onToggleDarkMode={() => setDarkMode((d) => !d)}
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
          showCommandToast(
            `Imported KotOR Project Pack (${res.pageIds.length} pages, ${res.attachmentsSaved} SHA-256 attachments)`
          );
          return res;
        }}
      />



      <QuickCaptureModal
        isOpen={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onCapture={(text, mode, destination) =>
          engine.quickCaptureToInbox(text, mode, destination)
        }
        onOpenInbox={(inboxId) => {
          engine.setActivePageId(inboxId);
          setActiveView('page');
        }}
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

      {commandToast && (
        <div
          role="status"
          data-testid="command-action-toast"
          className="fixed right-5 bottom-5 z-50 rounded-lg border border-black/[0.1] bg-[#37352F] px-3.5 py-2 text-xs font-medium text-white shadow-lg dark:border-white/[0.12] dark:bg-[#E6E5E1] dark:text-[#191919]"
        >
          {commandToast}
        </div>
      )}
    </div>
  );
}
