import React from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  ExternalLink,
  FileText,
  Film,
  Music,
  Plus,
  Sigma,
  Trash2,
} from 'lucide-react';
import type { BlockType, BookmarkEmbedMeta, NotionBlock } from '../types/notion';
import { sanitizeAndClassifyEmbedUrl } from '../lib/notionParity';
import { SimpleTableBlock } from './SimpleTableBlock';

// ---------------------------------------------------------------------------
// 1. Mathematical LaTeX Expression Formatter (Zero External CDN Dependencies)
// ---------------------------------------------------------------------------

const LATEX_SYMBOL_MAP: Array<[RegExp, string]> = [
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\epsilon\b/g, 'ε'],
  [/\\theta\b/g, 'θ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\pi\b/g, 'π'],
  [/\\sigma\b/g, 'σ'],
  [/\\tau\b/g, 'τ'],
  [/\\phi\b/g, 'φ'],
  [/\\omega\b/g, 'ω'],
  [/\\Delta\b/g, 'Δ'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\Omega\b/g, 'Ω'],
  [/\\Pi\b/g, 'Π'],
  [/\\sum\b/g, '∑'],
  [/\\prod\b/g, '∏'],
  [/\\int\b/g, '∫'],
  [/\\infty\b/g, '∞'],
  [/\\approx\b/g, '≈'],
  [/\\neq\b/g, '≠'],
  [/\\leq\b/g, '≤'],
  [/\\geq\b/g, '≥'],
  [/\\pm\b/g, '±'],
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\rightarrow\b/g, '→'],
  [/\\leftarrow\b/g, '←'],
  [/\\Rightarrow\b/g, '⇒'],
  [/\\in\b/g, '∈'],
  [/\\forall\b/g, '∀'],
  [/\\exists\b/g, '∃'],
  [/\\partial\b/g, '∂'],
  [/\\nabla\b/g, '∇'],
];

export function formatLatexForDisplay(rawLatex: string): string {
  if (!rawLatex.trim()) return '';
  let out = rawLatex.trim();
  // Strip outer $$ ... $$ or $ ... $ if pasted with delimiters
  if (out.startsWith('$$') && out.endsWith('$$') && out.length > 4) {
    out = out.slice(2, -2).trim();
  } else if (out.startsWith('$') && out.endsWith('$') && out.length > 2) {
    out = out.slice(1, -1).trim();
  }
  // Convert \frac{a}{b} -> (a) / (b) and \sqrt{x} -> √(x)
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1) / ($2)');
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  out = out.replace(/\\text\{([^{}]+)\}/g, '$1');
  for (const [pattern, symbol] of LATEX_SYMBOL_MAP) {
    out = out.replace(pattern, symbol);
  }
  return out;
}

interface EquationBlockProps {
  blockId: string;
  expression: string;
  readOnly?: boolean;
  onChange: (nextExpr: string) => void;
}

export const EquationBlock: React.FC<EquationBlockProps> = ({
  blockId,
  expression,
  readOnly = false,
  onChange,
}) => {
  const [editing, setEditing] = React.useState(!expression.trim());
  const rendered = React.useMemo(() => formatLatexForDisplay(expression), [expression]);

  return (
    <div
      data-testid={`equation-block-${blockId}`}
      className="my-2 rounded-lg border border-black/[0.08] bg-[#FBFBFA] px-4 py-3 dark:border-white/[0.09] dark:bg-[#202020]"
    >
      <div className="flex items-center justify-between gap-3">
        <div
          onClick={() => {
            if (!readOnly) setEditing(true);
          }}
          className={`flex-1 py-1 text-center font-serif text-[19px] tracking-wide text-[#2F2E2B] dark:text-[#F1F1EF] ${
            readOnly ? 'cursor-default' : 'cursor-pointer'
          }`}
        >
          {rendered ? (
            <span>{rendered}</span>
          ) : (
            <span className="font-sans text-xs text-[#9B9A97]">
              Enter a LaTeX equation (e.g. \Delta y = \frac&#123;1&#125;&#123;2&#125; g t^2)
            </span>
          )}
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="inline-flex h-6 items-center gap-1 rounded border border-black/[0.08] bg-white px-2 text-[11px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.1] dark:bg-[#282827] dark:text-[#C8C7C3]"
          >
            {editing ? <Check className="h-3 w-3" /> : <Sigma className="h-3 w-3" />}
            <span>{editing ? 'Done' : 'Edit LaTeX'}</span>
          </button>
        )}
      </div>

      {!readOnly && editing && (
        <div className="mt-2.5 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
          <input
            type="text"
            aria-label="LaTeX equation expression"
            data-testid={`equation-input-${blockId}`}
            value={expression}
            onChange={(e) => onChange(e.target.value)}
            placeholder="e.g. E = m c^2  or  \sum_{i=1}^{n} x_i = \mu \cdot n"
            className="h-8 w-full rounded border border-black/[0.1] bg-white px-2.5 font-mono text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#181818] dark:text-[#E6E5E1]"
          />
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Safe Bookmark & Media Embed Block (`https:` / `http:` Allowlist)
// ---------------------------------------------------------------------------

interface BookmarkEmbedBlockProps {
  blockId: string;
  mode: 'bookmark' | 'embed';
  rawUrl?: string;
  embedMeta?: BookmarkEmbedMeta;
  caption?: string;
  readOnly?: boolean;
  onChange: (patch: Partial<Pick<NotionBlock, 'imageUrl' | 'embedMeta' | 'content'>>) => void;
}

export const BookmarkEmbedBlock: React.FC<BookmarkEmbedBlockProps> = ({
  blockId,
  mode,
  rawUrl,
  embedMeta,
  caption,
  readOnly = false,
  onChange,
}) => {
  const effectiveUrl = embedMeta?.url || rawUrl || '';
  const [draftUrl, setDraftUrl] = React.useState(effectiveUrl);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(!effectiveUrl);

  React.useEffect(() => {
    setDraftUrl(effectiveUrl);
  }, [effectiveUrl]);

  const checked = React.useMemo(
    () => sanitizeAndClassifyEmbedUrl(effectiveUrl, mode),
    [effectiveUrl, mode]
  );

  const handleCommitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const res = sanitizeAndClassifyEmbedUrl(draftUrl, mode);
    if (!res.ok) {
      setErrorMsg(res.error || 'Only valid https:// or http:// URLs are allowed.');
      return;
    }
    setErrorMsg(null);
    setEditing(false);
    onChange({
      imageUrl: res.safeUrl,
      embedMeta: {
        url: res.safeUrl,
        title: embedMeta?.title || res.hostname || res.safeUrl,
        description: embedMeta?.description,
        caption: caption || embedMeta?.caption,
        mediaKind: res.mediaKind,
      },
    });
  };

  return (
    <div
      data-testid={`${mode}-block-${blockId}`}
      className="my-2 overflow-hidden rounded-lg border border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-[#1E1E1E]"
    >
      {checked.ok && checked.safeUrl && !editing ? (
        <div>
          {checked.mediaKind === 'video' && /\.(mp4|webm|ogg|mov)(?:[?#]|$)/i.test(checked.safeUrl) ? (
            <div className="bg-black">
              <video
                controls
                preload="metadata"
                src={checked.safeUrl}
                className="max-h-[360px] w-full"
              />
            </div>
          ) : checked.mediaKind === 'audio' ? (
            <div className="bg-[#FAFAFA] p-3.5 dark:bg-[#242423]">
              <audio controls preload="metadata" src={checked.safeUrl} className="w-full" />
            </div>
          ) : checked.mediaKind === 'pdf' ? (
            <div className="border-b border-black/[0.06] bg-[#F7F6F3] px-4 py-3 text-xs text-[#5A5852] dark:border-white/[0.07] dark:bg-[#252524] dark:text-[#C8C7C3]">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#2383E2]" />
                <span className="font-medium text-[#37352F] dark:text-[#F1F1EF]">
                  PDF Document Reference
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px]">{checked.hostname}</span>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <a
              href={checked.safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group min-w-0 flex-1"
            >
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#37352F] group-hover:text-[#2383E2] dark:text-[#F1F1EF] dark:group-hover:text-[#6CB2F7]">
                {checked.mediaKind === 'video' ? (
                  <Film className="h-4 w-4 shrink-0 text-[#787774]" />
                ) : checked.mediaKind === 'audio' ? (
                  <Music className="h-4 w-4 shrink-0 text-[#787774]" />
                ) : (
                  <Bookmark className="h-4 w-4 shrink-0 text-[#787774]" />
                )}
                <span className="truncate">
                  {embedMeta?.title || caption || checked.hostname || checked.safeUrl}
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-60" />
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
                <span className="font-mono text-[11px]">{checked.hostname}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{checked.safeUrl}</span>
              </div>
            </a>

            {!readOnly && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="rounded border border-black/[0.08] px-2 py-1 text-[11px] font-medium text-[#5A5852] whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.1] dark:text-[#C8C7C3] dark:hover:bg-white/[0.07]"
              >
                Edit URL
              </button>
            )}
          </div>
        </div>
      ) : readOnly ? (
        <div className="px-4 py-3 text-xs text-[#787774]">No {mode} URL configured.</div>
      ) : (
        <form onSubmit={handleCommitUrl} className="space-y-2 bg-[#FAFAFA] p-3 dark:bg-[#222221]">
          <div className="flex flex-wrap items-center gap-2">
            <Bookmark className="h-4 w-4 shrink-0 text-[#787774]" />
            <input
              type="text"
              aria-label={`${mode === 'bookmark' ? 'Bookmark' : 'Embed'} URL`}
              data-testid={`${mode}-url-input-${blockId}`}
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Paste https:// link to embed..."
              className="h-8 min-w-[200px] flex-1 rounded border border-black/[0.1] bg-white px-2.5 text-xs text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.12] dark:bg-[#181818] dark:text-[#E6E5E1]"
            />
            <button
              type="submit"
              data-testid={`${mode}-save-btn-${blockId}`}
              className="h-8 rounded bg-[#2383E2] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
            >
              {mode === 'bookmark' ? 'Create Bookmark' : 'Embed Link'}
            </button>
            {effectiveUrl && (
              <button
                type="button"
                onClick={() => {
                  setDraftUrl(effectiveUrl);
                  setErrorMsg(null);
                  setEditing(false);
                }}
                className="h-8 px-2 text-xs text-[#787774] hover:text-[#37352F] dark:hover:text-white"
              >
                Cancel
              </button>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              data-testid={`${mode}-url-error-${blockId}`}
              className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </form>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. True Nested Child Blocks Renderer Inside Containers
// ---------------------------------------------------------------------------

interface NestedChildBlocksListProps {
  parentBlockId: string;
  columnId?: string;
  childrenBlocks: NotionBlock[];
  readOnly?: boolean;
  onAddChildBlock: (type: BlockType) => void;
  onUpdateBlock: (blockId: string, patch: Partial<Omit<NotionBlock, 'id' | 'hlc'>>) => void;
  onDeleteBlock: (blockId: string) => void;
}

export const NestedChildBlocksList: React.FC<NestedChildBlocksListProps> = ({
  parentBlockId,
  columnId,
  childrenBlocks,
  readOnly = false,
  onAddChildBlock,
  onUpdateBlock,
  onDeleteBlock,
}) => {
  const [showAddPicker, setShowAddPicker] = React.useState(false);

  if (childrenBlocks.length === 0 && readOnly) {
    return null;
  }

  return (
    <div
      data-testid={`nested-children-${parentBlockId}${columnId ? `-${columnId}` : ''}`}
      className="mt-2 space-y-1.5"
    >
      {childrenBlocks.map((child) => (
        <div
          key={child.id}
          data-testid={`nested-block-${child.id}`}
          className="group/nested relative flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-black/[0.02] dark:hover:bg-white/[0.025]"
        >
          {child.type === 'todo' && (
            <input
              type="checkbox"
              disabled={readOnly}
              aria-label={`Mark nested "${child.content || 'task'}" complete`}
              checked={Boolean(child.checked)}
              onChange={(e) => onUpdateBlock(child.id, { checked: e.target.checked })}
              className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded accent-[#2383E2]"
            />
          )}
          {child.type === 'bulleted_list' && (
            <span className="mt-1 shrink-0 select-none text-sm text-[#787774]">•</span>
          )}

          <div className="min-w-0 flex-1">
            {child.type === 'simple_table' ? (
              <SimpleTableBlock
                blockId={child.id}
                tableData={child.tableData}
                readOnly={readOnly}
                onChange={(nextTableData) => onUpdateBlock(child.id, { tableData: nextTableData })}
              />
            ) : child.type === 'equation' ? (
              <EquationBlock
                blockId={child.id}
                expression={child.content}
                readOnly={readOnly}
                onChange={(expr) => onUpdateBlock(child.id, { content: expr })}
              />
            ) : child.type === 'bookmark' || child.type === 'embed' ? (
              <BookmarkEmbedBlock
                blockId={child.id}
                mode={child.type}
                rawUrl={child.imageUrl}
                embedMeta={child.embedMeta}
                caption={child.content}
                readOnly={readOnly}
                onChange={(patch) => onUpdateBlock(child.id, patch)}
              />
            ) : child.type === 'code' ? (
              <textarea
                aria-label="Nested code block"
                readOnly={readOnly}
                value={child.content}
                rows={Math.max(2, child.content.split('\n').length)}
                onChange={(e) => onUpdateBlock(child.id, { content: e.target.value })}
                placeholder="Write nested code..."
                className="w-full resize-none rounded border border-black/[0.08] bg-[#F7F6F3] p-2 font-mono text-xs text-[#37352F] outline-none dark:border-white/[0.09] dark:bg-[#181818] dark:text-[#E6E5E1]"
              />
            ) : readOnly ? (
              <div
                className={`text-[13.5px] leading-relaxed ${
                  child.type === 'todo' && child.checked
                    ? 'text-[#9B9A97] line-through'
                    : 'text-[#37352F] dark:text-[#E6E5E1]'
                }`}
              >
                {child.content || '—'}
              </div>
            ) : (
              <input
                type="text"
                aria-label={`Nested ${child.type} block`}
                value={child.content}
                onChange={(e) => onUpdateBlock(child.id, { content: e.target.value })}
                placeholder={
                  child.type === 'todo'
                    ? 'Nested to-do item...'
                    : child.type === 'bulleted_list'
                      ? 'Nested bullet...'
                      : 'Nested text...'
                }
                className={`w-full bg-transparent text-[13.5px] leading-relaxed outline-none ${
                  child.type === 'todo' && child.checked
                    ? 'text-[#9B9A97] line-through'
                    : 'text-[#37352F] dark:text-[#E6E5E1]'
                }`}
              />
            )}
          </div>

          {!readOnly && (
            <button
              type="button"
              aria-label="Delete nested block"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onDeleteBlock(child.id)}
              className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#9B9A97] opacity-0 transition-opacity hover:bg-red-500/10 hover:text-red-600 group-hover/nested:opacity-100 focus-visible:opacity-100 dark:hover:text-red-400"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      ))}

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {!showAddPicker ? (
            <button
              type="button"
              data-testid={`add-nested-block-btn-${parentBlockId}${columnId ? `-${columnId}` : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowAddPicker(true)}
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] text-[#787774] whitespace-nowrap shrink-0 hover:bg-black/[0.04] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <Plus className="h-3 w-3" />
              <span>Add nested block</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-1 rounded-md border border-black/[0.08] bg-white p-1 text-[11px] dark:border-white/[0.1] dark:bg-[#252524]">
              {(
                [
                  { type: 'paragraph', label: 'Text' },
                  { type: 'todo', label: 'To-do' },
                  { type: 'bulleted_list', label: 'Bullet' },
                  { type: 'code', label: 'Code' },
                  { type: 'simple_table', label: 'Table' },
                  { type: 'equation', label: 'Math' },
                ] as Array<{ type: BlockType; label: string }>
              ).map((item) => (
                <button
                  key={item.type}
                  type="button"
                  data-testid={`insert-nested-${item.type}-${parentBlockId}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onAddChildBlock(item.type);
                    setShowAddPicker(false);
                  }}
                  className="rounded px-2 py-0.5 font-medium text-[#37352F] whitespace-nowrap shrink-0 hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.08]"
                >
                  + {item.label}
                </button>
              ))}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowAddPicker(false)}
                className="px-1.5 py-0.5 text-[#787774]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
