import React, { useCallback, useEffect, useState } from 'react';
import { Layers, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ProjectPolicyOverrideRecord } from '../types/notion';

interface ProjectPolicyOverridesSectionProps {
  availableProjects?: Array<{ id: string; title: string }>;
  onOverrideChanged?: () => void;
}

export function ProjectPolicyOverridesSection({
  availableProjects = [],
  onOverrideChanged,
}: ProjectPolicyOverridesSectionProps) {
  const [overrides, setOverrides] = useState<ProjectPolicyOverrideRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showAdd, setShowAdd] = useState(false);

  const [projectId, setProjectId] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [retirementWaitHours, setRetirementWaitHours] = useState('');
  const [activeCap, setActiveCap] = useState('');
  const [editCooldownMinutes, setEditCooldownMinutes] = useState('');
  const [maxDetailsChars, setMaxDetailsChars] = useState('');
  const [maxPageChars, setMaxPageChars] = useState('');
  const [protectedPatternsInput, setProtectedPatternsInput] = useState('');

  const loadOverrides = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/policies/projects');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load per-project overrides.');
      setOverrides(Array.isArray(data.overrides) ? data.overrides : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overrides.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverrides();
  }, [loadOverrides]);

  const parseOptionalInt = (raw: string): number | null | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? Math.round(n) : undefined;
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = projectId.trim();
    if (!id) {
      setError('Select or enter a Project ID first.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload: Record<string, unknown> = {
        projectTitle: projectTitle.trim() || id,
      };
      const rw = parseOptionalInt(retirementWaitHours);
      const ac = parseOptionalInt(activeCap);
      const ec = parseOptionalInt(editCooldownMinutes);
      const md = parseOptionalInt(maxDetailsChars);
      const mp = parseOptionalInt(maxPageChars);
      if (rw !== undefined) payload.retirementWaitHours = rw;
      if (ac !== undefined) payload.activeCap = ac;
      if (ec !== undefined) payload.editCooldownMinutes = ec;
      if (md !== undefined) payload.maxDetailsChars = md;
      if (mp !== undefined) payload.maxPageChars = mp;
      if (protectedPatternsInput.trim()) {
        payload.protectedPatterns = protectedPatternsInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      const res = await fetch(`/api/policies/projects/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save per-project override.');

      setShowAdd(false);
      setProjectId('');
      setProjectTitle('');
      setRetirementWaitHours('');
      setActiveCap('');
      setEditCooldownMinutes('');
      setMaxDetailsChars('');
      setMaxPageChars('');
      setProtectedPatternsInput('');
      await loadOverrides();
      onOverrideChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOverride = async (targetProjectId: string) => {
    setError('');
    try {
      const res = await fetch(`/api/policies/projects/${encodeURIComponent(targetProjectId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove override.');
      setOverrides((prev) => prev.filter((o) => o.projectId !== targetProjectId));
      onOverrideChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div
      data-testid="project-policy-overrides-section"
      className="mt-8 border-t border-black/[0.08] pt-6 dark:border-white/[0.09]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#2383E2]" />
            <h3 className="text-sm font-semibold text-[#2F2E2B] dark:text-white">
              Per-Project Rule Overrides
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            Layer project-specific limits over global defaults (leave blank to inherit). You can
            also ask Folio Delegate in plain English to set these for any project.
          </p>
        </div>

        <button
          type="button"
          data-testid="add-project-override-btn"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.12] bg-white px-3 text-xs font-medium text-[#2F2E2B] hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#222221] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Project Override</span>
        </button>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-red-500/25 bg-red-50/70 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleSaveOverride}
          className="mt-4 space-y-3 rounded-xl border border-black/[0.09] bg-[#FBFBFA] p-4 dark:border-white/[0.1] dark:bg-[#242423]"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-[#5A5852] dark:text-[#B8B7B2]">
                Project ID or Slug
              </label>
              {availableProjects.length > 0 ? (
                <div className="mt-1 flex gap-2">
                  <select
                    value={availableProjects.some((p) => p.id === projectId) ? projectId : ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setProjectId(val);
                      const found = availableProjects.find((p) => p.id === val);
                      if (found) setProjectTitle(found.title);
                    }}
                    className="h-8 flex-1 rounded-md border border-black/[0.12] bg-white px-2 text-xs text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
                  >
                    <option value="">Choose indexed page/project…</option>
                    {availableProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    placeholder="or custom slug"
                    className="h-8 w-36 rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
                  />
                </div>
              ) : (
                <input
                  type="text"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="e.g. x4_AiLive or page_proj_..."
                  className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#5A5852] dark:text-[#B8B7B2]">
                Display Label
              </label>
              <input
                type="text"
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                placeholder="e.g. x4_AiLive"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div>
              <label className="block text-[11px] text-[#787774]">Retire Wait (h)</label>
              <input
                type="number"
                min={1}
                max={168}
                value={retirementWaitHours}
                onChange={(e) => setRetirementWaitHours(e.target.value)}
                placeholder="inherit"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#787774]">Active Cap</label>
              <input
                type="number"
                min={1}
                max={200}
                value={activeCap}
                onChange={(e) => setActiveCap(e.target.value)}
                placeholder="inherit"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#787774]">Cooldown (m)</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={editCooldownMinutes}
                onChange={(e) => setEditCooldownMinutes(e.target.value)}
                placeholder="inherit"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#787774]">Details Max (c)</label>
              <input
                type="number"
                min={100}
                max={2000}
                value={maxDetailsChars}
                onChange={(e) => setMaxDetailsChars(e.target.value)}
                placeholder="inherit"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#787774]">Max Page (c)</label>
              <input
                type="number"
                min={1500}
                max={250000}
                value={maxPageChars}
                onChange={(e) => setMaxPageChars(e.target.value)}
                placeholder="inherit"
                className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-[#787774]">
              Protected Patterns Override (comma-separated, leave empty to inherit global list)
            </label>
            <input
              type="text"
              value={protectedPatternsInput}
              onChange={(e) => setProtectedPatternsInput(e.target.value)}
              placeholder="e.g. DEPLOY LOCK, RELEASE GATE"
              className="mt-1 h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#1B1B1A] dark:text-white"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="h-8 rounded-md border border-black/[0.11] px-3 text-xs font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.13] dark:text-[#C4C3BE]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-semibold text-white hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Override</span>
            </button>
          </div>
        </form>
      )}

      {/* Existing Overrides Table */}
      <div className="mt-4 overflow-hidden rounded-xl border border-black/[0.08] dark:border-white/[0.09]">
        {loading ? (
          <div className="px-4 py-5 text-xs text-[#787774]">Loading per-project overrides…</div>
        ) : overrides.length === 0 ? (
          <div className="px-4 py-5 text-xs text-[#787774] dark:text-[#9B9A97]">
            All projects currently inherit the global defaults above. Add an override here or tell
            Folio Delegate (e.g. &ldquo;For x4_AiLive set retirement wait to 12 hours and active cap
            to 15&rdquo;).
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[11px] font-medium text-[#787774] dark:border-white/[0.08] dark:bg-[#242423]">
                <th className="px-4 py-2">Project</th>
                <th className="px-3 py-2">Overridden Rules</th>
                <th className="px-3 py-2">Effective Limits</th>
                <th className="px-4 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
              {overrides.map((ov) => (
                <tr key={ov.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#2F2E2B] dark:text-white">
                      {ov.projectTitle || ov.projectId}
                    </div>
                    <div className="font-mono text-[10px] text-[#787774]">{ov.projectId}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-[#2383E2] dark:text-[#6CB2F7]">
                    {ov.overriddenFields.length > 0
                      ? ov.overriddenFields.join(', ')
                      : 'Inherits all'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-[#5A5852] dark:text-[#C4C3BE]">
                    {ov.effective.retirementWaitHours}h hold · cap {ov.effective.activeCap} ·{' '}
                    {ov.effective.editCooldownMinutes}m cool · {ov.effective.maxDetailsChars}c details
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => void handleDeleteOverride(ov.projectId)}
                      className="inline-flex items-center gap-1 rounded-md border border-black/[0.1] px-2 py-1 text-[11px] text-[#5A5852] hover:border-red-500/30 hover:text-red-600 dark:border-white/[0.12] dark:text-[#B8B7B2] dark:hover:text-red-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reset</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
