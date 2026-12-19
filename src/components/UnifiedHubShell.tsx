import React from 'react';
import {
  Archive,
  BookMarked,
  BookOpen,
  Bot,
  CalendarDays,
  GitBranch,
  Library,
  MessageCircle,
  Network,
  Shapes,
  Shield,
  ShieldCheck,
  Sliders,
  Terminal,
} from 'lucide-react';
import type { AppViewId } from '../types/notion';
import {
  resolveHubGroupForView,
  UNIFIED_HUB_GROUPS,
  type UnifiedHubGroupId,
} from '../lib/workspaceHubNavigation';

interface UnifiedHubShellProps {
  activeView: AppViewId;
  openAgentBlockers?: number;
  onSelectView: (view: AppViewId) => void;
  children: React.ReactNode;
}

function renderTabIcon(viewId: AppViewId) {
  const cls = 'h-3.5 w-3.5 shrink-0 opacity-75';
  switch (viewId) {
    case 'guardrails':
      return <Shield className={cls} />;
    case 'agent-board':
      return <MessageCircle className={cls} />;
    case 'context-compactor':
      return <Archive className={cls} />;
    case 'active-project-readiness':
      return <ShieldCheck className={cls} />;
    case 'library':
      return <Library className={cls} />;
    case 'daily-notes':
      return <CalendarDays className={cls} />;
    case 'llm-wiki':
      return <BookMarked className={cls} />;
    case 'knowledge-graph':
      return <GitBranch className={cls} />;
    case 'notebooklm':
      return <BookOpen className={cls} />;
    case 'typed-objects':
      return <Shapes className={cls} />;
    case 'github-hub':
      return <GitBranch className={cls} />;
    case 'enterprise-hub':
      return <Sliders className={cls} />;
    case 'api-registry':
      return <Terminal className={cls} />;
    case 'external-databases':
      return <Network className={cls} />;
    case 'discord-bots':
      return <Bot className={cls} />;
    default:
      return null;
  }
}

export function UnifiedHubShell({
  activeView,
  openAgentBlockers = 0,
  onSelectView,
  children,
}: UnifiedHubShellProps) {
  const hubGroupId: UnifiedHubGroupId | null = resolveHubGroupForView(activeView);
  if (!hubGroupId) {
    return <>{children}</>;
  }

  const group = UNIFIED_HUB_GROUPS[hubGroupId];

  return (
    <div
      data-testid={`unified-hub-shell-${hubGroupId}`}
      className="flex min-h-full flex-col"
    >
      <div
        role="tablist"
        aria-label={`${group.label} sections`}
        className="sticky top-0 z-10 flex items-center gap-1 overflow-x-auto border-b border-black/[0.07] bg-white/85 px-4 backdrop-blur-md sm:px-6 dark:border-white/[0.08] dark:bg-[#191918]/60"
      >
        {group.tabs.map((tab) => {
          const isActive = tab.viewId === activeView;
          return (
            <button
              key={tab.viewId}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`hub-tab-${tab.viewId}`}
              title={tab.description}
              onClick={() => onSelectView(tab.viewId)}
              className={`relative -mb-px flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-[13px] whitespace-nowrap transition-colors ${
                isActive
                  ? 'border-[#2F2E2B] font-semibold text-[#1F1E1C] dark:border-[#F1F1EF] dark:text-[#F7F6F3]'
                  : 'border-transparent font-medium text-[#6B6963] hover:text-[#2F2E2B] dark:text-[#9B9A97] dark:hover:text-[#E6E5E1]'
              }`}
            >
              {renderTabIcon(tab.viewId)}
              <span>{tab.label}</span>
              {tab.viewId === 'agent-board' && openAgentBlockers > 0 && (
                <span
                  data-testid="hub-tab-blockers-count"
                  className="font-mono text-[11px] font-semibold tabular-nums text-red-600 dark:text-red-400"
                >
                  {openAgentBlockers}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
