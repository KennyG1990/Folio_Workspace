/**
 * Unified Agent Permissions & Layered Per-Project Policy Resolution Engine
 *
 * Pure deterministic logic shared by:
 * - Folio's built-in In-App Delegation Copilot (`folio-in-app-copilot`)
 * - All external MCP / API keys (Claude, Codex, Gemini, ChatGPT, custom)
 * - Per-project policy overrides layered cleanly over global Compactor & Board Clerk defaults
 */

export const IN_APP_COPILOT_CLIENT_ID = 'folio-in-app-copilot';

export const ALL_AGENT_CAPABILITIES = [
  'pages:read',
  'pages:write',
  'board:read',
  'board:write',
  'compactor:read',
  'compactor:run',
  'compactor:restore',
  'clerk:read',
  'clerk:run',
  'clerk:approve',
  'policy:read',
  'policy:write',
  'keys:read',
  'keys:write',
] as const;

export type AgentCapability = (typeof ALL_AGENT_CAPABILITIES)[number];

export type PermissionDomainKey =
  | 'pages'
  | 'board'
  | 'compactor'
  | 'clerk'
  | 'policy'
  | 'keys';

export interface PermissionDomainDefinition {
  key: PermissionDomainKey;
  label: string;
  shortLabel: string;
  description: string;
  capabilities: Array<{
    id: AgentCapability;
    label: string;
    access: 'read' | 'write' | 'approve';
    highImpact?: boolean;
  }>;
}

export const PERMISSION_DOMAINS: PermissionDomainDefinition[] = [
  {
    key: 'pages',
    label: 'Pages & Docs',
    shortLabel: 'Pages',
    description: 'Read workspace pages/briefs or append and create documents.',
    capabilities: [
      { id: 'pages:read', label: 'Read', access: 'read' },
      { id: 'pages:write', label: 'Write', access: 'write' },
    ],
  },
  {
    key: 'board',
    label: 'Agent Board',
    shortLabel: 'Board',
    description: 'Inspect handoff threads or create, claim, comment, and set verdicts.',
    capabilities: [
      { id: 'board:read', label: 'Read', access: 'read' },
      { id: 'board:write', label: 'Write', access: 'write' },
    ],
  },
  {
    key: 'compactor',
    label: 'Compactor & Vault',
    shortLabel: 'Compactor',
    description: 'Inspect cold archives, run compaction sweeps, or restore verbatim snapshots.',
    capabilities: [
      { id: 'compactor:read', label: 'Read', access: 'read' },
      { id: 'compactor:run', label: 'Run', access: 'write' },
      { id: 'compactor:restore', label: 'Restore', access: 'write' },
    ],
  },
  {
    key: 'clerk',
    label: 'Board Clerk',
    shortLabel: 'Clerk',
    description: 'Run dry-runs/hygiene passes or approve 6-hour retirement batches.',
    capabilities: [
      { id: 'clerk:read', label: 'Read', access: 'read' },
      { id: 'clerk:run', label: 'Run', access: 'write' },
      { id: 'clerk:approve', label: 'Approve', access: 'approve', highImpact: true },
    ],
  },
  {
    key: 'policy',
    label: 'Policies & Overrides',
    shortLabel: 'Policies',
    description: 'Read or modify global and per-project compaction and clerk limits.',
    capabilities: [
      { id: 'policy:read', label: 'Read', access: 'read' },
      { id: 'policy:write', label: 'Write', access: 'write', highImpact: true },
    ],
  },
  {
    key: 'keys',
    label: 'MCP / API Keys',
    shortLabel: 'Keys',
    description: 'List agent keys or create/edit external MCP key scopes and rate limits.',
    capabilities: [
      { id: 'keys:read', label: 'Read', access: 'read' },
      { id: 'keys:write', label: 'Write', access: 'write', highImpact: true },
    ],
  },
];

export type PermissionPresetId = 'read_only' | 'builder' | 'board_clerk' | 'full_delegate';

export interface PermissionPresetDefinition {
  id: PermissionPresetId;
  label: string;
  description: string;
  capabilities: AgentCapability[];
}

export const AGENT_PERMISSION_PRESETS: PermissionPresetDefinition[] = [
  {
    id: 'read_only',
    label: 'Read-Only',
    description: 'Inspect pages, board threads, archives, policies, and key list without mutating anything.',
    capabilities: [
      'pages:read',
      'board:read',
      'compactor:read',
      'clerk:read',
      'policy:read',
      'keys:read',
    ],
  },
  {
    id: 'builder',
    label: 'Builder',
    description: 'Read/write pages and Agent Board handoffs and run compactor sweeps; cannot change policies or keys.',
    capabilities: [
      'pages:read',
      'pages:write',
      'board:read',
      'board:write',
      'compactor:read',
      'compactor:run',
      'clerk:read',
      'policy:read',
    ],
  },
  {
    id: 'board_clerk',
    label: 'Board Clerk',
    description: 'Full Compactor, Board Clerk runs, retirement batch approvals, and policy/override tuning.',
    capabilities: [
      'pages:read',
      'pages:write',
      'board:read',
      'board:write',
      'compactor:read',
      'compactor:run',
      'compactor:restore',
      'clerk:read',
      'clerk:run',
      'clerk:approve',
      'policy:read',
      'policy:write',
    ],
  },
  {
    id: 'full_delegate',
    label: 'Full Delegate',
    description: 'All 6 domains enabled, including creating and scoping external MCP keys.',
    capabilities: [...ALL_AGENT_CAPABILITIES],
  },
];

export const HIGH_IMPACT_CAPABILITIES = new Set<AgentCapability>([
  'policy:write',
  'clerk:approve',
  'keys:write',
]);

const CANONICAL_CAPABILITY_SET = new Set<string>(ALL_AGENT_CAPABILITIES);

/**
 * Legacy OAuth scopes (`mcp:execute`, `pages:read`, `pages:write`, `databases:read`)
 * map cleanly onto day-to-day reading/writing so existing integrations keep working,
 * while high-impact capabilities (`policy:write`, `clerk:approve`, `keys:read`, `keys:write`)
 * ALWAYS remain opt-in until explicitly granted.
 */
const LEGACY_SCOPE_EXPANSION: Record<string, AgentCapability[]> = {
  'mcp:execute': ['pages:read', 'board:read', 'compactor:read', 'clerk:read', 'policy:read'],
  'databases:read': ['pages:read', 'board:read'],
  'pages:read': ['pages:read', 'board:read', 'compactor:read', 'clerk:read', 'policy:read'],
  'pages:write': [
    'pages:read',
    'pages:write',
    'board:read',
    'board:write',
    'compactor:read',
    'compactor:run',
    'compactor:restore',
    'clerk:read',
    'clerk:run',
  ],
};

/**
 * Resolve any raw scope array (canonical capabilities and/or legacy OAuth scopes)
 * into a deduplicated, canonically ordered list of effective AgentCapability entries.
 */
export function resolveEffectiveCapabilities(rawScopes: string[] | null | undefined): AgentCapability[] {
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) return [];

  const resolved = new Set<AgentCapability>();
  const hasExplicitCanonical = rawScopes.some(
    (s) =>
      CANONICAL_CAPABILITY_SET.has(s) &&
      s !== 'pages:read' &&
      s !== 'pages:write'
  );

  for (const raw of rawScopes) {
    const token = String(raw || '').trim();
    if (!token) continue;

    if (CANONICAL_CAPABILITY_SET.has(token)) {
      resolved.add(token as AgentCapability);
    }

    // If the actor only uses legacy scopes (not yet migrated to explicit granular capabilities),
    // expand legacy scopes into non-high-impact equivalents for backward compatibility.
    if (!hasExplicitCanonical && token in LEGACY_SCOPE_EXPANSION) {
      for (const expanded of LEGACY_SCOPE_EXPANSION[token]) {
        resolved.add(expanded);
      }
    }
  }

  return ALL_AGENT_CAPABILITIES.filter((cap) => resolved.has(cap));
}

/**
 * Normalize user/API-submitted scopes before persisting on an OAuthClient:
 * keeps only known canonical capabilities plus `mcp:execute` when any capability is present
 * so external MCP handshakes stay seamless.
 */
export function normalizePersistedScopes(
  requestedScopes: string[],
  options?: { includeMcpExecute?: boolean }
): string[] {
  const caps = new Set<AgentCapability>();
  const hasExplicitCanonical = requestedScopes.some(
    (s) =>
      CANONICAL_CAPABILITY_SET.has(s) &&
      s !== 'pages:read' &&
      s !== 'pages:write'
  );

  for (const raw of requestedScopes) {
    const token = String(raw || '').trim();
    if (CANONICAL_CAPABILITY_SET.has(token)) {
      caps.add(token as AgentCapability);
    } else if (!hasExplicitCanonical && token in LEGACY_SCOPE_EXPANSION) {
      for (const expanded of LEGACY_SCOPE_EXPANSION[token]) {
        caps.add(expanded);
      }
    }
  }

  const ordered: string[] = ALL_AGENT_CAPABILITIES.filter((cap) => caps.has(cap));
  if (options?.includeMcpExecute !== false && ordered.length > 0) {
    ordered.push('mcp:execute');
  }
  return ordered;
}

export function hasCapability(
  actorScopes: string[] | null | undefined,
  required: AgentCapability
): boolean {
  const effective = resolveEffectiveCapabilities(actorScopes);
  return effective.includes(required);
}

export function hasAnyMcpCapability(actorScopes: string[] | null | undefined): boolean {
  if (!Array.isArray(actorScopes) || actorScopes.length === 0) return false;
  if (actorScopes.includes('mcp:execute')) return true;
  return resolveEffectiveCapabilities(actorScopes).length > 0;
}

export function detectPermissionPreset(
  actorScopes: string[] | null | undefined
): PermissionPresetId | 'custom' {
  const effective = new Set(resolveEffectiveCapabilities(actorScopes));
  for (const preset of AGENT_PERMISSION_PRESETS) {
    if (
      preset.capabilities.length === effective.size &&
      preset.capabilities.every((c) => effective.has(c))
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export interface PrivilegeEscalationCheckInput {
  callerClientId: string;
  callerScopes: string[];
  callerIsDirectHumanAdmin: boolean;
  targetClientId: string;
  requestedScopes: string[];
}

export interface PrivilegeEscalationCheckResult {
  allowed: boolean;
  statusCode: 200 | 403;
  reason: string | null;
  disallowedCapabilities: AgentCapability[];
}

/**
 * Deterministic anti-privilege-escalation guard:
 * 1. Direct human admin (via UI / adminLockGuard) may configure any actor, including folio-in-app-copilot.
 * 2. Neither the in-app model nor any external MCP key may EVER modify `folio-in-app-copilot`'s own permissions.
 * 3. No delegated actor (in-app or external key) may modify its own permissions.
 * 4. No delegated actor may grant any capability it does not itself possess.
 */
export function assertNoPrivilegeEscalation(
  input: PrivilegeEscalationCheckInput
): PrivilegeEscalationCheckResult {
  if (input.callerIsDirectHumanAdmin) {
    return { allowed: true, statusCode: 200, reason: null, disallowedCapabilities: [] };
  }

  if (!hasCapability(input.callerScopes, 'keys:write')) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Missing required capability `keys:write` to create or modify agent key permissions.',
      disallowedCapabilities: ['keys:write'],
    };
  }

  if (input.targetClientId === IN_APP_COPILOT_CLIENT_ID) {
    return {
      allowed: false,
      statusCode: 403,
      reason:
        'Anti-escalation guard: delegated models and MCP keys cannot modify the built-in Folio In-App Model permissions. Update those directly in the Permission Matrix.',
      disallowedCapabilities: [],
    };
  }

  if (input.callerClientId && input.callerClientId === input.targetClientId) {
    return {
      allowed: false,
      statusCode: 403,
      reason:
        'Anti-escalation guard: an agent key cannot modify its own permissions or scopes.',
      disallowedCapabilities: [],
    };
  }

  const callerCaps = new Set(resolveEffectiveCapabilities(input.callerScopes));
  const requestedCaps = resolveEffectiveCapabilities(input.requestedScopes);
  const disallowed = requestedCaps.filter((cap) => !callerCaps.has(cap));

  if (disallowed.length > 0) {
    return {
      allowed: false,
      statusCode: 403,
      reason: `Anti-escalation guard: caller cannot grant capabilities it does not hold (${disallowed.join(', ')}).`,
      disallowedCapabilities: disallowed,
    };
  }

  return { allowed: true, statusCode: 200, reason: null, disallowedCapabilities: [] };
}

export interface ToolCapabilityRequirement {
  mode: 'all' | 'any';
  capabilities: AgentCapability[];
}

/**
 * Map every MCP / Delegation tool name to its required granular capability rule.
 * Returns null for unrecognized tool names so callers can fail closed.
 */
export function getRequiredCapabilitiesForTool(
  toolName: string,
  args: Record<string, unknown> = {}
): ToolCapabilityRequirement | null {
  switch (toolName) {
    // Pages, Databases, Proposals, GitHub Mirror & Wiki reading
    case 'search_pages':
    case 'get_page':
    case 'get_page_markdown':
    case 'read_spec_page':
    case 'list_databases':
    case 'query_database':
    case 'get_project_resume_brief':
    case 'list_project_proposals':
    case 'get_proposal_outcome':
    case 'list_project_evidence':
    case 'list_github_items':
    case 'wiki_read_schema':
    case 'wiki_read_index':
    case 'wiki_list_sources':
    case 'wiki_list_articles':
    case 'wiki_get_article':
    case 'wiki_audit_health':
    case 'wiki_lint':
    case 'wiki_read_log':
    case 'notebooklm_list_notebooks':
    case 'notebooklm_get_notebook':
    case 'notebooklm_query':
    case 'query_github_mirror':
    case 'fetch_github_repo_live':
    case 'get_github_devops_digest':
    case 'compile_markdown_mind_map':
    case 'triage_github_changes':
    case 'run_repo_superfan_sweep':
      return { mode: 'all', capabilities: ['pages:read'] };

    case 'wiki_query':
      return {
        mode: 'all',
        capabilities: [args.saveToWiki ? 'pages:write' : 'pages:read'],
      };

    // Attachments depend on targetType (page vs board thread/message)
    case 'attach_file':
      return {
        mode: 'all',
        capabilities: [String(args.targetType || '') === 'page' ? 'pages:write' : 'board:write'],
      };

    case 'list_attachments':
      return {
        mode: 'all',
        capabilities: [String(args.targetType || '') === 'page' ? 'pages:read' : 'board:read'],
      };

    case 'read_attachment':
      return { mode: 'any', capabilities: ['pages:read', 'board:read'] };

    // Pages & Workspace writing
    case 'create_page':
    case 'append_markdown':
    case 'wiki_ingest_source':
    case 'wiki_upsert_article':
    case 'notebooklm_create_notebook':
    case 'notebooklm_add_source':
    case 'notebooklm_generate_artifact':
    case 'propose_project_change':
    case 'land_github_changeset':
    case 'ingest_and_shard_monolith':
      return { mode: 'all', capabilities: ['pages:write'] };

    // Cross-domain spec + board handoff completion
    case 'complete_spec_handoff':
    case 'notebooklm_import_to_board':
      return { mode: 'all', capabilities: ['pages:write', 'board:write'] };

    // Agent Board reading
    case 'list_channels':
    case 'list_agent_channels':
    case 'list_handoff_threads':
    case 'get_handoff_thread':
    case 'get_agent_operations_metrics':
      return { mode: 'all', capabilities: ['board:read'] };

    // Agent Board & operational writing
    case 'create_channel':
    case 'create_handoff_thread':
    case 'update_handoff_thread':
    case 'claim_handoff_thread':
    case 'unclaim_handoff_thread':
    case 'post_agent_message':
    case 'archive_handoff_thread':
    case 'link_github_to_thread':
    case 'dispatch_folio_workflow':
    case 'bootstrap_agent_session':
    case 'acquire_resource_lock':
    case 'release_resource_lock':
    case 'log_guardrail_incident':
    case 'record_gate_proof':
    case 'record_autonomy_metric':
    case 'record_task_failure_attempt':
    case 'raise_test_dispute':
    case 'sync_github_connector':
    case 'create_github_issue_or_comment':
      return { mode: 'all', capabilities: ['board:write'] };

    // Context Compactor & Cold Archive Vault
    case 'get_compaction_candidates':
    case 'list_compaction_candidates':
    case 'get_cold_archive_entry':
      return { mode: 'all', capabilities: ['compactor:read'] };

    case 'compact_page_to_digest':
    case 'archive_finished_item':
    case 'run_compaction_sweep':
      return { mode: 'all', capabilities: ['compactor:run'] };

    case 'restore_compacted_page':
    case 'rollback_github_changeset':
      return { mode: 'all', capabilities: ['compactor:restore'] };

    // Board Clerk
    case 'get_clerk_status':
      return { mode: 'all', capabilities: ['clerk:read'] };

    case 'run_board_clerk':
      return {
        mode: 'all',
        capabilities: [String(args.mode || 'dry_run') === 'execute' ? 'clerk:run' : 'clerk:read'],
      };

    case 'approve_clerk_retirement_batch':
    case 'approve_retirement_batch':
      return { mode: 'all', capabilities: ['clerk:approve'] };

    // Global & Per-Project Policies + Guardrails & Enforcement
    case 'get_workspace_policies':
    case 'list_project_policy_overrides':
    case 'list_guardrail_rules':
    case 'list_guardrail_incidents':
    case 'list_resource_locks':
    case 'list_event_triggers':
    case 'get_active_invariants':
    case 'get_mission_control_overview':
    case 'check_enforcement_gate':
    case 'test_enforcement_gate':
    case 'list_github_connectors':
    case 'plan_self_hosted_runner_pilot':
    case 'get_pinned_bootstrap_manifest':
      return { mode: 'all', capabilities: ['policy:read'] };

    case 'update_workspace_policy':
    case 'upsert_project_policy_override':
    case 'delete_project_policy_override':
    case 'upsert_guardrail_rule':
    case 'delete_guardrail_rule':
    case 'upsert_guardrail_incident':
    case 'manage_resource_lock':
    case 'upsert_github_connector':
    case 'upsert_self_hosted_runner':
    case 'upsert_repo_superfan':
      return { mode: 'all', capabilities: ['policy:write'] };

    // MCP / API Key Management
    case 'list_mcp_clients':
      return { mode: 'all', capabilities: ['keys:read'] };

    case 'create_mcp_client_key':
    case 'update_mcp_client_permissions':
    case 'manage_mcp_client_permissions':
    case 'revoke_mcp_client_tokens':
      return { mode: 'all', capabilities: ['keys:write'] };

    default:
      return null;
  }
}

/**
 * Primary single-capability accessor preserved for existing callers and UI badges.
 */
export function getRequiredCapabilityForTool(
  toolName: string,
  args: Record<string, unknown> = {}
): AgentCapability | null {
  const req = getRequiredCapabilitiesForTool(toolName, args);
  return req ? req.capabilities[0] ?? null : null;
}

/**
 * Evaluate whether `actorScopes` satisfies all/any capabilities required for `toolName`.
 * Fails closed (`allowed: false`) if the tool is unmapped (`requirement === null`).
 */
export function checkToolCapabilityAccess(
  actorScopes: string[] | null | undefined,
  toolName: string,
  args: Record<string, unknown> = {}
): {
  allowed: boolean;
  missingCapabilities: AgentCapability[];
  unmappedTool: boolean;
} {
  const req = getRequiredCapabilitiesForTool(toolName, args);
  if (!req || req.capabilities.length === 0) {
    return { allowed: false, missingCapabilities: [], unmappedTool: true };
  }
  if (req.mode === 'any') {
    const anyMatch = req.capabilities.some((cap) => hasCapability(actorScopes, cap));
    return {
      allowed: anyMatch,
      missingCapabilities: anyMatch ? [] : [...req.capabilities],
      unmappedTool: false,
    };
  }
  const missing = req.capabilities.filter((cap) => !hasCapability(actorScopes, cap));
  return {
    allowed: missing.length === 0,
    missingCapabilities: missing,
    unmappedTool: false,
  };
}

/**
 * Returns true if the MCP tool call mutates state (i.e. requires any non-`:read` capability).
 */
export function isMutatingMcpToolCall(
  toolName: string,
  args: Record<string, unknown> = {}
): boolean {
  const req = getRequiredCapabilitiesForTool(toolName, args);
  if (!req) return false;
  return req.capabilities.some((cap) => !cap.endsWith(':read'));
}

export interface AuditWriteCandidateRow {
  method: string;
  path: string;
  statusCode: number;
  summary: string;
}

/**
 * Counts real completed mutations in `ApiAuditLog` within a quota window.
 * Because JSON-RPC `/api/mcp` uses HTTP POST for read-only calls (`tools/list`, `search_pages`, etc.),
 * `/api/mcp` rows only count when they succeeded (2xx excluding 202 pending-approval) and invoked a mutating tool.
 */
export function countEffectiveAuditWrites(rows: AuditWriteCandidateRow[]): number {
  let count = 0;
  for (const row of rows) {
    if (row.statusCode < 200 || row.statusCode >= 300 || row.statusCode === 202) {
      continue;
    }
    const method = row.method.toUpperCase();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      continue;
    }
    if (row.path === '/api/mcp') {
      const match = /^MCP\s+([a-z0-9_]+)/i.exec(row.summary.trim());
      if (!match) continue;
      const toolName = match[1];
      if (toolName === 'run_board_clerk') {
        if (!/\bexecute\b/i.test(row.summary)) continue;
        count += 1;
        continue;
      }
      if (toolName === 'wiki_query') {
        if (!/\bcompound\b|\bsaveToWiki\b/i.test(row.summary)) continue;
        count += 1;
        continue;
      }
      if (isMutatingMcpToolCall(toolName)) {
        count += 1;
      }
      continue;
    }
    count += 1;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Layered Per-Project Policy Resolution
// ---------------------------------------------------------------------------

export interface GlobalCompactionDefaults {
  autoEnabled: boolean;
  maxPageChars: number;
  targetDigestChars: number;
  staleDays: number;
  editCooldownMinutes: number;
}

export interface GlobalClerkDefaults {
  activeCap: number;
  maxDetailsChars: number;
  retirementWaitHours: number;
  editCooldownMinutes: number;
  ownerPageStateMaxChars: number;
  ownerPageBodyMaxChars: number;
  queueMaxChars: number;
  requireApprovalForRetirement: boolean;
  protectedPatterns: string[];
}

export interface ProjectPolicyOverrideInput {
  projectId: string;
  projectTitle?: string;
  autoEnabled?: boolean | null;
  maxPageChars?: number | null;
  targetDigestChars?: number | null;
  staleDays?: number | null;
  editCooldownMinutes?: number | null;
  retirementWaitHours?: number | null;
  activeCap?: number | null;
  maxDetailsChars?: number | null;
  ownerPageStateMaxChars?: number | null;
  ownerPageBodyMaxChars?: number | null;
  queueMaxChars?: number | null;
  requireApprovalForRetirement?: boolean | null;
  protectedPatterns?: string[] | null;
}

export interface EffectiveProjectPolicy {
  projectId: string;
  projectTitle: string;
  autoEnabled: boolean;
  maxPageChars: number;
  targetDigestChars: number;
  staleDays: number;
  editCooldownMinutes: number;
  retirementWaitHours: number;
  activeCap: number;
  maxDetailsChars: number;
  ownerPageStateMaxChars: number;
  ownerPageBodyMaxChars: number;
  queueMaxChars: number;
  requireApprovalForRetirement: boolean;
  protectedPatterns: string[];
  overriddenFields: string[];
}

export function resolveEffectiveProjectPolicy(
  globalCompaction: GlobalCompactionDefaults,
  globalClerk: GlobalClerkDefaults,
  override?: ProjectPolicyOverrideInput | null
): EffectiveProjectPolicy {
  const overriddenFields: string[] = [];

  const pick = <T,>(field: string, overrideVal: T | null | undefined, fallback: T): T => {
    if (overrideVal !== null && overrideVal !== undefined) {
      overriddenFields.push(field);
      return overrideVal;
    }
    return fallback;
  };

  return {
    projectId: override?.projectId || 'global',
    projectTitle: override?.projectTitle || 'Workspace Defaults',
    autoEnabled: pick('autoEnabled', override?.autoEnabled, globalCompaction.autoEnabled),
    maxPageChars: pick('maxPageChars', override?.maxPageChars, globalCompaction.maxPageChars),
    targetDigestChars: pick(
      'targetDigestChars',
      override?.targetDigestChars,
      globalCompaction.targetDigestChars
    ),
    staleDays: pick('staleDays', override?.staleDays, globalCompaction.staleDays),
    editCooldownMinutes: pick(
      'editCooldownMinutes',
      override?.editCooldownMinutes,
      globalClerk.editCooldownMinutes ?? globalCompaction.editCooldownMinutes
    ),
    retirementWaitHours: pick(
      'retirementWaitHours',
      override?.retirementWaitHours,
      globalClerk.retirementWaitHours
    ),
    activeCap: pick('activeCap', override?.activeCap, globalClerk.activeCap),
    maxDetailsChars: pick('maxDetailsChars', override?.maxDetailsChars, globalClerk.maxDetailsChars),
    ownerPageStateMaxChars: pick(
      'ownerPageStateMaxChars',
      override?.ownerPageStateMaxChars,
      globalClerk.ownerPageStateMaxChars
    ),
    ownerPageBodyMaxChars: pick(
      'ownerPageBodyMaxChars',
      override?.ownerPageBodyMaxChars,
      globalClerk.ownerPageBodyMaxChars
    ),
    queueMaxChars: pick('queueMaxChars', override?.queueMaxChars, globalClerk.queueMaxChars),
    requireApprovalForRetirement: pick(
      'requireApprovalForRetirement',
      override?.requireApprovalForRetirement,
      globalClerk.requireApprovalForRetirement
    ),
    protectedPatterns: pick(
      'protectedPatterns',
      override?.protectedPatterns,
      globalClerk.protectedPatterns
    ),
    overriddenFields,
  };
}
