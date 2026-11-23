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
import { getOrderedBlocks } from './lib/crdt';
import { markdownToBlocks, pageToMarkdown } from './lib/markdown';
import type { AgentThreadRecord, AiTaskType, GitHubTrackedItemRecord } from './types/notion';

export default function App() {
  const engine = useWorkspaceEngine();

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [activeView, setActiveView] = useState<
    | 'page'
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
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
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

  // Global Cmd+K Quick Search, Cmd+/ Shortcuts Help & Cmd+\ Sidebar Toggle
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalMode('search');
        setSearchOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setSearchModalMode('help');
        setSearchOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
        onCloseMobile={() => {
          if (window.innerWidth < 1024) setSidebarOpen(false);
        }}
        onToggleCollapse={() => setSidebarOpen(false)}
        onSelectPage={(id) => {
          engine.setActivePageId(id);
          setActiveView('page');
        }}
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
        onTrashPage={(id) => engine.trashPage(id)}
        onRestorePage={(id) => {
          engine.restorePage(id);
          setActiveView('page');
        }}
        onOpenSearch={() => {
          setSearchModalMode('search');
          setSearchOpen(true);
        }}
        onOpenTemplates={() => setTemplatesOpen(true)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        onOpenSettings={(tab = 'mcp') => setSettingsModal({ open: true, tab })}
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

        <main className="flex-1 overflow-y-auto">
          {activeView === 'agent-board' ? (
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
          ) : activeView === 'api-registry' ? (
            <ApiRegistryView
              onOpenOAuthSettings={() => setSettingsModal({ open: true, tab: 'mcp' })}
              onOpenAuditTrail={() => {
                setEnterpriseInitialTab('audit');
                setActiveView('enterprise-hub');
              }}
            />
          ) : activePage ? (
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
            >
              {activePage.database && (
                <DatabaseView
                  database={activePage.database}
                  onAddRow={(initialProps) => engine.addDatabaseRow(activePage.id, initialProps)}
                  onUpdateRow={(rowId, propId, value) =>
                    engine.updateDatabaseRow(activePage.id, rowId, propId, value)
                  }
                  onDeleteRow={(rowId) => engine.deleteDatabaseRow(activePage.id, rowId)}
                  onAddProperty={(prop) => engine.addDatabaseProperty(activePage.id, prop)}
                />
              )}
            </BlockEditor>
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
        pages={engine.workspace.pages}
        onClose={() => setSearchOpen(false)}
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
        onRestoreMarkdown={(md) => {
          if (activePage) engine.replacePageBlocksFromMarkdown(activePage.id, md);
        }}
      />

      <OnboardingWalkthroughModal
        isOpen={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onNavigate={handleGuideNavigate}
      />
    </div>
  );
}
