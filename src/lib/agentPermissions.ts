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

/**
 * Map every MCP / Delegation tool name to its required granular capability.
 */
export function getRequiredCapabilityForTool(
  toolName: string,
  args: Record<string, unknown> = {}
): AgentCapability | null {
  switch (toolName) {
    // Pages & Workspace reading
    case 'search_pages':
    case 'get_page':
    case 'list_databases':
    case 'get_project_resume_brief':
    case 'list_project_proposals':
    case 'list_project_evidence':
    case 'wiki_list_articles':
    case 'wiki_get_article':
    case 'wiki_audit_health':
    case 'notebooklm_list_notebooks':
    case 'notebooklm_get_notebook':
    case 'notebooklm_query':
      return 'pages:read';

    case 'wiki_query':
      return args.saveToWiki ? 'pages:write' : 'pages:read';

    // Pages & Workspace writing
    case 'create_page':
    case 'append_markdown':
    case 'attach_file':
    case 'wiki_ingest_source':
    case 'wiki_upsert_article':
    case 'notebooklm_create_notebook':
    case 'notebooklm_add_source':
    case 'notebooklm_generate_artifact':
    case 'notebooklm_import_to_board':
    case 'propose_project_change':
      return 'pages:write';

    // Agent Board reading
    case 'list_agent_channels':
    case 'list_handoff_threads':
    case 'get_handoff_thread':
      return 'board:read';

    // Agent Board writing
    case 'create_handoff_thread':
    case 'update_handoff_thread':
    case 'claim_handoff_thread':
    case 'post_agent_message':
    case 'complete_spec_handoff':
      return 'board:write';

    // Context Compactor & Cold Archive Vault
    case 'get_compaction_candidates':
    case 'get_cold_archive_entry':
      return 'compactor:read';

    case 'compact_page_to_digest':
    case 'archive_finished_item':
    case 'run_compaction_sweep':
      return 'compactor:run';

    case 'restore_compacted_page':
      return 'compactor:restore';

    // Board Clerk
    case 'run_board_clerk':
      return String(args.mode || 'dry_run') === 'execute' ? 'clerk:run' : 'clerk:read';

    case 'approve_clerk_retirement_batch':
    case 'approve_retirement_batch':
      return 'clerk:approve';

    // Global & Per-Project Policies + Guardrails & Enforcement
    case 'get_workspace_policies':
    case 'list_project_policy_overrides':
    case 'list_guardrail_rules':
    case 'list_guardrail_incidents':
    case 'list_resource_locks':
    case 'get_active_invariants':
    case 'get_mission_control_overview':
    case 'check_enforcement_gate':
    case 'test_enforcement_gate':
    case 'list_github_connectors':
    case 'plan_self_hosted_runner_pilot':
      return 'policy:read';

    case 'query_github_mirror':
    case 'fetch_github_repo_live':
    case 'get_github_devops_digest':
    case 'compile_markdown_mind_map':
    case 'triage_github_changes':
    case 'run_repo_superfan_sweep':
      return 'pages:read';

    case 'land_github_changeset':
    case 'ingest_and_shard_monolith':
      return 'pages:write';

    case 'rollback_github_changeset':
      return 'compactor:restore';

    case 'bootstrap_agent_session':
    case 'acquire_resource_lock':
    case 'release_resource_lock':
    case 'log_guardrail_incident':
    case 'record_gate_proof':
    case 'sync_github_connector':
    case 'create_github_issue_or_comment':
      return 'board:write';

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
      return 'policy:write';

    // MCP / API Key Management
    case 'list_mcp_clients':
      return 'keys:read';

    case 'create_mcp_client_key':
    case 'update_mcp_client_permissions':
    case 'manage_mcp_client_permissions':
    case 'revoke_mcp_client_tokens':
      return 'keys:write';

    default:
      return null;
  }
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
