import type { AutomationTriggerExecutionRecord } from '../types/notion';
import { readPayloadPath } from './eventEngine';

export interface TemplateVariableDef {
  path: string;
  token: string;
  category: 'Page' | 'Author' | 'Thread' | 'Block' | 'GitHub' | 'System';
  description: string;
  sampleValue: string;
}

export const TEMPLATE_VARIABLE_CATALOG: TemplateVariableDef[] = [
  {
    path: 'page.title',
    token: '{page.title}',
    category: 'Page',
    description: 'Title of the updated or target workspace page',
    sampleValue: 'Engineering RFC: CRDT Sync',
  },
  {
    path: 'page.id',
    token: '{page.id}',
    category: 'Page',
    description: 'Unique page identifier',
    sampleValue: 'page_rfc_crdt',
  },
  {
    path: 'author.name',
    token: '{author.name}',
    category: 'Author',
    description: 'Name of the user or agent who triggered the event',
    sampleValue: 'Alex Chen',
  },
  {
    path: 'author.role',
    token: '{author.role}',
    category: 'Author',
    description: 'Role or agent provider (human, claude, codex)',
    sampleValue: 'lead-engineer',
  },
  {
    path: 'thread.title',
    token: '{thread.title}',
    category: 'Thread',
    description: 'Agent Board thread title',
    sampleValue: 'Fix WebSocket reconnect race in sync daemon',
  },
  {
    path: 'thread.status',
    token: '{thread.status}',
    category: 'Thread',
    description: 'Current thread status (open, claimed, blocked, resolved)',
    sampleValue: 'blocked',
  },
  {
    path: 'thread.toAgent',
    token: '{thread.toAgent}',
    category: 'Thread',
    description: 'Assigned owner or target agent',
    sampleValue: 'codex-swe',
  },
  {
    path: 'thread.priority',
    token: '{thread.priority}',
    category: 'Thread',
    description: 'Priority level (critical, high, medium, low)',
    sampleValue: 'high',
  },
  {
    path: 'thread.gitBranch',
    token: '{thread.gitBranch}',
    category: 'Thread',
    description: 'Associated Git branch name',
    sampleValue: 'fix/ws-reconnect',
  },
  {
    path: 'status.to',
    token: '{status.to}',
    category: 'Thread',
    description: 'New status value on status.changed events',
    sampleValue: 'resolved',
  },
  {
    path: 'block.tag',
    token: '{block.tag}',
    category: 'Block',
    description: 'Tag matched on block.tagged events',
    sampleValue: 'urgent',
  },
  {
    path: 'block.text',
    token: '{block.text}',
    category: 'Block',
    description: 'Excerpt of the tagged workspace block',
    sampleValue: 'Escalate database backup check before release',
  },
  {
    path: 'github.number',
    token: '{github.number}',
    category: 'GitHub',
    description: 'GitHub PR or issue number',
    sampleValue: '42',
  },
  {
    path: 'github.title',
    token: '{github.title}',
    category: 'GitHub',
    description: 'GitHub PR or issue title',
    sampleValue: 'Add encrypted Drive snapshot verification',
  },
  {
    path: 'timestamp',
    token: '{timestamp}',
    category: 'System',
    description: 'ISO-8601 UTC timestamp of event execution',
    sampleValue: '2026-11-22T22:15:00Z',
  },
];

export const SAMPLE_TEMPLATE_PAYLOAD: Record<string, unknown> = {
  page: {
    id: 'page_rfc_crdt',
    title: 'Engineering RFC: CRDT Sync',
    updatedAt: '2026-11-22T22:15:00Z',
  },
  author: {
    name: 'Alex Chen',
    role: 'lead-engineer',
  },
  thread: {
    id: 'thr_demo_01',
    title: 'Fix WebSocket reconnect race in sync daemon',
    status: 'blocked',
    toAgent: 'codex-swe',
    priority: 'high',
    gitBranch: 'fix/ws-reconnect',
  },
  status: {
    to: 'resolved',
  },
  block: {
    tag: 'urgent',
    type: 'callout',
    text: 'Escalate database backup check before release',
  },
  github: {
    number: 42,
    title: 'Add encrypted Drive snapshot verification',
    state: 'merged',
  },
  timestamp: '2026-11-22T22:15:00Z',
};

const KNOWN_VAR_PATHS = new Set(TEMPLATE_VARIABLE_CATALOG.map((v) => v.path));
const FORBIDDEN_PATH_RE = /(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$)/i;

// Matches either {{path.to.field}} or {path.to.field} where path is a dotted identifier
// (e.g., {page.title}, {author.name}, {timestamp}, {{thread.title}}).
// Does NOT match JSON object literals like {"key": "value"} because quotes/colons are excluded.
const TEMPLATE_TOKEN_RE = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\}\}|\{\s*([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\}/g;

/**
 * Extracts all unique template variable paths referenced in either {var.path} or {{var.path}} syntax.
 */
export function extractTemplateVariables(template: string): string[] {
  if (!template) return [];
  const found = new Set<string>();
  TEMPLATE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TEMPLATE_TOKEN_RE.exec(template)) !== null) {
    const pathKey = match[1] || match[2];
    if (pathKey) found.add(pathKey);
  }
  return Array.from(found);
}

/**
 * Validates template variables against known catalog paths and prototype-pollution guards.
 */
export function validateTemplateVariables(template: string): {
  usedVariables: string[];
  unknownVariables: string[];
  blockedVariables: string[];
} {
  const usedVariables = extractTemplateVariables(template);
  const unknownVariables: string[] = [];
  const blockedVariables: string[] = [];

  for (const pathKey of usedVariables) {
    if (FORBIDDEN_PATH_RE.test(pathKey)) {
      blockedVariables.push(pathKey);
    } else if (!KNOWN_VAR_PATHS.has(pathKey)) {
      unknownVariables.push(pathKey);
    }
  }

  return { usedVariables, unknownVariables, blockedVariables };
}

/**
 * Safely renders both {path.to.field} and {{path.to.field}} template variables against an event payload.
 */
export function renderTemplateString(
  template: string,
  payload: Record<string, unknown>
): string {
  if (!template) return '';
  return template.replace(
    TEMPLATE_TOKEN_RE,
    (_match, doublePath: string | undefined, singlePath: string | undefined) => {
      const pathKey = doublePath || singlePath || '';
      if (!pathKey || FORBIDDEN_PATH_RE.test(pathKey)) return '';
      const value = readPayloadPath(payload, pathKey);
      return value === undefined || value === null ? '' : String(value);
    }
  );
}

export interface ExecutionLogFilters {
  query: string;
  status: 'all' | 'success' | 'error' | 'skipped';
  eventType: string;
  ruleId: string;
}

export interface ExecutionLogStats {
  total: number;
  successCount: number;
  errorCount: number;
  skippedCount: number;
  successRatePct: number;
  avgDurationMs: number;
}

/**
 * Pure filter function for the Enterprise Hub Workflow Execution Logs view.
 */
export function filterExecutionLogs(
  executions: AutomationTriggerExecutionRecord[],
  filters: ExecutionLogFilters
): AutomationTriggerExecutionRecord[] {
  const q = filters.query.trim().toLowerCase();

  return executions.filter((exec) => {
    if (filters.status !== 'all' && exec.status !== filters.status) return false;
    if (filters.eventType !== 'all' && exec.eventType !== filters.eventType) return false;
    if (filters.ruleId !== 'all' && exec.ruleId !== filters.ruleId) return false;

    if (q) {
      const haystack = [
        exec.ruleName || '',
        exec.eventType,
        exec.status,
        exec.summary,
        ...(exec.logs || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function computeExecutionLogStats(
  executions: AutomationTriggerExecutionRecord[]
): ExecutionLogStats {
  const total = executions.length;
  if (total === 0) {
    return {
      total: 0,
      successCount: 0,
      errorCount: 0,
      skippedCount: 0,
      successRatePct: 100,
      avgDurationMs: 0,
    };
  }

  let successCount = 0;
  let errorCount = 0;
  let skippedCount = 0;
  let durationSum = 0;

  for (const e of executions) {
    if (e.status === 'success') successCount += 1;
    else if (e.status === 'error') errorCount += 1;
    else skippedCount += 1;
    durationSum += Number(e.durationMs) || 0;
  }

  return {
    total,
    successCount,
    errorCount,
    skippedCount,
    successRatePct: Math.round((successCount / total) * 100),
    avgDurationMs: Math.round(durationSum / total),
  };
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportExecutionLogsToCsv(
  executions: AutomationTriggerExecutionRecord[]
): string {
  const headers = ['Timestamp', 'Status', 'Rule Name', 'Event Type', 'Duration (ms)', 'Summary'];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const e of executions) {
    lines.push(
      [
        e.createdAt,
        e.status,
        e.ruleName || e.ruleId,
        e.eventType,
        e.durationMs,
        e.summary,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return lines.join('\n');
}
