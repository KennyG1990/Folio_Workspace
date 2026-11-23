import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  Bell,
  Bot,
  Braces,
  CheckCircle2,
  Clock,
  FileText,
  Filter,
  FolderInput,
  GripVertical,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Save,
  Sliders,
  Sparkles,
  Tag,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AgentChannelRecord,
  AutomationTriggerExecutionRecord,
  AutomationTriggerRuleRecord,
  WorkflowChainNode,
} from '../types/notion';
import {
  WORKFLOW_PALETTE,
  WORKFLOW_PRESETS,
  compileChainToRulePayload,
  createNodeFromPalette,
  hydratePresetToChain,
  hydrateRuleToChain,
  insertChainNode,
  removeChainNode,
  reorderChainNodes,
  summarizeNode,
  updateChainNodeParams,
  type PaletteBlockDef,
} from '../lib/workflowBuilder';
import {
  SAMPLE_TEMPLATE_PAYLOAD,
  TEMPLATE_VARIABLE_CATALOG,
  renderTemplateString,
  validateTemplateVariables,
} from '../lib/templateVariables';

interface WorkflowBuilderCanvasProps {
  triggerRules: AutomationTriggerRuleRecord[];
  displayName?: string;
  initialRuleId?: string | null;
  authHeaders: (extra?: Record<string, string>) => Record<string, string>;
  onSavedOrTested: () => Promise<void>;
  onBoardChanged?: () => void;
  flash: (kind: 'ok' | 'err', text: string) => void;
}

const PALETTE_MIME = 'application/x-folio-palette-kind';
const CANVAS_INDEX_MIME = 'application/x-folio-node-index';

function renderNodeIcon(kind: string) {
  switch (kind) {
    case 'status.changed':
    case 'thread.blocked':
    case 'thread.resolved':
    case 'github.pr_merged':
      return <Zap className="h-3.5 w-3.5 text-[#2383E2]" />;
    case 'block.tagged':
      return <Tag className="h-3.5 w-3.5 text-[#2383E2]" />;
    case 'page.updated':
      return <FileText className="h-3.5 w-3.5 text-[#2383E2]" />;
    case 'schedule.interval':
      return <Clock className="h-3.5 w-3.5 text-[#2383E2]" />;
    case 'condition_filter':
      return <Filter className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />;
    case 'wait_duration':
      return <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />;
    case 'move_to_board':
      return <FolderInput className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case 'update_page':
      return <FileText className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case 'notify_webhook':
      return <Bell className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case 'archive_row':
      return <Archive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case 'cleanup_inactive_rows':
      return <Bot className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case 'post_system_comment':
      return <MessageSquare className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    case 'update_thread_fields':
      return <Sliders className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />;
    default:
      return <Sparkles className="h-3.5 w-3.5 text-[#787774]" />;
  }
}

function categoryMeta(category: WorkflowChainNode['category']): {
  label: string;
  accentText: string;
} {
  if (category === 'trigger') {
    return { label: 'Trigger', accentText: 'text-[#2383E2]' };
  }
  if (category === 'wait') {
    return { label: 'Hold Gate', accentText: 'text-amber-700 dark:text-amber-400' };
  }
  if (category === 'condition') {
    return { label: 'Condition', accentText: 'text-amber-700 dark:text-amber-400' };
  }
  return { label: 'Action', accentText: 'text-emerald-700 dark:text-emerald-400' };
}

export function WorkflowBuilderCanvas({
  triggerRules,
  displayName,
  initialRuleId,
  authHeaders,
  onSavedOrTested,
  onBoardChanged,
  flash,
}: WorkflowBuilderCanvasProps) {
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [workflowName, setWorkflowName] = useState<string>(WORKFLOW_PRESETS[0].name);
  const [workflowDescription, setWorkflowDescription] = useState<string>(
    WORKFLOW_PRESETS[0].description
  );
  const [nodes, setNodes] = useState<WorkflowChainNode[]>(() =>
    hydratePresetToChain(WORKFLOW_PRESETS[0])
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => null);
  const [activeTemplateField, setActiveTemplateField] = useState<string | null>(null);
  const [dropZoneIndex, setDropZoneIndex] = useState<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [channels, setChannels] = useState<AgentChannelRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [lastTestRun, setLastTestRun] = useState<AutomationTriggerExecutionRecord | null>(null);

  // Sync when jumping from Execution Logs to edit a specific rule
  useEffect(() => {
    if (!initialRuleId) return;
    const found = triggerRules.find((r) => r.id === initialRuleId);
    if (!found) return;
    const hydrated = hydrateRuleToChain(found);
    setEditingRuleId(found.id);
    setWorkflowName(found.name);
    setWorkflowDescription(found.description || '');
    setNodes(hydrated);
    setSelectedNodeId(hydrated[0]?.id ?? null);
    setLastTestRun(null);
  }, [initialRuleId, triggerRules]);

  // Select first node if selection becomes stale
  useEffect(() => {
    if (nodes.length === 0) {
      setSelectedNodeId(null);
      return;
    }
    if (!selectedNodeId || !nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(nodes[0].id);
    }
  }, [nodes, selectedNodeId]);

  // Reset active template target field when switching selected node
  useEffect(() => {
    const current = nodes.find((n) => n.id === selectedNodeId);
    if (!current) {
      setActiveTemplateField(null);
      return;
    }
    const defaultFieldByKind: Record<string, string> = {
      'page.updated': 'titleContains',
      'block.tagged': 'tag',
      condition_filter: 'value',
      update_page: 'appendMarkdown',
      notify_webhook: 'message',
      post_system_comment: 'body',
      update_thread_fields: 'awaitingActor',
      move_to_board: 'targetAgent',
    };
    setActiveTemplateField(defaultFieldByKind[current.kind] ?? null);
  }, [selectedNodeId, nodes]);

  // Load Agent Board channels so "Move to board" has live channel options
  useEffect(() => {
    fetch('/api/agents/channels')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.channels)) {
          setChannels(data.channels);
        }
      })
      .catch(() => null);
  }, []);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  const groupedPalette = useMemo(() => {
    const triggers: PaletteBlockDef[] = [];
    const logic: PaletteBlockDef[] = [];
    const actions: PaletteBlockDef[] = [];
    for (const item of WORKFLOW_PALETTE) {
      if (item.category === 'trigger') triggers.push(item);
      else if (item.category === 'condition' || item.category === 'wait') logic.push(item);
      else actions.push(item);
    }
    return { triggers, logic, actions };
  }, []);

  const handleLoadPreset = (presetId: string) => {
    const preset = WORKFLOW_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const hydrated = hydratePresetToChain(preset);
    setEditingRuleId(null);
    setWorkflowName(preset.name);
    setWorkflowDescription(preset.description);
    setNodes(hydrated);
    setSelectedNodeId(hydrated[0]?.id ?? null);
    setLastTestRun(null);
    flash('ok', `Loaded "${preset.name}" template onto canvas.`);
  };

  const handleSelectSavedRule = (ruleId: string) => {
    if (!ruleId) {
      const fresh = hydratePresetToChain(WORKFLOW_PRESETS[0]);
      setEditingRuleId(null);
      setWorkflowName('Untitled Automation Chain');
      setWorkflowDescription('');
      setNodes(fresh);
      setSelectedNodeId(fresh[0]?.id ?? null);
      setLastTestRun(null);
      return;
    }
    const found = triggerRules.find((r) => r.id === ruleId);
    if (!found) return;
    const hydrated = hydrateRuleToChain(found);
    setEditingRuleId(found.id);
    setWorkflowName(found.name);
    setWorkflowDescription(found.description || '');
    setNodes(hydrated);
    setSelectedNodeId(hydrated[0]?.id ?? null);
    setLastTestRun(null);
  };

  const handleAddPaletteNode = (kind: string, insertAt?: number) => {
    const def = WORKFLOW_PALETTE.find((p) => p.kind === kind);
    if (!def) return;
    const created = createNodeFromPalette(def);
    setNodes((prev) => insertChainNode(prev, created, insertAt));
    setSelectedNodeId(created.id);
  };

  const handlePaletteDragStart = (e: React.DragEvent, kind: string) => {
    e.dataTransfer.setData(PALETTE_MIME, kind);
    e.dataTransfer.setData('text/plain', kind);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleCanvasNodeDragStart = (e: React.DragEvent, index: number) => {
    if (index === 0 && nodes[0]?.category === 'trigger') {
      e.preventDefault();
      return;
    }
    setDraggingIndex(index);
    e.dataTransfer.setData(CANVAS_INDEX_MIME, String(index));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleCanvasNodeDragEnd = () => {
    setDraggingIndex(null);
    setDropZoneIndex(null);
  };

  const handleDropAtZone = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    setDropZoneIndex(null);
    setDraggingIndex(null);

    const paletteKind = e.dataTransfer.getData(PALETTE_MIME);
    if (paletteKind) {
      handleAddPaletteNode(paletteKind, targetIdx);
      return;
    }

    const fromIndexRaw = e.dataTransfer.getData(CANVAS_INDEX_MIME);
    if (fromIndexRaw !== '') {
      const fromIndex = Number(fromIndexRaw);
      if (Number.isFinite(fromIndex)) {
        const adjustedTarget = fromIndex < targetIdx ? targetIdx - 1 : targetIdx;
        setNodes((prev) => reorderChainNodes(prev, fromIndex, adjustedTarget));
      }
    }
  };

  const handleSaveChain = async (): Promise<string | null> => {
    const compiled = compileChainToRulePayload(workflowName, workflowDescription, nodes);
    if (!compiled.ok) {
      flash('err', compiled.error || 'Workflow chain is incomplete.');
      return null;
    }

    setSaving(true);
    try {
      const url = editingRuleId ? `/api/triggers/${editingRuleId}` : '/api/triggers';
      const method = editingRuleId ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(compiled.payload),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Could not save workflow chain.');
        return null;
      }
      const savedId = String(data.id || editingRuleId || '');
      if (savedId) setEditingRuleId(savedId);
      flash(
        'ok',
        editingRuleId
          ? `Updated workflow "${compiled.payload.name}" in SQLite.`
          : `Saved workflow "${compiled.payload.name}" to SQLite.`
      );
      await onSavedOrTested();
      return savedId || null;
    } finally {
      setSaving(false);
    }
  };

  const handleTestChainLive = async () => {
    setTesting(true);
    try {
      const targetId = await handleSaveChain();
      if (!targetId) return;
      const res = await fetch(`/api/triggers/${targetId}/test`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ authorName: displayName || 'Alex Chen' }),
      });
      const data = await res.json();
      if (!res.ok) {
        flash('err', data.error || 'Live workflow test failed.');
        return;
      }
      setLastTestRun(data.execution ?? null);
      flash('ok', data.execution?.summary || 'Workflow chain executed cleanly.');
      await onSavedOrTested();
      onBoardChanged?.();
    } finally {
      setTesting(false);
    }
  };

  const updateParam = (key: string, value: string | number | boolean) => {
    if (!selectedNode) return;
    setNodes((prev) => updateChainNodeParams(prev, selectedNode.id, { [key]: value }));
  };

  const samplePreviewPayload = useMemo(
    () => ({
      ...SAMPLE_TEMPLATE_PAYLOAD,
      author: {
        name: displayName || 'Alex Chen',
        role: 'workspace-owner',
      },
    }),
    [displayName]
  );

  const handleInsertTemplateToken = (token: string) => {
    if (!selectedNode || !activeTemplateField) return;
    const currentVal = String(selectedNode.params[activeTemplateField] ?? '');
    const spacer = currentVal.length > 0 && !currentVal.endsWith(' ') ? ' ' : '';
    updateParam(activeTemplateField, `${currentVal}${spacer}${token}`);
  };

  const activeTemplateValue =
    selectedNode && activeTemplateField
      ? String(selectedNode.params[activeTemplateField] ?? '')
      : '';
  const activeTemplateValidation = useMemo(
    () => validateTemplateVariables(activeTemplateValue),
    [activeTemplateValue]
  );
  const activeTemplateRendered = useMemo(
    () => renderTemplateString(activeTemplateValue, samplePreviewPayload),
    [activeTemplateValue, samplePreviewPayload]
  );

  const validationPreview = useMemo(
    () => compileChainToRulePayload(workflowName, workflowDescription, nodes),
    [workflowName, workflowDescription, nodes]
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Top Toolbar */}
      <div className="rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <input
              type="text"
              data-testid="builder-name-input"
              value={workflowName}
              onChange={(e) => setWorkflowName(e.target.value)}
              placeholder="Workflow name..."
              className="h-8 min-w-[220px] flex-1 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs font-semibold text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
            />
            <select
              aria-label="Load saved workflow chain"
              data-testid="builder-saved-select"
              value={editingRuleId || ''}
              onChange={(e) => handleSelectSavedRule(e.target.value)}
              className="h-8 max-w-[240px] rounded-md border border-black/[0.12] bg-[#FBFBFA] px-2.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
            >
              <option value="">+ New Workflow Chain</option>
              {triggerRules.map((rule) => (
                <option key={rule.id} value={rule.id}>
                  Edit: {rule.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="builder-test-btn"
              disabled={saving || testing || !validationPreview.ok}
              onClick={handleTestChainLive}
              className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] bg-white px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.14] dark:bg-[#262626] dark:text-[#E6E5E1]"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 text-[#2383E2]" />
              )}
              Test Chain Live
            </button>
            <button
              type="button"
              data-testid="builder-save-btn"
              disabled={saving || !validationPreview.ok}
              onClick={() => void handleSaveChain()}
              className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium whitespace-nowrap text-white hover:bg-[#1A73CC] disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {editingRuleId ? 'Update Chain' : 'Save Workflow Chain'}
            </button>
          </div>
        </div>

        {/* One-Click Clerk & Low-Code Presets */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
          <span className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
            Quick Presets:
          </span>
          {WORKFLOW_PRESETS.map((preset) => {
            const shortLabel =
              preset.id === 'retire-after-6h'
                ? 'Retire after 6h (Clerk)'
                : preset.id === 'cleanup-inactive-rows'
                  ? 'Cleanup inactive rows'
                  : preset.id === 'blocked-move-and-slack'
                    ? 'Blocked → Move & Notify'
                    : preset.id === 'tagged-block-route'
                      ? 'Tagged block → Route'
                      : preset.id === 'page-update-dynamic-notify'
                        ? 'Page update → Dynamic variables'
                        : preset.name;
            return (
              <button
                key={preset.id}
                type="button"
                title={preset.name}
                data-testid={`builder-preset-${preset.id}`}
                onClick={() => handleLoadPreset(preset.id)}
                className="rounded-md border border-black/[0.09] bg-[#FBFBFA] px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#37352F] transition-colors hover:border-[#2383E2]/50 hover:bg-[#2383E2]/[0.06] dark:border-white/[0.1] dark:bg-[#262626] dark:text-[#E6E5E1]"
              >
                {shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3-Pane Builder Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* LEFT PANE: Draggable Node Palette */}
        <aside className="rounded-lg border border-black/[0.08] bg-white p-3.5 lg:col-span-3 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">Node Palette</h3>
            <span className="text-[10.5px] text-[#787774]">Drag or click +</span>
          </div>

          <div className="space-y-4">
            {[
              { title: '1. Triggers', items: groupedPalette.triggers },
              { title: '2. Conditions & Holds', items: groupedPalette.logic },
              { title: '3. Actions', items: groupedPalette.actions },
            ].map((group) => (
              <div key={group.title}>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#787774] dark:text-[#9B9A97]">
                  {group.title}
                </div>
                <div className="space-y-1.5">
                  {group.items.map((item) => (
                    <div
                      key={item.kind}
                      draggable
                      data-testid={`palette-node-${item.kind}`}
                      onDragStart={(e) => handlePaletteDragStart(e, item.kind)}
                      className="group flex cursor-grab items-center justify-between gap-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] px-2.5 py-2 text-left transition-colors hover:border-[#2383E2]/50 hover:bg-white active:cursor-grabbing dark:border-white/[0.09] dark:bg-[#262626] dark:hover:bg-[#2C2C2C]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <GripVertical className="h-3.5 w-3.5 shrink-0 text-[#9B9A97]" />
                        <span className="shrink-0">{renderNodeIcon(item.kind)}</span>
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
                            {item.label}
                          </div>
                          <div className="truncate text-[10px] text-[#787774] dark:text-[#9B9A97]">
                            {item.description}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Add ${item.label}`}
                        data-testid={`palette-add-${item.kind}`}
                        onClick={() => handleAddPaletteNode(item.kind)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-transparent text-[#787774] hover:border-black/[0.1] hover:bg-black/[0.04] hover:text-[#37352F] dark:hover:border-white/[0.14] dark:hover:text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* CENTER PANE: Visual Connected Chain Canvas */}
        <section className="flex flex-col rounded-lg border border-black/[0.08] bg-[#FBFBFA] lg:col-span-5 dark:border-white/[0.09] dark:bg-[#191919]">
          <div className="flex items-center justify-between border-b border-black/[0.07] bg-white px-4 py-2.5 dark:border-white/[0.08] dark:bg-[#202020]">
            <div>
              <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">
                Workflow Chain Canvas
              </h3>
              <p className="text-[11px] text-[#787774]">
                Drop blocks between steps or drag cards to reorder.
              </p>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#787774]">
              {nodes.length} {nodes.length === 1 ? 'step' : 'steps'}
            </span>
          </div>

          <div
            className="flex-1 p-4"
            style={{
              backgroundImage:
                'radial-gradient(circle, rgba(120, 119, 116, 0.16) 1px, transparent 1px)',
              backgroundSize: '18px 18px',
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              if (e.target === e.currentTarget) {
                handleDropAtZone(e, nodes.length);
              }
            }}
          >
            {nodes.length === 0 ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropZoneIndex(0);
                }}
                onDragLeave={() => setDropZoneIndex(null)}
                onDrop={(e) => handleDropAtZone(e, 0)}
                className={`flex min-h-[240px] flex-col items-center justify-center rounded-lg border border-dashed p-6 text-center text-xs ${
                  dropZoneIndex === 0
                    ? 'border-[#2383E2] bg-[#2383E2]/[0.06] text-[#2383E2]'
                    : 'border-black/[0.16] bg-white/80 text-[#787774] dark:border-white/[0.16] dark:bg-[#202020]/80'
                }`}
              >
                Drop a Trigger block here or click a Quick Preset above to start chaining events.
              </div>
            ) : (
              <div className="mx-auto max-w-md space-y-1">
                {nodes.map((node, idx) => {
                  const isSelected = node.id === selectedNodeId;
                  const meta = categoryMeta(node.category);
                  const isTrigger = idx === 0 && node.category === 'trigger';

                  return (
                    <React.Fragment key={node.id}>
                      {/* Drop zone before non-trigger steps (or index 0 to replace trigger) */}
                      <div
                        data-testid={`builder-dropzone-${idx}`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropZoneIndex(idx);
                        }}
                        onDragLeave={() => setDropZoneIndex((cur) => (cur === idx ? null : cur))}
                        onDrop={(e) => handleDropAtZone(e, idx)}
                        className={`flex items-center justify-center rounded transition-all ${
                          dropZoneIndex === idx
                            ? 'h-9 border border-dashed border-[#2383E2] bg-[#2383E2]/[0.08] text-[11px] font-medium text-[#2383E2]'
                            : idx === 0
                              ? 'h-2'
                              : 'h-6'
                        }`}
                      >
                        {dropZoneIndex === idx ? (
                          <span>
                            {idx === 0 ? 'Drop trigger here to replace' : `Drop step #${idx + 1} here`}
                          </span>
                        ) : idx > 0 ? (
                          <div className="flex flex-col items-center">
                            <div className="h-3.5 w-px bg-black/[0.16] dark:bg-white/[0.2]" />
                            <div className="h-0 w-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-black/[0.22] dark:border-t-white/[0.28]" />
                          </div>
                        ) : null}
                      </div>

                      {/* Node Card */}
                      <div
                        draggable={!isTrigger}
                        data-testid={`builder-node-${idx}`}
                        onDragStart={(e) => handleCanvasNodeDragStart(e, idx)}
                        onDragEnd={handleCanvasNodeDragEnd}
                        onClick={() => setSelectedNodeId(node.id)}
                        className={`group rounded-lg border bg-white p-3 transition-colors dark:bg-[#202020] ${
                          isSelected
                            ? 'border-[#2383E2] ring-1 ring-[#2383E2]/30'
                            : 'border-black/[0.1] hover:border-black/[0.22] dark:border-white/[0.12] dark:hover:border-white/[0.25]'
                        } ${draggingIndex === idx ? 'opacity-50' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <div className="mt-0.5 flex items-center gap-1">
                              {!isTrigger ? (
                                <GripVertical className="h-3.5 w-3.5 cursor-grab text-[#9B9A97]" />
                              ) : (
                                <span className="inline-block w-3.5" />
                              )}
                              <span className="font-mono text-[10.5px] font-semibold tabular-nums text-[#787774]">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                            </div>

                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide">
                                {renderNodeIcon(node.kind)}
                                <span className={meta.accentText}>{meta.label}</span>
                              </div>
                              <div className="mt-0.5 text-xs font-semibold text-[#37352F] dark:text-white">
                                {node.label}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-[#5A5852] dark:text-[#A5A4A0]">
                                {summarizeNode(node.kind, node.params)}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {!isTrigger && idx > 1 && (
                              <button
                                type="button"
                                aria-label="Move step up"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNodes((prev) => reorderChainNodes(prev, idx, idx - 1));
                                }}
                                className="rounded p-1 text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {!isTrigger && idx < nodes.length - 1 && (
                              <button
                                type="button"
                                aria-label="Move step down"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNodes((prev) => reorderChainNodes(prev, idx, idx + 1));
                                }}
                                className="rounded p-1 text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Remove ${node.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setNodes((prev) => removeChainNode(prev, node.id));
                              }}
                              className="rounded p-1 text-[#787774] hover:bg-red-500/10 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}

                {/* Terminal Drop Zone */}
                <div
                  data-testid="builder-dropzone-end"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropZoneIndex(nodes.length);
                  }}
                  onDragLeave={() => setDropZoneIndex((cur) => (cur === nodes.length ? null : cur))}
                  onDrop={(e) => handleDropAtZone(e, nodes.length)}
                  className={`mt-2 flex h-11 items-center justify-center rounded-lg border border-dashed text-[11px] transition-colors ${
                    dropZoneIndex === nodes.length
                      ? 'border-[#2383E2] bg-[#2383E2]/[0.08] font-medium text-[#2383E2]'
                      : 'border-black/[0.14] bg-white/60 text-[#787774] dark:border-white/[0.14] dark:bg-[#202020]/60'
                  }`}
                >
                  + Drag a condition, wait gate, or action here to append
                </div>
              </div>
            )}
          </div>

          {/* Validation or Live Test Status Footer */}
          <div className="border-t border-black/[0.07] bg-white px-4 py-2.5 text-xs dark:border-white/[0.08] dark:bg-[#202020]">
            {!validationPreview.ok ? (
              <div className="text-amber-700 dark:text-amber-400">
                Chain incomplete: {validationPreview.error}
              </div>
            ) : lastTestRun ? (
              <div
                data-testid="builder-test-result"
                className="flex items-start gap-2 text-emerald-700 dark:text-emerald-400"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0">
                  <span className="font-semibold">Live test {lastTestRun.status}</span>
                  <span className="ml-1.5 font-mono text-[11px] tabular-nums text-[#787774]">
                    ({lastTestRun.durationMs}ms)
                  </span>
                  <div className="mt-0.5 break-words font-mono text-[11px] text-[#37352F] dark:text-[#D5D4D0]">
                    {lastTestRun.summary}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-[11px] text-[#787774]">
                <span>Ready to compile into a zero-LLM SQLite trigger rule.</span>
                <span className="font-mono tabular-nums">
                  {validationPreview.payload?.conditions.length ?? 0} conditions ·{' '}
                  {validationPreview.payload?.actions.length ?? 0} actions
                </span>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANE: Step Inspector */}
        <aside className="rounded-lg border border-black/[0.08] bg-white p-4 lg:col-span-4 dark:border-white/[0.09] dark:bg-[#202020]">
          <div className="mb-3 border-b border-black/[0.07] pb-2.5 dark:border-white/[0.08]">
            <h3 className="text-xs font-semibold text-[#37352F] dark:text-white">Step Inspector</h3>
            <p className="mt-0.5 text-[11px] text-[#787774]">
              Configure the selected node without writing code.
            </p>
          </div>

          {!selectedNode ? (
            <div className="py-8 text-center text-xs text-[#787774]">
              Select any step on the canvas to edit its parameters.
            </div>
          ) : (
            <div className="space-y-3.5 text-xs">
              <div>
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#787774]">
                  {renderNodeIcon(selectedNode.kind)}
                  <span>{categoryMeta(selectedNode.category).label}</span>
                  <span>·</span>
                  <span className="font-mono">{selectedNode.kind}</span>
                </div>
                <div className="mt-0.5 text-sm font-semibold text-[#37352F] dark:text-white">
                  {selectedNode.label}
                </div>
              </div>

              {/* TRIGGER PARAMS */}
              {selectedNode.kind === 'status.changed' && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    When Status Changes To
                  </label>
                  <select
                    data-testid="inspector-status-select"
                    value={String(selectedNode.params.targetStatus || 'blocked')}
                    onChange={(e) => updateParam('targetStatus', e.target.value)}
                    className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                  >
                    <option value="open">Open</option>
                    <option value="claimed">Claimed / In Progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>
              )}

              {selectedNode.kind === 'block.tagged' && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Required Block Tag
                  </label>
                  <input
                    type="text"
                    data-testid="inspector-tag-input"
                    value={String(selectedNode.params.tag || 'urgent')}
                    onFocus={() => setActiveTemplateField('tag')}
                    onChange={(e) => updateParam('tag', e.target.value)}
                    placeholder="e.g. urgent, blocker, review"
                    className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                  />
                </div>
              )}

              {selectedNode.kind === 'page.updated' && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Optional Page Title Filter (contains)
                  </label>
                  <input
                    type="text"
                    data-testid="inspector-page-title-filter"
                    value={String(selectedNode.params.titleContains || '')}
                    onFocus={() => setActiveTemplateField('titleContains')}
                    onChange={(e) => updateParam('titleContains', e.target.value)}
                    placeholder="Leave blank for any page, or e.g. RFC"
                    className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                  />
                </div>
              )}

              {selectedNode.kind === 'schedule.interval' && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Check Interval (minutes)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={Number(selectedNode.params.everyMinutes ?? 60)}
                    onChange={(e) => updateParam('everyMinutes', Math.max(5, Number(e.target.value) || 60))}
                    className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919]"
                  />
                </div>
              )}

              {/* CONDITION PARAMS */}
              {selectedNode.kind === 'condition_filter' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Field Path
                    </label>
                    <input
                      type="text"
                      value={String(selectedNode.params.field || 'thread.priority')}
                      onChange={(e) => updateParam('field', e.target.value)}
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                        Operator
                      </label>
                      <select
                        value={String(selectedNode.params.operator || 'eq')}
                        onChange={(e) => updateParam('operator', e.target.value)}
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      >
                        <option value="eq">equals (=)</option>
                        <option value="neq">not equals (!=)</option>
                        <option value="contains">contains</option>
                        <option value="gt">greater than (&gt;)</option>
                        <option value="lt">less than (&lt;)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                        Value (supports template variables)
                      </label>
                      <input
                        type="text"
                        value={String(selectedNode.params.value ?? '')}
                        onFocus={() => setActiveTemplateField('value')}
                        onChange={(e) => updateParam('value', e.target.value)}
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* WAIT / HOLD GATE PARAMS */}
              {selectedNode.kind === 'wait_duration' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Hold Window Before Next Step (hours)
                    </label>
                    <input
                      type="number"
                      data-testid="inspector-wait-hours"
                      min={1}
                      max={168}
                      value={Number(selectedNode.params.hours ?? 6)}
                      onChange={(e) => updateParam('hours', Math.max(1, Number(e.target.value) || 6))}
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Recent Edit Exclusion Cooldown (minutes)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={Number(selectedNode.params.respectCooldownMinutes ?? 30)}
                      onChange={(e) =>
                        updateParam('respectCooldownMinutes', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                </div>
              )}

              {/* ACTION PARAMS */}
              {selectedNode.kind === 'update_page' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Target Page Title (template enabled)
                    </label>
                    <input
                      type="text"
                      data-testid="inspector-update-page-title"
                      value={String(selectedNode.params.targetPageTitle || '{page.title}')}
                      onFocus={() => setActiveTemplateField('targetPageTitle')}
                      onChange={(e) => updateParam('targetPageTitle', e.target.value)}
                      placeholder="{page.title}"
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Dynamic Markdown Content to Append
                    </label>
                    <textarea
                      rows={3}
                      data-testid="inspector-update-page-content"
                      value={String(selectedNode.params.appendMarkdown || '')}
                      onFocus={() => setActiveTemplateField('appendMarkdown')}
                      onChange={(e) => updateParam('appendMarkdown', e.target.value)}
                      placeholder="Updated by {author.name} on {page.title} ({timestamp})"
                      className="w-full rounded-md border border-black/[0.12] bg-white p-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                </div>
              )}

              {selectedNode.kind === 'move_to_board' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Destination Board / Channel
                    </label>
                    <select
                      data-testid="inspector-channel-select"
                      value={String(selectedNode.params.targetChannelSlug || 'ci-and-blockers')}
                      onChange={(e) => updateParam('targetChannelSlug', e.target.value)}
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    >
                      {channels.length > 0 ? (
                        channels.map((ch) => (
                          <option key={ch.id} value={ch.slug}>
                            #{ch.slug} ({ch.name})
                          </option>
                        ))
                      ) : (
                        <>
                          <option value="ci-and-blockers">#ci-and-blockers</option>
                          <option value="handoffs">#handoffs</option>
                          <option value="architecture">#architecture</option>
                        </>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Reassign Target Agent (optional)
                    </label>
                    <input
                      type="text"
                      value={String(selectedNode.params.targetAgent || '')}
                      onFocus={() => setActiveTemplateField('targetAgent')}
                      onChange={(e) => updateParam('targetAgent', e.target.value)}
                      placeholder="e.g. claude-lead or {author.name}"
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                </div>
              )}

              {selectedNode.kind === 'notify_webhook' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Slack / Outbound Webhook HTTPS URL
                    </label>
                    <input
                      type="url"
                      data-testid="inspector-webhook-url"
                      value={String(selectedNode.params.url || '')}
                      onFocus={() => setActiveTemplateField('url')}
                      onChange={(e) => updateParam('url', e.target.value)}
                      placeholder="https://hooks.slack.com/services/..."
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                    <p className="mt-1 text-[10.5px] text-[#787774]">
                      Private/metadata IPs are automatically blocked by the server SSRF guard.
                    </p>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Notification Payload Message
                    </label>
                    <textarea
                      rows={3}
                      data-testid="inspector-webhook-message"
                      value={String(selectedNode.params.message || '')}
                      onFocus={() => setActiveTemplateField('message')}
                      onChange={(e) => updateParam('message', e.target.value)}
                      placeholder="Supports {page.title}, {author.name}, {thread.title}"
                      className="w-full rounded-md border border-black/[0.12] bg-white p-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                </div>
              )}

              {selectedNode.kind === 'archive_row' && (
                <div className="space-y-2.5">
                  <label className="flex items-center gap-2 text-xs text-[#37352F] dark:text-[#E6E5E1]">
                    <input
                      type="checkbox"
                      checked={selectedNode.params.preserveVerbatimCopy !== false}
                      onChange={(e) => updateParam('preserveVerbatimCopy', e.target.checked)}
                    />
                    Verify SHA-256 verbatim archive copy before retiring
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#37352F] dark:text-[#E6E5E1]">
                    <input
                      type="checkbox"
                      checked={selectedNode.params.protectStandingRows !== false}
                      onChange={(e) => updateParam('protectStandingRows', e.target.checked)}
                    />
                    Exempt standing contracts, CLERK, and DEPLOY LOCK rows
                  </label>
                </div>
              )}

              {selectedNode.kind === 'cleanup_inactive_rows' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Execution Mode
                    </label>
                    <select
                      value={String(selectedNode.params.mode || 'dry_run')}
                      onChange={(e) => updateParam('mode', e.target.value)}
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    >
                      <option value="dry_run">Dry Run (Safe Audit Preview)</option>
                      <option value="execute">Execute Safe Cleanup</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                        Active Row Cap
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={200}
                        value={Number(selectedNode.params.activeCap ?? 20)}
                        onChange={(e) =>
                          updateParam('activeCap', Math.max(5, Number(e.target.value) || 20))
                        }
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                        Max Details Chars
                      </label>
                      <input
                        type="number"
                        min={100}
                        max={2000}
                        value={Number(selectedNode.params.maxDetailsChars ?? 300)}
                        onChange={(e) =>
                          updateParam('maxDetailsChars', Math.max(100, Number(e.target.value) || 300))
                        }
                        className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#191919]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {selectedNode.kind === 'post_system_comment' && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                    Automated Note Body
                  </label>
                  <textarea
                    rows={4}
                    data-testid="inspector-comment-body"
                    value={String(selectedNode.params.body || '')}
                    onFocus={() => setActiveTemplateField('body')}
                    onChange={(e) => updateParam('body', e.target.value)}
                    placeholder="Supports {page.title}, {author.name}, {thread.title}"
                    className="w-full rounded-md border border-black/[0.12] bg-white p-2 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                  />
                </div>
              )}

              {selectedNode.kind === 'update_thread_fields' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Set Awaiting Actor
                    </label>
                    <input
                      type="text"
                      value={String(selectedNode.params.awaitingActor || '')}
                      onFocus={() => setActiveTemplateField('awaitingActor')}
                      onChange={(e) => updateParam('awaitingActor', e.target.value)}
                      placeholder="e.g. claude-lead or {author.name}"
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                      Set Priority
                    </label>
                    <select
                      value={String(selectedNode.params.priority || 'high')}
                      onChange={(e) => updateParam('priority', e.target.value)}
                      className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Interactive Template Variables Picker & Live Preview */}
              {activeTemplateField && (
                <div className="space-y-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#37352F] dark:text-white">
                      <Braces className="h-3.5 w-3.5 text-[#2383E2]" />
                      Insert Template Variable
                    </span>
                    <span className="font-mono text-[10px] text-[#787774]">
                      field: {activeTemplateField}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {TEMPLATE_VARIABLE_CATALOG.map((item) => (
                      <button
                        key={item.path}
                        type="button"
                        title={`${item.description} (e.g. ${item.sampleValue})`}
                        data-testid={`var-insert-${item.path}`}
                        onClick={() => handleInsertTemplateToken(item.token)}
                        className="rounded border border-black/[0.1] bg-[#FBFBFA] px-2 py-0.5 font-mono text-[10.5px] text-[#37352F] transition-colors hover:border-[#2383E2] hover:bg-[#2383E2]/[0.07] hover:text-[#2383E2] dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#E6E5E1]"
                      >
                        {item.token}
                      </button>
                    ))}
                  </div>

                  {activeTemplateValue.includes('{') && (
                    <div className="rounded-md border border-black/[0.08] bg-[#FBFBFA] p-2.5 dark:border-white/[0.09] dark:bg-[#191919]">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[#787774]">
                        Live Rendered Preview
                      </div>
                      <div
                        data-testid="inspector-template-preview"
                        className="mt-1 break-words font-mono text-[11px] text-[#37352F] dark:text-[#E6E5E1]"
                      >
                        {activeTemplateRendered || '(empty output)'}
                      </div>
                      {(activeTemplateValidation.unknownVariables.length > 0 ||
                        activeTemplateValidation.blockedVariables.length > 0) && (
                        <div className="mt-1.5 flex items-start gap-1 text-[10.5px] text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>
                            {activeTemplateValidation.blockedVariables.length > 0
                              ? `Blocked path: ${activeTemplateValidation.blockedVariables.join(', ')}`
                              : `Custom/unknown variable: ${activeTemplateValidation.unknownVariables.join(', ')}`}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Workflow Description */}
              <div className="border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                <label className="mb-1 block text-[11px] font-medium text-[#787774]">
                  Workflow Summary Note
                </label>
                <input
                  type="text"
                  value={workflowDescription}
                  onChange={(e) => setWorkflowDescription(e.target.value)}
                  placeholder="Short description shown in Automations & Triggers"
                  className="h-8 w-full rounded-md border border-black/[0.12] bg-white px-2.5 text-xs dark:border-white/[0.14] dark:bg-[#191919]"
                />
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
