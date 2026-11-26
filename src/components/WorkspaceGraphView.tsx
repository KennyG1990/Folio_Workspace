import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  AlertTriangle,
  Columns2,
  ExternalLink,
  Link2,
  Network,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  buildWorkspaceKnowledgeGraph,
  type UnlinkedMention,
  type WorkspaceGraphNode,
} from '../lib/notionFeatures';

interface SimNode extends WorkspaceGraphNode, d3.SimulationNodeDatum {}
interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  relation: 'wikilink' | 'parent' | 'tag' | 'unlinked_mention';
}

interface WorkspaceGraphViewProps {
  pages: Record<string, NotionPage>;
  activePageId: string;
  onSelectPage: (pageId: string) => void;
  onOpenInSplit: (pageId: string) => void;
  onLinkUnlinkedMention: (
    sourcePageId: string,
    targetTitle: string,
    matchedTerm?: string,
    blockId?: string
  ) => void;
  onLinkAllUnlinkedMentions?: (mentions: UnlinkedMention[]) => void;
}

function renderHighlightedSnippet(snippet: string, matchedTerm: string): React.ReactNode {
  if (!matchedTerm.trim()) return snippet;
  const idx = snippet.toLowerCase().indexOf(matchedTerm.toLowerCase());
  if (idx === -1) return snippet;
  const before = snippet.slice(0, idx);
  const hit = snippet.slice(idx, idx + matchedTerm.length);
  const after = snippet.slice(idx + matchedTerm.length);
  return (
    <>
      {before}
      <mark className="rounded bg-amber-200/80 px-0.5 text-[#37352F] dark:bg-amber-500/30 dark:text-amber-100">
        {hit}
      </mark>
      {after}
    </>
  );
}

export function WorkspaceGraphView({
  pages,
  activePageId,
  onSelectPage,
  onOpenInSplit,
  onLinkUnlinkedMention,
  onLinkAllUnlinkedMentions,
}: WorkspaceGraphViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [query, setQuery] = useState('');
  const [showTags, setShowTags] = useState(true);
  const [showUnlinkedOverlay, setShowUnlinkedOverlay] = useState(true);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [onlyOrphans, setOnlyOrphans] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(activePageId || null);
  const [linkedToast, setLinkedToast] = useState<string | null>(null);
  const [layoutSeed, setLayoutSeed] = useState(0);

  const graph = useMemo(() => buildWorkspaceKnowledgeGraph(pages), [pages]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const keptNodes = graph.nodes.filter((n) => {
      if (!showTags && n.kind === 'tag') return false;
      if (onlyOrphans && (!n.isOrphan || n.kind === 'tag')) return false;
      if (onlyFlagged && (n.unlinkedMentionCount === 0 || n.kind === 'tag')) return false;
      if (q && !n.label.toLowerCase().includes(q)) return false;
      return true;
    });
    const keptIds = new Set(keptNodes.map((n) => n.id));
    const keptEdges = graph.edges.filter((e) => {
      if (!showUnlinkedOverlay && e.relation === 'unlinked_mention') return false;
      return keptIds.has(e.source) && keptIds.has(e.target);
    });
    return { nodes: keptNodes, edges: keptEdges };
  }, [graph, onlyFlagged, onlyOrphans, query, showTags, showUnlinkedOverlay]);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId]
  );

  const selectedPage =
    selectedNode && selectedNode.kind !== 'tag' ? pages[selectedNode.id] ?? null : null;

  const selectedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    const connected = new Set<string>();
    for (const e of graph.edges) {
      if (e.relation === 'unlinked_mention') continue;
      if (e.source === selectedNode.id) connected.add(e.target);
      if (e.target === selectedNode.id) connected.add(e.source);
    }
    return graph.nodes.filter((n) => connected.has(n.id));
  }, [graph, selectedNode]);

  const selectedNodeUnlinked = useMemo(() => {
    if (!selectedNode || selectedNode.kind === 'tag') return [];
    return graph.unlinkedMentions.filter(
      (u) => u.sourcePageId === selectedNode.id || u.targetPageId === selectedNode.id
    );
  }, [graph.unlinkedMentions, selectedNode]);

  useEffect(() => {
    const svgEl = svgRef.current;
    const containerEl = containerRef.current;
    if (!svgEl || !containerEl) return;

    const width = Math.max(520, containerEl.clientWidth || 720);
    const height = Math.max(420, containerEl.clientHeight || 520);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const defs = svg.append('defs');
    defs
      .append('marker')
      .attr('id', 'folio-unlinked-arrow')
      .attr('viewBox', '0 -4 8 8')
      .attr('refX', 22)
      .attr('refY', 0)
      .attr('markerWidth', 5)
      .attr('markerHeight', 5)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-3.5L7,0L0,3.5')
      .attr('fill', '#D9730D');

    const rootG = svg.append('g');

    const zoomBehavior = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.35, 3])
      .on('zoom', (event) => {
        rootG.attr('transform', event.transform.toString());
      });
    svg.call(zoomBehavior);

    const simNodes: SimNode[] = filtered.nodes.map((n) => ({ ...n }));
    const simLinks: SimLink[] = filtered.edges.map((e) => ({
      source: e.source,
      target: e.target,
      relation: e.relation,
    }));

    const simulation = d3
      .forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        d3
          .forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((l) =>
            l.relation === 'tag'
              ? 88
              : l.relation === 'parent'
                ? 96
                : l.relation === 'unlinked_mention'
                  ? 130
                  : 118
          )
      )
      .force('charge', d3.forceManyBody().strength(-390))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide<SimNode>().radius((d) => (d.kind === 'tag' ? 32 : 52)));

    const linkSelection = rootG
      .append('g')
      .selectAll<SVGLineElement, SimLink>('line')
      .data(simLinks)
      .join('line')
      .attr('stroke', (d) =>
        d.relation === 'unlinked_mention'
          ? '#D9730D'
          : d.relation === 'wikilink'
            ? '#2383E2'
            : d.relation === 'parent'
              ? '#0F7B6C'
              : '#9B9A97'
      )
      .attr('stroke-opacity', (d) =>
        d.relation === 'unlinked_mention' ? 0.85 : d.relation === 'tag' ? 0.38 : 0.72
      )
      .attr('stroke-width', (d) =>
        d.relation === 'wikilink' ? 2.1 : d.relation === 'unlinked_mention' ? 1.8 : 1.3
      )
      .attr('stroke-dasharray', (d) =>
        d.relation === 'unlinked_mention' ? '5,4' : d.relation === 'tag' ? '4,3' : 'none'
      )
      .attr('marker-end', (d) =>
        d.relation === 'unlinked_mention' ? 'url(#folio-unlinked-arrow)' : null
      );

    const nodeSelection = rootG
      .append('g')
      .selectAll<SVGGElement, SimNode>('g')
      .data(simNodes)
      .join('g')
      .style('cursor', 'pointer')
      .attr('data-node-id', (d) => d.id)
      .attr('data-flagged-unlinked', (d) => (d.unlinkedMentionCount > 0 ? 'true' : 'false'))
      .on('click', (_event, d) => {
        setSelectedNodeId(d.id);
      })
      .on('dblclick', (_event, d) => {
        if (d.kind !== 'tag') {
          onSelectPage(d.id);
        }
      });

    const nodeRadius = (d: SimNode) =>
      d.kind === 'tag' ? 11 : Math.min(24, 14 + d.linkCount * 1.4);

    // Visual amber halo ring for pages flagged with unlinked mentions
    nodeSelection
      .filter((d) => d.kind !== 'tag' && d.unlinkedMentionCount > 0)
      .append('circle')
      .attr('r', (d) => nodeRadius(d) + 5.5)
      .attr('fill', 'rgba(217, 115, 13, 0.12)')
      .attr('stroke', '#D9730D')
      .attr('stroke-width', 1.75)
      .attr('stroke-dasharray', '3.5,2.5');

    nodeSelection
      .append('circle')
      .attr('r', nodeRadius)
      .attr('fill', (d) => {
        if (d.id === selectedNodeId) return '#2383E2';
        if (d.kind === 'database') return '#0F7B6C';
        if (d.kind === 'tag') return '#9B9A97';
        if (d.isOrphan) return '#D9730D';
        return '#37352F';
      })
      .attr('stroke', (d) => (d.id === activePageId ? '#2383E2' : '#FFFFFF'))
      .attr('stroke-width', (d) => (d.id === activePageId || d.id === selectedNodeId ? 3 : 1.5));

    // Compact amber mention counter badge on top-right of flagged nodes
    const badgeGroups = nodeSelection
      .filter((d) => d.kind !== 'tag' && d.unlinkedMentionCount > 0)
      .append('g')
      .attr('transform', (d) => {
        const r = nodeRadius(d);
        return `translate(${r * 0.78}, ${-r * 0.78})`;
      });

    badgeGroups
      .append('circle')
      .attr('r', 7.5)
      .attr('fill', '#D9730D')
      .attr('stroke', '#FFFFFF')
      .attr('stroke-width', 1.25);

    badgeGroups
      .append('text')
      .text((d) => (d.unlinkedMentionCount > 9 ? '9+' : String(d.unlinkedMentionCount)))
      .attr('text-anchor', 'middle')
      .attr('dy', '0.35em')
      .attr('font-size', '9px')
      .attr('font-weight', '700')
      .attr('fill', '#FFFFFF')
      .style('pointer-events', 'none');

    nodeSelection
      .append('text')
      .text((d) => (d.kind === 'tag' ? d.label : `${d.icon} ${d.label}`))
      .attr('x', (d) => nodeRadius(d) + (d.unlinkedMentionCount > 0 ? 11 : 7))
      .attr('y', 4)
      .attr('font-size', (d) => (d.kind === 'tag' ? '11px' : '12px'))
      .attr('font-weight', (d) =>
        d.id === selectedNodeId || d.unlinkedMentionCount > 0 ? '600' : '500'
      )
      .attr('fill', 'currentColor')
      .style('pointer-events', 'none');

    nodeSelection.call(
      d3
        .drag<SVGGElement, SimNode>()
        .on('start', (event, d) => {
          if (!event.active) simulation.alphaTarget(0.25).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on('end', (event, d) => {
          if (!event.active) simulation.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        })
    );

    const applyPositions = () => {
      linkSelection
        .attr('x1', (d) => ((d.source as SimNode).x ?? 0))
        .attr('y1', (d) => ((d.source as SimNode).y ?? 0))
        .attr('x2', (d) => ((d.target as SimNode).x ?? 0))
        .attr('y2', (d) => ((d.target as SimNode).y ?? 0));

      nodeSelection.attr('transform', (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
    };

    // Pre-settle initial layout synchronously so first paint is balanced and idle CPU is 0%
    simulation.alphaDecay(0.065).alphaMin(0.02);
    simulation.stop();
    for (let i = 0; i < 65; i += 1) {
      simulation.tick();
    }
    applyPositions();

    simulation.on('tick', () => {
      applyPositions();
      if (simulation.alpha() <= 0.025) {
        simulation.stop();
      }
    });

    return () => {
      simulation.stop();
    };
  }, [activePageId, filtered, layoutSeed, onSelectPage, selectedNodeId]);

  const handleLinkMention = (mention: UnlinkedMention) => {
    onLinkUnlinkedMention(
      mention.sourcePageId,
      mention.targetPageTitle,
      mention.matchedTerm,
      mention.blockId
    );
    setLinkedToast(`Auto-linked "${mention.matchedTerm}" → [[${mention.targetPageTitle}]]`);
    window.setTimeout(() => setLinkedToast(null), 2600);
  };

  const handleLinkAll = (mentions: UnlinkedMention[]) => {
    if (mentions.length === 0) return;
    if (onLinkAllUnlinkedMentions) {
      onLinkAllUnlinkedMentions(mentions);
    } else {
      for (const m of mentions) {
        onLinkUnlinkedMention(m.sourcePageId, m.targetPageTitle, m.matchedTerm, m.blockId);
      }
    }
    setLinkedToast(`Auto-linked ${mentions.length} unlinked mention${mentions.length === 1 ? '' : 's'}`);
    window.setTimeout(() => setLinkedToast(null), 2800);
  };

  const pageCount = graph.nodes.filter((n) => n.kind !== 'tag').length;
  const tagCount = graph.nodes.filter((n) => n.kind === 'tag').length;
  const activeLinkCount = graph.edges.filter((e) => e.relation !== 'unlinked_mention').length;

  return (
    <div
      data-testid="workspace-graph-view"
      className="mx-auto flex h-full w-full max-w-[1440px] flex-col px-6 py-5 sm:px-8"
    >
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4 border-b border-black/[0.08] pb-4 dark:border-white/[0.09]">
        <div>
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#787774] dark:text-[#9B9A97]">
            <Network className="h-3.5 w-3.5 text-[#2383E2]" />
            Workspace Knowledge Graph
          </div>
          <h1 className="mt-0.5 text-[24px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
            Connected Pages, Tags &amp; Unlinked Mentions
          </h1>
          <p className="mt-1 text-[13px] text-[#787774] dark:text-[#9B9A97]">
            {pageCount} pages · {activeLinkCount} links · {tagCount} tags ·{' '}
            <span className="font-medium text-amber-700 dark:text-amber-400">
              {graph.flaggedPages.length} flagged page{graph.flaggedPages.length === 1 ? '' : 's'}
            </span>{' '}
            · {graph.unlinkedMentions.length} unlinked mention{graph.unlinkedMentions.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9B9A97]" />
            <input
              type="text"
              data-testid="graph-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter nodes..."
              className="w-40 rounded-md border border-black/[0.1] bg-white py-1.5 pl-8 pr-2.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#202020] dark:text-[#F1F1EF]"
            />
          </div>

          <button
            type="button"
            data-testid="graph-toggle-unlinked-btn"
            onClick={() => setShowUnlinkedOverlay((v) => !v)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              showUnlinkedOverlay
                ? 'border-amber-500/40 bg-amber-500/[0.1] text-amber-800 dark:text-amber-300'
                : 'border-black/[0.1] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C4]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Unlinked Overlay
          </button>

          <button
            type="button"
            data-testid="graph-filter-flagged-btn"
            onClick={() => {
              setOnlyFlagged((v) => !v);
              setOnlyOrphans(false);
            }}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              onlyFlagged
                ? 'border-amber-500/40 bg-amber-500/[0.12] text-amber-800 dark:text-amber-300'
                : 'border-black/[0.1] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C4]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Flagged ({graph.flaggedPages.length})
          </button>

          <button
            type="button"
            onClick={() => setShowTags((v) => !v)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              showTags
                ? 'border-[#2383E2]/40 bg-[#2383E2]/[0.08] text-[#2383E2]'
                : 'border-black/[0.1] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C4]'
            }`}
          >
            <Tag className="h-3.5 w-3.5" />
            Tags
          </button>

          <button
            type="button"
            onClick={() => {
              setOnlyOrphans((v) => !v);
              setOnlyFlagged(false);
            }}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              onlyOrphans
                ? 'border-amber-500/40 bg-amber-500/[0.1] text-amber-700 dark:text-amber-400'
                : 'border-black/[0.1] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C4]'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Orphans ({graph.orphanPages.length})
          </button>

          <button
            type="button"
            onClick={() => setLayoutSeed((s) => s + 1)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-black/[0.1] px-2.5 py-1.5 text-[12px] font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C4] dark:hover:bg-white/[0.06]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Re-layout
          </button>
        </div>
      </div>

      {linkedToast && (
        <div
          data-testid="graph-linked-toast"
          className="mb-3 flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/[0.08] px-3 py-2 text-[12.5px] text-emerald-800 dark:text-emerald-300"
        >
          <span>{linkedToast}</span>
          <span className="text-[11px] opacity-75">Graph &amp; CRDT updated</span>
        </div>
      )}

      {/* Main Grid: Graph Canvas + Right Inspector */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Interactive SVG Canvas */}
        <div
          ref={containerRef}
          className="relative min-h-[440px] overflow-hidden rounded-xl border border-black/[0.08] bg-[#FBFBF9] text-[#37352F] dark:border-white/[0.09] dark:bg-[#1B1B1B] dark:text-[#E7E6E3]"
        >
          <svg ref={svgRef} className="h-full w-full" />

          {/* Compact Legend */}
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-lg border border-black/[0.08] bg-white/95 px-3 py-1.5 text-[11px] text-[#5A5852] dark:border-white/[0.09] dark:bg-[#222222]/95 dark:text-[#B5B4B0]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#37352F] dark:bg-[#E7E6E3]" />
              Page
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#0F7B6C]" />
              Database
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border border-dashed border-[#D9730D] bg-amber-500/20" />
              Flagged Unlinked
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 bg-[#2383E2]" />
              Wiki-Link
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 border-t-2 border-dashed border-[#D9730D]" />
              Unlinked Mention
            </span>
          </div>

          <div className="pointer-events-none absolute right-3 top-3 text-[11px] text-[#787774] dark:text-[#9B9A97]">
            Scroll to zoom · Drag nodes · Double-click to open
          </div>
        </div>

        {/* Right Inspector: Selected Node + Unlinked Mentions Discovery */}
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          {/* Selected Node Card */}
          <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9B9A97]">
              Selected Node
            </div>
            {selectedNode ? (
              <div className="mt-2 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[15px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                      {selectedNode.kind === 'tag'
                        ? selectedNode.label
                        : `${selectedNode.icon} ${selectedNode.label}`}
                    </div>
                    <div className="mt-0.5 text-[12px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                      {selectedNode.kind} · {selectedNode.linkCount} link
                      {selectedNode.linkCount === 1 ? '' : 's'}
                      {selectedNode.unlinkedMentionCount > 0
                        ? ` · ${selectedNode.unlinkedMentionCount} unlinked mention${selectedNode.unlinkedMentionCount === 1 ? '' : 's'}`
                        : ''}
                      {selectedNode.isOrphan ? ' · Orphan page' : ''}
                    </div>
                  </div>
                </div>

                {selectedPage && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectPage(selectedPage.id)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2383E2] px-2.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#1B6EC2]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Page
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInSplit(selectedPage.id)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-black/[0.1] px-2.5 py-1.5 text-[12px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E7E6E3] dark:hover:bg-white/[0.06]"
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                      Split View
                    </button>
                    {selectedNodeUnlinked.length > 0 && (
                      <button
                        type="button"
                        data-testid="link-selected-node-mentions-btn"
                        onClick={() => handleLinkAll(selectedNodeUnlinked)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-amber-500/40 bg-amber-500/[0.1] px-2.5 py-1.5 text-[12px] font-medium text-amber-800 hover:bg-amber-500/[0.18] dark:text-amber-300"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Auto-Link Node ({selectedNodeUnlinked.length})
                      </button>
                    )}
                  </div>
                )}

                {selectedNeighbors.length > 0 && (
                  <div className="border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
                    <div className="mb-1.5 text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                      Connected Nodes ({selectedNeighbors.length})
                    </div>
                    <div className="space-y-1">
                      {selectedNeighbors.slice(0, 8).map((nb) => (
                        <button
                          key={nb.id}
                          type="button"
                          onClick={() => setSelectedNodeId(nb.id)}
                          className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[12px] text-[#37352F] hover:bg-black/[0.04] dark:text-[#E7E6E3] dark:hover:bg-white/[0.05]"
                        >
                          <span className="truncate">
                            {nb.kind === 'tag' ? nb.label : `${nb.icon} ${nb.label}`}
                          </span>
                          <span className="text-[11px] text-[#9B9A97]">{nb.kind}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-2 text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
                Click any node on the graph to inspect its links, unlinked mentions, or open it in Split View.
              </p>
            )}
          </div>

          {/* Unlinked Mentions Discovery Panel */}
          <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                <Link2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Unlinked Mentions ({graph.unlinkedMentions.length})
              </div>
              {graph.unlinkedMentions.length > 0 && (
                <button
                  type="button"
                  data-testid="link-all-mentions-btn"
                  onClick={() => handleLinkAll(graph.unlinkedMentions)}
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md bg-amber-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                >
                  <Sparkles className="h-3 w-3" />
                  Auto-Link All
                </button>
              )}
            </div>
            <p className="mt-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
              Pages referencing exact titles or distinctive title terms without{' '}
              <code className="font-mono">[[Wiki-Links]]</code>. Flagged nodes glow amber on the graph.
            </p>

            {graph.unlinkedMentions.length === 0 ? (
              <div
                data-testid="graph-no-unlinked-mentions"
                className="mt-3 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2.5 text-[12px] text-emerald-800 dark:text-emerald-300"
              >
                Every detected page reference is linked cleanly.
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {graph.unlinkedMentions.slice(0, 12).map((u, idx) => (
                  <div
                    key={`${u.sourcePageId}-${u.blockId}-${u.targetPageId}-${idx}`}
                    data-testid={`unlinked-mention-row-${idx}`}
                    className={`rounded-lg border px-2.5 py-2 transition-colors ${
                      selectedNodeId &&
                      (u.sourcePageId === selectedNodeId || u.targetPageId === selectedNodeId)
                        ? 'border-amber-500/45 bg-amber-500/[0.07]'
                        : 'border-black/[0.07] bg-[#FBFBF9] dark:border-white/[0.08] dark:bg-[#191919]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-[12px] font-medium text-[#37352F] dark:text-[#F1F1EF]">
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(u.sourcePageId)}
                          className="truncate text-left hover:underline"
                        >
                          {u.sourcePageTitle}
                        </button>{' '}
                        <span className="text-[#9B9A97]">→</span>{' '}
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(u.targetPageId)}
                          className="truncate text-left text-[#2383E2] hover:underline"
                        >
                          {u.targetPageTitle}
                        </button>
                      </div>
                      <button
                        type="button"
                        data-testid={`link-mention-btn-${idx}`}
                        onClick={() => handleLinkMention(u)}
                        className="shrink-0 whitespace-nowrap rounded bg-[#2383E2] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#1B6EC2]"
                      >
                        Auto-Link
                      </button>
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[#787774] dark:text-[#9B9A97]">
                      {u.matchKind === 'exact_title' ? 'Exact title' : 'Title term'} · matched{' '}
                      <span className="font-mono text-amber-700 dark:text-amber-300">
                        “{u.matchedTerm}”
                      </span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-[#5A5852] dark:text-[#A5A4A0]">
                      {renderHighlightedSnippet(u.snippet, u.matchedTerm)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
