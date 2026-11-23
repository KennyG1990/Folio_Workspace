import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Archive,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  GitPullRequest,
  Hash,
  Hand,
  Link2,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Plus,
  Search,
  Send,
  Shield,
  Sparkles,
  Tag,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgentArtifact,
  AgentChannelRecord,
  AgentMessageType,
  AgentProviderRole,
  AgentThreadKind,
  AgentThreadPriority,
  AgentThreadRecord,
  AgentThreadStatus,
  GitHubTrackedItemRecord,
  NotionPage,
} from '../types/notion';
import { isSafeUrl, parseInlineMarkdown } from '../lib/markdown';
import { anonymizeText, rehydrateText } from '../lib/privacy';
import {
  createOfflineFirstAttachment,
  readBrowserFileToBase64,
} from '../lib/attachmentStore';
import { AttachmentStrip } from './AttachmentStrip';
import { AgentOperationsView } from './AgentOperationsView';
import {
  CANONICAL_HANDOFF_TAGS,
  filterAndSortThreads,
  suggestHandoffTags,
  type ThreadSortMode,
} from '../lib/agentAutoTag';

interface AgentBoardViewProps {
  pages: Record<string, NotionPage>;
  wsEventTick: number;
  onNavigatePage: (pageId: string) => void;
  onPromoteThreadToPage: (thread: AgentThreadRecord) => void;
  onCountsChange?: (openBlockerCount: number) => void;
  onOpenGitHubHub?: () => void;
}

const KNOWN_AGENTS: Array<{ id: string; provider: AgentProviderRole }> = [
  { id: 'codex-swe', provider: 'codex' },
  { id: 'claude-architect', provider: 'claude' },
  { id: 'chatgpt-reviewer', provider: 'chatgpt' },
  { id: 'custom-ci-bot', provider: 'custom' },
  { id: 'human-lead', provider: 'human' },
];

const KIND_LABELS: Record<AgentThreadKind, { label: string; color: string }> = {
  blocker: { label: 'BLOCKER', color: 'text-red-700 dark:text-red-400' },
  handoff: { label: 'HANDOFF', color: 'text-[#2383E2] dark:text-[#68A8F0]' },
  friction: { label: 'FRICTION', color: 'text-amber-700 dark:text-amber-400' },
  issue: { label: 'ISSUE', color: 'text-purple-700 dark:text-purple-400' },
  note: { label: 'NOTE', color: 'text-[#787774] dark:text-[#9B9A97]' },
};

const STATUS_LABELS: Record<AgentThreadStatus, { label: string; color: string }> = {
  open: { label: 'Open', color: 'text-[#2383E2] dark:text-[#68A8F0]' },
  claimed: { label: 'Claimed', color: 'text-amber-700 dark:text-amber-400' },
  blocked: { label: 'Blocked', color: 'text-red-700 dark:text-red-400' },
  resolved: { label: 'Resolved', color: 'text-emerald-700 dark:text-emerald-400' },
};

const TAG_ACCENT_STYLES: Record<string, string> = {
  Blocker: 'border-red-500/30 bg-red-500/[0.06] text-red-700 dark:text-red-300',
  Refactor: 'border-purple-500/30 bg-purple-500/[0.06] text-purple-700 dark:text-purple-300',
  Documentation: 'border-sky-500/30 bg-sky-500/[0.06] text-sky-700 dark:text-sky-300',
  Security: 'border-amber-500/30 bg-amber-500/[0.06] text-amber-700 dark:text-amber-300',
  Performance: 'border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300',
  Bugfix: 'border-orange-500/30 bg-orange-500/[0.06] text-orange-700 dark:text-orange-300',
  Infrastructure: 'border-slate-500/30 bg-slate-500/[0.06] text-slate-700 dark:text-slate-300',
  'API/MCP': 'border-indigo-500/30 bg-indigo-500/[0.06] text-indigo-700 dark:text-indigo-300',
};

function getTagStyle(tag: string): string {
  return (
    TAG_ACCENT_STYLES[tag] ||
    'border-black/[0.12] bg-black/[0.03] text-[#5A5852] dark:border-white/[0.14] dark:bg-white/[0.05] dark:text-[#C8C7C3]'
  );
}

function renderMarkdownLines(md: string) {
  return md.split('\n').map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-2" />;
    const tokens = parseInlineMarkdown(line);
    const content = tokens.map((tok, idx) => {
      if (tok.kind === 'bold') return <strong key={idx} className="font-semibold text-[#37352F] dark:text-white">{tok.text}</strong>;
      if (tok.kind === 'italic') return <em key={idx} className="italic">{tok.text}</em>;
      if (tok.kind === 'strike') return <del key={idx} className="line-through opacity-70">{tok.text}</del>;
      if (tok.kind === 'code') {
        return (
          <code
            key={idx}
            className="rounded bg-black/[0.06] px-1 py-0.5 font-mono text-[0.86em] text-[#EB5757] dark:bg-white/[0.1] dark:text-[#FF7B72]"
          >
            {tok.text}
          </code>
        );
      }
      if (tok.kind === 'link') {
        return (
          <a
            key={idx}
            href={isSafeUrl(tok.url) ? tok.url : '#'}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-black/25 underline-offset-2"
          >
            {tok.label}
          </a>
        );
      }
      if (tok.kind === 'wikilink') {
        return (
          <span key={idx} className="font-medium underline decoration-black/25 underline-offset-2">
            [[{tok.target}]]
          </span>
        );
      }
      return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
    });
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      return (
        <div key={i} className="flex items-start gap-2 pl-2">
          <span className="mt-0.5 text-[#787774]">•</span>
          <span>{content}</span>
        </div>
      );
    }
    return <p key={i}>{content}</p>;
  });
}

export function AgentBoardView({
  pages,
  wsEventTick,
  onNavigatePage,
  onPromoteThreadToPage,
  onCountsChange,
  onOpenGitHubHub,
}: AgentBoardViewProps) {
  const [activeSubView, setActiveSubView] = useState<'threads' | 'operations'>('threads');
  const [channels, setChannels] = useState<AgentChannelRecord[]>([]);
  const [threads, setThreads] = useState<AgentThreadRecord[]>([]);
  const [githubItems, setGithubItems] = useState<GitHubTrackedItemRecord[]>([]);
  const [includeArchived, setIncludeArchived] = useState<boolean>(false);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<ThreadSortMode>('recent');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [threadDetail, setThreadDetail] = useState<AgentThreadRecord | null>(null);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [autoTaggingBoard, setAutoTaggingBoard] = useState<boolean>(false);
  const [autoTagStatusMsg, setAutoTagStatusMsg] = useState<string>('');

  // Create Channel inline form
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelDesc, setNewChannelDesc] = useState('');

  // Create Thread modal
  const [showNewThreadModal, setShowNewThreadModal] = useState(false);
  const [ntChannelId, setNtChannelId] = useState('');
  const [ntTitle, setNtTitle] = useState('');
  const [ntKind, setNtKind] = useState<AgentThreadKind>('handoff');
  const [ntPriority, setNtPriority] = useState<AgentThreadPriority>('high');
  const [ntFromAgent, setNtFromAgent] = useState('claude-architect');
  const [ntToAgent, setNtToAgent] = useState('codex-swe');
  const [ntBranch, setNtBranch] = useState('');
  const [ntFiles, setNtFiles] = useState('');
  const [ntLinkedPageId, setNtLinkedPageId] = useState('');
  const [ntRepro, setNtRepro] = useState('');
  const [ntCriteria, setNtCriteria] = useState('');
  const [ntBody, setNtBody] = useState('');
  const [ntSelectedTags, setNtSelectedTags] = useState<string[]>([]);
  const [ntStagedFiles, setNtStagedFiles] = useState<File[]>([]);
  const [ntSubmitting, setNtSubmitting] = useState(false);

  // Reply Composer state
  const [replySender, setReplySender] = useState('codex-swe');
  const [replyProvider, setReplyProvider] = useState<AgentProviderRole>('codex');
  const [replyType, setReplyType] = useState<AgentMessageType>('comment');
  const [replyHandoffTo, setReplyHandoffTo] = useState('');
  const [replyStagedFiles, setReplyStagedFiles] = useState<File[]>([]);
  const [replyArtifactKind, setReplyArtifactKind] = useState<AgentArtifact['kind']>('diff');
  const [replyArtifactLabel, setReplyArtifactLabel] = useState('');
  const [replyArtifactContent, setReplyArtifactContent] = useState('');
  const [showArtifactInput, setShowArtifactInput] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [postingReply, setPostingReply] = useState(false);

  // AI Handoff Triage state
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageError, setTriageError] = useState('');

  // Protocol guide drawer
  const [showProtocolGuide, setShowProtocolGuide] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const loadChannelsAndThreads = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (selectedChannelId !== 'all') params.set('channelId', selectedChannelId);
      if (kindFilter !== 'all') params.set('kind', kindFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (includeArchived) params.set('includeArchived', 'true');

      const [cRes, tRes, ghRes] = await Promise.all([
        fetch('/api/agents/channels'),
        fetch(`/api/agents/threads?${params.toString()}`),
        fetch('/api/github/items'),
      ]);
      if (cRes.ok) {
        const cData = await cRes.json();
        const chList: AgentChannelRecord[] = cData.channels ?? [];
        setChannels(chList);
        if (!ntChannelId && chList.length > 0) {
          setNtChannelId(chList[0].id);
        }
        const totalOpenBlockers = chList.reduce((acc, c) => acc + c.openBlockers, 0);
        onCountsChange?.(totalOpenBlockers);
      }
      if (tRes.ok) {
        const tData = await tRes.json();
        const list: AgentThreadRecord[] = tData.threads ?? [];
        setThreads(list);
        setSelectedThreadId((cur) => {
          if (cur && list.some((t) => t.id === cur)) return cur;
          return list[0]?.id ?? null;
        });
      }
      if (ghRes.ok) {
        const ghData = await ghRes.json();
        setGithubItems(ghData.items ?? []);
      }
    } catch {
      // Offline safe
    } finally {
      setLoadingList(false);
    }
  }, [includeArchived, kindFilter, ntChannelId, onCountsChange, searchQuery, selectedChannelId, statusFilter]);

  const loadThreadDetail = useCallback(async (id: string | null) => {
    if (!id) {
      setThreadDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/agents/threads/${id}`);
      if (res.ok) {
        const data = await res.json();
        setThreadDetail(data.thread ?? null);
      }
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadChannelsAndThreads();
  }, [loadChannelsAndThreads, wsEventTick]);

  useEffect(() => {
    void loadThreadDetail(selectedThreadId);
  }, [loadThreadDetail, selectedThreadId, wsEventTick]);

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    const res = await fetch('/api/agents/channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newChannelName.trim(),
        description: newChannelDesc.trim(),
      }),
    });
    if (res.ok) {
      setNewChannelName('');
      setNewChannelDesc('');
      setShowNewChannel(false);
      await loadChannelsAndThreads();
    }
  };

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ntTitle.trim() || !ntBody.trim() || !ntChannelId) return;
    setNtSubmitting(true);
    try {
      const senderRole =
        KNOWN_AGENTS.find((a) => a.id === ntFromAgent)?.provider ?? 'custom';
      const filePaths = ntFiles
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch('/api/agents/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: ntChannelId,
          title: ntTitle.trim(),
          kind: ntKind,
          priority: ntPriority,
          fromAgent: ntFromAgent.trim() || 'claude-architect',
          toAgent: ntToAgent.trim() || 'any',
          senderProvider: senderRole,
          linkedPageId: ntLinkedPageId || null,
          gitBranch: ntBranch.trim() || null,
          filePaths,
          tags: ntSelectedTags.length > 0 ? ntSelectedTags : undefined,
          autoTag: true,
          reproSteps: ntRepro.trim() || null,
          acceptanceCriteria: ntCriteria.trim() || null,
          bodyMarkdown: ntBody.trim(),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const createdThreadId = data.thread?.id as string | undefined;
        if (createdThreadId && ntStagedFiles.length > 0) {
          for (const file of ntStagedFiles) {
            const { contentBase64 } = await readBrowserFileToBase64(file);
            await createOfflineFirstAttachment({
              targetType: 'thread',
              targetId: createdThreadId,
              fileName: file.name,
              mimeType: file.type || undefined,
              contentBase64,
              uploadedBy: ntFromAgent.trim() || 'workspace-user',
              uploaderType: senderRole === 'human' ? 'user' : 'agent',
            });
          }
        }
        setShowNewThreadModal(false);
        setNtTitle('');
        setNtBranch('');
        setNtFiles('');
        setNtRepro('');
        setNtCriteria('');
        setNtBody('');
        setNtSelectedTags([]);
        setNtStagedFiles([]);
        await loadChannelsAndThreads();
        if (createdThreadId) {
          setSelectedThreadId(createdThreadId);
          setThreadDetail(data.thread);
        }
      }
    } finally {
      setNtSubmitting(false);
    }
  };

  const displayedThreads = useMemo(
    () => filterAndSortThreads(threads, { tagFilter, sortBy }),
    [threads, tagFilter, sortBy]
  );

  const availableTags = useMemo(() => {
    const set = new Set<string>(CANONICAL_HANDOFF_TAGS);
    for (const t of threads) {
      for (const tg of t.tags ?? []) set.add(tg);
    }
    return Array.from(set);
  }, [threads]);

  // Live auto-tag suggestions while composing a new handoff thread
  const ntSuggestedTags = useMemo(() => {
    if (!showNewThreadModal) return [];
    const files = ntFiles
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return suggestHandoffTags({
      title: ntTitle,
      kind: ntKind,
      priority: ntPriority,
      gitBranch: ntBranch,
      filePaths: files,
      reproSteps: ntRepro,
      acceptanceCriteria: ntCriteria,
      messages: [ntBody],
    });
  }, [
    showNewThreadModal,
    ntTitle,
    ntKind,
    ntPriority,
    ntBranch,
    ntFiles,
    ntRepro,
    ntCriteria,
    ntBody,
  ]);

  // Live auto-tag suggestions triggered by reply composer text
  const replySuggestedTags = useMemo(() => {
    if (!threadDetail || replyBody.trim().length < 8) return [];
    const existing = new Set((threadDetail.tags ?? []).map((tg) => tg.toLowerCase()));
    return suggestHandoffTags({
      messages: [replyBody],
    }).filter((s) => !existing.has(s.tag.toLowerCase()));
  }, [threadDetail, replyBody]);

  const handleToggleThreadTag = async (tag: string) => {
    if (!threadDetail) return;
    const current = threadDetail.tags ?? [];
    const exists = current.some((tg) => tg.toLowerCase() === tag.toLowerCase());
    const next = exists
      ? current.filter((tg) => tg.toLowerCase() !== tag.toLowerCase())
      : [...current, tag];
    await handlePatchThread({ tags: next });
  };

  const handleScanThreadAutoTags = async () => {
    if (!threadDetail) return;
    setAutoTaggingBoard(true);
    try {
      const res = await fetch(`/api/agents/threads/${threadDetail.id}/auto-tag`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apply: true }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.thread) setThreadDetail(data.thread);
        setAutoTagStatusMsg(
          `Applied ${(data.appliedTags ?? []).length} tag(s) after scanning thread messages.`
        );
        await loadChannelsAndThreads();
      }
    } finally {
      setAutoTaggingBoard(false);
    }
  };

  const handleAutoTagAllThreads = async () => {
    setAutoTaggingBoard(true);
    try {
      const res = await fetch('/api/agents/auto-tag-all', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setAutoTagStatusMsg(
          data.updatedCount > 0
            ? `Auto-tagged ${data.updatedCount} handoff thread${data.updatedCount === 1 ? '' : 's'} across the board.`
            : 'All active handoff threads already have up-to-date category tags.'
        );
        await loadChannelsAndThreads();
        if (selectedThreadId) await loadThreadDetail(selectedThreadId);
      }
    } finally {
      setAutoTaggingBoard(false);
    }
  };

  const handlePostReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!threadDetail || !replyBody.trim()) return;
    setPostingReply(true);
    try {
      const artifacts: AgentArtifact[] = [];
      if (showArtifactInput && replyArtifactLabel.trim()) {
        artifacts.push({
          kind: replyArtifactKind,
          label: replyArtifactLabel.trim(),
          content: replyArtifactContent.trim() || undefined,
        });
      }
      const res = await fetch(`/api/agents/threads/${threadDetail.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderAgent: replySender.trim() || 'human-lead',
          senderProvider: replyProvider,
          messageType: replyType,
          bodyMarkdown: replyBody.trim(),
          artifacts,
          handoffToAgent: replyHandoffTo.trim() || undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (replyStagedFiles.length > 0) {
          for (const file of replyStagedFiles) {
            const { contentBase64 } = await readBrowserFileToBase64(file);
            await createOfflineFirstAttachment({
              targetType: 'thread',
              targetId: threadDetail.id,
              fileName: file.name,
              mimeType: file.type || undefined,
              contentBase64,
              uploadedBy: replySender.trim() || 'workspace-user',
              uploaderType: replyProvider === 'human' ? 'user' : 'agent',
            });
          }
        }
        setThreadDetail(data.thread);
        setReplyBody('');
        setReplyHandoffTo('');
        setReplyArtifactLabel('');
        setReplyArtifactContent('');
        setReplyStagedFiles([]);
        setShowArtifactInput(false);
        await loadChannelsAndThreads();
      }
    } finally {
      setPostingReply(false);
    }
  };

  const handlePatchThread = async (
    patch: Partial<
      Pick<
        AgentThreadRecord,
        'status' | 'claimedBy' | 'toAgent' | 'priority' | 'awaitingActor' | 'verdict' | 'lastCommitSha' | 'tags'
      >
    >
  ) => {
    if (!threadDetail) return;
    const res = await fetch(`/api/agents/threads/${threadDetail.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = await res.json();
      setThreadDetail(data.thread);
      await loadChannelsAndThreads();
    }
  };

  const handleLinkGithubItem = async (githubItemId: string) => {
    if (!threadDetail || !githubItemId) return;
    const res = await fetch(`/api/agents/threads/${threadDetail.id}/link-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ githubItemId }),
    });
    if (res.ok) {
      const data = await res.json();
      setThreadDetail(data.thread);
      await loadChannelsAndThreads();
    }
  };

  const handleDeleteThread = async (id: string) => {
    await fetch(`/api/agents/threads/${id}`, { method: 'DELETE' });
    setSelectedThreadId(null);
    setThreadDetail(null);
    await loadChannelsAndThreads();
  };

  const handleAiDraftHandoff = async () => {
    if (!threadDetail) return;
    setTriageLoading(true);
    setTriageError('');
    try {
      const rawTranscript = [
        `Thread: ${threadDetail.title} (${threadDetail.kind}, ${threadDetail.priority}, ${threadDetail.status})`,
        `From: ${threadDetail.fromAgent} -> To: ${threadDetail.toAgent}`,
        threadDetail.gitBranch ? `Branch: ${threadDetail.gitBranch}` : '',
        threadDetail.filePaths.length > 0 ? `Files: ${threadDetail.filePaths.join(', ')}` : '',
        threadDetail.reproSteps ? `Repro:\n${threadDetail.reproSteps}` : '',
        ...(threadDetail.messages ?? []).map(
          (m) => `[${m.senderAgent} (${m.messageType})]: ${m.bodyMarkdown}`
        ),
      ]
        .filter(Boolean)
        .join('\n\n');

      const anon = anonymizeText(rawTranscript);
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType: 'handoff_triage',
          providerOverride: 'auto',
          prompt: `Synthesize a crisp SWE agent handoff message for ${threadDetail.toAgent} based on this thread.`,
          text: anon.sanitized,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTriageError(data.error || 'AI handoff synthesis failed.');
        return;
      }
      const restored = rehydrateText(String(data.output || ''), anon.redactions);
      setReplyType('handoff');
      setReplyBody(restored);
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Network error running AI triage.');
    } finally {
      setTriageLoading(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const mcpAgentSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          endpoint: `${origin}/api/mcp`,
          manifest: `${origin}/api/mcp/manifest`,
          restBase: `${origin}/api/v1/agent-board`,
          headers: { Authorization: 'Bearer <YOUR_OAUTH_TOKEN>' },
          agentBoardTools: [
            'list_channels',
            'create_channel',
            'list_handoff_threads',
            'get_handoff_thread',
            'create_handoff_thread',
            'update_handoff_thread',
            'claim_handoff_thread',
            'unclaim_handoff_thread',
            'post_agent_message',
            'archive_handoff_thread',
            'get_agent_operations_metrics',
            'list_github_items',
            'link_github_to_thread',
            'run_board_clerk',
            'get_clerk_status',
            'approve_retirement_batch',
            'list_event_triggers',
            'dispatch_folio_workflow',
          ],
          example: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'run_board_clerk', arguments: { mode: 'dry_run' } },
          },
        },
        null,
        2
      ),
    [origin]
  );

  const nonTrashedPages = useMemo(
    () => Object.values(pages).filter((p) => !p.isTrashed),
    [pages]
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-[#191919]">
      {/* Board Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] px-6 py-3.5 lg:flex-nowrap dark:border-white/[0.08]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 shrink-0 text-[#37352F] dark:text-[#E6E5E1]" />
            <h1 className="truncate text-lg font-bold tracking-[-0.02em] text-[#37352F] dark:text-white">
              Agent Handoff Board
            </h1>
          </div>
          <p className="mt-0.5 truncate text-xs text-[#787774] dark:text-[#9B9A97]">
            Structured SWE communication board for Codex, Claude, ChatGPT, and custom agents via MCP &amp; WebSocket.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Agent board views"
            className="flex items-center rounded-md border border-black/[0.1] bg-[#FBFBFA] p-0.5 dark:border-white/[0.12] dark:bg-[#222222]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubView === 'threads'}
              onClick={() => setActiveSubView('threads')}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                activeSubView === 'threads'
                  ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                  : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
              }`}
            >
              Threads
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubView === 'operations'}
              onClick={() => setActiveSubView('operations')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                activeSubView === 'operations'
                  ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                  : 'text-[#5A5852] hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Agent Operations
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowProtocolGuide((v) => !v)}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-black/[0.1] px-3 text-xs font-medium whitespace-nowrap text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
          >
            <Terminal className="h-3.5 w-3.5" />
            MCP / REST Protocol
          </button>
          <button
            type="button"
            onClick={() => setShowNewThreadModal(true)}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#2383E2] px-3.5 text-xs font-medium whitespace-nowrap text-white hover:bg-[#1A73CC]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            New Handoff / Issue
          </button>
        </div>
      </div>

      {/* Collapsible MCP / REST Agent Protocol Guide */}
      {showProtocolGuide && (
        <div className="border-b border-black/[0.08] bg-[#FBFBFA] px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#222222]">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#37352F] dark:text-white">
              Full 100% Agent Awareness: 23 MCP JSON-RPC Tools (`/api/mcp`) + Full OAuth REST Mirror (`/api/v1/agent-board/*`)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(mcpAgentSnippet);
                  setCopiedSnippet(true);
                  setTimeout(() => setCopiedSnippet(false), 1500);
                }}
                className="flex items-center gap-1 rounded border border-black/[0.1] px-2 py-0.5 text-[11px] font-medium hover:bg-black/[0.05] dark:border-white/[0.12] dark:hover:bg-white/[0.07]"
              >
                {copiedSnippet ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedSnippet ? 'Copied' : 'Copy JSON'}
              </button>
              <button
                type="button"
                onClick={() => setShowProtocolGuide(false)}
                aria-label="Close protocol guide"
                className="rounded p-1 text-[#787774] hover:bg-black/[0.06]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <pre className="max-h-44 overflow-auto rounded-md border border-black/[0.08] bg-white p-3 font-mono text-[11px] text-[#37352F] dark:border-white/[0.08] dark:bg-[#181818] dark:text-[#E6E5E1]">
            {mcpAgentSnippet}
          </pre>
        </div>
      )}

      {activeSubView === 'operations' ? (
        <AgentOperationsView
          channels={channels}
          selectedChannelId={selectedChannelId}
          wsEventTick={wsEventTick}
          onSelectChannelId={setSelectedChannelId}
          onDrillDownChannel={(channelId) => {
            setSelectedChannelId(channelId);
            setSearchQuery('');
            setKindFilter('all');
            setStatusFilter('all');
            setActiveSubView('threads');
          }}
          onDrillDownAgent={(agent) => {
            setSearchQuery(agent);
            setSelectedChannelId('all');
            setKindFilter('all');
            setStatusFilter('all');
            setActiveSubView('threads');
          }}
          onCreateNewHandoff={() => setShowNewThreadModal(true)}
        />
      ) : (
      <>
      {/* Channel Bar & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] bg-[#FBFBFA] px-6 py-2.5 dark:border-white/[0.08] dark:bg-[#202020]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedChannelId('all')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              selectedChannelId === 'all'
                ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
            }`}
          >
            All Channels
          </button>
          {channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setSelectedChannelId(ch.id)}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                selectedChannelId === ch.id
                  ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                  : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
              }`}
            >
              <Hash className="h-3 w-3 opacity-70" />
              <span>{ch.name}</span>
              {ch.openBlockers > 0 && (
                <span className="ml-0.5 font-mono text-[10px] tabular-nums text-red-500">
                  !{ch.openBlockers}
                </span>
              )}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowNewChannel((v) => !v)}
            aria-label="Create agent channel"
            className="flex h-6 items-center gap-1 rounded px-2 text-xs text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.06] dark:hover:text-white"
          >
            <Plus className="h-3 w-3" /> Channel
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787774]" />
            <input
              type="text"
              aria-label="Search agent threads"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search threads, files, agents..."
              className="h-7.5 w-52 rounded-md border border-black/[0.1] bg-white pl-8 pr-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
            />
          </div>
          <select
            aria-label="Filter by thread kind"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            className="h-7.5 rounded-md border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
          >
            <option value="all">All Types</option>
            <option value="handoff">Handoffs</option>
            <option value="blocker">Blockers</option>
            <option value="friction">Frictions</option>
            <option value="issue">SWE Issues</option>
            <option value="note">Notes</option>
          </select>
          <select
            aria-label="Filter by thread status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-7.5 rounded-md border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
          >
            <option value="all">All Status</option>
            <option value="open">Open</option>
            <option value="claimed">Claimed</option>
            <option value="blocked">Blocked</option>
            <option value="resolved">Resolved</option>
          </select>
          <select
            aria-label="Filter by category tag"
            data-testid="agent-board-tag-filter"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="h-7.5 rounded-md border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
          >
            <option value="all">All Tags</option>
            {availableTags.map((tg) => (
              <option key={tg} value={tg}>
                #{tg}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort agent threads"
            data-testid="agent-board-sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ThreadSortMode)}
            className="h-7.5 rounded-md border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-white"
          >
            <option value="recent">Sort: Recent</option>
            <option value="tag">Sort: Category Tag</option>
            <option value="priority">Sort: Priority</option>
            <option value="status">Sort: Status</option>
          </select>
          <button
            type="button"
            data-testid="agent-board-autotag-all-btn"
            disabled={autoTaggingBoard}
            onClick={() => void handleAutoTagAllThreads()}
            className="flex h-7.5 shrink-0 items-center gap-1 rounded-md border border-[#2383E2]/35 bg-[#2383E2]/[0.06] px-2.5 text-xs font-medium whitespace-nowrap text-[#2383E2] transition-colors hover:bg-[#2383E2]/15 disabled:opacity-50 dark:text-[#68A8F0]"
          >
            {autoTaggingBoard ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Tag className="h-3 w-3" />
            )}
            Auto-Tag Board
          </button>
          <button
            type="button"
            onClick={() => setIncludeArchived((v) => !v)}
            className={`flex h-7.5 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap transition-colors ${
              includeArchived
                ? 'border-[#2383E2] bg-[#2383E2]/10 text-[#2383E2]'
                : 'border-black/[0.1] bg-white text-[#5A5852] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#A5A4A0]'
            }`}
          >
            <Archive className="h-3 w-3" />
            {includeArchived ? 'Showing Archived' : 'Archived'}
          </button>
        </div>
      </div>

      {autoTagStatusMsg && (
        <div className="flex items-center justify-between border-b border-[#2383E2]/20 bg-[#2383E2]/[0.06] px-6 py-1.5 text-xs text-[#2383E2] dark:text-[#7BB8F7]">
          <span className="flex items-center gap-1.5">
            <Tag className="h-3.5 w-3.5" />
            {autoTagStatusMsg}
          </span>
          <button
            type="button"
            onClick={() => setAutoTagStatusMsg('')}
            className="text-[11px] opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Inline Create Channel Bar */}
      {showNewChannel && (
        <form
          onSubmit={handleCreateChannel}
          className="flex flex-wrap items-center gap-2 border-b border-black/[0.07] bg-[#F7F6F3] px-6 py-2.5 dark:border-white/[0.08] dark:bg-[#252525]"
        >
          <input
            type="text"
            required
            value={newChannelName}
            onChange={(e) => setNewChannelName(e.target.value)}
            placeholder="channel-slug (e.g. perf-benchmarks)"
            className="h-7.5 w-48 rounded border border-black/[0.12] bg-white px-2.5 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919]"
          />
          <input
            type="text"
            value={newChannelDesc}
            onChange={(e) => setNewChannelDesc(e.target.value)}
            placeholder="Channel scope / purpose..."
            className="h-7.5 min-w-[220px] flex-1 rounded border border-black/[0.12] bg-white px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919]"
          />
          <button
            type="submit"
            className="h-7.5 rounded bg-[#37352F] px-3 text-xs font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setShowNewChannel(false)}
            className="h-7.5 rounded px-2 text-xs text-[#787774] hover:text-[#37352F]"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Main Master-Detail Split */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left: Thread List */}
        <div className="flex w-full shrink-0 flex-col border-b border-black/[0.07] overflow-y-auto dark:border-white/[0.08] lg:w-[370px] lg:border-r lg:border-b-0">
          {loadingList ? (
            <div className="flex items-center gap-2 p-6 text-xs text-[#787774]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading agent handoff threads...
            </div>
          ) : displayedThreads.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#787774]">
              No threads match the active filters. Create a new handoff or clear filters.
            </div>
          ) : (
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
              {displayedThreads.map((t) => {
                const isSelected = selectedThreadId === t.id;
                const kindMeta = KIND_LABELS[t.kind] ?? KIND_LABELS.note;
                const statusMeta = STATUS_LABELS[t.status] ?? STATUS_LABELS.open;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedThreadId(t.id)}
                    className={`block w-full px-5 py-3.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                        : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`font-mono font-semibold tracking-wide ${kindMeta.color}`}>
                        {kindMeta.label}
                      </span>
                      <span className={`font-medium ${statusMeta.color}`}>{statusMeta.label}</span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-[13.5px] font-semibold leading-snug text-[#37352F] dark:text-[#ECEBE8]">
                      {t.title}
                    </div>
                    {(t.tags ?? []).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {t.tags.map((tg) => (
                          <span
                            key={tg}
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none ${getTagStyle(tg)}`}
                          >
                            #{tg}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#787774] dark:text-[#9B9A97]">
                      <span>{t.fromAgent}</span>
                      <ArrowRight className="h-3 w-3 opacity-60" />
                      <span className="text-[#37352F] dark:text-[#D5D4D0]">{t.toAgent}</span>
                      <span aria-hidden="true">·</span>
                      <span>#{t.channelName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{t.messageCount} msg</span>
                      {t.isProtected && (
                        <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-400">
                          · <Shield className="h-2.5 w-2.5" /> Protected
                        </span>
                      )}
                      {t.linkedGithubItem && (
                        <span className="inline-flex items-center gap-0.5 text-[#0F7B6C] dark:text-[#4DAB9A]">
                          · <GitPullRequest className="h-2.5 w-2.5" /> #{t.linkedGithubItem.number}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Thread Detail + Structured Composer */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!threadDetail ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-[#787774]">
              {loadingDetail ? 'Loading thread transcript...' : 'Select an agent thread to inspect context, blockers, and diffs.'}
            </div>
          ) : (
            <>
              {/* Thread Detail Header */}
              <div className="border-b border-black/[0.07] px-6 py-4 dark:border-white/[0.08]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-mono font-semibold ${KIND_LABELS[threadDetail.kind].color}`}>
                        {KIND_LABELS[threadDetail.kind].label}
                      </span>
                      <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                      <span className="font-mono text-[#787774]">#{threadDetail.channelName}</span>
                      <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                      <span className="capitalize text-[#787774]">{threadDetail.priority} priority</span>
                      {threadDetail.claimedBy && (
                        <>
                          <span aria-hidden="true" className="text-[#B4B3AE]">·</span>
                          <span className="font-mono text-[#37352F] dark:text-[#E6E5E1]">
                            Claimed by {threadDetail.claimedBy}
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1 text-lg font-bold tracking-[-0.015em] text-[#37352F] dark:text-white">
                      {threadDetail.title}
                    </h2>
                  </div>

                  {/* Quick Handoff / Claim / Resolve Controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label="Thread status"
                      value={threadDetail.status}
                      onChange={(e) =>
                        handlePatchThread({ status: e.target.value as AgentThreadStatus })
                      }
                      className="h-7.5 rounded-md border border-black/[0.12] bg-transparent px-2 text-xs font-medium text-[#37352F] outline-none dark:border-white/[0.14] dark:text-white"
                    >
                      <option value="open" className="bg-white dark:bg-[#252525]">Open</option>
                      <option value="claimed" className="bg-white dark:bg-[#252525]">Claimed</option>
                      <option value="blocked" className="bg-white dark:bg-[#252525]">Blocked</option>
                      <option value="resolved" className="bg-white dark:bg-[#252525]">Resolved</option>
                    </select>

                    {threadDetail.status !== 'claimed' && (
                      <button
                        type="button"
                        onClick={() =>
                          handlePatchThread({
                            status: 'claimed',
                            claimedBy: replySender || 'codex-swe',
                          })
                        }
                        className="flex h-7.5 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <Hand className="h-3.5 w-3.5" /> Claim
                      </button>
                    )}

                    {threadDetail.status !== 'resolved' && (
                      <button
                        type="button"
                        onClick={() => handlePatchThread({ status: 'resolved' })}
                        className="flex h-7.5 items-center gap-1 rounded-md border border-emerald-600/35 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onPromoteThreadToPage(threadDetail)}
                      className="flex h-7.5 items-center gap-1 rounded-md border border-black/[0.12] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.05] dark:border-white/[0.14] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                    >
                      <FileText className="h-3.5 w-3.5" /> Save as Page
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteThread(threadDetail.id)}
                      aria-label="Delete handoff thread"
                      className="flex h-7.5 w-7.5 items-center justify-center rounded-md text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Auto-Tagging & Category Strip */}
                <div
                  data-testid="thread-autotag-bar"
                  className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-black/[0.06] pt-2.5 text-xs dark:border-white/[0.07]"
                >
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#787774]">
                    <Tag className="h-3 w-3" />
                    Tags:
                  </span>
                  {(threadDetail.tags ?? []).length === 0 ? (
                    <span className="text-[11px] italic text-[#9B9A97]">Untagged</span>
                  ) : (
                    threadDetail.tags.map((tg) => (
                      <span
                        key={tg}
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium ${getTagStyle(tg)}`}
                      >
                        #{tg}
                        <button
                          type="button"
                          aria-label={`Remove tag ${tg}`}
                          onClick={() => void handleToggleThreadTag(tg)}
                          className="opacity-65 hover:opacity-100"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    ))
                  )}

                  {(threadDetail.suggestedTags ?? []).length > 0 && (
                    <>
                      <span className="mx-1 text-[#C4C3BE] dark:text-[#4A4A48]" aria-hidden="true">|</span>
                      <span className="text-[11px] text-[#787774]">Suggested:</span>
                      {threadDetail.suggestedTags!.slice(0, 3).map((s) => (
                        <button
                          key={s.tag}
                          type="button"
                          data-testid={`apply-suggested-tag-${s.tag.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                          title={`${s.reason} (matched: ${s.matchedTerms.join(', ')})`}
                          onClick={() => void handleToggleThreadTag(s.tag)}
                          className="inline-flex items-center gap-1 rounded border border-dashed border-[#2383E2]/45 bg-[#2383E2]/[0.05] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#2383E2] transition-colors hover:bg-[#2383E2]/15 dark:text-[#68A8F0]"
                        >
                          <Plus className="h-2.5 w-2.5" />
                          {s.tag}
                          <span className="tabular-nums opacity-70">
                            {Math.round(s.confidence * 100)}%
                          </span>
                        </button>
                      ))}
                    </>
                  )}

                  <button
                    type="button"
                    data-testid="thread-rescan-autotags-btn"
                    disabled={autoTaggingBoard}
                    onClick={() => void handleScanThreadAutoTags()}
                    className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded border border-black/[0.1] px-2 text-[11px] font-medium whitespace-nowrap text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06]"
                  >
                    <Sparkles className="h-2.5 w-2.5 text-[#2383E2]" />
                    Scan Messages
                  </button>
                </div>

                {/* Structured SWE Metadata Strip */}
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                  <span className="flex items-center gap-1 font-mono">
                    <span className="text-[#787774]">Route:</span>
                    <span>{threadDetail.fromAgent}</span>
                    <ArrowRight className="h-3 w-3" />
                    <strong className="font-semibold text-[#37352F] dark:text-white">
                      {threadDetail.toAgent}
                    </strong>
                  </span>

                  {threadDetail.gitBranch && (
                    <span className="flex items-center gap-1 font-mono">
                      <GitBranch className="h-3.5 w-3.5 text-[#787774]" />
                      {threadDetail.gitBranch}
                    </span>
                  )}

                  {threadDetail.filePaths.length > 0 && (
                    <span className="flex items-center gap-1 font-mono">
                      <FileCode2 className="h-3.5 w-3.5 text-[#787774]" />
                      {threadDetail.filePaths.join(', ')}
                    </span>
                  )}

                  {threadDetail.linkedPageId && pages[threadDetail.linkedPageId] && (
                    <button
                      type="button"
                      onClick={() => onNavigatePage(threadDetail.linkedPageId!)}
                      className="underline decoration-black/25 underline-offset-2 hover:text-[#2383E2] dark:decoration-white/25"
                    >
                      Linked Doc: {pages[threadDetail.linkedPageId].icon}{' '}
                      {pages[threadDetail.linkedPageId].title}
                    </button>
                  )}

                  <span className="font-mono text-[#5A5852] dark:text-[#B4B3AE]">
                    Awaiting: <strong className="text-[#37352F] dark:text-white">{threadDetail.awaitingActor || threadDetail.toAgent}</strong>
                  </span>

                  <span className="font-mono text-[#5A5852] dark:text-[#B4B3AE]">
                    Verdict:{' '}
                    <select
                      aria-label="Thread verdict"
                      value={threadDetail.verdict || 'PENDING'}
                      onChange={(e) =>
                        handlePatchThread({
                          verdict: e.target.value as AgentThreadRecord['verdict'],
                          ...(e.target.value !== 'PENDING' ? { awaitingActor: 'Nobody' } : {}),
                        })
                      }
                      className="rounded border border-black/[0.1] bg-transparent px-1 py-0.5 font-mono text-[11px] font-semibold text-[#37352F] dark:border-white/[0.12] dark:text-white"
                    >
                      <option value="PENDING" className="bg-white dark:bg-[#252525]">PENDING</option>
                      <option value="VERIFIED" className="bg-white dark:bg-[#252525]">VERIFIED</option>
                      <option value="WITHDRAWN" className="bg-white dark:bg-[#252525]">WITHDRAWN</option>
                      <option value="SUPERSEDED" className="bg-white dark:bg-[#252525]">SUPERSEDED</option>
                    </select>
                  </span>

                  {threadDetail.isProtected && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      <Shield className="h-3 w-3" /> Standing / Clerk Protected
                    </span>
                  )}

                  {threadDetail.linkedGithubItem ? (
                    <span
                      data-testid="thread-linked-github-badge"
                      className="inline-flex items-center gap-1.5 rounded border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.06] px-2 py-0.5 font-mono text-[11px] text-[#0F7B6C] dark:text-[#4DAB9A]"
                    >
                      <GitPullRequest className="h-3 w-3" />
                      <button
                        type="button"
                        onClick={() => onOpenGitHubHub?.()}
                        className="font-semibold hover:underline"
                      >
                        {threadDetail.linkedGithubItem.repoFullName}#{threadDetail.linkedGithubItem.number} ({threadDetail.linkedGithubItem.state} · {threadDetail.linkedGithubItem.checksStatus})
                      </button>
                      {threadDetail.linkedGithubItem.externalUrl &&
                        isSafeUrl(threadDetail.linkedGithubItem.externalUrl) && (
                          <a
                            href={threadDetail.linkedGithubItem.externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Open on GitHub"
                            className="opacity-75 hover:opacity-100"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                    </span>
                  ) : (
                    githubItems.length > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                        <Link2 className="h-3 w-3 text-[#787774]" />
                        <select
                          aria-label="Link GitHub PR or Issue"
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) void handleLinkGithubItem(e.target.value);
                          }}
                          className="rounded border border-black/[0.1] bg-transparent px-1.5 py-0.5 font-mono text-[11px] text-[#5A5852] dark:border-white/[0.12] dark:text-[#B4B3AE]"
                        >
                          <option value="" className="bg-white dark:bg-[#252525]">
                            Link GitHub PR / Issue...
                          </option>
                          {githubItems.map((gi) => (
                            <option key={gi.id} value={gi.id} className="bg-white dark:bg-[#252525]">
                              #{gi.number} {gi.kind === 'pull_request' ? 'PR' : 'Issue'}: {gi.title.slice(0, 42)}
                            </option>
                          ))}
                        </select>
                      </span>
                    )
                  )}
                </div>

                {threadDetail.clerkFlags && threadDetail.clerkFlags.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-2 rounded border border-amber-500/30 bg-amber-50/50 px-3 py-1.5 text-[11px] text-amber-900 dark:bg-amber-950/25 dark:text-amber-300">
                    {threadDetail.clerkFlags.map((fl, i) => (
                      <span key={i} className="font-mono">
                        [{fl.code}] {fl.message}
                      </span>
                    ))}
                  </div>
                )}

                {(threadDetail.reproSteps || threadDetail.acceptanceCriteria) && (
                  <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-black/[0.07] bg-[#FBFBFA] p-3 text-xs dark:border-white/[0.08] dark:bg-[#222222] md:grid-cols-2">
                    {threadDetail.reproSteps && (
                      <div>
                        <div className="mb-1 font-semibold text-[#37352F] dark:text-white">
                          Reproduction / Context
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                          {threadDetail.reproSteps}
                        </p>
                      </div>
                    )}
                    {threadDetail.acceptanceCriteria && (
                      <div>
                        <div className="mb-1 font-semibold text-[#37352F] dark:text-white">
                          Acceptance Criteria
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                          {threadDetail.acceptanceCriteria}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Scrollable Chronological Message Feed + Thread Attachments */}
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                <AttachmentStrip
                  targetType="thread"
                  targetId={threadDetail.id}
                  wsEventTick={wsEventTick}
                  defaultUploaderName={replySender}
                  defaultUploaderType={replyProvider === 'human' ? 'user' : 'agent'}
                  heading="Attachments & Agent Error Reports"
                />

                {(threadDetail.messages ?? []).map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-lg border border-black/[0.07] bg-white p-4 dark:border-white/[0.08] dark:bg-[#202020]"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#37352F] dark:text-white">
                          {msg.senderAgent}
                        </span>
                        <span className="text-[#787774]">· {msg.senderProvider}</span>
                        <span className="font-mono text-[11px] uppercase text-[#787774]">
                          · {msg.messageType.replace('_', ' ')}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                        {new Date(msg.createdAt).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                      {renderMarkdownLines(msg.bodyMarkdown)}
                    </div>

                    {msg.artifacts.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {msg.artifacts.map((art, aIdx) => (
                          <div
                            key={aIdx}
                            className="rounded-md border border-black/[0.07] bg-[#F7F6F3] p-2.5 font-mono text-[11.5px] dark:border-white/[0.08] dark:bg-[#191919]"
                          >
                            <div className="flex items-center gap-1.5 text-[#5A5852] dark:text-[#B4B3AE]">
                              {art.kind === 'error' ? (
                                <AlertOctagon className="h-3.5 w-3.5 text-red-500" />
                              ) : art.kind === 'command' ? (
                                <Terminal className="h-3.5 w-3.5" />
                              ) : (
                                <Code2 className="h-3.5 w-3.5" />
                              )}
                              <span className="uppercase text-[10px] text-[#787774]">{art.kind}</span>
                              <span className="font-medium text-[#37352F] dark:text-white">
                                {art.label}
                              </span>
                            </div>
                            {art.content && (
                              <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap text-[11px] text-[#37352F] dark:text-[#D5D4D0]">
                                {art.content}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Structured Multi-Agent Reply & Handoff Composer */}
              <form
                onSubmit={handlePostReply}
                className="border-t border-black/[0.08] bg-[#FBFBFA] px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#202020]"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Posting agent identity"
                      value={replySender}
                      onChange={(e) => {
                        setReplySender(e.target.value);
                        const matched = KNOWN_AGENTS.find((a) => a.id === e.target.value);
                        if (matched) setReplyProvider(matched.provider);
                      }}
                      className="h-7 rounded border border-black/[0.12] bg-white px-2 font-mono text-xs text-[#37352F] outline-none dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                    >
                      {KNOWN_AGENTS.map((a) => (
                        <option key={a.id} value={a.id}>
                          as {a.id}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Message type"
                      value={replyType}
                      onChange={(e) => setReplyType(e.target.value as AgentMessageType)}
                      className="h-7 rounded border border-black/[0.12] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                    >
                      <option value="comment">Update / Note</option>
                      <option value="handoff">Handoff Packet</option>
                      <option value="blocker">Raise Blocker</option>
                      <option value="friction">Log Friction</option>
                      <option value="patch_diff">Patch / Diff</option>
                      <option value="resolution">Mark Resolution</option>
                    </select>

                    <input
                      type="text"
                      aria-label="Hand off to agent"
                      value={replyHandoffTo}
                      onChange={(e) => setReplyHandoffTo(e.target.value)}
                      placeholder="Hand off to (optional)..."
                      className="h-7 w-40 rounded border border-black/[0.12] bg-white px-2 font-mono text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919]"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="flex h-7 cursor-pointer items-center gap-1 rounded border border-black/[0.1] px-2 text-[11px] font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06]">
                      <Paperclip className="h-3 w-3" />
                      <span>
                        {replyStagedFiles.length > 0
                          ? `${replyStagedFiles.length} file${replyStagedFiles.length > 1 ? 's' : ''}`
                          : 'Attach File'}
                      </span>
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files) {
                            setReplyStagedFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowArtifactInput((v) => !v)}
                      className="flex h-7 items-center gap-1 rounded border border-black/[0.1] px-2 text-[11px] font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#B4B3AE] dark:hover:bg-white/[0.06]"
                    >
                      <Wrench className="h-3 w-3" />
                      {showArtifactInput ? 'Hide Artifact' : '+ Diff / File'}
                    </button>
                    <button
                      type="button"
                      disabled={triageLoading}
                      onClick={handleAiDraftHandoff}
                      className="flex h-7 items-center gap-1 rounded border border-[#2383E2]/40 px-2.5 text-[11px] font-medium text-[#2383E2] hover:bg-[#2383E2]/10 disabled:opacity-50"
                    >
                      {triageLoading ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      AI Draft Handoff
                    </button>
                  </div>
                </div>

                {triageError && (
                  <p className="mb-2 text-xs text-red-600 dark:text-red-400">{triageError}</p>
                )}

                {showArtifactInput && (
                  <div className="mb-2 grid grid-cols-1 gap-2 rounded-md border border-black/[0.08] bg-white p-2.5 dark:border-white/[0.1] dark:bg-[#191919] sm:grid-cols-4">
                    <select
                      aria-label="Artifact kind"
                      value={replyArtifactKind}
                      onChange={(e) => setReplyArtifactKind(e.target.value as AgentArtifact['kind'])}
                      className="h-7.5 rounded border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                    >
                      <option value="diff">Diff</option>
                      <option value="file">File</option>
                      <option value="command">Command</option>
                      <option value="error">Error</option>
                    </select>
                    <input
                      type="text"
                      value={replyArtifactLabel}
                      onChange={(e) => setReplyArtifactLabel(e.target.value)}
                      placeholder="Label (e.g. server.ts#L120 or test cmd)"
                      className="h-7.5 rounded border border-black/[0.12] bg-transparent px-2 font-mono text-xs outline-none sm:col-span-3 dark:border-white/[0.14]"
                    />
                    <textarea
                      value={replyArtifactContent}
                      onChange={(e) => setReplyArtifactContent(e.target.value)}
                      rows={2}
                      placeholder="Optional snippet, stack trace, or unified diff..."
                      className="rounded border border-black/[0.12] bg-transparent p-2 font-mono text-xs outline-none sm:col-span-4 dark:border-white/[0.14]"
                    />
                  </div>
                )}

                {replyStagedFiles.length > 0 && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    {replyStagedFiles.map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="inline-flex items-center gap-1 rounded border border-black/[0.1] bg-white px-2 py-0.5 font-mono text-[11px] text-[#37352F] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#E6E5E1]"
                      >
                        <Paperclip className="h-2.5 w-2.5 text-[#787774]" />
                        {f.name}
                        <button
                          type="button"
                          aria-label={`Remove staged file ${f.name}`}
                          onClick={() =>
                            setReplyStagedFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[#787774] hover:text-red-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {replySuggestedTags.length > 0 && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-[#787774]">
                      <Tag className="h-3 w-3 text-[#2383E2]" />
                      Auto-detected from reply:
                    </span>
                    {replySuggestedTags.slice(0, 3).map((s) => (
                      <button
                        key={s.tag}
                        type="button"
                        onClick={() => void handleToggleThreadTag(s.tag)}
                        className="inline-flex items-center gap-1 rounded border border-dashed border-[#2383E2]/45 bg-[#2383E2]/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#2383E2] hover:bg-[#2383E2]/15 dark:text-[#68A8F0]"
                      >
                        <Plus className="h-2.5 w-2.5" />
                        Add #{s.tag}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <textarea
                    aria-label="Agent reply message"
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    rows={2}
                    placeholder="Write Markdown notes, findings, blocker details, or handoff instructions..."
                    className="flex-1 resize-none rounded-md border border-black/[0.12] bg-white p-2.5 text-xs leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={postingReply || !replyBody.trim()}
                    className="flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-[#37352F] px-3.5 text-xs font-medium text-white hover:bg-[#24231F] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Post
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
      </>
      )}

      {/* New Handoff / SWE Issue Modal */}
      {showNewThreadModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowNewThreadModal(false)}
        >
          <div
            role="dialog"
            aria-label="Create new agent handoff or SWE issue"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#1E1E1E]"
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
              <h3 className="text-sm font-semibold text-[#37352F] dark:text-white">
                New Agent Handoff / SWE Issue
              </h3>
              <button
                type="button"
                onClick={() => setShowNewThreadModal(false)}
                aria-label="Close modal"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#787774] hover:bg-black/[0.06]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateThread} className="flex-1 space-y-3 overflow-y-auto p-5">
              <div>
                <label className="mb-1 block text-xs text-[#787774]">Title</label>
                <input
                  type="text"
                  required
                  value={ntTitle}
                  onChange={(e) => setNtTitle(e.target.value)}
                  placeholder="e.g. Blocker: Prisma migration lock during parallel WS reconnect"
                  className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Channel</label>
                  <select
                    value={ntChannelId}
                    onChange={(e) => setNtChannelId(e.target.value)}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                  >
                    {channels.map((ch) => (
                      <option key={ch.id} value={ch.id} className="bg-white dark:bg-[#252525]">
                        #{ch.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Kind</label>
                  <select
                    value={ntKind}
                    onChange={(e) => setNtKind(e.target.value as AgentThreadKind)}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                  >
                    <option value="handoff" className="bg-white dark:bg-[#252525]">Handoff</option>
                    <option value="blocker" className="bg-white dark:bg-[#252525]">Blocker</option>
                    <option value="friction" className="bg-white dark:bg-[#252525]">Friction</option>
                    <option value="issue" className="bg-white dark:bg-[#252525]">SWE Issue</option>
                    <option value="note" className="bg-white dark:bg-[#252525]">Note</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Priority</label>
                  <select
                    value={ntPriority}
                    onChange={(e) => setNtPriority(e.target.value as AgentThreadPriority)}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                  >
                    <option value="critical" className="bg-white dark:bg-[#252525]">Critical</option>
                    <option value="high" className="bg-white dark:bg-[#252525]">High</option>
                    <option value="medium" className="bg-white dark:bg-[#252525]">Medium</option>
                    <option value="low" className="bg-white dark:bg-[#252525]">Low</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">From Agent</label>
                  <input
                    type="text"
                    required
                    value={ntFromAgent}
                    onChange={(e) => setNtFromAgent(e.target.value)}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 font-mono text-xs outline-none dark:border-white/[0.14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Hand Off To Agent</label>
                  <input
                    type="text"
                    required
                    value={ntToAgent}
                    onChange={(e) => setNtToAgent(e.target.value)}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-3 font-mono text-xs outline-none dark:border-white/[0.14]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Git Branch</label>
                  <input
                    type="text"
                    value={ntBranch}
                    onChange={(e) => setNtBranch(e.target.value)}
                    placeholder="fix/crdt-compaction"
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none dark:border-white/[0.14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Affected Files (comma-sep)</label>
                  <input
                    type="text"
                    value={ntFiles}
                    onChange={(e) => setNtFiles(e.target.value)}
                    placeholder="server.ts, src/lib/crdt.ts"
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2.5 font-mono text-xs outline-none dark:border-white/[0.14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Linked Notion Page</label>
                  <select
                    value={ntLinkedPageId}
                    onChange={(e) => setNtLinkedPageId(e.target.value)}
                    className="h-9 w-full rounded-md border border-black/[0.12] bg-transparent px-2 text-xs outline-none dark:border-white/[0.14]"
                  >
                    <option value="" className="bg-white dark:bg-[#252525]">None</option>
                    {nonTrashedPages.map((p) => (
                      <option key={p.id} value={p.id} className="bg-white dark:bg-[#252525]">
                        {p.icon} {p.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Repro Steps / Failure Signal</label>
                  <textarea
                    value={ntRepro}
                    onChange={(e) => setNtRepro(e.target.value)}
                    rows={2}
                    placeholder="Commands or steps to reproduce..."
                    className="w-full rounded-md border border-black/[0.12] bg-transparent p-2 text-xs outline-none dark:border-white/[0.14]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#787774]">Acceptance Criteria</label>
                  <textarea
                    value={ntCriteria}
                    onChange={(e) => setNtCriteria(e.target.value)}
                    rows={2}
                    placeholder="What must pass before resolving..."
                    className="w-full rounded-md border border-black/[0.12] bg-transparent p-2 text-xs outline-none dark:border-white/[0.14]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#787774]">Handoff Details (Markdown)</label>
                <textarea
                  required
                  value={ntBody}
                  onChange={(e) => setNtBody(e.target.value)}
                  rows={4}
                  placeholder="Detail the state of work, decisions made, frictions encountered, and exact next step..."
                  className="w-full rounded-md border border-black/[0.12] bg-transparent p-2.5 text-xs leading-relaxed outline-none focus:border-[#2383E2] dark:border-white/[0.14]"
                />
              </div>

              {/* Live Auto-Tag Suggestions & Category Selector */}
              <div
                data-testid="new-handoff-autotag-box"
                className="rounded-md border border-black/[0.08] bg-[#FBFBFA] p-3 dark:border-white/[0.09] dark:bg-[#242424]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#37352F] dark:text-white">
                    <Tag className="h-3.5 w-3.5 text-[#2383E2]" />
                    Auto-Suggested Category Tags
                  </span>
                  <span className="text-[11px] text-[#787774]">
                    {ntSelectedTags.length > 0
                      ? `${ntSelectedTags.length} selected`
                      : 'Top matches applied automatically on submit'}
                  </span>
                </div>

                {ntSuggestedTags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {ntSuggestedTags.map((s) => {
                      const active = ntSelectedTags.includes(s.tag);
                      return (
                        <button
                          key={s.tag}
                          type="button"
                          data-testid={`modal-suggested-tag-${s.tag.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                          title={`${s.reason} (${s.matchedTerms.join(', ')})`}
                          onClick={() =>
                            setNtSelectedTags((prev) =>
                              prev.includes(s.tag)
                                ? prev.filter((x) => x !== s.tag)
                                : [...prev, s.tag]
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-[#2383E2] bg-[#2383E2] text-white'
                              : 'border-[#2383E2]/40 bg-[#2383E2]/[0.06] text-[#2383E2] hover:bg-[#2383E2]/15 dark:text-[#68A8F0]'
                          }`}
                        >
                          {active ? <Check className="h-2.5 w-2.5" /> : <Plus className="h-2.5 w-2.5" />}
                          {s.tag}
                          <span className="tabular-nums opacity-75">
                            {Math.round(s.confidence * 100)}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-1.5 text-[11px] text-[#787774]">
                    Type a title or handoff message (e.g. blocker, refactor, documentation, security) to scan for suggested tags.
                  </p>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-black/[0.06] pt-2 dark:border-white/[0.07]">
                  <span className="mr-1 text-[10.5px] text-[#787774]">All categories:</span>
                  {CANONICAL_HANDOFF_TAGS.map((tg) => {
                    const active = ntSelectedTags.includes(tg);
                    return (
                      <button
                        key={tg}
                        type="button"
                        onClick={() =>
                          setNtSelectedTags((prev) =>
                            prev.includes(tg) ? prev.filter((x) => x !== tg) : [...prev, tg]
                          )
                        }
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                          active
                            ? 'border-[#37352F] bg-[#37352F] text-white dark:border-[#E6E5E1] dark:bg-[#E6E5E1] dark:text-[#191919]'
                            : 'border-black/[0.09] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.1] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        #{tg}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#787774]">
                  Attach Files or Error Reports (optional)
                </label>
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-black/[0.14] p-2.5 dark:border-white/[0.16]">
                  <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded border border-black/[0.12] bg-[#F7F6F3] px-2.5 text-xs font-medium text-[#37352F] hover:bg-black/[0.06] dark:border-white/[0.14] dark:bg-[#252525] dark:text-white">
                    <Paperclip className="h-3.5 w-3.5" />
                    Choose files
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) {
                          setNtStagedFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {ntStagedFiles.length === 0 ? (
                    <span className="text-[11px] text-[#787774]">
                      Logs, crash dumps, JSON payloads, diffs, or screenshots (up to 5 MB each)
                    </span>
                  ) : (
                    ntStagedFiles.map((f, i) => (
                      <span
                        key={`${f.name}-${i}`}
                        className="inline-flex items-center gap-1 rounded border border-black/[0.1] px-2 py-0.5 font-mono text-[11px]"
                      >
                        {f.name}
                        <button
                          type="button"
                          aria-label={`Remove ${f.name}`}
                          onClick={() => setNtStagedFiles((prev) => prev.filter((_, idx) => idx !== i))}
                          className="text-[#787774] hover:text-red-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewThreadModal(false)}
                  className="h-8 rounded-md border border-black/[0.12] px-3 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ntSubmitting}
                  className="h-8 rounded-md bg-[#2383E2] px-4 text-xs font-medium text-white hover:bg-[#1A73CC] disabled:opacity-50"
                >
                  {ntSubmitting ? 'Creating...' : 'Create Handoff Thread'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
