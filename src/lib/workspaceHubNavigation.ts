import type { AppViewId } from '../types/notion';
import type { WorkspacePersonaId } from './meetingAndPersonaEngine';

export type UnifiedHubGroupId = 'mission-control' | 'knowledge' | 'integrations';

export type PrimarySidebarNavKey =
  | 'home'
  | 'mission-control'
  | 'projects'
  | 'knowledge'
  | 'integrations'
  | 'meetings'
  | 'jarvis-agent'
  | 'clients';

export interface UnifiedHubTabSpec {
  viewId: AppViewId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface UnifiedHubGroupSpec {
  id: UnifiedHubGroupId;
  label: string;
  defaultView: AppViewId;
  tabs: readonly UnifiedHubTabSpec[];
}

export const UNIFIED_HUB_GROUPS: Record<UnifiedHubGroupId, UnifiedHubGroupSpec> = {
  'mission-control': {
    id: 'mission-control',
    label: 'Mission Control',
    defaultView: 'guardrails',
    tabs: [
      {
        viewId: 'guardrails',
        label: 'Guardrails & Pilot',
        shortLabel: 'Guardrails',
        description: 'Turn-0 packet, autonomy pilot, GitHub setup pack, rules, locks, and incidents',
      },
      {
        viewId: 'agent-board',
        label: 'Board & Handoffs',
        shortLabel: 'Handoffs',
        description: 'Structured agent threads, blockers, approvals, and cross-session continuity',
      },
      {
        viewId: 'context-compactor',
        label: 'Compactor & Cold Vault',
        shortLabel: 'Compactor',
        description: 'Keep working pages compact while preserving lossless archives in the Cold Vault',
      },
      {
        viewId: 'active-project-readiness',
        label: 'Readiness',
        shortLabel: 'Readiness',
        description: 'Active-project migration verification, sync health, and attachment integrity',
      },
    ],
  },
  knowledge: {
    id: 'knowledge',
    label: 'Knowledge',
    defaultView: 'library',
    tabs: [
      {
        viewId: 'library',
        label: 'Library & Pages',
        shortLabel: 'Library',
        description: 'All workspace pages, databases, templates, and reusable agent skills',
      },
      {
        viewId: 'daily-notes',
        label: 'Daily Notes',
        shortLabel: 'Daily Notes',
        description: 'Chronological daily engineering logs and quick timeline entries',
      },
      {
        viewId: 'llm-wiki',
        label: 'LLM Wiki',
        shortLabel: 'LLM Wiki',
        description: 'Synthesized knowledge base articles linked back to canonical pages',
      },
      {
        viewId: 'knowledge-graph',
        label: 'Knowledge Graph',
        shortLabel: 'Graph',
        description: 'Backlinks, unlinked mentions, and workspace structure map',
      },
      {
        viewId: 'notebooklm',
        label: 'NotebookLM',
        shortLabel: 'NotebookLM',
        description: 'Curated research packets and external notebook digests',
      },
      {
        viewId: 'typed-objects',
        label: 'Typed Objects',
        shortLabel: 'Objects',
        description: 'Structured schema registry for decisions, specs, runbooks, and people',
      },
    ],
  },
  integrations: {
    id: 'integrations',
    label: 'Integrations',
    defaultView: 'github-hub',
    tabs: [
      {
        viewId: 'github-hub',
        label: 'GitHub & Agent Scale',
        shortLabel: 'GitHub',
        description: 'Repository mirror, branch protection, actions bridge, and secrets vault',
      },
      {
        viewId: 'enterprise-hub',
        label: 'Automations & Backups',
        shortLabel: 'Automations',
        description: 'Scheduled rules, audit trail, backups, and storage health',
      },
      {
        viewId: 'api-registry',
        label: 'API & MCP Registry',
        shortLabel: 'API & MCP',
        description: 'Live MCP tool catalog, OAuth scopes, and endpoint documentation',
      },
      {
        viewId: 'external-databases',
        label: 'External Databases',
        shortLabel: 'Databases',
        description: 'Connect and import external SQL/data tables into Folio databases',
      },
      {
        viewId: 'discord-bots',
        label: 'Discord Bots',
        shortLabel: 'Discord',
        description: 'Optional Discord bot bridges and channel notifications',
      },
    ],
  },
};

const VIEW_TO_HUB_GROUP: Partial<Record<AppViewId, UnifiedHubGroupId>> = {};
for (const group of Object.values(UNIFIED_HUB_GROUPS)) {
  for (const tab of group.tabs) {
    VIEW_TO_HUB_GROUP[tab.viewId] = group.id;
  }
}

export function resolveHubGroupForView(view: AppViewId): UnifiedHubGroupId | null {
  return VIEW_TO_HUB_GROUP[view] ?? null;
}

export function getPrimaryNavActiveKey(view: AppViewId): PrimarySidebarNavKey | null {
  const hubGroup = resolveHubGroupForView(view);
  if (hubGroup) return hubGroup;

  switch (view) {
    case 'home':
    case 'projects':
    case 'meetings':
    case 'jarvis-agent':
    case 'clients':
      return view;
    default:
      return null;
  }
}

export function formatTopBarViewTitle(
  view: AppViewId,
  agentDisplayName = 'Jarvis'
): { parentLabel: string | null; label: string } {
  const hubGroupId = resolveHubGroupForView(view);
  if (hubGroupId) {
    const group = UNIFIED_HUB_GROUPS[hubGroupId];
    const tab = group.tabs.find((item) => item.viewId === view);
    if (!tab) return { parentLabel: null, label: group.label };
    if (tab.viewId === group.defaultView) {
      return { parentLabel: null, label: group.label };
    }
    return { parentLabel: group.label, label: tab.label };
  }

  switch (view) {
    case 'home':
      return { parentLabel: null, label: 'Home' };
    case 'projects':
      return { parentLabel: null, label: 'Projects' };
    case 'meetings':
      return { parentLabel: null, label: 'Meetings' };
    case 'clients':
      return { parentLabel: null, label: 'Clients' };
    case 'jarvis-agent':
      return { parentLabel: null, label: agentDisplayName };
    case 'guide':
      return { parentLabel: null, label: 'Guide & Handbook' };
    case 'page':
    default:
      return { parentLabel: null, label: 'Page' };
  }
}

export interface WorkspaceBootGateInput {
  authLoaded: boolean;
  hasAuthUser: boolean;
  accountCount: number;
  publicDemoMode: boolean;
  offlineBypass: boolean;
  sandboxActive: boolean;
  showAuthScreen: boolean;
  landingRequested: boolean;
}

/**
 * Determines whether Folio should skip the public SaaS marketing landing page and
 * boot directly into the live workspace.
 *
 * Security invariant (fail-closed):
 * - If real user accounts exist (`accountCount > 0`) and the caller is not signed in
 *   (and not explicitly in local sandbox/offline bypass), NEVER auto-boot past auth.
 * - If `publicDemoMode === true`, keep the public storefront unless explicitly in
 *   sandbox or signed in.
 * - If `?landing=1` is requested (`landingRequested === true`), allow viewing the
 *   landing page when unauthenticated and not in sandbox.
 */
export function shouldBypassPublicLandingGate(input: WorkspaceBootGateInput): boolean {
  if (input.hasAuthUser || input.offlineBypass || input.sandboxActive) {
    return true;
  }
  if (!input.authLoaded || input.showAuthScreen || input.landingRequested) {
    return false;
  }
  if (input.publicDemoMode) {
    return false;
  }
  return input.accountCount === 0;
}

/**
 * Clients CRM tab defaults to visible for Client/Business workspaces and opt-in
 * (hidden by default) for Engineering/R&D, Creator, and Personal workspaces unless
 * the user explicitly toggled it in Customize.
 */
export function resolveClientsTabVisibility(
  personaId: WorkspacePersonaId,
  explicitPreference: boolean | null
): boolean {
  if (typeof explicitPreference === 'boolean') {
    return explicitPreference;
  }
  return personaId === 'business';
}
