import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AiProviderId,
  AiProviderStatus,
  AiTaskType,
  DelegationBlockedAction,
  DelegationReceiptRecord,
  DelegationRunResponse,
} from '../types/notion';
import { anonymizeText, rehydrateText, type RedactionEntry } from '../lib/privacy';

interface AiAssistPanelProps {
  isOpen: boolean;
  initialMode?: 'delegate' | 'write';
  initialTask?: AiTaskType;
  sourceText: string;
  pageTitle?: string;
  canReplaceBlock?: boolean;
  onClose: () => void;
  onInsertBelow: (markdown: string) => void;
  onReplaceBlock?: (markdown: string) => void;
  onSendToAgentBoard?: (markdown: string, promptSummary: string) => void;
  onOpenPermissions?: () => void;
  onDelegationApplied?: () => void;
}

const TASKS: Array<{ id: AiTaskType; label: string; placeholder: string }> = [
  {
    id: 'generate',
    label: 'Generate',
    placeholder: 'What should I draft? e.g. Architecture decision record for WebSocket CRDT compaction...',
  },
  {
    id: 'summarize',
    label: 'Summarize',
    placeholder: 'Optional focus (e.g. highlight risks and open engineering blockers)...',
  },
  {
    id: 'rephrase',
    label: 'Rephrase',
    placeholder: 'Optional nuance (e.g. make it tighter for a staff engineering review)...',
  },
  {
    id: 'grammar',
    label: 'Fix Grammar',
    placeholder: 'Optional style guidance (leave blank for standard copy-editing)...',
  },
  {
    id: 'handoff_triage',
    label: 'SWE Handoff',
    placeholder: 'Optional receiving agent context (e.g. hand off to codex-swe with repro & acceptance)...',
  },
];

const DELEGATION_STARTERS = [
  'Show global Compactor & Board Clerk rules and any per-project overrides',
  'Run Board Clerk dry-run and summarize active cap and retirement batch',
  'For project x4_AiLive set retirement wait to 12 hours and active cap to 15',
  'Create a Read-Only MCP key named Codex Reviewer',
];

const TONES = ['clearer and more direct', 'concise technical', 'executive summary', 'collaborative review'];

export function AiAssistPanel({
  isOpen,
  initialMode = 'delegate',
  initialTask = 'generate',
  sourceText,
  pageTitle,
  canReplaceBlock = false,
  onClose,
  onInsertBelow,
  onReplaceBlock,
  onSendToAgentBoard,
  onOpenPermissions,
  onDelegationApplied,
}: AiAssistPanelProps) {
  const [panelMode, setPanelMode] = useState<'delegate' | 'write'>(initialMode);
  const [taskType, setTaskType] = useState<AiTaskType>(initialTask);
  const [provider, setProvider] = useState<AiProviderId>('auto');
  const [tone, setTone] = useState<string>(TONES[0]);
  const [prompt, setPrompt] = useState<string>('');
  const [excerpt, setExcerpt] = useState<string>(sourceText);
  const [anonymizeEnabled, setAnonymizeEnabled] = useState<boolean>(true);
  const [showSanitizedPreview, setShowSanitizedPreview] = useState<boolean>(false);

  const [providers, setProviders] = useState<AiProviderStatus[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [resultText, setResultText] = useState<string>('');
  const [metaInfo, setMetaInfo] = useState<{
    providerUsed: string;
    modelUsed: string;
    latencyMs: number;
    redactionCount: number;
  } | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  // Delegation Copilot state
  const [delegateInput, setDelegateInput] = useState<string>('');
  const [delegating, setDelegating] = useState<boolean>(false);
  const [delegateError, setDelegateError] = useState<string>('');
  const [delegateHistory, setDelegateHistory] = useState<Array<{ role: 'user' | 'model'; text: string }>>([]);
  const [lastDelegation, setLastDelegation] = useState<DelegationRunResponse | null>(null);
  const [recentReceipts, setRecentReceipts] = useState<DelegationReceiptRecord[]>([]);
  const [undoingReceiptId, setUndoingReceiptId] = useState<string | null>(null);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);
  const [copilotCapCount, setCopilotCapCount] = useState<number | null>(null);

  const loadDelegationState = useCallback(async () => {
    try {
      const [receiptsRes, actorsRes] = await Promise.all([
        fetch('/api/delegation/receipts?limit=12'),
        fetch('/api/permissions/actors'),
      ]);
      if (receiptsRes.ok) {
        const rd = await receiptsRes.json();
        if (Array.isArray(rd.receipts)) setRecentReceipts(rd.receipts);
      }
      if (actorsRes.ok) {
        const ad = await actorsRes.json();
        const copilot = Array.isArray(ad.actors)
          ? ad.actors.find((a: { isBuiltInCopilot?: boolean }) => a.isBuiltInCopilot)
          : null;
        if (copilot && Array.isArray(copilot.effectiveCapabilities)) {
          setCopilotCapCount(copilot.effectiveCapabilities.length);
        }
      }
    } catch {
      // Offline safe
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setPanelMode(initialMode);
    setTaskType(initialTask);
    setExcerpt(sourceText);
    setError('');
    setDelegateError('');
    setResultText('');
    setMetaInfo(null);

    fetch('/api/ai/providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.providers) setProviders(data.providers);
      })
      .catch(() => {
        // Offline safe
      });

    void loadDelegationState();
  }, [isOpen, initialMode, initialTask, sourceText, loadDelegationState]);

  const privacyPreview = useMemo(() => {
    const combined = `${prompt}\n${excerpt}`.trim();
    if (!anonymizeEnabled) {
      return { sanitized: combined, redactions: [] as RedactionEntry[] };
    }
    return anonymizeText(combined);
  }, [anonymizeEnabled, excerpt, prompt]);

  if (!isOpen) return null;

  const activeTaskMeta = TASKS.find((t) => t.id === taskType) ?? TASKS[0];

  const runDelegationInstruction = async (rawInstruction: string) => {
    const instruction = rawInstruction.trim();
    if (!instruction) {
      setDelegateError('Tell Folio Delegate what you want changed or checked.');
      return;
    }
    setDelegating(true);
    setDelegateError('');
    try {
      const res = await fetch('/api/ai/delegate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction,
          history: delegateHistory.slice(-6),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDelegateError(data.error || `Delegation failed (${res.status}).`);
        setDelegating(false);
        return;
      }

      const outcome = data as DelegationRunResponse;
      setLastDelegation(outcome);
      setDelegateHistory((prev) => [
        ...prev.slice(-6),
        { role: 'user', text: instruction },
        { role: 'model', text: outcome.reply },
      ]);
      setDelegateInput('');
      if (Array.isArray(outcome.actorCapabilities)) {
        setCopilotCapCount(outcome.actorCapabilities.length);
      }
      if (outcome.receipts && outcome.receipts.length > 0) {
        setRecentReceipts((prev) => {
          const seen = new Set(outcome.receipts.map((r) => r.id));
          return [...outcome.receipts, ...prev.filter((p) => !seen.has(p.id))].slice(0, 15);
        });
        onDelegationApplied?.();
      }
    } catch (err) {
      setDelegateError(err instanceof Error ? err.message : 'Network error running delegation.');
    } finally {
      setDelegating(false);
    }
  };

  const handleDelegateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runDelegationInstruction(delegateInput);
  };

  const handleUndoReceipt = async (receiptId: string) => {
    setUndoingReceiptId(receiptId);
    setDelegateError('');
    try {
      const res = await fetch(`/api/delegation/receipts/${encodeURIComponent(receiptId)}/undo`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setDelegateError(data.error || 'Failed to undo delegation change.');
        return;
      }
      const updatedReceipt = data.receipt as DelegationReceiptRecord;
      setRecentReceipts((prev) =>
        prev.map((r) => (r.id === receiptId ? { ...r, ...updatedReceipt } : r))
      );
      setLastDelegation((prev) =>
        prev
          ? {
              ...prev,
              receipts: prev.receipts.map((r) =>
                r.id === receiptId ? { ...r, ...updatedReceipt } : r
              ),
            }
          : prev
      );
      onDelegationApplied?.();
    } catch (err) {
      setDelegateError(err instanceof Error ? err.message : 'Network error undoing receipt.');
    } finally {
      setUndoingReceiptId(null);
    }
  };

  const handleRunWrite = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setResultText('');
    setMetaInfo(null);

    try {
      let outboundPrompt = prompt.trim();
      let outboundText = excerpt.trim();
      let redactions: RedactionEntry[] = [];

      if (anonymizeEnabled) {
        const SPLIT = '\n<<<FOLIO_EXCERPT_BOUNDARY>>>\n';
        const combined = anonymizeText(`${outboundPrompt}${SPLIT}${outboundText}`);
        const parts = combined.sanitized.split(SPLIT);
        outboundPrompt = parts[0] ?? '';
        outboundText = parts[1] ?? '';
        redactions = combined.redactions;
      }

      if (!outboundPrompt && !outboundText) {
        setError('Provide a prompt or source text excerpt before running AI.');
        setLoading(false);
        return;
      }

      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType,
          providerOverride: provider,
          prompt: outboundPrompt,
          text: outboundText,
          tone: taskType === 'rephrase' ? tone : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `AI request failed (${res.status}).`);
        setLoading(false);
        return;
      }

      const restored = anonymizeEnabled
        ? rehydrateText(String(data.output || ''), redactions)
        : String(data.output || '');

      setResultText(restored);
      setMetaInfo({
        providerUsed: data.providerUsed || provider,
        modelUsed: data.modelUsed || 'server-default',
        latencyMs: data.latencyMs || 0,
        redactionCount: redactions.length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error contacting AI router.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard?.writeText(resultText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const renderReceiptRow = (receipt: DelegationReceiptRecord) => {
    const isUndone = Boolean(receipt.undoneAt);
    const isUndoing = undoingReceiptId === receipt.id;
    return (
      <div
        key={receipt.id}
        data-testid={`delegation-receipt-${receipt.id}`}
        className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3 text-xs dark:border-white/[0.09] dark:bg-[#242423]"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase text-[#2383E2] dark:text-[#6CB2F7]">
                {receipt.requiredScope}
              </span>
              <span aria-hidden="true" className="text-[#9B9A97]">
                ·
              </span>
              <span className="font-medium text-[#2F2E2B] dark:text-white">
                {receipt.actorName}
              </span>
              {isUndone && (
                <span className="font-mono text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  · UNDONE
                </span>
              )}
            </div>
            <p
              className={`mt-1 leading-relaxed ${
                isUndone
                  ? 'text-[#9B9A97] line-through'
                  : 'text-[#37352F] dark:text-[#E6E5E1]'
              }`}
            >
              {receipt.summary}
            </p>
          </div>

          <button
            type="button"
            disabled={isUndone || isUndoing}
            data-testid={`undo-receipt-btn-${receipt.id}`}
            onClick={() => void handleUndoReceipt(receipt.id)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-black/[0.12] bg-white px-2.5 text-[11px] font-medium text-[#2F2E2B] whitespace-nowrap shrink-0 hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.14] dark:bg-[#1E1E1D] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            {isUndoing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RotateCcw className="h-3 w-3" />
            )}
            <span>{isUndone ? 'Undone' : 'Undo'}</span>
          </button>
        </div>

        {receipt.oneTimeAccessToken && !isUndone && (
          <div className="mt-2.5 rounded-md border border-emerald-500/30 bg-emerald-50/70 p-2 dark:bg-emerald-950/30">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
                One-time Bearer token (shown once):
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(receipt.oneTimeAccessToken || '');
                  setCopiedTokenId(receipt.id);
                  setTimeout(() => setCopiedTokenId(null), 1600);
                }}
                className="inline-flex items-center gap-1 rounded border border-emerald-600/30 bg-white px-2 py-0.5 text-[10px] font-medium text-emerald-800 dark:bg-[#1E1E1D] dark:text-emerald-300"
              >
                {copiedTokenId === receipt.id ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedTokenId === receipt.id ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="mt-1 font-mono text-[10px] break-all text-emerald-800 dark:text-emerald-300">
              {receipt.oneTimeAccessToken}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 p-4 pt-[6vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Folio Delegate and Privacy-First AI Assistant"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#1E1E1E]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              {panelMode === 'delegate' ? (
                <Bot className="h-4 w-4 text-[#2383E2]" />
              ) : (
                <Sparkles className="h-4 w-4 text-[#2383E2]" />
              )}
              <h2 className="text-sm font-semibold text-[#37352F] dark:text-white">
                {panelMode === 'delegate'
                  ? 'Folio Delegate'
                  : `Ask AI${pageTitle ? ` · ${pageTitle}` : ''}`}
              </h2>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-black/[0.05] p-0.5 dark:bg-white/[0.07]">
              <button
                type="button"
                data-testid="ai-panel-mode-delegate"
                onClick={() => setPanelMode('delegate')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  panelMode === 'delegate'
                    ? 'bg-white text-[#2F2E2B] shadow-2xs dark:bg-[#2C2C2B] dark:text-white'
                    : 'text-[#787774] hover:text-[#2F2E2B] dark:text-[#A5A4A0] dark:hover:text-white'
                }`}
              >
                Delegate Controls
              </button>
              <button
                type="button"
                data-testid="ai-panel-mode-write"
                onClick={() => setPanelMode('write')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  panelMode === 'write'
                    ? 'bg-white text-[#2F2E2B] shadow-2xs dark:bg-[#2C2C2B] dark:text-white'
                    : 'text-[#787774] hover:text-[#2F2E2B] dark:text-[#A5A4A0] dark:hover:text-white'
                }`}
              >
                Page Writing
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI assistant"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {panelMode === 'delegate' ? (
            <div data-testid="folio-delegate-panel" className="space-y-4">
              {/* Scope Status Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] px-3.5 py-2.5 text-xs dark:border-white/[0.09] dark:bg-[#242423]">
                <div className="flex items-center gap-2 text-[#5A5852] dark:text-[#C4C3BE]">
                  <Shield className="h-3.5 w-3.5 text-[#2383E2]" />
                  <span>
                    Executes immediately within{' '}
                    <strong className="font-semibold text-[#2F2E2B] dark:text-white">
                      Folio In-App Model
                    </strong>{' '}
                    permissions
                    {copilotCapCount !== null ? ` (${copilotCapCount} active)` : ''} · every change
                    gets 1-click Undo.
                  </span>
                </div>
                {onOpenPermissions && (
                  <button
                    type="button"
                    data-testid="delegate-open-permissions-btn"
                    onClick={() => {
                      onClose();
                      onOpenPermissions();
                    }}
                    className="font-medium text-[#2383E2] whitespace-nowrap hover:underline dark:text-[#6CB2F7]"
                  >
                    Permission Matrix →
                  </button>
                )}
              </div>

              {/* Command Input */}
              <form onSubmit={handleDelegateSubmit} className="space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    data-testid="delegate-command-input"
                    aria-label="Delegation command"
                    value={delegateInput}
                    onChange={(e) => setDelegateInput(e.target.value)}
                    placeholder="e.g. Set x4_AiLive retirement wait to 12h, or give Codex read-only access..."
                    className="h-10 flex-1 rounded-lg border border-black/[0.14] bg-transparent px-3.5 text-xs text-[#2F2E2B] outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                  />
                  <button
                    type="submit"
                    data-testid="delegate-run-btn"
                    disabled={delegating}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2] disabled:opacity-55"
                  >
                    {delegating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>{delegating ? 'Running…' : 'Delegate'}</span>
                  </button>
                </div>

                {/* Quick Starter Commands */}
                <div className="flex flex-wrap gap-1.5">
                  {DELEGATION_STARTERS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      disabled={delegating}
                      onClick={() => {
                        setDelegateInput(starter);
                        void runDelegationInstruction(starter);
                      }}
                      className="rounded-md border border-black/[0.09] bg-[#FBFBFA] px-2.5 py-1 text-left text-[11px] text-[#5A5852] transition-colors hover:border-[#2383E2]/40 hover:text-[#2F2E2B] dark:border-white/[0.1] dark:bg-[#242423] dark:text-[#B4B3AE] dark:hover:text-white"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </form>

              {delegateError && (
                <div className="rounded-lg border border-red-500/30 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
                  {delegateError}
                </div>
              )}

              {/* Latest Delegation Response */}
              {lastDelegation && (
                <div className="space-y-3 rounded-xl border border-black/[0.09] bg-white p-4 dark:border-white/[0.1] dark:bg-[#222221]">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#787774]">
                    <span className="font-semibold text-[#2F2E2B] dark:text-white">
                      Folio Delegate Result
                    </span>
                    <span className="font-mono">
                      {lastDelegation.toolCallsExecuted.length} tool call
                      {lastDelegation.toolCallsExecuted.length === 1 ? '' : 's'} ·{' '}
                      {lastDelegation.modelUsed}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#2F2E2B] dark:text-[#E6E5E1]">
                    {lastDelegation.reply}
                  </p>

                  {/* Blocked Actions */}
                  {lastDelegation.blockedActions.length > 0 && (
                    <div className="space-y-2">
                      {lastDelegation.blockedActions.map((b: DelegationBlockedAction, idx: number) => (
                        <div
                          key={`${b.toolName}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/35 dark:text-amber-200"
                        >
                          <div className="flex items-start gap-2">
                            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <div>
                              <span className="font-mono font-semibold">{b.requiredScope}</span>{' '}
                              blocked on <span className="font-mono">{b.toolName}</span>: {b.reason}
                            </div>
                          </div>
                          {onOpenPermissions && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenPermissions();
                              }}
                              className="rounded border border-amber-600/35 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-50 dark:bg-[#1E1E1D] dark:text-amber-200"
                            >
                              Open Permission Matrix
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Immediate Receipts from this run */}
                  {lastDelegation.receipts.length > 0 && (
                    <div className="space-y-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                      <div className="text-[11px] font-semibold text-[#787774]">
                        Change Receipts ({lastDelegation.receipts.length})
                      </div>
                      {lastDelegation.receipts.map(renderReceiptRow)}
                    </div>
                  )}
                </div>
              )}

              {/* Recent Workspace Receipts (persistent across sessions) */}
              {recentReceipts.length > 0 && (
                <div className="space-y-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#2F2E2B] dark:text-white">
                      Recent Delegation Receipts &amp; 1-Click Undo
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                      {recentReceipts.length} logged
                    </span>
                  </div>
                  <div className="space-y-2">{recentReceipts.slice(0, 6).map(renderReceiptRow)}</div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Task Tabs */}
              <div className="flex flex-wrap items-center gap-1 border-b border-black/[0.07] pb-3 dark:border-white/[0.08]">
                {TASKS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTaskType(t.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      taskType === t.id
                        ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                        : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#A5A4A0] dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleRunWrite} className="space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-[#787774]">AI Provider Route</label>
                    <select
                      aria-label="AI provider route"
                      value={provider}
                      onChange={(e) => setProvider(e.target.value as AiProviderId)}
                      className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white"
                    >
                      <option value="auto" className="bg-white dark:bg-[#252525]">
                        Auto (First Active Server Route)
                      </option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id} className="bg-white dark:bg-[#252525]">
                          {p.label} {p.configured ? '· Ready' : `· Set ${p.envVar}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {taskType === 'rephrase' ? (
                    <div>
                      <label className="mb-1 block text-xs text-[#787774]">Editorial Tone</label>
                      <select
                        aria-label="Rephrase tone"
                        value={tone}
                        onChange={(e) => setTone(e.target.value)}
                        className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white"
                      >
                        {TONES.map((t) => (
                          <option key={t} value={t} className="bg-white capitalize dark:bg-[#252525]">
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="flex flex-col justify-end">
                      <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] px-3 py-2 text-[11px] text-[#787774] dark:border-white/[0.08] dark:bg-[#242424] dark:text-[#9B9A97]">
                        Keys stay strictly in server-side env vars. Only minimal excerpts leave the E2EE vault.
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Instruction / Prompt</label>
                  <input
                    type="text"
                    aria-label="AI prompt"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder={activeTaskMeta.placeholder}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs text-[#787774]">Document / Block Context Excerpt</label>
                    <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                      {excerpt.length} chars
                    </span>
                  </div>
                  <textarea
                    aria-label="Context excerpt"
                    value={excerpt}
                    onChange={(e) => setExcerpt(e.target.value)}
                    rows={4}
                    placeholder="Paste or edit the excerpt to send to the AI router..."
                    className="w-full rounded-md border border-black/[0.12] bg-[#FAFAFA] p-2.5 font-mono text-xs leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#232323] dark:text-[#E6E5E1]"
                  />
                </div>

                <div className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3 dark:border-white/[0.09] dark:bg-[#242424]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      <input
                        type="checkbox"
                        checked={anonymizeEnabled}
                        onChange={(e) => setAnonymizeEnabled(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#2383E2]"
                      />
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Client-side E2EE anonymization (strip emails, keys, tokens, IPs before API call)
                    </label>

                    <button
                      type="button"
                      onClick={() => setShowSanitizedPreview((v) => !v)}
                      className="flex items-center gap-1 text-[11px] text-[#2383E2] hover:underline"
                    >
                      {showSanitizedPreview ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      {showSanitizedPreview ? 'Hide' : 'Inspect'} outbound payload
                    </button>
                  </div>

                  <div className="mt-1.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                    {anonymizeEnabled ? (
                      privacyPreview.redactions.length > 0 ? (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          Protected: {privacyPreview.redactions.length} sensitive entity(ies) redacted locally and will rehydrate on return.
                        </span>
                      ) : (
                        <span>Zero PII/secret tokens detected in current excerpt. Redaction guard active.</span>
                      )
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400">
                        Anonymization disabled — excerpt will be sent as-is to the selected server AI route.
                      </span>
                    )}
                  </div>

                  {showSanitizedPreview && (
                    <pre className="mt-2 max-h-28 overflow-auto rounded border border-black/[0.07] bg-white p-2 font-mono text-[11px] text-[#5A5852] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#B4B3AE]">
                      {privacyPreview.sanitized || '(empty payload)'}
                    </pre>
                  )}
                </div>

                {error && (
                  <div className="rounded-md border border-red-500/30 bg-red-50/70 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
                    {error}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-8 rounded-md border border-black/[0.1] px-3 text-xs font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C4C3BE] dark:hover:bg-white/[0.06]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-4 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-60"
                  >
                    {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                    {loading ? 'Routing securely...' : `Run ${activeTaskMeta.label}`}
                  </button>
                </div>
              </form>

              {resultText && (
                <div className="space-y-2.5 border-t border-black/[0.08] pt-4 dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#37352F] dark:text-white">
                      Result (Rehydrated Locally)
                    </span>
                    {metaInfo && (
                      <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                        {metaInfo.providerUsed} · {metaInfo.modelUsed} · {metaInfo.latencyMs}ms
                        {metaInfo.redactionCount > 0 ? ` · ${metaInfo.redactionCount} restored` : ''}
                      </span>
                    )}
                  </div>

                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-black/[0.08] bg-[#F7F6F3] p-3.5 font-notion-sans text-[13.5px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#232323] dark:text-[#E6E5E1]">
                    {resultText}
                  </pre>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                    >
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copied ? 'Copied' : 'Copy Markdown'}
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      {onSendToAgentBoard && (
                        <button
                          type="button"
                          onClick={() => {
                            onSendToAgentBoard(resultText, prompt || `AI ${activeTaskMeta.label}: ${pageTitle || 'Document'}`);
                            onClose();
                          }}
                          className="flex h-8 items-center gap-1.5 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Send to Agent Board
                        </button>
                      )}
                      {canReplaceBlock && onReplaceBlock && (
                        <button
                          type="button"
                          onClick={() => {
                            onReplaceBlock(resultText);
                            onClose();
                          }}
                          className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                        >
                          Replace Block
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onInsertBelow(resultText);
                          onClose();
                        }}
                        className="h-8 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white hover:bg-[#24231F] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
                      >
                        Insert into Page
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
