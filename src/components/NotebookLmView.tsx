import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FilePlus2,
  FileText,
  Film,
  Headphones,
  ListChecks,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AudioOverviewSegment,
  NotebookLmArtifactRecord,
  NotebookLmArtifactType,
  NotebookLmEnterpriseConfigRecord,
  NotebookLmNotebookDetail,
  NotebookLmNotebookRecord,
  NotionPage,
  VideoOverviewSlide,
} from '../types/notion';
import { pageToMarkdown } from '../lib/markdown';
import { buildFolioPageFromNotebook } from '../lib/notebookLm';

interface NotebookLmViewProps {
  pages: Record<string, NotionPage>;
  displayName: string;
  onImportToFolioPage: (payload: { title: string; markdown: string }) => void;
  onOpenAgentBoard: () => void;
  onOpenApiRegistry: () => void;
}

const STUDIO_TOOLS: Array<{
  type: NotebookLmArtifactType;
  label: string;
  description: string;
  icon: React.ReactNode;
}> = [
  {
    type: 'video_overview',
    label: 'Video Overview',
    description: 'Narrated visual slide deck',
    icon: <Film className="h-3.5 w-3.5 text-[#2383E2]" />,
  },
  {
    type: 'audio_overview',
    label: 'Audio Overview',
    description: 'Dual-host podcast dialogue',
    icon: <Headphones className="h-3.5 w-3.5 text-[#0F7B6C]" />,
  },
  {
    type: 'briefing_doc',
    label: 'Briefing Doc',
    description: 'Executive synthesis',
    icon: <FileText className="h-3.5 w-3.5 text-amber-600" />,
  },
  {
    type: 'study_guide',
    label: 'Study Guide',
    description: 'Questions & key answers',
    icon: <BookOpen className="h-3.5 w-3.5 text-violet-600" />,
  },
  {
    type: 'faq',
    label: 'FAQ',
    description: 'Grounded Q&A brief',
    icon: <ListChecks className="h-3.5 w-3.5 text-sky-600" />,
  },
  {
    type: 'timeline',
    label: 'Timeline',
    description: 'Chronological milestones',
    icon: <ArrowRight className="h-3.5 w-3.5 text-rose-600" />,
  },
  {
    type: 'mind_map',
    label: 'Mind Map',
    description: 'Structured concept tree',
    icon: <Network className="h-3.5 w-3.5 text-emerald-600" />,
  },
];

export function NotebookLmView({
  pages,
  displayName,
  onImportToFolioPage,
  onOpenAgentBoard,
  onOpenApiRegistry,
}: NotebookLmViewProps) {
  const [notebooks, setNotebooks] = useState<NotebookLmNotebookRecord[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(null);
  const [detail, setDetail] = useState<NotebookLmNotebookDetail | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  // Create notebook modal/form
  const [showNewNotebook, setShowNewNotebook] = useState(false);
  const [newNbTitle, setNewNbTitle] = useState('');
  const [newNbDesc, setNewNbDesc] = useState('');

  // Add source form
  const [showAddSource, setShowAddSource] = useState(false);
  const [sourceMode, setSourceMode] = useState<'folio_page' | 'text' | 'url'>('folio_page');
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcContent, setSrcContent] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Grounded Q&A
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  // Studio generation
  const [focusPrompt, setFocusPrompt] = useState('');
  const [generatingType, setGeneratingType] = useState<NotebookLmArtifactType | null>(null);

  // Video Overview player state
  const [slideIdx, setSlideIdx] = useState(0);
  const [isPlayingVideo, setIsPlayingVideo] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  // Enterprise connector drawer
  const [showEnterprise, setShowEnterprise] = useState(false);
  const [enterpriseCfg, setEnterpriseCfg] = useState<NotebookLmEnterpriseConfigRecord | null>(null);
  const [entEnabled, setEntEnabled] = useState(false);
  const [entProjectId, setEntProjectId] = useState('');
  const [entLocation, setEntLocation] = useState('global');
  const [entHost, setEntHost] = useState('discoveryengine.googleapis.com');
  const [entToken, setEntToken] = useState('');
  const [syncingEnt, setSyncingEnt] = useState(false);

  const availablePages = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [pages]
  );

  useEffect(() => {
    if (!selectedPageId && availablePages.length > 0) {
      setSelectedPageId(availablePages[0].id);
    }
  }, [availablePages, selectedPageId]);

  const loadLibrary = useCallback(async (selectId?: string) => {
    try {
      const resp = await fetch('/api/notebooklm/notebooks');
      const data = (await resp.json()) as { notebooks?: NotebookLmNotebookRecord[] };
      const list = Array.isArray(data.notebooks) ? data.notebooks : [];
      setNotebooks(list);
      const target = selectId ?? activeNotebookId ?? list[0]?.id ?? null;
      if (target) {
        setActiveNotebookId(target);
      }
    } finally {
      setLoading(false);
    }
  }, [activeNotebookId]);

  const loadDetail = useCallback(async (id: string) => {
    const resp = await fetch(`/api/notebooklm/notebooks/${encodeURIComponent(id)}`);
    if (!resp.ok) return;
    const data = (await resp.json()) as { notebook?: NotebookLmNotebookDetail };
    if (data.notebook) {
      setDetail(data.notebook);
      setSelectedArtifactId((prev) =>
        prev && data.notebook!.artifacts.some((a) => a.id === prev)
          ? prev
          : data.notebook!.artifacts[0]?.id ?? null
      );
      setSlideIdx(0);
      setIsPlayingVideo(false);
      setIsPlayingAudio(false);
    }
  }, []);

  const loadEnterpriseConfig = useCallback(async () => {
    const resp = await fetch('/api/notebooklm/enterprise-config');
    if (!resp.ok) return;
    const data = (await resp.json()) as { config?: NotebookLmEnterpriseConfigRecord };
    if (data.config) {
      setEnterpriseCfg(data.config);
      setEntEnabled(data.config.enabled);
      setEntProjectId(data.config.projectId);
      setEntLocation(data.config.location);
      setEntHost(data.config.endpointHost);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
    void loadEnterpriseConfig();
  }, [loadLibrary, loadEnterpriseConfig]);

  useEffect(() => {
    if (activeNotebookId) {
      void loadDetail(activeNotebookId);
    }
  }, [activeNotebookId, loadDetail]);

  const selectedArtifact: NotebookLmArtifactRecord | null = useMemo(() => {
    if (!detail) return null;
    return detail.artifacts.find((a) => a.id === selectedArtifactId) ?? detail.artifacts[0] ?? null;
  }, [detail, selectedArtifactId]);

  const videoSlides: VideoOverviewSlide[] = useMemo(() => {
    if (!selectedArtifact || selectedArtifact.artifactType !== 'video_overview') return [];
    const raw = selectedArtifact.structuredJson?.slides;
    return Array.isArray(raw) ? (raw as VideoOverviewSlide[]) : [];
  }, [selectedArtifact]);

  const audioSegments: AudioOverviewSegment[] = useMemo(() => {
    if (!selectedArtifact || selectedArtifact.artifactType !== 'audio_overview') return [];
    const raw = selectedArtifact.structuredJson?.segments;
    return Array.isArray(raw) ? (raw as AudioOverviewSegment[]) : [];
  }, [selectedArtifact]);

  // Stop speech synthesis on unmount or artifact switch
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [selectedArtifactId]);

  // Auto-advance Video Overview playback with optional Web Speech narration
  useEffect(() => {
    if (!isPlayingVideo || videoSlides.length === 0) return;
    const slide = videoSlides[slideIdx];
    if (!slide) {
      setIsPlayingVideo(false);
      return;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(slide.narrationScript);
      utter.rate = 1.03;
      utter.onend = () => {
        if (slideIdx + 1 < videoSlides.length) {
          setSlideIdx((i) => i + 1);
        } else {
          setIsPlayingVideo(false);
        }
      };
      window.speechSynthesis.speak(utter);
      return () => {
        window.speechSynthesis.cancel();
      };
    }

    const timer = globalThis.setTimeout(() => {
      if (slideIdx + 1 < videoSlides.length) {
        setSlideIdx((i) => i + 1);
      } else {
        setIsPlayingVideo(false);
      }
    }, 5000);
    return () => globalThis.clearTimeout(timer);
  }, [isPlayingVideo, slideIdx, videoSlides]);

  const handleToggleAudioOverview = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setNotice('Audio script ready below (speech synthesis is unavailable in this browser).');
      return;
    }
    if (isPlayingAudio) {
      window.speechSynthesis.cancel();
      setIsPlayingAudio(false);
      return;
    }
    window.speechSynthesis.cancel();
    const combined = audioSegments.map((s) => `${s.speaker} says: ${s.text}`).join(' ');
    const utter = new SpeechSynthesisUtterance(combined);
    utter.rate = 1.02;
    utter.onend = () => setIsPlayingAudio(false);
    setIsPlayingAudio(true);
    window.speechSynthesis.speak(utter);
  };

  const handleCreateNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNbTitle.trim()) return;
    const resp = await fetch('/api/notebooklm/notebooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newNbTitle.trim(), description: newNbDesc.trim() }),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { notebook: NotebookLmNotebookRecord };
    setNewNbTitle('');
    setNewNbDesc('');
    setShowNewNotebook(false);
    await loadLibrary(data.notebook.id);
    setActiveNotebookId(data.notebook.id);
    setNotice(`Created notebook "${data.notebook.title}".`);
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNotebookId) return;

    let payload: Record<string, unknown>;
    if (sourceMode === 'folio_page') {
      const page = pages[selectedPageId];
      if (!page) return;
      const md = pageToMarkdown(page);
      payload = {
        title: page.title || 'Untitled Folio Page',
        sourceType: 'folio_page',
        linkedPageId: page.id,
        contentText: md || page.title,
      };
    } else {
      if (!srcTitle.trim() || !srcContent.trim()) return;
      payload = {
        title: srcTitle.trim(),
        sourceType: sourceMode === 'url' ? 'url' : 'markdown',
        originUrl: sourceMode === 'url' && srcUrl.trim() ? srcUrl.trim() : null,
        contentText: srcContent.trim(),
      };
    }

    const resp = await fetch(`/api/notebooklm/notebooks/${encodeURIComponent(activeNotebookId)}/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) return;
    setSrcTitle('');
    setSrcUrl('');
    setSrcContent('');
    setShowAddSource(false);
    await loadDetail(activeNotebookId);
    await loadLibrary(activeNotebookId);
    setNotice('Added source to notebook filesystem.');
  };

  const handleUploadSourceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeNotebookId) return;
    const text = await file.text();
    const resp = await fetch(`/api/notebooklm/notebooks/${encodeURIComponent(activeNotebookId)}/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: file.name,
        sourceType: 'file',
        mimeType: file.type || 'text/plain',
        contentText: text.slice(0, 180_000),
      }),
    });
    e.target.value = '';
    if (resp.ok) {
      await loadDetail(activeNotebookId);
      await loadLibrary(activeNotebookId);
      setNotice(`Uploaded "${file.name}" into notebook sources.`);
    }
  };

  const handleDeleteSource = async (sourceId: string) => {
    if (!activeNotebookId) return;
    await fetch(`/api/notebooklm/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' });
    await loadDetail(activeNotebookId);
    await loadLibrary(activeNotebookId);
  };

  const handleAskQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNotebookId || !question.trim()) return;
    setAsking(true);
    try {
      const resp = await fetch(`/api/notebooklm/notebooks/${encodeURIComponent(activeNotebookId)}/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: question.trim(), askedBy: displayName || 'workspace-user' }),
      });
      if (resp.ok) {
        setQuestion('');
        await loadDetail(activeNotebookId);
      }
    } finally {
      setAsking(false);
    }
  };

  const handleGenerateArtifact = async (artifactType: NotebookLmArtifactType) => {
    if (!activeNotebookId) return;
    setGeneratingType(artifactType);
    try {
      const resp = await fetch(`/api/notebooklm/notebooks/${encodeURIComponent(activeNotebookId)}/artifacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artifactType,
          focusPrompt: focusPrompt.trim() || undefined,
          generatedBy: displayName || 'folio-studio',
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { artifact: NotebookLmArtifactRecord };
        await loadDetail(activeNotebookId);
        await loadLibrary(activeNotebookId);
        setSelectedArtifactId(data.artifact.id);
        setSlideIdx(0);
        setNotice(`Generated "${data.artifact.title}".`);
      }
    } finally {
      setGeneratingType(null);
    }
  };

  const handleImportToFolioPage = () => {
    if (!detail) return;
    const packaged = buildFolioPageFromNotebook(
      detail.title,
      detail.sources,
      selectedArtifact
        ? {
            title: selectedArtifact.title,
            artifactType: selectedArtifact.artifactType,
            contentMarkdown: selectedArtifact.contentMarkdown,
          }
        : null
    );
    onImportToFolioPage(packaged);
  };

  const handleSendToAgentBoard = async () => {
    if (!detail) return;
    const resp = await fetch(
      `/api/notebooklm/notebooks/${encodeURIComponent(detail.id)}/import-to-board`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artifactId: selectedArtifact?.id,
          actor: displayName || 'workspace-user',
        }),
      }
    );
    if (resp.ok) {
      const data = (await resp.json()) as { title: string; channelSlug: string };
      setNotice(`Imported "${data.title}" into Agent Board (#${data.channelSlug}) with attached Markdown artifact.`);
    }
  };

  const handleSaveEnterpriseConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await fetch('/api/notebooklm/enterprise-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: entEnabled,
        projectId: entProjectId,
        location: entLocation,
        endpointHost: entHost,
        accessToken: entToken.trim() || undefined,
      }),
    });
    const data = (await resp.json()) as { config?: NotebookLmEnterpriseConfigRecord; error?: string };
    if (!resp.ok) {
      setNotice(data.error || 'Failed to save Enterprise configuration.');
      return;
    }
    if (data.config) setEnterpriseCfg(data.config);
    setEntToken('');
    setNotice('Saved Google NotebookLM Enterprise API configuration (token encrypted at rest).');
  };

  const handleSyncEnterprise = async () => {
    setSyncingEnt(true);
    try {
      const resp = await fetch('/api/notebooklm/enterprise-sync', { method: 'POST' });
      const data = (await resp.json()) as { ok?: boolean; statusMessage?: string };
      setNotice(data.statusMessage || 'Sync completed.');
      await loadEnterpriseConfig();
      await loadLibrary();
    } finally {
      setSyncingEnt(false);
    }
  };

  const activeSlide = videoSlides[slideIdx] ?? videoSlides[0] ?? null;

  return (
    <div data-testid="notebooklm-view" className="mx-auto flex h-full max-w-[1440px] flex-col px-6 py-5">
      {/* Top Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.08] pb-4 dark:border-white/[0.09]">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-[#37352F] dark:text-white">
              NotebookLM Library &amp; Agent Studio
            </h1>
            <span className="font-mono text-xs text-[#787774] dark:text-[#9B9A97]">
              · {notebooks.length} notebooks · 6 MCP tools live
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            Browse notebooks, ground Q&amp;A with inline citations, generate Video &amp; Audio Overviews, sync Google NotebookLM Enterprise, and let agents operate inside your notebook environment.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="nlm-enterprise-btn"
            onClick={() => setShowEnterprise((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#E6E5E1]"
          >
            <Cloud className="h-3.5 w-3.5 text-[#2383E2]" />
            Enterprise Connector
          </button>

          <button
            type="button"
            onClick={onOpenApiRegistry}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.03] dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#E6E5E1]"
          >
            <Bot className="h-3.5 w-3.5 text-[#0F7B6C]" />
            Agent MCP Tools
          </button>

          <button
            type="button"
            data-testid="nlm-new-notebook-btn"
            onClick={() => setShowNewNotebook((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1A73CC]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Notebook
          </button>
        </div>
      </div>

      {notice && (
        <div className="mb-3 flex items-center justify-between rounded-md border border-[#2383E2]/30 bg-[#2383E2]/[0.07] px-3.5 py-2 text-xs text-[#1A5FA8] dark:text-[#7EB9F0]">
          <span>{notice}</span>
          <div className="flex items-center gap-3">
            {notice.includes('Agent Board') && (
              <button type="button" onClick={onOpenAgentBoard} className="font-semibold underline">
                Open Agent Board
              </button>
            )}
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* New Notebook Inline Form */}
      {showNewNotebook && (
        <form
          onSubmit={handleCreateNotebook}
          className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-black/[0.09] bg-[#FBFBFA] p-3 dark:border-white/[0.1] dark:bg-[#202020]"
        >
          <input
            type="text"
            data-testid="nlm-new-title-input"
            value={newNbTitle}
            onChange={(e) => setNewNbTitle(e.target.value)}
            placeholder="Notebook title (e.g. Q1 Product Research)..."
            required
            className="h-8 min-w-[220px] flex-1 rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
          />
          <input
            type="text"
            value={newNbDesc}
            onChange={(e) => setNewNbDesc(e.target.value)}
            placeholder="Short description (optional)..."
            className="h-8 min-w-[220px] flex-1 rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
          />
          <button
            type="submit"
            className="h-8 rounded bg-[#37352F] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#E6E5E1] dark:text-[#191919]"
          >
            Create Notebook
          </button>
          <button
            type="button"
            onClick={() => setShowNewNotebook(false)}
            className="h-8 px-2 text-xs text-[#787774]"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Google NotebookLM Enterprise API Connector Drawer */}
      {showEnterprise && (
        <form
          onSubmit={handleSaveEnterpriseConfig}
          data-testid="nlm-enterprise-panel"
          className="mb-4 rounded-lg border border-black/[0.09] bg-[#FBFBFA] p-4 dark:border-white/[0.1] dark:bg-[#202020]"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-[#37352F] dark:text-white">
                Google NotebookLM Enterprise API Connector (Discovery Engine)
              </h2>
              <p className="text-[11px] text-[#787774] dark:text-[#9B9A97]">
                Connect a Google Cloud Discovery Engine project with OAuth scope{' '}
                <code className="font-mono text-[10.5px]">https://www.googleapis.com/auth/notebook</code> to sync remote Enterprise notebooks. Local Grounded Studio always works offline without an Enterprise license.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowEnterprise(false)}
              className="rounded p-1 text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
            <label className="space-y-1 text-[11px] text-[#787774]">
              <span>GCP Project ID</span>
              <input
                type="text"
                value={entProjectId}
                onChange={(e) => setEntProjectId(e.target.value)}
                placeholder="my-gcp-project-id"
                className="h-8 w-full rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#787774]">
              <span>Location</span>
              <input
                type="text"
                value={entLocation}
                onChange={(e) => setEntLocation(e.target.value)}
                placeholder="global"
                className="h-8 w-full rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#787774]">
              <span>API Host (allowlisted googleapis.com)</span>
              <input
                type="text"
                value={entHost}
                onChange={(e) => setEntHost(e.target.value)}
                className="h-8 w-full rounded border border-black/[0.1] bg-white px-2.5 font-mono text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
              />
            </label>
            <label className="space-y-1 text-[11px] text-[#787774]">
              <span>OAuth Bearer Token {enterpriseCfg?.hasAccessToken ? '(stored encrypted)' : ''}</span>
              <input
                type="password"
                value={entToken}
                onChange={(e) => setEntToken(e.target.value)}
                placeholder={enterpriseCfg?.hasAccessToken ? '•••••••• (leave blank to keep)' : 'ya29.a0...'}
                className="h-8 w-full rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-[#37352F] dark:text-[#E6E5E1]">
              <input
                type="checkbox"
                checked={entEnabled}
                onChange={(e) => setEntEnabled(e.target.checked)}
                className="rounded accent-[#2383E2]"
              />
              Enable Enterprise API Sync · Status: <span className="font-mono text-[11px] text-[#787774]">{enterpriseCfg?.lastSyncStatus}</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="h-8 rounded bg-[#37352F] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                Save Config
              </button>
              <button
                type="button"
                disabled={syncingEnt}
                onClick={handleSyncEnterprise}
                className="inline-flex h-8 items-center gap-1.5 rounded border border-[#2383E2]/40 bg-[#2383E2]/10 px-3 text-xs font-medium text-[#1A5FA8] whitespace-nowrap shrink-0 dark:text-[#7EB9F0]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingEnt ? 'animate-spin' : ''}`} />
                Sync Remote Notebooks
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main 3-Column NotebookLM Environment */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-[#787774]">
          Loading NotebookLM Library...
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-12">
          {/* PANE 1: LIBRARY + SOURCES FILESYSTEM (3 cols) */}
          <div className="flex flex-col gap-4 xl:col-span-3">
            {/* Notebook Library Switcher */}
            <div className="rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#787774]">
                  Notebook Library
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#9B9A97]">
                  {notebooks.length}
                </span>
              </div>
              <div className="space-y-1">
                {notebooks.map((nb) => {
                  const isActive = nb.id === activeNotebookId;
                  return (
                    <button
                      key={nb.id}
                      type="button"
                      data-testid={`nlm-notebook-item-${nb.slug}`}
                      onClick={() => setActiveNotebookId(nb.id)}
                      className={`flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-[#2383E2]/[0.1] text-[#1A5FA8] dark:text-[#7EB9F0]'
                          : 'text-[#37352F] hover:bg-black/[0.04] dark:text-[#E6E5E1] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">
                          {nb.icon} {nb.title}
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                          {nb.sourceCount} sources · {nb.artifactCount} studio
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-[#787774]">
                        {nb.syncMode === 'enterprise_synced' ? 'GCP' : 'Local'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Notebook Sources Filesystem */}
            <div className="flex flex-1 flex-col rounded-lg border border-black/[0.08] bg-white p-3 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#787774]">
                  Sources Filesystem ({detail?.sources.length ?? 0})
                </span>
                <div className="flex items-center gap-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.txt,.csv,.json,.log"
                    className="hidden"
                    onChange={handleUploadSourceFile}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Upload text/markdown/csv file"
                    className="inline-flex h-6 items-center gap-1 rounded border border-black/[0.09] px-1.5 text-[11px] text-[#5A5852] hover:text-[#37352F] dark:border-white/[0.1] dark:text-[#B4B3AE]"
                  >
                    <Upload className="h-3 w-3" />
                    File
                  </button>
                  <button
                    type="button"
                    data-testid="nlm-add-source-btn"
                    onClick={() => setShowAddSource((v) => !v)}
                    className="inline-flex h-6 items-center gap-1 rounded bg-[#37352F] px-2 text-[11px] font-medium text-white dark:bg-[#E6E5E1] dark:text-[#191919]"
                  >
                    <Plus className="h-3 w-3" />
                    Add
                  </button>
                </div>
              </div>

              {showAddSource && (
                <form
                  onSubmit={handleAddSource}
                  className="mb-3 space-y-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] p-2.5 dark:border-white/[0.09] dark:bg-[#252525]"
                >
                  <div className="flex gap-1 text-[11px]">
                    {(
                      [
                        { id: 'folio_page', label: 'Folio Page' },
                        { id: 'text', label: 'Markdown / Note' },
                        { id: 'url', label: 'URL Excerpt' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSourceMode(m.id)}
                        className={`rounded px-2 py-0.5 font-medium ${
                          sourceMode === m.id
                            ? 'bg-[#2383E2] text-white'
                            : 'text-[#787774] hover:text-[#37352F] dark:hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {sourceMode === 'folio_page' ? (
                    <select
                      aria-label="Select Folio page to import"
                      value={selectedPageId}
                      onChange={(e) => setSelectedPageId(e.target.value)}
                      className="h-8 w-full rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] dark:border-white/[0.12] dark:bg-[#1E1E1E] dark:text-white"
                    >
                      {availablePages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.icon} {p.title || 'Untitled'}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <>
                      <input
                        type="text"
                        value={srcTitle}
                        onChange={(e) => setSrcTitle(e.target.value)}
                        placeholder="Source title..."
                        required
                        className="h-7 w-full rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#1E1E1E] dark:text-white"
                      />
                      {sourceMode === 'url' && (
                        <input
                          type="url"
                          value={srcUrl}
                          onChange={(e) => setSrcUrl(e.target.value)}
                          placeholder="https://..."
                          className="h-7 w-full rounded border border-black/[0.1] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#1E1E1E] dark:text-white"
                        />
                      )}
                      <textarea
                        rows={3}
                        value={srcContent}
                        onChange={(e) => setSrcContent(e.target.value)}
                        placeholder="Paste source text, notes, or transcript..."
                        required
                        className="w-full rounded border border-black/[0.1] bg-white p-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#1E1E1E] dark:text-white"
                      />
                    </>
                  )}
                  <button
                    type="submit"
                    className="h-7 w-full rounded bg-[#2383E2] text-xs font-medium text-white"
                  >
                    Ingest Source
                  </button>
                </form>
              )}

              <div className="space-y-2 overflow-y-auto">
                {(detail?.sources ?? []).map((src) => (
                  <div
                    key={src.id}
                    className="group rounded-md border border-black/[0.07] bg-[#FBFBFA] p-2.5 dark:border-white/[0.08] dark:bg-[#232323]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]">
                          {src.title}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#787774] tabular-nums">
                          {src.sourceType} · {src.wordCount} words
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteSource(src.id)}
                        aria-label={`Remove source ${src.title}`}
                        className="rounded p-1 text-[#9B9A97] opacity-0 hover:text-rose-600 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                      {src.contentText}
                    </p>
                  </div>
                ))}
                {(detail?.sources.length ?? 0) === 0 && (
                  <p className="py-6 text-center text-xs text-[#787774]">
                    No sources yet. Upload a file or import a Folio page.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* PANE 2: GROUNDED Q&A CHAT WITH INLINE CITATIONS (4 cols) */}
          <div className="flex flex-col rounded-lg border border-black/[0.08] bg-white p-4 xl:col-span-4 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
            <div className="mb-3 flex items-center justify-between border-b border-black/[0.06] pb-2.5 dark:border-white/[0.07]">
              <div>
                <h2 className="text-xs font-semibold text-[#37352F] dark:text-white">
                  Grounded Notebook Chat
                </h2>
                <p className="text-[11px] text-[#787774]">
                  Answers anchored strictly to {detail?.sources.length ?? 0} indexed sources
                </p>
              </div>
              <span className="font-mono text-[10.5px] text-[#0F7B6C] dark:text-[#4DAB9A]">
                [Source N] cited
              </span>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto pr-1">
              {(detail?.queries ?? []).map((q) => (
                <div
                  key={q.id}
                  data-testid="nlm-query-entry"
                  className="space-y-2 rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#232323]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#37352F] dark:text-white">
                    <span>{q.question}</span>
                    <span className="shrink-0 font-mono text-[10px] font-normal text-[#9B9A97]">
                      {q.askedBy}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap text-xs leading-relaxed text-[#45433D] dark:text-[#CCCCCC]">
                    {q.answerMarkdown}
                  </div>
                  {q.citations.length > 0 && (
                    <div className="space-y-1 border-t border-black/[0.06] pt-2 dark:border-white/[0.07]">
                      {q.citations.map((cit) => (
                        <div
                          key={`${q.id}-${cit.index}`}
                          className="text-[11px] text-[#5A5852] dark:text-[#A5A4A0]"
                        >
                          <span className="font-mono font-semibold text-[#2383E2]">
                            [Source {cit.index}]
                          </span>{' '}
                          <span className="font-medium text-[#37352F] dark:text-[#E6E5E1]">
                            {cit.sourceTitle}:
                          </span>{' '}
                          {cit.excerpt}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {(detail?.queries.length ?? 0) === 0 && (
                <div className="py-10 text-center text-xs text-[#787774]">
                  Ask a question across your notebook sources below.
                </div>
              )}
            </div>

            <form
              onSubmit={handleAskQuestion}
              className="mt-3 flex items-center gap-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]"
            >
              <input
                type="text"
                data-testid="nlm-query-input"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={`Ask ${detail?.title ?? 'notebook'}...`}
                className="h-9 flex-1 rounded-md border border-black/[0.1] bg-transparent px-3 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:text-white"
              />
              <button
                type="submit"
                data-testid="nlm-query-submit"
                disabled={asking || !question.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1A73CC] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Ask
              </button>
            </form>
          </div>

          {/* PANE 3: NOTEBOOKLM STUDIO (VIDEO OVERVIEW, AUDIO OVERVIEW, ARTIFACTS & IMPORT) (5 cols) */}
          <div className="flex flex-col gap-3 rounded-lg border border-black/[0.08] bg-white p-4 xl:col-span-5 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-2.5 dark:border-white/[0.07]">
              <div>
                <h2 className="text-xs font-semibold text-[#37352F] dark:text-white">
                  NotebookLM Studio · Produce &amp; Import to Folio
                </h2>
                <p className="text-[11px] text-[#787774]">
                  Generate Video Overviews, Audio Overviews &amp; study artifacts — callable by you or MCP agents
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="nlm-import-folio-page-btn"
                  onClick={handleImportToFolioPage}
                  className="inline-flex h-7 items-center gap-1 rounded border border-black/[0.1] bg-[#FBFBFA] px-2 text-[11px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:border-white/[0.12] dark:bg-[#262626] dark:text-white"
                >
                  <FilePlus2 className="h-3.5 w-3.5 text-[#2383E2]" />
                  Import to Page
                </button>
                <button
                  type="button"
                  data-testid="nlm-import-agent-board-btn"
                  onClick={handleSendToAgentBoard}
                  className="inline-flex h-7 items-center gap-1 rounded bg-[#0F7B6C] px-2.5 text-[11px] font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#0B6256]"
                >
                  <Bot className="h-3.5 w-3.5" />
                  Send to Board
                </button>
              </div>
            </div>

            {/* Focus Instruction + 7 Studio Tool Buttons */}
            <div className="space-y-2">
              <div className="relative flex items-center">
                <Sparkles className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#2383E2]" />
                <input
                  type="text"
                  value={focusPrompt}
                  onChange={(e) => setFocusPrompt(e.target.value)}
                  placeholder="Optional focus prompt for Video/Audio Overview or Briefing..."
                  className="h-8 w-full rounded-md border border-black/[0.09] bg-[#FBFBFA] pl-8 pr-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#232323] dark:text-white"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STUDIO_TOOLS.map((tool) => (
                  <button
                    key={tool.type}
                    type="button"
                    data-testid={`nlm-gen-${tool.type}`}
                    disabled={generatingType !== null}
                    onClick={() => handleGenerateArtifact(tool.type)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.08] bg-[#FBFBFA] px-2.5 py-1.5 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:border-[#2383E2]/45 hover:bg-[#2383E2]/[0.05] disabled:opacity-50 dark:border-white/[0.09] dark:bg-[#232323] dark:text-[#E6E5E1]"
                  >
                    {tool.icon}
                    <span>
                      {generatingType === tool.type ? 'Building...' : tool.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Generated Artifacts Tabs */}
            {(detail?.artifacts.length ?? 0) > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto border-b border-black/[0.06] pb-2 dark:border-white/[0.07]">
                {detail!.artifacts.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => {
                      setSelectedArtifactId(art.id);
                      setSlideIdx(0);
                      setIsPlayingVideo(false);
                      setIsPlayingAudio(false);
                    }}
                    className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      selectedArtifact?.id === art.id
                        ? 'bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]'
                        : 'bg-black/[0.04] text-[#5A5852] hover:text-[#37352F] dark:bg-white/[0.06] dark:text-[#B4B3AE]'
                    }`}
                  >
                    {art.title.split('·')[0].trim()}
                  </button>
                ))}
              </div>
            )}

            {/* Artifact Viewer: Interactive Video Overview / Audio Overview / Markdown Doc */}
            <div className="flex-1 overflow-y-auto">
              {selectedArtifact?.artifactType === 'video_overview' && activeSlide ? (
                <div data-testid="nlm-video-player" className="space-y-3">
                  {/* 16:9 Editorial Slide Stage */}
                  <div
                    className="relative flex min-h-[210px] flex-col justify-between overflow-hidden rounded-lg border border-black/[0.1] bg-[#161922] p-5 text-white"
                    style={{
                      borderTopWidth: '3px',
                      borderTopColor: activeSlide.accentColor || '#2383E2',
                    }}
                  >
                    <div className="flex items-center justify-between text-[11px] text-white/65">
                      <span className="font-mono uppercase tracking-wider">
                        Slide {activeSlide.slideNumber} / {videoSlides.length}
                      </span>
                      <span className="font-mono tabular-nums">{activeSlide.durationSec}s</span>
                    </div>

                    <div className="my-3">
                      <h3 className="text-base font-bold tracking-tight text-white">
                        {activeSlide.title}
                      </h3>
                      <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-white/85">
                        {activeSlide.bulletPoints.map((bp, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span
                              className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: activeSlide.accentColor || '#2383E2' }}
                            />
                            <span>{bp}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[10.5px] text-white/60">
                      <span className="truncate">Visual: {activeSlide.visualCue}</span>
                      <span className="font-mono">
                        Cited: {activeSlide.citations.join(', ')}
                      </span>
                    </div>
                  </div>

                  {/* Playback Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] px-3 py-2 dark:border-white/[0.09] dark:bg-[#232323]">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlayingVideo(false);
                          setSlideIdx((i) => Math.max(0, i - 1));
                        }}
                        disabled={slideIdx === 0}
                        aria-label="Previous slide"
                        className="rounded p-1 text-[#5A5852] hover:bg-black/[0.06] disabled:opacity-35 dark:text-[#B4B3AE]"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        data-testid="nlm-video-play-btn"
                        onClick={() => setIsPlayingVideo((v) => !v)}
                        className="inline-flex h-7 items-center gap-1.5 rounded bg-[#2383E2] px-2.5 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1A73CC]"
                      >
                        {isPlayingVideo ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        {isPlayingVideo ? 'Pause' : 'Play Video'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlayingVideo(false);
                          setSlideIdx((i) => Math.min(videoSlides.length - 1, i + 1));
                        }}
                        disabled={slideIdx >= videoSlides.length - 1}
                        aria-label="Next slide"
                        className="rounded p-1 text-[#5A5852] hover:bg-black/[0.06] disabled:opacity-35 dark:text-[#B4B3AE]"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-[#787774]">
                      {selectedArtifact.summary}
                    </span>
                  </div>

                  {/* Voiceover Script */}
                  <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3 text-xs leading-relaxed text-[#45433D] dark:border-white/[0.08] dark:bg-[#232323] dark:text-[#CCCCCC]">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#787774]">
                      <Volume2 className="h-3.5 w-3.5 text-[#2383E2]" />
                      Narration Script (Slide {activeSlide.slideNumber})
                    </div>
                    {activeSlide.narrationScript}
                  </div>
                </div>
              ) : selectedArtifact?.artifactType === 'audio_overview' && audioSegments.length > 0 ? (
                <div data-testid="nlm-audio-player" className="space-y-3">
                  <div className="flex items-center justify-between gap-2 rounded-md border border-black/[0.08] bg-[#FBFBFA] p-3 dark:border-white/[0.09] dark:bg-[#232323]">
                    <div>
                      <div className="text-xs font-semibold text-[#37352F] dark:text-white">
                        {selectedArtifact.title}
                      </div>
                      <div className="text-[11px] text-[#787774]">{selectedArtifact.summary}</div>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleAudioOverview}
                      className="inline-flex h-8 items-center gap-1.5 rounded bg-[#0F7B6C] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0"
                    >
                      {isPlayingAudio ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {isPlayingAudio ? 'Stop Audio' : 'Play Podcast'}
                    </button>
                  </div>

                  <div className="space-y-2">
                    {audioSegments.map((seg, idx) => (
                      <div
                        key={idx}
                        className="rounded-md border border-black/[0.06] bg-[#FBFBFA] p-2.5 text-xs leading-relaxed dark:border-white/[0.07] dark:bg-[#232323]"
                      >
                        <span
                          className={`mr-2 font-mono text-[11px] font-semibold ${
                            seg.speaker === 'Host A'
                              ? 'text-[#2383E2]'
                              : 'text-[#0F7B6C] dark:text-[#4DAB9A]'
                          }`}
                        >
                          {seg.speaker}:
                        </span>
                        <span className="text-[#37352F] dark:text-[#E6E5E1]">{seg.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : selectedArtifact ? (
                <div className="rounded-md border border-black/[0.07] bg-[#FBFBFA] p-3.5 dark:border-white/[0.08] dark:bg-[#232323]">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                      {selectedArtifact.title}
                    </span>
                    <span className="font-mono text-[10.5px] text-[#787774]">
                      by {selectedArtifact.generatedBy}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#45433D] dark:text-[#CCCCCC]">
                    {selectedArtifact.contentMarkdown}
                  </pre>
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-[#787774]">
                  Click any Studio tool above to generate a Video Overview, Audio Overview, Briefing Doc, or Mind Map.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
