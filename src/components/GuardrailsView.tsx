import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  EnforcementPlaneId,
  EnforcementRuleRecord,
  EnforcementRuleTypeId,
  EnforcementSeverityId,
  GateCheckResponse,
  GuardrailIncidentRecord,
  GuardrailIncidentStatusId,
  GuardrailsOverviewResponse,
} from '../types/notion';
import { MissionControlPanel } from './MissionControlPanel';
import { AutonomyPilotPanel } from './AutonomyPilotPanel';

interface GuardrailsViewProps {
  wsEventTick?: number;
  onOpenDelegate?: () => void;
  onOpenPermissions?: () => void;
}

type GuardrailsTab =
  | 'mission_control'
  | 'autonomy_pilot'
  | 'rules'
  | 'incidents'
  | 'locks_proofs'
  | 'simulator_hooks';
type HookSnippetKind = 'bash_git' | 'python_deploy' | 'claude_hook';

const RULE_TYPE_META: Record<
  EnforcementRuleTypeId,
  { label: string; shortLabel: string; hint: string; defaultPlane: EnforcementPlaneId; defaultActions: string }
> = {
  require_session_awareness: {
    label: 'Turn-0 Session Awareness',
    shortLabel: 'Turn-0 Gate',
    hint: 'Require agents to hold a live Mission Control awareness lease matching the current Decision Ledger digest.',
    defaultPlane: 'both',
    defaultActions: 'append_markdown, create_handoff_thread, update_handoff_thread, git_push',
  },
  anti_monolith_drift: {
    label: 'Anti-500KB Monolith Firewall',
    shortLabel: 'Anti-Monolith',
    hint: 'Block bloated local SESSION_HANDOFF.md / ROADMAP.md dumps and require sharding into SHA-256 Cold Archive.',
    defaultPlane: 'both',
    defaultActions: 'append_markdown, replace_page_markdown, write_local_doc, git_push',
  },
  recursive_handoff_contract: {
    label: 'Recursive R&D Handoff Baton',
    shortLabel: 'R&D Baton',
    hint: 'Require explicit awaitingActor, [REPRODUCED]/[HYPOTHESIS] tags on blockers, and commit proof on VERIFIED closures.',
    defaultPlane: 'folio_mcp',
    defaultActions: 'create_handoff_thread, update_handoff_thread',
  },
  wip_cap: {
    label: 'WIP Cap',
    shortLabel: 'WIP Cap',
    hint: 'Block creating or queueing new work once active matching board threads hit a ceiling.',
    defaultPlane: 'folio_mcp',
    defaultActions: 'create_handoff_thread, update_handoff_thread',
  },
  require_lock: {
    label: 'Require Atomic Lock',
    shortLabel: 'Lock Gate',
    hint: 'Require the caller to hold an unexpired atomic TTL lease before executing the action.',
    defaultPlane: 'both',
    defaultActions: 'deploy, git_push',
  },
  require_proof: {
    label: 'Require Verified Proof',
    shortLabel: 'Proof Gate',
    hint: 'Require a fresh passing test/CI proof receipt matching the commit SHA or subject reference.',
    defaultPlane: 'both',
    defaultActions: 'deploy, update_handoff_thread',
  },
  optimistic_concurrency: {
    label: 'Optimistic Concurrency',
    shortLabel: 'CAS Check',
    hint: 'Reject blind or stale overwrites unless expectedUpdatedAt matches the live thread version.',
    defaultPlane: 'folio_mcp',
    defaultActions: 'update_handoff_thread',
  },
  require_fields: {
    label: 'Payload Contract',
    shortLabel: 'Contract',
    hint: 'Require specific payload fields (e.g. summary, lastCommitSha) and enforce max char ceilings.',
    defaultPlane: 'folio_mcp',
    defaultActions: 'create_handoff_thread, update_handoff_thread',
  },
  brief_invariant: {
    label: 'Bounded Brief Invariant',
    shortLabel: 'Brief Rule',
    hint: 'Compile into the strictly capped behavioral invariants block injected into project resume briefs.',
    defaultPlane: 'brief_only',
    defaultActions: '*',
  },
  protected_paths: {
    label: 'Protected Acceptance Paths (BR-004)',
    shortLabel: 'Protected Paths',
    hint: 'Block builders from editing protected acceptance tests, CI workflows, or policy schemas; require independent verifier or TEST_DISPUTED escalation.',
    defaultPlane: 'both',
    defaultActions: 'land_github_changeset, git_push, append_markdown',
  },
  equivalent_failure_cap: {
    label: '2-Failure Stop Gate (BR-019)',
    shortLabel: '2-Fail Stop',
    hint: 'Halt blind retries after consecutive equivalent task failures unless approachChanged=true or a human intervenes.',
    defaultPlane: 'both',
    defaultActions: 'land_github_changeset, update_handoff_thread, deploy',
  },
};

const PLANE_LABELS: Record<EnforcementPlaneId, string> = {
  folio_mcp: 'Tier 1 · Folio MCP',
  external_hook: 'Tier 2 · External Hook',
  both: 'Tier 1 + 2 · MCP & Hook',
  brief_only: 'Tier 3 · Resume Brief',
};

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatRemainingTtl(seconds: number): string {
  if (seconds <= 0) return 'Expired';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m left`;
  }
  return mins > 0 ? `${mins}m ${secs}s left` : `${secs}s left`;
}

interface RuleFormState {
  id?: string;
  linkIncidentId?: string;
  name: string;
  description: string;
  projectId: string;
  ruleType: EnforcementRuleTypeId;
  enforcementPlane: EnforcementPlaneId;
  targetActionsText: string;
  severity: EnforcementSeverityId;
  enabled: boolean;
  // Primitive-specific fields
  maxCount: number;
  matchStatuses: string;
  matchVerdicts: string;
  titleContains: string;
  lockKey: string;
  requireHolderMatch: boolean;
  proofKind: string;
  maxAgeMinutes: number;
  requireSubjectMatch: boolean;
  triggerVerdicts: string;
  requiredFields: string;
  maxSummaryChars: string;
  invariantText: string;
  requireCurrentDigest: boolean;
  maxLiveStateChars: number;
  hardMaxMarkdownChars: number;
  requireEvidenceTagsOnDiagnostics: boolean;
  requireProofOnVerified: boolean;
}

function defaultRuleForm(ruleType: EnforcementRuleTypeId = 'require_lock'): RuleFormState {
  const meta = RULE_TYPE_META[ruleType];
  return {
    name: '',
    description: '',
    projectId: 'global',
    ruleType,
    enforcementPlane: meta.defaultPlane,
    targetActionsText: meta.defaultActions,
    severity: 'block',
    enabled: true,
    maxCount: 4,
    matchStatuses: 'open, claimed',
    matchVerdicts: 'PENDING',
    titleContains: '',
    lockKey: 'deploy-lock',
    requireHolderMatch: true,
    proofKind: 'full_test_suite',
    maxAgeMinutes: 120,
    requireSubjectMatch: true,
    triggerVerdicts: '',
    requiredFields: 'summary, lastCommitSha',
    maxSummaryChars: '300',
    invariantText: '',
    requireCurrentDigest: true,
    maxLiveStateChars: 12000,
    hardMaxMarkdownChars: 24000,
    requireEvidenceTagsOnDiagnostics: true,
    requireProofOnVerified: true,
  };
}

function ruleToFormState(rule: EnforcementRuleRecord): RuleFormState {
  const cfg = rule.config || {};
  const maxFieldLengths = (cfg.maxFieldLengths as Record<string, number> | undefined) || {};
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    projectId: rule.projectId,
    ruleType: rule.ruleType,
    enforcementPlane: rule.enforcementPlane,
    targetActionsText: rule.targetActions.join(', '),
    severity: rule.severity,
    enabled: rule.enabled,
    maxCount: Number(cfg.maxCount ?? 4),
    matchStatuses: Array.isArray(cfg.matchStatuses) ? cfg.matchStatuses.join(', ') : '',
    matchVerdicts: Array.isArray(cfg.matchVerdicts) ? cfg.matchVerdicts.join(', ') : '',
    titleContains: typeof cfg.titleContains === 'string' ? cfg.titleContains : '',
    lockKey: typeof cfg.lockKey === 'string' ? cfg.lockKey : 'deploy-lock',
    requireHolderMatch: cfg.requireHolderMatch !== false,
    proofKind: typeof cfg.proofKind === 'string' ? cfg.proofKind : 'full_test_suite',
    maxAgeMinutes: Number(cfg.maxAgeMinutes ?? 120),
    requireSubjectMatch: cfg.requireSubjectMatch !== false,
    triggerVerdicts: Array.isArray(cfg.triggerVerdicts) ? cfg.triggerVerdicts.join(', ') : '',
    requiredFields: Array.isArray(cfg.requiredFields) ? cfg.requiredFields.join(', ') : '',
    maxSummaryChars:
      typeof maxFieldLengths.summary === 'number' ? String(maxFieldLengths.summary) : '',
    invariantText: typeof cfg.invariantText === 'string' ? cfg.invariantText : '',
    requireCurrentDigest: cfg.requireCurrentDigest !== false,
    maxLiveStateChars: Number(cfg.maxLiveStateChars ?? 12000),
    hardMaxMarkdownChars: Number(cfg.hardMaxMarkdownChars ?? 24000),
    requireEvidenceTagsOnDiagnostics: cfg.requireEvidenceTagsOnDiagnostics !== false,
    requireProofOnVerified: cfg.requireProofOnVerified !== false,
  };
}

function buildConfigFromForm(form: RuleFormState): Record<string, unknown> {
  const splitCsv = (val: string) =>
    val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  switch (form.ruleType) {
    case 'require_session_awareness':
      return {
        requireCurrentDigest: form.requireCurrentDigest,
        maxAgeMinutes: Math.max(5, Number(form.maxAgeMinutes) || 240),
      };
    case 'anti_monolith_drift':
      return {
        maxLiveStateChars: Math.max(1500, Number(form.maxLiveStateChars) || 12000),
        hardMaxMarkdownChars: Math.max(4000, Number(form.hardMaxMarkdownChars) || 24000),
      };
    case 'recursive_handoff_contract':
      return {
        requireExplicitAwaitingActor: true,
        requireEvidenceTagsOnDiagnostics: form.requireEvidenceTagsOnDiagnostics,
        requireProofOnVerified: form.requireProofOnVerified,
        maxSummaryChars: Math.max(120, Number(form.maxSummaryChars) || 1200),
      };
    case 'wip_cap':
      return {
        maxCount: Math.max(1, Number(form.maxCount) || 4),
        matchStatuses: splitCsv(form.matchStatuses),
        matchVerdicts: splitCsv(form.matchVerdicts),
        ...(form.titleContains.trim() ? { titleContains: form.titleContains.trim() } : {}),
      };
    case 'require_lock':
      return {
        lockKey: form.lockKey.trim() || 'deploy-lock',
        requireHolderMatch: form.requireHolderMatch,
      };
    case 'require_proof':
      return {
        proofKind: form.proofKind.trim() || 'full_test_suite',
        maxAgeMinutes: Math.max(1, Number(form.maxAgeMinutes) || 120),
        requireSubjectMatch: form.requireSubjectMatch,
        ...(splitCsv(form.triggerVerdicts).length > 0
          ? { triggerVerdicts: splitCsv(form.triggerVerdicts) }
          : {}),
      };
    case 'optimistic_concurrency':
      return { requireExpectedUpdatedAt: true };
    case 'require_fields': {
      const maxLen = Number(form.maxSummaryChars);
      return {
        requiredFields: splitCsv(form.requiredFields),
        ...(Number.isFinite(maxLen) && maxLen > 0 ? { maxFieldLengths: { summary: maxLen } } : {}),
      };
    }
    case 'brief_invariant':
      return {
        invariantText: (form.invariantText || form.description || form.name).trim(),
      };
    case 'protected_paths':
      return {
        protectedPaths: [
          'tests/acceptance/**',
          '*.acceptance.test.*',
          '.github/workflows/**',
          'prisma/schema.prisma',
        ],
        independentVerifiers: ['human-ken', 'ci-verifier', 'claude-reviewer', 'gemini-auditor'],
      };
    case 'equivalent_failure_cap':
      return {
        maxEquivalentFailures: Math.max(1, Number(form.maxCount) || 2),
      };
  }
}

export const GuardrailsView: React.FC<GuardrailsViewProps> = ({
  wsEventTick,
  onOpenDelegate,
  onOpenPermissions,
}) => {
  const [overview, setOverview] = useState<GuardrailsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<GuardrailsTab>('mission_control');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Filters
  const [ruleSearch, setRuleSearch] = useState('');
  const [ruleTypeFilter, setRuleTypeFilter] = useState<string>('all');
  const [incidentStatusFilter, setIncidentStatusFilter] = useState<string>('all');

  // Rule modal state
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState<RuleFormState>(() => defaultRuleForm('require_lock'));
  const [savingRule, setSavingRule] = useState(false);

  // Incident modal state
  const [incidentModalOpen, setIncidentModalOpen] = useState(false);
  const [incidentForm, setIncidentForm] = useState({
    id: '' as string | undefined,
    projectId: 'global',
    title: '',
    causedBy: 'Process',
    evidence: '',
    impact: '',
    agreedRule: '',
    status: 'open' as GuardrailIncidentStatusId,
    linkedRuleId: '' as string,
  });
  const [savingIncident, setSavingIncident] = useState(false);

  // Lock form state
  const [lockForm, setLockForm] = useState({
    lockKey: 'deploy-lock',
    projectId: 'global',
    holderActor: 'Workspace Owner',
    purpose: '',
    ttlMinutes: 30,
  });
  const [acquiringLock, setAcquiringLock] = useState(false);

  // Proof form state
  const [proofForm, setProofForm] = useState({
    proofKind: 'full_test_suite',
    subjectRef: '',
    projectId: 'global',
    status: 'passed' as 'passed' | 'failed',
    source: 'local_ci',
    summary: '',
  });
  const [recordingProof, setRecordingProof] = useState(false);

  // Gate Simulator state
  const [simForm, setSimForm] = useState({
    plane: 'external_hook' as 'external_hook' | 'folio_mcp',
    projectId: 'global',
    action: 'deploy',
    actor: 'Workspace Owner',
    subjectRef: '',
    payloadText: '{}',
  });
  const [simResult, setSimResult] = useState<GateCheckResponse | null>(null);
  const [runningSim, setRunningSim] = useState(false);

  // Hook snippet state
  const [hookTab, setHookTab] = useState<HookSnippetKind>('bash_git');
  const [copiedHook, setCopiedHook] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/guardrails/overview');
      if (!res.ok) throw new Error(`Failed to load guardrails (${res.status})`);
      const data = (await res.json()) as GuardrailsOverviewResponse;
      setOverview(data);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Guardrails state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, wsEventTick]);

  const filteredRules = useMemo(() => {
    const list = overview?.rules ?? [];
    const q = ruleSearch.trim().toLowerCase();
    return list.filter((r) => {
      if (ruleTypeFilter !== 'all' && r.ruleType !== ruleTypeFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.projectId.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.targetActions.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [overview?.rules, ruleSearch, ruleTypeFilter]);

  const filteredIncidents = useMemo(() => {
    const list = overview?.incidents ?? [];
    return list.filter((i) => {
      if (incidentStatusFilter !== 'all' && i.status !== incidentStatusFilter) return false;
      return true;
    });
  }, [overview?.incidents, incidentStatusFilter]);

  const openCreateRuleModal = (preset?: Partial<RuleFormState>) => {
    setErrorBanner(null);
    setRuleForm({
      ...defaultRuleForm(preset?.ruleType || 'require_lock'),
      ...preset,
    });
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: EnforcementRuleRecord) => {
    setErrorBanner(null);
    setRuleForm(ruleToFormState(rule));
    setRuleModalOpen(true);
  };

  const openPromoteIncidentToRule = (inc: GuardrailIncidentRecord) => {
    openCreateRuleModal({
      linkIncidentId: inc.id,
      projectId: inc.projectId,
      name: inc.title.slice(0, 120),
      description: inc.agreedRule || inc.summary || inc.impact,
      invariantText: inc.agreedRule || inc.title,
    });
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleForm.name.trim()) {
      setErrorBanner('Rule name is required.');
      return;
    }
    setSavingRule(true);
    setErrorBanner(null);
    try {
      const targetActions = ruleForm.targetActionsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const body = {
        projectId: ruleForm.projectId.trim() || 'global',
        name: ruleForm.name.trim(),
        description: ruleForm.description.trim(),
        ruleType: ruleForm.ruleType,
        enforcementPlane:
          ruleForm.ruleType === 'brief_invariant' ? 'brief_only' : ruleForm.enforcementPlane,
        targetActions: targetActions.length > 0 ? targetActions : ['*'],
        config: buildConfigFromForm(ruleForm),
        severity: ruleForm.severity,
        enabled: ruleForm.enabled,
        ...(ruleForm.linkIncidentId ? { linkIncidentId: ruleForm.linkIncidentId } : {}),
      };

      const url = ruleForm.id
        ? `/api/guardrails/rules/${encodeURIComponent(ruleForm.id)}`
        : '/api/guardrails/rules';
      const method = ruleForm.id ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { error?: string; rule?: EnforcementRuleRecord };
      if (!res.ok) {
        setErrorBanner(json.error || `Failed to save rule (${res.status})`);
        return;
      }
      setRuleModalOpen(false);
      setStatusNotice(
        ruleForm.linkIncidentId
          ? `Rule "${json.rule?.name}" saved and linked to incident as enforced.`
          : `Saved enforcement rule "${json.rule?.name}".`
      );
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save rule.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule: EnforcementRuleRecord) => {
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/guardrails/rules/${encodeURIComponent(rule.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: rule.name,
          ruleType: rule.ruleType,
          enabled: !rule.enabled,
        }),
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: string };
        setErrorBanner(json.error || 'Failed to update rule state.');
        return;
      }
      setStatusNotice(`${!rule.enabled ? 'Enabled' : 'Paused'} rule "${rule.name}".`);
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to toggle rule.');
    }
  };

  const handleDeleteRule = async (rule: EnforcementRuleRecord) => {
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/guardrails/rules/${encodeURIComponent(rule.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: string };
        setErrorBanner(json.error || 'Failed to delete rule.');
        return;
      }
      setStatusNotice(`Deleted rule "${rule.name}".`);
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete rule.');
    }
  };

  const handleSaveIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incidentForm.title.trim()) {
      setErrorBanner('Incident title is required.');
      return;
    }
    setSavingIncident(true);
    setErrorBanner(null);
    try {
      const url = incidentForm.id
        ? `/api/guardrails/incidents/${encodeURIComponent(incidentForm.id)}`
        : '/api/guardrails/incidents';
      const method = incidentForm.id ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: incidentForm.projectId.trim() || 'global',
          title: incidentForm.title.trim(),
          causedBy: incidentForm.causedBy.trim() || 'Process',
          evidence: incidentForm.evidence.trim(),
          impact: incidentForm.impact.trim(),
          agreedRule: incidentForm.agreedRule.trim(),
          status: incidentForm.status,
          linkedRuleId: incidentForm.linkedRuleId || null,
        }),
      });
      const json = (await res.json()) as { error?: string; incident?: GuardrailIncidentRecord };
      if (!res.ok) {
        setErrorBanner(json.error || 'Failed to save incident.');
        return;
      }
      setIncidentModalOpen(false);
      setStatusNotice(`Saved drift incident ${json.incident?.code}.`);
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save incident.');
    } finally {
      setSavingIncident(false);
    }
  };

  const handleIncidentStatusChange = async (
    incident: GuardrailIncidentRecord,
    nextStatus: GuardrailIncidentStatusId
  ) => {
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/guardrails/incidents/${encodeURIComponent(incident.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorBanner(json.error || 'Cannot transition incident status.');
        return;
      }
      setStatusNotice(`Updated ${incident.code} status to ${nextStatus}.`);
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update incident status.');
    }
  };

  const handleAcquireLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockForm.lockKey.trim()) {
      setErrorBanner('Lock key is required.');
      return;
    }
    setAcquiringLock(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/guardrails/locks/acquire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lockKey: lockForm.lockKey.trim(),
          projectId: lockForm.projectId.trim() || 'global',
          holderActor: lockForm.holderActor.trim() || 'Workspace Owner',
          purpose: lockForm.purpose.trim(),
          ttlMinutes: Number(lockForm.ttlMinutes) || 30,
        }),
      });
      const json = (await res.json()) as { error?: string; lock?: { lockKey: string } };
      if (!res.ok) {
        setErrorBanner(json.error || 'Could not acquire lock.');
        return;
      }
      setStatusNotice(`Acquired atomic lease "${json.lock?.lockKey}".`);
      setLockForm((prev) => ({ ...prev, purpose: '' }));
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to acquire lock.');
    } finally {
      setAcquiringLock(false);
    }
  };

  const handleReleaseLock = async (lockId: string, lockKey: string) => {
    setErrorBanner(null);
    try {
      const res = await fetch('/api/guardrails/locks/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: lockId, force: true }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorBanner(json.error || 'Failed to release lock.');
        return;
      }
      setStatusNotice(`Released lock "${lockKey}".`);
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to release lock.');
    }
  };

  const handleRecordProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proofForm.proofKind.trim() || !proofForm.subjectRef.trim()) {
      setErrorBanner('Proof kind and commit SHA / subject ref are required.');
      return;
    }
    setRecordingProof(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/gates/proofs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proofKind: proofForm.proofKind.trim(),
          subjectRef: proofForm.subjectRef.trim(),
          projectId: proofForm.projectId.trim() || 'global',
          status: proofForm.status,
          source: proofForm.source.trim() || 'local_ci',
          summary: proofForm.summary.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorBanner(json.error || 'Failed to record proof.');
        return;
      }
      setStatusNotice(`Recorded ${proofForm.status} proof for ${proofForm.subjectRef.trim()}.`);
      setProofForm((prev) => ({ ...prev, summary: '' }));
      await loadOverview();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to record proof.');
    } finally {
      setRecordingProof(false);
    }
  };

  const handleRunSimulator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simForm.action.trim()) {
      setErrorBanner('Action name is required to run gate check.');
      return;
    }
    let parsedPayload: Record<string, unknown> = {};
    try {
      parsedPayload = simForm.payloadText.trim()
        ? (JSON.parse(simForm.payloadText) as Record<string, unknown>)
        : {};
    } catch {
      setErrorBanner('Simulator payload must be valid JSON.');
      return;
    }

    setRunningSim(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/gates/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plane: simForm.plane,
          projectId: simForm.projectId.trim() || 'global',
          action: simForm.action.trim(),
          actor: simForm.actor.trim() || 'Workspace Owner',
          subjectRef: simForm.subjectRef.trim() || null,
          payload: parsedPayload,
          dryRun: true,
        }),
      });
      const data = (await res.json()) as GateCheckResponse;
      setSimResult(data);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Gate check failed.');
    } finally {
      setRunningSim(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const hookSnippets: Record<HookSnippetKind, { label: string; filename: string; code: string }> = {
    bash_git: {
      label: 'Git pre-push / Bash Gate',
      filename: '.git/hooks/pre-push',
      code: `#!/usr/bin/env bash
set -euo pipefail
SHA=$(git rev-parse HEAD)
STATUS=$(curl -sS -o /tmp/folio-gate.json -w "%{http_code}" \\
  -X POST "${origin}/api/gates/check" \\
  -H "Authorization: Bearer \${FOLIO_TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d "{\\"plane\\":\\"external_hook\\",\\"projectId\\":\\"global\\",\\"action\\":\\"git_push\\",\\"actor\\":\\"\${USER}\\",\\"subjectRef\\":\\"\${SHA}\\"}")
if [ "$STATUS" != "200" ]; then
  echo "Folio Guardrail blocked git push (HTTP $STATUS):" >&2
  cat /tmp/folio-gate.json >&2
  exit 1
fi`,
    },
    python_deploy: {
      label: 'Python Deploy & Proof Wrapper',
      filename: 'scripts/folio_gate.py',
      code: `import os, subprocess, sys, json, urllib.request, urllib.error

FOLIO = os.environ.get("FOLIO_URL", "${origin}")
TOKEN = os.environ["FOLIO_TOKEN"]
SHA = subprocess.check_output(["git", "rev-parse", "HEAD"]).decode().strip()

def post(path, payload):
    req = urllib.request.Request(
        f"{FOLIO}{path}",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())

# 1. After your real test suite passes, log cryptographic proof for this commit:
# post("/api/gates/proofs", {"projectId": "global", "proofKind": "full_test_suite", "subjectRef": SHA, "status": "passed", "source": "ci"})

# 2. Enforce Folio Guardrails before deploying:
code, data = post("/api/gates/check", {"plane": "external_hook", "projectId": "global", "action": "deploy", "actor": "deploy-bot", "subjectRef": SHA})
if code != 200 or not data.get("allowed"):
    print("BLOCKED BY FOLIO GUARDRAIL:", json.dumps(data.get("blockingViolations"), indent=2), file=sys.stderr)
    sys.exit(1)`,
    },
    claude_hook: {
      label: 'Claude Code PreToolUse Hook',
      filename: '.claude/settings.json',
      code: `{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "curl -fsS -X POST ${origin}/api/gates/check -H \\"Authorization: Bearer $FOLIO_TOKEN\\" -H \\"Content-Type: application/json\\" -d '{\\"plane\\":\\"external_hook\\",\\"projectId\\":\\"global\\",\\"action\\":\\"deploy\\",\\"actor\\":\\"Claude\\"}' >/dev/null || exit 2"
          }
        ]
      }
    ]
  }
}`,
    },
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(hookSnippets[hookTab].code);
      setCopiedHook(true);
      setTimeout(() => setCopiedHook(false), 1800);
    } catch {
      setErrorBanner('Clipboard copy unavailable in this browser context.');
    }
  };

  const stats = overview?.stats;

  return (
    <div
      role="region"
      className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#FAF9F7] text-[#2F2E2B] dark:bg-[#191918] dark:text-[#EBEAE6]"
      aria-label="Guardrails and Enforcement"
    >
      <div className="mx-auto w-full max-w-[1200px] px-6 pt-7 pb-28 sm:px-8">
        {/* Header */}
        <header className="flex flex-col gap-4 border-b border-black/[0.08] pb-5 dark:border-white/[0.09] sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-[#787774] dark:text-[#9B9A96]">
              <Shield className="h-3.5 w-3.5" />
              <span>Deterministic Anti-Drift Control Plane</span>
            </div>
            <h1 className="mt-1.5 text-[24px] font-semibold tracking-[-0.02em] text-[#1F1E1C] dark:text-[#F5F4F0]">
              Guardrails &amp; Enforcement
            </h1>
            <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-[#6B6A66] dark:text-[#A3A29D]">
              Turn recurring agent mistakes into code-enforced rules across Folio MCP writes,
              external deploy or git hooks, and strictly bounded resume briefs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenDelegate && (
              <button
                type="button"
                onClick={onOpenDelegate}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[12.5px] font-medium text-[#2F2E2B] transition-colors hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#EBEAE6] dark:hover:bg-[#2D2D2B]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#5C6672] dark:text-[#A3A8AE]" />
                <span>Delegate</span>
              </button>
            )}
            {onOpenPermissions && (
              <button
                type="button"
                onClick={onOpenPermissions}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[12.5px] font-medium text-[#2F2E2B] transition-colors hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#EBEAE6] dark:hover:bg-[#2D2D2B]"
              >
                <KeyRound className="h-3.5 w-3.5 text-[#5C6672] dark:text-[#A3A8AE]" />
                <span>Permissions</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadOverview()}
              aria-label="Refresh guardrails data"
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-black/[0.1] bg-white text-[#5C5B57] transition-colors hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:bg-[#242423] dark:text-[#A3A29D] dark:hover:bg-[#2D2D2B]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => openCreateRuleModal()}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#353431] dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Rule</span>
            </button>
          </div>
        </header>

        {/* Feedback banners */}
        {errorBanner && (
          <div
            role="alert"
            className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-red-300/80 bg-red-50/90 px-3.5 py-2.5 text-[12.5px] text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="rounded p-0.5 hover:bg-red-900/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {statusNotice && (
          <div
            role="status"
            className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-emerald-300/80 bg-emerald-50/80 px-3.5 py-2.5 text-[12.5px] text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-0.5 hover:bg-emerald-900/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Single-Elevation Hairline 4-KPI Strip */}
        <section
          aria-label="Guardrails summary metrics"
          className="mt-5 grid grid-cols-2 divide-y divide-black/[0.07] overflow-hidden rounded-xl border border-black/[0.08] bg-white dark:divide-white/[0.08] dark:border-white/[0.09] dark:bg-[#222221] sm:grid-cols-4 sm:divide-x sm:divide-y-0"
        >
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
              Active Rules
            </div>
            <div className="mt-1 flex items-baseline gap-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
              <span>{stats?.activeRules ?? 0}</span>
              <span className="text-[12px] font-normal text-[#8E8D89]">
                / {stats?.totalRules ?? 0}
              </span>
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
              Drift Incidents Enforced
            </div>
            <div className="mt-1 flex items-baseline gap-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
              <span>{stats?.enforcedIncidents ?? 0}</span>
              <span className="text-[12px] font-normal text-[#8E8D89]">
                / {stats?.totalIncidents ?? 0}
              </span>
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
              Active Atomic Leases
            </div>
            <div className="mt-1 flex items-baseline gap-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
              <span>{stats?.activeLocks ?? 0}</span>
              <span className="text-[12px] font-normal text-[#8E8D89]">
                · {stats?.recentProofs ?? 0} proofs
              </span>
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:text-[#9B9A96]">
              Gate Blocks Triggered
            </div>
            <div className="mt-1 flex items-baseline gap-1.5 font-mono text-[22px] font-semibold tabular-nums text-[#1F1E1C] dark:text-[#F5F4F0]">
              <span>{stats?.totalBlocks ?? 0}</span>
              <span className="text-[12px] font-normal text-[#8E8D89]">
                of {stats?.totalEvaluations ?? 0} checks
              </span>
            </div>
          </div>
        </section>

        {/* Segmented Tab Bar */}
        <nav
          role="tablist"
          aria-label="Guardrails sections"
          className="mt-6 flex items-center gap-1 overflow-x-auto border-b border-black/[0.08] dark:border-white/[0.09]"
        >
          {(
            [
              { id: 'mission_control', label: 'Mission Control', count: null },
              { id: 'autonomy_pilot', label: 'Autonomy Pilot', count: null },
              { id: 'rules', label: 'Enforcement Rules', count: stats?.totalRules ?? 0 },
              { id: 'incidents', label: 'Drift Incidents', count: stats?.totalIncidents ?? 0 },
              {
                id: 'locks_proofs',
                label: 'Locks & Proofs',
                count: (stats?.activeLocks ?? 0) + (stats?.recentProofs ?? 0),
              },
              { id: 'simulator_hooks', label: 'Gate Hooks & Simulator', count: null },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative -mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#1F1E1C] text-[#1F1E1C] dark:border-[#F5F4F0] dark:text-[#F5F4F0]'
                    : 'border-transparent text-[#787774] hover:text-[#2F2E2B] dark:text-[#9B9A96] dark:hover:text-[#EBEAE6]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span className="font-mono text-[11px] tabular-nums text-[#8E8D89]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* TAB 0: SINGLE-BOARD FORCED AWARENESS MISSION CONTROL */}
        {activeTab === 'mission_control' && (
          <MissionControlPanel
            wsEventTick={wsEventTick}
            onDataChanged={() => void loadOverview()}
          />
        )}

        {/* TAB 0.5: PHASE 1 RECURSIVE AUTONOMY PILOT */}
        {activeTab === 'autonomy_pilot' && (
          <AutonomyPilotPanel
            wsEventTick={wsEventTick}
            onDataChanged={() => void loadOverview()}
            onOpenPermissions={onOpenPermissions}
          />
        )}

        {/* TAB 1: ENFORCEMENT RULES */}
        {activeTab === 'rules' && (
          <section className="mt-5 space-y-5" aria-label="Enforcement Rules">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={ruleSearch}
                  onChange={(e) => setRuleSearch(e.target.value)}
                  placeholder="Filter by rule name, project scope, or action..."
                  aria-label="Filter enforcement rules"
                  className="h-8.5 w-full max-w-xs rounded-lg border border-black/[0.1] bg-white px-3 text-[12.5px] text-[#2F2E2B] placeholder:text-[#9A9995] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.12] dark:bg-[#222221] dark:text-[#EBEAE6] dark:focus:border-[#C5C4BF]"
                />
                <select
                  value={ruleTypeFilter}
                  onChange={(e) => setRuleTypeFilter(e.target.value)}
                  aria-label="Filter by rule type"
                  className="h-8.5 rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] text-[#2F2E2B] focus:border-[#2F2E2B] focus:outline-none dark:border-white/[0.12] dark:bg-[#222221] dark:text-[#EBEAE6]"
                >
                  <option value="all">All primitives</option>
                  {(Object.keys(RULE_TYPE_META) as EnforcementRuleTypeId[]).map((rt) => (
                    <option key={rt} value={rt}>
                      {RULE_TYPE_META[rt].label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="text-[12px] text-[#787774] dark:text-[#9B9A96]">
                Evaluated live on every Folio MCP write and{' '}
                <code className="font-mono text-[11.5px]">POST /api/gates/check</code>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221]">
              {filteredRules.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <ShieldCheck className="mx-auto h-7 w-7 text-[#9A9995]" />
                  <h2 className="mt-3 text-[14.5px] font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                    No enforcement rules defined yet
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-[12.5px] text-[#787774] dark:text-[#9B9A96]">
                    Create your first rule here or tell Folio Delegate in plain English (for
                    example, &ldquo;require a deploy lock and passing test suite before
                    deploy&rdquo;).
                  </p>
                  <div className="mt-4 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openCreateRuleModal()}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3.5 text-[12.5px] font-medium text-white hover:bg-[#353431] dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Create Rule</span>
                    </button>
                    {onOpenDelegate && (
                      <button
                        type="button"
                        onClick={onOpenDelegate}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-black/[0.1] px-3 text-[12.5px] font-medium text-[#2F2E2B] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#EBEAE6] dark:hover:bg-[#2D2D2B]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Ask Folio Delegate</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-black/[0.07] text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:border-white/[0.08] dark:text-[#9B9A96]">
                      <th className="px-4 py-2.5">Rule</th>
                      <th className="px-3 py-2.5">Scope</th>
                      <th className="px-3 py-2.5">Primitive &amp; Tier</th>
                      <th className="px-3 py-2.5">Target Actions</th>
                      <th className="px-3 py-2.5 text-right">Checks / Blocks</th>
                      <th className="px-4 py-2.5 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {filteredRules.map((rule) => (
                      <tr
                        key={rule.id}
                        className="transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                      >
                        <td className="max-w-[320px] px-4 py-3 align-top">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-medium ${
                                rule.enabled
                                  ? 'text-[#1F1E1C] dark:text-[#F5F4F0]'
                                  : 'text-[#8E8D89] line-through'
                              }`}
                            >
                              {rule.name}
                            </span>
                            <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#787774]">
                              {rule.severity}
                            </span>
                          </div>
                          {rule.description && (
                            <p className="mt-0.5 line-clamp-2 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                              {rule.description}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top font-mono text-[12px] text-[#5C5B57] dark:text-[#B4B3AE]">
                          {rule.projectId}
                        </td>
                        <td className="px-3 py-3 align-top">
                          <div className="font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                            {RULE_TYPE_META[rule.ruleType]?.label || rule.ruleType}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A96]">
                            {PLANE_LABELS[rule.enforcementPlane]}
                          </div>
                        </td>
                        <td className="max-w-[200px] px-3 py-3 align-top font-mono text-[11.5px] text-[#5C5B57] dark:text-[#B4B3AE]">
                          {rule.targetActions.join(', ')}
                        </td>
                        <td className="px-3 py-3 align-top text-right font-mono tabular-nums">
                          <div className="text-[#1F1E1C] dark:text-[#F5F4F0]">
                            {rule.hitCount} /{' '}
                            <span
                              className={
                                rule.blockCount > 0 ? 'font-semibold text-amber-700 dark:text-amber-400' : ''
                              }
                            >
                              {rule.blockCount}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#8E8D89]">
                            {formatRelativeTime(rule.lastEvaluatedAt)}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleRule(rule)}
                              aria-label={`${rule.enabled ? 'Pause' : 'Enable'} rule '${rule.name}'`}
                              className="rounded-md border border-black/[0.1] px-2 py-1 text-[11.5px] font-medium text-[#2F2E2B] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#E5E4E0] dark:hover:bg-[#2D2D2B]"
                            >
                              {rule.enabled ? 'Pause' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditRuleModal(rule)}
                              aria-label={`Edit rule '${rule.name}'`}
                              className="rounded-md border border-black/[0.1] px-2 py-1 text-[11.5px] font-medium text-[#2F2E2B] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#E5E4E0] dark:hover:bg-[#2D2D2B]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRule(rule)}
                              aria-label={`Delete rule '${rule.name}'`}
                              className="rounded-md p-1.5 text-[#787774] hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Tier 3 Bounded Brief Invariants Budget Card */}
            <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#222221]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                    Tier 3 · Bounded Behavioral Invariants (Auto-Injected in Resume Briefs)
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                    Hard-capped so prompt instructions never bloat. Overflowing invariants must be
                    promoted to Tier 1/2 code rules or retired.
                  </p>
                </div>
                <div className="pr-14 font-mono text-[12px] tabular-nums text-[#5C5B57] dark:text-[#B4B3AE]">
                  {overview?.boundedInvariants.invariants.length ?? 0} /{' '}
                  {overview?.boundedInvariants.maxInvariants ?? 10} rules ·{' '}
                  {overview?.boundedInvariants.totalChars ?? 0} /{' '}
                  {overview?.boundedInvariants.maxChars ?? 1500} chars
                </div>
              </div>
              {overview && overview.boundedInvariants.invariants.length > 0 ? (
                <ol className="mt-3 space-y-1.5 border-t border-black/[0.06] pt-3 text-[12.5px] dark:border-white/[0.08]">
                  {overview.boundedInvariants.invariants.map((inv, idx) => (
                    <li key={inv.ruleId} className="flex gap-2">
                      <span className="font-mono text-[11.5px] tabular-nums text-[#8E8D89]">
                        {idx + 1}.
                      </span>
                      <span>
                        <strong className="font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                          {inv.name}:
                        </strong>{' '}
                        <span className="text-[#5C5B57] dark:text-[#B4B3AE]">{inv.text}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2.5 border-t border-black/[0.06] pt-2.5 text-[12px] text-[#8E8D89] dark:border-white/[0.08]">
                  No brief invariants active yet. Add a{' '}
                  <code className="font-mono">brief_invariant</code> rule for judgment rules that
                  cannot be checked mechanically.
                </p>
              )}
            </div>
          </section>
        )}

        {/* TAB 2: DRIFT INCIDENTS */}
        {activeTab === 'incidents' && (
          <section className="mt-5 space-y-4" aria-label="Drift Incidents Ledger">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <select
                  value={incidentStatusFilter}
                  onChange={(e) => setIncidentStatusFilter(e.target.value)}
                  aria-label="Filter incidents by status"
                  className="h-8.5 rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] text-[#2F2E2B] dark:border-white/[0.12] dark:bg-[#222221] dark:text-[#EBEAE6]"
                >
                  <option value="all">All statuses</option>
                  <option value="open">Open</option>
                  <option value="agreed">Agreed (not yet code-enforced)</option>
                  <option value="enforced">Enforced (linked to active rule)</option>
                  <option value="wont_fix">Won&apos;t Fix</option>
                </select>
                <span className="text-[12px] text-[#787774] dark:text-[#9B9A96]">
                  An incident cannot be marked <strong>enforced</strong> until linked to an active
                  Enforcement Rule.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setErrorBanner(null);
                  setIncidentForm({
                    id: undefined,
                    projectId: 'global',
                    title: '',
                    causedBy: 'Process',
                    evidence: '',
                    impact: '',
                    agreedRule: '',
                    status: 'open',
                    linkedRuleId: '',
                  });
                  setIncidentModalOpen(true);
                }}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3 text-[12.5px] font-medium text-white hover:bg-[#353431] dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Log Incident</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221]">
              {filteredIncidents.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <ShieldAlert className="mx-auto h-7 w-7 text-[#9A9995]" />
                  <h2 className="mt-3 text-[14.5px] font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                    No drift incidents recorded
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-[12.5px] text-[#787774] dark:text-[#9B9A96]">
                    Log recurring workflow breakdowns here (or let agents log them via MCP), agree
                    on the corrective rule, and promote it in one click into a real code gate.
                  </p>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-black/[0.07] text-[11px] font-medium uppercase tracking-[0.06em] text-[#787774] dark:border-white/[0.08] dark:text-[#9B9A96]">
                      <th className="px-4 py-2.5">Code</th>
                      <th className="px-3 py-2.5">Incident &amp; Evidence</th>
                      <th className="px-3 py-2.5">Agreed Rule</th>
                      <th className="px-3 py-2.5">Linked Enforcement</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                    {filteredIncidents.map((inc) => (
                      <tr
                        key={inc.id}
                        className="transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                      >
                        <td className="px-4 py-3 align-top font-mono text-[12px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                          <div>{inc.code}</div>
                          <div className="mt-0.5 text-[11px] font-normal text-[#8E8D89]">
                            {inc.projectId}
                          </div>
                        </td>
                        <td className="max-w-[290px] px-3 py-3 align-top">
                          <div className="font-medium text-[#1F1E1C] dark:text-[#F5F4F0]">
                            {inc.title}
                          </div>
                          {inc.evidence && (
                            <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                              Evidence: {inc.evidence}
                            </p>
                          )}
                          <div className="mt-1 text-[11px] text-[#8E8D89]">
                            Caused by {inc.causedBy} · Raised by {inc.raisedBy}
                          </div>
                        </td>
                        <td className="max-w-[250px] px-3 py-3 align-top text-[12px] text-[#5C5B57] dark:text-[#B4B3AE]">
                          {inc.agreedRule || <span className="text-[#9A9995]">Not yet defined</span>}
                        </td>
                        <td className="px-3 py-3 align-top text-[12px]">
                          {inc.linkedRuleName ? (
                            <div>
                              <div className="font-medium text-emerald-800 dark:text-emerald-300">
                                {inc.linkedRuleName}
                              </div>
                              <div className="text-[11px] text-[#787774]">
                                {inc.linkedRuleEnabled ? 'Active rule' : 'Paused rule'} ·{' '}
                                {inc.enforcementMode}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[12px] text-amber-700 dark:text-amber-400">
                              Unenforced (prose only)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top">
                          <select
                            value={inc.status}
                            aria-label={`Status for ${inc.code}`}
                            onChange={(e) =>
                              void handleIncidentStatusChange(
                                inc,
                                e.target.value as GuardrailIncidentStatusId
                              )
                            }
                            className="h-7.5 rounded-md border border-black/[0.1] bg-white px-2 text-[12px] font-medium text-[#2F2E2B] dark:border-white/[0.12] dark:bg-[#1E1E1D] dark:text-[#EBEAE6]"
                          >
                            <option value="open">Open</option>
                            <option value="agreed">Agreed</option>
                            <option value="enforced">Enforced</option>
                            <option value="wont_fix">Won&apos;t Fix</option>
                          </select>
                        </td>
                        <td className="px-4 py-3 align-top text-right">
                          {!inc.linkedRuleId ? (
                            <button
                              type="button"
                              onClick={() => openPromoteIncidentToRule(inc)}
                              aria-label={`Promote ${inc.code} to Rule`}
                              className="inline-flex items-center gap-1 rounded-md border border-black/[0.12] bg-[#FAF9F7] px-2.5 py-1 text-[11.5px] font-medium text-[#1F1E1C] hover:bg-[#EFECE6] dark:border-white/[0.14] dark:bg-[#2B2B29] dark:text-[#F5F4F0] dark:hover:bg-[#353532]"
                            >
                              <span>Promote to Rule</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          ) : (
                            <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                              Linked
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: LOCKS & PROOFS */}
        {activeTab === 'locks_proofs' && (
          <section
            className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2"
            aria-label="Atomic Resource Locks and Verified Proofs"
          >
            {/* Atomic Locks Panel */}
            <div className="flex flex-col rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221]">
              <div className="border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08]">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                  <Lock className="h-4 w-4 text-[#5C6672]" />
                  <span>Atomic Resource Leases</span>
                </div>
                <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                  Single-writer TTL leases prevent two agents from deploying or migrating at once.
                  Expired leases clear automatically.
                </p>
              </div>

              <form
                onSubmit={(e) => void handleAcquireLock(e)}
                className="grid grid-cols-2 gap-2.5 border-b border-black/[0.07] bg-[#FAF9F7]/70 p-4 dark:border-white/[0.08] dark:bg-[#1C1C1B]"
              >
                <div>
                  <label
                    htmlFor="lock-key-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Lock Key
                  </label>
                  <input
                    id="lock-key-input"
                    type="text"
                    required
                    value={lockForm.lockKey}
                    onChange={(e) => setLockForm((f) => ({ ...f, lockKey: e.target.value }))}
                    placeholder="deploy-lock"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="lock-project-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Project Scope
                  </label>
                  <input
                    id="lock-project-input"
                    type="text"
                    value={lockForm.projectId}
                    onChange={(e) => setLockForm((f) => ({ ...f, projectId: e.target.value }))}
                    placeholder="global"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="lock-holder-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Holder Actor
                  </label>
                  <input
                    id="lock-holder-input"
                    type="text"
                    value={lockForm.holderActor}
                    onChange={(e) => setLockForm((f) => ({ ...f, holderActor: e.target.value }))}
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="lock-ttl-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    TTL (Minutes)
                  </label>
                  <input
                    id="lock-ttl-input"
                    type="number"
                    min={1}
                    max={480}
                    value={lockForm.ttlMinutes}
                    onChange={(e) =>
                      setLockForm((f) => ({ ...f, ttlMinutes: Number(e.target.value) || 30 }))
                    }
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] tabular-nums dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div className="col-span-2 flex items-end gap-2">
                  <div className="flex-1">
                    <label
                      htmlFor="lock-purpose-input"
                      className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                    >
                      Purpose (Optional)
                    </label>
                    <input
                      id="lock-purpose-input"
                      type="text"
                      value={lockForm.purpose}
                      onChange={(e) => setLockForm((f) => ({ ...f, purpose: e.target.value }))}
                      placeholder="Release deploy window"
                      className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] dark:border-white/[0.12] dark:bg-[#242423]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={acquiringLock}
                    className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>{acquiringLock ? 'Acquiring...' : 'Acquire Lease'}</span>
                  </button>
                </div>
              </form>

              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {(overview?.locks ?? []).length === 0 ? (
                  <div className="px-4 py-8 text-center text-[12.5px] text-[#8E8D89]">
                    No active resource leases right now.
                  </div>
                ) : (
                  overview!.locks.map((lock) => (
                    <div
                      key={lock.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-[12.5px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                            {lock.lockKey}
                          </span>
                          <span className="font-mono text-[11px] text-[#8E8D89]">
                            {lock.projectId}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[12px] text-[#6B6A66] dark:text-[#A3A29D]">
                          Held by <strong>{lock.holderActor}</strong> ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatRemainingTtl(lock.remainingSeconds)}
                          </span>
                        </div>
                        {lock.purpose && (
                          <div className="mt-0.5 text-[11.5px] text-[#8E8D89]">{lock.purpose}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleReleaseLock(lock.id, lock.lockKey)}
                        aria-label={`Release lock '${lock.lockKey}'`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-black/[0.1] px-2.5 py-1 text-[11.5px] font-medium text-[#2F2E2B] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#E5E4E0] dark:hover:bg-[#2D2D2B]"
                      >
                        <Unlock className="h-3 w-3" />
                        <span>Release</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Verified Proofs Panel */}
            <div className="flex flex-col rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#222221]">
              <div className="border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08]">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                  <ShieldCheck className="h-4 w-4 text-[#5C6672]" />
                  <span>Verified Execution Proofs</span>
                </div>
                <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#9B9A96]">
                  Test runners and CI pipelines post proof receipts here so{' '}
                  <code className="font-mono">require_proof</code> rules verify real execution
                  instead of trusting agent self-claims.
                </p>
              </div>

              <form
                onSubmit={(e) => void handleRecordProof(e)}
                className="grid grid-cols-2 gap-2.5 border-b border-black/[0.07] bg-[#FAF9F7]/70 p-4 dark:border-white/[0.08] dark:bg-[#1C1C1B]"
              >
                <div>
                  <label
                    htmlFor="proof-kind-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Proof Kind
                  </label>
                  <input
                    id="proof-kind-input"
                    type="text"
                    required
                    value={proofForm.proofKind}
                    onChange={(e) => setProofForm((f) => ({ ...f, proofKind: e.target.value }))}
                    placeholder="full_test_suite"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="proof-subject-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Commit SHA / Ref
                  </label>
                  <input
                    id="proof-subject-input"
                    type="text"
                    required
                    value={proofForm.subjectRef}
                    onChange={(e) => setProofForm((f) => ({ ...f, subjectRef: e.target.value }))}
                    placeholder="a1b2c3d"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="proof-project-input"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Project Scope
                  </label>
                  <input
                    id="proof-project-input"
                    type="text"
                    value={proofForm.projectId}
                    onChange={(e) => setProofForm((f) => ({ ...f, projectId: e.target.value }))}
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#242423]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="proof-status-select"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Outcome
                  </label>
                  <select
                    id="proof-status-select"
                    value={proofForm.status}
                    onChange={(e) =>
                      setProofForm((f) => ({
                        ...f,
                        status: e.target.value === 'failed' ? 'failed' : 'passed',
                      }))
                    }
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] dark:border-white/[0.12] dark:bg-[#242423]"
                  >
                    <option value="passed">Passed</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>
                <div className="col-span-2 flex items-end gap-2">
                  <div className="flex-1">
                    <label
                      htmlFor="proof-summary-input"
                      className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                    >
                      Summary
                    </label>
                    <input
                      id="proof-summary-input"
                      type="text"
                      value={proofForm.summary}
                      onChange={(e) => setProofForm((f) => ({ ...f, summary: e.target.value }))}
                      placeholder="142/142 checks passed"
                      className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] dark:border-white/[0.12] dark:bg-[#242423]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={recordingProof}
                    className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3 text-[12px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{recordingProof ? 'Saving...' : 'Record Proof'}</span>
                  </button>
                </div>
              </form>

              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {(overview?.proofs ?? []).length === 0 ? (
                  <div className="px-4 py-8 text-center text-[12.5px] text-[#8E8D89]">
                    No execution proof receipts recorded yet.
                  </div>
                ) : (
                  overview!.proofs.slice(0, 12).map((proof) => (
                    <div
                      key={proof.id}
                      className="flex items-start justify-between gap-3 px-4 py-2.5 text-[12px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                            {proof.proofKind}
                          </span>
                          <span className="font-mono text-[#5C5B57] dark:text-[#B4B3AE]">
                            {proof.subjectRef}
                          </span>
                          <span
                            className={`font-mono text-[10.5px] font-semibold uppercase tracking-wider ${
                              proof.status === 'passed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {proof.status}
                          </span>
                        </div>
                        {proof.summary && (
                          <div className="mt-0.5 text-[#6B6A66] dark:text-[#A3A29D]">
                            {proof.summary}
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 text-right text-[11px] text-[#8E8D89]">
                        <div>{proof.recordedBy}</div>
                        <div className="font-mono tabular-nums">
                          {formatRelativeTime(proof.createdAt)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}

        {/* TAB 4: GATE SIMULATOR & EXTERNAL HOOKS */}
        {activeTab === 'simulator_hooks' && (
          <section className="mt-5 space-y-5" aria-label="Gate Simulator and External Hook Snippets">
            {/* Live Gate Simulator */}
            <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                    Live Gate Simulator
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[#787774] dark:text-[#9B9A96]">
                    Test any MCP tool or external hook action against your live rules, active
                    leases, and proofs without mutating workspace state.
                  </p>
                </div>
              </div>

              <form
                onSubmit={(e) => void handleRunSimulator(e)}
                className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5"
              >
                <div>
                  <label
                    htmlFor="sim-plane"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Plane
                  </label>
                  <select
                    id="sim-plane"
                    value={simForm.plane}
                    onChange={(e) =>
                      setSimForm((f) => ({
                        ...f,
                        plane: e.target.value === 'folio_mcp' ? 'folio_mcp' : 'external_hook',
                      }))
                    }
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] dark:border-white/[0.12] dark:bg-[#1C1C1B]"
                  >
                    <option value="external_hook">External Hook</option>
                    <option value="folio_mcp">Folio MCP</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="sim-project"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Project Scope
                  </label>
                  <input
                    id="sim-project"
                    type="text"
                    value={simForm.projectId}
                    onChange={(e) => setSimForm((f) => ({ ...f, projectId: e.target.value }))}
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#1C1C1B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sim-action"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Action / Tool
                  </label>
                  <input
                    id="sim-action"
                    type="text"
                    required
                    value={simForm.action}
                    onChange={(e) => setSimForm((f) => ({ ...f, action: e.target.value }))}
                    placeholder="deploy"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#1C1C1B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sim-actor"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Actor
                  </label>
                  <input
                    id="sim-actor"
                    type="text"
                    value={simForm.actor}
                    onChange={(e) => setSimForm((f) => ({ ...f, actor: e.target.value }))}
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12.5px] dark:border-white/[0.12] dark:bg-[#1C1C1B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sim-subject"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Commit / Ref
                  </label>
                  <input
                    id="sim-subject"
                    type="text"
                    value={simForm.subjectRef}
                    onChange={(e) => setSimForm((f) => ({ ...f, subjectRef: e.target.value }))}
                    placeholder="Optional SHA"
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#1C1C1B]"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="sim-payload"
                    className="block text-[11px] font-medium uppercase tracking-wider text-[#787774]"
                  >
                    Payload JSON (Optional)
                  </label>
                  <input
                    id="sim-payload"
                    type="text"
                    value={simForm.payloadText}
                    onChange={(e) => setSimForm((f) => ({ ...f, payloadText: e.target.value }))}
                    className="mt-1 h-8.5 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[12px] dark:border-white/[0.12] dark:bg-[#1C1C1B]"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={runningSim}
                    className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-lg bg-[#1F1E1C] px-3 text-[12.5px] font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{runningSim ? 'Checking...' : 'Run Gate Check'}</span>
                  </button>
                </div>
              </form>

              {simResult && (
                <div
                  data-testid="gate-simulator-result"
                  className={`mt-4 rounded-lg border p-4 ${
                    simResult.allowed
                      ? 'border-emerald-300/80 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/30'
                      : 'border-red-300/80 bg-red-50/70 dark:border-red-900/60 dark:bg-red-950/35'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-[13px] font-semibold">
                      {simResult.allowed ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-400" />
                      )}
                      <span
                        className={
                          simResult.allowed
                            ? 'text-emerald-900 dark:text-emerald-200'
                            : 'text-red-900 dark:text-red-200'
                        }
                      >
                        HTTP {simResult.statusCode} · {simResult.allowed ? 'ALLOWED' : 'BLOCKED'}
                      </span>
                    </div>
                    <span className="font-mono text-[11.5px] tabular-nums text-[#6B6A66] dark:text-[#A3A29D]">
                      {simResult.checkedRuleIds.length} rule(s) evaluated ·{' '}
                      {simResult.blockingViolations.length} blocking · {simResult.warnings.length}{' '}
                      warning(s)
                    </span>
                  </div>

                  {simResult.blockingViolations.length > 0 && (
                    <ul className="mt-3 space-y-2 border-t border-red-300/50 pt-3 text-[12.5px] dark:border-red-900/50">
                      {simResult.blockingViolations.map((v) => (
                        <li key={`${v.ruleId}-${v.code}`}>
                          <div className="font-medium text-red-950 dark:text-red-100">
                            <span className="font-mono text-[11.5px]">[{v.code}]</span> {v.ruleName}
                            : {v.message}
                          </div>
                          <div className="mt-0.5 text-[12px] text-red-800/90 dark:text-red-200/80">
                            Remediation: {v.remediation}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {simResult.warnings.length > 0 && (
                    <ul className="mt-3 space-y-1.5 border-t border-black/[0.08] pt-2.5 text-[12px] text-amber-900 dark:border-white/[0.08] dark:text-amber-200">
                      {simResult.warnings.map((w) => (
                        <li key={`${w.ruleId}-${w.code}`}>
                          <span className="font-mono">[{w.code}]</span> {w.ruleName}: {w.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* External Hook Snippets */}
            <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#222221]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]">
                    <Code2 className="h-4 w-4 text-[#5C6672]" />
                    <span>Tier 2 · External Chokepoint Hook Snippets</span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-[#787774] dark:text-[#9B9A96]">
                    Drop 10 lines into your repo&apos;s git hook, deploy script, or CLI agent hook
                    so Folio deterministically blocks non-compliant runs outside the app.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopySnippet()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] px-3 text-[12px] font-medium text-[#2F2E2B] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#EBEAE6] dark:hover:bg-[#2D2D2B]"
                >
                  {copiedHook ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Clipboard className="h-3.5 w-3.5" />}
                  <span>{copiedHook ? 'Copied' : 'Copy Snippet'}</span>
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5 border-b border-black/[0.07] pb-2.5 dark:border-white/[0.08]">
                {(Object.keys(hookSnippets) as HookSnippetKind[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setHookTab(key)}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      hookTab === key
                        ? 'bg-[#1F1E1C] text-white dark:bg-[#F2F1ED] dark:text-[#191918]'
                        : 'text-[#6B6A66] hover:bg-black/[0.04] dark:text-[#A3A29D] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {hookSnippets[key].label}
                  </button>
                ))}
              </div>

              <div className="mt-3">
                <div className="mb-1.5 font-mono text-[11px] text-[#8E8D89]">
                  {hookSnippets[hookTab].filename}
                </div>
                <pre className="overflow-x-auto rounded-lg border border-black/[0.08] bg-[#1C1C1B] p-3.5 font-mono text-[12px] leading-relaxed text-[#E6E5E0] dark:border-white/[0.08]">
                  <code>{hookSnippets[hookTab].code}</code>
                </pre>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* RULE BUILDER MODAL */}
      {ruleModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rule-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-black/[0.1] bg-white p-5 shadow-xl dark:border-white/[0.12] dark:bg-[#222221]">
            <div className="flex items-center justify-between border-b border-black/[0.07] pb-3 dark:border-white/[0.08]">
              <h2
                id="rule-modal-title"
                className="text-[15px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]"
              >
                {ruleForm.id
                  ? 'Edit Enforcement Rule'
                  : ruleForm.linkIncidentId
                    ? 'Promote Drift Incident to Enforcement Rule'
                    : 'New Enforcement Rule'}
              </h2>
              <button
                type="button"
                onClick={() => setRuleModalOpen(false)}
                aria-label="Close rule modal"
                className="rounded-md p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveRule(e)} className="mt-4 space-y-3.5 text-[12.5px]">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="rule-name" className="block font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                    Rule Name
                  </label>
                  <input
                    id="rule-name"
                    type="text"
                    required
                    value={ruleForm.name}
                    onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Require deploy lock before production deploy"
                    className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                  />
                </div>

                <div>
                  <label htmlFor="rule-type" className="block font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                    Enforcement Primitive
                  </label>
                  <select
                    id="rule-type"
                    value={ruleForm.ruleType}
                    onChange={(e) => {
                      const nextType = e.target.value as EnforcementRuleTypeId;
                      const meta = RULE_TYPE_META[nextType];
                      setRuleForm((f) => ({
                        ...f,
                        ruleType: nextType,
                        enforcementPlane: meta.defaultPlane,
                        targetActionsText: meta.defaultActions,
                      }));
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                  >
                    {(Object.keys(RULE_TYPE_META) as EnforcementRuleTypeId[]).map((rt) => (
                      <option key={rt} value={rt}>
                        {RULE_TYPE_META[rt].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="rule-project" className="block font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                    Project Scope
                  </label>
                  <input
                    id="rule-project"
                    type="text"
                    value={ruleForm.projectId}
                    onChange={(e) => setRuleForm((f) => ({ ...f, projectId: e.target.value }))}
                    placeholder="global or project slug/id"
                    className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                  />
                </div>

                <div className="sm:col-span-2 rounded-lg border border-black/[0.07] bg-[#FAF9F7] px-3 py-2 text-[12px] text-[#6B6A66] dark:border-white/[0.08] dark:bg-[#1C1C1B] dark:text-[#A3A29D]">
                  {RULE_TYPE_META[ruleForm.ruleType].hint}
                </div>

                {ruleForm.ruleType !== 'brief_invariant' && (
                  <>
                    <div>
                      <label htmlFor="rule-plane" className="block font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                        Enforcement Tier
                      </label>
                      <select
                        id="rule-plane"
                        value={ruleForm.enforcementPlane}
                        onChange={(e) =>
                          setRuleForm((f) => ({
                            ...f,
                            enforcementPlane: e.target.value as EnforcementPlaneId,
                          }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      >
                        <option value="both">Tier 1 + 2 · Folio MCP &amp; External Hook</option>
                        <option value="folio_mcp">Tier 1 · Folio MCP Only</option>
                        <option value="external_hook">Tier 2 · External Hook Only</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="rule-severity" className="block font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                        Severity
                      </label>
                      <select
                        id="rule-severity"
                        value={ruleForm.severity}
                        onChange={(e) =>
                          setRuleForm((f) => ({
                            ...f,
                            severity: e.target.value === 'warn' ? 'warn' : 'block',
                          }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      >
                        <option value="block">Block (HTTP 409 Conflict)</option>
                        <option value="warn">Warn only (allow with warning)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="rule-actions" className="block font-medium text-[#2F2E2B] dark:text-[#E5E4E0]">
                        Target Actions (comma-separated or *)
                      </label>
                      <input
                        id="rule-actions"
                        type="text"
                        value={ruleForm.targetActionsText}
                        onChange={(e) =>
                          setRuleForm((f) => ({ ...f, targetActionsText: e.target.value }))
                        }
                        placeholder="deploy, git_push, create_handoff_thread"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                  </>
                )}

                {/* Primitive-specific configuration */}
                {ruleForm.ruleType === 'wip_cap' && (
                  <>
                    <div>
                      <label htmlFor="cfg-max-count" className="block font-medium">
                        Max Concurrent Items
                      </label>
                      <input
                        id="cfg-max-count"
                        type="number"
                        min={1}
                        max={200}
                        value={ruleForm.maxCount}
                        onChange={(e) =>
                          setRuleForm((f) => ({ ...f, maxCount: Number(e.target.value) || 1 }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-statuses" className="block font-medium">
                        Matching Statuses
                      </label>
                      <input
                        id="cfg-statuses"
                        type="text"
                        value={ruleForm.matchStatuses}
                        onChange={(e) => setRuleForm((f) => ({ ...f, matchStatuses: e.target.value }))}
                        placeholder="open, claimed"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-verdicts" className="block font-medium">
                        Matching Verdicts (Optional)
                      </label>
                      <input
                        id="cfg-verdicts"
                        type="text"
                        value={ruleForm.matchVerdicts}
                        onChange={(e) => setRuleForm((f) => ({ ...f, matchVerdicts: e.target.value }))}
                        placeholder="PENDING"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-title-contains" className="block font-medium">
                        Title Filter (Optional)
                      </label>
                      <input
                        id="cfg-title-contains"
                        type="text"
                        value={ruleForm.titleContains}
                        onChange={(e) => setRuleForm((f) => ({ ...f, titleContains: e.target.value }))}
                        placeholder="e.g. READY"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'require_lock' && (
                  <>
                    <div>
                      <label htmlFor="cfg-lock-key" className="block font-medium">
                        Required Lock Key
                      </label>
                      <input
                        id="cfg-lock-key"
                        type="text"
                        value={ruleForm.lockKey}
                        onChange={(e) => setRuleForm((f) => ({ ...f, lockKey: e.target.value }))}
                        placeholder="deploy-lock"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-[12.5px]">
                        <input
                          type="checkbox"
                          checked={ruleForm.requireHolderMatch}
                          onChange={(e) =>
                            setRuleForm((f) => ({ ...f, requireHolderMatch: e.target.checked }))
                          }
                        />
                        <span>Caller must match lease holder</span>
                      </label>
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'require_proof' && (
                  <>
                    <div>
                      <label htmlFor="cfg-proof-kind" className="block font-medium">
                        Required Proof Kind
                      </label>
                      <input
                        id="cfg-proof-kind"
                        type="text"
                        value={ruleForm.proofKind}
                        onChange={(e) => setRuleForm((f) => ({ ...f, proofKind: e.target.value }))}
                        placeholder="full_test_suite"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-proof-age" className="block font-medium">
                        Max Proof Age (Minutes)
                      </label>
                      <input
                        id="cfg-proof-age"
                        type="number"
                        min={1}
                        max={2880}
                        value={ruleForm.maxAgeMinutes}
                        onChange={(e) =>
                          setRuleForm((f) => ({ ...f, maxAgeMinutes: Number(e.target.value) || 120 }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-4">
                      <label className="inline-flex items-center gap-2 text-[12.5px]">
                        <input
                          type="checkbox"
                          checked={ruleForm.requireSubjectMatch}
                          onChange={(e) =>
                            setRuleForm((f) => ({ ...f, requireSubjectMatch: e.target.checked }))
                          }
                        />
                        <span>Require exact commit SHA / subjectRef match</span>
                      </label>
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'require_fields' && (
                  <>
                    <div>
                      <label htmlFor="cfg-req-fields" className="block font-medium">
                        Required Fields (comma-separated)
                      </label>
                      <input
                        id="cfg-req-fields"
                        type="text"
                        value={ruleForm.requiredFields}
                        onChange={(e) => setRuleForm((f) => ({ ...f, requiredFields: e.target.value }))}
                        placeholder="summary, lastCommitSha"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-max-summary" className="block font-medium">
                        Max Summary Chars (Optional)
                      </label>
                      <input
                        id="cfg-max-summary"
                        type="number"
                        min={0}
                        value={ruleForm.maxSummaryChars}
                        onChange={(e) =>
                          setRuleForm((f) => ({ ...f, maxSummaryChars: e.target.value }))
                        }
                        placeholder="300"
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'require_session_awareness' && (
                  <>
                    <div>
                      <label htmlFor="cfg-awareness-ttl" className="block font-medium">
                        Max Session Lease Age (Minutes)
                      </label>
                      <input
                        id="cfg-awareness-ttl"
                        type="number"
                        min={5}
                        max={1440}
                        value={ruleForm.maxAgeMinutes}
                        onChange={(e) =>
                          setRuleForm((f) => ({
                            ...f,
                            maxAgeMinutes: Number(e.target.value) || 240,
                          }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-[12.5px]">
                        <input
                          type="checkbox"
                          checked={ruleForm.requireCurrentDigest}
                          onChange={(e) =>
                            setRuleForm((f) => ({
                              ...f,
                              requireCurrentDigest: e.target.checked,
                            }))
                          }
                        />
                        <span>Rotate lease when Decision Ledger rulings change</span>
                      </label>
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'anti_monolith_drift' && (
                  <>
                    <div>
                      <label htmlFor="cfg-max-live-state" className="block font-medium">
                        Max Live STATE Chars
                      </label>
                      <input
                        id="cfg-max-live-state"
                        type="number"
                        min={1500}
                        max={200000}
                        value={ruleForm.maxLiveStateChars}
                        onChange={(e) =>
                          setRuleForm((f) => ({
                            ...f,
                            maxLiveStateChars: Number(e.target.value) || 12000,
                          }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-hard-max-md" className="block font-medium">
                        Hard Max Markdown Chars
                      </label>
                      <input
                        id="cfg-hard-max-md"
                        type="number"
                        min={4000}
                        max={500000}
                        value={ruleForm.hardMaxMarkdownChars}
                        onChange={(e) =>
                          setRuleForm((f) => ({
                            ...f,
                            hardMaxMarkdownChars: Number(e.target.value) || 24000,
                          }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'recursive_handoff_contract' && (
                  <>
                    <div>
                      <label htmlFor="cfg-handoff-max-summary" className="block font-medium">
                        Max Handoff Summary Chars
                      </label>
                      <input
                        id="cfg-handoff-max-summary"
                        type="number"
                        min={120}
                        max={5000}
                        value={ruleForm.maxSummaryChars || '1200'}
                        onChange={(e) =>
                          setRuleForm((f) => ({ ...f, maxSummaryChars: e.target.value }))
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                      />
                    </div>
                    <div className="space-y-1.5 pt-2">
                      <label className="flex items-center gap-2 text-[12px]">
                        <input
                          type="checkbox"
                          checked={ruleForm.requireEvidenceTagsOnDiagnostics}
                          onChange={(e) =>
                            setRuleForm((f) => ({
                              ...f,
                              requireEvidenceTagsOnDiagnostics: e.target.checked,
                            }))
                          }
                        />
                        <span>Require [REPRODUCED] or [HYPOTHESIS] on blockers</span>
                      </label>
                      <label className="flex items-center gap-2 text-[12px]">
                        <input
                          type="checkbox"
                          checked={ruleForm.requireProofOnVerified}
                          onChange={(e) =>
                            setRuleForm((f) => ({
                              ...f,
                              requireProofOnVerified: e.target.checked,
                            }))
                          }
                        />
                        <span>Require commit SHA / proof on VERIFIED verdict</span>
                      </label>
                    </div>
                  </>
                )}

                {ruleForm.ruleType === 'brief_invariant' && (
                  <div className="sm:col-span-2">
                    <label htmlFor="cfg-invariant-text" className="block font-medium">
                      Invariant Instruction (Injected into Project Resume Brief)
                    </label>
                    <textarea
                      id="cfg-invariant-text"
                      rows={3}
                      required
                      value={ruleForm.invariantText}
                      onChange={(e) => setRuleForm((f) => ({ ...f, invariantText: e.target.value }))}
                      placeholder="Concise 1-2 sentence invariant (counts toward the 1,500-char brief cap)."
                      className="mt-1 w-full rounded-lg border border-black/[0.12] bg-white p-2.5 text-[12.5px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label htmlFor="rule-desc" className="block font-medium">
                    Description / Rationale (Optional)
                  </label>
                  <textarea
                    id="rule-desc"
                    rows={2}
                    value={ruleForm.description}
                    onChange={(e) => setRuleForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Why this rule exists and what failure mode it prevents."
                    className="mt-1 w-full rounded-lg border border-black/[0.12] bg-white p-2.5 text-[12.5px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-black/[0.07] pt-3.5 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setRuleModalOpen(false)}
                  className="h-8.5 rounded-lg border border-black/[0.1] px-3.5 font-medium text-[#5C5B57] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-[#2D2D2B]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRule}
                  className="h-8.5 rounded-lg bg-[#1F1E1C] px-4 font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                >
                  {savingRule ? 'Saving...' : 'Save Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LOG DRIFT INCIDENT MODAL */}
      {incidentModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="incident-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-black/[0.1] bg-white p-5 shadow-xl dark:border-white/[0.12] dark:bg-[#222221]">
            <div className="flex items-center justify-between border-b border-black/[0.07] pb-3 dark:border-white/[0.08]">
              <h2
                id="incident-modal-title"
                className="text-[15px] font-semibold text-[#1F1E1C] dark:text-[#F5F4F0]"
              >
                Log Drift Incident
              </h2>
              <button
                type="button"
                onClick={() => setIncidentModalOpen(false)}
                aria-label="Close incident modal"
                className="rounded-md p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveIncident(e)}
              className="mt-4 space-y-3 text-[12.5px]"
            >
              <div>
                <label htmlFor="inc-title" className="block font-medium">
                  What drifted or broke?
                </label>
                <input
                  id="inc-title"
                  type="text"
                  required
                  value={incidentForm.title}
                  onChange={(e) => setIncidentForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Agent deployed without running full verification suite"
                  className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inc-project" className="block font-medium">
                    Project Scope
                  </label>
                  <input
                    id="inc-project"
                    type="text"
                    value={incidentForm.projectId}
                    onChange={(e) => setIncidentForm((f) => ({ ...f, projectId: e.target.value }))}
                    className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 font-mono text-[12px] dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                  />
                </div>
                <div>
                  <label htmlFor="inc-caused" className="block font-medium">
                    Caused By
                  </label>
                  <input
                    id="inc-caused"
                    type="text"
                    value={incidentForm.causedBy}
                    onChange={(e) => setIncidentForm((f) => ({ ...f, causedBy: e.target.value }))}
                    placeholder="Process, Agent, Tooling"
                    className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="inc-evidence" className="block font-medium">
                  Evidence (Commit, Log, Thread ID)
                </label>
                <input
                  id="inc-evidence"
                  type="text"
                  value={incidentForm.evidence}
                  onChange={(e) => setIncidentForm((f) => ({ ...f, evidence: e.target.value }))}
                  placeholder="Link or citation proving the incident occurred"
                  className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                />
              </div>
              <div>
                <label htmlFor="inc-impact" className="block font-medium">
                  Impact
                </label>
                <input
                  id="inc-impact"
                  type="text"
                  value={incidentForm.impact}
                  onChange={(e) => setIncidentForm((f) => ({ ...f, impact: e.target.value }))}
                  placeholder="e.g. 15-minute broken build and manual rollback"
                  className="mt-1 h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                />
              </div>
              <div>
                <label htmlFor="inc-agreed-rule" className="block font-medium">
                  Agreed Corrective Rule
                </label>
                <textarea
                  id="inc-agreed-rule"
                  rows={2}
                  value={incidentForm.agreedRule}
                  onChange={(e) => setIncidentForm((f) => ({ ...f, agreedRule: e.target.value }))}
                  placeholder="Describe the rule to promote into deterministic enforcement"
                  className="mt-1 w-full rounded-lg border border-black/[0.12] bg-white p-2.5 dark:border-white/[0.14] dark:bg-[#1C1C1B]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-black/[0.07] pt-3.5 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setIncidentModalOpen(false)}
                  className="h-8.5 rounded-lg border border-black/[0.1] px-3.5 font-medium text-[#5C5B57] hover:bg-[#F3F2EE] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-[#2D2D2B]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingIncident}
                  className="h-8.5 rounded-lg bg-[#1F1E1C] px-4 font-medium text-white hover:bg-[#353431] disabled:opacity-50 dark:bg-[#F2F1ED] dark:text-[#191918] dark:hover:bg-white"
                >
                  {savingIncident ? 'Logging...' : 'Save Incident'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
