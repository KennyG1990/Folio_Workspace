import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Building2,
  Check,
  Copy,
  CreditCard,
  KeyRound,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  canPerformWorkspaceAction,
  SAAS_PLAN_DEFINITIONS,
  type SaasPlanTierId,
  type WorkspaceMemberRole,
} from '../lib/saasSwitchingEngine';

export interface SaasWorkspaceListItemDto {
  id: string;
  slug: string;
  name: string;
  planTier: SaasPlanTierId;
  billingInterval: string;
  role: WorkspaceMemberRole;
  seatLimit: number;
  memberCount: number;
  aiMonthlyQuota: number;
  aiActionsUsed: number;
  licenseKeyPreview?: string | null;
}

interface WorkspaceMemberDto {
  id: string;
  email: string;
  displayName: string;
  role: WorkspaceMemberRole;
  status: string;
  createdAt: string;
}

interface DeliveryLogDto {
  id: string;
  channel: string;
  eventType: string;
  recipient: string;
  subject: string;
  status: string;
  detail: string | null;
  createdAt: string;
}

interface WorkspaceOverviewResponseDto {
  ok: boolean;
  callerRole: WorkspaceMemberRole;
  workspace: {
    id: string;
    slug: string;
    name: string;
    planTier: SaasPlanTierId;
    billingInterval: string;
    seatLimit: number;
    aiMonthlyQuota: number;
    licenseKeyPreview: string | null;
  } | null;
  members: WorkspaceMemberDto[];
  usage: {
    periodKey: string;
    aiActionsUsed: number;
    voiceTurnsUsed: number;
    totalAiUsed: number;
    aiMonthlyQuota: number;
    outboundAlertsSent: number;
  };
  alertConfig: {
    enabled: boolean;
    recipientEmails: string[];
    webhookUrl: string;
    hasWebhookSecret: boolean;
    notifyOnProposalSign: boolean;
    notifyOnBooking: boolean;
    notifyOnFormSubmit: boolean;
    notifyOnPortalComment: boolean;
  };
  deliveryLogs: DeliveryLogDto[];
  stripeConfigured: boolean;
  emailConfigured: boolean;
}

export type WorkspaceAdminTabId = 'workspaces' | 'members' | 'billing' | 'alerts';

interface WorkspaceBillingAndTeamModalProps {
  isOpen: boolean;
  initialTab?: WorkspaceAdminTabId;
  activeWorkspaceId: string;
  workspaces: SaasWorkspaceListItemDto[];
  authToken: string | null;
  isAuthenticated: boolean;
  onClose: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onWorkspacesChanged: () => void;
  onOpenAuth: () => void;
}

export function WorkspaceBillingAndTeamModal({
  isOpen,
  initialTab = 'billing',
  activeWorkspaceId,
  workspaces,
  authToken,
  isAuthenticated,
  onClose,
  onSelectWorkspace,
  onWorkspacesChanged,
  onOpenAuth,
}: WorkspaceBillingAndTeamModalProps) {
  const [tab, setTab] = useState<WorkspaceAdminTabId>(initialTab);
  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<WorkspaceOverviewResponseDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Workspace State
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  // Team Invite State
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceMemberRole>('member');
  const [inviting, setInviting] = useState(false);

  // Billing & Sovereign License State
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('annual');
  const [submittingPlan, setSubmittingPlan] = useState<SaasPlanTierId | null>(null);
  const [licenseInput, setLicenseInput] = useState('');
  const [issuedDevLicense, setIssuedDevLicense] = useState<string | null>(null);
  const [copiedLicense, setCopiedLicense] = useState(false);
  const [activatingLicense, setActivatingLicense] = useState(false);

  // Outbound Alerts State
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [emailsInput, setEmailsInput] = useState('');
  const [webhookUrlInput, setWebhookUrlInput] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [notifyProposal, setNotifyProposal] = useState(true);
  const [notifyBooking, setNotifyBooking] = useState(true);
  const [notifyForm, setNotifyForm] = useState(true);
  const [notifyPortal, setNotifyPortal] = useState(true);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [testingAlerts, setTestingAlerts] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setError(null);
      setNotice(null);
    }
  }, [initialTab, isOpen]);

  const buildHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    return headers;
  }, [authToken]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/overview`,
        {
          credentials: 'same-origin',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        }
      );
      const data = (await resp.json().catch(() => ({}))) as WorkspaceOverviewResponseDto & {
        error?: string;
      };
      if (!resp.ok) {
        setError(data.error || 'Could not load workspace settings.');
        return;
      }
      setOverview(data);
      setAlertsEnabled(data.alertConfig.enabled);
      setEmailsInput(data.alertConfig.recipientEmails.join(', '));
      setWebhookUrlInput(data.alertConfig.webhookUrl);
      setNotifyProposal(data.alertConfig.notifyOnProposalSign);
      setNotifyBooking(data.alertConfig.notifyOnBooking);
      setNotifyForm(data.alertConfig.notifyOnFormSubmit);
      setNotifyPortal(data.alertConfig.notifyOnPortalComment);
    } catch {
      setError('Unable to reach workspace administration API.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, authToken]);

  useEffect(() => {
    if (!isOpen) return;
    void loadOverview();
  }, [isOpen, loadOverview]);

  if (!isOpen) return null;

  const callerRole: WorkspaceMemberRole = overview?.callerRole ?? 'member';
  const canManageMembers = canPerformWorkspaceAction(callerRole, 'manage_members');
  const canManageBilling = canPerformWorkspaceAction(callerRole, 'manage_billing');
  const canConfigureAlerts = canPerformWorkspaceAction(callerRole, 'configure_alerts');

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch('/api/saas/workspaces', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(),
        body: JSON.stringify({ name: newWorkspaceName.trim() }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: { id: string; name: string };
        error?: string;
      };
      if (!resp.ok || !data.workspace) {
        setError(data.error || 'Failed to create isolated workspace.');
        return;
      }
      setNewWorkspaceName('');
      onWorkspacesChanged();
      onSelectWorkspace(data.workspace.id);
      setNotice(`Created and switched to isolated workspace "${data.workspace.name}".`);
    } catch {
      setError('Network error creating workspace.');
    } finally {
      setCreatingWorkspace(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/members`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({
            email: inviteEmail.trim(),
            displayName: inviteName.trim() || undefined,
            role: inviteRole,
          }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        setError(data.error || 'Could not invite member.');
        return;
      }
      setInviteEmail('');
      setInviteName('');
      setNotice(`Added ${inviteEmail.trim()} as ${inviteRole}.`);
      onWorkspacesChanged();
      await loadOverview();
    } catch {
      setError('Network error inviting member.');
    } finally {
      setInviting(false);
    }
  };

  const handleUpdateMemberRole = async (memberId: string, nextRole: WorkspaceMemberRole) => {
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/members/${encodeURIComponent(memberId)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({ role: nextRole }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        setError(data.error || 'Could not update role.');
        return;
      }
      setNotice(`Updated member role to ${nextRole}.`);
      await loadOverview();
    } catch {
      setError('Network error updating member role.');
    }
  };

  const handleRevokeMember = async (memberId: string, email: string) => {
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/members/${encodeURIComponent(memberId)}`,
        {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: buildHeaders(),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        setError(data.error || 'Could not remove member.');
        return;
      }
      setNotice(`Revoked workspace access for ${email}.`);
      onWorkspacesChanged();
      await loadOverview();
    } catch {
      setError('Network error removing member.');
    }
  };

  const handleSelectPlanTier = async (planTier: SaasPlanTierId) => {
    setSubmittingPlan(planTier);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/checkout`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({ planTier, billingInterval }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        mode?: 'stripe_redirect' | 'preview_plan_applied';
        checkoutUrl?: string;
        notice?: string;
        error?: string;
      };
      if (!resp.ok) {
        setError(data.error || 'Could not update subscription plan.');
        return;
      }
      if (data.mode === 'stripe_redirect' && data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      setNotice(data.notice || `Switched workspace to ${SAAS_PLAN_DEFINITIONS[planTier].name}.`);
      onWorkspacesChanged();
      await loadOverview();
    } catch {
      setError('Network error updating plan.');
    } finally {
      setSubmittingPlan(null);
    }
  };

  const handleIssueSelfHostedLicense = async () => {
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/issue-dev-license`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({}),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        licenseKey?: string;
        error?: string;
      };
      if (!resp.ok || !data.licenseKey) {
        setError(data.error || 'Could not issue Sovereign license key.');
        return;
      }
      setIssuedDevLicense(data.licenseKey);
      setLicenseInput(data.licenseKey);
      setNotice('Generated cryptographically signed Sovereign Self-Hosted license key.');
    } catch {
      setError('Network error issuing license.');
    }
  };

  const handleActivateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!licenseInput.trim()) return;
    setActivatingLicense(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/activate-license`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({ licenseKey: licenseInput.trim() }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        licensePreview?: string;
        error?: string;
      };
      if (!resp.ok) {
        setError(data.error || 'License verification failed.');
        return;
      }
      setNotice(`Activated Sovereign Self-Hosted license (${data.licensePreview}).`);
      onWorkspacesChanged();
      await loadOverview();
    } catch {
      setError('Network error verifying license.');
    } finally {
      setActivatingLicense(false);
    }
  };

  const handleSaveAlerts = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAlerts(true);
    setError(null);
    setNotice(null);
    try {
      const recipientEmails = emailsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/alerts`,
        {
          method: 'PUT',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({
            enabled: alertsEnabled,
            recipientEmails,
            webhookUrl: webhookUrlInput.trim(),
            webhookSecret: webhookSecretInput.trim() || undefined,
            notifyOnProposalSign: notifyProposal,
            notifyOnBooking: notifyBooking,
            notifyOnFormSubmit: notifyForm,
            notifyOnPortalComment: notifyPortal,
          }),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        setError(data.error || 'Could not save outbound alert configuration.');
        return;
      }
      setWebhookSecretInput('');
      setNotice('Saved outbound email and webhook alert settings.');
      await loadOverview();
    } catch {
      setError('Network error saving alert settings.');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleSendTestAlert = async () => {
    setTestingAlerts(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(
        `/api/saas/workspaces/${encodeURIComponent(activeWorkspaceId)}/alerts/test`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: buildHeaders(),
          body: JSON.stringify({}),
        }
      );
      const data = (await resp.json().catch(() => ({}))) as {
        dispatched?: number;
        error?: string;
      };
      if (!resp.ok) {
        setError(data.error || 'Test alert could not be dispatched.');
        return;
      }
      setNotice(`Dispatched verification alert (${data.dispatched ?? 0} delivery log entries recorded).`);
      await loadOverview();
    } catch {
      setError('Network error sending test alert.');
    } finally {
      setTestingAlerts(false);
    }
  };

  const activeTierId: SaasPlanTierId = overview?.workspace?.planTier ?? 'free_trial';
  const activePlan = SAAS_PLAN_DEFINITIONS[activeTierId] ?? SAAS_PLAN_DEFINITIONS.free_trial;
  const usedPct = overview
    ? Math.min(100, Math.round((overview.usage.totalAiUsed / Math.max(1, overview.usage.aiMonthlyQuota)) * 100))
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 py-6 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Workspaces, Team Roles, Billing and Outbound Alerts"
        data-testid="workspace-billing-team-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white text-neutral-900 shadow-2xl dark:border-neutral-800 dark:bg-[#191918] dark:text-neutral-100"
      >
        {/* Header */}
        <div className="border-b border-neutral-200 px-6 py-4 dark:border-neutral-800">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <span>{overview?.workspace?.name || 'Primary Studio Workspace'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">Role: {callerRole}</span>
                <span aria-hidden="true">·</span>
                <span>{activePlan.name}</span>
              </div>
              <h2 className="mt-0.5 text-base font-semibold text-neutral-950 dark:text-white">
                Multi-Tenant Workspaces, Team RBAC &amp; Commercial Billing
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close workspace administration"
              className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Tabs */}
          <div
            role="tablist"
            aria-label="Workspace administration sections"
            className="mt-3.5 inline-flex flex-wrap items-center gap-1 rounded-lg bg-neutral-100 p-1 dark:bg-neutral-900"
          >
            {(
              [
                { id: 'workspaces', label: 'Workspaces', icon: Building2 },
                { id: 'members', label: 'Team & Roles', icon: Users },
                { id: 'billing', label: 'Plans & License', icon: CreditCard },
                { id: 'alerts', label: 'Outbound Alerts', icon: Bell },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`saas-admin-tab-${item.id}`}
                  onClick={() => {
                    setTab(item.id);
                    setError(null);
                    setNotice(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    selected
                      ? 'bg-white text-neutral-950 shadow-2xs dark:bg-neutral-800 dark:text-white'
                      : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {!isAuthenticated && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-xs text-amber-950 dark:text-amber-200">
              <span>
                You are currently in unauthenticated preview/sandbox mode. Sign in or create an owner account to create isolated client workspaces, invite members, or save billing &amp; alert rules.
              </span>
              <button
                type="button"
                data-testid="saas-admin-signin-prompt-btn"
                onClick={() => {
                  onClose();
                  onOpenAuth();
                }}
                className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 dark:bg-white dark:text-neutral-900"
              >
                Create Account / Sign In
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              data-testid="saas-admin-error-banner"
              className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/[0.08] px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              data-testid="saas-admin-notice-banner"
              className="flex items-start gap-2 rounded-lg border border-emerald-600/30 bg-emerald-500/[0.08] px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300"
            >
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="space-y-3 py-6">
              <div className="h-10 w-full animate-pulse rounded-lg bg-neutral-100 dark:bg-neutral-800" />
              <div className="h-28 w-full animate-pulse rounded-lg bg-neutral-100 dark:bg-neutral-800" />
            </div>
          ) : tab === 'workspaces' ? (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                  Isolated Client &amp; Practice Workspaces
                </h3>
                <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                  Each workspace maintains its own encrypted page scope, IndexedDB cache, WebSocket room, member permissions, and monthly AI usage ledger.
                </p>

                <div className="mt-4 divide-y divide-neutral-200 rounded-xl border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
                  {workspaces.map((ws) => {
                    const isCurrent = ws.id === activeWorkspaceId;
                    const tierDef = SAAS_PLAN_DEFINITIONS[ws.planTier] ?? SAAS_PLAN_DEFINITIONS.free_trial;
                    return (
                      <div
                        key={ws.id}
                        data-testid={`workspace-row-${ws.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div>
                          <div className="text-sm font-semibold text-neutral-950 dark:text-white">
                            {ws.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                            <span>ID: {ws.id}</span>
                            <span aria-hidden="true">·</span>
                            <span>Role: {ws.role}</span>
                            <span aria-hidden="true">·</span>
                            <span>{tierDef.name}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {ws.memberCount}/{ws.seatLimit} seats
                            </span>
                          </div>
                        </div>

                        {isCurrent ? (
                          <span className="font-mono text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                            Active Workspace
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid={`switch-workspace-btn-${ws.id}`}
                            onClick={() => onSelectWorkspace(ws.id)}
                            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-800 whitespace-nowrap shrink-0 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                          >
                            Switch Workspace
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <form
                onSubmit={handleCreateWorkspace}
                className="space-y-3 border-t border-neutral-200 pt-5 dark:border-neutral-800"
              >
                <label
                  htmlFor="new-workspace-name-input"
                  className="block text-xs font-semibold text-neutral-900 dark:text-white"
                >
                  Create New Isolated Workspace
                </label>
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    id="new-workspace-name-input"
                    data-testid="create-workspace-name-input"
                    type="text"
                    required
                    value={newWorkspaceName}
                    onChange={(e) => setNewWorkspaceName(e.target.value)}
                    placeholder="e.g. Acme Retainer Studio or Internal R&D"
                    className="h-10 flex-1 rounded-lg border border-neutral-300 bg-transparent px-3 text-sm outline-none focus:border-[#1E40AF] dark:border-neutral-700"
                  />
                  <button
                    type="submit"
                    data-testid="create-workspace-submit-btn"
                    disabled={creatingWorkspace || !newWorkspaceName.trim()}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-neutral-900 px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{creatingWorkspace ? 'Creating…' : 'Create Isolated Workspace'}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : tab === 'members' ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                    Team Seats &amp; Guest Access Control
                  </h3>
                  <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                    Owners &amp; Admins manage workspace settings; Members edit pages; Guests read &amp; comment without consuming paid seats.
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                  {overview?.members.filter((m) => m.role !== 'guest').length ?? 1} /{' '}
                  {overview?.workspace?.seatLimit ?? 2} paid seats used
                </span>
              </div>

              <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
                      <th className="px-4 py-2.5 font-semibold">Member</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Role</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {(overview?.members ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-neutral-500">
                          Sign in to initialize workspace membership records.
                        </td>
                      </tr>
                    ) : (
                      overview?.members.map((m) => (
                        <tr key={m.id} data-testid={`member-row-${m.email}`}>
                          <td className="px-4 py-3">
                            <div className="font-medium text-neutral-950 dark:text-white">
                              {m.displayName}
                            </div>
                            <div className="font-mono text-[11px] text-neutral-500">{m.email}</div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-neutral-600 dark:text-neutral-400">
                            {m.status}
                          </td>
                          <td className="px-4 py-3">
                            {m.role === 'owner' || !canManageMembers ? (
                              <span className="font-mono font-medium text-neutral-900 dark:text-white">
                                {m.role}
                              </span>
                            ) : (
                              <select
                                aria-label={`Role for ${m.email}`}
                                value={m.role}
                                onChange={(e) =>
                                  void handleUpdateMemberRole(
                                    m.id,
                                    e.target.value as WorkspaceMemberRole
                                  )
                                }
                                className="h-8 rounded-md border border-neutral-300 bg-white px-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
                              >
                                <option value="admin">admin</option>
                                <option value="member">member</option>
                                <option value="guest">guest (free)</option>
                              </select>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {m.role !== 'owner' && canManageMembers && (
                              <button
                                type="button"
                                aria-label={`Revoke ${m.email}`}
                                onClick={() => void handleRevokeMember(m.id, m.email)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Revoke</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {canManageMembers && (
                <form
                  onSubmit={handleInviteMember}
                  className="space-y-3 border-t border-neutral-200 pt-5 dark:border-neutral-800"
                >
                  <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                    Invite Team Member or External Client Guest
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <input
                      type="email"
                      required
                      data-testid="invite-member-email-input"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="colleague@agency.com"
                      className="h-10 rounded-lg border border-neutral-300 bg-transparent px-3 text-sm outline-none focus:border-[#1E40AF] sm:col-span-5 dark:border-neutral-700"
                    />
                    <input
                      type="text"
                      value={inviteName}
                      onChange={(e) => setInviteName(e.target.value)}
                      placeholder="Display name (optional)"
                      className="h-10 rounded-lg border border-neutral-300 bg-transparent px-3 text-sm outline-none focus:border-[#1E40AF] sm:col-span-3 dark:border-neutral-700"
                    />
                    <select
                      data-testid="invite-member-role-select"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as WorkspaceMemberRole)}
                      className="h-10 rounded-lg border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-900 sm:col-span-2 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                      <option value="guest">Guest (Free)</option>
                    </select>
                    <button
                      type="submit"
                      data-testid="invite-member-submit-btn"
                      disabled={inviting || !inviteEmail.trim()}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#1E40AF] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1E3A8A] disabled:opacity-50 sm:col-span-2"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>{inviting ? 'Sending…' : 'Invite'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : tab === 'billing' ? (
            <div className="space-y-6">
              {/* Monthly AI & Voice Metering Bar */}
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-[#141413]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-semibold text-neutral-950 dark:text-white">
                      Monthly AI &amp; Voice Usage ({overview?.usage.periodKey || 'Current Period'})
                    </span>
                    <span className="ml-2 text-neutral-500">
                      · Outbound alerts sent: {overview?.usage.outboundAlertsSent ?? 0}
                    </span>
                  </div>
                  <span
                    data-testid="workspace-ai-meter-readout"
                    className="font-mono font-semibold tabular-nums text-neutral-900 dark:text-white"
                  >
                    {activeTierId === 'sovereign_self_hosted'
                      ? `${overview?.usage.totalAiUsed ?? 0} used · Unlimited BYO-Key`
                      : `${overview?.usage.totalAiUsed ?? 0} / ${overview?.usage.aiMonthlyQuota ?? 50} actions`}
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                  <div
                    className="h-full rounded-full bg-[#1E40AF] transition-all"
                    style={{ width: `${activeTierId === 'sovereign_self_hosted' ? 8 : usedPct}%` }}
                  />
                </div>
              </div>

              {/* Plan Switcher */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                    Cloud Subscription Tiers
                  </h3>
                  <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 p-0.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
                    <button
                      type="button"
                      onClick={() => setBillingInterval('monthly')}
                      className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 ${
                        billingInterval === 'monthly'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-neutral-800 dark:text-white'
                          : 'text-neutral-500'
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingInterval('annual')}
                      className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 ${
                        billingInterval === 'annual'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-neutral-800 dark:text-white'
                          : 'text-neutral-500'
                      }`}
                    >
                      Annual (-17%)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {(['solo_cloud', 'agency_cloud'] as const).map((tierId) => {
                    const plan = SAAS_PLAN_DEFINITIONS[tierId];
                    const isCurrent = activeTierId === tierId;
                    const price =
                      billingInterval === 'annual'
                        ? plan.annualMonthlyPriceUsd
                        : plan.monthlyPriceUsd;
                    return (
                      <div
                        key={tierId}
                        className="flex flex-col justify-between rounded-xl border border-neutral-200 p-4 dark:border-neutral-800"
                      >
                        <div>
                          <div className="text-xs text-neutral-500">{plan.audienceSubtitle}</div>
                          <div className="mt-0.5 text-sm font-bold text-neutral-950 dark:text-white">
                            {plan.name}
                          </div>
                          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-neutral-950 dark:text-white">
                            ${price}
                            <span className="ml-1 font-sans text-xs font-normal text-neutral-500">
                              /mo
                            </span>
                          </div>
                          <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">
                            {plan.seatLimit} {plan.seatLimit === 1 ? 'seat' : 'seats'} ·{' '}
                            {plan.aiMonthlyQuota.toLocaleString()} monthly AI actions
                          </p>
                        </div>

                        <button
                          type="button"
                          data-testid={`activate-plan-btn-${tierId}`}
                          disabled={!canManageBilling || isCurrent || submittingPlan !== null}
                          onClick={() => void handleSelectPlanTier(tierId)}
                          className="mt-4 h-9 w-full rounded-lg bg-neutral-900 px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
                        >
                          {isCurrent
                            ? 'Current Plan'
                            : submittingPlan === tierId
                              ? 'Updating…'
                              : overview?.stripeConfigured
                                ? `Checkout ${plan.name}`
                                : `Switch to ${plan.name}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Sovereign Self-Hosted License Activation */}
              <div className="space-y-3 border-t border-neutral-200 pt-5 dark:border-neutral-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                      Sovereign Self-Hosted License ($299 Perpetual)
                    </h3>
                    <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                      Activate a signed <code className="font-mono">FOLIO-SOV-…</code> key to unlock 25 seats and unlimited BYO-key AI on your own Docker + SQLite host.
                    </p>
                  </div>
                  {callerRole === 'owner' && (
                    <button
                      type="button"
                      data-testid="issue-sovereign-license-btn"
                      onClick={() => void handleIssueSelfHostedLicense()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-300 px-3 text-xs font-medium text-neutral-800 whitespace-nowrap shrink-0 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Generate Owner License Key</span>
                    </button>
                  )}
                </div>

                {issuedDevLicense && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 font-mono text-xs text-neutral-800 dark:border-neutral-800 dark:bg-[#121211] dark:text-neutral-200">
                    <span className="truncate" data-testid="issued-sovereign-license-text">
                      {issuedDevLicense}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(issuedDevLicense);
                          setCopiedLicense(true);
                          setTimeout(() => setCopiedLicense(false), 1600);
                        } catch {
                          // ignore clipboard block
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 font-sans text-xs font-medium text-[#1E40AF] whitespace-nowrap shrink-0 hover:underline dark:text-[#60A5FA]"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedLicense ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}

                <form onSubmit={handleActivateLicense} className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="text"
                    data-testid="sovereign-license-input"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    placeholder="FOLIO-SOV-..."
                    className="h-10 flex-1 rounded-lg border border-neutral-300 bg-transparent px-3 font-mono text-xs outline-none focus:border-[#1E40AF] dark:border-neutral-700"
                  />
                  <button
                    type="submit"
                    data-testid="activate-sovereign-license-btn"
                    disabled={!canManageBilling || activatingLicense || !licenseInput.trim()}
                    className="h-10 rounded-lg bg-[#0F7B6C] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#0B6155] disabled:opacity-50"
                  >
                    {activatingLicense ? 'Verifying…' : 'Activate License Key'}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <form onSubmit={handleSaveAlerts} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-950 dark:text-white">
                      Outbound Client Event Notifications &amp; Webhooks
                    </h3>
                    <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                      Receive instant alerts when a client signs a proposal, books a meeting, submits an intake form, or comments in a Client Portal.
                    </p>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={alertsEnabled}
                      onChange={(e) => setAlertsEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#1E40AF]"
                    />
                    <span>Alerts enabled</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="alerts-recipient-emails"
                      className="mb-1 block text-xs font-medium text-neutral-800 dark:text-neutral-200"
                    >
                      Notification recipient emails (comma-separated)
                    </label>
                    <input
                      id="alerts-recipient-emails"
                      data-testid="alerts-emails-input"
                      type="text"
                      value={emailsInput}
                      onChange={(e) => setEmailsInput(e.target.value)}
                      placeholder="ops@studio.com, founder@studio.com"
                      className="h-10 w-full rounded-lg border border-neutral-300 bg-transparent px-3 text-xs outline-none focus:border-[#1E40AF] dark:border-neutral-700"
                    />
                    <p className="mt-1 text-[11px] text-neutral-500">
                      {overview?.emailConfigured
                        ? 'Live Resend HTTP delivery configured.'
                        : 'No RESEND_API_KEY set — events are recorded in the verified delivery log below.'}
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="alerts-webhook-url"
                      className="mb-1 block text-xs font-medium text-neutral-800 dark:text-neutral-200"
                    >
                      Outbound HTTPS Webhook URL (Slack / Zapier / Make / Custom)
                    </label>
                    <input
                      id="alerts-webhook-url"
                      data-testid="alerts-webhook-url-input"
                      type="text"
                      value={webhookUrlInput}
                      onChange={(e) => setWebhookUrlInput(e.target.value)}
                      placeholder="https://hooks.example.com/folio-events"
                      className="h-10 w-full rounded-lg border border-neutral-300 bg-transparent px-3 font-mono text-xs outline-none focus:border-[#1E40AF] dark:border-neutral-700"
                    />
                    <p className="mt-1 text-[11px] text-neutral-500">
                      Signed with <code className="font-mono">X-Folio-Signature-256</code>. Private/loopback IPs are blocked.
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="alerts-webhook-secret"
                    className="mb-1 block text-xs font-medium text-neutral-800 dark:text-neutral-200"
                  >
                    Optional HMAC Signing Secret {overview?.alertConfig.hasWebhookSecret ? '(configured)' : ''}
                  </label>
                  <input
                    id="alerts-webhook-secret"
                    type="password"
                    value={webhookSecretInput}
                    onChange={(e) => setWebhookSecretInput(e.target.value)}
                    placeholder="Leave blank to keep existing signing secret"
                    className="h-9 w-full max-w-md rounded-lg border border-neutral-300 bg-transparent px-3 font-mono text-xs outline-none focus:border-[#1E40AF] dark:border-neutral-700"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    { label: 'Proposal signed', checked: notifyProposal, set: setNotifyProposal },
                    { label: 'Meeting booked', checked: notifyBooking, set: setNotifyBooking },
                    { label: 'Intake form submitted', checked: notifyForm, set: setNotifyForm },
                    { label: 'Client portal note', checked: notifyPortal, set: setNotifyPortal },
                  ].map((ev) => (
                    <label
                      key={ev.label}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-neutral-200 px-3 py-2 text-xs dark:border-neutral-800"
                    >
                      <input
                        type="checkbox"
                        checked={ev.checked}
                        onChange={(e) => ev.set(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#1E40AF]"
                      />
                      <span>{ev.label}</span>
                    </label>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    data-testid="save-alerts-config-btn"
                    disabled={!canConfigureAlerts || savingAlerts}
                    className="h-9 rounded-lg bg-neutral-900 px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
                  >
                    {savingAlerts ? 'Saving…' : 'Save Alert Rules'}
                  </button>

                  <button
                    type="button"
                    data-testid="send-test-alert-btn"
                    disabled={!canConfigureAlerts || testingAlerts}
                    onClick={() => void handleSendTestAlert()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-300 px-3.5 text-xs font-semibold text-neutral-800 whitespace-nowrap shrink-0 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{testingAlerts ? 'Dispatching…' : 'Send Test Alert'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void loadOverview()}
                    className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Refresh Log</span>
                  </button>
                </div>
              </form>

              {/* Recent Delivery Log */}
              <div className="space-y-2 border-t border-neutral-200 pt-4 dark:border-neutral-800">
                <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                  Recent Outbound Delivery Ledger
                </div>
                {(overview?.deliveryLogs ?? []).length === 0 ? (
                  <div className="rounded-lg border border-neutral-200 px-4 py-5 text-center text-xs text-neutral-500 dark:border-neutral-800">
                    No outbound alerts dispatched yet. Click &ldquo;Send Test Alert&rdquo; above to verify delivery logging.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
                    <table
                      data-testid="outbound-delivery-log-table"
                      className="w-full border-collapse text-left text-xs"
                    >
                      <thead>
                        <tr className="border-b border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
                          <th className="px-3 py-2 font-semibold">Event</th>
                          <th className="px-3 py-2 font-semibold">Channel</th>
                          <th className="px-3 py-2 font-semibold">Recipient</th>
                          <th className="px-3 py-2 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 font-mono text-[11px] tabular-nums dark:divide-neutral-800">
                        {overview?.deliveryLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="px-3 py-2 text-neutral-900 dark:text-white">
                              {log.eventType}
                            </td>
                            <td className="px-3 py-2 text-neutral-600 dark:text-neutral-400">
                              {log.channel}
                            </td>
                            <td className="max-w-[220px] truncate px-3 py-2 text-neutral-600 dark:text-neutral-400">
                              {log.recipient}
                            </td>
                            <td className="px-3 py-2 text-neutral-800 dark:text-neutral-200">
                              {log.status}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
