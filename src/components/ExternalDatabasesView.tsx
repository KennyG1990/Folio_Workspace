import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  Database,
  GitBranch,
  KeyRound,
  Layers,
  LayoutGrid,
  Link2,
  Lock,
  Network,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Table2,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ExternalAppDatabaseRecord,
  ExternalDbAccessLogItem,
  ExternalDbAppType,
  ExternalDbBranchSummary,
  ExternalDbCategory,
  ExternalDbConsolidationResult,
  ExternalDbEdgeItem,
  ExternalDbNodeType,
  ExternalDbRecallResult,
  ExternalDbRecordItem,
  ExternalDbRecordStatus,
  ExternalDbSecurityMode,
  NotionBlock,
  NotionDatabase,
} from '../types/notion';
import {
  buildGraphFromExternalDb,
  CATEGORY_LABELS,
  convertExternalDbToFolioDatabase,
  generateExternalDbClientSnippets,
  groupExternalDbForBoard,
  NODE_TYPE_COLORS,
  NODE_TYPE_LABELS,
  STATUS_LABELS,
  type GraphNodeDatum,
} from '../lib/externalDbGraph';
import { filterGraphByTurnAndBranch } from '../lib/externalDbMemory';

interface ExternalDatabasesViewProps {
  onCreateFolioDatabasePage: (payload: {
    title: string;
    icon: string;
    blocks: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>;
    database: NotionDatabase;
  }) => void;
}

type ActiveSubView = 'graph' | 'board' | 'table' | 'recall' | 'security';

interface SimNode extends d3.SimulationNodeDatum, GraphNodeDatum {}
interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  id: string;
  relation: string;
  weight: number;
}

export function ExternalDatabasesView({
  onCreateFolioDatabasePage,
}: ExternalDatabasesViewProps) {
  const [databases, setDatabases] = useState<ExternalAppDatabaseRecord[]>([]);
  const [selectedDbId, setSelectedDbId] = useState<string>('');
  const [activeDb, setActiveDb] = useState<ExternalAppDatabaseRecord | null>(null);
  const [records, setRecords] = useState<ExternalDbRecordItem[]>([]);
  const [edges, setEdges] = useState<ExternalDbEdgeItem[]>([]);
  const [accessLogs, setAccessLogs] = useState<ExternalDbAccessLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [subView, setSubView] = useState<ActiveSubView>('graph');
  const [boardGroupBy, setBoardGroupBy] = useState<'status' | 'category' | 'nodeType'>('status');
  const [searchQuery, setSearchQuery] = useState('');
  const [nodeTypeFilter, setNodeTypeFilter] = useState<string>('all');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create Database modal state
  const [newDbOpen, setNewDbOpen] = useState(false);
  const [newDbName, setNewDbName] = useState('');
  const [newDbType, setNewDbType] = useState<ExternalDbAppType>('ai_game_memory');
  const [newDbDesc, setNewDbDesc] = useState('');
  const [newDbSecMode, setNewDbSecMode] = useState<ExternalDbSecurityMode>('ed25519_ssh_sig');

  // Add Record modal state
  const [newRecOpen, setNewRecOpen] = useState(false);
  const [recKey, setRecKey] = useState('');
  const [recTitle, setRecTitle] = useState('');
  const [recTurn, setRecTurn] = useState('50');
  const [recType, setRecType] = useState<ExternalDbNodeType>('memory');
  const [recCategory, setRecCategory] = useState<ExternalDbCategory>('episodic');
  const [recStatus, setRecStatus] = useState<ExternalDbRecordStatus>('active');
  const [recImportance, setRecImportance] = useState('0.85');
  const [recPayloadJson, setRecPayloadJson] = useState('{\n  "turn": 50,\n  "summary": "NPC noticed player carrying the sealed ledger."\n}');

  // Save-Slot Branches, Time-Travel Turn Scrubber, Hybrid Recall & Consolidation state
  const [branches, setBranches] = useState<ExternalDbBranchSummary[]>([]);
  const [activeSlot, setActiveSlot] = useState<string>('main');
  const [forkSlotName, setForkSlotName] = useState('');
  const [forkOpen, setForkOpen] = useState(false);
  const [forking, setForking] = useState(false);
  const [turnScrubberMax, setTurnScrubberMax] = useState<number | null>(null);
  const [recallQuery, setRecallQuery] = useState('moonstone vial betrayal lyra');
  const [recallTopK, setRecallTopK] = useState(5);
  const [recallLoading, setRecallLoading] = useState(false);
  const [recallResult, setRecallResult] = useState<ExternalDbRecallResult | null>(null);
  const [consolidating, setConsolidating] = useState(false);
  const [consolidationResult, setConsolidationResult] =
    useState<ExternalDbConsolidationResult | null>(null);

  // Add Edge inline state
  const [edgeTargetId, setEdgeTargetId] = useState('');
  const [edgeRelation, setEdgeRelation] = useState('remembers');

  // Security & Key management state
  const [newKeyLabel, setNewKeyLabel] = useState('game-server-ed25519');
  const [importPubKeyText, setImportPubKeyText] = useState('');
  const [oneTimePrivateKey, setOneTimePrivateKey] = useState<{
    keyId: string;
    label: string;
    fingerprint: string;
    privateKeyPem: string;
  } | null>(null);
  const [ipAllowDraft, setIpAllowDraft] = useState('127.0.0.1, ::1');
  const [windowSecDraft, setWindowSecDraft] = useState('300');
  const [rateLimitDraft, setRateLimitDraft] = useState('120');
  const [sdkTab, setSdkTab] = useState<'ssh' | 'ts' | 'py' | 'mtls'>('ssh');
  const [selfTestResult, setSelfTestResult] = useState<{
    signedRequestPassed: boolean;
    tamperedRequestBlocked: boolean;
    replayRequestBlocked: boolean;
    summary: string;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const graphContainerRef = useRef<HTMLDivElement | null>(null);

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => null);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  const loadDatabases = useCallback(async (preferId?: string) => {
    try {
      const res = await fetch('/api/ext-db/databases');
      if (!res.ok) return;
      const data = await res.json();
      const list = (data.databases || []) as ExternalAppDatabaseRecord[];
      setDatabases(list);
      const nextId = preferId || selectedDbId || list[0]?.id || '';
      if (nextId && nextId !== selectedDbId) {
        setSelectedDbId(nextId);
      } else if (nextId) {
        await loadSnapshot(nextId);
      }
    } catch {
      // Offline safe
    } finally {
      setLoading(false);
    }
  }, [selectedDbId]);

  const loadSnapshot = useCallback(async (dbId: string) => {
    if (!dbId) return;
    try {
      const [res, brRes] = await Promise.all([
        fetch(`/api/ext-db/databases/${encodeURIComponent(dbId)}/records`),
        fetch(`/api/ext-db/databases/${encodeURIComponent(dbId)}/branches`),
      ]);
      if (!res.ok) return;
      const snap = await res.json();
      setActiveDb(snap.database);
      const nextRecords = (snap.records || []) as ExternalDbRecordItem[];
      setRecords(nextRecords);
      setEdges(snap.edges || []);
      setAccessLogs(snap.accessLogs || []);
      if (brRes.ok) {
        const brData = await brRes.json();
        setBranches((brData.branches || []) as ExternalDbBranchSummary[]);
      }
      setSelectedRecordId((prev) =>
        prev && nextRecords.some((r) => r.id === prev) ? prev : (nextRecords[0]?.id ?? null)
      );
      setIpAllowDraft((snap.database?.ipAllowlist || ['127.0.0.1', '::1']).join(', '));
      setWindowSecDraft(String(snap.database?.requireTimestampWindowSec ?? 300));
      setRateLimitDraft(String(snap.database?.rateLimitPerMinute ?? 120));
    } catch {
      // Offline safe
    }
  }, []);

  useEffect(() => {
    loadDatabases();
  }, []);

  useEffect(() => {
    if (selectedDbId) {
      loadSnapshot(selectedDbId);
      setSelectedRecordId(null);
      setOneTimePrivateKey(null);
      setSelfTestResult(null);
      setActiveSlot('main');
      setTurnScrubberMax(null);
      setRecallResult(null);
      setConsolidationResult(null);
    }
  }, [selectedDbId, loadSnapshot]);

  // Compute turn bounds for the currently selected save slot
  const slotTurnBounds = useMemo(() => {
    const slotRecs = records.filter((r) => (r.saveSlot || 'main') === activeSlot);
    if (slotRecs.length === 0) return { min: 1, max: 50 };
    const turns = slotRecs.map((r) => r.gameTurn || 1);
    return {
      min: Math.min(...turns),
      max: Math.max(...turns),
    };
  }, [records, activeSlot]);

  const activeTurnCeiling = turnScrubberMax ?? slotTurnBounds.max;

  const scopedTimeline = useMemo(
    () => filterGraphByTurnAndBranch(records, edges, activeSlot, turnScrubberMax),
    [records, edges, activeSlot, turnScrubberMax]
  );

  const graphData = useMemo(
    () =>
      buildGraphFromExternalDb(scopedTimeline.records, scopedTimeline.edges, {
        query: searchQuery,
        nodeType: nodeTypeFilter,
      }),
    [scopedTimeline.records, scopedTimeline.edges, searchQuery, nodeTypeFilter]
  );

  const boardColumns = useMemo(
    () =>
      groupExternalDbForBoard(
        graphData.nodes.map((n) => n.record),
        boardGroupBy
      ),
    [graphData.nodes, boardGroupBy]
  );

  const selectedRecord = useMemo(
    () =>
      scopedTimeline.records.find((r) => r.id === selectedRecordId) ||
      scopedTimeline.records[0] ||
      null,
    [scopedTimeline.records, selectedRecordId]
  );

  const selectedRecordEdges = useMemo(() => {
    if (!selectedRecord) return [];
    const byId = new Map(records.map((r) => [r.id, r]));
    return edges
      .filter((e) => e.sourceRecordId === selectedRecord.id || e.targetRecordId === selectedRecord.id)
      .map((e) => ({
        edge: e,
        direction: e.sourceRecordId === selectedRecord.id ? 'out' : 'in',
        peer:
          e.sourceRecordId === selectedRecord.id
            ? byId.get(e.targetRecordId)
            : byId.get(e.sourceRecordId),
      }));
  }, [selectedRecord, edges, records]);

  // Interactive D3 Force-Directed Knowledge Graph
  useEffect(() => {
    if (subView !== 'graph' || !svgRef.current || !graphContainerRef.current) return;
    const svgEl = svgRef.current;
    const width = Math.max(520, graphContainerRef.current.clientWidth || 760);
    const height = 520;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const defs = svg.append('defs');
    defs
      .append('marker')
      .attr('id', 'extdb-arrow')
      .attr('viewBox', '0 -4 8 8')
      .attr('refX', 22)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-4L8,0L0,4')
      .attr('fill', '#9B9A97');

    const rootG = svg.append('g');

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.45, 2.4])
      .on('zoom', (event) => {
        rootG.attr('transform', event.transform.toString());
      });
    svg.call(zoom);

    const nodes: SimNode[] = graphData.nodes.map((n, idx) => ({
      ...n,
      x: width / 2 + Math.cos((idx / Math.max(1, graphData.nodes.length)) * Math.PI * 2) * 140,
      y: height / 2 + Math.sin((idx / Math.max(1, graphData.nodes.length)) * Math.PI * 2) * 120,
    }));
    const links: SimLink[] = graphData.links.map((l) => ({
      id: l.id,
      source: l.source,
      target: l.target,
      relation: l.relation,
      weight: l.weight,
    }));

    const simulation = d3
      .forceSimulation<SimNode>(nodes)
      .alphaDecay(0.08)
      .force(
        'link',
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance(108)
      )
      .force('charge', d3.forceManyBody().strength(-290))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('x', d3.forceX(width / 2).strength(0.1))
      .force('y', d3.forceY(height / 2).strength(0.14))
      .force('collide', d3.forceCollide<SimNode>().radius((d) => d.radius + 24));

    const linkGroup = rootG.append('g').attr('stroke-opacity', 0.65);
    const linkLine = linkGroup
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', '#9B9A97')
      .attr('stroke-width', (d) => Math.max(1.2, d.weight * 2.2))
      .attr('marker-end', 'url(#extdb-arrow)');

    const linkLabel = rootG
      .append('g')
      .selectAll('text')
      .data(links)
      .join('text')
      .text((d) => d.relation)
      .attr('font-size', 10)
      .attr('text-anchor', 'middle')
      .attr('fill', '#787774')
      .style('pointer-events', 'none')
      .style('user-select', 'none');

    const nodeGroup = rootG
      .append('g')
      .selectAll<SVGGElement, SimNode>('g')
      .data(nodes)
      .join('g')
      .attr('data-node-id', (d) => d.id)
      .style('cursor', 'pointer')
      .on('click', (_evt, d) => {
        setSelectedRecordId(d.id);
      })
      .call(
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

    nodeGroup
      .append('circle')
      .attr('class', 'extdb-node-ring')
      .attr('r', (d) => d.radius)
      .attr('fill', (d) => d.color)
      .attr('fill-opacity', 0.16)
      .attr('stroke', (d) => d.color)
      .attr('stroke-width', 1.7);

    nodeGroup
      .append('circle')
      .attr('r', 4.5)
      .attr('fill', (d) => d.color);

    nodeGroup
      .append('text')
      .text((d) => (d.title.length > 26 ? `${d.title.slice(0, 24)}…` : d.title))
      .attr('y', (d) => d.radius + 14)
      .attr('text-anchor', 'middle')
      .attr('font-size', 11.5)
      .attr('font-weight', 500)
      .attr('fill', 'currentColor')
      .style('pointer-events', 'none')
      .style('user-select', 'none');

    const updatePositions = () => {
      for (const n of nodes) {
        n.x = Math.max(76, Math.min(width - 76, n.x ?? width / 2));
        n.y = Math.max(46, Math.min(height - 52, n.y ?? height / 2));
      }

      linkLine
        .attr('x1', (d) => (d.source as SimNode).x || 0)
        .attr('y1', (d) => (d.source as SimNode).y || 0)
        .attr('x2', (d) => (d.target as SimNode).x || 0)
        .attr('y2', (d) => (d.target as SimNode).y || 0);

      linkLabel
        .attr('x', (d) => (((d.source as SimNode).x || 0) + ((d.target as SimNode).x || 0)) / 2)
        .attr('y', (d) => (((d.source as SimNode).y || 0) + ((d.target as SimNode).y || 0)) / 2 - 4);

      nodeGroup.attr('transform', (d) => `translate(${d.x || 0},${d.y || 0})`);
    };

    simulation.on('tick', updatePositions);
    simulation.stop();
    simulation.tick(110);
    updatePositions();

    return () => {
      simulation.stop();
    };
  }, [subView, graphData]);

  // Update selected node highlight ring without restarting simulation
  useEffect(() => {
    if (subView !== 'graph' || !svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll<SVGGElement, SimNode>('g[data-node-id]').each(function (d) {
      if (!d) return;
      const isSelected = d.id === selectedRecordId;
      d3.select(this)
        .select('circle.extdb-node-ring')
        .attr('stroke', isSelected ? '#111827' : d.color)
        .attr('stroke-width', isSelected ? 2.8 : 1.7)
        .attr('fill-opacity', isSelected ? 0.28 : 0.16);
    });
  }, [subView, selectedRecordId, graphData]);

  const handleCreateDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newDbName.trim().length < 2) return;
    setNotice(null);
    const res = await fetch('/api/ext-db/databases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newDbName.trim(),
        appType: newDbType,
        description: newDbDesc.trim(),
        securityMode: newDbSecMode,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice({ kind: 'err', text: data.error || 'Unable to create hosted database.' });
      return;
    }
    setDatabases(data.databases || []);
    setSelectedDbId(data.id);
    setNewDbOpen(false);
    setNewDbName('');
    setNewDbDesc('');
    if (data.initialPrivateKeyPem && data.initialKey) {
      setOneTimePrivateKey({
        keyId: data.initialKey.id,
        label: data.initialKey.label,
        fingerprint: data.initialKey.fingerprint,
        privateKeyPem: data.initialPrivateKeyPem,
      });
      setSubView('security');
    }
    setNotice({ kind: 'ok', text: `Created hosted database "${data.slug}" with an Ed25519 signing keypair.` });
  };

  const handleCreateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDb || !recKey.trim() || !recTitle.trim()) return;
    let parsedPayload: Record<string, unknown> = {};
    try {
      parsedPayload = JSON.parse(recPayloadJson || '{}');
    } catch {
      setNotice({ kind: 'err', text: 'Payload must be valid JSON.' });
      return;
    }
    const res = await fetch(`/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        externalKey: recKey.trim(),
        title: recTitle.trim(),
        saveSlot: activeSlot,
        gameTurn: Math.max(1, Number(recTurn) || slotTurnBounds.max),
        nodeType: recType,
        category: recCategory,
        status: recStatus,
        importance: Math.max(0, Math.min(1, Number(recImportance) || 0.75)),
        tags: [recType, recCategory],
        payload: parsedPayload,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice({ kind: 'err', text: data.error || 'Failed to save encrypted memory.' });
      return;
    }
    if (data.snapshot) {
      setActiveDb(data.snapshot.database);
      setRecords(data.snapshot.records || []);
      setEdges(data.snapshot.edges || []);
      setAccessLogs(data.snapshot.accessLogs || []);
    }
    setNewRecOpen(false);
    setRecKey('');
    setRecTitle('');
    setNotice({ kind: 'ok', text: `Encrypted record saved into save slot "${activeSlot}" (Turn ${recTurn}).` });
  };

  const handleRunHybridRecall = async (overrideQuery?: string) => {
    if (!activeDb) return;
    const q = overrideQuery !== undefined ? overrideQuery : recallQuery;
    setRecallLoading(true);
    try {
      const res = await fetch(`/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/recall`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          saveSlot: activeSlot,
          maxTurn: turnScrubberMax,
          topK: recallTopK,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as ExternalDbRecallResult;
        setRecallResult(data);
      }
    } finally {
      setRecallLoading(false);
    }
  };

  const handleConsolidateMemories = async () => {
    if (!activeDb) return;
    setConsolidating(true);
    try {
      const res = await fetch(
        `/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/consolidate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ saveSlot: activeSlot, importanceCeiling: 0.92 }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'err', text: data.error || 'Memory consolidation failed.' });
        return;
      }
      if (data.result) setConsolidationResult(data.result as ExternalDbConsolidationResult);
      if (data.snapshot) {
        setActiveDb(data.snapshot.database);
        setRecords(data.snapshot.records || []);
        setEdges(data.snapshot.edges || []);
        setAccessLogs(data.snapshot.accessLogs || []);
      }
      setNotice({ kind: 'ok', text: data.result?.message || 'Memory consolidation finished.' });
    } finally {
      setConsolidating(false);
    }
  };

  const handleForkSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDb || !forkSlotName.trim()) return;
    setForking(true);
    try {
      const res = await fetch(
        `/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/branches/fork`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceSlot: activeSlot, targetSlot: forkSlotName.trim() }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'err', text: data.error || 'Unable to fork save slot.' });
        return;
      }
      if (data.snapshot) {
        setActiveDb(data.snapshot.database);
        setRecords(data.snapshot.records || []);
        setEdges(data.snapshot.edges || []);
        setAccessLogs(data.snapshot.accessLogs || []);
      }
      if (data.branches) setBranches(data.branches as ExternalDbBranchSummary[]);
      if (data.forked?.saveSlot) setActiveSlot(data.forked.saveSlot);
      setForkSlotName('');
      setForkOpen(false);
      setNotice({
        kind: 'ok',
        text: `Forked save slot "${activeSlot}" → "${data.forked?.saveSlot}" (${data.forked?.copiedRecords} records, ${data.forked?.copiedEdges} edges).`,
      });
    } finally {
      setForking(false);
    }
  };

  const handleUpdateRecordStatus = async (recordId: string, status: ExternalDbRecordStatus) => {
    if (!activeDb) return;
    const res = await fetch(
      `/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/records/${encodeURIComponent(recordId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) {
        setActiveDb(data.snapshot.database);
        setRecords(data.snapshot.records || []);
        setEdges(data.snapshot.edges || []);
      }
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    if (!activeDb) return;
    const res = await fetch(
      `/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/records/${encodeURIComponent(recordId)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) {
        setActiveDb(data.snapshot.database);
        setRecords(data.snapshot.records || []);
        setEdges(data.snapshot.edges || []);
      }
      if (selectedRecordId === recordId) setSelectedRecordId(null);
    }
  };

  const handleAddEdge = async () => {
    if (!activeDb || !selectedRecord || !edgeTargetId || !edgeRelation.trim()) return;
    const res = await fetch(`/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/edges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceRecordId: selectedRecord.id,
        targetRecordId: edgeTargetId,
        relation: edgeRelation.trim(),
        weight: 0.85,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) {
        setActiveDb(data.snapshot.database);
        setRecords(data.snapshot.records || []);
        setEdges(data.snapshot.edges || []);
      }
      setEdgeTargetId('');
      setNotice({ kind: 'ok', text: `Linked "${selectedRecord.title}" → ${edgeRelation.trim()}.` });
    }
  };

  const handleGenerateKeypair = async () => {
    if (!activeDb) return;
    const res = await fetch(`/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/keys/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: newKeyLabel.trim() || 'game-server-key', scopes: ['read', 'write'] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice({ kind: 'err', text: data.error || 'Unable to generate Ed25519 keypair.' });
      return;
    }
    if (data.snapshot) setActiveDb(data.snapshot.database);
    setOneTimePrivateKey({
      keyId: data.publicKey.id,
      label: data.publicKey.label,
      fingerprint: data.publicKey.fingerprint,
      privateKeyPem: data.privateKeyPem,
    });
    setNotice({ kind: 'ok', text: 'Generated Ed25519 keypair. Save the private key now—Folio only stores the public key.' });
  };

  const handleImportPublicKey = async () => {
    if (!activeDb || !importPubKeyText.trim()) return;
    const res = await fetch(`/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/keys/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: newKeyLabel.trim() || 'imported-ssh-key',
        publicKey: importPubKeyText.trim(),
        scopes: ['read', 'write'],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice({ kind: 'err', text: data.error || 'Invalid ssh-ed25519 or PEM public key.' });
      return;
    }
    if (data.snapshot) setActiveDb(data.snapshot.database);
    setImportPubKeyText('');
    setNotice({ kind: 'ok', text: `Registered Ed25519 public key (${data.publicKey.fingerprint.slice(0, 22)}…).` });
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!activeDb) return;
    const res = await fetch(
      `/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/keys/${encodeURIComponent(keyId)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) setActiveDb(data.snapshot.database);
      setNotice({ kind: 'ok', text: 'Revoked Ed25519 public key immediately.' });
    }
  };

  const handleSaveSecurityPolicy = async (modeOverride?: ExternalDbSecurityMode) => {
    if (!activeDb) return;
    const ipList = ipAllowDraft
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await fetch(`/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/security`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        securityMode: modeOverride ?? activeDb.securityMode,
        ipAllowlist: ipList.length ? ipList : ['127.0.0.1', '::1'],
        requireTimestampWindowSec: Math.max(30, Math.min(3600, Number(windowSecDraft) || 300)),
        rateLimitPerMinute: Math.max(10, Math.min(1200, Number(rateLimitDraft) || 120)),
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) setActiveDb(data.snapshot.database);
      setNotice({ kind: 'ok', text: 'Updated external database security policy.' });
    }
  };

  const handleRunSecuritySelfTest = async () => {
    if (!activeDb) return;
    const res = await fetch(
      `/api/ext-db/databases/${encodeURIComponent(activeDb.id)}/security-self-test`,
      { method: 'POST' }
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.result) {
      setSelfTestResult(data.result);
      if (data.snapshot) setAccessLogs(data.snapshot.accessLogs || []);
      setNotice({ kind: 'ok', text: data.result.summary });
    }
  };

  const handleConvertToFolioPage = () => {
    if (!activeDb) return;
    const converted = convertExternalDbToFolioDatabase(activeDb, records, edges);
    onCreateFolioDatabasePage(converted);
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const snippets = useMemo(
    () =>
      generateExternalDbClientSnippets(
        origin,
        activeDb?.slug || 'elderglen-npc-memory',
        oneTimePrivateKey?.keyId || activeDb?.allowedPublicKeys[0]?.id || '<YOUR_KEY_ID>'
      ),
    [origin, activeDb, oneTimePrivateKey]
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-10 text-sm text-[#787774]">
        Loading hosted external app databases…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-6 py-7" data-testid="external-databases-view">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.07] pb-5 dark:border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
            <Database className="h-3.5 w-3.5 text-[#9065B0]" />
            <span>Hosted External App Databases</span>
            <span aria-hidden="true">·</span>
            <span>AES-256-GCM at rest + Ed25519 SSH Request Signing</span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#37352F] dark:text-white">
            {activeDb ? activeDb.name : 'External App Databases'}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#5A5852] dark:text-[#A5A4A0]">
            {activeDb?.description ||
              'Host encrypted databases for AI games, LLM NPC memories, and external services—then visualize them as a live Knowledge Graph, Kanban Board, or Folio page.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="extdb-convert-page-btn"
            onClick={handleConvertToFolioPage}
            disabled={!activeDb}
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.12] px-3 py-1.5 text-xs font-medium text-[#37352F] transition-colors hover:bg-black/[0.04] disabled:opacity-40 dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            <span>Convert to Folio Page</span>
          </button>
          <button
            type="button"
            data-testid="extdb-new-db-btn"
            onClick={() => setNewDbOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-black dark:bg-white dark:text-[#191919] dark:hover:bg-[#E6E5E1]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Host New App DB</span>
          </button>
        </div>
      </div>

      {/* Database & Save-Slot Switcher + Mode Tabs */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select hosted external database"
            value={selectedDbId}
            onChange={(e) => setSelectedDbId(e.target.value)}
            className="rounded-md border border-black/[0.12] bg-white px-3 py-1.5 text-xs font-medium text-[#37352F] dark:border-white/[0.14] dark:bg-[#232323] dark:text-white"
          >
            {databases.map((db) => (
              <option key={db.id} value={db.id}>
                {db.name} ({db.recordCount} records · {db.edgeCount} edges)
              </option>
            ))}
          </select>

          {/* Save-Slot / World-Branch Switcher */}
          <div className="flex items-center gap-1.5">
            <div className="relative inline-flex items-center">
              <GitBranch className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#787774]" />
              <select
                aria-label="Select save-slot branch"
                data-testid="extdb-slot-select"
                value={activeSlot}
                onChange={(e) => {
                  setActiveSlot(e.target.value);
                  setTurnScrubberMax(null);
                }}
                className="rounded-md border border-black/[0.12] bg-white py-1.5 pr-2.5 pl-7 font-mono text-xs font-medium text-[#37352F] dark:border-white/[0.14] dark:bg-[#232323] dark:text-white"
              >
                {(branches.length > 0
                  ? branches
                  : [{ saveSlot: 'main', recordCount: records.length, edgeCount: edges.length, maxTurn: slotTurnBounds.max, latestUpdatedAt: null }]
                ).map((b) => (
                  <option key={b.saveSlot} value={b.saveSlot}>
                    slot: {b.saveSlot} ({b.recordCount})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              data-testid="extdb-fork-slot-btn"
              onClick={() => setForkOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:bg-[#232323] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              title="Fork current save slot into an isolated alternate timeline"
            >
              <GitBranch className="h-3 w-3" />
              <span>Fork Slot</span>
            </button>
          </div>
        </div>

        {/* Segmented View Mode Control */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-black/[0.04] p-1 dark:bg-white/[0.06]">
          {(
            [
              { id: 'graph', label: 'Knowledge Graph', icon: Network },
              { id: 'board', label: 'Board View', icon: LayoutGrid },
              { id: 'table', label: 'Table', icon: Table2 },
              { id: 'recall', label: 'Recall & Decay', icon: Sparkles },
              { id: 'security', label: 'SSH Security & SDK', icon: Shield },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`extdb-tab-${item.id}`}
                onClick={() => {
                  setSubView(item.id);
                  if (item.id === 'recall' && !recallResult) {
                    void handleRunHybridRecall();
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                    : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Save-Slot Fork Bar */}
      {forkOpen && (
        <form
          onSubmit={handleForkSaveSlot}
          className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] px-3.5 py-2.5 text-xs dark:border-white/[0.09] dark:bg-[#222222]"
          data-testid="extdb-fork-form"
        >
          <GitBranch className="h-3.5 w-3.5 text-[#2383E2]" />
          <span className="font-medium text-[#37352F] dark:text-white">
            Fork <code className="font-mono">{activeSlot}</code> →
          </span>
          <input
            type="text"
            required
            value={forkSlotName}
            onChange={(e) => setForkSlotName(e.target.value)}
            placeholder="e.g. slot-2-heist"
            data-testid="extdb-fork-input"
            className="w-48 rounded-md border border-black/[0.12] bg-white px-2.5 py-1 font-mono text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
          />
          <button
            type="submit"
            disabled={forking}
            className="rounded-md bg-[#2383E2] px-3 py-1 text-xs font-medium text-white hover:bg-[#1a6ec4] disabled:opacity-60"
          >
            {forking ? 'Forking…' : 'Create Isolated Save Slot'}
          </button>
          <button
            type="button"
            onClick={() => setForkOpen(false)}
            className="text-[#787774] hover:text-[#37352F] dark:hover:text-white"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Status Notice */}
      {notice && (
        <div className="mt-3 flex items-center justify-between rounded-lg border border-black/[0.08] bg-[#FBFBFA] px-3.5 py-2 text-xs dark:border-white/[0.09] dark:bg-[#232323]">
          <span className={notice.kind === 'err' ? 'text-red-600 dark:text-red-400' : 'text-[#37352F] dark:text-[#E6E5E1]'}>
            {notice.text}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#787774] hover:text-[#37352F] dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar (for Graph, Board, Table) */}
      {subView !== 'security' && subView !== 'recall' && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#787774]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter NPCs, memories, quests, tags..."
                className="w-64 rounded-md border border-black/[0.1] bg-white py-1.5 pr-3 pl-8 text-xs text-[#37352F] placeholder:text-[#9B9A97] focus:border-[#2383E2] focus:outline-none dark:border-white/[0.12] dark:bg-[#232323] dark:text-white"
              />
            </div>

            <select
              aria-label="Filter by node type"
              value={nodeTypeFilter}
              onChange={(e) => setNodeTypeFilter(e.target.value)}
              className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs text-[#37352F] dark:border-white/[0.12] dark:bg-[#232323] dark:text-white"
            >
              <option value="all">All node types</option>
              {Object.entries(NODE_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            {subView === 'board' && (
              <select
                aria-label="Group board columns by"
                value={boardGroupBy}
                onChange={(e) => setBoardGroupBy(e.target.value as 'status' | 'category' | 'nodeType')}
                className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs text-[#37352F] dark:border-white/[0.12] dark:bg-[#232323] dark:text-white"
              >
                <option value="status">Group by Status</option>
                <option value="category">Group by Memory Category</option>
                <option value="nodeType">Group by Entity Type</option>
              </select>
            )}
          </div>

          <button
            type="button"
            data-testid="extdb-add-record-btn"
            onClick={() => setNewRecOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.12] px-3 py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Memory Record</span>
          </button>
        </div>
      )}

      {/* VIEW 1: INTERACTIVE D3 KNOWLEDGE GRAPH + TIME-TRAVEL TURN SCRUBBER */}
      {subView === 'graph' && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-8">
            {/* Graph Time-Travel Scrubber */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-white px-4 py-2.5 text-xs dark:border-white/[0.09] dark:bg-[#202020]"
              data-testid="extdb-turn-scrubber"
            >
              <div className="flex items-center gap-2 font-medium text-[#37352F] dark:text-white">
                <Clock className="h-3.5 w-3.5 text-[#2383E2]" />
                <span>Graph Time-Travel</span>
                <span className="font-mono text-[11px] tabular-nums text-[#2383E2]">
                  Turn ≤ {activeTurnCeiling} / {slotTurnBounds.max}
                </span>
              </div>

              <div className="flex flex-1 items-center gap-2.5 min-w-[200px]">
                <span className="font-mono text-[10px] tabular-nums text-[#787774]">
                  T{slotTurnBounds.min}
                </span>
                <input
                  type="range"
                  min={slotTurnBounds.min}
                  max={Math.max(slotTurnBounds.min + 1, slotTurnBounds.max)}
                  value={activeTurnCeiling}
                  onChange={(e) => setTurnScrubberMax(Number(e.target.value))}
                  aria-label="Replay knowledge graph up to game turn"
                  data-testid="extdb-turn-slider"
                  className="h-1.5 flex-1 cursor-pointer accent-[#2383E2]"
                />
                <span className="font-mono text-[10px] tabular-nums text-[#787774]">
                  T{slotTurnBounds.max}
                </span>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] tabular-nums text-[#787774]">
                <span>
                  {graphData.nodes.length} nodes · {graphData.links.length} edges
                </span>
                {turnScrubberMax !== null && turnScrubberMax < slotTurnBounds.max && (
                  <button
                    type="button"
                    onClick={() => setTurnScrubberMax(null)}
                    className="ml-1 font-medium text-[#2383E2] hover:underline"
                  >
                    Latest
                  </button>
                )}
              </div>
            </div>

            <div
              ref={graphContainerRef}
              className="relative overflow-hidden rounded-xl border border-black/[0.08] bg-[#FBFBFA] text-[#37352F] dark:border-white/[0.09] dark:bg-[#1B1B1B] dark:text-[#E6E5E1]"
            >
              {/* Subtle Legend Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-white/80 px-4 py-2 text-[11px] text-[#5A5852] dark:border-white/[0.07] dark:bg-[#202020]/90 dark:text-[#A5A4A0]">
                <div className="flex flex-wrap items-center gap-3">
                  {(['character', 'memory', 'location', 'quest', 'faction', 'fact'] as ExternalDbNodeType[]).map(
                    (nt) => (
                      <span key={nt} className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: NODE_TYPE_COLORS[nt] }}
                        />
                        <span>{NODE_TYPE_LABELS[nt]}</span>
                      </span>
                    )
                  )}
                </div>
                <span className="text-[11px] text-[#787774]">Drag nodes · Scroll to zoom · Click to inspect</span>
              </div>

              <svg
                ref={svgRef}
                className="block h-[520px] w-full"
                aria-label="Interactive Knowledge Graph of external database records"
              />
            </div>
          </div>

          {/* Right Inspector Drawer */}
          <div className="lg:col-span-4">
            <div className="flex h-full flex-col rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
              {selectedRecord ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-medium text-[#787774] dark:text-[#9B9A97]">
                        {NODE_TYPE_LABELS[selectedRecord.nodeType]} · {CATEGORY_LABELS[selectedRecord.category]}
                      </div>
                      <h3 className="mt-0.5 text-sm font-semibold text-[#37352F] dark:text-white">
                        {selectedRecord.title}
                      </h3>
                      <div className="mt-0.5 font-mono text-[11px] text-[#787774]">
                        {selectedRecord.externalKey} · Turn {selectedRecord.gameTurn} · slot {selectedRecord.saveSlot} · imp {selectedRecord.importance.toFixed(2)}
                      </div>
                      {selectedRecord.promptInjectionFlags && selectedRecord.promptInjectionFlags.length > 0 && (
                        <div className="mt-2 rounded-md border border-rose-500/40 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>Prompt-Injection Guard Flagged</span>
                          </div>
                          <div className="mt-0.5">{selectedRecord.promptInjectionFlags[0]}</div>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteRecord(selectedRecord.id)}
                      aria-label="Delete record"
                      className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Status selector */}
                  <div className="mt-3 flex items-center gap-2">
                    <span className="text-xs text-[#787774]">Status:</span>
                    <select
                      value={selectedRecord.status}
                      onChange={(e) =>
                        handleUpdateRecordStatus(selectedRecord.id, e.target.value as ExternalDbRecordStatus)
                      }
                      className="rounded border border-black/[0.1] bg-white px-2 py-1 text-xs text-[#37352F] dark:border-white/[0.12] dark:bg-[#2A2A2A] dark:text-white"
                    >
                      {Object.entries(STATUS_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Decrypted JSON Memory Payload */}
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-[11px] font-medium text-[#787774]">
                      <span>Decrypted Memory Payload (AES-256-GCM at rest)</span>
                      <Lock className="h-3 w-3 text-[#0F7B6C]" />
                    </div>
                    <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-2.5 font-mono text-[11px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#171717] dark:text-[#D5D4D0]">
                      {JSON.stringify(selectedRecord.payload, null, 2)}
                    </pre>
                  </div>

                  {/* Connected Relationships */}
                  <div className="mt-4 flex-1">
                    <div className="text-[11px] font-medium text-[#787774]">
                      Semantic Edges ({selectedRecordEdges.length})
                    </div>
                    <div className="mt-1.5 space-y-1.5">
                      {selectedRecordEdges.length === 0 ? (
                        <p className="text-xs text-[#787774]">No linked nodes yet.</p>
                      ) : (
                        selectedRecordEdges.map(({ edge, direction, peer }) => (
                          <button
                            key={edge.id}
                            type="button"
                            onClick={() => peer && setSelectedRecordId(peer.id)}
                            className="flex w-full items-center justify-between rounded-md border border-black/[0.07] px-2.5 py-1.5 text-left text-xs hover:bg-black/[0.03] dark:border-white/[0.08] dark:hover:bg-white/[0.04]"
                          >
                            <span className="truncate text-[#37352F] dark:text-[#E6E5E1]">
                              {direction === 'out'
                                ? `${edge.relation} → ${peer?.title || 'Unknown'}`
                                : `${peer?.title || 'Unknown'} → ${edge.relation}`}
                            </span>
                            <span className="ml-2 shrink-0 font-mono text-[10px] text-[#787774] tabular-nums">
                              {edge.weight.toFixed(2)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>

                    {/* Link new edge */}
                    <div className="mt-3 space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                      <div className="text-[11px] font-medium text-[#787774]">Link to another record</div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={edgeRelation}
                          onChange={(e) => setEdgeRelation(e.target.value)}
                          placeholder="relation (e.g. distrusts)"
                          className="w-28 rounded border border-black/[0.1] bg-white px-2 py-1 text-xs dark:border-white/[0.12] dark:bg-[#2A2A2A] dark:text-white"
                        />
                        <select
                          value={edgeTargetId}
                          onChange={(e) => setEdgeTargetId(e.target.value)}
                          className="min-w-0 flex-1 rounded border border-black/[0.1] bg-white px-2 py-1 text-xs dark:border-white/[0.12] dark:bg-[#2A2A2A] dark:text-white"
                        >
                          <option value="">Select target node…</option>
                          {records
                            .filter((r) => r.id !== selectedRecord.id)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.title}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleAddEdge}
                          disabled={!edgeTargetId}
                          className="inline-flex items-center rounded bg-[#37352F] px-2.5 py-1 text-xs text-white disabled:opacity-40 dark:bg-white dark:text-[#191919]"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                  <Network className="h-8 w-8 text-[#9B9A97] opacity-60" />
                  <div className="mt-2.5 text-sm font-medium text-[#37352F] dark:text-white">
                    Select any node in the graph
                  </div>
                  <p className="mt-1 max-w-xs text-xs text-[#787774] dark:text-[#9B9A97]">
                    Click an NPC, memory, location, quest, or faction node to inspect its decrypted AES-256-GCM JSON payload and semantic edges.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: KANBAN BOARD VIEW */}
      {subView === 'board' && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="extdb-board-view">
          {boardColumns.map((col) => (
            <div
              key={col.key}
              className="flex flex-col rounded-xl border border-black/[0.08] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#1C1C1C]"
            >
              <div className="flex items-center justify-between pb-2.5 text-xs font-semibold text-[#37352F] dark:text-white">
                <span>{col.label}</span>
                <span className="font-mono text-[11px] font-normal text-[#787774] tabular-nums">
                  {col.records.length}
                </span>
              </div>
              <div className="space-y-2">
                {col.records.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-black/[0.08] p-3 text-center text-xs text-[#9B9A97] dark:border-white/[0.08]">
                    No records
                  </div>
                ) : (
                  col.records.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-lg border border-black/[0.08] bg-white p-3 transition-colors hover:border-black/[0.18] dark:border-white/[0.09] dark:bg-[#242424]"
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#787774]">
                        <span>{NODE_TYPE_LABELS[rec.nodeType]}</span>
                        <span className="font-mono tabular-nums">{rec.importance.toFixed(2)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRecordId(rec.id);
                          setSubView('graph');
                        }}
                        className="mt-1 block text-left text-[13px] font-medium text-[#37352F] hover:text-[#2383E2] dark:text-white"
                      >
                        {rec.title}
                      </button>
                      <p className="mt-1 line-clamp-2 text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                        {rec.payloadPreview}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2 dark:border-white/[0.06]">
                        <span
                          title={rec.externalKey}
                          className="min-w-0 flex-1 truncate font-mono text-[10px] text-[#787774]"
                        >
                          {rec.externalKey}
                        </span>
                        <select
                          aria-label={`Change status for ${rec.title}`}
                          value={rec.status}
                          onChange={(e) =>
                            handleUpdateRecordStatus(rec.id, e.target.value as ExternalDbRecordStatus)
                          }
                          className="max-w-[104px] shrink-0 rounded border border-black/[0.08] bg-transparent px-1.5 py-0.5 text-[11px] text-[#5A5852] dark:border-white/[0.1] dark:text-[#B4B3AF]"
                        >
                          {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* VIEW 3: STRUCTURED TABLE VIEW */}
      {subView === 'table' && (
        <div className="mt-4 overflow-x-auto rounded-xl border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#202020]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-black/[0.07] bg-[#FBFBFA] text-[#787774] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#9B9A97]">
                <th className="px-3.5 py-2.5 font-medium">Title / External Key</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 font-medium">Category</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 text-right font-medium">Importance</th>
                <th className="px-3 py-2.5 font-medium">Summary</th>
                <th className="px-3 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {graphData.nodes.map(({ record }) => (
                <tr key={record.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                  <td className="px-3.5 py-2.5">
                    <div className="font-medium text-[#37352F] dark:text-white">{record.title}</div>
                    <div className="font-mono text-[11px] text-[#787774]">{record.externalKey}</div>
                  </td>
                  <td className="px-3 py-2.5 text-[#5A5852] dark:text-[#B4B3AF]">
                    {NODE_TYPE_LABELS[record.nodeType]}
                  </td>
                  <td className="px-3 py-2.5 text-[#5A5852] dark:text-[#B4B3AF]">
                    {CATEGORY_LABELS[record.category]}
                  </td>
                  <td className="px-3 py-2.5 text-[#5A5852] dark:text-[#B4B3AF]">
                    {STATUS_LABELS[record.status]}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#37352F] dark:text-white">
                    {record.importance.toFixed(2)}
                  </td>
                  <td className="max-w-xs truncate px-3 py-2.5 text-[#5A5852] dark:text-[#A5A4A0]">
                    {record.payloadPreview}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRecordId(record.id);
                        setSubView('graph');
                      }}
                      className="text-xs font-medium text-[#2383E2] hover:underline"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 3B: HYBRID SEMANTIC + GRAPH RECALL & MEMORY DECAY CONSOLIDATION */}
      {subView === 'recall' && activeDb && (
        <div className="mt-4 space-y-4" data-testid="extdb-recall-view">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Hybrid Recall Simulator */}
            <div className="space-y-4 rounded-xl border border-black/[0.08] bg-white p-5 lg:col-span-8 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                    <Sparkles className="h-4 w-4 text-[#2383E2]" />
                    <span>Hybrid Semantic + Graph Recall Endpoint</span>
                  </div>
                  <p className="mt-0.5 text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                    Ranks decrypted memories in save slot <code className="font-mono">{activeSlot}</code> using TF-IDF semantic overlap + importance + recency + 1-hop knowledge-graph neighbor boost, then wraps results in prompt-injection-safe XML tags.
                  </p>
                </div>
                <span className="font-mono text-[11px] text-[#787774]">
                  POST /api/ext-db/v1/{activeDb.slug}/recall
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={recallQuery}
                  onChange={(e) => setRecallQuery(e.target.value)}
                  placeholder="Query NPC memories, e.g. moonstone vial betrayal lyra"
                  data-testid="extdb-recall-input"
                  className="min-w-[240px] flex-1 rounded-md border border-black/[0.12] bg-[#FBFBFA] px-3 py-2 text-xs text-[#37352F] focus:border-[#2383E2] focus:outline-none dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                />
                <select
                  value={recallTopK}
                  onChange={(e) => setRecallTopK(Number(e.target.value))}
                  className="rounded-md border border-black/[0.12] bg-white px-2.5 py-2 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                >
                  <option value={3}>Top 3</option>
                  <option value={5}>Top 5</option>
                  <option value={8}>Top 8</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleRunHybridRecall()}
                  disabled={recallLoading}
                  data-testid="extdb-recall-run-btn"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1a6ec4] disabled:opacity-60"
                >
                  {recallLoading ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  Run Hybrid Recall
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[#787774]">Quick queries:</span>
                {[
                  'moonstone vial betrayal lyra',
                  'elder vane iron compass secret pact',
                  'dockside patrol harbor guard rumor',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setRecallQuery(preset);
                      void handleRunHybridRecall(preset);
                    }}
                    className="rounded border border-black/[0.08] bg-[#FBFBFA] px-2 py-0.5 text-[#5A5852] hover:text-[#37352F] dark:border-white/[0.1] dark:bg-[#191919] dark:text-[#A5A4A0]"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              {recallResult && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-medium text-[#787774]">
                      <span>
                        Top {recallResult.hits.length} Ranked Memories (out of {recallResult.totalCandidates} active candidates)
                      </span>
                      <span>
                        Prompt-Injection Flags:{' '}
                        <strong
                          className={
                            recallResult.flaggedInjectionCount > 0
                              ? 'text-rose-600'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {recallResult.flaggedInjectionCount}
                        </strong>
                      </span>
                    </div>

                    {recallResult.hits.map((hit, idx) => (
                      <div
                        key={hit.record.id}
                        className="rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#191919]"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] font-semibold text-[#2383E2]">
                                #{idx + 1}
                              </span>
                              <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                                {hit.record.title}
                              </span>
                              <span className="font-mono text-[10px] text-[#787774]">
                                Turn {hit.record.gameTurn}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                              {hit.record.payloadPreview}
                            </p>
                            {hit.connectedVia.length > 0 && (
                              <div className="mt-1 font-mono text-[10.5px] text-emerald-700 dark:text-emerald-400">
                                1-Hop Graph Boost: {hit.connectedVia.join(' · ')}
                              </div>
                            )}
                          </div>

                          <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                            <div className="font-bold text-[#37352F] dark:text-white">
                              Score {hit.totalScore.toFixed(2)}
                            </div>
                            <div className="text-[10px] text-[#787774]">
                              sem {hit.semanticScore.toFixed(2)} · imp {hit.importanceScore.toFixed(2)} · graph +{hit.graphBoost.toFixed(2)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Safe XML Context Block for Game Prompts */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#787774]">
                        Prompt-Injection-Safe XML Memory Context Block
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText('recall-xml', recallResult.safePromptBlock)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2383E2] hover:underline"
                      >
                        {copiedId === 'recall-xml' ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedId === 'recall-xml' ? 'Copied XML' : 'Copy Safe Prompt Block'}
                      </button>
                    </div>
                    <pre
                      data-testid="extdb-recall-xml"
                      className="max-h-52 overflow-auto rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-3 font-mono text-[11px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#151515] dark:text-[#D5D4D0]"
                    >
                      {recallResult.safePromptBlock}
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {/* Memory Decay & Consolidation Engine */}
            <div className="space-y-4 lg:col-span-4">
              <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                  <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>Memory Decay &amp; Consolidation</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                  Prevents context bloat in long-running AI RPGs by merging older active episodic memories in <code className="font-mono">{activeSlot}</code> into a single compact semantic digest linked back to source records. Pinned lore &amp; characters are never pruned.
                </p>

                <div className="mt-4 grid grid-cols-2 gap-2.5 text-center">
                  <div className="rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                    <div className="text-[10.5px] text-[#787774]">Active Episodic</div>
                    <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#37352F] dark:text-white">
                      {
                        scopedTimeline.records.filter(
                          (r) =>
                            r.status === 'active' &&
                            (r.category === 'episodic' || r.nodeType === 'memory')
                        ).length
                      }
                    </div>
                  </div>
                  <div className="rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]">
                    <div className="text-[10.5px] text-[#787774]">Pinned Protected</div>
                    <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {scopedTimeline.records.filter((r) => r.status === 'pinned').length}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleConsolidateMemories()}
                  disabled={consolidating}
                  data-testid="extdb-consolidate-btn"
                  className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-md bg-[#37352F] px-3 py-2 text-xs font-medium text-white hover:bg-black disabled:opacity-60 dark:bg-white dark:text-[#191919] dark:hover:bg-[#E6E5E1]"
                >
                  {consolidating ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Layers className="h-3.5 w-3.5" />
                  )}
                  Consolidate Episodic Memories
                </button>

                {consolidationResult && (
                  <div className="mt-3 rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-3 text-xs text-[#37352F] dark:border-white/[0.08] dark:bg-[#191919] dark:text-[#E6E5E1]">
                    <div className="font-medium">{consolidationResult.message}</div>
                    {consolidationResult.supersededKeys.length > 0 && (
                      <div className="mt-1 font-mono text-[10.5px] text-[#787774]">
                        Merged keys: {consolidationResult.supersededKeys.join(', ')}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Prompt-Injection Guard &amp; Size Cap</span>
                </div>
                <ul className="mt-2 space-y-1.5 text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                  <li>• Every memory write is capped at <strong>64 KB</strong> to prevent storage floods.</li>
                  <li>• Incoming text is scanned for system-override and delimiter-escape attempts.</li>
                  <li>• Recall output escapes angle brackets and wraps facts in <code className="font-mono">&lt;untrusted_memory_fact&gt;</code> tags.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 4: SSH ED25519 CRYPTOGRAPHIC SECURITY & SDK */}
      {subView === 'security' && activeDb && (
        <div className="mt-4 space-y-5" data-testid="extdb-security-view">
          {/* One-Time Private Key Banner */}
          {oneTimePrivateKey && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-50/70 p-4 dark:bg-amber-950/25">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-amber-900 dark:text-amber-300">
                    One-Time Ed25519 Private Key — Save Now (Never Stored on Server)
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-amber-800/80 dark:text-amber-200/80">
                    Key ID: {oneTimePrivateKey.keyId} · Fingerprint: {oneTimePrivateKey.fingerprint}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('privkey', oneTimePrivateKey.privateKeyPem)}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-950"
                >
                  {copiedId === 'privkey' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedId === 'privkey' ? 'Copied PEM' : 'Copy Private PEM'}</span>
                </button>
              </div>
              <pre className="mt-2.5 overflow-x-auto rounded-lg bg-white/90 p-2.5 font-mono text-[11px] text-[#37352F] dark:bg-[#171717] dark:text-[#E6E5E1]">
                {oneTimePrivateKey.privateKeyPem}
              </pre>
            </div>
          )}

          {/* Top Grid: Policy + Ed25519 Keys */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Defense-in-Depth Transport & Policy */}
            <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                <ShieldCheck className="h-4 w-4 text-[#0F7B6C]" />
                <span>Multi-Layer Access Policy</span>
              </div>
              <p className="mt-1 text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                Stronger than static API keys: every external game request is verified by asymmetric Ed25519 signature, anti-replay timestamp + nonce, IP allowlist, and per-DB rate cap.
              </p>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    Authentication & Transport Mode
                  </label>
                  <select
                    value={activeDb.securityMode}
                    onChange={(e) => handleSaveSecurityPolicy(e.target.value as ExternalDbSecurityMode)}
                    className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                  >
                    <option value="ed25519_ssh_sig">Ed25519 SSH Public-Key Signing + Nonce Anti-Replay (Recommended)</option>
                    <option value="ssh_tunnel_only">SSH Local Tunnel Only (127.0.0.1 Loopback + Ed25519)</option>
                    <option value="hmac_sha256_timestamp">Signed Timestamp + Nonce Strict Mode</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                    IP / CIDR Allowlist (comma-separated; use 127.0.0.1, ::1 for SSH tunnel)
                  </label>
                  <input
                    type="text"
                    value={ipAllowDraft}
                    onChange={(e) => setIpAllowDraft(e.target.value)}
                    className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 font-mono text-xs text-[#37352F] dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      Anti-Replay Window (sec)
                    </label>
                    <input
                      type="number"
                      min={30}
                      max={3600}
                      value={windowSecDraft}
                      onChange={(e) => setWindowSecDraft(e.target.value)}
                      className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                      Rate Limit (req / min)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={1200}
                      value={rateLimitDraft}
                      onChange={(e) => setRateLimitDraft(e.target.value)}
                      className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleSaveSecurityPolicy()}
                    className="rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-black dark:bg-white dark:text-[#191919]"
                  >
                    Save Policy
                  </button>
                  <button
                    type="button"
                    data-testid="extdb-security-selftest-btn"
                    onClick={handleRunSecuritySelfTest}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.12] px-3 py-1.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.14] dark:text-[#E6E5E1]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Run Live Ed25519 &amp; Anti-Replay Test</span>
                  </button>
                </div>

                {selfTestResult && (
                  <div className="rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3 text-xs dark:border-white/[0.08] dark:bg-[#181818]">
                    <div className="font-medium text-[#37352F] dark:text-white">{selfTestResult.summary}</div>
                    <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-[#5A5852] dark:text-[#A5A4A0]">
                      <span>Valid Ed25519 write: {selfTestResult.signedRequestPassed ? '200 OK' : 'FAIL'}</span>
                      <span>·</span>
                      <span>Tampered body: {selfTestResult.tamperedRequestBlocked ? '401 Blocked' : 'FAIL'}</span>
                      <span>·</span>
                      <span>Nonce replay: {selfTestResult.replayRequestBlocked ? '401 Blocked' : 'FAIL'}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Registered Ed25519 SSH Public Keys */}
            <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                <KeyRound className="h-4 w-4 text-[#2383E2]" />
                <span>Authorized SSH Ed25519 Public Keys ({activeDb.allowedPublicKeys.length})</span>
              </div>
              <p className="mt-1 text-xs text-[#5A5852] dark:text-[#A5A4A0]">
                Folio stores only your public keys and fingerprints. Generate a fresh keypair or paste an existing <code className="font-mono">~/.ssh/id_ed25519.pub</code> key.
              </p>

              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={newKeyLabel}
                  onChange={(e) => setNewKeyLabel(e.target.value)}
                  placeholder="Key label (e.g. game-server-prod)"
                  className="min-w-0 flex-1 rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                />
                <button
                  type="button"
                  data-testid="extdb-generate-key-btn"
                  onClick={handleGenerateKeypair}
                  className="rounded-md bg-[#2383E2] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1B6EC2] whitespace-nowrap"
                >
                  Generate Keypair
                </button>
              </div>

              <div className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={importPubKeyText}
                  onChange={(e) => setImportPubKeyText(e.target.value)}
                  placeholder="Or paste ssh-ed25519 AAAA... public key"
                  className="min-w-0 flex-1 rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 font-mono text-[11px] dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleImportPublicKey}
                  disabled={!importPubKeyText.trim()}
                  className="rounded-md border border-black/[0.12] px-2.5 py-1.5 text-xs font-medium text-[#37352F] disabled:opacity-40 dark:border-white/[0.14] dark:text-[#E6E5E1]"
                >
                  Import
                </button>
              </div>

              <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
                {activeDb.allowedPublicKeys.map((k) => (
                  <div
                    key={k.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#37352F] dark:text-white">
                        {k.label} <span className="font-mono text-[11px] text-[#787774]">· {k.id}</span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#787774]">
                        {k.fingerprint}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#787774]">
                        Scopes: {k.scopes.join(', ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevokeKey(k.id)}
                      className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                      aria-label={`Revoke ${k.label}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* SDK & Transport Snippets */}
          <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                <Terminal className="h-4 w-4 text-[#D9730D]" />
                <span>Connect Your External Game / App (SSH Tunnel, mTLS &amp; Signed SDKs)</span>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-black/[0.04] p-1 dark:bg-white/[0.06]">
                {(
                  [
                    { id: 'ssh', label: 'SSH Tunnel' },
                    { id: 'ts', label: 'TypeScript SDK' },
                    { id: 'py', label: 'Python SDK' },
                    { id: 'mtls', label: 'mTLS Nginx' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSdkTab(t.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      sdkTab === t.id
                        ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                        : 'text-[#5A5852] dark:text-[#A5A4A0]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative mt-3">
              <button
                type="button"
                onClick={() =>
                  copyText(
                    `sdk_${sdkTab}`,
                    sdkTab === 'ssh'
                      ? snippets.sshTunnelCommand
                      : sdkTab === 'ts'
                        ? snippets.typescriptSdk
                        : sdkTab === 'py'
                          ? snippets.pythonSdk
                          : snippets.mtlsNginxSnippet
                  )
                }
                className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded border border-white/15 bg-black/50 px-2 py-1 text-[11px] text-white hover:bg-black/75"
              >
                {copiedId === `sdk_${sdkTab}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copiedId === `sdk_${sdkTab}` ? 'Copied' : 'Copy'}</span>
              </button>
              <pre className="max-h-72 overflow-auto rounded-lg bg-[#191919] p-3.5 font-mono text-[11.5px] leading-relaxed text-[#E6E5E1]">
                {sdkTab === 'ssh'
                  ? snippets.sshTunnelCommand
                  : sdkTab === 'ts'
                    ? snippets.typescriptSdk
                    : sdkTab === 'py'
                      ? snippets.pythonSdk
                      : snippets.mtlsNginxSnippet}
              </pre>
            </div>
          </div>

          {/* Access Audit Log */}
          <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="text-sm font-semibold text-[#37352F] dark:text-white">
              Recent Cryptographic Access Audit Log ({accessLogs.length})
            </div>
            <div className="mt-2.5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-black/[0.07] text-[#787774] dark:border-white/[0.08]">
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Method / Path</th>
                    <th className="py-2 pr-3 font-medium">Key Label</th>
                    <th className="py-2 pr-3 font-medium">Client IP</th>
                    <th className="py-2 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                  {accessLogs.slice(0, 12).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3 font-mono tabular-nums">
                        <span
                          className={
                            log.statusCode >= 400
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : 'font-semibold text-emerald-600 dark:text-emerald-400'
                          }
                        >
                          {log.statusCode}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#37352F] dark:text-[#E6E5E1]">
                        {log.method} {log.path}
                      </td>
                      <td className="py-2 pr-3 text-[#5A5852] dark:text-[#B4B3AF]">{log.keyLabel}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#787774]">{log.clientIp}</td>
                      <td className="py-2 text-[#5A5852] dark:text-[#A5A4A0]">{log.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Host New External App Database */}
      {newDbOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleCreateDatabase}
            className="w-full max-w-md rounded-xl border border-black/[0.1] bg-white p-5 shadow-xl dark:border-white/[0.12] dark:bg-[#1F1F1F]"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                Host New External Application Database
              </h3>
              <button type="button" onClick={() => setNewDbOpen(false)} className="text-[#787774]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Database Name
                </label>
                <input
                  type="text"
                  required
                  value={newDbName}
                  onChange={(e) => setNewDbName(e.target.value)}
                  placeholder="e.g. Starfall AI Game — NPC Memory Vault"
                  className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-3 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Workload Type
                </label>
                <select
                  value={newDbType}
                  onChange={(e) => setNewDbType(e.target.value as ExternalDbAppType)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-3 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                >
                  <option value="ai_game_memory">AI Game LLM Memory Vault</option>
                  <option value="agent_state">Autonomous Agent State Graph</option>
                  <option value="telemetry">App Telemetry &amp; Event Store</option>
                  <option value="custom">Custom External App Database</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Security Layer
                </label>
                <select
                  value={newDbSecMode}
                  onChange={(e) => setNewDbSecMode(e.target.value as ExternalDbSecurityMode)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-3 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                >
                  <option value="ed25519_ssh_sig">Ed25519 SSH Public-Key Signing (Recommended)</option>
                  <option value="ssh_tunnel_only">SSH Tunnel Only (127.0.0.1 + Ed25519)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newDbDesc}
                  onChange={(e) => setNewDbDesc(e.target.value)}
                  placeholder="What memories or entities will your external app store here?"
                  className="mt-1 w-full rounded-md border border-black/[0.12] bg-white px-3 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A] dark:text-white"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewDbOpen(false)}
                className="rounded-md border border-black/[0.1] px-3 py-1.5 text-xs text-[#5A5852]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#37352F] px-3.5 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-[#191919]"
              >
                Create &amp; Generate Ed25519 Key
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Encrypted Memory Record */}
      {newRecOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleCreateRecord}
            className="w-full max-w-lg rounded-xl border border-black/[0.1] bg-white p-5 shadow-xl dark:border-white/[0.12] dark:bg-[#1F1F1F]"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                Add Encrypted Memory Record
              </h3>
              <button type="button" onClick={() => setNewRecOpen(false)} className="text-[#787774]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium">External Key</label>
                <input
                  type="text"
                  required
                  value={recKey}
                  onChange={(e) => setRecKey(e.target.value)}
                  placeholder="mem_turn_50_alliance"
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium">Title</label>
                <input
                  type="text"
                  required
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  placeholder="Player formed pact with Quartermaster"
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium">Node Type</label>
                <select
                  value={recType}
                  onChange={(e) => setRecType(e.target.value as ExternalDbNodeType)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                >
                  {Object.entries(NODE_TYPE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium">Category</label>
                <select
                  value={recCategory}
                  onChange={(e) => setRecCategory(e.target.value as ExternalDbCategory)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium">Status</label>
                <select
                  value={recStatus}
                  onChange={(e) => setRecStatus(e.target.value as ExternalDbRecordStatus)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                >
                  {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium">Importance (0.0 – 1.0)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="1"
                  value={recImportance}
                  onChange={(e) => setRecImportance(e.target.value)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium">Game Turn (for Time-Travel)</label>
                <input
                  type="number"
                  min="1"
                  value={recTurn}
                  onChange={(e) => setRecTurn(e.target.value)}
                  className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium">Target Save Slot</label>
                <input
                  type="text"
                  readOnly
                  value={activeSlot}
                  className="mt-1 w-full rounded-md border border-black/[0.08] bg-[#FBFBFA] px-2.5 py-1.5 font-mono text-xs text-[#787774] dark:border-white/[0.1] dark:bg-[#1A1A1A]"
                />
              </div>
            </div>
            <div className="mt-3">
              <label className="block text-xs font-medium">JSON Memory Payload (encrypted with AES-256-GCM)</label>
              <textarea
                rows={4}
                value={recPayloadJson}
                onChange={(e) => setRecPayloadJson(e.target.value)}
                className="mt-1 w-full rounded-md border border-black/[0.12] px-2.5 py-1.5 font-mono text-xs dark:border-white/[0.14] dark:bg-[#2A2A2A]"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewRecOpen(false)}
                className="rounded-md border border-black/[0.1] px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#37352F] px-3.5 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-[#191919]"
              >
                Encrypt &amp; Save Record
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
