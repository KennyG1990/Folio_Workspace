import type { DatabaseViewType } from '../types/notion';

export interface FriendlyRevisionDisplay {
  shortLabel: string;
  technicalDetail: string;
}

/**
 * Formats raw HLC timestamps, ISO dates, git commit SHAs, or semver tags into
 * friendly, human-readable labels while preserving the full technical string
 * for hover tooltips and deep inspection.
 */
export function formatFriendlyRevisionLabel(
  rawRevision: string | undefined | null,
  nowMs: number = Date.now()
): FriendlyRevisionDisplay {
  const trimmed = (rawRevision ?? '').trim();
  if (!trimmed) {
    return {
      shortLabel: 'Current version',
      technicalDetail: 'Current workspace state',
    };
  }

  // Semver or release tag (e.g. v1.4.2-rc1)
  if (/^v\d+\.\d+/i.test(trimmed)) {
    return {
      shortLabel: trimmed,
      technicalDetail: `Release ${trimmed}`,
    };
  }

  // Short or full hexadecimal Git commit SHA (7-40 chars)
  if (/^[0-9a-f]{7,40}$/i.test(trimmed)) {
    return {
      shortLabel: `commit ${trimmed.slice(0, 7)}`,
      technicalDetail: `Git commit ${trimmed}`,
    };
  }

  // HLC or ISO timestamp (e.g. "2026-11-23T18:04:12.000Z-0001-nodeA" or "2026-11-23T18:04:12Z")
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/);
  if (isoMatch) {
    const parsedMs = Date.parse(isoMatch[1]);
    if (Number.isFinite(parsedMs)) {
      const diffMs = Math.max(0, nowMs - parsedMs);
      const mins = Math.floor(diffMs / 60000);
      if (mins < 2) {
        return {
          shortLabel: 'Updated just now',
          technicalDetail: `Revision ${trimmed}`,
        };
      }
      if (mins < 60) {
        return {
          shortLabel: `Updated ${mins}m ago`,
          technicalDetail: `Revision ${trimmed}`,
        };
      }
      const hours = Math.floor(mins / 60);
      if (hours < 24) {
        return {
          shortLabel: `Updated ${hours}h ago`,
          technicalDetail: `Revision ${trimmed}`,
        };
      }
      const dateObj = new Date(parsedMs);
      const monthNames = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      const formatted = `${monthNames[dateObj.getUTCMonth()]} ${dateObj.getUTCDate()}`;
      return {
        shortLabel: formatted,
        technicalDetail: `Revision ${trimmed}`,
      };
    }
  }

  // Numeric epoch or sequence revision
  if (/^\d{10,15}/.test(trimmed)) {
    const epochNum = Number(trimmed.slice(0, 13));
    if (Number.isFinite(epochNum) && epochNum > 1_600_000_000_000) {
      const dateObj = new Date(epochNum);
      const monthNames = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      return {
        shortLabel: `${monthNames[dateObj.getUTCMonth()]} ${dateObj.getUTCDate()}`,
        technicalDetail: `Revision ${trimmed}`,
      };
    }
  }

  // Fallback for custom identifiers (e.g. "d20-r4")
  const compact = trimmed.length > 16 ? `${trimmed.slice(0, 14)}…` : trimmed;
  return {
    shortLabel: compact,
    technicalDetail: trimmed,
  };
}

/**
 * Converts internal proposal/receipt outcome enum codes into calm, friendly prose.
 */
export function formatFriendlyOutcomeLabel(outcome: string | undefined | null): string {
  switch ((outcome ?? '').toLowerCase()) {
    case 'applied':
    case 'approved':
      return 'Applied';
    case 'revision_requested':
      return 'Changes requested';
    case 'conflict':
      return 'Needs conflict check';
    case 'denied':
    case 'dismissed':
      return 'Dismissed';
    case 'pending':
      return 'Ready for review';
    default:
      return outcome ? outcome.replace(/_/g, ' ') : 'Recorded';
  }
}

export interface DatabaseLayoutMetadata {
  id: DatabaseViewType;
  label: string;
  shortLabel: string;
  description: string;
}

export const DATABASE_LAYOUT_OPTIONS: readonly DatabaseLayoutMetadata[] = [
  {
    id: 'table',
    label: 'Table',
    shortLabel: 'Table',
    description: 'Structured rows, formulas, and quick cell editing',
  },
  {
    id: 'board',
    label: 'Board',
    shortLabel: 'Board',
    description: 'Kanban columns grouped by status or category',
  },
  {
    id: 'list',
    label: 'List',
    shortLabel: 'List',
    description: 'Clean, distraction-free reading list',
  },
  {
    id: 'gallery',
    label: 'Gallery',
    shortLabel: 'Gallery',
    description: 'Visual cards with note previews',
  },
  {
    id: 'timeline',
    label: 'Timeline',
    shortLabel: 'Timeline',
    description: 'Chronological schedule across dates',
  },
  {
    id: 'canvas',
    label: 'Summary Canvas',
    shortLabel: 'Canvas',
    description: 'Interactive KPIs and live breakdowns',
  },
  {
    id: 'split',
    label: 'Sheet + Canvas',
    shortLabel: 'Split',
    description: 'Side-by-side table and live chart summary',
  },
];

export function getDatabaseLayoutMeta(layout: DatabaseViewType | string): DatabaseLayoutMetadata {
  const found = DATABASE_LAYOUT_OPTIONS.find((item) => item.id === layout);
  return found ?? DATABASE_LAYOUT_OPTIONS[0];
}

export type ProjectInspectorTabId = 'verification' | 'proposals' | 'sync' | 'brief';

export interface ProjectInspectorTabSummary {
  id: ProjectInspectorTabId;
  label: string;
  badgeCount: number;
  needsAttention: boolean;
}

export interface ProjectInspectorSummaryResult {
  tabs: ProjectInspectorTabSummary[];
  recommendedInitialTab: ProjectInspectorTabId | null;
  totalAttentionCount: number;
}

/**
 * Summarizes deep technical panels on a Project page into a clean macOS-style
 * segmented bar: calm and collapsed by default unless an active proposal conflict
 * requires immediate review, while keeping every proof, diff, sync authority,
 * and scoped agent brief 1 click away.
 */
export function computeProjectInspectorSummary(params: {
  evidenceCount: number;
  openEvidenceCount: number;
  proposalCount: number;
  actionableProposalCount: number;
  conflictProposalCount: number;
  externalFieldCount: number;
  staleExternalCount: number;
  hasResumeBrief: boolean;
  briefContradictionCount: number;
  briefAged: boolean;
}): ProjectInspectorSummaryResult {
  const tabs: ProjectInspectorTabSummary[] = [];

  if (params.evidenceCount > 0) {
    tabs.push({
      id: 'verification',
      label: 'Verification',
      badgeCount: params.evidenceCount,
      needsAttention: params.openEvidenceCount > 0,
    });
  }

  if (params.proposalCount > 0) {
    tabs.push({
      id: 'proposals',
      label: 'Proposals',
      badgeCount: params.proposalCount,
      needsAttention: params.actionableProposalCount > 0 || params.conflictProposalCount > 0,
    });
  }

  if (params.externalFieldCount > 0) {
    tabs.push({
      id: 'sync',
      label: 'Field Sync',
      badgeCount: params.externalFieldCount,
      needsAttention: params.staleExternalCount > 0,
    });
  }

  if (params.hasResumeBrief) {
    tabs.push({
      id: 'brief',
      label: 'Resume Brief',
      badgeCount: params.briefContradictionCount,
      needsAttention: params.briefContradictionCount > 0 || params.briefAged,
    });
  }

  const totalAttentionCount =
    params.openEvidenceCount +
    params.actionableProposalCount +
    params.staleExternalCount +
    params.briefContradictionCount;

  // Keep the page calm by default (collapsed overview card + full writing space),
  // auto-opening only when a competing proposal conflict demands immediate eye contact.
  const recommendedInitialTab: ProjectInspectorTabId | null =
    params.conflictProposalCount > 0 && params.proposalCount > 0 ? 'proposals' : null;

  return {
    tabs,
    recommendedInitialTab,
    totalAttentionCount,
  };
}
