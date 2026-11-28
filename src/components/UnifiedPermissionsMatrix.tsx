import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  AGENT_PERMISSION_PRESETS,
  PERMISSION_DOMAINS,
  type AgentCapability,
  type PermissionPresetId,
} from '../lib/agentPermissions';
import type { PermissionActorRecord } from '../types/notion';

interface UnifiedPermissionsMatrixProps {
  onActorsChanged?: () => void;
  compact?: boolean;
}

export function UnifiedPermissionsMatrix({
  onActorsChanged,
  compact = false,
}: UnifiedPermissionsMatrixProps) {
  const [actors, setActors] = useState<PermissionActorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Inline "+ New Scoped Key" state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newProvider, setNewProvider] = useState<'claude' | 'codex' | 'gemini_antigravity' | 'chatgpt' | 'custom'>('claude');
  const [newPreset, setNewPreset] = useState<PermissionPresetId>('builder');
  const [newMaxWrites, setNewMaxWrites] = useState(120);
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<{
    name: string;
    clientId: string;
    accessToken: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const loadActors = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/permissions/actors');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load permissions matrix.');
      setActors(Array.isArray(data.actors) ? data.actors : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load permissions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActors();
  }, [loadActors]);

  const patchActor = async (
    actor: PermissionActorRecord,
    payload: {
      enabled?: boolean;
      scopes?: string[];
      presetId?: PermissionPresetId;
      maxWritesPerHour?: number;
    },
    successMsg?: string
  ) => {
    setSavingId(actor.id);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/permissions/actors/${encodeURIComponent(actor.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update permissions.');
      if (data.actor) {
        setActors((prev) => prev.map((a) => (a.id === actor.id ? data.actor : a)));
      }
      if (successMsg) setNotice(successMsg);
      onActorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save permission change.');
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleCapability = (actor: PermissionActorRecord, cap: AgentCapability) => {
    const current = new Set(actor.effectiveCapabilities);
    if (current.has(cap)) {
      current.delete(cap);
    } else {
      current.add(cap);
    }
    const nextScopes = Array.from(current);
    void patchActor(
      actor,
      { scopes: nextScopes },
      `${actor.name}: ${current.has(cap) ? 'enabled' : 'revoked'} ${cap}`
    );
  };

  const handlePresetChange = (actor: PermissionActorRecord, presetId: PermissionPresetId) => {
    void patchActor(actor, { presetId }, `${actor.name}: applied ${presetId.replace('_', ' ')} preset`);
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) {
      setError('Enter a name of at least 2 characters for the new key.');
      return;
    }
    setCreating(true);
    setError('');
    setCreatedToken(null);
    try {
      const preset = AGENT_PERMISSION_PRESETS.find((p) => p.id === newPreset);
      const scopes = preset ? preset.capabilities : ['pages:read', 'board:read'];
      const res = await fetch('/api/oauth/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          providerType: newProvider,
          scopes,
          maxWritesPerHour: newMaxWrites,
          issueImmediateToken: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create MCP key.');
      if (data.credentials?.accessToken) {
        setCreatedToken({
          name: data.client.name,
          clientId: data.client.clientId,
          accessToken: data.credentials.accessToken,
        });
      }
      setNewName('');
      setShowCreateForm(false);
      await loadActors();
      onActorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create key.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteExternalKey = async (actor: PermissionActorRecord) => {
    if (actor.isBuiltInCopilot) return;
    setSavingId(actor.id);
    setError('');
    try {
      const res = await fetch(`/api/oauth/clients/${encodeURIComponent(actor.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete key.');
      setActors((prev) => prev.filter((a) => a.id !== actor.id));
      setNotice(`Removed key "${actor.name}".`);
      onActorsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div
      data-testid="unified-permissions-matrix"
      className="rounded-xl border border-black/[0.09] bg-white dark:border-white/[0.11] dark:bg-[#1E1E1D]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.07] px-4 py-3.5 dark:border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#2383E2]" />
            <h3 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
              Unified Agent Permissions Matrix
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            One read/write permission system governing Folio&apos;s built-in In-App Model and every
            external MCP/API key. Changes apply immediately to active tokens.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadActors()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.11] px-2.5 text-xs font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.13] dark:text-[#C4C3BE] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            data-testid="matrix-new-key-btn"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2383E2] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Scoped Key</span>
          </button>
        </div>
      </div>

      {/* Inline New Key Creator */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateKey}
          className="border-b border-black/[0.07] bg-[#FBFBFA] px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#242423]"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-[11px] font-medium text-[#5A5852] dark:text-[#B8B7B2]">
                Key Name
              </label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Claude Clerk, Codex Reviewer"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#5A5852] dark:text-[#B8B7B2]">
                Agent Provider
              </label>
              <select
                value={newProvider}
                onChange={(e) =>
                  setNewProvider(
                    e.target.value as 'claude' | 'codex' | 'gemini_antigravity' | 'chatgpt' | 'custom'
                  )
                }
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 text-xs text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              >
                <option value="claude">Claude (Anthropic)</option>
                <option value="codex">Codex (OpenAI)</option>
                <option value="gemini_antigravity">Gemini / Antigravity</option>
                <option value="chatgpt">ChatGPT</option>
                <option value="custom">Custom Script / Agent</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#5A5852] dark:text-[#B8B7B2]">
                Starting Preset
              </label>
              <select
                value={newPreset}
                onChange={(e) => setNewPreset(e.target.value as PermissionPresetId)}
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 text-xs text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              >
                {AGENT_PERMISSION_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#5A5852] dark:text-[#B8B7B2]">
                Writes / Hour
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={newMaxWrites}
                  onChange={(e) => setNewMaxWrites(Number(e.target.value) || 120)}
                  className="h-8 w-20 rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
                />
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-md bg-[#2383E2] px-3 text-xs font-semibold text-white hover:bg-[#1B6EC2] disabled:opacity-50"
                >
                  {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Create'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* One-time Bearer Token Reveal */}
      {createdToken && (
        <div className="border-b border-emerald-500/25 bg-emerald-50/70 px-4 py-3 text-xs dark:bg-emerald-950/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                Created key &ldquo;{createdToken.name}&rdquo; — copy this Bearer token now (shown once):
              </span>
              <div className="mt-1 font-mono text-[11px] break-all text-emerald-800 dark:text-emerald-300">
                {createdToken.accessToken}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(createdToken.accessToken);
                setCopiedToken(true);
                setTimeout(() => setCopiedToken(false), 1800);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-600/30 bg-white px-2.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 dark:bg-[#1E1E1D] dark:text-emerald-300"
            >
              {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedToken ? 'Copied' : 'Copy Token'}</span>
            </button>
          </div>
        </div>
      )}

      {(error || notice) && (
        <div
          className={`border-b px-4 py-2 text-xs ${
            error
              ? 'border-red-500/20 bg-red-50/70 text-red-700 dark:bg-red-950/30 dark:text-red-300'
              : 'border-black/[0.06] bg-[#F7F6F3] text-[#5A5852] dark:border-white/[0.07] dark:bg-[#252524] dark:text-[#C4C3BE]'
          }`}
        >
          {error || notice}
        </div>
      )}

      {/* Matrix Table */}
      <div className="overflow-x-auto">
        {loading && actors.length === 0 ? (
          <div className="flex items-center gap-2 px-4 py-8 text-xs text-[#787774]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading unified permission profiles…
          </div>
        ) : (
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[11px] font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#242423] dark:text-[#9B9A97]">
                <th className="px-4 py-2.5">Actor / Key</th>
                <th className="px-2.5 py-2.5">Preset</th>
                {PERMISSION_DOMAINS.map((d) => (
                  <th key={d.key} className="px-2 py-2.5 text-center" title={d.description}>
                    {d.shortLabel}
                  </th>
                ))}
                <th className="px-3 py-2.5 text-right">Status &amp; Cap</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
              {actors.map((actor) => {
                const capSet = new Set(actor.effectiveCapabilities);
                const isSaving = savingId === actor.id;
                return (
                  <tr
                    key={actor.id}
                    data-testid={`permission-actor-row-${actor.clientId}`}
                    className={
                      actor.isBuiltInCopilot
                        ? 'bg-[#2383E2]/[0.035] dark:bg-[#2383E2]/[0.06]'
                        : 'hover:bg-black/[0.015] dark:hover:bg-white/[0.02]'
                    }
                  >
                    {/* Actor Name & Kind */}
                    <td className="px-4 py-3 align-middle">
                      <div className="flex items-center gap-2">
                        {actor.isBuiltInCopilot ? (
                          <Bot className="h-4 w-4 shrink-0 text-[#2383E2]" />
                        ) : (
                          <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#787774]" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-[#2F2E2B] dark:text-white">
                            <span className="truncate">{actor.name}</span>
                            {actor.isBuiltInCopilot && (
                              <span className="font-mono text-[10px] font-medium text-[#2383E2] dark:text-[#6CB2F7]">
                                IN-APP
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-[#787774] dark:text-[#9B9A97]">
                            {actor.isBuiltInCopilot
                              ? 'Self-edit locked · human-controlled'
                              : `${actor.providerType} · ${actor.activeTokenCount} token${actor.activeTokenCount === 1 ? '' : 's'}`}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Preset Selector */}
                    <td className="px-2.5 py-3 align-middle">
                      <select
                        aria-label={`Permission preset for ${actor.name}`}
                        disabled={isSaving}
                        value={actor.presetId}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val !== 'custom') {
                            handlePresetChange(actor, val as PermissionPresetId);
                          }
                        }}
                        className="h-7 rounded-md border border-black/[0.11] bg-white px-2 text-[11px] font-medium text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.13] dark:bg-[#252524] dark:text-[#E6E5E1]"
                      >
                        {AGENT_PERMISSION_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                        {actor.presetId === 'custom' && <option value="custom">Custom</option>}
                      </select>
                    </td>

                    {/* 6 Domain Capability Switches */}
                    {PERMISSION_DOMAINS.map((domain) => (
                      <td key={domain.key} className="px-2 py-3 align-middle text-center">
                        <div className="inline-flex flex-wrap items-center justify-center gap-1">
                          {domain.capabilities.map((cap) => {
                            const active = capSet.has(cap.id);
                            return (
                              <button
                                key={cap.id}
                                type="button"
                                disabled={isSaving}
                                data-testid={`cap-toggle-${actor.clientId}-${cap.id}`}
                                title={`${cap.id} (${active ? 'Enabled' : 'Disabled'})${cap.highImpact ? ' · High-impact opt-in capability' : ''}`}
                                onClick={() => handleToggleCapability(actor, cap.id)}
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                                  active
                                    ? cap.highImpact
                                      ? 'border border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                      : 'border border-[#2383E2]/40 bg-[#2383E2]/12 text-[#1A6FC4] dark:text-[#78B9F8]'
                                    : 'border border-black/[0.08] bg-transparent text-[#9B9A97] hover:border-black/[0.18] dark:border-white/[0.1] dark:hover:border-white/[0.22]'
                                }`}
                              >
                                {cap.label === 'Read'
                                  ? 'R'
                                  : cap.label === 'Write'
                                    ? 'W'
                                    : cap.label === 'Approve'
                                      ? 'Appr'
                                      : cap.label === 'Restore'
                                        ? 'Rest'
                                        : 'Run'}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    ))}

                    {/* Enable / Cap / Delete */}
                    <td className="px-3 py-3 align-middle text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <span
                          className="font-mono text-[11px] tabular-nums text-[#787774]"
                          title="Max writes per hour"
                        >
                          {actor.maxWritesPerHour}/hr
                        </span>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            void patchActor(
                              actor,
                              { enabled: !actor.enabled },
                              `${actor.name} ${!actor.enabled ? 'enabled' : 'paused'}`
                            )
                          }
                          className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            actor.enabled
                              ? 'border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {actor.enabled ? 'Active' : 'Paused'}
                        </button>
                        {!actor.isBuiltInCopilot && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleDeleteExternalKey(actor)}
                            title={`Delete ${actor.name}`}
                            className="rounded p-1 text-[#9B9A97] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer Security Note */}
      {!compact && (
        <div className="flex items-start gap-2 border-t border-black/[0.06] bg-[#FBFBFA] px-4 py-2.5 text-[11px] text-[#787774] dark:border-white/[0.07] dark:bg-[#242423] dark:text-[#9B9A97]">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <strong className="font-medium text-[#2F2E2B] dark:text-[#E6E5E1]">
              Anti-escalation enforced on the server:
            </strong>{' '}
            Folio&apos;s In-App Model cannot edit its own permissions, and no external MCP key can
            grant a capability it does not already hold. High-impact capabilities (
            <span className="font-mono">policy:write</span>,{' '}
            <span className="font-mono">clerk:approve</span>,{' '}
            <span className="font-mono">keys:write</span>) are amber-highlighted and strictly opt-in.
          </span>
        </div>
      )}
    </div>
  );
}
