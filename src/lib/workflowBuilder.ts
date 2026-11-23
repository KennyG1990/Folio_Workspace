import type {
  AutomationTriggerRuleRecord,
  TriggerActionSpec,
  TriggerCondition,
  TriggerEventType,
  WorkflowChainNode,
  WorkflowNodeCategory,
} from '../types/notion';

export interface PaletteBlockDef {
  kind: string;
  category: WorkflowNodeCategory;
  label: string;
  description: string;
  defaultParams: Record<string, string | number | boolean>;
}

export interface WorkflowPresetChain {
  id: string;
  name: string;
  description: string;
  nodes: Omit<WorkflowChainNode, 'id'>[];
}

export const WORKFLOW_PALETTE: PaletteBlockDef[] = [
  // TRIGGERS
  {
    kind: 'status.changed',
    category: 'trigger',
    label: 'When status changes',
    description: 'Fires when a thread or row status transitions (e.g. Resolved, Blocked).',
    defaultParams: { eventType: 'status.changed', targetStatus: 'resolved' },
  },
  {
    kind: 'block.tagged',
    category: 'trigger',
    label: 'When block added with tag',
    description: 'Fires when a workspace page block or handoff includes a specific tag.',
    defaultParams: { eventType: 'block.tagged', tag: 'urgent' },
  },
  {
    kind: 'schedule.interval',
    category: 'trigger',
    label: 'Scheduled / Inactivity Check',
    description: 'Runs on a recurring cadence to detect inactive or closed rows.',
    defaultParams: { eventType: 'schedule.interval', everyMinutes: 60 },
  },
  {
    kind: 'thread.blocked',
    category: 'trigger',
    label: 'When thread is blocked',
    description: 'Fires immediately when an agent marks an engineering thread as blocked.',
    defaultParams: { eventType: 'thread.blocked' },
  },
  {
    kind: 'page.updated',
    category: 'trigger',
    label: 'When page is updated',
    description: 'Fires when a workspace page is edited; exposes {page.title} and {author.name}.',
    defaultParams: { eventType: 'page.updated', titleContains: '' },
  },
  {
    kind: 'github.pr_merged',
    category: 'trigger',
    label: 'When GitHub PR is merged',
    description: 'Fires when a linked GitHub Pull Request merges cleanly.',
    defaultParams: { eventType: 'github.pr_merged' },
  },

  // CONDITIONS & WAIT GATES
  {
    kind: 'condition_filter',
    category: 'condition',
    label: 'Filter condition (IF)',
    description: 'Only continue the chain if a field matches an exact rule.',
    defaultParams: { field: 'thread.verdict', operator: 'eq', value: 'VERIFIED' },
  },
  {
    kind: 'wait_duration',
    category: 'wait',
    label: 'Wait / Hold duration',
    description: 'Enforce a safety hold (e.g. 6 hours before retiring, 30m edit cooldown).',
    defaultParams: { hours: 6, respectCooldownMinutes: 30 },
  },

  // ACTIONS
  {
    kind: 'archive_row',
    category: 'action',
    label: 'Archive row (verbatim backup)',
    description: 'Saves a SHA-256 verified verbatim archive copy, then retires non-protected rows.',
    defaultParams: { preserveVerbatimCopy: true, protectStandingRows: true },
  },
  {
    kind: 'cleanup_inactive_rows',
    category: 'action',
    label: 'Cleanup inactive rows (Clerk)',
    description: 'Enforces the 20-row cap, trims Details over 300 chars, and queues eligible rows.',
    defaultParams: { maxDetailsChars: 300, activeCap: 20, mode: 'execute' },
  },
  {
    kind: 'move_to_board',
    category: 'action',
    label: 'Move to board / channel',
    description: 'Routes the matching thread to a target Agent Board channel.',
    defaultParams: { targetChannelSlug: 'ci-and-blockers', targetAgent: 'codex-swe' },
  },
  {
    kind: 'notify_webhook',
    category: 'action',
    label: 'Notify Slack / Webhook',
    description: 'Posts a structured JSON alert to a public HTTPS Slack or team webhook.',
    defaultParams: {
      url: 'https://hooks.slack.com/services/T000/B000/REPLACE_ME',
      message: 'Folio alert: {{thread.title}} ({{thread.status}})',
    },
  },
  {
    kind: 'update_thread_fields',
    category: 'action',
    label: 'Update row fields',
    description: 'Set status, verdict (VERIFIED/WITHDRAWN), or Awaiting actor cleanly.',
    defaultParams: { status: 'resolved', verdict: 'VERIFIED', awaitingActor: 'Nobody' },
  },
  {
    kind: 'update_page',
    category: 'action',
    label: 'Update / Append Page',
    description: 'Dynamically updates or appends Markdown to a page using {page.title} and {author.name}.',
    defaultParams: {
      targetPageTitle: '{page.title}',
      appendMarkdown: 'Automated update logged by {author.name} at {timestamp}.',
    },
  },
  {
    kind: 'post_system_comment',
    category: 'action',
    label: 'Post automated note',
    description: 'Appends a templated Markdown update directly to the thread.',
    defaultParams: {
      body: 'Automated update by {author.name} on {page.title} ({thread.title}).',
    },
  },
];

export const WORKFLOW_PRESETS: WorkflowPresetChain[] = [
  {
    id: 'retire-after-6h',
    name: 'Retire Verified Rows After 6 Hours (Board Clerk)',
    description:
      'Matches verified closed rows with Awaiting=Nobody, waits 6 hours (respecting the 30m edit cooldown), saves a verbatim copy, and archives the row.',
    nodes: [
      {
        category: 'trigger',
        kind: 'status.changed',
        label: 'When status changes',
        summary: 'Status changes to resolved',
        params: { eventType: 'status.changed', targetStatus: 'resolved' },
      },
      {
        category: 'condition',
        kind: 'condition_filter',
        label: 'Filter condition (IF)',
        summary: 'thread.verdict eq VERIFIED',
        params: { field: 'thread.verdict', operator: 'eq', value: 'VERIFIED' },
      },
      {
        category: 'wait',
        kind: 'wait_duration',
        label: 'Wait / Hold duration',
        summary: 'Hold 6h · 30m edit cooldown',
        params: { hours: 6, respectCooldownMinutes: 30 },
      },
      {
        category: 'action',
        kind: 'archive_row',
        label: 'Archive row (verbatim backup)',
        summary: 'Archive with SHA-256 verbatim copy',
        params: { preserveVerbatimCopy: true, protectStandingRows: true },
      },
    ],
  },
  {
    id: 'cleanup-inactive-rows',
    name: 'Cleanup Inactive Rows & Enforce 300-Char Cap',
    description:
      'Runs on a recurring schedule to compact oversized Details (>300 chars), flag 30+ comment threads, and protect standing channels.',
    nodes: [
      {
        category: 'trigger',
        kind: 'schedule.interval',
        label: 'Scheduled / Inactivity Check',
        summary: 'Every 60 minutes',
        params: { eventType: 'schedule.interval', everyMinutes: 60 },
      },
      {
        category: 'action',
        kind: 'cleanup_inactive_rows',
        label: 'Cleanup inactive rows (Clerk)',
        summary: 'Cap 20 active · 300-char Details trim',
        params: { maxDetailsChars: 300, activeCap: 20, mode: 'execute' },
      },
      {
        category: 'action',
        kind: 'post_system_comment',
        label: 'Post automated note',
        summary: 'Record Clerk hygiene summary',
        params: {
          body: 'Scheduled Board Clerk hygiene completed: inactive rows checked and oversized Details archived verbatim.',
        },
      },
    ],
  },
  {
    id: 'blocked-move-and-slack',
    name: 'When Status Changes to Blocked → Move Board & Notify',
    description:
      'Moves any newly blocked thread into #ci-and-blockers and sends an alert to Slack or an external webhook.',
    nodes: [
      {
        category: 'trigger',
        kind: 'status.changed',
        label: 'When status changes',
        summary: 'Status changes to blocked',
        params: { eventType: 'status.changed', targetStatus: 'blocked' },
      },
      {
        category: 'action',
        kind: 'move_to_board',
        label: 'Move to board / channel',
        summary: 'Move to #ci-and-blockers',
        params: { targetChannelSlug: 'ci-and-blockers', targetAgent: 'claude-architect' },
      },
      {
        category: 'action',
        kind: 'notify_webhook',
        label: 'Notify Slack / Webhook',
        summary: 'Send Slack / Webhook alert',
        params: {
          url: 'https://hooks.slack.com/services/T000/B000/REPLACE_ME',
          message: 'Blocker escalated on Folio: {{thread.title}}',
        },
      },
    ],
  },
  {
    id: 'tagged-block-route',
    name: 'When Block Added with Tag → Route to Board & Comment',
    description:
      'Watches for workspace blocks tagged #urgent and routes them straight to the engineering board.',
    nodes: [
      {
        category: 'trigger',
        kind: 'block.tagged',
        label: 'When block added with tag',
        summary: 'Block contains tag "urgent"',
        params: { eventType: 'block.tagged', tag: 'urgent' },
      },
      {
        category: 'action',
        kind: 'move_to_board',
        label: 'Move to board / channel',
        summary: 'Move to #backend-architecture',
        params: { targetChannelSlug: 'backend-architecture', targetAgent: 'codex-swe' },
      },
      {
        category: 'action',
        kind: 'post_system_comment',
        label: 'Post automated note',
        summary: 'Acknowledge #urgent routing',
        params: {
          body: 'Tagged block (`#{block.tag}`) by {author.name} on {page.title}. Routed to `#backend-architecture`.',
        },
      },
    ],
  },
  {
    id: 'page-update-dynamic-notify',
    name: 'Page Updated → Dynamic Log & Slack Notification',
    description:
      'Uses template variables ({page.title}, {author.name}, {timestamp}) to append an audit note to the page and send a dynamic notification.',
    nodes: [
      {
        category: 'trigger',
        kind: 'page.updated',
        label: 'When page is updated',
        summary: 'Any workspace page updated',
        params: { eventType: 'page.updated', titleContains: '' },
      },
      {
        category: 'action',
        kind: 'update_page',
        label: 'Update / Append Page',
        summary: 'Append to {page.title}',
        params: {
          targetPageTitle: '{page.title}',
          appendMarkdown: 'Revision verified by {author.name} on {timestamp}.',
        },
      },
      {
        category: 'action',
        kind: 'post_system_comment',
        label: 'Post automated note',
        summary: 'Notify board about {page.title}',
        params: {
          body: 'Page "{page.title}" was updated by {author.name} ({timestamp}).',
        },
      },
    ],
  },
];

let nodeSeq = 1;
export function createNodeId(prefix = 'node'): string {
  nodeSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${nodeSeq}`;
}

export function summarizeNode(
  kind: string,
  params: Record<string, string | number | boolean>
): string {
  switch (kind) {
    case 'status.changed':
      return `Status changes to ${String(params.targetStatus || 'any')}`;
    case 'block.tagged':
      return `Block contains tag "${String(params.tag || 'urgent')}"`;
    case 'schedule.interval':
      return `Every ${Number(params.everyMinutes || 60)} minutes`;
    case 'thread.blocked':
      return 'When any thread is marked blocked';
    case 'thread.resolved':
      return 'When any thread is resolved';
    case 'thread.created':
      return 'When a new handoff or blocker is created';
    case 'thread.message_posted':
      return 'When a reply is posted to a thread';
    case 'page.updated':
      return params.titleContains
        ? `Page title contains "${String(params.titleContains)}"`
        : 'When any workspace page is updated';
    case 'github.pr_merged':
      return 'When a linked GitHub PR is merged';
    case 'condition_filter':
      return `${String(params.field || 'thread.status')} ${String(params.operator || 'eq')} ${String(params.value ?? '')}`;
    case 'wait_duration':
      return `Hold ${Number(params.hours || 6)}h · ${Number(params.respectCooldownMinutes || 30)}m edit cooldown`;
    case 'archive_row':
      return params.preserveVerbatimCopy !== false
        ? 'Archive row with SHA-256 verbatim copy'
        : 'Archive row';
    case 'cleanup_inactive_rows':
      return `Cap ${Number(params.activeCap || 20)} active · ${Number(params.maxDetailsChars || 300)}-char Details`;
    case 'move_to_board':
      return `Move to #${String(params.targetChannelSlug || 'ci-and-blockers')}`;
    case 'update_page':
      return `Update "${String(params.targetPageTitle || '{page.title}').slice(0, 36)}"`;
    case 'notify_webhook':
      return params.url
        ? `Webhook → ${String(params.url).replace(/^https?:\/\//, '').slice(0, 34)}`
        : 'Configure Slack / Webhook URL';
    case 'update_thread_fields':
      return `Set ${[
        params.status ? `status=${params.status}` : '',
        params.verdict ? `verdict=${params.verdict}` : '',
        params.awaitingActor ? `awaiting=${params.awaitingActor}` : '',
      ]
        .filter(Boolean)
        .join(', ') || 'thread fields'}`;
    case 'post_system_comment':
      return String(params.body || 'Post automated note').slice(0, 56);
    case 'add_clerk_flag':
      return `Flag [${String(params.code || 'NEEDS_SUCCESSOR_THREAD')}]`;
    case 'run_board_clerk':
      return `Run Board Clerk (${String(params.mode || 'dry_run')})`;
    case 'dispatch_workflow':
      return `Dispatch workflow ${String(params.workflowSlug || 'default')}`;
    default:
      return kind;
  }
}

export function createNodeFromPalette(def: PaletteBlockDef): WorkflowChainNode {
  const params = { ...def.defaultParams };
  return {
    id: createNodeId(def.category),
    category: def.category,
    kind: def.kind,
    label: def.label,
    summary: summarizeNode(def.kind, params),
    params,
  };
}

/**
 * Inserts a node into a chain. Trigger nodes always replace slot 0 so every chain has one clean entry trigger.
 */
export function insertChainNode(
  nodes: WorkflowChainNode[],
  newNode: WorkflowChainNode,
  targetIndex?: number
): WorkflowChainNode[] {
  if (newNode.category === 'trigger') {
    const rest = nodes.filter((n) => n.category !== 'trigger');
    return [newNode, ...rest];
  }

  const next = [...nodes];
  const hasTriggerAtZero = next[0]?.category === 'trigger';
  const minIdx = hasTriggerAtZero ? 1 : 0;
  const clamped =
    targetIndex === undefined
      ? next.length
      : Math.max(minIdx, Math.min(targetIndex, next.length));
  next.splice(clamped, 0, newNode);
  return next;
}

/**
 * Reorders a node inside the chain via drag-and-drop while keeping the trigger anchored at index 0.
 */
export function reorderChainNodes(
  nodes: WorkflowChainNode[],
  fromIndex: number,
  toIndex: number
): WorkflowChainNode[] {
  if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= nodes.length) return nodes;
  if (nodes[fromIndex]?.category === 'trigger') return nodes;

  const hasTriggerAtZero = nodes[0]?.category === 'trigger';
  const clampedTo = Math.max(hasTriggerAtZero ? 1 : 0, Math.min(toIndex, nodes.length - 1));
  if (fromIndex === clampedTo) return nodes;

  const next = [...nodes];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTo, 0, moved);
  return next;
}

export function removeChainNode(nodes: WorkflowChainNode[], nodeId: string): WorkflowChainNode[] {
  return nodes.filter((n) => n.id !== nodeId);
}

export function updateChainNodeParams(
  nodes: WorkflowChainNode[],
  nodeId: string,
  patch: Record<string, string | number | boolean>
): WorkflowChainNode[] {
  return nodes.map((n) => {
    if (n.id !== nodeId) return n;
    const params = { ...n.params, ...patch };
    return {
      ...n,
      params,
      summary: summarizeNode(n.kind, params),
    };
  });
}

export interface CompiledTriggerPayload {
  name: string;
  description: string;
  eventType: TriggerEventType;
  conditions: TriggerCondition[];
  actions: TriggerActionSpec[];
  enabled: boolean;
}

/**
 * Compiles a visual drag-and-drop chain into the exact deterministic AutomationTriggerRule payload stored in SQLite.
 */
export function compileChainToRulePayload(
  name: string,
  description: string,
  nodes: WorkflowChainNode[],
  enabled = true
): { ok: true; payload: CompiledTriggerPayload } | { ok: false; error: string } {
  const trimmedName = name.trim();
  if (trimmedName.length < 2) {
    return { ok: false, error: 'Give this workflow chain a name (at least 2 characters).' };
  }

  const triggerNode = nodes.find((n) => n.category === 'trigger');
  if (!triggerNode) {
    return { ok: false, error: 'Drag a Trigger block onto the canvas to start your workflow.' };
  }

  const eventType = (String(triggerNode.params.eventType || triggerNode.kind) as TriggerEventType);
  const conditions: TriggerCondition[] = [];

  // Implicit trigger-level filter conditions
  if (eventType === 'status.changed' && triggerNode.params.targetStatus) {
    conditions.push({
      field: 'thread.status',
      operator: 'eq',
      value: String(triggerNode.params.targetStatus),
    });
  } else if (eventType === 'block.tagged' && triggerNode.params.tag) {
    conditions.push({
      field: 'block.tag',
      operator: 'contains',
      value: String(triggerNode.params.tag),
    });
  } else if (eventType === 'page.updated' && String(triggerNode.params.titleContains || '').trim()) {
    conditions.push({
      field: 'page.title',
      operator: 'contains',
      value: String(triggerNode.params.titleContains).trim(),
    });
  }

  const actions: TriggerActionSpec[] = [];

  for (const node of nodes) {
    if (node.category === 'trigger') continue;
    if (node.category === 'condition') {
      const field = String(node.params.field || '').trim();
      const operator = (String(node.params.operator || 'eq') as TriggerCondition['operator']);
      const rawVal = node.params.value ?? '';
      if (field) {
        conditions.push({
          field,
          operator,
          value: operator === 'gt' || operator === 'lt' ? Number(rawVal) || 0 : String(rawVal),
        });
      }
    } else if (node.category === 'wait') {
      actions.push({
        type: 'wait_duration',
        params: {
          hours: Number(node.params.hours || 6),
          respectCooldownMinutes: Number(node.params.respectCooldownMinutes || 30),
        },
      });
    } else if (node.category === 'action') {
      actions.push({
        type: node.kind as TriggerActionSpec['type'],
        params: { ...node.params },
      });
    }
  }

  if (actions.length === 0) {
    return { ok: false, error: 'Add at least one Action block (e.g. Archive row, Move to board, or Notify Webhook).' };
  }

  return {
    ok: true,
    payload: {
      name: trimmedName,
      description: description.trim(),
      eventType,
      conditions,
      actions,
      enabled,
    },
  };
}

/**
 * Hydrates a persisted SQLite AutomationTriggerRuleRecord back into editable visual chain nodes.
 */
export function hydrateRuleToChain(rule: AutomationTriggerRuleRecord): WorkflowChainNode[] {
  const nodes: WorkflowChainNode[] = [];
  const paletteMatch = WORKFLOW_PALETTE.find(
    (p) => p.category === 'trigger' && p.kind === rule.eventType
  );

  const triggerParams: Record<string, string | number | boolean> = {
    ...(paletteMatch?.defaultParams ?? {}),
    eventType: rule.eventType,
  };

  let remainingConditions = [...rule.conditions];
  if (rule.eventType === 'status.changed') {
    const statusCondIdx = remainingConditions.findIndex(
      (c) => c.field === 'thread.status' && c.operator === 'eq'
    );
    if (statusCondIdx >= 0) {
      triggerParams.targetStatus = String(remainingConditions[statusCondIdx].value);
      remainingConditions.splice(statusCondIdx, 1);
    }
  } else if (rule.eventType === 'block.tagged') {
    const tagCondIdx = remainingConditions.findIndex((c) => c.field === 'block.tag');
    if (tagCondIdx >= 0) {
      triggerParams.tag = String(remainingConditions[tagCondIdx].value);
      remainingConditions.splice(tagCondIdx, 1);
    }
  } else if (rule.eventType === 'page.updated') {
    const titleCondIdx = remainingConditions.findIndex((c) => c.field === 'page.title');
    if (titleCondIdx >= 0) {
      triggerParams.titleContains = String(remainingConditions[titleCondIdx].value);
      remainingConditions.splice(titleCondIdx, 1);
    }
  }

  nodes.push({
    id: createNodeId('trigger'),
    category: 'trigger',
    kind: rule.eventType,
    label: paletteMatch?.label || `On ${rule.eventType}`,
    summary: summarizeNode(rule.eventType, triggerParams),
    params: triggerParams,
  });

  for (const cond of remainingConditions) {
    const params: Record<string, string | number | boolean> = {
      field: cond.field,
      operator: cond.operator,
      value: Array.isArray(cond.value) ? cond.value.join(',') : cond.value,
    };
    nodes.push({
      id: createNodeId('condition'),
      category: 'condition',
      kind: 'condition_filter',
      label: 'Filter condition (IF)',
      summary: summarizeNode('condition_filter', params),
      params,
    });
  }

  for (const action of rule.actions) {
    const isWait = action.type === 'wait_duration';
    const actDef = WORKFLOW_PALETTE.find((p) => p.kind === action.type);
    nodes.push({
      id: createNodeId(isWait ? 'wait' : 'action'),
      category: isWait ? 'wait' : 'action',
      kind: action.type,
      label: actDef?.label || action.type.replace(/_/g, ' '),
      summary: summarizeNode(action.type, action.params),
      params: { ...action.params },
    });
  }

  return nodes;
}

export function hydratePresetToChain(preset: WorkflowPresetChain): WorkflowChainNode[] {
  return preset.nodes.map((n) => ({
    ...n,
    id: createNodeId(n.category),
    params: { ...n.params },
  }));
}
