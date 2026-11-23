import type { TriggerActionSpec, TriggerCondition, TriggerEventType } from '../types/notion';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Safely reads a nested dot-path property from an event payload without prototype traversal.
 */
export function readPayloadPath(payload: Record<string, unknown>, dotPath: string): unknown {
  const parts = dotPath.split('.').filter(Boolean);
  let cursor: unknown = payload;
  for (const part of parts) {
    if (FORBIDDEN_SEGMENTS.has(part)) return undefined;
    if (cursor === null || typeof cursor !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cursor, part)) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

/**
 * Evaluates a list of declarative trigger conditions (logical AND) with zero eval().
 * Supports template variables inside condition values (e.g. thread.toAgent eq {author.name}).
 */
export function evaluateTriggerConditions(
  conditions: TriggerCondition[],
  payload: Record<string, unknown>
): boolean {
  for (const cond of conditions) {
    const actual = readPayloadPath(payload, cond.field);
    const resolvedValue =
      typeof cond.value === 'string' && cond.value.includes('{')
        ? renderActionTemplate(cond.value, payload)
        : cond.value;

    if (cond.operator === 'eq') {
      if (String(actual ?? '').toLowerCase() !== String(resolvedValue).toLowerCase()) return false;
    } else if (cond.operator === 'neq') {
      if (String(actual ?? '').toLowerCase() === String(resolvedValue).toLowerCase()) return false;
    } else if (cond.operator === 'contains') {
      if (!String(actual ?? '').toLowerCase().includes(String(resolvedValue).toLowerCase())) {
        return false;
      }
    } else if (cond.operator === 'gt') {
      const n = Number(actual);
      if (!Number.isFinite(n) || n <= Number(resolvedValue)) return false;
    } else if (cond.operator === 'lt') {
      const n = Number(actual);
      if (!Number.isFinite(n) || n >= Number(resolvedValue)) return false;
    } else if (cond.operator === 'in') {
      const list = Array.isArray(resolvedValue)
        ? resolvedValue.map((v) => String(v).toLowerCase())
        : String(resolvedValue)
            .split(',')
            .map((v) => v.trim().toLowerCase());
      if (!list.includes(String(actual ?? '').toLowerCase())) return false;
    }
  }
  return true;
}

/**
 * Safe template substitution for trigger and action string params using either {path.to.field} or {{path.to.field}} syntax.
 */
export function renderActionTemplate(
  template: string,
  payload: Record<string, unknown>
): string {
  return template.replace(
    /\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\}\}|\{\s*([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\}/g,
    (_match, doublePath: string | undefined, singlePath: string | undefined) => {
      const pathKey = doublePath || singlePath || '';
      const value = readPayloadPath(payload, pathKey);
      return value === undefined || value === null ? '' : String(value);
    }
  );
}

export interface BuiltinAutomationTemplate {
  slug: string;
  name: string;
  description: string;
  eventType: TriggerEventType;
  conditions: TriggerCondition[];
  actions: TriggerActionSpec[];
}

export const BUILTIN_AUTOMATION_TEMPLATES: BuiltinAutomationTemplate[] = [
  {
    slug: 'pr-merged-resolve-thread',
    name: 'GitHub PR Merged → Verify & Resolve Linked Board Thread',
    description:
      'When a linked GitHub Pull Request is merged, automatically mark the linked Agent Board row VERIFIED with Awaiting=Nobody so the Board Clerk can retire it after the 6h hold.',
    eventType: 'github.pr_merged',
    conditions: [{ field: 'github.state', operator: 'eq', value: 'merged' }],
    actions: [
      {
        type: 'update_thread_fields',
        params: { status: 'resolved', verdict: 'VERIFIED', awaitingActor: 'Nobody' },
      },
      {
        type: 'post_system_comment',
        params: {
          body: 'Linked GitHub PR #{{github.number}} (`{{github.title}}`) merged. Marked `VERIFIED` and set `Awaiting: Nobody` for 6-hour Board Clerk retirement hold.',
        },
      },
    ],
  },
  {
    slug: 'critical-blocker-escalator',
    name: 'Critical Blocker Escalation & Workflow Dispatch',
    description:
      'When any critical blocker thread is created, post an escalation checklist and trigger the workspace quality-gate Folio Action automatically.',
    eventType: 'thread.created',
    conditions: [
      { field: 'thread.kind', operator: 'eq', value: 'blocker' },
      { field: 'thread.priority', operator: 'in', value: ['critical', 'high'] },
    ],
    actions: [
      {
        type: 'post_system_comment',
        params: {
          body: 'Automated Escalation: Critical blocker detected on `{{thread.gitBranch}}`. Owner `{{thread.toAgent}}` notified; running workspace quality gate.',
        },
      },
      {
        type: 'dispatch_workflow',
        params: { workflowSlug: 'sync-github-issues-to-agents' },
      },
    ],
  },
  {
    slug: 'high-comment-rotation-guard',
    name: '30+ Comment Thread Rotation Watcher (Zero-LLM Clerk)',
    description:
      'Monitors active handoff threads as replies arrive and flags threads exceeding 30 comments so owners designate a clean successor without losing history.',
    eventType: 'thread.message_posted',
    conditions: [{ field: 'thread.messageCount', operator: 'gt', value: 30 }],
    actions: [
      {
        type: 'add_clerk_flag',
        params: {
          code: 'NEEDS_SUCCESSOR_THREAD',
          message:
            'Thread exceeded 30 comments. Please link a successor thread instead of letting the thread bloat.',
        },
      },
    ],
  },
  {
    slug: 'post-resolution-clerk-audit',
    name: 'Auto-Audit Board Hygiene After Resolution',
    description:
      'Runs a non-destructive Board Clerk dry-run check whenever a thread is resolved to keep active row counts and 300-char Details summaries tracked.',
    eventType: 'thread.resolved',
    conditions: [{ field: 'thread.status', operator: 'eq', value: 'resolved' }],
    actions: [
      {
        type: 'run_board_clerk',
        params: { mode: 'dry_run' },
      },
    ],
  },
];
