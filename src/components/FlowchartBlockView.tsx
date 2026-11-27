import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Code2,
  GitFork,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  FlowchartBlockConfig,
  FlowchartEdgeSpec,
  FlowchartNodeSpec,
} from '../types/notion';
import {
  computeFlowchartSvgLayout,
  createDefaultFlowchartConfig,
  parseFlowchartShorthand,
  serializeFlowchartToShorthand,
} from '../lib/clientsAndFlowchartEngine';

interface FlowchartBlockViewProps {
  blockId: string;
  config?: FlowchartBlockConfig;
  readOnly?: boolean;
  authToken?: string | null;
  onChange: (nextConfig: FlowchartBlockConfig) => void;
}

export function FlowchartBlockView({
  blockId,
  config,
  readOnly = false,
  authToken = null,
  onChange,
}: FlowchartBlockViewProps) {
  const resolved = useMemo(
    () => config ?? createDefaultFlowchartConfig(),
    [config]
  );

  const [showShorthand, setShowShorthand] = useState(false);
  const [showAiPrompt, setShowAiPrompt] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const svgLayout = useMemo(
    () => computeFlowchartSvgLayout(resolved.nodes, resolved.edges, resolved.direction),
    [resolved.direction, resolved.edges, resolved.nodes]
  );

  const handleShorthandChange = (nextText: string) => {
    const parsed = parseFlowchartShorthand(nextText);
    onChange({
      ...resolved,
      shorthand: nextText,
      nodes: parsed.nodes,
      edges: parsed.edges,
    });
  };

  const handleToggleDirection = () => {
    const nextDir: 'LR' | 'TB' = resolved.direction === 'LR' ? 'TB' : 'LR';
    onChange({
      ...resolved,
      direction: nextDir,
    });
  };

  const handleAddConnectedStep = (asDecisionBranch = false) => {
    const baseNodes = [...resolved.nodes];
    const baseEdges = [...resolved.edges];
    const anchor =
      baseNodes.find((n) => n.id === selectedNodeId) ||
      baseNodes[baseNodes.length - 1] ||
      null;

    const newId = `fn_${Date.now().toString(36)}_${baseNodes.length + 1}`;
    const newNode: FlowchartNodeSpec = {
      id: newId,
      label: asDecisionBranch ? 'Review Gate?' : `Step ${baseNodes.length + 1}`,
      kind: asDecisionBranch ? 'decision' : 'step',
    };

    const nextNodes: FlowchartNodeSpec[] = [...baseNodes, newNode];
    const nextEdges: FlowchartEdgeSpec[] = anchor
      ? [
          ...baseEdges,
          {
            id: `fe_${Date.now().toString(36)}_${baseEdges.length + 1}`,
            fromId: anchor.id,
            toId: newNode.id,
            label: anchor.kind === 'decision' ? 'Yes' : undefined,
          },
        ]
      : baseEdges;

    onChange({
      ...resolved,
      nodes: nextNodes,
      edges: nextEdges,
      shorthand: serializeFlowchartToShorthand(nextNodes, nextEdges),
    });
    setSelectedNodeId(newId);
  };

  const handleRenameNode = (nodeId: string, nextLabel: string) => {
    const nextNodes = resolved.nodes.map((n) =>
      n.id === nodeId
        ? {
            ...n,
            label: nextLabel,
            kind: nextLabel.trim().endsWith('?') ? ('decision' as const) : n.kind,
          }
        : n
    );
    onChange({
      ...resolved,
      nodes: nextNodes,
      shorthand: serializeFlowchartToShorthand(nextNodes, resolved.edges),
    });
  };

  const handleDeleteSelectedNode = () => {
    if (!selectedNodeId || resolved.nodes.length <= 1) return;
    const nextNodes = resolved.nodes.filter((n) => n.id !== selectedNodeId);
    const nextEdges = resolved.edges.filter(
      (e) => e.fromId !== selectedNodeId && e.toId !== selectedNodeId
    );
    onChange({
      ...resolved,
      nodes: nextNodes,
      edges: nextEdges,
      shorthand: serializeFlowchartToShorthand(nextNodes, nextEdges),
    });
    setSelectedNodeId(null);
  };

  const handleGenerateWithJarvis = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const resp = await fetch('/api/flowcharts/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          prompt: aiPrompt.trim(),
          direction: resolved.direction,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        flowchart?: {
          title: string;
          direction: 'LR' | 'TB';
          nodes: FlowchartNodeSpec[];
          edges: FlowchartEdgeSpec[];
          shorthand: string;
        };
        error?: string;
      };
      if (!resp.ok || !data.flowchart) {
        setAiError(data.error || 'Could not generate flowchart right now.');
        return;
      }
      onChange({
        title: data.flowchart.title || resolved.title,
        direction: data.flowchart.direction,
        nodes: data.flowchart.nodes,
        edges: data.flowchart.edges,
        shorthand: data.flowchart.shorthand,
      });
      setShowAiPrompt(false);
      setAiPrompt('');
    } catch {
      setAiError('Network error reaching Jarvis flowchart service.');
    } finally {
      setAiLoading(false);
    }
  };

  const selectedNode = resolved.nodes.find((n) => n.id === selectedNodeId) || null;
  const markerId = `fc-arrow-${blockId}`;

  return (
    <section
      data-testid={`flowchart-block-${blockId}`}
      aria-label={resolved.title || 'Process flowchart'}
      className="my-3 rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 dark:border-white/[0.1] dark:bg-[#1E1E1D]"
    >
      {/* Header Row: Title + Clean Unboxed Metadata + Single-Line Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-3 dark:border-white/[0.08]">
        <div className="min-w-[220px] flex-1">
          {readOnly ? (
            <h3 className="truncate text-sm font-semibold text-[#2C2B28] dark:text-[#F1F1EF]">
              {resolved.title || 'Process Flowchart'}
            </h3>
          ) : (
            <input
              type="text"
              data-testid={`flowchart-title-input-${blockId}`}
              value={resolved.title}
              onChange={(e) => onChange({ ...resolved, title: e.target.value })}
              placeholder="Flowchart title..."
              className="w-full bg-transparent text-sm font-semibold text-[#2C2B28] outline-none placeholder:text-[#9B9A97] focus:underline dark:text-[#F1F1EF]"
            />
          )}
          <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[#757470] whitespace-nowrap dark:text-[#9B9A97]">
            <span>Flowchart</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{resolved.nodes.length} steps</span>
            <span aria-hidden="true">·</span>
            <span>{resolved.direction === 'LR' ? 'Left → Right' : 'Top → Bottom'}</span>
          </div>
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-1.5 print:hidden">
            <button
              type="button"
              data-testid={`flowchart-add-step-btn-${blockId}`}
              onClick={() => handleAddConnectedStep(false)}
              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-black/[0.1] bg-[#F7F7F5] px-2.5 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.06] dark:border-white/[0.12] dark:bg-[#262625] dark:text-[#EAE9E5] dark:hover:bg-white/[0.1]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Step</span>
            </button>

            <button
              type="button"
              data-testid={`flowchart-add-decision-btn-${blockId}`}
              onClick={() => handleAddConnectedStep(true)}
              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-black/[0.1] bg-[#F7F7F5] px-2.5 text-xs font-medium text-[#2C2B28] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.06] dark:border-white/[0.12] dark:bg-[#262625] dark:text-[#EAE9E5] dark:hover:bg-white/[0.1]"
            >
              <GitFork className="h-3.5 w-3.5" />
              <span>Decision</span>
            </button>

            <button
              type="button"
              data-testid={`flowchart-direction-btn-${blockId}`}
              onClick={handleToggleDirection}
              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#5A5852] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#C8C7C3]"
            >
              {resolved.direction === 'LR' ? (
                <>
                  <ArrowRight className="h-3.5 w-3.5" />
                  <span>Horizontal</span>
                </>
              ) : (
                <>
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>Vertical</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid={`flowchart-toggle-shorthand-btn-${blockId}`}
              onClick={() => setShowShorthand((v) => !v)}
              className={`inline-flex h-7.5 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                showShorthand
                  ? 'border-[#2383E2] bg-[#2383E2]/10 text-[#2383E2] dark:text-[#6CB2F7]'
                  : 'border-black/[0.1] bg-white text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#191918] dark:text-[#C8C7C3]'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Quick Text</span>
            </button>

            <button
              type="button"
              data-testid={`flowchart-toggle-ai-btn-${blockId}`}
              onClick={() => {
                setShowAiPrompt((v) => !v);
                setAiError(null);
              }}
              className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-[#2383E2] px-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Map with Jarvis</span>
            </button>
          </div>
        )}
      </div>

      {/* Optional AI Prompt Drawer */}
      {!readOnly && showAiPrompt && (
        <form
          onSubmit={(e) => void handleGenerateWithJarvis(e)}
          data-testid={`flowchart-ai-form-${blockId}`}
          className="mt-3 flex flex-col gap-2 rounded-xl border border-black/[0.08] bg-[#F8F8F6] p-3 sm:flex-row sm:items-center dark:border-white/[0.1] dark:bg-[#252524]"
        >
          <input
            type="text"
            data-testid={`flowchart-ai-input-${blockId}`}
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Describe any workflow (e.g., Client onboarding from signed estimate to launch handoff)..."
            className="h-8.5 flex-1 rounded-lg border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
          />
          <button
            type="submit"
            data-testid={`flowchart-ai-submit-${blockId}`}
            disabled={aiLoading || aiPrompt.trim().length < 3}
            className="inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg bg-[#2383E2] px-3.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
          >
            {aiLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Mapping...</span>
              </>
            ) : (
              <span>Generate Diagram</span>
            )}
          </button>
        </form>
      )}

      {aiError && (
        <div
          role="alert"
          data-testid={`flowchart-ai-error-${blockId}`}
          className="mt-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
        >
          {aiError}
        </div>
      )}

      {/* Selected Node Inline Editor */}
      {!readOnly && selectedNode && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-[#F8F8F6] px-3 py-2 text-xs dark:border-white/[0.09] dark:bg-[#252524]">
          <div className="flex flex-1 items-center gap-2">
            <span className="font-medium text-[#5A5852] whitespace-nowrap dark:text-[#B4B3AE]">
              Selected step:
            </span>
            <input
              type="text"
              data-testid={`flowchart-selected-node-input-${blockId}`}
              value={selectedNode.label}
              onChange={(e) => handleRenameNode(selectedNode.id, e.target.value)}
              className="h-7 flex-1 rounded-md border border-black/[0.12] bg-white px-2.5 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          </div>
          {resolved.nodes.length > 1 && (
            <button
              type="button"
              onClick={handleDeleteSelectedNode}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-rose-600 whitespace-nowrap shrink-0 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remove</span>
            </button>
          )}
        </div>
      )}

      {/* Optional Instant Shorthand Editor (`A -> B -> [Decision?]`) */}
      {!readOnly && showShorthand && (
        <div className="mt-3">
          <label
            htmlFor={`fc-shorthand-${blockId}`}
            className="block text-[11px] font-medium text-[#757470] dark:text-[#9B9A97]"
          >
            Instant arrow syntax (`Step A -&gt; Step B`, `[Question?] -&gt; Yes: Path 1`)
          </label>
          <textarea
            id={`fc-shorthand-${blockId}`}
            data-testid={`flowchart-shorthand-textarea-${blockId}`}
            rows={3}
            value={resolved.shorthand}
            onChange={(e) => handleShorthandChange(e.target.value)}
            className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FBFBF9] p-3 font-mono text-xs leading-relaxed text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#141413] dark:text-[#E6E5E1]"
          />
        </div>
      )}

      {/* Crisp SVG Diagram Surface */}
      <div className="mt-3 overflow-x-auto rounded-xl bg-[#FAFAF8] p-3 dark:bg-[#161615]">
        <svg
          data-testid={`flowchart-svg-${blockId}`}
          viewBox={`0 0 ${svgLayout.width} ${svgLayout.height}`}
          style={{ maxWidth: svgLayout.width }}
          className="mx-auto block h-auto w-full select-none"
          role="img"
          aria-label={resolved.title || 'Flowchart diagram'}
        >
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" className="fill-[#8A8882] dark:fill-[#7D7C77]" />
            </marker>
          </defs>

          {/* Edges */}
          {svgLayout.edges.map((edge) => (
            <g key={edge.id}>
              <path
                d={edge.pathD}
                fill="none"
                strokeWidth="1.75"
                markerEnd={`url(#${markerId})`}
                className="stroke-[#9B9992] dark:stroke-[#6E6D68]"
              />
              {edge.label && (
                <g transform={`translate(${edge.labelX}, ${edge.labelY})`}>
                  <rect
                    x={-22}
                    y={-10}
                    width={44}
                    height={16}
                    rx={4}
                    className="fill-[#FAFAF8] dark:fill-[#161615]"
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="middle"
                    className="fill-[#5A5852] text-[10.5px] font-medium dark:fill-[#B4B3AE]"
                  >
                    {edge.label}
                  </text>
                </g>
              )}
            </g>
          ))}

          {/* Nodes */}
          {svgLayout.nodes.map((node) => {
            const isSelected = node.id === selectedNodeId;
            const isDecision = node.kind === 'decision';
            const isOutcome = node.kind === 'outcome';
            const isStart = node.kind === 'start';

            const rectClasses = isSelected
              ? 'fill-[#2383E2]/[0.09] stroke-[#2383E2] dark:fill-[#2383E2]/[0.18] dark:stroke-[#6CB2F7]'
              : isDecision
                ? 'fill-[#FFFBEB] stroke-[#D97706]/60 dark:fill-[#2B2417] dark:stroke-[#F59E0B]/55'
                : isOutcome
                  ? 'fill-[#ECFDF5] stroke-[#0F7B6C]/55 dark:fill-[#142925] dark:stroke-[#4DAB9A]/55'
                  : isStart
                    ? 'fill-white stroke-[#2C2B28]/35 dark:fill-[#242423] dark:stroke-white/30'
                    : 'fill-white stroke-black/[0.14] dark:fill-[#222221] dark:stroke-white/[0.16]';

            const displayLabel =
              node.label.length > 24 ? `${node.label.slice(0, 23)}…` : node.label;

            return (
              <g
                key={node.id}
                data-testid={`flowchart-node-${node.id}`}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => {
                  if (!readOnly) {
                    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                  }
                }}
                className={readOnly ? '' : 'cursor-pointer'}
              >
                <rect
                  width={node.width}
                  height={node.height}
                  rx={isStart || isOutcome ? 20 : isDecision ? 8 : 12}
                  strokeWidth={isSelected ? 2 : 1.25}
                  strokeDasharray={isDecision ? '4 2' : undefined}
                  className={`transition-colors ${rectClasses}`}
                />
                <text
                  x={node.width / 2}
                  y={node.height / 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="fill-[#2C2B28] text-[12px] font-medium dark:fill-[#F1F1EF]"
                >
                  {displayLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
