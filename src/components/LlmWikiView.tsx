import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookMarked,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FilePlus2,
  FileText,
  Layers,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import { pageToMarkdown } from '../lib/markdown';
import type {
  WikiArticleCategory,
  WikiArticleRecord,
  WikiLintReport,
  WikiLogEntryRecord,
  WikiRawSourceRecord,
  WikiSourceType,
} from '../lib/llmWiki';

type WikiTab = 'articles' | 'sources' | 'query' | 'lint' | 'index_log' | 'schema';

interface WikiConfigRecord {
  id: string;
  name: string;
  schemaMarkdown: string;
  autoUpdateIndex: boolean;
  requireSourceImmutability: boolean;
  updatedAt: string;
}

interface WikiOverviewResponse {
  config: WikiConfigRecord;
  sources: WikiRawSourceRecord[];
  articles: WikiArticleRecord[];
  logs: WikiLogEntryRecord[];
  indexMarkdown: string;
  logMarkdown: string;
  lint: WikiLintReport;
  stats: {
    rawSourceCount: number;
    ingestedSourceCount: number;
    articleCount: number;
    crossLinkCount: number;
    logCount: number;
    lintHealthScore: number;
    lintIssueCount: number;
  };
}

interface QueryResponse {
  question: string;
  answerMarkdown: string;
  citedSlugs: string[];
  citedSourceSlugs: string[];
  suggestedTitle: string;
  suggestedSlug: string;
  compilerMode: 'ai' | 'deterministic';
  providerUsed: string;
  compoundedArticle: WikiArticleRecord | null;
}

interface LlmWikiViewProps {
  pages: Record<string, NotionPage>;
  displayName: string;
  eventTick?: number;
  onExportArticleToFolioPage: (payload: { title: string; markdown: string; tags: string[] }) => void;
  onOpenApiRegistry?: () => void;
}

const CATEGORY_LABELS: Record<WikiArticleCategory, string> = {
  overview: 'Overview',
  concept: 'Concept',
  entity: 'Entity',
  synthesis: 'Synthesis',
  comparison: 'Comparison',
  source_summary: 'Source Summary',
};

function renderInlineWikiText(
  text: string,
  articlesBySlug: Map<string, WikiArticleRecord>,
  onOpenSlug: (slug: string) => void
): React.ReactNode {
  const tokenRegex = /(\[\[[^\]]+\]\]|`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const inner = part.slice(2, -2);
      const [rawSlug, alias] = inner.split('|').map((s) => s.trim());
      const normSlug = rawSlug
        .toLowerCase()
        .replace(/[^a-z0-9\s_-]+/g, '')
        .trim()
        .replace(/[\s_]+/g, '-');
      const target = articlesBySlug.get(normSlug);
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onOpenSlug(normSlug)}
          className={`inline font-medium underline decoration-dotted underline-offset-2 transition-colors ${
            target
              ? 'text-[#2383E2] hover:text-[#1B6EC2]'
              : 'text-amber-700 hover:text-amber-800 dark:text-amber-400'
          }`}
          title={target ? `Open [[${target.slug}]] (${target.title})` : `Missing wiki article: ${normSlug}`}
        >
          {alias || target?.title || rawSlug}
        </button>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-black/[0.06] px-1 py-0.5 font-mono text-[12px] text-[#37352F] dark:bg-white/[0.1] dark:text-[#E6E5E1]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function SafeWikiMarkdown({
  markdown,
  articlesBySlug,
  onOpenSlug,
}: {
  markdown: string;
  articlesBySlug: Map<string, WikiArticleRecord>;
  onOpenSlug: (slug: string) => void;
}) {
  const lines = markdown.split('\n');
  return (
    <div className="space-y-2 text-[13.5px] leading-relaxed text-[#37352F] dark:text-[#DDDCD8]">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith('# ')) {
          return (
            <h2
              key={i}
              className="pt-1 text-[19px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]"
            >
              {renderInlineWikiText(trimmed.slice(2), articlesBySlug, onOpenSlug)}
            </h2>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3
              key={i}
              className="pt-2 text-[15px] font-semibold text-[#37352F] dark:text-[#F1F1EF]"
            >
              {renderInlineWikiText(trimmed.slice(3), articlesBySlug, onOpenSlug)}
            </h3>
          );
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={i}
              className="pt-1.5 text-[13.5px] font-semibold text-[#5A5852] dark:text-[#C8C7C4]"
            >
              {renderInlineWikiText(trimmed.slice(4), articlesBySlug, onOpenSlug)}
            </h4>
          );
        }
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote
              key={i}
              className="rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[12.5px] text-[#5A5852] dark:text-[#D5D4D0]"
            >
              {renderInlineWikiText(trimmed.slice(2), articlesBySlug, onOpenSlug)}
            </blockquote>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#9B9A97]" />
              <div className="min-w-0 flex-1">
                {renderInlineWikiText(trimmed.slice(2), articlesBySlug, onOpenSlug)}
              </div>
            </div>
          );
        }
        return (
          <p key={i}>{renderInlineWikiText(trimmed, articlesBySlug, onOpenSlug)}</p>
        );
      })}
    </div>
  );
}

export function LlmWikiView({
  pages,
  displayName,
  eventTick = 0,
  onExportArticleToFolioPage,
  onOpenApiRegistry,
}: LlmWikiViewProps) {
  const [tab, setTab] = useState<WikiTab>('articles');
  const [data, setData] = useState<WikiOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Articles state
  const [articleFilter, setArticleFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [editingArticle, setEditingArticle] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editCategory, setEditCategory] = useState<WikiArticleCategory>('concept');
  const [editBody, setEditBody] = useState('');
  const [creatingArticle, setCreatingArticle] = useState(false);

  // Raw Source composer state
  const [srcTitle, setSrcTitle] = useState('');
  const [srcType, setSrcType] = useState<WikiSourceType>('note');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcBody, setSrcBody] = useState('');
  const [importPageId, setImportPageId] = useState('');
  const [autoIngestOnCreate, setAutoIngestOnCreate] = useState(true);

  // Query & Compound state
  const [question, setQuestion] = useState('');
  const [queryResult, setQueryResult] = useState<QueryResponse | null>(null);
  const [compoundTitle, setCompoundTitle] = useState('');

  // Schema editor state
  const [schemaDraft, setSchemaDraft] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const flash = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const resp = await fetch('/api/wiki/overview');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as WikiOverviewResponse;
      setData(json);
      setSchemaDraft((prev) => prev || json.config.schemaMarkdown);
      setSelectedSlug((prev) => {
        if (prev && json.articles.some((a) => a.slug === prev)) return prev;
        return json.articles[0]?.slug ?? '';
      });
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Failed to load LLM Wiki');
    } finally {
      setLoading(false);
    }
  }, [flash]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, eventTick]);

  const articlesBySlug = useMemo(() => {
    const map = new Map<string, WikiArticleRecord>();
    for (const a of data?.articles ?? []) {
      map.set(a.slug, a);
    }
    return map;
  }, [data?.articles]);

  const filteredArticles = useMemo(() => {
    const q = articleFilter.trim().toLowerCase();
    return (data?.articles ?? []).filter((a) => {
      if (categoryFilter !== 'all' && a.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.slug.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [articleFilter, categoryFilter, data?.articles]);

  const selectedArticle = useMemo(
    () => (selectedSlug ? articlesBySlug.get(selectedSlug) ?? null : null),
    [articlesBySlug, selectedSlug]
  );

  const inboundBacklinks = useMemo(() => {
    if (!selectedArticle || !data) return [];
    return data.articles.filter(
      (a) => a.slug !== selectedArticle.slug && a.outboundLinks.includes(selectedArticle.slug)
    );
  }, [data, selectedArticle]);

  const liveWorkspacePages = useMemo(
    () => Object.values(pages).filter((p) => !p.isTrashed),
    [pages]
  );

  const handleOpenSlug = (slug: string) => {
    if (articlesBySlug.has(slug)) {
      setSelectedSlug(slug);
      setEditingArticle(false);
      setCreatingArticle(false);
      setTab('articles');
    } else {
      flash('err', `Article [[${slug}]] does not exist yet — run Wiki Lint or create it.`);
    }
  };

  const handleStartEditArticle = (art: WikiArticleRecord) => {
    setCreatingArticle(false);
    setEditingArticle(true);
    setEditTitle(art.title);
    setEditSummary(art.summary);
    setEditCategory(art.category);
    setEditBody(art.bodyMarkdown);
  };

  const handleStartNewArticle = () => {
    setCreatingArticle(true);
    setEditingArticle(true);
    setEditTitle('');
    setEditSummary('');
    setEditCategory('concept');
    setEditBody('# New Concept\n\nWrite concise Markdown and cross-link with [[wiki-overview]].');
  };

  const handleSaveArticle = async () => {
    if (!editTitle.trim() || !editBody.trim()) {
      flash('err', 'Article title and Markdown body are required.');
      return;
    }
    setBusyMessage('Saving wiki article...');
    try {
      const resp = await fetch('/api/wiki/articles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: creatingArticle ? undefined : selectedArticle?.slug,
          title: editTitle.trim(),
          category: editCategory,
          summary: editSummary.trim() || undefined,
          bodyMarkdown: editBody,
          actor: displayName || 'workspace-user',
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Failed to save article');
      setEditingArticle(false);
      setCreatingArticle(false);
      setSelectedSlug(json.article.slug);
      await loadOverview();
      flash('ok', `Saved [[${json.article.slug}]] and updated index.md`);
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Failed to save article');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleAddRawSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcTitle.trim() || srcBody.trim().length < 10) {
      flash('err', 'Provide a title and at least 10 characters of raw source content.');
      return;
    }
    setBusyMessage(autoIngestOnCreate ? 'Storing immutable raw source & compiling wiki...' : 'Storing immutable raw source...');
    try {
      const resp = await fetch('/api/wiki/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: srcTitle.trim(),
          sourceType: srcType,
          originUrl: srcUrl.trim() || null,
          contentMarkdown: srcBody.trim(),
          actor: displayName || 'workspace-user',
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Failed to add raw source');
      const createdSource: WikiRawSourceRecord = json.source;

      if (autoIngestOnCreate) {
        const ingResp = await fetch('/api/wiki/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceId: createdSource.id,
            useAi: true,
            actor: displayName || 'workspace-user',
          }),
        });
        const ingJson = await ingResp.json();
        if (!ingResp.ok) throw new Error(ingJson.error || 'Ingest failed');
        setSelectedSlug(ingJson.summaryArticle.slug);
        flash(
          'ok',
          `Ingested raw/${createdSource.slug}.md -> compiled [[${ingJson.summaryArticle.slug}]] (${ingJson.compilerMode})`
        );
      } else {
        flash('ok', `Added immutable raw/${createdSource.slug}.md (SHA-256 ${createdSource.contentHash.slice(0, 10)})`);
      }

      setSrcTitle('');
      setSrcUrl('');
      setSrcBody('');
      await loadOverview();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Failed to add source');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSnapshotFolioPage = async () => {
    const targetPage = importPageId ? pages[importPageId] : liveWorkspacePages[0];
    if (!targetPage) return;
    const md = pageToMarkdown(targetPage);
    setBusyMessage(`Snapshotting "${targetPage.title}" into immutable raw/...`);
    try {
      const resp = await fetch('/api/wiki/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Folio Snapshot: ${targetPage.title}`,
          sourceType: 'folio_page',
          linkedPageId: targetPage.id,
          contentMarkdown: md.length >= 10 ? md : `# ${targetPage.title}\n\nSnapshot from Folio workspace.`,
          actor: displayName || 'workspace-user',
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Snapshot failed');
      await loadOverview();
      flash('ok', `Snapshotted "${targetPage.title}" into immutable raw/${json.source.slug}.md`);
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Snapshot failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleIngestSource = async (source: WikiRawSourceRecord) => {
    setBusyMessage(`Compiling raw/${source.slug}.md into wiki/...`);
    try {
      const resp = await fetch('/api/wiki/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: source.id,
          useAi: true,
          actor: displayName || 'workspace-user',
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Ingest failed');
      await loadOverview();
      setSelectedSlug(json.summaryArticle.slug);
      flash(
        'ok',
        `Compiled [[${json.summaryArticle.slug}]] and updated ${json.updatedSlugs.length} article(s) via ${json.compilerMode}`
      );
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Ingest failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRunQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (question.trim().length < 3) return;
    setBusyMessage('Querying index.md & compiled wiki articles...');
    try {
      const resp = await fetch('/api/wiki/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: question.trim(),
          saveToWiki: false,
          useAi: true,
          actor: displayName || 'workspace-user',
        }),
      });
      const json = (await resp.json()) as QueryResponse & { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Query failed');
      setQueryResult(json);
      setCompoundTitle(json.suggestedTitle);
      await loadOverview();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Query failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleCompoundAnswer = async () => {
    if (!queryResult) return;
    setBusyMessage('Compounding answer into wiki/ & regenerating index.md...');
    try {
      const resp = await fetch('/api/wiki/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: queryResult.question,
          saveToWiki: true,
          articleTitle: compoundTitle.trim() || queryResult.suggestedTitle,
          useAi: false,
          actor: displayName || 'workspace-user',
        }),
      });
      const json = (await resp.json()) as QueryResponse & { error?: string };
      if (!resp.ok) throw new Error(json.error || 'Compound failed');
      setQueryResult(json);
      await loadOverview();
      if (json.compoundedArticle) {
        setSelectedSlug(json.compoundedArticle.slug);
        flash('ok', `Compounded answer into [[${json.compoundedArticle.slug}]]`);
      }
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Compound failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRunLint = async () => {
    setBusyMessage('Running Wiki Lint across links, orphans, concepts, and claims...');
    try {
      const resp = await fetch('/api/wiki/lint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: displayName || 'workspace-user' }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Lint failed');
      await loadOverview();
      flash(
        'ok',
        `Wiki Lint complete: ${json.report.healthScore}/100 health · ${json.report.totalIssues} finding(s)`
      );
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Lint failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleApplyLintFix = async (payload: {
    action: 'link_cross_ref' | 'create_concept_stub';
    sourceSlug?: string;
    targetSlug?: string;
    targetTitle?: string;
    term?: string;
    mentionedInSlugs?: string[];
  }) => {
    setBusyMessage('Applying wiki lint fix...');
    try {
      const resp = await fetch('/api/wiki/lint/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, actor: displayName || 'workspace-user' }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Lint fix failed');
      await loadOverview();
      flash('ok', json.message || 'Lint fix applied');
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Lint fix failed');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveSchema = async () => {
    setBusyMessage('Saving AGENTS.md wiki schema...');
    try {
      const resp = await fetch('/api/wiki/schema', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schemaMarkdown: schemaDraft,
          autoUpdateIndex: true,
          requireSourceImmutability: true,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Failed to save schema');
      await loadOverview();
      flash('ok', 'Saved AGENTS.md / Wiki Schema instructions');
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Failed to save schema');
    } finally {
      setBusyMessage(null);
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => null);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        folio: {
          url: `${origin}/api/mcp`,
          headers: { Authorization: 'Bearer fl_live_<YOUR_SCOPED_TOKEN>' },
          workflow: [
            '1. wiki_read_schema (read AGENTS.md rules)',
            '2. wiki_read_index (locate articles via index.md)',
            '3. wiki_get_article / wiki_list_sources (raw/ is read-only)',
            '4. wiki_ingest_source or wiki_upsert_article (compile & cross-link)',
            '5. wiki_query (saveToWiki: true to compound answers) & wiki_lint',
          ],
        },
      },
    },
    null,
    2
  );

  return (
    <div
      data-testid="llm-wiki-view"
      className="mx-auto flex h-full w-full max-w-[1380px] flex-col overflow-y-auto px-6 py-5 sm:px-8"
    >
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4 border-b border-black/[0.08] pb-4 dark:border-white/[0.09]">
        <div>
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#787774] dark:text-[#9B9A97]">
            <BookMarked className="h-3.5 w-3.5 text-[#0F7B6C] dark:text-[#4DAB9A]" />
            Karpathy 3-Layer LLM Wiki
          </div>
          <h1 className="mt-0.5 text-[24px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
            Compounding Knowledge Wiki
          </h1>
          <p className="mt-1 text-[13px] text-[#787774] dark:text-[#9B9A97]">
            Immutable <code className="font-mono">raw/</code> ground truth · LLM-compiled{' '}
            <code className="font-mono">wiki/</code> Markdown · auto-maintained{' '}
            <code className="font-mono">index.md</code> &amp; append-only{' '}
            <code className="font-mono">log.md</code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadOverview}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-black/[0.1] px-2.5 py-1.5 text-[12px] font-medium text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C4] dark:hover:bg-white/[0.06]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            data-testid="wiki-header-run-lint-btn"
            onClick={() => {
              setTab('lint');
              handleRunLint();
            }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#37352F] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#22211D] dark:bg-[#F1F1EF] dark:text-[#191919] dark:hover:bg-white"
          >
            <Wrench className="h-3.5 w-3.5" />
            Run Lint
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-black/[0.08] bg-[#FBFBF9] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#9B9A97]">
              Layer 1 · Raw Sources
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-[20px] font-semibold tabular-nums text-[#37352F] dark:text-[#F1F1EF]">
                {data.stats.rawSourceCount}
              </span>
              <span className="text-[11.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                {data.stats.ingestedSourceCount} ingested · immutable
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-black/[0.08] bg-[#FBFBF9] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#9B9A97]">
              Layer 2 · Wiki Articles
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-[20px] font-semibold tabular-nums text-[#37352F] dark:text-[#F1F1EF]">
                {data.stats.articleCount}
              </span>
              <span className="text-[11.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                {data.stats.crossLinkCount} [[cross-links]]
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-black/[0.08] bg-[#FBFBF9] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#9B9A97]">
              Lint Health
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={`font-mono text-[20px] font-semibold tabular-nums ${
                  data.stats.lintHealthScore >= 85
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : data.stats.lintHealthScore >= 60
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                }`}
              >
                {data.stats.lintHealthScore}/100
              </span>
              <span className="text-[11.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                {data.stats.lintIssueCount} finding{data.stats.lintIssueCount === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-black/[0.08] bg-[#FBFBF9] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-[#202020]">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#9B9A97]">
              Append-Only Log
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-[20px] font-semibold tabular-nums text-[#37352F] dark:text-[#F1F1EF]">
                {data.stats.logCount}
              </span>
              <span className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                recorded operations
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Segmented Navigation Tabs */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-black/[0.08] pb-2.5 dark:border-white/[0.09]">
        {(
          [
            { id: 'articles', label: `Wiki Articles (${data?.articles.length ?? 0})`, icon: FileText },
            { id: 'sources', label: `Raw Sources (${data?.sources.length ?? 0})`, icon: Lock },
            { id: 'query', label: 'Query & Compound', icon: Sparkles },
            { id: 'lint', label: `Lint Health (${data?.lint.totalIssues ?? 0})`, icon: Wrench },
            { id: 'index_log', label: 'index.md & log.md', icon: ScrollText },
            { id: 'schema', label: 'Schema & MCP', icon: Terminal },
          ] as Array<{ id: WikiTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`wiki-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                active
                  ? 'bg-[#37352F] text-white dark:bg-[#F1F1EF] dark:text-[#191919]'
                  : 'text-[#5A5852] hover:bg-black/[0.05] dark:text-[#A5A4A0] dark:hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      {(busyMessage || toast) && (
        <div
          data-testid="wiki-feedback-banner"
          className={`mb-4 flex items-center justify-between rounded-md border px-3 py-2 text-[12.5px] ${
            busyMessage
              ? 'border-[#2383E2]/30 bg-[#2383E2]/[0.07] text-[#1B6EC2] dark:text-sky-300'
              : toast?.kind === 'err'
                ? 'border-red-500/30 bg-red-500/[0.08] text-red-700 dark:text-red-300'
                : 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-800 dark:text-emerald-300'
          }`}
        >
          <span>{busyMessage || toast?.text}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-lg border border-black/[0.08] p-8 text-center text-[13px] text-[#787774] dark:border-white/[0.09]">
          Loading Karpathy LLM Wiki...
        </div>
      ) : !data ? (
        <div className="rounded-lg border border-red-500/30 p-6 text-[13px] text-red-600">
          Unable to load LLM Wiki state. Click Refresh to retry.
        </div>
      ) : (
        <>
          {/* TAB 1: WIKI ARTICLES */}
          {tab === 'articles' && (
            <div className="grid min-h-[480px] grid-cols-1 gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
              {/* Left Article Directory */}
              <div className="flex flex-col rounded-xl border border-black/[0.08] bg-[#FBFBF9] p-3 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                <div className="mb-2 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9B9A97]" />
                    <input
                      type="text"
                      value={articleFilter}
                      onChange={(e) => setArticleFilter(e.target.value)}
                      placeholder="Search wiki/ articles..."
                      className="w-full rounded-md border border-black/[0.1] bg-white py-1.5 pl-8 pr-2.5 text-[12px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="wiki-new-article-btn"
                    onClick={handleStartNewArticle}
                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-black/[0.1] bg-white px-2 py-1.5 text-[12px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#242424] dark:text-[#E6E5E1]"
                    title="Create new wiki article"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New
                  </button>
                </div>

                <div className="mb-2.5 flex flex-wrap gap-1">
                  {(['all', 'overview', 'concept', 'entity', 'synthesis', 'source_summary'] as const).map(
                    (cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          categoryFilter === cat
                            ? 'bg-[#2383E2] text-white'
                            : 'text-[#787774] hover:bg-black/[0.05] dark:text-[#9B9A97] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        {cat === 'all' ? 'All' : CATEGORY_LABELS[cat]}
                      </button>
                    )
                  )}
                </div>

                <div className="flex-1 space-y-1 overflow-y-auto">
                  {filteredArticles.map((art) => {
                    const isSelected = !creatingArticle && selectedSlug === art.slug;
                    return (
                      <button
                        key={art.slug}
                        type="button"
                        data-testid={`wiki-article-item-${art.slug}`}
                        onClick={() => {
                          setSelectedSlug(art.slug);
                          setEditingArticle(false);
                          setCreatingArticle(false);
                        }}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          isSelected
                            ? 'border-[#2383E2]/45 bg-[#2383E2]/[0.08]'
                            : 'border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="truncate text-[13px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                          {art.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          <span className="font-mono">{CATEGORY_LABELS[art.category]}</span>
                          <span>·</span>
                          <span className="tabular-nums">rev {art.revisionCount}</span>
                          <span>·</span>
                          <span className="tabular-nums">{art.outboundLinks.length} links</span>
                        </div>
                      </button>
                    );
                  })}
                  {filteredArticles.length === 0 && (
                    <div className="py-6 text-center text-[12px] text-[#9B9A97]">
                      No wiki articles match your filter.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Article Reader / Editor */}
              <div className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]">
                {editingArticle ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-black/[0.08] pb-3 dark:border-white/[0.09]">
                      <h2 className="text-[16px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                        {creatingArticle ? 'Create Wiki Article' : `Edit [[${selectedArticle?.slug}]]`}
                      </h2>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingArticle(false);
                            setCreatingArticle(false);
                          }}
                          className="rounded-md border border-black/[0.1] px-2.5 py-1 text-[12px] text-[#5A5852] dark:border-white/[0.12] dark:text-[#C8C7C4]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          data-testid="wiki-save-article-btn"
                          onClick={handleSaveArticle}
                          className="rounded-md bg-[#2383E2] px-3 py-1 text-[12px] font-medium text-white hover:bg-[#1B6EC2]"
                        >
                          Save &amp; Update index.md
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Article title"
                        className="rounded-md border border-black/[0.1] bg-[#FBFBF9] px-3 py-1.5 text-[13px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                      />
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as WikiArticleCategory)}
                        className="rounded-md border border-black/[0.1] bg-[#FBFBF9] px-2.5 py-1.5 text-[12.5px] text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                      >
                        {Object.entries(CATEGORY_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </div>

                    <input
                      type="text"
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      placeholder="One-line summary for index.md..."
                      className="w-full rounded-md border border-black/[0.1] bg-[#FBFBF9] px-3 py-1.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                    />

                    <textarea
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      rows={15}
                      className="w-full rounded-md border border-black/[0.1] bg-[#FBFBF9] p-3 font-mono text-[12.5px] leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                    />
                  </div>
                ) : selectedArticle ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.08] pb-3.5 dark:border-white/[0.09]">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                          <span className="font-mono text-[#0F7B6C] dark:text-[#4DAB9A]">
                            wiki/{selectedArticle.slug}.md
                          </span>
                          <span>·</span>
                          <span>{CATEGORY_LABELS[selectedArticle.category]}</span>
                          <span>·</span>
                          <span className="tabular-nums">rev {selectedArticle.revisionCount}</span>
                          <span>·</span>
                          <span>updated by {selectedArticle.lastUpdatedBy}</span>
                        </div>
                        <h2 className="mt-1 text-[20px] font-bold tracking-tight text-[#37352F] dark:text-[#F1F1EF]">
                          {selectedArticle.title}
                        </h2>
                        <p className="mt-1 text-[13px] text-[#5A5852] dark:text-[#A5A4A0]">
                          {selectedArticle.summary}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleStartEditArticle(selectedArticle)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-black/[0.1] px-2.5 py-1.5 text-[12px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit Markdown
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onExportArticleToFolioPage({
                              title: selectedArticle.title,
                              markdown: selectedArticle.bodyMarkdown,
                              tags: selectedArticle.tags,
                            })
                          }
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#2383E2]/35 bg-[#2383E2]/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-[#2383E2] hover:bg-[#2383E2]/[0.14]"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          Export to Folio Page
                        </button>
                      </div>
                    </div>

                    <SafeWikiMarkdown
                      markdown={selectedArticle.bodyMarkdown}
                      articlesBySlug={articlesBySlug}
                      onOpenSlug={handleOpenSlug}
                    />

                    {/* Traceability Footer: Grounded Raw Sources + Inbound Backlinks */}
                    <div className="grid grid-cols-1 gap-3 border-t border-black/[0.08] pt-4 sm:grid-cols-2 dark:border-white/[0.09]">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                          Grounded Immutable Raw Sources ({selectedArticle.sourceSlugs.length})
                        </div>
                        {selectedArticle.sourceSlugs.length === 0 ? (
                          <div className="mt-1 text-[12px] text-[#787774]">
                            No raw/ sources cited yet.
                          </div>
                        ) : (
                          <div className="mt-1.5 space-y-1">
                            {selectedArticle.sourceSlugs.map((slug) => (
                              <div
                                key={slug}
                                className="flex items-center gap-1.5 font-mono text-[12px] text-[#5A5852] dark:text-[#B5B4B0]"
                              >
                                <Lock className="h-3 w-3 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                                raw/{slug}.md
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                          Inbound Backlinks ({inboundBacklinks.length})
                        </div>
                        {inboundBacklinks.length === 0 ? (
                          <div className="mt-1 text-[12px] text-[#787774]">
                            No other wiki articles link here yet.
                          </div>
                        ) : (
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                            {inboundBacklinks.map((b) => (
                              <button
                                key={b.slug}
                                type="button"
                                onClick={() => handleOpenSlug(b.slug)}
                                className="text-[12px] font-medium text-[#2383E2] hover:underline"
                              >
                                ← {b.title}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 text-center text-[13px] text-[#787774]">
                    Select a compiled wiki article on the left or ingest a raw source.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: IMMUTABLE RAW SOURCES (LAYER 1) */}
          {tab === 'sources' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[420px_minmax(0,1fr)]">
              {/* Add Raw Source Form */}
              <div className="space-y-4 rounded-xl border border-black/[0.08] bg-[#FBFBF9] p-4 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                <div>
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    <Lock className="h-3.5 w-3.5 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                    Add Immutable Raw Source (Layer 1)
                  </div>
                  <p className="mt-1 text-[12px] text-[#787774] dark:text-[#9B9A97]">
                    Once stored, raw sources are SHA-256 hashed and strictly read-only for all LLMs &amp; MCP agents.
                  </p>
                </div>

                <form onSubmit={handleAddRawSource} className="space-y-3">
                  <input
                    type="text"
                    data-testid="wiki-source-title-input"
                    value={srcTitle}
                    onChange={(e) => setSrcTitle(e.target.value)}
                    placeholder="Source title (e.g. Postgres WAL Tuning Notes)"
                    className="w-full rounded-md border border-black/[0.1] bg-white px-3 py-1.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={srcType}
                      onChange={(e) => setSrcType(e.target.value as WikiSourceType)}
                      className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-[12px] text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                    >
                      <option value="note">Note</option>
                      <option value="article">Article</option>
                      <option value="paper">Paper</option>
                      <option value="transcript">Transcript</option>
                      <option value="log">Diagnostic Log</option>
                    </select>
                    <input
                      type="url"
                      value={srcUrl}
                      onChange={(e) => setSrcUrl(e.target.value)}
                      placeholder="https://origin-url (optional)"
                      className="rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-[12px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                    />
                  </div>

                  <textarea
                    data-testid="wiki-source-content-input"
                    value={srcBody}
                    onChange={(e) => setSrcBody(e.target.value)}
                    rows={6}
                    placeholder="Paste raw Markdown, paper excerpts, meeting transcript, or error report..."
                    className="w-full rounded-md border border-black/[0.1] bg-white p-2.5 font-mono text-[12px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                  />

                  <label className="flex items-center gap-2 text-[12px] text-[#5A5852] dark:text-[#B5B4B0]">
                    <input
                      type="checkbox"
                      checked={autoIngestOnCreate}
                      onChange={(e) => setAutoIngestOnCreate(e.target.checked)}
                    />
                    Immediately compile &amp; cross-link into <code className="font-mono">wiki/</code>
                  </label>

                  <button
                    type="submit"
                    data-testid="wiki-add-source-btn"
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#2383E2] px-3 py-2 text-[12.5px] font-medium text-white hover:bg-[#1B6EC2]"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    {autoIngestOnCreate ? 'Save Immutable Source & Ingest' : 'Save Immutable Raw Source'}
                  </button>
                </form>

                {/* Snapshot existing Folio page */}
                <div className="border-t border-black/[0.08] pt-3.5 dark:border-white/[0.09]">
                  <div className="text-[11.5px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Snapshot an Existing Folio Page into raw/
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <select
                      value={importPageId || liveWorkspacePages[0]?.id || ''}
                      onChange={(e) => setImportPageId(e.target.value)}
                      className="min-w-0 flex-1 rounded-md border border-black/[0.1] bg-white px-2.5 py-1.5 text-[12px] text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                    >
                      {liveWorkspacePages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.icon} {p.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleSnapshotFolioPage}
                      className="whitespace-nowrap shrink-0 rounded-md border border-black/[0.12] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#242424] dark:text-[#E6E5E1]"
                    >
                      Snapshot
                    </button>
                  </div>
                </div>
              </div>

              {/* Raw Source Inventory */}
              <div className="space-y-3">
                {data.sources.map((src) => (
                  <div
                    key={src.id}
                    data-testid={`wiki-source-card-${src.slug}`}
                    className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                          <span className="inline-flex items-center gap-1 font-mono text-[#0F7B6C] dark:text-[#4DAB9A]">
                            <Lock className="h-3 w-3" />
                            raw/{src.slug}.md
                          </span>
                          <span>·</span>
                          <span>{src.sourceType}</span>
                          <span>·</span>
                          <span className="font-mono tabular-nums">
                            sha256:{src.contentHash.slice(0, 10)}
                          </span>
                          <span>·</span>
                          <span>
                            {src.ingestedAt ? 'Compiled into wiki/' : 'Pending ingest'}
                          </span>
                        </div>
                        <h3 className="mt-1 text-[15px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                          {src.title}
                        </h3>
                      </div>

                      <button
                        type="button"
                        data-testid={`wiki-ingest-btn-${src.slug}`}
                        onClick={() => handleIngestSource(src)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#37352F] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#22211D] dark:bg-[#F1F1EF] dark:text-[#191919]"
                      >
                        <Layers className="h-3.5 w-3.5" />
                        {src.ingestedAt ? 'Re-Ingest into Wiki' : 'Ingest into Wiki'}
                      </button>
                    </div>

                    {src.promptInjectionFlags.length > 0 && (
                      <div className="mt-2.5 flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-500/[0.08] px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <div className="font-semibold">
                            Prompt-injection defense triggered ({src.promptInjectionFlags.length})
                          </div>
                          <div className="mt-0.5 text-[11.5px]">
                            {src.promptInjectionFlags.join(' · ')} — isolated inside{' '}
                            <code className="font-mono">&lt;untrusted_raw_source&gt;</code> during LLM compilation.
                          </div>
                        </div>
                      </div>
                    )}

                    <pre className="mt-2.5 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-md border border-black/[0.06] bg-[#FBFBF9] p-2.5 font-mono text-[11.5px] text-[#5A5852] dark:border-white/[0.07] dark:bg-[#181818] dark:text-[#B5B4B0]">
                      {src.contentMarkdown}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: QUERY & COMPOUND */}
          {tab === 'query' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-black/[0.08] bg-[#FBFBF9] p-4 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                <h2 className="text-[15px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                  Query the Compiled Wiki &amp; Compound Answers Back
                </h2>
                <p className="mt-1 text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
                  Instead of brute-forcing raw files every turn, Folio reads <code className="font-mono">index.md</code>, selects relevant <code className="font-mono">wiki/</code> articles, and lets you save valuable syntheses permanently back into the wiki.
                </p>

                <form onSubmit={handleRunQuery} className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    data-testid="wiki-query-input"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask anything grounded in your compiled wiki (e.g. How do Hybrid Logical Clocks and the Zero-Knowledge Vault work together?)"
                    className="flex-1 rounded-md border border-black/[0.1] bg-white px-3 py-2 text-[13px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                  />
                  <button
                    type="submit"
                    data-testid="wiki-query-submit-btn"
                    className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2383E2] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#1B6EC2]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Query Wiki
                  </button>
                </form>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[#787774]">
                  <span>Try:</span>
                  {[
                    'How does CRDT Sync preserve zero-knowledge encryption?',
                    'What guarantees deterministic conflict resolution offline?',
                    'How are immutable raw sources protected from prompt injection?',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setQuestion(q)}
                      className="rounded border border-black/[0.08] bg-white px-2 py-0.5 text-[#5A5852] hover:border-[#2383E2]/40 hover:text-[#2383E2] dark:border-white/[0.1] dark:bg-[#242424] dark:text-[#C8C7C4]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              {queryResult && (
                <div
                  data-testid="wiki-query-result"
                  className="rounded-xl border border-black/[0.08] bg-white p-5 dark:border-white/[0.09] dark:bg-[#202020]"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.08] pb-3 dark:border-white/[0.09]">
                    <div className="text-[12px] text-[#787774] dark:text-[#9B9A97]">
                      Synthesized via <span className="font-mono text-[#37352F] dark:text-[#E6E5E1]">{queryResult.providerUsed}</span> · cited{' '}
                      <span className="tabular-nums">{queryResult.citedSlugs.length}</span> wiki article(s)
                    </div>
                    {queryResult.compoundedArticle && (
                      <button
                        type="button"
                        onClick={() => handleOpenSlug(queryResult.compoundedArticle!.slug)}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Saved as [[{queryResult.compoundedArticle.slug}]]
                      </button>
                    )}
                  </div>

                  <SafeWikiMarkdown
                    markdown={queryResult.answerMarkdown}
                    articlesBySlug={articlesBySlug}
                    onOpenSlug={handleOpenSlug}
                  />

                  {!queryResult.compoundedArticle && (
                    <div className="mt-4 flex flex-col gap-2 border-t border-black/[0.08] pt-4 sm:flex-row sm:items-center dark:border-white/[0.09]">
                      <input
                        type="text"
                        value={compoundTitle}
                        onChange={(e) => setCompoundTitle(e.target.value)}
                        placeholder="Title for permanent wiki synthesis article..."
                        className="flex-1 rounded-md border border-black/[0.1] bg-[#FBFBF9] px-3 py-1.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919] dark:text-[#F1F1EF]"
                      />
                      <button
                        type="button"
                        data-testid="wiki-compound-btn"
                        onClick={handleCompoundAnswer}
                        className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#0F7B6C] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#0B6256]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Compound into Wiki Article
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: LINT HEALTH */}
          {tab === 'lint' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-[#FBFBF9] p-4 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Karpathy Wiki Health Audit
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
                    Checks orphan pages, broken <code className="font-mono">[[links]]</code>, unlinked cross-references, missing concepts, contradictions, and uningested raw sources.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="wiki-run-lint-btn"
                  onClick={handleRunLint}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#2383E2] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#1B6EC2]"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  Run Wiki Lint Now
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Unlinked Cross-References */}
                <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                    <Link2 className="h-3.5 w-3.5 text-amber-600" />
                    Unlinked Cross-References ({data.lint.unlinkedCrossRefs.length})
                  </div>
                  {data.lint.unlinkedCrossRefs.length === 0 ? (
                    <p className="mt-2 text-[12.5px] text-emerald-700 dark:text-emerald-400">
                      All detected cross-article mentions are linked.
                    </p>
                  ) : (
                    <div className="mt-2.5 space-y-2">
                      {data.lint.unlinkedCrossRefs.map((ref, idx) => (
                        <div
                          key={`${ref.sourceSlug}-${ref.targetSlug}-${idx}`}
                          className="rounded-lg border border-black/[0.07] bg-[#FBFBF9] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-[12.5px] font-medium text-[#37352F] dark:text-[#F1F1EF]">
                              {ref.sourceTitle} <span className="text-[#9B9A97]">→</span>{' '}
                              <span className="text-[#2383E2]">{ref.targetTitle}</span>
                            </div>
                            <button
                              type="button"
                              data-testid={`wiki-lint-autolink-btn-${idx}`}
                              onClick={() =>
                                handleApplyLintFix({
                                  action: 'link_cross_ref',
                                  sourceSlug: ref.sourceSlug,
                                  targetSlug: ref.targetSlug,
                                  targetTitle: ref.targetTitle,
                                })
                              }
                              className="shrink-0 whitespace-nowrap rounded bg-[#2383E2] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#1B6EC2]"
                            >
                              Auto-Link
                            </button>
                          </div>
                          <div className="mt-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                            “…{ref.snippet}…”
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Missing Concept Pages */}
                <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                    <Sparkles className="h-3.5 w-3.5 text-[#0F7B6C]" />
                    Missing Concept Pages ({data.lint.missingConcepts.length})
                  </div>
                  {data.lint.missingConcepts.length === 0 ? (
                    <p className="mt-2 text-[12.5px] text-emerald-700 dark:text-emerald-400">
                      No recurring uncompiled concepts detected.
                    </p>
                  ) : (
                    <div className="mt-2.5 space-y-2">
                      {data.lint.missingConcepts.map((mc, idx) => (
                        <div
                          key={mc.suggestedSlug}
                          className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.07] bg-[#FBFBF9] p-2.5 dark:border-white/[0.08] dark:bg-[#191919]"
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                              {mc.term}
                            </div>
                            <div className="text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                              Referenced in {mc.mentionCount} article(s):{' '}
                              {mc.mentionedInSlugs.map((s) => `[[${s}]]`).join(', ')}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-testid={`wiki-lint-create-concept-btn-${idx}`}
                            onClick={() =>
                              handleApplyLintFix({
                                action: 'create_concept_stub',
                                term: mc.term,
                                targetSlug: mc.suggestedSlug,
                                mentionedInSlugs: mc.mentionedInSlugs,
                              })
                            }
                            className="shrink-0 whitespace-nowrap rounded bg-[#0F7B6C] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0B6256]"
                          >
                            Create Concept Page
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Orphans & Broken Links */}
                <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    Orphans ({data.lint.orphanArticles.length}) &amp; Broken Links (
                    {data.lint.brokenLinks.length})
                  </div>
                  {data.lint.orphanArticles.length === 0 && data.lint.brokenLinks.length === 0 ? (
                    <p className="mt-2 text-[12.5px] text-emerald-700 dark:text-emerald-400">
                      Zero orphan articles and zero broken [[links]].
                    </p>
                  ) : (
                    <div className="mt-2.5 space-y-2 text-[12px]">
                      {data.lint.orphanArticles.map((o) => (
                        <div
                          key={o.slug}
                          className="flex items-center justify-between rounded border border-black/[0.07] px-2.5 py-1.5 dark:border-white/[0.08]"
                        >
                          <span>
                            Orphan: <button type="button" onClick={() => handleOpenSlug(o.slug)} className="font-medium text-[#2383E2] hover:underline">{o.title}</button>
                          </span>
                          <span className="font-mono text-[11px] text-[#9B9A97]">{o.category}</span>
                        </div>
                      ))}
                      {data.lint.brokenLinks.map((b, i) => (
                        <div
                          key={`${b.sourceSlug}-${b.missingTarget}-${i}`}
                          className="rounded border border-red-500/25 bg-red-500/[0.05] px-2.5 py-1.5 text-red-700 dark:text-red-300"
                        >
                          Broken link <code className="font-mono">[[{b.missingTarget}]]</code> inside{' '}
                          <button type="button" onClick={() => handleOpenSlug(b.sourceSlug)} className="underline">
                            {b.sourceTitle}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Contradictions & Pending Raw Sources */}
                <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-[#9B9A97]">
                    <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
                    Contradictions ({data.lint.contradictions.length}) &amp; Pending Sources (
                    {data.lint.uningestedSources.length})
                  </div>
                  {data.lint.contradictions.length === 0 && data.lint.uningestedSources.length === 0 ? (
                    <p className="mt-2 text-[12.5px] text-emerald-700 dark:text-emerald-400">
                      No numeric/status contradictions or uningested raw sources detected.
                    </p>
                  ) : (
                    <div className="mt-2.5 space-y-2 text-[12px]">
                      {data.lint.contradictions.map((c, idx) => (
                        <div
                          key={idx}
                          className="rounded border border-amber-500/30 bg-amber-500/[0.07] p-2.5 text-amber-900 dark:text-amber-200"
                        >
                          <div className="font-medium">{c.summary}</div>
                          <div className="mt-0.5 text-[11.5px] opacity-80">{c.evidence}</div>
                        </div>
                      ))}
                      {data.lint.uningestedSources.map((u) => {
                        const fullSrc = data.sources.find((s) => s.id === u.id);
                        return (
                          <div
                            key={u.id}
                            className="flex items-center justify-between gap-2 rounded border border-black/[0.07] px-2.5 py-1.5 dark:border-white/[0.08]"
                          >
                            <span>
                              Pending raw source: <code className="font-mono">raw/{u.slug}.md</code>
                            </span>
                            {fullSrc && (
                              <button
                                type="button"
                                onClick={() => handleIngestSource(fullSrc)}
                                className="rounded bg-[#37352F] px-2 py-0.5 text-[11px] font-medium text-white dark:bg-[#F1F1EF] dark:text-[#191919]"
                              >
                                Ingest Now
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: index.md & log.md */}
          {tab === 'index_log' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                <div className="mb-2.5 flex items-center justify-between">
                  <div>
                    <h2 className="font-mono text-[14px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                      index.md
                    </h2>
                    <p className="text-[11.5px] text-[#787774]">
                      Auto-maintained content catalog read first by LLMs &amp; MCP agents.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('index', data.indexMarkdown)}
                    className="inline-flex items-center gap-1 rounded border border-black/[0.1] px-2 py-1 text-[11.5px] text-[#5A5852] dark:border-white/[0.12] dark:text-[#C8C7C4]"
                  >
                    {copiedKey === 'index' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </button>
                </div>
                <pre
                  data-testid="wiki-index-markdown"
                  className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded-lg border border-black/[0.07] bg-[#FBFBF9] p-3 font-mono text-[11.5px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#171717] dark:text-[#D5D4D0]"
                >
                  {data.indexMarkdown}
                </pre>
              </div>

              <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                <div className="mb-2.5 flex items-center justify-between">
                  <div>
                    <h2 className="font-mono text-[14px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                      log.md
                    </h2>
                    <p className="text-[11.5px] text-[#787774]">
                      Append-only chronological record (<code className="font-mono">## [YYYY-MM-DD] op | title</code>).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('log', data.logMarkdown)}
                    className="inline-flex items-center gap-1 rounded border border-black/[0.1] px-2 py-1 text-[11.5px] text-[#5A5852] dark:border-white/[0.12] dark:text-[#C8C7C4]"
                  >
                    {copiedKey === 'log' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </button>
                </div>
                <pre
                  data-testid="wiki-log-markdown"
                  className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded-lg border border-black/[0.07] bg-[#FBFBF9] p-3 font-mono text-[11.5px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#171717] dark:text-[#D5D4D0]"
                >
                  {data.logMarkdown}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 6: SCHEMA (AGENTS.md) & MCP PROTOCOL */}
          {tab === 'schema' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_430px]">
              <div className="rounded-xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.09] dark:bg-[#202020]">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                      Layer 3 · Wiki Schema (<code className="font-mono">AGENTS.md</code>)
                    </h2>
                    <p className="text-[12px] text-[#787774]">
                      Governing instructions fetched by in-app LLMs and external MCP agents via{' '}
                      <code className="font-mono">wiki_read_schema</code>.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="wiki-save-schema-btn"
                    onClick={handleSaveSchema}
                    className="whitespace-nowrap shrink-0 rounded-md bg-[#2383E2] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#1B6EC2]"
                  >
                    Save Schema
                  </button>
                </div>
                <textarea
                  value={schemaDraft}
                  onChange={(e) => setSchemaDraft(e.target.value)}
                  rows={18}
                  className="w-full rounded-lg border border-black/[0.1] bg-[#FBFBF9] p-3 font-mono text-[12px] leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#181818] dark:text-[#E6E5E1]"
                />
              </div>

              <div className="space-y-4 rounded-xl border border-black/[0.08] bg-[#FBFBF9] p-4 dark:border-white/[0.09] dark:bg-[#1E1E1E]">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    MCP JSON-RPC &amp; Security Boundaries
                  </h2>
                  <button
                    type="button"
                    onClick={() => copyText('mcp', mcpSnippet)}
                    className="inline-flex items-center gap-1 rounded border border-black/[0.1] bg-white px-2 py-1 text-[11px] text-[#5A5852] dark:border-white/[0.12] dark:bg-[#242424] dark:text-[#C8C7C4]"
                  >
                    {copiedKey === 'mcp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    Copy MCP Config
                  </button>
                </div>

                <pre className="overflow-x-auto rounded-lg border border-black/[0.07] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#37352F] dark:border-white/[0.08] dark:bg-[#171717] dark:text-[#D5D4D0]">
                  {mcpSnippet}
                </pre>

                <div className="space-y-2 text-[12px] text-[#5A5852] dark:text-[#B5B4B0]">
                  <div className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Enforced Guardrails
                  </div>
                  <ul className="list-disc space-y-1 pl-4">
                    <li>
                      <strong>Raw Source Immutability</strong>: No MCP tool or mutation endpoint can modify or delete Layer-1 <code className="font-mono">raw/</code> sources (<code className="font-mono">403 RAW_SOURCE_IMMUTABLE</code>).
                    </li>
                    <li>
                      <strong>Prompt-Injection Isolation</strong>: Raw sources are scanned on upload and wrapped in <code className="font-mono">&lt;untrusted_raw_source&gt;</code> boundaries before AI compilation.
                    </li>
                    <li>
                      <strong>PII Redaction + Quotas</strong>: Cloud LLM ingests pass through Folio’s PII anonymizer; MCP writes count against per-agent hourly quotas and append to the hash-chained audit trail.
                    </li>
                  </ul>
                  {onOpenApiRegistry && (
                    <button
                      type="button"
                      onClick={onOpenApiRegistry}
                      className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-medium text-[#2383E2] hover:underline"
                    >
                      Open Unified API &amp; MCP Registry →
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
