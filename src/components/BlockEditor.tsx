import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Archive,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  Bold,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Code,
  Code2,
  Columns2,
  Copy,
  Database,
  FileCode2,
  FileSpreadsheet,
  GitFork,
  Globe,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Lock,
  MessageSquare,
  MessageSquareQuote,
  Minus,
  Paperclip,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Sigma,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Strikethrough,
  Table2,
  Tag,
  Trash2,
  Type,
  Unlock,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { WalkthroughClipRecorderModal } from './WalkthroughClipRecorderModal';
import type {
  BlockType,
  ButtonAutomationSpec,
  CollaboratorPresence,
  NotionBlock,
  NotionPage,
  ObjectTypeId,
  PropertyValue,
  TextAlignment,
} from '../types/notion';
import { getBacklinks, getOrderedBlocks } from '../lib/crdt';
import {
  detectMarkdownShortcut,
  isSafeUrl,
  pageToMarkdown,
  parseInlineMarkdown,
} from '../lib/markdown';
import { COVER_GALLERY, ICON_CHOICES } from '../lib/seedData';
import {
  computeMarqueeSelectedIds,
  computeShiftSelectionRange,
  getBlockTintClass,
  normalizeMarqueeRect,
  toggleBlockInSelection,
  type BatchMoveTarget,
  type BatchStyleAction,
  type RectBox,
} from '../lib/blockSelection';
import {
  computeLocalSmartContext,
  type SmartContextSuggestion,
} from '../lib/smartContext';
import {
  addPageTag,
  collectWorkspaceTagStats,
  removePageTag,
  suggestTagsForInput,
} from '../lib/pageTags';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { anonymizeText } from '../lib/privacy';
import { BlockSelectionToolbar } from './BlockSelectionToolbar';
import { AttachmentStrip } from './AttachmentStrip';
import { SortableBlockRow } from './SortableBlockRow';
import { SketchBlock } from './SketchBlock';
import { LinkedDatabaseBlock } from './LinkedDatabaseBlock';
import {
  OBJECT_TYPE_DEFINITIONS,
  findSyncedBlockLocations,
  getObjectTypeDefinition,
} from '../lib/beyondNotion';
import { parseClipboardToStructuredBlocks } from '../lib/workspaceSwitchContinuity';
import { serializeSelectedBlocksToPlainText } from '../lib/betterThanNotion';
import type { ChangeProposalItem } from '../types/notion';
import type { ProposalReviewOutcome } from './HomeContinuityView';
import { ProjectContinuityPanel } from './ProjectContinuityPanel';
import {
  extractHeadingsFromBlocks,
  extractHeadingsFromMarkdown,
  toHeadingDomId,
} from '../lib/tocOutline';
import { TOCOutline } from './TOCOutline';
import { SimpleTableBlock } from './SimpleTableBlock';
import {
  BookmarkEmbedBlock,
  EquationBlock,
  NestedChildBlocksList,
} from './RichBlockRenderers';
import {
  getColumnChildBlocks,
  normalizeSimpleTableData,
  partitionNestedBlocks,
} from '../lib/notionParity';
import {
  createDefaultFlowchartConfig,
  createDefaultProposalEstimateConfig,
} from '../lib/clientsAndFlowchartEngine';
import { ProposalEstimateBlockView } from './ProposalEstimateBlockView';
import { FlowchartBlockView } from './FlowchartBlockView';

interface BlockEditorProps {
  page: NotionPage;
  allPages: Record<string, NotionPage>;
  editorMode: 'blocks' | 'markdown';
  collaborators?: CollaboratorPresence[];
  selfClientId?: string | null;
  onFocusBlockChange?: (blockId: string | null) => void;
  onAttachInlineDatabase?: () => void;
  onOpenAiForBlock?: (blockId: string, text: string) => void;
  onOpenCommentsForBlock?: (blockId: string, quote: string) => void;
  onUpdateSourceDbRow?: (
    sourcePageId: string,
    rowId: string,
    propId: string,
    value: PropertyValue
  ) => void;
  onAddSourceDbRow?: (sourcePageId: string, initialProps?: Record<string, PropertyValue>) => void;
  onUpdateSourceDbProperty?: (
    sourcePageId: string,
    propId: string,
    patch: Partial<Omit<import('../types/notion').DatabaseProperty, 'id'>>
  ) => void;
  onEnsureSourceDbRowPage?: (sourcePageId: string, rowId: string) => string | null;
  compactSidePeek?: boolean;
  embeddedInRowSheet?: boolean;
  onSplitBlock?: (
    blockId: string,
    selectionStart: number,
    selectionEnd?: number
  ) => { nextBlockId: string; convertedOnly: boolean } | null;
  onMergeBlockIntoPrevious?: (
    blockId: string
  ) => { prevBlockId: string; cursorOffset: number } | null;
  onRunSkill?: () => Promise<{ ok: boolean; banner: string }> | { ok: boolean; banner: string };
  onNavigateToHomeWaiting?: () => void;
  onUpdatePageMeta: (
    patch: Partial<
      Pick<
        NotionPage,
        | 'title'
        | 'icon'
        | 'cover'
        | 'mcpExposed'
        | 'tags'
        | 'isReadOnly'
        | 'isPinnedProject'
        | 'objectType'
        | 'objectProperties'
        | 'dailyDate'
        | 'skillEnabled'
        | 'skillUses'
        | 'skillDescription'
        | 'skillDatabaseId'
        | 'viewCount'
        | 'compactionImmune'
        | 'compactedMeta'
      >
    >
  ) => void;
  onAddBlock: (
    afterBlockId: string | null,
    initial?: Partial<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>
  ) => string;
  onUpdateBlock: (blockId: string, patch: Partial<Omit<NotionBlock, 'id' | 'hlc'>>) => void;
  onDeleteBlock: (blockId: string) => void;
  onMoveBlock: (blockId: string, targetIndex: number) => void;
  onBatchDeleteBlocks?: (blockIds: string[]) => void;
  onBatchApplyStyle?: (blockIds: string[], action: BatchStyleAction) => void;
  onBatchMoveBlocks?: (blockIds: string[], target: BatchMoveTarget) => void;
  onBatchMoveBlocksToPage?: (targetPageId: string, blockIds: string[]) => void;
  onReplaceBlocksFromMarkdown: (md: string) => void;
  onNavigatePage: (pageId: string) => void;
  onOpenInSplit?: (pageId: string) => void;
  onSelectTag?: (tag: string) => void;
  onCreateSyncedMirror?: (sourceBlockId: string, targetPageId: string) => string | null;
  onExecuteBlockButton?: (
    spec: ButtonAutomationSpec
  ) => { matched: boolean; executedCount: number; summary: string };
  proposals?: ChangeProposalItem[];
  currentUserName?: string;
  honestSyncHeadline?: string;
  onReviewProposal?: (
    proposal: ChangeProposalItem,
    decision: 'approve' | 'request_revision' | 'dismiss',
    reviewerNote?: string
  ) => Promise<ProposalReviewOutcome>;
  onCreateDecisionForProject?: (projectId: string) => void;
  onHandBriefToAgentBoard?: (projectTitle: string, briefMarkdown: string) => void;
  authToken?: string | null;
  onOpenClientPortalForProject?: (projectPage: NotionPage) => void;
  onInspectColdArchive?: (archiveId: string) => void;
  onRestoreColdArchive?: (archiveId: string) => Promise<void> | void;
  onToggleCompactionImmune?: () => void;
  onSweepCompletedTodosOnPage?: () => Promise<void> | void;
  children?: React.ReactNode;
}

interface SlashOption {
  type: BlockType;
  label: string;
  description: string;
  shortcut: string;
  icon: React.ReactNode;
}

const CALLOUT_ICONS = ['💡', '⚠️', '🔐', '🚀', '📌', '🤖', '🧪', '🧭'];

const SLASH_OPTIONS: SlashOption[] = [
  { type: 'paragraph', label: 'Text', description: 'Plain body text with inline Markdown', shortcut: 'p', icon: <Type className="h-4 w-4" /> },
  { type: 'heading1', label: 'Heading 1', description: 'Large section heading', shortcut: '#', icon: <Heading1 className="h-4 w-4" /> },
  { type: 'heading2', label: 'Heading 2', description: 'Medium section heading', shortcut: '##', icon: <Heading2 className="h-4 w-4" /> },
  { type: 'heading3', label: 'Heading 3', description: 'Small subsection heading', shortcut: '###', icon: <Heading3 className="h-4 w-4" /> },
  { type: 'toggle_h1', label: 'Toggle Heading 1', description: 'Collapsible H1 section with nested blocks', shortcut: '>h1', icon: <Heading1 className="h-4 w-4" /> },
  { type: 'toggle_h2', label: 'Toggle Heading 2', description: 'Collapsible H2 section with nested blocks', shortcut: '>h2', icon: <Heading2 className="h-4 w-4" /> },
  { type: 'toggle_h3', label: 'Toggle Heading 3', description: 'Collapsible H3 section with nested blocks', shortcut: '>h3', icon: <Heading3 className="h-4 w-4" /> },
  { type: 'todo', label: 'To-do list', description: 'Track tasks with a checkbox', shortcut: '[]', icon: <ListChecks className="h-4 w-4" /> },
  { type: 'bulleted_list', label: 'Bulleted list', description: 'Simple unordered list', shortcut: '-', icon: <List className="h-4 w-4" /> },
  { type: 'numbered_list', label: 'Numbered list', description: 'Ordered list with automatic numbering', shortcut: '1.', icon: <ListOrdered className="h-4 w-4" /> },
  { type: 'toggle', label: 'Toggle list', description: 'Collapsible block to hide/reveal details', shortcut: '>', icon: <ChevronRight className="h-4 w-4" /> },
  { type: 'simple_table', label: 'Simple Table', description: 'Lightweight 2D grid with optional header row/column', shortcut: 'table', icon: <Table2 className="h-4 w-4" /> },
  { type: 'equation', label: 'Math Equation', description: 'Formatted mathematical LaTeX expression', shortcut: 'math', icon: <Sigma className="h-4 w-4" /> },
  { type: 'bookmark', label: 'Web Bookmark', description: 'Safe external link card with host preview', shortcut: 'bookmark', icon: <Bookmark className="h-4 w-4" /> },
  { type: 'embed', label: 'Media / Embed', description: 'Embed video, audio, PDF, or external URL', shortcut: 'embed', icon: <Globe className="h-4 w-4" /> },
  { type: 'quote', label: 'Quote', description: 'Capture a citation or key principle', shortcut: '"', icon: <MessageSquareQuote className="h-4 w-4" /> },
  { type: 'callout', label: 'Callout', description: 'Highlighted note with an icon', shortcut: '!note', icon: <Sparkles className="h-4 w-4" /> },
  { type: 'columns', label: 'Columns (2–4)', description: 'Side-by-side multi-column layout', shortcut: 'cols', icon: <Columns2 className="h-4 w-4" /> },
  { type: 'synced_block', label: 'Synced Block', description: 'Live CRDT transclusion synced across pages', shortcut: 'sync', icon: <RefreshCw className="h-4 w-4" /> },
  { type: 'button', label: 'Action Button', description: 'Programmable workflow button (zero-eval)', shortcut: 'btn', icon: <Zap className="h-4 w-4" /> },
  { type: 'proposal_estimate', label: 'Proposal & Estimate', description: 'Interactive itemized estimate with optional add-ons & client sign-off', shortcut: 'estimate', icon: <FileSpreadsheet className="h-4 w-4" /> },
  { type: 'flowchart', label: 'Flowchart & Diagram', description: 'Instant process flowchart with shorthand & Gemini mapping', shortcut: 'flowchart', icon: <GitFork className="h-4 w-4" /> },
  { type: 'sketch', label: 'Freehand Sketch', description: 'Inline SVG whiteboard & diagram sketch', shortcut: 'draw', icon: <PenTool className="h-4 w-4" /> },
  { type: 'code', label: 'Code block', description: 'Monospace syntax snippet with copy', shortcut: '```', icon: <Code2 className="h-4 w-4" /> },
  { type: 'image', label: 'Image', description: 'Embed an image with caption (E2EE synced)', shortcut: 'img', icon: <ImageIcon className="h-4 w-4" /> },
  { type: 'database', label: 'Inline Database', description: 'Embed a live Table/Board/List database here', shortcut: 'db', icon: <Database className="h-4 w-4" /> },
  { type: 'linked_database', label: 'Linked Database View', description: 'Live filtered Table/Board/List view of any workspace database', shortcut: 'linked', icon: <Database className="h-4 w-4" /> },
  { type: 'divider', label: 'Divider', description: 'Subtle horizontal section divider', shortcut: '---', icon: <Minus className="h-4 w-4" /> },
];

export function BlockEditor({
  page,
  allPages,
  editorMode,
  collaborators = [],
  selfClientId = null,
  onFocusBlockChange,
  onAttachInlineDatabase,
  onOpenAiForBlock,
  onOpenCommentsForBlock,
  onUpdateSourceDbRow,
  onAddSourceDbRow,
  onUpdateSourceDbProperty,
  onEnsureSourceDbRowPage,
  compactSidePeek = false,
  embeddedInRowSheet = false,
  onSplitBlock,
  onMergeBlockIntoPrevious,
  onRunSkill,
  onNavigateToHomeWaiting,
  onUpdatePageMeta,
  onAddBlock,
  onUpdateBlock,
  onDeleteBlock,
  onMoveBlock,
  onBatchDeleteBlocks,
  onBatchApplyStyle,
  onBatchMoveBlocks,
  onBatchMoveBlocksToPage,
  onReplaceBlocksFromMarkdown,
  onNavigatePage,
  onOpenInSplit,
  onSelectTag,
  onCreateSyncedMirror,
  onExecuteBlockButton,
  proposals = [],
  currentUserName = 'Owner',
  honestSyncHeadline,
  onReviewProposal,
  onCreateDecisionForProject,
  onHandBriefToAgentBoard,
  authToken = null,
  onOpenClientPortalForProject,
  onInspectColdArchive,
  onRestoreColdArchive,
  onToggleCompactionImmune,
  onSweepCompletedTodosOnPage,
  children,
}: BlockEditorProps) {
  const isReadOnly = Boolean(page.isReadOnly);
  const allOrderedBlocks = useMemo(() => getOrderedBlocks(page), [page]);
  const { topLevelBlocks: orderedBlocks, childrenByParentId } = useMemo(
    () => partitionNestedBlocks(allOrderedBlocks),
    [allOrderedBlocks]
  );
  const orderedBlockIds = useMemo(() => orderedBlocks.map((b) => b.id), [orderedBlocks]);
  const backlinks = useMemo(() => getBacklinks(allPages, page), [allPages, page]);

  const handleAddNestedChildBlock = (
    parentBlockId: string,
    childType: BlockType,
    columnId?: string
  ) => {
    onAddBlock(parentBlockId, {
      type: childType,
      content: '',
      parentBlockId,
      columnId,
      checked: childType === 'todo' ? false : undefined,
      tableData: childType === 'simple_table' ? normalizeSimpleTableData() : undefined,
    });
  };
  const otherPages = useMemo(
    () =>
      Object.values(allPages)
        .filter((p) => !p.isTrashed && p.id !== page.id)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allPages, page.id]
  );

  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<RectBox | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [showSchemaDetails, setShowSchemaDetails] = useState<boolean>(false);
  const [showBacklinksPopover, setShowBacklinksPopover] = useState<boolean>(false);
  const [showSkillFiles, setShowSkillFiles] = useState<boolean>(false);
  const [skillRunNotice, setSkillRunNotice] = useState<string | null>(null);
  const [skillRunProposalOk, setSkillRunProposalOk] = useState<boolean>(false);
  const [skillRunning, setSkillRunning] = useState<boolean>(false);
  const [selectionRange, setSelectionRange] = useState<{
    blockId: string;
    start: number;
    end: number;
  } | null>(null);
  const [slashState, setSlashState] = useState<{
    blockId: string;
    query: string;
    activeIndex: number;
  } | null>(null);
  const [wikiState, setWikiState] = useState<{
    blockId: string;
    query: string;
    startIndex: number;
    activeIndex: number;
  } | null>(null);

  const filteredWikiPages = useMemo(() => {
    if (!wikiState) return [];
    const q = wikiState.query.trim().toLowerCase();
    return otherPages
      .filter((p) => !q || p.title.toLowerCase().includes(q))
      .slice(0, 8);
  }, [otherPages, wikiState]);
  const [blockMenuId, setBlockMenuId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [showIconPicker, setShowIconPicker] = useState(false);

  const dndSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );
  const [showCoverPicker, setShowCoverPicker] = useState(false);
  const [showWalkthroughModal, setShowWalkthroughModal] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [copiedBlockId, setCopiedBlockId] = useState<string | null>(null);

  // Page metadata tagging state
  const [tagInput, setTagInput] = useState('');
  const [tagInputFocused, setTagInputFocused] = useState(false);
  // Local-only toggle collapse state when reviewing a read-only page
  const [localToggleCollapsed, setLocalToggleCollapsed] = useState<Record<string, boolean>>({});

  const workspaceTags = useMemo(() => collectWorkspaceTagStats(allPages), [allPages]);
  const tagSuggestions = useMemo(
    () => suggestTagsForInput(tagInput, page.tags ?? [], workspaceTags),
    [tagInput, page.tags, workspaceTags]
  );

  // Raw Markdown split editor state
  const [rawMarkdown, setRawMarkdown] = useState<string>(() => pageToMarkdown(page));
  const [markdownSyncedBadge, setMarkdownSyncedBadge] = useState(false);

  // Smart Context AI / Local next-block suggestions
  const [aiSmartSuggestions, setAiSmartSuggestions] = useState<{
    blockId: string;
    sourceLabel: string;
    items: SmartContextSuggestion[];
  } | null>(null);
  const [loadingAiSmart, setLoadingAiSmart] = useState(false);

  const inputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const blockRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const selectedBlockSet = useMemo(() => new Set(selectedBlockIds), [selectedBlockIds]);

  useEffect(() => {
    onFocusBlockChange?.(focusedBlockId);
  }, [focusedBlockId, onFocusBlockChange]);

  useEffect(() => {
    setCoverFailed(false);
    setRawMarkdown(pageToMarkdown(page));
    setSelectedBlockIds([]);
    setSelectionAnchorId(null);
    setMarqueeRect(null);
    setTagInput('');
    setLocalToggleCollapsed({});
  }, [page.id, editorMode]);

  useEffect(() => {
    if (isReadOnly) {
      setFocusedBlockId(null);
      setSelectedBlockIds([]);
      setSlashState(null);
      setBlockMenuId(null);
      setShowIconPicker(false);
      setShowCoverPicker(false);
      setMarqueeRect(null);
    }
  }, [isReadOnly]);

  const handleCommitTag = (raw: string) => {
    if (isReadOnly) return;
    const nextTags = addPageTag(page.tags ?? [], raw);
    if (nextTags.length !== (page.tags ?? []).length) {
      onUpdatePageMeta({ tags: nextTags });
    }
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (isReadOnly) return;
    onUpdatePageMeta({ tags: removePageTag(page.tags ?? [], tag) });
  };

  // Prune any selected block IDs that no longer exist on the page
  useEffect(() => {
    setSelectedBlockIds((prev) => {
      if (prev.length === 0) return prev;
      const liveSet = new Set(orderedBlockIds);
      const next = prev.filter((id) => liveSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [orderedBlockIds]);

  const showTemporaryNotice = (message: string) => {
    setBatchNotice(message);
    window.setTimeout(() => {
      setBatchNotice((cur) => (cur === message ? null : cur));
    }, 2400);
  };

  const handleBatchDelete = () => {
    if (selectedBlockIds.length === 0) return;
    if (onBatchDeleteBlocks) {
      onBatchDeleteBlocks(selectedBlockIds);
    } else {
      selectedBlockIds.forEach((id) => onDeleteBlock(id));
    }
    setSelectedBlockIds([]);
    setSelectionAnchorId(null);
  };

  const handleBatchStyle = (action: BatchStyleAction) => {
    if (selectedBlockIds.length === 0) return;
    onBatchApplyStyle?.(selectedBlockIds, action);
  };

  const handleBatchMove = (target: BatchMoveTarget) => {
    if (selectedBlockIds.length === 0) return;
    onBatchMoveBlocks?.(selectedBlockIds, target);
  };

  const handleBatchMoveToPage = (targetPageId: string) => {
    if (selectedBlockIds.length === 0 || !onBatchMoveBlocksToPage) return;
    const targetPage = allPages[targetPageId];
    const count = selectedBlockIds.length;
    onBatchMoveBlocksToPage(targetPageId, selectedBlockIds);
    setSelectedBlockIds([]);
    setSelectionAnchorId(null);
    if (targetPage) {
      showTemporaryNotice(`Moved ${count} ${count === 1 ? 'block' : 'blocks'} to ${targetPage.title || 'Untitled'}`);
    }
  };

  // Global keyboard shortcuts when multi-selecting blocks
  useEffect(() => {
    if (selectedBlockIds.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedBlockIds([]);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !isEditingText) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'c' || keyLower === 'x') {
          const selectedOrdered = orderedBlocks.filter((b) => selectedBlockSet.has(b.id));
          if (selectedOrdered.length > 0) {
            e.preventDefault();
            const serialized = serializeSelectedBlocksToPlainText(selectedOrdered);
            try {
              void navigator.clipboard.writeText(serialized);
            } catch {
              // ignore clipboard errors in restricted contexts
            }
            if (keyLower === 'x' && !isReadOnly) {
              handleBatchDelete();
              showTemporaryNotice(`Cut ${selectedOrdered.length} selected blocks`);
            } else {
              showTemporaryNotice(`Copied ${selectedOrdered.length} selected blocks`);
            }
            return;
          }
        }
      }

      if ((e.key === 'Backspace' || e.key === 'Delete') && !isEditingText) {
        e.preventDefault();
        handleBatchDelete();
        return;
      }

      if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        handleBatchMove({ kind: 'up' });
        return;
      }

      if (e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        handleBatchMove({ kind: 'down' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBlockIds, selectedBlockSet, orderedBlocks, isReadOnly, onBatchDeleteBlocks, onBatchMoveBlocks]);

  // Cmd+Drag / Ctrl+Drag marquee box selection + Cmd+Click toggle
  const startMarqueeOrToggle = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isReadOnly || !(e.metaKey || e.ctrlKey) || e.button !== 0 || editorMode !== 'blocks') return;

    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-testid="block-selection-toolbar"]')) return;

    const clickedBlockEl = targetEl?.closest<HTMLElement>('[data-block-id]');
    const clickedBlockId = clickedBlockEl?.getAttribute('data-block-id') ?? null;

    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setFocusedBlockId(null);
    setBlockMenuId(null);
    setSlashState(null);

    const startX = e.clientX;
    const startY = e.clientY;
    let hasDragged = false;

    const onMouseMove = (moveEv: MouseEvent) => {
      const dx = Math.abs(moveEv.clientX - startX);
      const dy = Math.abs(moveEv.clientY - startY);
      if (!hasDragged && dx < 5 && dy < 5) return;
      hasDragged = true;

      const rect = normalizeMarqueeRect(startX, startY, moveEv.clientX, moveEv.clientY);
      setMarqueeRect(rect);

      const entries = orderedBlockIds
        .map((id) => {
          const el = blockRowRefs.current[id];
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            id,
            rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
          };
        })
        .filter((entry): entry is { id: string; rect: RectBox } => entry !== null);

      const hitIds = computeMarqueeSelectedIds(entries, rect);
      setSelectedBlockIds(hitIds);
      if (hitIds.length > 0) {
        setSelectionAnchorId(hitIds[0]);
      }
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      setMarqueeRect(null);

      if (!hasDragged && clickedBlockId) {
        setSelectedBlockIds((prev) => toggleBlockInSelection(orderedBlockIds, prev, clickedBlockId));
        setSelectionAnchorId(clickedBlockId);
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const canBatchMoveUp = useMemo(() => {
    if (selectedBlockIds.length === 0) return false;
    const firstSelectedIndex = orderedBlockIds.findIndex((id) => selectedBlockSet.has(id));
    return firstSelectedIndex > 0;
  }, [orderedBlockIds, selectedBlockIds.length, selectedBlockSet]);

  const canBatchMoveDown = useMemo(() => {
    if (selectedBlockIds.length === 0) return false;
    let lastSelectedIndex = -1;
    for (let i = orderedBlockIds.length - 1; i >= 0; i -= 1) {
      if (selectedBlockSet.has(orderedBlockIds[i])) {
        lastSelectedIndex = i;
        break;
      }
    }
    return lastSelectedIndex !== -1 && lastSelectedIndex < orderedBlockIds.length - 1;
  }, [orderedBlockIds, selectedBlockIds.length, selectedBlockSet]);

  const filteredSlashOptions = useMemo(() => {
    if (!slashState) return [];
    const q = slashState.query.toLowerCase();
    return SLASH_OPTIONS.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.type.toLowerCase().includes(q) ||
        opt.shortcut.toLowerCase().includes(q)
    );
  }, [slashState]);

  const focusBlock = (blockId: string, cursorOffset?: number) => {
    if (isReadOnly) return;
    setSelectedBlockIds([]);
    setSelectionAnchorId(blockId);
    setFocusedBlockId(blockId);
    setSelectionRange(null);
    requestAnimationFrame(() => {
      const el = inputRefs.current[blockId];
      if (el) {
        el.focus();
        const pos =
          typeof cursorOffset === 'number'
            ? Math.max(0, Math.min(el.value.length, cursorOffset))
            : el.value.length;
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const applyInlineWrap = (block: NotionBlock, prefix: string, suffix = prefix, fallbackText = 'text') => {
    const el = inputRefs.current[block.id];
    const value = block.content;
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const selected = value.slice(start, end) || fallbackText;
    const nextValue = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
    onUpdateBlock(block.id, { content: nextValue });
    requestAnimationFrame(() => {
      const target = inputRefs.current[block.id];
      if (target) {
        target.focus();
        target.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
      }
    });
  };

  const applySlashCommand = (blockId: string, type: BlockType) => {
    if (type === 'database') {
      onUpdateBlock(blockId, { content: '' });
      onAttachInlineDatabase?.();
      setSlashState(null);
      return;
    }
    onUpdateBlock(blockId, {
      type,
      content: '',
      checked: type === 'todo' ? false : undefined,
      collapsed:
        type === 'toggle' ||
        type === 'toggle_h1' ||
        type === 'toggle_h2' ||
        type === 'toggle_h3'
          ? false
          : undefined,
      toggleBody: type === 'toggle' ? '' : undefined,
      language: type === 'code' ? 'typescript' : undefined,
      icon: type === 'callout' ? '💡' : undefined,
      imageUrl:
        type === 'image' || type === 'bookmark' || type === 'embed' ? '' : undefined,
      tableData: type === 'simple_table' ? normalizeSimpleTableData() : undefined,
      columns:
        type === 'columns'
          ? [
              { id: 'col_1', content: '' },
              { id: 'col_2', content: '' },
            ]
          : undefined,
      syncGroupId:
        type === 'synced_block'
          ? `sync_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
          : undefined,
      buttonConfig:
        type === 'button'
          ? {
              label: 'Log Action to Today',
              style: 'primary',
              condition: { operator: 'always' },
              actions: [
                {
                  kind: 'append_block_to_page',
                  targetPageId: 'daily_today',
                  blockType: 'todo',
                  template: 'Follow up from {{page.title}} ({{date}})',
                },
              ],
            }
          : undefined,
      sketchStrokes: type === 'sketch' ? [] : undefined,
      sketchHeight: type === 'sketch' ? 220 : undefined,
      linkedDbConfig:
        type === 'linked_database'
          ? {
              sourceDatabasePageId:
                Object.values(allPages).find((p) => !p.isTrashed && Boolean(p.database))?.id ?? '',
              viewType: 'table',
              filterValue: '',
            }
          : undefined,
      proposalConfig:
        type === 'proposal_estimate' ? createDefaultProposalEstimateConfig() : undefined,
      flowchartConfig:
        type === 'flowchart' ? createDefaultFlowchartConfig() : undefined,
    });
    setSlashState(null);
    if (
      type !== 'divider' &&
      type !== 'image' &&
      type !== 'sketch' &&
      type !== 'columns' &&
      type !== 'button' &&
      type !== 'linked_database' &&
      type !== 'proposal_estimate' &&
      type !== 'flowchart' &&
      type !== 'simple_table' &&
      type !== 'equation' &&
      type !== 'bookmark' &&
      type !== 'embed'
    ) {
      focusBlock(blockId);
    }
  };

  const applySmartContextSuggestion = (afterBlockId: string, suggestion: SmartContextSuggestion) => {
    if (suggestion.blockType === 'database') {
      onAttachInlineDatabase?.();
      showTemporaryNotice('Smart Context attached inline database');
      return;
    }
    const createdId = onAddBlock(afterBlockId, {
      type: suggestion.blockType,
      content: suggestion.starterContent ?? '',
      checked: suggestion.blockType === 'todo' ? false : undefined,
      collapsed: suggestion.blockType === 'toggle' ? false : undefined,
      toggleBody: suggestion.blockType === 'toggle' ? '' : undefined,
      language: suggestion.blockType === 'code' ? suggestion.language || 'typescript' : undefined,
      icon: suggestion.blockType === 'callout' ? suggestion.icon || '💡' : undefined,
    });
    setAiSmartSuggestions(null);
    if (suggestion.blockType !== 'divider') {
      focusBlock(createdId);
    }
  };

  const requestAiSmartContext = async (block: NotionBlock, index: number) => {
    setLoadingAiSmart(true);
    try {
      const sanitizedCurrent = anonymizeText(block.content).sanitized;
      const preceding = orderedBlocks
        .slice(Math.max(0, index - 3), index)
        .map((b) => ({ type: b.type, content: anonymizeText(b.content).sanitized }));
      const res = await fetch('/api/ai/smart-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageTitle: anonymizeText(page.title).sanitized,
          currentBlockType: block.type,
          currentContent: sanitizedCurrent,
          previousBlocks: preceding,
          useAi: true,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          source: string;
          providerUsed?: string;
          suggestions?: SmartContextSuggestion[];
        };
        if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
          setAiSmartSuggestions({
            blockId: block.id,
            sourceLabel:
              data.source === 'ai'
                ? `AI (${data.providerUsed || 'configured provider'})`
                : 'Local Smart Context',
            items: data.suggestions,
          });
        }
      }
    } catch {
      // Keep instant local suggestions active offline
    } finally {
      setLoadingAiSmart(false);
    }
  };

  const applyWikiLinkSelection = (block: NotionBlock, targetPage: NotionPage) => {
    if (!wikiState || wikiState.blockId !== block.id) return;
    const prefix = block.content.slice(0, wikiState.startIndex);
    const suffix = block.content.slice(wikiState.startIndex + 2 + wikiState.query.length);
    const cleanSuffix = suffix.startsWith(']]') ? suffix.slice(2) : suffix;
    const nextContent = `${prefix}[[${targetPage.title}]]${cleanSuffix}`;
    onUpdateBlock(block.id, { content: nextContent });
    setWikiState(null);
    requestAnimationFrame(() => {
      const el = inputRefs.current[block.id];
      if (el) {
        el.focus();
        const caret = prefix.length + targetPage.title.length + 4;
        el.setSelectionRange(caret, caret);
      }
    });
  };

  const handleBlockPaste = (
    e: React.ClipboardEvent<HTMLTextAreaElement>,
    block: NotionBlock
  ) => {
    if (isReadOnly || block.type === 'code') return;
    const html = e.clipboardData.getData('text/html') || '';
    const plain = e.clipboardData.getData('text/plain') || '';
    const hasRichStructure =
      Boolean(html && /<(h[1-6]|ul|ol|li|blockquote|pre|code|p|br)\b/i.test(html)) ||
      plain.includes('\n');
    if (!hasRichStructure) return;

    const structured = parseClipboardToStructuredBlocks(plain, html);
    if (structured.length === 0) return;
    if (
      structured.length === 1 &&
      structured[0].type === 'paragraph' &&
      !html
    ) {
      return;
    }

    e.preventDefault();
    let cursorBlockId = block.id;
    let startIdx = 0;
    if (block.content.trim() === '') {
      const first = structured[0];
      onUpdateBlock(block.id, {
        type: first.type,
        content: first.content,
        checked: first.checked,
        language: first.language,
      });
      startIdx = 1;
    }
    for (let i = startIdx; i < structured.length; i += 1) {
      const item = structured[i];
      cursorBlockId = onAddBlock(cursorBlockId, {
        type: item.type,
        content: item.content,
        checked: item.checked,
        language: item.language,
      });
    }
    setBatchNotice(`Pasted ${structured.length} structured block${structured.length === 1 ? '' : 's'}`);
    window.setTimeout(() => setBatchNotice(null), 2200);
    focusBlock(cursorBlockId);
  };

  const handleBlockChange = (block: NotionBlock, value: string, selectionPos?: number | null) => {
    // Check live [[ internal page link trigger near caret
    const caret = typeof selectionPos === 'number' ? selectionPos : value.length;
    const textBeforeCaret = value.slice(0, caret);
    const openWikiIdx = textBeforeCaret.lastIndexOf('[[');
    if (openWikiIdx >= 0) {
      const fragment = textBeforeCaret.slice(openWikiIdx + 2);
      if (!fragment.includes(']') && !fragment.includes('\n') && fragment.length <= 64) {
        setWikiState({
          blockId: block.id,
          query: fragment,
          startIndex: openWikiIdx,
          activeIndex: 0,
        });
      } else if (wikiState?.blockId === block.id) {
        setWikiState(null);
      }
    } else if (wikiState?.blockId === block.id) {
      setWikiState(null);
    }

    // Check live slash command trigger
    if (value.startsWith('/')) {
      setSlashState({
        blockId: block.id,
        query: value.slice(1),
        activeIndex: 0,
      });
      onUpdateBlock(block.id, { content: value });
      return;
    } else if (slashState?.blockId === block.id) {
      setSlashState(null);
    }

    // Live Markdown block shortcuts on paragraph blocks
    if (block.type === 'paragraph') {
      const shortcut = detectMarkdownShortcut(value);
      if (shortcut) {
        onUpdateBlock(block.id, {
          type: shortcut.type,
          content: shortcut.remaining,
          checked: shortcut.checked,
          collapsed: shortcut.type === 'toggle' ? false : undefined,
          language: shortcut.type === 'code' ? 'typescript' : undefined,
        });
        return;
      }
    }

    onUpdateBlock(block.id, { content: value });
  };

  const handleBlockKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    block: NotionBlock,
    index: number
  ) => {
    // [[ Internal page link autocomplete navigation
    if (wikiState && wikiState.blockId === block.id) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setWikiState((prev) =>
          prev
            ? {
                ...prev,
                activeIndex: (prev.activeIndex + 1) % Math.max(1, filteredWikiPages.length),
              }
            : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setWikiState((prev) =>
          prev
            ? {
                ...prev,
                activeIndex:
                  (prev.activeIndex - 1 + Math.max(1, filteredWikiPages.length)) %
                  Math.max(1, filteredWikiPages.length),
              }
            : null
        );
        return;
      }
      if (e.key === 'Enter' && filteredWikiPages.length > 0) {
        e.preventDefault();
        const chosen = filteredWikiPages[wikiState.activeIndex] ?? filteredWikiPages[0];
        applyWikiLinkSelection(block, chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setWikiState(null);
        return;
      }
    }

    // Slash menu navigation
    if (slashState && slashState.blockId === block.id) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashState((prev) =>
          prev
            ? {
                ...prev,
                activeIndex: (prev.activeIndex + 1) % Math.max(1, filteredSlashOptions.length),
              }
            : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashState((prev) =>
          prev
            ? {
                ...prev,
                activeIndex:
                  (prev.activeIndex - 1 + Math.max(1, filteredSlashOptions.length)) %
                  Math.max(1, filteredSlashOptions.length),
              }
            : null
        );
        return;
      }
      if (e.key === 'Enter' && filteredSlashOptions.length > 0) {
        e.preventDefault();
        const chosen = filteredSlashOptions[slashState.activeIndex] ?? filteredSlashOptions[0];
        applySlashCommand(block.id, chosen.type);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashState(null);
        return;
      }
    }

    // Rich inline Markdown formatting shortcuts (Cmd/Ctrl + B / I / E)
    if ((e.metaKey || e.ctrlKey) && block.type !== 'code') {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        applyInlineWrap(block, '**', '**', 'bold');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        applyInlineWrap(block, '*', '*', 'italic');
        return;
      }
      if (k === 'e') {
        e.preventDefault();
        applyInlineWrap(block, '`', '`', 'code');
        return;
      }
    }

    // Enter splits block at cursor or creates next block (Shift+Enter inserts newline inside code/paragraph)
    if (e.key === 'Enter' && !e.shiftKey && block.type !== 'code') {
      e.preventDefault();
      if (onSplitBlock) {
        const splitRes = onSplitBlock(
          block.id,
          e.currentTarget.selectionStart,
          e.currentTarget.selectionEnd
        );
        if (splitRes) {
          focusBlock(splitRes.nextBlockId, 0);
          return;
        }
      }

      const nextType: BlockType =
        block.type === 'bulleted_list' || block.type === 'numbered_list' || block.type === 'todo'
          ? block.content.trim() === ''
            ? 'paragraph'
            : block.type
          : 'paragraph';

      if (
        (block.type === 'bulleted_list' || block.type === 'numbered_list' || block.type === 'todo') &&
        block.content.trim() === ''
      ) {
        onUpdateBlock(block.id, { type: 'paragraph', checked: undefined });
        return;
      }

      const createdId = onAddBlock(block.id, {
        type: nextType,
        checked: nextType === 'todo' ? false : undefined,
        indent: block.indent ?? 0,
      });
      focusBlock(createdId, 0);
      return;
    }

    // Backspace at caret 0 converts non-paragraph to paragraph, or merges into previous block preserving cursor offset
    if (
      e.key === 'Backspace' &&
      e.currentTarget.selectionStart === 0 &&
      e.currentTarget.selectionEnd === 0
    ) {
      if (block.type !== 'paragraph') {
        e.preventDefault();
        onUpdateBlock(block.id, { type: 'paragraph', checked: undefined, indent: 0 });
        return;
      }
      if (index > 0 && onMergeBlockIntoPrevious) {
        const merged = onMergeBlockIntoPrevious(block.id);
        if (merged) {
          e.preventDefault();
          focusBlock(merged.prevBlockId, merged.cursorOffset);
          return;
        }
      }
      if (block.content === '' && orderedBlocks.length > 1) {
        e.preventDefault();
        const prevBlock = orderedBlocks[Math.max(0, index - 1)];
        onDeleteBlock(block.id);
        if (prevBlock && prevBlock.id !== block.id) {
          focusBlock(prevBlock.id);
        }
        return;
      }
    }

    // Tab / Shift+Tab indents lists
    if (e.key === 'Tab' && (block.type === 'bulleted_list' || block.type === 'numbered_list' || block.type === 'todo')) {
      e.preventDefault();
      const delta = e.shiftKey ? -1 : 1;
      const nextIndent = Math.max(0, Math.min(3, (block.indent ?? 0) + delta));
      onUpdateBlock(block.id, { indent: nextIndent });
      return;
    }

    // Alt+ArrowUp / Alt+ArrowDown reorders blocks
    if (e.altKey && e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      onMoveBlock(block.id, index - 1);
      return;
    }
    if (e.altKey && e.key === 'ArrowDown' && index < orderedBlocks.length - 1) {
      e.preventDefault();
      onMoveBlock(block.id, index + 1);
      return;
    }

    // Up / Down arrow between blocks
    if (e.key === 'ArrowUp' && index > 0 && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      focusBlock(orderedBlocks[index - 1].id);
    } else if (
      e.key === 'ArrowDown' &&
      index < orderedBlocks.length - 1 &&
      e.currentTarget.selectionStart === e.currentTarget.value.length
    ) {
      e.preventDefault();
      focusBlock(orderedBlocks[index + 1].id);
    }
  };

  const renderInlineContent = (text: string) => {
    const tokens = parseInlineMarkdown(text);
    return tokens.map((token, idx) => {
      switch (token.kind) {
        case 'bold':
          return (
            <strong key={idx} className="font-semibold text-[#37352F] dark:text-white">
              {token.text}
            </strong>
          );
        case 'italic':
          return (
            <em key={idx} className="italic">
              {token.text}
            </em>
          );
        case 'strike':
          return (
            <del key={idx} className="line-through opacity-70">
              {token.text}
            </del>
          );
        case 'code':
          return (
            <code
              key={idx}
              className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[0.86em] text-[#EB5757] dark:bg-white/[0.1] dark:text-[#FF7B72]"
            >
              {token.text}
            </code>
          );
        case 'link':
          return (
            <a
              key={idx}
              href={isSafeUrl(token.url) ? token.url : '#'}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="underline decoration-[#37352F]/35 underline-offset-2 hover:decoration-[#37352F] dark:decoration-white/35 dark:hover:decoration-white"
            >
              {token.label}
            </a>
          );
        case 'wikilink': {
          const targetPage = Object.values(allPages).find(
            (p) => !p.isTrashed && p.title.toLowerCase() === token.target.toLowerCase()
          );
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (targetPage) onNavigatePage(targetPage.id);
              }}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-medium text-[#37352F] underline decoration-black/25 underline-offset-2 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:decoration-white/25 dark:hover:bg-white/[0.08]"
            >
              <span>{targetPage?.icon ?? '📄'}</span>
              <span>{token.target}</span>
            </button>
          );
        }
        default:
          return <React.Fragment key={idx}>{token.text}</React.Fragment>;
      }
    });
  };

  const fontClass =
    page.style.font === 'serif'
      ? 'font-notion-serif'
      : page.style.font === 'mono'
        ? 'font-notion-mono'
        : 'font-notion-sans';

  const isDatabaseCanvas = Boolean(page.database);
  const containerWidthClass =
    isDatabaseCanvas || compactSidePeek
      ? 'max-w-none'
      : page.style.fullWidth
        ? 'max-w-[1200px]'
        : 'max-w-[820px]';
  const baseTextClass = page.style.smallText || compactSidePeek ? 'text-[13.5px]' : 'text-[14.5px]';

  const tocHeadings = useMemo(
    () =>
      editorMode === 'markdown'
        ? extractHeadingsFromMarkdown(rawMarkdown, `md-${page.id}`)
        : extractHeadingsFromBlocks(allOrderedBlocks),
    [allOrderedBlocks, editorMode, page.id, rawMarkdown]
  );

  // Compute numbered list ordinal for each block
  let numberedCounter = 0;

  return (
    <div
      className={`${embeddedInRowSheet ? 'pb-6' : 'min-h-full pb-28'} ${fontClass}`}
      data-readonly={isReadOnly ? 'true' : 'false'}
      data-embedded-row-sheet={embeddedInRowSheet ? 'true' : undefined}
    >
      {/* Fixed/Sticky Collapsible Table of Contents Rail */}
      {!embeddedInRowSheet && tocHeadings.length > 0 && (
        <TOCOutline headings={tocHeadings} compact={compactSidePeek} />
      )}
      {/* Subtle Read-Only View Mode Banner */}
      {isReadOnly && !embeddedInRowSheet && (
        <div
          data-testid="readonly-banner"
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-600/20 bg-amber-50/80 px-6 py-2 text-xs text-amber-900 dark:border-amber-400/20 dark:bg-amber-950/35 dark:text-amber-200"
        >
          <span className="flex items-center gap-2 font-medium">
            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
            Read-only view — block editor controls are disabled for reviewing static or shared content.
          </span>
          <button
            type="button"
            data-testid="readonly-unlock-btn"
            onClick={() => onUpdatePageMeta({ isReadOnly: false })}
            className="inline-flex items-center gap-1 rounded-md border border-amber-700/25 bg-white px-2.5 py-1 text-[11.5px] font-medium text-amber-900 transition-colors hover:bg-amber-100/70 dark:border-amber-400/30 dark:bg-[#232018] dark:text-amber-200 dark:hover:bg-amber-900/40"
          >
            <Unlock className="h-3 w-3" />
            Unlock page
          </button>
        </div>
      )}

      {/* Page Cover Banner */}
      {!embeddedInRowSheet && page.cover && (
        <div className="group relative h-[210px] w-full overflow-hidden bg-[#F1F1EF] dark:bg-[#252525]">
          {!coverFailed ? (
            <img
              src={page.cover}
              alt={`${page.title} cover`}
              referrerPolicy="no-referrer"
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-r from-[#E8E7E3] via-[#F4F3F0] to-[#E2E4E8] dark:from-[#262626] dark:via-[#2C2C2C] dark:to-[#222428]" />
          )}

          {!isReadOnly && (
            <div className="absolute right-6 bottom-3 flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => setShowCoverPicker((v) => !v)}
                className="rounded-md border border-black/10 bg-white/90 px-2.5 py-1 text-xs font-medium text-[#37352F] shadow-xs backdrop-blur-xs hover:bg-white dark:border-white/15 dark:bg-[#252525]/90 dark:text-[#E6E5E1]"
              >
                Change cover
              </button>
              <button
                type="button"
                onClick={() => onUpdatePageMeta({ cover: null })}
                className="rounded-md border border-black/10 bg-white/90 px-2.5 py-1 text-xs font-medium text-[#37352F] shadow-xs backdrop-blur-xs hover:bg-white dark:border-white/15 dark:bg-[#252525]/90 dark:text-[#E6E5E1]"
              >
                Remove
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Content Canvas */}
      <div
        className={`mx-auto w-full ${
          embeddedInRowSheet
            ? 'px-0'
            : isDatabaseCanvas || compactSidePeek
              ? 'px-5 sm:px-8'
              : 'px-6 sm:px-14'
        } ${containerWidthClass}`}
      >
        {/* Cover & Icon Controls */}
        {!embeddedInRowSheet && (
        <div className={`relative ${page.cover ? '-mt-8' : isDatabaseCanvas || compactSidePeek ? 'pt-5' : 'pt-9'}`}>
          <div className="group/header">
            {!isDatabaseCanvas && (
              <div className="flex items-center gap-2">
                {isReadOnly ? (
                  <div className="flex h-13 w-13 items-center justify-center rounded-lg bg-white/80 text-[42px] leading-none dark:bg-[#191919]/80">
                    {page.icon}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowIconPicker((v) => !v)}
                    aria-label="Change page icon"
                    className="flex h-13 w-13 items-center justify-center rounded-lg bg-white/80 text-[42px] leading-none transition-colors hover:bg-black/[0.05] dark:bg-[#191919]/80 dark:hover:bg-white/[0.07]"
                  >
                    {page.icon}
                  </button>
                )}
              </div>
            )}

            {/* Quiet Page Action Strip (`↙ N backlinks · Add cover · Add comment`) */}
            {!compactSidePeek && (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-[12px] text-[#787774] dark:text-[#8E8D89]">
                {backlinks.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowBacklinksPopover((v) => !v)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 tabular-nums transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                    >
                      <ArrowDownLeft className="h-3.5 w-3.5 opacity-75" />
                      <span>
                        {backlinks.length} backlink{backlinks.length === 1 ? '' : 's'}
                      </span>
                    </button>
                    {showBacklinksPopover && (
                      <div className="absolute left-0 top-7 z-30 w-64 rounded-lg border border-black/[0.1] bg-white p-1.5 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]">
                        <div className="px-2 py-1 text-[11px] font-medium text-[#787774]">
                          Linked to this page
                        </div>
                        {backlinks.map((bl) => (
                          <div
                            key={bl.id}
                            className="flex items-center justify-between gap-1 rounded px-2 py-1 text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setShowBacklinksPopover(false);
                                onNavigatePage(bl.id);
                              }}
                              className="truncate text-left text-[#37352F] dark:text-[#EAE9E5]"
                            >
                              {bl.icon} {bl.title}
                            </button>
                            {onOpenInSplit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setShowBacklinksPopover(false);
                                  onOpenInSplit(bl.id);
                                }}
                                className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-[#2383E2] hover:bg-[#2383E2]/10"
                              >
                                Side
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {!isReadOnly && (
                  <div className="flex flex-wrap items-center gap-1 opacity-85 transition-opacity hover:opacity-100">
                    <button
                      type="button"
                      data-testid="page-record-walkthrough-btn"
                      onClick={() => setShowWalkthroughModal(true)}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium text-[#2383E2] whitespace-nowrap shrink-0 transition-colors hover:bg-[#2383E2]/10 dark:text-[#6CB2F7]"
                    >
                      <Video className="h-3.5 w-3.5" />
                      <span>Record clip</span>
                    </button>
                    {isDatabaseCanvas && (
                      <button
                        type="button"
                        onClick={() => setShowIconPicker((v) => !v)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                      >
                        <Smile className="h-3.5 w-3.5" />
                        <span>{page.icon} Icon</span>
                      </button>
                    )}
                    {!page.cover && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePageMeta({ cover: COVER_GALLERY[0].url });
                          setShowCoverPicker(true);
                        }}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>Add cover</span>
                      </button>
                    )}
                    {onOpenCommentsForBlock && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenCommentsForBlock(
                            orderedBlocks[0]?.id ?? page.id,
                            page.title || 'Page discussion'
                          )
                        }
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span>Add comment</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Skill Header Bar (`[Skill]` badge on left + `Enabled [toggle] · Sliders · [Run]` on right) */}
            {page.objectType === 'skill' && (
              <div
                data-testid="skill-page-toolbar"
                className="mt-3 mb-1 flex flex-wrap items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-1.5 rounded-[5px] bg-black/[0.055] px-2 py-0.5 text-[12px] font-medium text-[#5A5852] dark:bg-white/[0.08] dark:text-[#C8C7C3]">
                  <FileCode2 className="h-3.5 w-3.5 opacity-80" />
                  <span>Skill</span>
                </span>

                <div className="flex items-center gap-2.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[#37352F] dark:text-[#EAE9E5]">
                    <span>Enabled</span>
                    <button
                      type="button"
                      role="switch"
                      data-testid="skill-enabled-switch"
                      aria-checked={page.skillEnabled !== false}
                      disabled={isReadOnly}
                      onClick={() =>
                        onUpdatePageMeta({ skillEnabled: page.skillEnabled === false })
                      }
                      className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full transition-colors ${
                        page.skillEnabled !== false
                          ? 'bg-[#2383E2]'
                          : 'bg-black/[0.2] dark:bg-white/[0.22]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                          page.skillEnabled !== false ? 'translate-x-[15px]' : 'translate-x-[2px]'
                        }`}
                      />
                    </button>
                  </label>

                  <button
                    type="button"
                    aria-label="Configure skill properties"
                    title="Skill schema & triggers"
                    onClick={() => setShowSchemaDetails((v) => !v)}
                    className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[#787774] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    data-testid="skill-run-btn"
                    disabled={skillRunning}
                    onClick={async () => {
                      if (onRunSkill) {
                        setSkillRunning(true);
                        try {
                          const res = await onRunSkill();
                          setSkillRunProposalOk(res.ok);
                          setSkillRunNotice(res.banner);
                        } finally {
                          setSkillRunning(false);
                        }
                        return;
                      }
                      const nextUses = (page.skillUses ?? 32) + 1;
                      onUpdatePageMeta({ skillUses: nextUses });
                      setSkillRunProposalOk(false);
                      setSkillRunNotice(`Skill run recorded · ${nextUses} total uses`);
                    }}
                    className="inline-flex h-7 items-center rounded-[6px] bg-[#2383E2] px-3 text-[12.5px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-60"
                  >
                    {skillRunning ? 'Running…' : 'Run'}
                  </button>
                </div>
              </div>
            )}

            {skillRunNotice && page.objectType === 'skill' && (
              <div
                role="status"
                data-testid="skill-run-feedback"
                className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#2383E2]/[0.09] px-2.5 py-1.5 text-[12px] tabular-nums text-[#1F6BC0] dark:bg-[#2383E2]/[0.16] dark:text-[#6CB2F7]"
              >
                <span className="min-w-0 flex-1">{skillRunNotice}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {skillRunProposalOk && onNavigateToHomeWaiting && (
                    <button
                      type="button"
                      data-testid="skill-review-home-btn"
                      onClick={onNavigateToHomeWaiting}
                      className="rounded bg-[#2383E2] px-2 py-0.5 text-[11.5px] font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                    >
                      Review in Home →
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSkillRunNotice(null)}
                    className="text-xs opacity-75 hover:opacity-100 whitespace-nowrap shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {!isReadOnly && showIconPicker && (
              <div className="mt-2 inline-flex flex-wrap gap-1 rounded-lg border border-black/[0.1] bg-white p-2 shadow-lg dark:border-white/[0.12] dark:bg-[#252525]">
                {ICON_CHOICES.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => {
                      onUpdatePageMeta({ icon: ic });
                      setShowIconPicker(false);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded text-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  >
                    {ic}
                  </button>
                ))}
              </div>
            )}

            {!isReadOnly && showCoverPicker && (
              <div className="mt-2 rounded-lg border border-black/[0.1] bg-white p-3 shadow-lg dark:border-white/[0.12] dark:bg-[#252525]">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-[#787774]">Choose editorial cover</span>
                  <button
                    type="button"
                    onClick={() => setShowCoverPicker(false)}
                    className="text-xs text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                  >
                    Done
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {COVER_GALLERY.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onUpdatePageMeta({ cover: c.url });
                        setShowCoverPicker(false);
                      }}
                      className="overflow-hidden rounded-md border border-black/10 text-left transition-transform hover:scale-[1.01] dark:border-white/10"
                    >
                      <img
                        src={c.url}
                        alt={c.label}
                        referrerPolicy="no-referrer"
                        className="h-16 w-full object-cover"
                      />
                      <div className="px-2 py-1 text-[11px] text-[#5A5852] dark:text-[#A5A4A0]">
                        {c.label}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Page H1 Title */}
            {isReadOnly ? (
              <h1
                data-testid="readonly-page-title"
                className={`mt-1.5 leading-[1.2] font-bold tracking-[-0.02em] break-words text-[#37352F] dark:text-[#ECEBE8] ${
                  isDatabaseCanvas || compactSidePeek
                    ? 'text-[23px] sm:text-[26px]'
                    : 'text-[28px] sm:text-[34px]'
                }`}
              >
                {page.title || 'Untitled'}
              </h1>
            ) : (
              <textarea
                rows={1}
                aria-label="Page title"
                value={page.title}
                ref={(el) => {
                  if (el) {
                    el.style.height = 'auto';
                    el.style.height = `${el.scrollHeight}px`;
                  }
                }}
                onChange={(e) => {
                  e.currentTarget.style.height = 'auto';
                  e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
                  onUpdatePageMeta({ title: e.target.value.replace(/\r?\n/g, ' ') });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (orderedBlocks[0]) {
                      focusBlock(orderedBlocks[0].id);
                    }
                  }
                }}
                placeholder="Untitled"
                className={`mt-1.5 block w-full resize-none overflow-hidden bg-transparent leading-[1.2] font-bold tracking-[-0.02em] break-words text-[#37352F] outline-none placeholder:text-[#37352F]/25 dark:text-[#ECEBE8] dark:placeholder:text-white/20 ${
                  isDatabaseCanvas || compactSidePeek
                    ? 'text-[23px] sm:text-[26px]'
                    : 'text-[28px] sm:text-[34px]'
                }`}
              />
            )}

            {/* Skill Page Borderless 2-Column Property Rows (`≡ Description` / `📎 Files`) */}
            {page.objectType === 'skill' && (
              <div
                data-testid="skill-properties-table"
                className="mt-4 mb-2 space-y-1 border-b border-black/[0.07] pb-4 text-[13px] dark:border-white/[0.08]"
              >
                <div className="grid grid-cols-[140px_1fr] items-start gap-2 rounded px-1 py-1 hover:bg-black/[0.025] dark:hover:bg-white/[0.03]">
                  <span className="flex items-center gap-2 pt-0.5 text-[#787774] dark:text-[#9B9A97]">
                    <AlignLeft className="h-3.5 w-3.5 shrink-0" />
                    <span>Description</span>
                  </span>
                  {isReadOnly ? (
                    <span className="break-words text-[#37352F] dark:text-[#EAE9E5]">
                      {page.skillDescription || 'Empty'}
                    </span>
                  ) : (
                    <textarea
                      rows={1}
                      aria-label="Skill description"
                      value={page.skillDescription ?? ''}
                      ref={(el) => {
                        if (el) {
                          el.style.height = 'auto';
                          el.style.height = `${el.scrollHeight}px`;
                        }
                      }}
                      onChange={(e) => {
                        e.currentTarget.style.height = 'auto';
                        e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
                        onUpdatePageMeta({ skillDescription: e.target.value.replace(/\r?\n/g, ' ') });
                      }}
                      placeholder="Empty"
                      className="block w-full resize-none overflow-hidden bg-transparent leading-snug break-words text-[#37352F] outline-none placeholder:text-[#9B9A97]/75 dark:text-[#EAE9E5] dark:placeholder:text-[#787774]"
                    />
                  )}
                </div>

                <div className="grid grid-cols-[140px_1fr] items-start gap-2 rounded px-1 py-1 hover:bg-black/[0.025] dark:hover:bg-white/[0.03]">
                  <span className="flex items-center gap-2 pt-0.5 text-[#787774] dark:text-[#9B9A97]">
                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                    <span>Files</span>
                  </span>
                  <div>
                    {!showSkillFiles ? (
                      <button
                        type="button"
                        onClick={() => setShowSkillFiles(true)}
                        className="text-left text-[#9B9A97]/80 hover:text-[#37352F] dark:text-[#787774] dark:hover:text-[#EAE9E5]"
                      >
                        Empty
                      </button>
                    ) : (
                      <AttachmentStrip
                        targetType="page"
                        targetId={page.id}
                        compact
                        heading="Skill Files"
                        readOnly={isReadOnly}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Quiet Unboxed Page Metadata Line (hidden on clean Skill pages unless schema details toggled; test IDs preserved in DOM) */}
            <div
              className={
                page.objectType === 'skill' && !showSchemaDetails
                  ? 'sr-only'
                  : 'mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[#787774] dark:text-[#9B9A97]'
              }
            >
              <span className="tabular-nums">
                Updated{' '}
                {new Date(page.updatedAt).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </span>
              <span aria-hidden="true">·</span>
              <span
                data-testid="page-privacy-status"
                title={
                  page.mcpExposed
                    ? 'Agent access is ON: plaintext content is synced to the server agent index for MCP/API tools.'
                    : 'Agent access is OFF: content stays encrypted in your browser vault and is never transmitted to the server agent index.'
                }
              >
                {page.mcpExposed
                  ? 'Agent Indexed'
                  : 'Private (client-encrypted)'}
              </span>
              {honestSyncHeadline && !compactSidePeek && (
                <>
                  <span aria-hidden="true">·</span>
                  <span data-testid="editor-honest-save-state" className="tabular-nums">
                    {honestSyncHeadline.replace(/^E2EE Vault Synced$/i, 'Synced')}
                  </span>
                </>
              )}
              {(!page.objectType || page.objectType === 'page') && !isReadOnly && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    data-testid="toggle-page-schema-btn"
                    onClick={() => setShowSchemaDetails((v) => !v)}
                    className="rounded-lg px-2 py-0.5 text-[11.5px] text-[#787774] transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                  >
                    {showSchemaDetails ? 'Hide properties' : '+ Properties & files'}
                  </button>
                </>
              )}
              {(page.objectType === 'project' || page.objectType === 'decision') && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    data-testid="toggle-raw-properties-btn"
                    aria-expanded={showSchemaDetails}
                    onClick={() => setShowSchemaDetails((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] font-medium text-[#757470] transition-colors hover:bg-black/[0.04] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>{showSchemaDetails ? 'Hide properties & files' : 'Properties & files'}</span>
                  </button>
                </>
              )}
              {page.mcpExposed && !isReadOnly && (() => {
                const upperTitle = (page.title || '').toUpperCase();
                const isProtectedPatternTitle = [
                  'CONTRACT - READ FIRST',
                  'DEPLOY LOCK',
                  'JOBS',
                  'CLERK',
                  'START HERE',
                  'PAPER-LITE-1',
                ].some((pat) => upperTitle.includes(pat));
                const hasStateHeading = orderedBlocks
                  .slice(0, 20)
                  .some(
                    (b) =>
                      (b.type === 'heading1' ||
                        b.type === 'heading2' ||
                        b.type === 'heading3' ||
                        b.type === 'toggle_h1' ||
                        b.type === 'toggle_h2' ||
                        b.type === 'toggle_h3' ||
                        b.type === 'paragraph') &&
                      /^\s*(?:current\s+)?state\b/i.test((b.content || '').trim())
                  );
                return (
                  <>
                    <span aria-hidden="true">·</span>
                    {isProtectedPatternTitle ? (
                      <span
                        data-testid="page-protected-pattern-note"
                        className="text-[11.5px] font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 dark:text-[#34D399]"
                      >
                        Protected pattern (locked)
                      </span>
                    ) : (
                      <>
                        {hasStateHeading && (
                          <>
                            <span
                              data-testid="page-strict-state-note"
                              className="text-[11.5px] font-medium text-[#0F7B6C] whitespace-nowrap shrink-0 dark:text-[#34D399]"
                            >
                              Strict Verbatim-State
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <button
                          type="button"
                          data-testid="page-keep-full-btn"
                          aria-pressed={Boolean(page.compactionImmune)}
                          onClick={() => {
                            if (onToggleCompactionImmune) {
                              onToggleCompactionImmune();
                            } else {
                              onUpdatePageMeta({ compactionImmune: !page.compactionImmune });
                            }
                          }}
                          title={
                            page.compactionImmune
                              ? 'Keep Full enabled — automated context sweeps will never compact this page.'
                              : 'Click to lock this page so automated sweeps never boil it down.'
                          }
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                            page.compactionImmune
                              ? 'text-amber-700 hover:bg-amber-500/10 dark:text-amber-400'
                              : 'text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]'
                          }`}
                        >
                          {page.compactionImmune ? (
                            <Lock className="h-3 w-3 shrink-0" />
                          ) : (
                            <Unlock className="h-3 w-3 shrink-0 opacity-75" />
                          )}
                          <span>{page.compactionImmune ? 'Keep Full (Locked)' : 'Keep Full'}</span>
                        </button>
                      </>
                    )}
                  </>
                );
              })()}
              {!isReadOnly &&
                onSweepCompletedTodosOnPage &&
                orderedBlocks.some((b) => b.type === 'todo' && Boolean(b.checked)) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      data-testid="page-sweep-completed-todos-btn"
                      onClick={() => {
                        void onSweepCompletedTodosOnPage();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] font-medium text-[#787774] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-[#E6E5E1]"
                    >
                      <Archive className="h-3 w-3 shrink-0 opacity-75" />
                      <span>
                        Sweep {orderedBlocks.filter((b) => b.type === 'todo' && b.checked).length} completed task
                        {orderedBlocks.filter((b) => b.type === 'todo' && b.checked).length === 1 ? '' : 's'}
                      </span>
                    </button>
                  </>
                )}
            </div>

            {/* Compacted Context Provenance Banner (single-elevation, zero pills, zero thick left borders) */}
            {(() => {
              const scannedBlocksText = orderedBlocks
                .slice(0, 24)
                .map((b) => b.content || '')
                .join('\n');
              const archiveMatch = scannedBlocksText.match(/Verbatim Archive:\s*`?(arch_[a-z0-9_]+)`?/i);
              const countsMatch = scannedBlocksText.match(
                /Compacted Digest\s*\(([\d,]+)\s*→\s*([\d,]+)\s*chars/i
              );
              const isStrictStateBanner =
                page.compactedMeta?.triggerReason === 'strict_verbatim_state' ||
                /Strict Owner-State|Strict Queue/i.test(scannedBlocksText);
              const detectedArchiveId = page.compactedMeta?.archiveId || archiveMatch?.[1] || null;
              if (!detectedArchiveId) return null;

              const origChars =
                page.compactedMeta?.originalChars ??
                (countsMatch?.[1] ? Number(countsMatch[1].replace(/,/g, '')) : null);
              const digChars =
                page.compactedMeta?.digestChars ??
                (countsMatch?.[2] ? Number(countsMatch[2].replace(/,/g, '')) : null);
              const savedPct =
                origChars && digChars && origChars > digChars
                  ? Math.round(((origChars - digChars) / origChars) * 100)
                  : null;
              const successorId = page.compactedMeta?.linkedSuccessorId || null;

              return (
                <div
                  data-testid="page-compacted-provenance-banner"
                  className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-[#F7F6F3] px-3.5 py-2.5 text-xs text-[#37352F] dark:border-white/[0.1] dark:bg-[#20201F] dark:text-[#E6E5E1]"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 leading-relaxed">
                    <Archive className="h-3.5 w-3.5 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                    <span className="font-medium">
                      {isStrictStateBanner ? 'Strict Verbatim-State · History archived' : 'Compacted digest'}
                    </span>
                    {origChars !== null && digChars !== null && (
                      <>
                        <span aria-hidden="true" className="text-[#9B9A97]">·</span>
                        <span className="font-mono tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
                          {origChars.toLocaleString()} → {digChars.toLocaleString()} chars
                          {savedPct !== null ? ` (-${savedPct}%)` : ''}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-[#9B9A97]">·</span>
                    <span className="text-[#6B6963] dark:text-[#A8A7A2]">
                      100% verbatim original saved
                    </span>
                    <span aria-hidden="true" className="text-[#9B9A97]">·</span>
                    <span className="font-mono text-[11px] tabular-nums text-[#0F7B6C] dark:text-[#4DAB9A]">
                      {detectedArchiveId}
                    </span>
                    {successorId && allPages[successorId] && (
                      <>
                        <span aria-hidden="true" className="text-[#9B9A97]">·</span>
                        <button
                          type="button"
                          onClick={() => onNavigatePage(successorId)}
                          className="font-medium text-[#2383E2] underline underline-offset-2 hover:text-[#1A73CC] dark:text-[#69B1F5]"
                        >
                          Continued in {allPages[successorId].title || 'Active Session'}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {onInspectColdArchive && (
                      <button
                        type="button"
                        data-testid="page-inspect-verbatim-btn"
                        onClick={() => onInspectColdArchive(detectedArchiveId)}
                        className="rounded-lg border border-black/[0.1] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 transition-colors hover:bg-black/[0.03] dark:border-white/[0.14] dark:bg-[#292928] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                      >
                        Inspect Verbatim Original
                      </button>
                    )}
                    {onRestoreColdArchive && !isReadOnly && (
                      <button
                        type="button"
                        data-testid="page-restore-full-btn"
                        onClick={() => {
                          void onRestoreColdArchive(detectedArchiveId);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#2383E2] px-2.5 py-1 text-[11.5px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1A73CC]"
                      >
                        <RotateCcw className="h-3 w-3 shrink-0" />
                        <span>Restore Full Page</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Page Metadata Tagging Bar (shown when tags exist or schema details expanded; soft rounded controls) */}
            {page.objectType !== 'skill' &&
              !isDatabaseCanvas &&
              ((page.tags && page.tags.length > 0) || !isReadOnly) && (
                <div
                  data-testid="page-tags-bar"
                  className="mt-2 flex flex-wrap items-center gap-1.5 text-xs"
                >
                  <span className="inline-flex items-center gap-1 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                    <Tag className="h-3 w-3 opacity-75" />
                    <span>Tags</span>
                  </span>
                  {(page.tags ?? []).map((tag) => (
                    <span
                      key={tag}
                      data-testid={`page-tag-${tag}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-black/[0.045] px-2 py-0.5 text-[11.5px] font-medium text-[#37352F] dark:bg-white/[0.075] dark:text-[#E6E5E1]"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTag?.(tag)}
                        title={`Filter pages by #${tag}`}
                        className="hover:text-[#2383E2] hover:underline"
                      >
                        #{tag}
                      </button>
                      {!isReadOnly && (
                        <button
                          type="button"
                          data-testid={`page-tag-remove-${tag}`}
                          aria-label={`Remove tag ${tag}`}
                          onClick={() => handleRemoveTag(tag)}
                          className="rounded-md p-0.5 text-[#787774] hover:bg-black/[0.08] hover:text-[#37352F] dark:hover:bg-white/[0.12] dark:hover:text-white"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </span>
                  ))}

                  {!isReadOnly && (
                    <div className="relative">
                      <input
                        type="text"
                        data-testid="page-tag-input"
                        aria-label="Add page tag"
                        value={tagInput}
                        onFocus={() => setTagInputFocused(true)}
                        onBlur={() => {
                          setTimeout(() => setTagInputFocused(false), 140);
                        }}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ',') {
                            e.preventDefault();
                            if (tagInput.trim()) {
                              handleCommitTag(tagInput);
                            }
                          } else if (
                            e.key === 'Backspace' &&
                            !tagInput &&
                            (page.tags?.length ?? 0) > 0
                          ) {
                            const last = page.tags[page.tags.length - 1];
                            handleRemoveTag(last);
                          }
                        }}
                        placeholder="+ Add tag"
                        className="h-6 w-24 rounded-lg border border-transparent bg-transparent px-2 text-[11.5px] text-[#37352F] outline-none placeholder:text-[#9B9A97] focus:w-36 focus:border-black/[0.12] focus:bg-white dark:text-[#E6E5E1] dark:focus:border-white/[0.16] dark:focus:bg-[#232323]"
                      />
                      {tagInputFocused && tagSuggestions.length > 0 && (
                        <div
                          data-testid="page-tag-suggestions"
                          className="absolute left-0 top-7 z-30 w-44 rounded-xl border border-black/[0.09] bg-white p-1.5 shadow-lg dark:border-white/[0.12] dark:bg-[#252525]"
                        >
                          <div className="px-2 py-0.5 text-[10.5px] font-medium text-[#787774]">
                            Workspace tags
                          </div>
                          {tagSuggestions.map((sug) => (
                            <button
                              key={sug}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleCommitTag(sug);
                              }}
                              className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11.5px] text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                            >
                              <span>#{sug}</span>
                              <Plus className="h-3 w-3 opacity-60" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

            {/* Typed Object Schema Header (shown for custom typed objects, or when toggled open) */}
            {((page.objectType &&
              page.objectType !== 'page' &&
              page.objectType !== 'skill' &&
              page.objectType !== 'project' &&
              page.objectType !== 'decision') ||
              showSchemaDetails) &&
              (!isReadOnly || (page.objectType && page.objectType !== 'page')) &&
              (() => {
                const activeObjectDef = getObjectTypeDefinition(page.objectType);
                return (
                  <div
                    data-testid="typed-object-schema-bar"
                    className="mt-3 rounded-2xl border border-black/[0.06] bg-[#F7F7F5] px-4 py-3 dark:border-white/[0.075] dark:bg-[#202020]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#757470] dark:text-[#9B9A97]">Page type</span>
                        <span aria-hidden="true" className="text-[#B4B3AE]">
                          ·
                        </span>
                        {isReadOnly ? (
                          <span className="font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                            {activeObjectDef
                              ? `${activeObjectDef.icon} ${activeObjectDef.label}`
                              : 'Standard Page'}
                          </span>
                        ) : (
                          <select
                            aria-label="Page object schema type"
                            data-testid="page-object-type-select"
                            value={page.objectType ?? 'page'}
                            onChange={(e) => {
                              const nextType = e.target.value as ObjectTypeId;
                              const nextDef = getObjectTypeDefinition(nextType);
                              const existingProps: Record<string, PropertyValue> = {
                                ...(page.objectProperties ?? {}),
                              };
                              if (nextDef) {
                                for (const f of nextDef.fields) {
                                  if (existingProps[f.key] === undefined) {
                                    existingProps[f.key] =
                                      f.inputType === 'select' && f.options?.[0]
                                        ? f.options[0]
                                        : '';
                                  }
                                }
                              }
                              onUpdatePageMeta({
                                objectType: nextType,
                                objectProperties: existingProps,
                              });
                            }}
                            className="rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-[#2C2B28] outline-none dark:border-white/[0.12] dark:bg-[#282828] dark:text-[#E6E5E1]"
                          >
                            <option value="page">Standard Page</option>
                            {OBJECT_TYPE_DEFINITIONS.map((def) => (
                              <option key={def.id} value={def.id}>
                                {def.icon} {def.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      {activeObjectDef && (
                        <span className="text-[11px] text-[#757470] dark:text-[#9B9A97]">
                          {activeObjectDef.description}
                        </span>
                      )}
                    </div>

                    {activeObjectDef && (
                      <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-black/[0.055] pt-3 sm:grid-cols-2 dark:border-white/[0.065]">
                        {activeObjectDef.fields.map((field) => {
                          const fieldVal = String(page.objectProperties?.[field.key] ?? '');
                          return (
                            <label
                              key={field.key}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="shrink-0 text-[#757470] dark:text-[#9B9A97]">
                                {field.label}
                              </span>
                              {isReadOnly ? (
                                <span className="truncate font-medium text-[#2C2B28] dark:text-[#E6E5E1]">
                                  {fieldVal || '—'}
                                </span>
                              ) : field.inputType === 'select' ? (
                                <select
                                  aria-label={field.label}
                                  value={fieldVal}
                                  onChange={(e) =>
                                    onUpdatePageMeta({
                                      objectProperties: {
                                        ...(page.objectProperties ?? {}),
                                        [field.key]: e.target.value,
                                      },
                                    })
                                  }
                                  className="h-7.5 min-w-[130px] rounded-lg border border-black/[0.08] bg-white px-2 text-xs text-[#2C2B28] outline-none dark:border-white/[0.1] dark:bg-[#282828] dark:text-[#E6E5E1]"
                                >
                                  {(field.options ?? []).map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type={field.inputType === 'date' ? 'date' : 'text'}
                                  aria-label={field.label}
                                  value={fieldVal}
                                  placeholder={field.placeholder || ''}
                                  onChange={(e) =>
                                    onUpdatePageMeta({
                                      objectProperties: {
                                        ...(page.objectProperties ?? {}),
                                        [field.key]: e.target.value,
                                      },
                                    })
                                  }
                                  className={`h-7.5 flex-1 rounded-lg border border-black/[0.08] bg-white px-2.5 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.1] dark:bg-[#282828] dark:text-[#E6E5E1] ${
                                    field.inputType === 'date' ? 'font-mono tabular-nums' : ''
                                  }`}
                                />
                              )}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Online + Offline File Attachments (shown directly on non-project/decision typed objects, or when toggled open) */}
            {((page.objectType &&
              page.objectType !== 'page' &&
              page.objectType !== 'skill' &&
              page.objectType !== 'project' &&
              page.objectType !== 'decision') ||
              showSchemaDetails) && (
              <div className="mt-3">
                <AttachmentStrip
                  targetType="page"
                  targetId={page.id}
                  compact
                  heading="Post Attachments"
                  readOnly={isReadOnly}
                />
              </div>
            )}

            {/* Project Continuity & Decision Lineage Panel */}
            {(page.objectType === 'project' || page.objectType === 'decision') &&
              onReviewProposal && (
                <ProjectContinuityPanel
                  page={page}
                  allPages={allPages}
                  proposals={proposals}
                  currentUserName={currentUserName}
                  onNavigatePage={onNavigatePage}
                  onUpdatePageMeta={onUpdatePageMeta}
                  onCreateDecisionForProject={
                    onCreateDecisionForProject ?? (() => undefined)
                  }
                  onReviewProposal={onReviewProposal}
                  onHandBriefToAgentBoard={onHandBriefToAgentBoard}
                  onOpenClientPortal={
                    page.objectType === 'project' && onOpenClientPortalForProject
                      ? () => onOpenClientPortalForProject(page)
                      : undefined
                  }
                />
              )}
          </div>
        </div>
        )}

        {/* Editor Body: Blocks Mode OR Full Markdown Split Mode */}
        {editorMode === 'markdown' ? (
          <div className="mt-6">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
                {isReadOnly
                  ? 'Read-only Markdown Source'
                  : 'Full Markdown Editor — edits convert directly to CRDT blocks'}
              </span>
              {!isReadOnly && (
                <div className="flex items-center gap-2">
                  {markdownSyncedBadge && (
                    <span className="text-xs text-emerald-700 dark:text-emerald-400">
                      Applied to blocks
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onReplaceBlocksFromMarkdown(rawMarkdown);
                      setMarkdownSyncedBadge(true);
                      setTimeout(() => setMarkdownSyncedBadge(false), 1800);
                    }}
                    className="rounded-md bg-[#37352F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
                  >
                    Apply Markdown to Blocks
                  </button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <textarea
                aria-label="Raw Markdown source"
                readOnly={isReadOnly}
                value={rawMarkdown}
                onChange={(e) => {
                  if (!isReadOnly) setRawMarkdown(e.target.value);
                }}
                rows={18}
                className="min-h-[420px] w-full rounded-lg border border-black/[0.1] bg-[#FAFAFA] p-4 font-mono text-[13px] leading-relaxed text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#202020] dark:text-[#E6E5E1]"
              />
              <div className="min-h-[420px] rounded-lg border border-black/[0.08] bg-white p-5 dark:border-white/[0.08] dark:bg-[#1E1E1E]">
                <div className="mb-3 border-b border-black/[0.06] pb-2 text-xs font-medium text-[#787774] dark:border-white/[0.08]">
                  Live Rendered Preview
                </div>
                <div className="space-y-2.5 text-[14.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                  {rawMarkdown.split('\n').map((line, i) => {
                    const t = line.trim();
                    if (!t) return <div key={i} className="h-1.5" />;
                    if (t.startsWith('# ')) return <h1 key={i} id={`md-${page.id}-${i}`} tabIndex={-1} className="scroll-mt-20 text-2xl font-bold outline-none">{renderInlineContent(t.slice(2))}</h1>;
                    if (t.startsWith('## ')) return <h2 key={i} id={`md-${page.id}-${i}`} tabIndex={-1} className="scroll-mt-20 text-xl font-semibold outline-none">{renderInlineContent(t.slice(3))}</h2>;
                    if (t.startsWith('### ')) return <h3 key={i} id={`md-${page.id}-${i}`} tabIndex={-1} className="scroll-mt-20 text-lg font-semibold outline-none">{renderInlineContent(t.slice(4))}</h3>;
                    if (t === '---') return <hr key={i} className="border-black/10 dark:border-white/10" />;
                    if (t.startsWith('> ')) return <p key={i} className="rounded bg-[#F7F6F3] px-3 py-2 italic dark:bg-[#252525]">{renderInlineContent(t.slice(2))}</p>;
                    return <p key={i}>{renderInlineContent(t)}</p>;
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            data-testid="blocks-canvas"
            onMouseDown={startMarqueeOrToggle}
            onClick={(e) => {
              if (e.target === e.currentTarget && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                setSelectedBlockIds([]);
              }
            }}
            className={`${embeddedInRowSheet ? 'mt-1' : 'mt-6'} space-y-1 ${baseTextClass} ${marqueeRect ? 'select-none' : ''}`}
          >
            {batchNotice && (
              <div
                role="status"
                className="mb-2 rounded-md border border-[#2383E2]/25 bg-[#2383E2]/[0.08] px-3 py-1.5 text-xs font-medium text-[#2383E2]"
              >
                {batchNotice}
              </div>
            )}
            <DndContext
              sensors={dndSensors}
              collisionDetection={closestCenter}
              onDragStart={(event: DragStartEvent) => {
                if (isReadOnly) return;
                setBlockMenuId(null);
                setSlashState(null);
                setActiveDragId(String(event.active.id));
              }}
              onDragEnd={(event: DragEndEvent) => {
                setActiveDragId(null);
                if (isReadOnly) return;
                const { active, over } = event;
                if (!over || active.id === over.id) return;
                const draggedId = String(active.id);
                const overId = String(over.id);
                const targetIndex = orderedBlockIds.indexOf(overId);
                if (targetIndex === -1) return;
                if (
                  selectedBlockSet.has(draggedId) &&
                  selectedBlockIds.length > 1 &&
                  onBatchMoveBlocks
                ) {
                  onBatchMoveBlocks(selectedBlockIds, { kind: 'index', targetIndex });
                } else {
                  onMoveBlock(draggedId, targetIndex);
                }
              }}
              onDragCancel={() => setActiveDragId(null)}
            >
              <SortableContext items={orderedBlockIds} strategy={verticalListSortingStrategy}>
            {orderedBlocks.map((block, index) => {
              if (block.type === 'numbered_list') {
                numberedCounter += 1;
              } else {
                numberedCounter = 0;
              }
              const currentNumber = numberedCounter;
              const isFocused = focusedBlockId === block.id;
              const isSelected = selectedBlockSet.has(block.id);
              const tintClass = getBlockTintClass(block.bgColor);
              const isHeadingBlock =
                block.type === 'heading1' ||
                block.type === 'heading2' ||
                block.type === 'heading3' ||
                block.type === 'toggle_h1' ||
                block.type === 'toggle_h2' ||
                block.type === 'toggle_h3';

              return (
                <SortableBlockRow
                  key={block.id}
                  id={block.id}
                  disabled={isReadOnly || Boolean(marqueeRect)}
                >
                  {({
                    setNodeRef,
                    style: dndStyle,
                    isDragging,
                    isOver,
                    handleAttributes,
                    handleListeners,
                  }) => (
                <div
                  id={isHeadingBlock ? toHeadingDomId(block.id) : undefined}
                  tabIndex={isHeadingBlock ? -1 : undefined}
                  ref={(el) => {
                    setNodeRef(el);
                    blockRowRefs.current[block.id] = el;
                  }}
                  data-block-id={block.id}
                  data-block-order={block.order}
                  data-block-type={block.type}
                  data-block-color={block.bgColor ?? 'default'}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-dragging={isDragging ? 'true' : 'false'}
                  onMouseDownCapture={(e) => {
                    if (isReadOnly) return;
                    if (e.shiftKey && e.button === 0) {
                      const target = e.target as HTMLElement | null;
                      if (target?.closest('[role="menu"]')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                      }
                      setFocusedBlockId(null);
                      const anchor = selectionAnchorId ?? focusedBlockId ?? block.id;
                      const range = computeShiftSelectionRange(orderedBlockIds, anchor, block.id);
                      setSelectedBlockIds(range);
                      if (!selectionAnchorId) {
                        setSelectionAnchorId(anchor);
                      }
                      return;
                    }
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                      const target = e.target as HTMLElement | null;
                      if (target?.closest('[data-dnd-handle="true"]')) return;
                      setSelectionAnchorId(block.id);
                      if (selectedBlockIds.length > 0) {
                        setSelectedBlockIds([]);
                      }
                    }
                  }}
                  onClickCapture={(e) => {
                    if (!isReadOnly && (e.shiftKey || e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  }}
                  className={`group/block relative flex items-start gap-1 rounded-md px-1.5 py-0.5 outline-none transition-colors ${
                    isHeadingBlock ? 'scroll-mt-20' : ''
                  } ${
                    isDragging
                      ? 'z-10 opacity-35 ring-1 ring-dashed ring-[#2383E2]/55 bg-[#2383E2]/[0.04]'
                      : isOver && activeDragId && activeDragId !== block.id
                        ? 'bg-[#2383E2]/[0.06] ring-1 ring-[#2383E2]/40'
                        : isSelected
                          ? 'bg-[#2383E2]/[0.11] ring-1 ring-[#2383E2]/45 dark:bg-[#2383E2]/[0.18] dark:ring-[#2383E2]/55'
                          : tintClass
                  }`}
                  style={{ ...dndStyle, paddingLeft: `${(block.indent ?? 0) * 24 + 6}px` }}
                >
                  {/* Left Block Gutter (+ and dnd-kit drag/select handle overhanging left margin on desktop) */}
                  {!isReadOnly && (
                    <div
                      className={`mt-0.5 flex shrink-0 items-center transition-opacity sm:absolute sm:-left-11 sm:top-0.5 sm:mt-0 ${
                        isSelected || isDragging
                          ? 'opacity-100'
                          : 'opacity-0 group-hover/block:opacity-100 focus-within:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const newId = onAddBlock(block.id, { type: 'paragraph', content: '' });
                          focusBlock(newId);
                        }}
                        aria-label="Add block below"
                        className="flex h-6 w-5 items-center justify-center rounded text-[#A09F9A] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        data-dnd-handle="true"
                        data-testid={`block-drag-handle-${block.id}`}
                        {...handleAttributes}
                        {...handleListeners}
                        onClick={(e) => {
                          if (e.shiftKey) {
                            const anchor = selectionAnchorId ?? focusedBlockId ?? block.id;
                            setSelectedBlockIds(
                              computeShiftSelectionRange(orderedBlockIds, anchor, block.id)
                            );
                            return;
                          }
                          if (e.metaKey || e.ctrlKey) {
                            setSelectedBlockIds((prev) =>
                              toggleBlockInSelection(orderedBlockIds, prev, block.id)
                            );
                            setSelectionAnchorId(block.id);
                            return;
                          }
                          setBlockMenuId(blockMenuId === block.id ? null : block.id);
                        }}
                        aria-label="Block options and drag handle (Shift+Click to multi-select)"
                        title="Drag to reorder · Click for options · Shift+Click to multi-select"
                        className={`flex h-6 w-5 touch-none cursor-grab items-center justify-center rounded active:cursor-grabbing ${
                          isSelected || isDragging
                            ? 'bg-[#2383E2]/15 text-[#2383E2]'
                            : 'text-[#A09F9A] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white'
                        }`}
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Block Action Menu */}
                  {!isReadOnly && blockMenuId === block.id && (
                    <div
                      role="menu"
                      className="absolute left-8 top-7 z-40 w-48 rounded-lg border border-black/[0.1] bg-white p-1 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
                    >
                      <div className="px-2 py-1 text-[11px] font-medium text-[#787774]">Turn into</div>
                      {(['paragraph', 'heading1', 'heading2', 'todo', 'bulleted_list', 'callout', 'code'] as BlockType[]).map(
                        (t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              onUpdateBlock(block.id, {
                                type: t,
                                checked: t === 'todo' ? false : block.checked,
                                icon: t === 'callout' ? block.icon || '💡' : block.icon,
                              });
                              setBlockMenuId(null);
                            }}
                            className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs capitalize text-[#37352F] hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                          >
                            <span>{t.replace('_', ' ')}</span>
                            {block.type === t && <Check className="h-3 w-3 text-[#2383E2]" />}
                          </button>
                        )
                      )}
                      <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => {
                          onMoveBlock(block.id, index - 1);
                          setBlockMenuId(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs text-[#37352F] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <ArrowUp className="h-3.5 w-3.5" /> Move up
                      </button>
                      <button
                        type="button"
                        disabled={index === orderedBlocks.length - 1}
                        onClick={() => {
                          onMoveBlock(block.id, index + 1);
                          setBlockMenuId(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs text-[#37352F] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#E6E5E1] dark:hover:bg-white/[0.07]"
                      >
                        <ArrowDown className="h-3.5 w-3.5" /> Move down
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteBlock(block.id);
                          setBlockMenuId(null);
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete block
                      </button>
                    </div>
                  )}

                  {/* Block Content Surface */}
                  <div className="relative min-w-0 flex-1">
                    {/* Live Collaborator Presence Indicator on this block */}
                    {collaborators
                      .filter(
                        (c) =>
                          c.clientId !== selfClientId &&
                          c.pageId === page.id &&
                          c.focusedBlockId === block.id
                      )
                      .map((peer) => (
                        <div
                          key={peer.clientId}
                          className="pointer-events-none absolute -top-4 right-0 z-20 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-white shadow-xs"
                          style={{ backgroundColor: peer.color }}
                        >
                          {peer.displayName}
                        </div>
                      ))}

                    {/* Floating Contextual Inline Formatting & AI Toolbar when text block is focused */}
                    {!isReadOnly &&
                      isFocused &&
                      block.type !== 'code' &&
                      block.type !== 'divider' &&
                      block.type !== 'image' &&
                      block.type !== 'simple_table' &&
                      block.type !== 'equation' &&
                      block.type !== 'bookmark' &&
                      block.type !== 'embed' &&
                      block.type !== 'linked_database' &&
                      block.type !== 'proposal_estimate' &&
                      block.type !== 'flowchart' &&
                      block.type !== 'sketch' &&
                      block.type !== 'button' &&
                      !slashState && (
                        <div
                          role="toolbar"
                          aria-label="Inline Markdown formatting"
                          className="absolute -top-8 left-0 z-30 inline-flex items-center gap-0.5 whitespace-nowrap rounded-md border border-black/[0.09] bg-white px-1 py-0.5 shadow-md dark:border-white/[0.12] dark:bg-[#252525]"
                        >
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyInlineWrap(block, '**', '**', 'bold');
                            }}
                            aria-label="Bold"
                            title="Bold (Cmd+B)"
                            className="flex h-6 w-6 items-center justify-center rounded text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                          >
                            <Bold className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyInlineWrap(block, '*', '*', 'italic');
                            }}
                            aria-label="Italic"
                            title="Italic (Cmd+I)"
                            className="flex h-6 w-6 items-center justify-center rounded text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                          >
                            <Italic className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyInlineWrap(block, '~~', '~~', 'strike');
                            }}
                            aria-label="Strikethrough"
                            title="Strikethrough"
                            className="flex h-6 w-6 items-center justify-center rounded text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                          >
                            <Strikethrough className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyInlineWrap(block, '`', '`', 'code');
                            }}
                            aria-label="Inline code"
                            title="Inline code (Cmd+E)"
                            className="flex h-6 w-6 items-center justify-center rounded text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                          >
                            <Code className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyInlineWrap(block, '[', '](https://example.com)', 'link');
                            }}
                            aria-label="Insert Markdown link"
                            title="Insert link"
                            className="flex h-6 w-6 items-center justify-center rounded text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyInlineWrap(block, '[[', ']]', 'Engineering Architecture RFC');
                            }}
                            aria-label="Insert Wiki-Link"
                            title="Insert [[Page Link]]"
                            className="rounded px-1.5 py-0.5 font-mono text-[11px] text-[#5A5852] hover:bg-black/[0.06] dark:text-[#C4C3BE] dark:hover:bg-white/[0.08]"
                          >
                            [[Link]]
                          </button>
                          <span className="mx-0.5 h-3.5 w-px bg-black/[0.1] dark:bg-white/[0.12]" />
                          {(
                            [
                              { align: 'left', icon: <AlignLeft className="h-3.5 w-3.5" />, label: 'Align left' },
                              { align: 'center', icon: <AlignCenter className="h-3.5 w-3.5" />, label: 'Align center' },
                              { align: 'right', icon: <AlignRight className="h-3.5 w-3.5" />, label: 'Align right' },
                            ] as Array<{ align: TextAlignment; icon: React.ReactNode; label: string }>
                          ).map((item) => (
                            <button
                              key={item.align}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                onUpdateBlock(block.id, { textAlign: item.align });
                              }}
                              aria-label={item.label}
                              title={item.label}
                              className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                                (block.textAlign ?? 'left') === item.align
                                  ? 'bg-[#2383E2]/12 text-[#2383E2]'
                                  : 'text-[#37352F] hover:bg-black/[0.06] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]'
                              }`}
                            >
                              {item.icon}
                            </button>
                          ))}
                          {onOpenCommentsForBlock && (
                            <>
                              <span className="mx-0.5 h-3.5 w-px bg-black/[0.1] dark:bg-white/[0.12]" />
                              <button
                                type="button"
                                data-testid={`block-comment-btn-${block.id}`}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  onOpenCommentsForBlock(block.id, block.content);
                                }}
                                className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-[#0F7B6C] hover:bg-[#0F7B6C]/10 dark:text-[#4DAB9A]"
                              >
                                <MessageSquare className="h-3 w-3" />
                                Comment
                              </button>
                            </>
                          )}
                        </div>
                      )}

                    {block.type === 'divider' ? (
                      <div className="py-3">
                        <hr className="border-black/[0.09] dark:border-white/[0.1]" />
                      </div>
                    ) : block.type === 'image' ? (
                      <div className="my-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3 dark:border-white/[0.08] dark:bg-[#222222]">
                        {block.imageUrl && isSafeUrl(block.imageUrl) ? (
                          <div className="space-y-2">
                            <img
                              src={block.imageUrl}
                              alt={block.content || 'Embedded page image'}
                              referrerPolicy="no-referrer"
                              className="max-h-[380px] w-full rounded-md object-cover"
                            />
                            {isReadOnly ? (
                              block.content ? (
                                <p className="text-xs text-[#787774]">{block.content}</p>
                              ) : null
                            ) : (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  aria-label="Image caption"
                                  value={block.content}
                                  onChange={(e) => onUpdateBlock(block.id, { content: e.target.value })}
                                  placeholder="Add a caption..."
                                  className="flex-1 bg-transparent text-xs text-[#787774] outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => onUpdateBlock(block.id, { imageUrl: '' })}
                                  className="text-[11px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                                >
                                  Change URL
                                </button>
                              </div>
                            )}
                          </div>
                        ) : isReadOnly ? (
                          <div className="text-xs text-[#787774]">No image URL configured.</div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <ImageIcon className="h-4 w-4 text-[#787774]" />
                            <input
                              type="url"
                              aria-label="Image URL"
                              value={block.imageUrl ?? ''}
                              onChange={(e) => onUpdateBlock(block.id, { imageUrl: e.target.value })}
                              placeholder="Paste https:// image URL or /src/assets/images/..."
                              className="h-8 flex-1 rounded border border-black/[0.1] bg-white px-2.5 text-xs outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#191919]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateBlock(block.id, {
                                  imageUrl: COVER_GALLERY[1].url,
                                  content: 'Workspace studio architecture reference',
                                })
                              }
                              className="h-8 rounded border border-black/[0.1] px-2.5 text-xs text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C4C3BE]"
                            >
                              Use Sample
                            </button>
                          </div>
                        )}
                      </div>
                    ) : block.type === 'code' ? (
                      <div className="my-1.5 overflow-hidden rounded-lg border border-black/[0.08] bg-[#F7F6F3] dark:border-white/[0.08] dark:bg-[#232323]">
                        <div className="flex items-center justify-between border-b border-black/[0.06] px-3 py-1.5 dark:border-white/[0.06]">
                          {isReadOnly ? (
                            <span className="font-mono text-xs text-[#787774] dark:text-[#9B9A97]">
                              {block.language || 'typescript'}
                            </span>
                          ) : (
                            <select
                              aria-label="Code language"
                              value={block.language || 'typescript'}
                              onChange={(e) => onUpdateBlock(block.id, { language: e.target.value })}
                              className="bg-transparent font-mono text-xs text-[#787774] outline-none dark:text-[#9B9A97]"
                            >
                              <option value="typescript">typescript</option>
                              <option value="json">json</option>
                              <option value="sql">sql</option>
                              <option value="bash">bash</option>
                              <option value="markdown">markdown</option>
                              <option value="python">python</option>
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(block.content);
                              setCopiedBlockId(block.id);
                              setTimeout(() => setCopiedBlockId(null), 1500);
                            }}
                            className="flex items-center gap-1 rounded px-2 py-0.5 text-xs text-[#787774] hover:bg-black/[0.06] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                          >
                            {copiedBlockId === block.id ? (
                              <>
                                <Check className="h-3 w-3" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> Copy
                              </>
                            )}
                          </button>
                        </div>
                        {isReadOnly ? (
                          <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                            <code>{block.content}</code>
                          </pre>
                        ) : (
                          <textarea
                            ref={(el) => {
                              inputRefs.current[block.id] = el;
                            }}
                            aria-label="Code block"
                            value={block.content}
                            onChange={(e) => handleBlockChange(block, e.target.value)}
                            onFocus={() => setFocusedBlockId(block.id)}
                            onBlur={() => setFocusedBlockId(null)}
                            onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                            rows={Math.max(3, block.content.split('\n').length)}
                            className="w-full resize-none bg-transparent p-3.5 font-mono text-[13px] leading-relaxed text-[#37352F] outline-none dark:text-[#E6E5E1]"
                          />
                        )}
                      </div>
                    ) : block.type === 'simple_table' ? (
                      <SimpleTableBlock
                        blockId={block.id}
                        tableData={block.tableData}
                        readOnly={isReadOnly}
                        onChange={(nextTableData) =>
                          onUpdateBlock(block.id, { tableData: nextTableData })
                        }
                      />
                    ) : block.type === 'equation' ? (
                      <EquationBlock
                        blockId={block.id}
                        expression={block.content}
                        readOnly={isReadOnly}
                        onChange={(expr) => onUpdateBlock(block.id, { content: expr })}
                      />
                    ) : block.type === 'bookmark' || block.type === 'embed' ? (
                      <BookmarkEmbedBlock
                        blockId={block.id}
                        mode={block.type}
                        rawUrl={block.imageUrl}
                        embedMeta={block.embedMeta}
                        caption={block.content}
                        readOnly={isReadOnly}
                        onChange={(patch) => onUpdateBlock(block.id, patch)}
                      />
                    ) : block.type === 'callout' ? (
                      <div className="my-1.5 flex items-start gap-3 rounded-lg border border-black/[0.07] bg-[#F7F6F3] px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#242424]">
                        {isReadOnly ? (
                          <span className="mt-0.5 shrink-0 p-0.5 text-lg leading-none">
                            {block.icon || '💡'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              const curIdx = CALLOUT_ICONS.indexOf(block.icon || '💡');
                              const nextIcon = CALLOUT_ICONS[(curIdx + 1) % CALLOUT_ICONS.length];
                              onUpdateBlock(block.id, { icon: nextIcon });
                            }}
                            title="Click to cycle callout icon"
                            aria-label="Change callout icon"
                            className="mt-0.5 shrink-0 rounded p-0.5 text-lg leading-none hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                          >
                            {block.icon || '💡'}
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          {!isReadOnly && isFocused ? (
                            <textarea
                              ref={(el) => {
                                inputRefs.current[block.id] = el;
                              }}
                              aria-label="Callout text"
                              value={block.content}
                              onChange={(e) => handleBlockChange(block, e.target.value)}
                              onBlur={() => setFocusedBlockId(null)}
                              onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                              rows={Math.max(1, Math.ceil(block.content.length / 72))}
                              className="w-full resize-none bg-transparent leading-relaxed text-[#37352F] outline-none dark:text-[#E6E5E1]"
                            />
                          ) : (
                            <div
                              onClick={(e) => {
                                if (isReadOnly || e.shiftKey || e.metaKey || e.ctrlKey) return;
                                focusBlock(block.id);
                              }}
                              className={`${isReadOnly ? 'cursor-default' : 'cursor-text'} leading-relaxed text-[#37352F] dark:text-[#E6E5E1]`}
                            >
                              {block.content ? renderInlineContent(block.content) : <span className="text-[#9B9A97]">Callout note...</span>}
                            </div>
                          )}
                          <NestedChildBlocksList
                            parentBlockId={block.id}
                            childrenBlocks={childrenByParentId.get(block.id) ?? []}
                            readOnly={isReadOnly}
                            onAddChildBlock={(childType) =>
                              handleAddNestedChildBlock(block.id, childType)
                            }
                            onUpdateBlock={onUpdateBlock}
                            onDeleteBlock={onDeleteBlock}
                          />
                        </div>
                      </div>
                    ) : block.type === 'toggle' ||
                      block.type === 'toggle_h1' ||
                      block.type === 'toggle_h2' ||
                      block.type === 'toggle_h3' ? (
                      (() => {
                        const toggleCollapsed = isReadOnly
                          ? (localToggleCollapsed[block.id] ?? Boolean(block.collapsed))
                          : Boolean(block.collapsed);
                        const isToggleHeading = block.type !== 'toggle';
                        const headingTitleClass =
                          block.type === 'toggle_h1'
                            ? 'text-[26px] font-bold leading-tight tracking-[-0.02em] text-[#37352F] dark:text-white'
                            : block.type === 'toggle_h2'
                              ? 'text-[20px] font-semibold leading-snug tracking-[-0.01em] text-[#37352F] dark:text-white'
                              : block.type === 'toggle_h3'
                                ? 'text-[16.5px] font-semibold leading-snug text-[#37352F] dark:text-white'
                                : 'font-medium leading-relaxed text-[#37352F] dark:text-[#E6E5E1]';
                        const chevronTopClass =
                          block.type === 'toggle_h1'
                            ? 'mt-2'
                            : block.type === 'toggle_h2'
                              ? 'mt-1.5'
                              : 'mt-1';
                        const nestedChildren = childrenByParentId.get(block.id) ?? [];
                        return (
                          <div
                            data-testid={`toggle-block-${block.id}`}
                            className={`${isToggleHeading ? 'mt-3' : 'my-1'} rounded-md py-0.5`}
                          >
                            <div className="flex items-start gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isReadOnly) {
                                    setLocalToggleCollapsed((prev) => ({
                                      ...prev,
                                      [block.id]: !toggleCollapsed,
                                    }));
                                  } else {
                                    onUpdateBlock(block.id, { collapsed: !block.collapsed });
                                  }
                                }}
                                aria-label={toggleCollapsed ? 'Expand toggle' : 'Collapse toggle'}
                                aria-expanded={!toggleCollapsed}
                                className={`${chevronTopClass} flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]`}
                              >
                                {toggleCollapsed ? (
                                  <ChevronRight className="h-4 w-4" />
                                ) : (
                                  <ChevronDown className="h-4 w-4" />
                                )}
                              </button>
                              <div className="min-w-0 flex-1">
                                {isReadOnly ? (
                                  <div className={headingTitleClass}>
                                    {renderInlineContent(block.content)}
                                  </div>
                                ) : (
                                  <textarea
                                    ref={(el) => {
                                      inputRefs.current[block.id] = el;
                                    }}
                                    aria-label="Toggle title"
                                    value={block.content}
                                    onChange={(e) => handleBlockChange(block, e.target.value)}
                                    onFocus={() => setFocusedBlockId(block.id)}
                                    onBlur={() => setFocusedBlockId(null)}
                                    onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                                    rows={1}
                                    placeholder={
                                      block.type === 'toggle_h1'
                                        ? 'Toggle Heading 1...'
                                        : block.type === 'toggle_h2'
                                          ? 'Toggle Heading 2...'
                                          : block.type === 'toggle_h3'
                                            ? 'Toggle Heading 3...'
                                            : 'Toggle heading...'
                                    }
                                    className={`w-full resize-none bg-transparent outline-none ${headingTitleClass}`}
                                  />
                                )}
                                {!toggleCollapsed && (
                                  <div className="mt-1 space-y-1.5 border-l border-black/[0.08] pl-3 dark:border-white/[0.1]">
                                    {isReadOnly ? (
                                      block.toggleBody ? (
                                        <div className="whitespace-pre-wrap rounded-md bg-[#FAFAFA] px-3 py-2 text-[14px] leading-relaxed text-[#5A5852] dark:bg-[#222222] dark:text-[#B4B3AE]">
                                          {renderInlineContent(block.toggleBody)}
                                        </div>
                                      ) : null
                                    ) : block.type === 'toggle' || Boolean(block.toggleBody) ? (
                                      <textarea
                                        aria-label="Toggle body"
                                        value={block.toggleBody ?? ''}
                                        onChange={(e) =>
                                          onUpdateBlock(block.id, { toggleBody: e.target.value })
                                        }
                                        rows={Math.max(
                                          nestedChildren.length > 0 ? 1 : 2,
                                          (block.toggleBody ?? '').split('\n').length
                                        )}
                                        placeholder="Add nested details inside this toggle..."
                                        className="w-full resize-none rounded-md bg-[#FAFAFA] px-3 py-2 text-[14px] leading-relaxed text-[#5A5852] outline-none focus:bg-[#F5F5F3] dark:bg-[#222222] dark:text-[#B4B3AE] dark:focus:bg-[#262626]"
                                      />
                                    ) : null}

                                    <NestedChildBlocksList
                                      parentBlockId={block.id}
                                      childrenBlocks={nestedChildren}
                                      readOnly={isReadOnly}
                                      onAddChildBlock={(childType) =>
                                        handleAddNestedChildBlock(block.id, childType)
                                      }
                                      onUpdateBlock={onUpdateBlock}
                                      onDeleteBlock={onDeleteBlock}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : block.type === 'columns' ? (
                      (() => {
                        const cols =
                          block.columns && block.columns.length >= 2
                            ? block.columns
                            : [
                                { id: 'col_1', content: block.content || '' },
                                { id: 'col_2', content: '' },
                              ];
                        const gridCls =
                          cols.length === 4
                            ? 'md:grid-cols-4'
                            : cols.length === 3
                              ? 'md:grid-cols-3'
                              : 'md:grid-cols-2';
                        const parentColChildren = childrenByParentId.get(block.id);
                        return (
                          <div
                            data-testid={`columns-block-${block.id}`}
                            className="my-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-3 dark:border-white/[0.09] dark:bg-[#202020]"
                          >
                            {!isReadOnly && (
                              <div className="mb-2 flex items-center justify-between text-[11px] text-[#787774]">
                                <span>Multi-column layout · {cols.length} columns</span>
                                <div className="flex items-center gap-2">
                                  {cols.length < 4 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateBlock(block.id, {
                                          columns: [
                                            ...cols,
                                            { id: `col_${cols.length + 1}_${Date.now().toString(36)}`, content: '' },
                                          ],
                                        })
                                      }
                                      className="font-medium text-[#2383E2] hover:underline"
                                    >
                                      + Add column
                                    </button>
                                  )}
                                  {cols.length > 2 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateBlock(block.id, {
                                          columns: cols.slice(0, -1),
                                        })
                                      }
                                      className="text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                                    >
                                      Remove last
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                            <div className={`grid grid-cols-1 gap-3 ${gridCls}`}>
                              {cols.map((col, colIdx) => {
                                const colChildren = getColumnChildBlocks(
                                  parentColChildren,
                                  col.id,
                                  cols[0]?.id
                                );
                                return (
                                  <div
                                    key={col.id}
                                    className="rounded-md border border-black/[0.06] bg-white p-2.5 dark:border-white/[0.07] dark:bg-[#191919]"
                                  >
                                    {isReadOnly ? (
                                      <div className="whitespace-pre-wrap text-[14px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                                        {col.content ? renderInlineContent(col.content) : '—'}
                                      </div>
                                    ) : (
                                      <textarea
                                        aria-label={`Column ${colIdx + 1}`}
                                        value={col.content}
                                        rows={Math.max(2, col.content.split('\n').length)}
                                        placeholder={`Column ${colIdx + 1}...`}
                                        onChange={(e) => {
                                          const nextCols = cols.map((c, idx) =>
                                            idx === colIdx ? { ...c, content: e.target.value } : c
                                          );
                                          onUpdateBlock(block.id, { columns: nextCols });
                                        }}
                                        className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-[#37352F] outline-none dark:text-[#E6E5E1]"
                                      />
                                    )}
                                    <NestedChildBlocksList
                                      parentBlockId={block.id}
                                      columnId={col.id}
                                      childrenBlocks={colChildren}
                                      readOnly={isReadOnly}
                                      onAddChildBlock={(childType) =>
                                        handleAddNestedChildBlock(block.id, childType, col.id)
                                      }
                                      onUpdateBlock={onUpdateBlock}
                                      onDeleteBlock={onDeleteBlock}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()
                    ) : block.type === 'synced_block' ? (
                      (() => {
                        const locations = findSyncedBlockLocations(allPages, block.syncGroupId);
                        return (
                          <div
                            data-testid={`synced-block-${block.id}`}
                            className="my-2 rounded-lg border border-[#D9730D]/35 bg-[#FFFDF8] p-3 dark:border-[#D9730D]/40 dark:bg-[#241E17]"
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5 text-[#9A5209] dark:text-[#F2A65A]">
                                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                                <span className="font-medium tabular-nums">
                                  Synced across {Math.max(1, locations.length)} page{locations.length === 1 ? '' : 's'}
                                </span>
                                {locations
                                  .filter((loc) => loc.pageId !== page.id)
                                  .map((loc) => (
                                    <React.Fragment key={`${loc.pageId}:${loc.blockId}`}>
                                      <span aria-hidden="true">·</span>
                                      <button
                                        type="button"
                                        onClick={() => onNavigatePage(loc.pageId)}
                                        className="underline hover:opacity-80"
                                      >
                                        {loc.pageIcon} {loc.pageTitle}
                                      </button>
                                    </React.Fragment>
                                  ))}
                              </div>
                              {!isReadOnly && onCreateSyncedMirror && otherPages.length > 0 && (
                                <select
                                  aria-label="Mirror synced block to another page"
                                  value=""
                                  onChange={(e) => {
                                    const destId = e.target.value;
                                    if (!destId) return;
                                    const created = onCreateSyncedMirror(block.id, destId);
                                    if (created) {
                                      const destTitle = allPages[destId]?.title || 'page';
                                      showTemporaryNotice(`Mirrored synced block to "${destTitle}"`);
                                    }
                                  }}
                                  className="h-6 max-w-[180px] shrink-0 truncate rounded border border-[#D9730D]/30 bg-white px-2 text-[11px] text-[#37352F] outline-none dark:bg-[#2A231C] dark:text-[#E6E5E1]"
                                >
                                  <option value="">Mirror to page...</option>
                                  {otherPages.map((op) => (
                                    <option key={op.id} value={op.id}>
                                      {op.icon} {op.title}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                            {isReadOnly ? (
                              <div className="whitespace-pre-wrap text-[14.5px] leading-relaxed text-[#37352F] dark:text-[#E6E5E1]">
                                {block.content ? renderInlineContent(block.content) : '—'}
                              </div>
                            ) : (
                              <textarea
                                aria-label="Synced block content"
                                value={block.content}
                                rows={Math.max(2, block.content.split('\n').length)}
                                onFocus={() => setFocusedBlockId(block.id)}
                                onChange={(e) => onUpdateBlock(block.id, { content: e.target.value })}
                                placeholder="Write live synced content — edits propagate everywhere..."
                                className="w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-[#37352F] outline-none dark:text-[#E6E5E1]"
                              />
                            )}
                            <NestedChildBlocksList
                              parentBlockId={block.id}
                              childrenBlocks={childrenByParentId.get(block.id) ?? []}
                              readOnly={isReadOnly}
                              onAddChildBlock={(childType) =>
                                handleAddNestedChildBlock(block.id, childType)
                              }
                              onUpdateBlock={onUpdateBlock}
                              onDeleteBlock={onDeleteBlock}
                            />
                          </div>
                        );
                      })()
                    ) : block.type === 'button' ? (
                      (() => {
                        const spec: ButtonAutomationSpec = block.buttonConfig ?? {
                          label: block.content || 'Log Action to Today',
                          style: 'primary',
                          condition: { operator: 'always' },
                          actions: [
                            {
                              kind: 'append_block_to_page',
                              targetPageId: 'daily_today',
                              blockType: 'todo',
                              template: 'Follow up from {{page.title}} ({{date}})',
                            },
                          ],
                        };
                        return (
                          <div className="my-2 flex flex-wrap items-center gap-2.5 rounded-lg border border-black/[0.07] bg-[#FBFBFA] px-3 py-2.5 dark:border-white/[0.08] dark:bg-[#202020]">
                            <button
                              type="button"
                              data-testid={`editor-action-btn-${block.id}`}
                              disabled={isReadOnly}
                              onClick={() => {
                                if (!onExecuteBlockButton) return;
                                const res = onExecuteBlockButton(spec);
                                showTemporaryNotice(res.summary);
                              }}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
                            >
                              <Zap className="h-3.5 w-3.5" />
                              <span>{spec.label}</span>
                            </button>
                            {!isReadOnly && (
                              <input
                                type="text"
                                aria-label="Action button label"
                                value={spec.label}
                                onChange={(e) =>
                                  onUpdateBlock(block.id, {
                                    buttonConfig: { ...spec, label: e.target.value },
                                  })
                                }
                                placeholder="Button label..."
                                className="h-7 w-44 rounded border border-black/[0.09] bg-white px-2 text-xs text-[#37352F] outline-none dark:border-white/[0.12] dark:bg-[#262626] dark:text-[#E6E5E1]"
                              />
                            )}
                            <span className="text-[11px] text-[#787774] dark:text-[#9B9A97]">
                              Runs {spec.actions.length} rule action{spec.actions.length === 1 ? '' : 's'}
                            </span>
                          </div>
                        );
                      })()
                    ) : block.type === 'sketch' ? (
                      <div className="my-2">
                        <SketchBlock
                          blockId={block.id}
                          strokes={block.sketchStrokes ?? []}
                          height={block.sketchHeight}
                          caption={block.content}
                          readOnly={isReadOnly}
                          onChange={(patch) => onUpdateBlock(block.id, patch)}
                        />
                      </div>
                    ) : block.type === 'linked_database' ? (
                      <LinkedDatabaseBlock
                        block={block}
                        allPages={allPages}
                        readOnly={isReadOnly}
                        onUpdateConfig={(nextConfig) =>
                          onUpdateBlock(block.id, { linkedDbConfig: nextConfig })
                        }
                        onOpenSourcePage={onNavigatePage}
                        onOpenRowInSidePeek={(srcPageId, rowId) => {
                          const rpId = onEnsureSourceDbRowPage?.(srcPageId, rowId);
                          if (rpId && onOpenInSplit) {
                            onOpenInSplit(rpId);
                          } else {
                            onNavigatePage(srcPageId);
                          }
                        }}
                        onUpdateSourceDbRow={(srcPageId, rowId, propId, val) =>
                          onUpdateSourceDbRow?.(srcPageId, rowId, propId, val)
                        }
                        onAddSourceDbRow={(srcPageId, initProps) =>
                          onAddSourceDbRow?.(srcPageId, initProps)
                        }
                        onUpdateSourceDbProperty={(srcPageId, propId, patch) =>
                          onUpdateSourceDbProperty?.(srcPageId, propId, patch)
                        }
                      />
                    ) : block.type === 'proposal_estimate' ? (
                      <ProposalEstimateBlockView
                        blockId={block.id}
                        pageId={page.id}
                        senderName={currentUserName || 'Workspace Owner'}
                        config={block.proposalConfig}
                        projects={Object.values(allPages).filter(
                          (p) => !p.isTrashed && p.objectType === 'project'
                        )}
                        readOnly={isReadOnly}
                        authToken={authToken}
                        onChange={(nextConfig) =>
                          onUpdateBlock(block.id, { proposalConfig: nextConfig })
                        }
                      />
                    ) : block.type === 'flowchart' ? (
                      <FlowchartBlockView
                        blockId={block.id}
                        config={block.flowchartConfig}
                        readOnly={isReadOnly}
                        authToken={authToken}
                        onChange={(nextConfig) =>
                          onUpdateBlock(block.id, { flowchartConfig: nextConfig })
                        }
                      />
                    ) : (
                      <div
                        className={`flex items-start gap-2 ${
                          block.type === 'quote'
                            ? 'my-1.5 rounded-md border border-black/[0.07] bg-[#FAFAFA] px-4 py-2.5 italic text-[#5A5852] dark:border-white/[0.08] dark:bg-[#222222] dark:text-[#C4C3BE]'
                            : ''
                        }`}
                      >
                        {block.type === 'todo' && (
                          <input
                            type="checkbox"
                            disabled={isReadOnly}
                            aria-label={`Mark "${block.content || 'task'}" complete`}
                            checked={Boolean(block.checked)}
                            onChange={(e) => {
                              if (!isReadOnly) onUpdateBlock(block.id, { checked: e.target.checked });
                            }}
                            className={`mt-1.5 h-4 w-4 shrink-0 rounded accent-[#2383E2] ${isReadOnly ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
                          />
                        )}
                        {block.type === 'bulleted_list' && (
                          <span className="mt-1.5 shrink-0 select-none text-base leading-none text-[#37352F] dark:text-[#E6E5E1]">
                            •
                          </span>
                        )}
                        {block.type === 'numbered_list' && (
                          <span className="mt-0.5 shrink-0 select-none tabular-nums text-[14px] text-[#787774]">
                            {currentNumber}.
                          </span>
                        )}

                        <div className="relative min-w-0 flex-1">
                          {!isReadOnly &&
                            isFocused &&
                            selectionRange &&
                            selectionRange.blockId === block.id &&
                            selectionRange.end > selectionRange.start && (
                              <div
                                role="toolbar"
                                aria-label="Inline text formatting"
                                data-testid="inline-format-toolbar"
                                onMouseDown={(e) => e.preventDefault()}
                                className="mb-1 inline-flex items-center gap-0.5 rounded-md border border-black/[0.1] bg-white p-0.5 shadow-md dark:border-white/[0.14] dark:bg-[#252525]"
                              >
                                <button
                                  type="button"
                                  aria-label="Bold selection"
                                  onClick={() => applyInlineWrap(block, '**', '**', 'bold')}
                                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                                >
                                  <Bold className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Italic selection"
                                  onClick={() => applyInlineWrap(block, '*', '*', 'italic')}
                                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                                >
                                  <Italic className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Strikethrough selection"
                                  onClick={() => applyInlineWrap(block, '~~', '~~', 'text')}
                                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                                >
                                  <Strikethrough className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Inline code selection"
                                  onClick={() => applyInlineWrap(block, '`', '`', 'code')}
                                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                                >
                                  <Code className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Link selection to workspace page"
                                  onClick={() => applyInlineWrap(block, '[[', ']]', 'Page')}
                                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                                >
                                  <Link2 className="h-3 w-3" />
                                  <span>Link</span>
                                </button>
                              </div>
                            )}
                          {!isReadOnly && (isFocused || !block.content) ? (
                            <textarea
                              ref={(el) => {
                                inputRefs.current[block.id] = el;
                              }}
                              aria-label={`Block ${index + 1}`}
                              value={block.content}
                              onChange={(e) =>
                                handleBlockChange(block, e.target.value, e.target.selectionStart)
                              }
                              onSelect={(e) => {
                                const start = e.currentTarget.selectionStart;
                                const end = e.currentTarget.selectionEnd;
                                if (end > start) {
                                  setSelectionRange({ blockId: block.id, start, end });
                                } else {
                                  setSelectionRange((cur) =>
                                    cur?.blockId === block.id ? null : cur
                                  );
                                }
                              }}
                              onPaste={(e) => handleBlockPaste(e, block)}
                              onFocus={() => setFocusedBlockId(block.id)}
                              onBlur={() => {
                                // Small delay so slash / wiki link / format clicks register
                                setTimeout(() => {
                                  setFocusedBlockId((cur) => (cur === block.id ? null : cur));
                                  setWikiState((cur) => (cur?.blockId === block.id ? null : cur));
                                  setSelectionRange((cur) =>
                                    cur?.blockId === block.id ? null : cur
                                  );
                                }, 140);
                              }}
                              onKeyDown={(e) => handleBlockKeyDown(e, block, index)}
                              rows={Math.max(1, block.content.split('\n').length)}
                              placeholder={
                                block.type === 'heading1'
                                  ? 'Heading 1'
                                  : block.type === 'heading2'
                                    ? 'Heading 2'
                                    : block.type === 'heading3'
                                      ? 'Heading 3'
                                      : block.type === 'todo'
                                        ? 'To-do item'
                                        : "Type '/' for commands..."
                              }
                              className={`w-full resize-none bg-transparent outline-none placeholder:text-[#37352F]/28 dark:placeholder:text-white/22 ${
                                block.textAlign === 'center'
                                  ? 'text-center'
                                  : block.textAlign === 'right'
                                    ? 'text-right'
                                    : 'text-left'
                              } ${
                                block.type === 'heading1'
                                  ? 'mt-4 text-[28px] font-bold leading-tight tracking-[-0.02em] text-[#37352F] dark:text-white'
                                  : block.type === 'heading2'
                                    ? 'mt-3 text-[21px] font-semibold leading-snug tracking-[-0.01em] text-[#37352F] dark:text-white'
                                    : block.type === 'heading3'
                                      ? 'mt-2 text-[17px] font-semibold leading-snug text-[#37352F] dark:text-white'
                                      : block.type === 'todo' && block.checked
                                        ? 'leading-relaxed text-[#787774] line-through'
                                        : 'leading-relaxed text-[#37352F] dark:text-[#E6E5E1]'
                              }`}
                            />
                          ) : (
                            <div
                              onClick={(e) => {
                                if (isReadOnly || e.shiftKey || e.metaKey || e.ctrlKey) return;
                                focusBlock(block.id);
                              }}
                              className={`${isReadOnly ? 'cursor-default' : 'cursor-text'} whitespace-pre-wrap ${
                                block.textAlign === 'center'
                                  ? 'text-center'
                                  : block.textAlign === 'right'
                                    ? 'text-right'
                                    : 'text-left'
                              } ${
                                block.type === 'heading1'
                                  ? 'mt-4 text-[28px] font-bold leading-tight tracking-[-0.02em] text-[#37352F] dark:text-white'
                                  : block.type === 'heading2'
                                    ? 'mt-3 text-[21px] font-semibold leading-snug tracking-[-0.01em] text-[#37352F] dark:text-white'
                                    : block.type === 'heading3'
                                      ? 'mt-2 text-[17px] font-semibold leading-snug text-[#37352F] dark:text-white'
                                      : block.type === 'todo' && block.checked
                                        ? 'leading-relaxed text-[#787774] line-through'
                                        : 'leading-relaxed text-[#37352F] dark:text-[#E6E5E1]'
                              }`}
                            >
                              {block.content ? renderInlineContent(block.content) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Slash Command Palette */}
                    {!isReadOnly && slashState && slashState.blockId === block.id && (
                      <div
                        role="listbox"
                        aria-label="Slash command blocks"
                        className="absolute left-0 top-9 z-50 w-72 overflow-hidden rounded-lg border border-black/[0.1] bg-white py-1.5 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
                      >
                        <div className="px-3 py-1 text-[11px] font-medium text-[#787774]">
                          Basic blocks
                        </div>
                        <div className="max-h-64 overflow-y-auto">
                          {filteredSlashOptions.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-[#787774]">No matching blocks</div>
                          ) : (
                            filteredSlashOptions.map((opt, optIdx) => (
                              <button
                                key={opt.type}
                                type="button"
                                role="option"
                                aria-selected={optIdx === slashState.activeIndex}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applySlashCommand(block.id, opt.type);
                                }}
                                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors ${
                                  optIdx === slashState.activeIndex
                                    ? 'bg-black/[0.06] dark:bg-white/[0.09]'
                                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                                }`}
                              >
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-black/[0.08] bg-white text-[#37352F] dark:border-white/[0.1] dark:bg-[#1E1E1E] dark:text-[#E6E5E1]">
                                  {opt.icon}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[13px] font-medium text-[#37352F] dark:text-[#E6E5E1]">
                                    {opt.label}
                                  </div>
                                  <div className="truncate text-[11px] text-[#787774]">
                                    {opt.description}
                                  </div>
                                </div>
                                <span className="font-mono text-[11px] text-[#9B9A97]">{opt.shortcut}</span>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}

                    {/* [[ Internal Page Link Autocomplete Popover */}
                    {!isReadOnly && wikiState && wikiState.blockId === block.id && (
                      <div
                        role="listbox"
                        aria-label="Internal page link autocomplete"
                        data-testid="wiki-link-autocomplete"
                        className="absolute left-0 top-9 z-50 w-80 overflow-hidden rounded-lg border border-black/[0.1] bg-white py-1.5 shadow-xl dark:border-white/[0.12] dark:bg-[#252525]"
                      >
                        <div className="px-3 py-1 text-[11px] font-medium text-[#787774]">
                          Link to workspace page ([[)
                        </div>
                        <div className="max-h-56 overflow-y-auto">
                          {filteredWikiPages.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-[#787774]">
                              No matching pages for &ldquo;{wikiState.query}&rdquo;
                            </div>
                          ) : (
                            filteredWikiPages.map((cand, cIdx) => (
                              <button
                                key={cand.id}
                                type="button"
                                role="option"
                                aria-selected={cIdx === wikiState.activeIndex}
                                data-testid={`wiki-option-${cand.id}`}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applyWikiLinkSelection(block, cand);
                                }}
                                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                                  cIdx === wikiState.activeIndex
                                    ? 'bg-black/[0.06] dark:bg-white/[0.09]'
                                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                                }`}
                              >
                                <span className="shrink-0 text-sm">{cand.icon}</span>
                                <span className="min-w-0 flex-1 truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                                  {cand.title || 'Untitled'}
                                </span>
                                {cand.objectType && (
                                  <span className="shrink-0 font-mono text-[10.5px] text-[#787774]">
                                    {cand.objectType}
                                  </span>
                                )}
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                    {/* Smart Context Next-Block Suggestion Strip (instant local + optional AI) */}
                    {!isReadOnly &&
                      isFocused &&
                      !slashState &&
                      block.content.trim().length >= 4 &&
                      (() => {
                        const localSugs = computeLocalSmartContext({
                          pageTitle: page.title,
                          currentBlockType: block.type,
                          currentContent: block.content,
                          previousBlocks: orderedBlocks
                            .slice(Math.max(0, index - 2), index)
                            .map((b) => ({ type: b.type, content: b.content })),
                        });
                        const activeSugs =
                          aiSmartSuggestions && aiSmartSuggestions.blockId === block.id
                            ? aiSmartSuggestions.items
                            : localSugs;
                        const sourceTag =
                          aiSmartSuggestions && aiSmartSuggestions.blockId === block.id
                            ? aiSmartSuggestions.sourceLabel
                            : 'Smart Context';

                        return (
                          <div
                            data-testid="smart-context-bar"
                            onMouseDown={(e) => e.preventDefault()}
                            className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-md border border-black/[0.08] bg-[#FBFBFA] px-2.5 py-1.5 text-[11.5px] dark:border-white/[0.09] dark:bg-[#202020]"
                          >
                            <span className="inline-flex items-center gap-1 font-medium text-[#2383E2]">
                              <Sparkles className="h-3 w-3" />
                              {sourceTag}
                            </span>
                            <span className="text-[#9B9A97]" aria-hidden="true">
                              ·
                            </span>
                            {activeSugs.map((sug, sugIdx) => (
                              <button
                                key={`${sug.blockType}-${sugIdx}`}
                                type="button"
                                data-testid={`smart-context-chip-${sug.blockType}`}
                                title={sug.reason}
                                onClick={() => applySmartContextSuggestion(block.id, sug)}
                                className="inline-flex items-center gap-1 rounded border border-black/[0.09] bg-white px-2 py-0.5 text-[11.5px] font-medium text-[#37352F] transition-colors hover:border-[#2383E2]/50 hover:text-[#2383E2] dark:border-white/[0.11] dark:bg-[#2A2A2A] dark:text-[#E6E5E1] dark:hover:border-[#529CCA]"
                              >
                                <Plus className="h-3 w-3 opacity-70" />
                                <span>{sug.label}</span>
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                  </div>
                </div>
                  )}
                </SortableBlockRow>
              );
            })}
              </SortableContext>

              <DragOverlay
                dropAnimation={{
                  duration: 160,
                  easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              >
                {activeDragId ? (() => {
                  const activeBlock = page.blocks[activeDragId];
                  if (!activeBlock) return null;
                  const batchCount =
                    selectedBlockSet.has(activeDragId) && selectedBlockIds.length > 1
                      ? selectedBlockIds.length
                      : 1;
                  return (
                    <div
                      data-testid="block-drag-overlay"
                      className="flex max-w-xl items-center gap-2.5 rounded-lg border border-[#2383E2]/45 bg-white/95 px-3 py-2 text-sm text-[#37352F] shadow-lg backdrop-blur-xs dark:border-[#2383E2]/55 dark:bg-[#252525]/95 dark:text-[#E6E5E1]"
                    >
                      <GripVertical className="h-4 w-4 shrink-0 text-[#2383E2]" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">
                          {activeBlock.content?.trim() || `${activeBlock.type.replace('_', ' ')} block`}
                        </div>
                        <div className="text-[11px] text-[#787774] dark:text-[#9B9A97]">
                          {batchCount > 1
                            ? `Reordering ${batchCount} selected blocks`
                            : activeBlock.type.replace('_', ' ')}
                        </div>
                      </div>
                    </div>
                  );
                })() : null}
              </DragOverlay>
            </DndContext>

            {/* Click-below-to-add-block affordance */}
            {!isReadOnly && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="add-block-bottom-btn"
                  onClick={() => {
                    const last = orderedBlocks[orderedBlocks.length - 1];
                    const id = onAddBlock(last?.id ?? null, { type: 'paragraph', content: '' });
                    focusBlock(id);
                  }}
                  className="flex items-center gap-2 rounded-md py-2 text-left text-xs text-[#9B9A97] opacity-75 transition-opacity hover:opacity-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Click to add a block, or type &ldquo;/&rdquo; for commands
                </button>
                <span className="text-[11px] text-[#9B9A97]/80">
                  Shift+Click or ⌘/Ctrl+Drag to multi-select · ⌘/ for shortcuts
                </span>
              </div>
            )}
          </div>
        )}

        {/* Embedded Database Area (when page has a NotionDatabase) */}
        {children && <div className="mt-8">{children}</div>}
      </div>

      {/* Cmd+Drag / Ctrl+Drag Marquee Selection Box */}
      {!isReadOnly && marqueeRect && (
        <div
          data-testid="block-marquee-box"
          aria-hidden="true"
          className="pointer-events-none fixed z-50 rounded border border-[#2383E2]/70 bg-[#2383E2]/12"
          style={{
            left: `${marqueeRect.left}px`,
            top: `${marqueeRect.top}px`,
            width: `${Math.max(2, marqueeRect.right - marqueeRect.left)}px`,
            height: `${Math.max(2, marqueeRect.bottom - marqueeRect.top)}px`,
          }}
        />
      )}

      {/* Floating Batch Action Toolbar */}
      {!isReadOnly && (
        <BlockSelectionToolbar
          selectedCount={selectedBlockIds.length}
          canMoveUp={canBatchMoveUp}
          canMoveDown={canBatchMoveDown}
          otherPages={otherPages}
          onApplyStyle={handleBatchStyle}
          onMove={handleBatchMove}
          onMoveToPage={handleBatchMoveToPage}
          onDelete={handleBatchDelete}
          onClear={() => setSelectedBlockIds([])}
        />
      )}

      {showWalkthroughModal && !isReadOnly && (
        <WalkthroughClipRecorderModal
          isOpen={showWalkthroughModal}
          pageTitle={page.title || 'Untitled'}
          onClose={() => setShowWalkthroughModal(false)}
          onInsertWalkthroughBlocks={(seedBlocks) => {
            let anchorId: string | null =
              orderedBlocks.length > 0 ? orderedBlocks[orderedBlocks.length - 1].id : null;
            for (const b of seedBlocks) {
              anchorId = onAddBlock(anchorId, {
                type: b.type,
                content: b.content,
                icon: b.icon,
                bgColor: b.bgColor,
                embedMeta: b.embedMeta,
              });
            }
          }}
        />
      )}
    </div>
  );
}
