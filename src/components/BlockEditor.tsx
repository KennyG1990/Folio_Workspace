import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Check,
  ChevronDown,
  ChevronRight,
  Code,
  Code2,
  Copy,
  Database,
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
  MessageSquareQuote,
  Minus,
  Plus,
  Smile,
  Sparkles,
  Strikethrough,
  Trash2,
  Type,
} from 'lucide-react';
import type { BlockType, CollaboratorPresence, NotionBlock, NotionPage } from '../types/notion';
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
import { anonymizeText } from '../lib/privacy';
import { BlockSelectionToolbar } from './BlockSelectionToolbar';
import { AttachmentStrip } from './AttachmentStrip';

interface BlockEditorProps {
  page: NotionPage;
  allPages: Record<string, NotionPage>;
  editorMode: 'blocks' | 'markdown';
  collaborators?: CollaboratorPresence[];
  selfClientId?: string | null;
  onFocusBlockChange?: (blockId: string | null) => void;
  onAttachInlineDatabase?: () => void;
  onOpenAiForBlock?: (blockId: string, text: string) => void;
  onUpdatePageMeta: (
    patch: Partial<Pick<NotionPage, 'title' | 'icon' | 'cover' | 'mcpExposed' | 'tags'>>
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
  { type: 'todo', label: 'To-do list', description: 'Track tasks with a checkbox', shortcut: '[]', icon: <ListChecks className="h-4 w-4" /> },
  { type: 'bulleted_list', label: 'Bulleted list', description: 'Simple unordered list', shortcut: '-', icon: <List className="h-4 w-4" /> },
  { type: 'numbered_list', label: 'Numbered list', description: 'Ordered list with automatic numbering', shortcut: '1.', icon: <ListOrdered className="h-4 w-4" /> },
  { type: 'toggle', label: 'Toggle list', description: 'Collapsible block to hide/reveal details', shortcut: '>', icon: <ChevronRight className="h-4 w-4" /> },
  { type: 'quote', label: 'Quote', description: 'Capture a citation or key principle', shortcut: '"', icon: <MessageSquareQuote className="h-4 w-4" /> },
  { type: 'callout', label: 'Callout', description: 'Highlighted note with an icon', shortcut: '!note', icon: <Sparkles className="h-4 w-4" /> },
  { type: 'code', label: 'Code block', description: 'Monospace syntax snippet with copy', shortcut: '```', icon: <Code2 className="h-4 w-4" /> },
  { type: 'image', label: 'Image', description: 'Embed an image with caption (E2EE synced)', shortcut: 'img', icon: <ImageIcon className="h-4 w-4" /> },
  { type: 'database', label: 'Inline Database', description: 'Embed a live Table/Board/List database here', shortcut: 'db', icon: <Database className="h-4 w-4" /> },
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
  children,
}: BlockEditorProps) {
  const orderedBlocks = useMemo(() => getOrderedBlocks(page), [page]);
  const orderedBlockIds = useMemo(() => orderedBlocks.map((b) => b.id), [orderedBlocks]);
  const backlinks = useMemo(() => getBacklinks(allPages, page), [allPages, page]);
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
  const [slashState, setSlashState] = useState<{
    blockId: string;
    query: string;
    activeIndex: number;
  } | null>(null);
  const [blockMenuId, setBlockMenuId] = useState<string | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showCoverPicker, setShowCoverPicker] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [copiedBlockId, setCopiedBlockId] = useState<string | null>(null);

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
  }, [page.id, editorMode]);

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
  }, [selectedBlockIds, onBatchDeleteBlocks, onBatchMoveBlocks]);

  // Cmd+Drag / Ctrl+Drag marquee box selection + Cmd+Click toggle
  const startMarqueeOrToggle = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0 || editorMode !== 'blocks') return;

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

  const focusBlock = (blockId: string) => {
    setSelectedBlockIds([]);
    setSelectionAnchorId(blockId);
    setFocusedBlockId(blockId);
    requestAnimationFrame(() => {
      const el = inputRefs.current[blockId];
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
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
      collapsed: type === 'toggle' ? false : undefined,
      toggleBody: type === 'toggle' ? '' : undefined,
      language: type === 'code' ? 'typescript' : undefined,
      icon: type === 'callout' ? '💡' : undefined,
      imageUrl: type === 'image' ? '' : undefined,
    });
    setSlashState(null);
    if (type !== 'divider' && type !== 'image') {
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

  const handleBlockChange = (block: NotionBlock, value: string) => {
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

    // Live Notion Markdown shortcuts on paragraph blocks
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

    // Enter creates next block (Shift+Enter inserts newline inside code/paragraph)
    if (e.key === 'Enter' && !e.shiftKey && block.type !== 'code') {
      e.preventDefault();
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
      focusBlock(createdId);
      return;
    }

    // Backspace on empty block deletes block or reverts to paragraph
    if (e.key === 'Backspace' && block.content === '') {
      if (block.type !== 'paragraph') {
        e.preventDefault();
        onUpdateBlock(block.id, { type: 'paragraph', checked: undefined, indent: 0 });
        return;
      }
      if (orderedBlocks.length > 1) {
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

  const containerWidthClass = page.style.fullWidth ? 'max-w-[1200px]' : 'max-w-[780px]';
  const baseTextClass = page.style.smallText ? 'text-[14px]' : 'text-[15.5px]';

  // Compute numbered list ordinal for each block
  let numberedCounter = 0;

  return (
    <div className={`min-h-full pb-28 ${fontClass}`}>
      {/* Page Cover Banner */}
      {page.cover && (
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
        </div>
      )}

      {/* Main Content Canvas */}
      <div className={`mx-auto w-full px-6 sm:px-14 ${containerWidthClass}`}>
        {/* Cover & Icon Controls */}
        <div className={`relative ${page.cover ? '-mt-9' : 'pt-10'}`}>
          <div className="group/header">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowIconPicker((v) => !v)}
                aria-label="Change page icon"
                className="flex h-16 w-16 items-center justify-center rounded-xl bg-white/80 text-[46px] leading-none transition-colors hover:bg-black/[0.05] dark:bg-[#191919]/80 dark:hover:bg-white/[0.07]"
              >
                {page.icon}
              </button>

              <div className="flex items-center gap-1.5 opacity-0 transition-opacity group-hover/header:opacity-100 focus-within:opacity-100">
                <button
                  type="button"
                  onClick={() => setShowIconPicker((v) => !v)}
                  className="flex items-center gap-1 rounded px-2 py-1 text-xs text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                >
                  <Smile className="h-3.5 w-3.5" />
                  Icon
                </button>
                {!page.cover && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdatePageMeta({ cover: COVER_GALLERY[0].url });
                      setShowCoverPicker(true);
                    }}
                    className="flex items-center gap-1 rounded px-2 py-1 text-xs text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Add cover
                  </button>
                )}
              </div>
            </div>

            {showIconPicker && (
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

            {showCoverPicker && (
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
            <input
              type="text"
              aria-label="Page title"
              value={page.title}
              onChange={(e) => onUpdatePageMeta({ title: e.target.value })}
              placeholder="Untitled"
              className="mt-3 w-full bg-transparent text-[34px] leading-[1.2] font-bold tracking-[-0.02em] text-[#37352F] outline-none placeholder:text-[#37352F]/25 dark:text-[#ECEBE8] dark:placeholder:text-white/20 sm:text-[40px]"
            />

            {/* Quiet Unboxed Page Metadata Line (Zero-Pill Rule) */}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
              <span>
                Updated {new Date(page.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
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
                  ? 'Agent Indexed (plaintext on server)'
                  : 'Zero-Knowledge Private (client-encrypted only)'}
              </span>
              {backlinks.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="flex items-center gap-1.5">
                    <span>Backlinks:</span>
                    {backlinks.map((bl, idx) => (
                      <React.Fragment key={bl.id}>
                        {idx > 0 && <span aria-hidden="true">,</span>}
                        <button
                          type="button"
                          onClick={() => onNavigatePage(bl.id)}
                          className="underline decoration-black/20 underline-offset-2 hover:text-[#37352F] dark:decoration-white/20 dark:hover:text-white"
                        >
                          {bl.title}
                        </button>
                        {onOpenInSplit && (
                          <button
                            type="button"
                            onClick={() => onOpenInSplit(bl.id)}
                            title={`Open ${bl.title} side-by-side`}
                            className="rounded px-1 text-[10.5px] text-[#2383E2] hover:bg-[#2383E2]/10"
                          >
                            split
                          </button>
                        )}
                      </React.Fragment>
                    ))}
                  </span>
                </>
              )}
            </div>

            {/* Online + Offline File Attachments for this Post / Page */}
            <div className="mt-3">
              <AttachmentStrip
                targetType="page"
                targetId={page.id}
                compact
                heading="Post Attachments"
              />
            </div>
          </div>
        </div>

        {/* Editor Body: Blocks Mode OR Full Markdown Split Mode */}
        {editorMode === 'markdown' ? (
          <div className="mt-6">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-[#787774] dark:text-[#9B9A97]">
                Full Markdown Editor — edits convert directly to CRDT blocks
              </span>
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
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <textarea
                aria-label="Raw Markdown source"
                value={rawMarkdown}
                onChange={(e) => setRawMarkdown(e.target.value)}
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
                    if (t.startsWith('# ')) return <h1 key={i} className="text-2xl font-bold">{renderInlineContent(t.slice(2))}</h1>;
                    if (t.startsWith('## ')) return <h2 key={i} className="text-xl font-semibold">{renderInlineContent(t.slice(3))}</h2>;
                    if (t.startsWith('### ')) return <h3 key={i} className="text-lg font-semibold">{renderInlineContent(t.slice(4))}</h3>;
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
            className={`mt-6 space-y-1 ${baseTextClass} ${marqueeRect ? 'select-none' : ''}`}
          >
            {batchNotice && (
              <div
                role="status"
                className="mb-2 rounded-md border border-[#2383E2]/25 bg-[#2383E2]/[0.08] px-3 py-1.5 text-xs font-medium text-[#2383E2]"
              >
                {batchNotice}
              </div>
            )}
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

              return (
                <div
                  key={block.id}
                  ref={(el) => {
                    blockRowRefs.current[block.id] = el;
                  }}
                  data-block-id={block.id}
                  data-block-type={block.type}
                  data-block-color={block.bgColor ?? 'default'}
                  data-selected={isSelected ? 'true' : 'false'}
                  draggable={!marqueeRect}
                  onMouseDownCapture={(e) => {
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
                      setSelectionAnchorId(block.id);
                      if (selectedBlockIds.length > 0) {
                        setSelectedBlockIds([]);
                      }
                    }
                  }}
                  onClickCapture={(e) => {
                    if (e.shiftKey || e.metaKey || e.ctrlKey) {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  }}
                  onDragStart={(e) => {
                    if (e.metaKey || e.ctrlKey || marqueeRect) {
                      e.preventDefault();
                      return;
                    }
                    setDragBlockId(block.id);
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragBlockId && dragBlockId !== block.id) {
                      if (
                        selectedBlockSet.has(dragBlockId) &&
                        selectedBlockIds.length > 1 &&
                        onBatchMoveBlocks
                      ) {
                        onBatchMoveBlocks(selectedBlockIds, { kind: 'index', targetIndex: index });
                      } else {
                        onMoveBlock(dragBlockId, index);
                      }
                    }
                    setDragBlockId(null);
                  }}
                  className={`group/block relative flex items-start gap-1 rounded-md px-1.5 py-0.5 transition-colors ${
                    isSelected
                      ? 'bg-[#2383E2]/[0.11] ring-1 ring-[#2383E2]/45 dark:bg-[#2383E2]/[0.18] dark:ring-[#2383E2]/55'
                      : tintClass
                  }`}
                  style={{ paddingLeft: `${(block.indent ?? 0) * 24 + 6}px` }}
                >
                  {/* Left Notion Gutter (+ and drag/select handle overhanging left margin on desktop) */}
                  <div
                    className={`mt-0.5 flex shrink-0 items-center transition-opacity sm:absolute sm:-left-11 sm:top-0.5 sm:mt-0 ${
                      isSelected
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
                      className={`flex h-6 w-5 cursor-grab items-center justify-center rounded active:cursor-grabbing ${
                        isSelected
                          ? 'bg-[#2383E2]/15 text-[#2383E2]'
                          : 'text-[#A09F9A] hover:bg-black/[0.06] hover:text-[#37352F] dark:hover:bg-white/[0.08] dark:hover:text-white'
                      }`}
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Block Action Menu */}
                  {blockMenuId === block.id && (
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
                    {isFocused &&
                      block.type !== 'code' &&
                      block.type !== 'divider' &&
                      block.type !== 'image' &&
                      !slashState && (
                        <div
                          role="toolbar"
                          aria-label="Inline Markdown formatting"
                          className="mb-1.5 inline-flex flex-wrap items-center gap-0.5 rounded-md border border-black/[0.09] bg-white px-1 py-0.5 shadow-sm dark:border-white/[0.12] dark:bg-[#252525]"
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
                          {onOpenAiForBlock && (
                            <>
                              <span className="mx-0.5 h-3.5 w-px bg-black/[0.1] dark:bg-white/[0.12]" />
                              <button
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  onOpenAiForBlock(block.id, block.content);
                                }}
                                className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-[#2383E2] hover:bg-[#2383E2]/10"
                              >
                                <Sparkles className="h-3 w-3" />
                                Ask AI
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
                          </div>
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
                      </div>
                    ) : block.type === 'callout' ? (
                      <div className="my-1.5 flex items-start gap-3 rounded-lg border border-black/[0.07] bg-[#F7F6F3] px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#242424]">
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
                        <div className="min-w-0 flex-1">
                          {isFocused ? (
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
                                if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                                focusBlock(block.id);
                              }}
                              className="cursor-text leading-relaxed text-[#37352F] dark:text-[#E6E5E1]"
                            >
                              {block.content ? renderInlineContent(block.content) : <span className="text-[#9B9A97]">Callout note...</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : block.type === 'toggle' ? (
                      <div className="my-1 rounded-md py-0.5">
                        <div className="flex items-start gap-1.5">
                          <button
                            type="button"
                            onClick={() => onUpdateBlock(block.id, { collapsed: !block.collapsed })}
                            aria-label={block.collapsed ? 'Expand toggle' : 'Collapse toggle'}
                            aria-expanded={!block.collapsed}
                            className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                          >
                            {block.collapsed ? (
                              <ChevronRight className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                          <div className="min-w-0 flex-1">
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
                              placeholder="Toggle heading..."
                              className="w-full resize-none bg-transparent font-medium leading-relaxed text-[#37352F] outline-none dark:text-[#E6E5E1]"
                            />
                            {!block.collapsed && (
                              <textarea
                                aria-label="Toggle body"
                                value={block.toggleBody ?? ''}
                                onChange={(e) => onUpdateBlock(block.id, { toggleBody: e.target.value })}
                                rows={Math.max(2, (block.toggleBody ?? '').split('\n').length)}
                                placeholder="Add nested details inside this toggle..."
                                className="mt-1 w-full resize-none rounded-md bg-[#FAFAFA] px-3 py-2 text-[14px] leading-relaxed text-[#5A5852] outline-none focus:bg-[#F5F5F3] dark:bg-[#222222] dark:text-[#B4B3AE] dark:focus:bg-[#262626]"
                              />
                            )}
                          </div>
                        </div>
                      </div>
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
                            aria-label={`Mark "${block.content || 'task'}" complete`}
                            checked={Boolean(block.checked)}
                            onChange={(e) => onUpdateBlock(block.id, { checked: e.target.checked })}
                            className="mt-1.5 h-4 w-4 shrink-0 cursor-pointer rounded accent-[#2383E2]"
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

                        <div className="min-w-0 flex-1">
                          {isFocused || !block.content ? (
                            <textarea
                              ref={(el) => {
                                inputRefs.current[block.id] = el;
                              }}
                              aria-label={`Block ${index + 1}`}
                              value={block.content}
                              onChange={(e) => handleBlockChange(block, e.target.value)}
                              onFocus={() => setFocusedBlockId(block.id)}
                              onBlur={() => {
                                // Small delay so slash command clicks register
                                setTimeout(() => {
                                  setFocusedBlockId((cur) => (cur === block.id ? null : cur));
                                }, 120);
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
                                if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                                focusBlock(block.id);
                              }}
                              className={`cursor-text whitespace-pre-wrap ${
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
                              {renderInlineContent(block.content)}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Slash Command Palette */}
                    {slashState && slashState.blockId === block.id && (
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
                    {/* Smart Context Next-Block Suggestion Strip (instant local + optional AI) */}
                    {isFocused &&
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
                            <button
                              type="button"
                              data-testid="smart-context-ai-btn"
                              disabled={loadingAiSmart}
                              onClick={() => void requestAiSmartContext(block, index)}
                              title="Ask your configured AI provider (PII anonymized locally before send)"
                              className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[#787774] transition-colors hover:bg-black/[0.06] hover:text-[#37352F] disabled:opacity-50 dark:text-[#9B9A97] dark:hover:bg-white/[0.08] dark:hover:text-white"
                            >
                              {loadingAiSmart ? 'Thinking…' : 'AI Suggest'}
                            </button>
                          </div>
                        );
                      })()}
                  </div>
                </div>
              );
            })}

            {/* Click-below-to-add-block affordance */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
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
          </div>
        )}

        {/* Embedded Database Area (when page has a NotionDatabase) */}
        {children && <div className="mt-8">{children}</div>}
      </div>

      {/* Cmd+Drag / Ctrl+Drag Marquee Selection Box */}
      {marqueeRect && (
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
    </div>
  );
}
