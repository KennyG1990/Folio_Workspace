import type {
  BlockColor,
  BlockColumnItem,
  CategoryColorKey,
  DatabaseProperty,
  DatabasePropertyType,
  DatabaseRow,
  NotionBlock,
  NotionDatabase,
  NotionPage,
  PropertyValue,
  RollupAggregationType,
  SimpleTableData,
} from '../types/notion';
import type {
  MigrationDryRunReport,
  MigrationOmissionItem,
  MigrationPlannedPage,
} from './activeProjectReadiness';
import { generateOrderKey, generateSequentialOrderKeys } from './crdt';

// ---------------------------------------------------------------------------
// 1. Notion API v1 Snapshot & Guardrail Types
// ---------------------------------------------------------------------------

export interface NotionApiAnnotations {
  bold?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  code?: boolean;
  color?: string;
}

export interface NotionApiRichTextItem {
  type?: 'text' | 'mention' | 'equation' | string;
  plain_text?: string;
  href?: string | null;
  annotations?: NotionApiAnnotations;
  text?: {
    content?: string;
    link?: { url?: string | null } | null;
  };
  mention?: {
    type?: string;
    page?: { id?: string };
    database?: { id?: string };
    date?: { start?: string; end?: string | null };
    user?: { id?: string; name?: string };
    link_preview?: { url?: string };
    template_mention?: Record<string, unknown>;
  };
  equation?: {
    expression?: string;
  };
}

export type NotionApiParent =
  | { type: 'workspace'; workspace: true }
  | { type: 'page_id'; page_id: string }
  | { type: 'database_id'; database_id: string }
  | { type: 'block_id'; block_id: string }
  | { type: string; [key: string]: unknown };

export type NotionApiIcon =
  | { type: 'emoji'; emoji: string }
  | { type: 'external'; external?: { url?: string } }
  | { type: 'file'; file?: { url?: string } }
  | { type?: string; [key: string]: unknown }
  | null;

export type NotionApiCover =
  | { type: 'external'; external?: { url?: string } }
  | { type: 'file'; file?: { url?: string } }
  | null;

export interface NotionApiBlock {
  object?: 'block' | string;
  id: string;
  type: string;
  has_children?: boolean;
  archived?: boolean;
  in_trash?: boolean;
  children?: NotionApiBlock[];
  [key: string]: unknown;
}

export interface NotionApiSelectOption {
  id?: string;
  name: string;
  color?: string;
}

export interface NotionApiPropertySchema {
  id?: string;
  name?: string;
  type: string;
  select?: { options?: NotionApiSelectOption[] };
  status?: { options?: NotionApiSelectOption[] };
  multi_select?: { options?: NotionApiSelectOption[] };
  number?: { format?: string };
  formula?: { expression?: string };
  relation?: { database_id?: string; synced_property_name?: string };
  rollup?: {
    relation_property_name?: string;
    relation_property_id?: string;
    rollup_property_name?: string;
    rollup_property_id?: string;
    function?: string;
  };
  unique_id?: { prefix?: string | null };
  [key: string]: unknown;
}

export interface NotionApiPage {
  object?: 'page';
  id: string;
  created_time?: string;
  last_edited_time?: string;
  archived?: boolean;
  in_trash?: boolean;
  url?: string;
  parent?: NotionApiParent;
  icon?: NotionApiIcon;
  cover?: NotionApiCover;
  properties?: Record<string, Record<string, unknown>>;
  blocks?: NotionApiBlock[];
}

export interface NotionApiDatabase {
  object?: 'database';
  id: string;
  created_time?: string;
  last_edited_time?: string;
  archived?: boolean;
  in_trash?: boolean;
  url?: string;
  parent?: NotionApiParent;
  icon?: NotionApiIcon;
  cover?: NotionApiCover;
  title?: NotionApiRichTextItem[];
  description?: NotionApiRichTextItem[];
  is_inline?: boolean;
  properties?: Record<string, NotionApiPropertySchema>;
  rows?: NotionApiPage[];
  blocks?: NotionApiBlock[];
}

export interface NotionWorkspaceFetchError {
  resourceType: 'search' | 'page_blocks' | 'database_query' | 'block_children';
  resourceId: string;
  statusCode?: number;
  message: string;
}

export interface NotionWorkspaceSnapshot {
  version: 'notion-snapshot-v1';
  workspaceName: string;
  workspaceId?: string;
  exportedAt: string;
  pages: NotionApiPage[];
  databases: NotionApiDatabase[];
  partialErrors?: NotionWorkspaceFetchError[];
  rateLimitRetries?: number;
}

export type NotionGuardrailKind =
  | 'unsupported_block_preserved'
  | 'unknown_property_adapted'
  | 'deep_nesting_flattened'
  | 'cycle_broken'
  | 'missing_parent_promoted'
  | 'unsafe_url_blocked'
  | 'signed_media_url_noted'
  | 'partial_api_warning'
  | 'malformed_item_isolated';

export interface NotionGuardrailNotice {
  id: string;
  kind: NotionGuardrailKind;
  severity: 'info' | 'adapted' | 'warning';
  sourceId: string;
  pageTitle: string;
  summary: string;
}

export type NotionConflictPolicy = 'update_existing' | 'skip_existing';

export interface NotionImportOptions {
  conflictPolicy?: NotionConflictPolicy;
  selectedSourceIds?: string[];
  includeArchived?: boolean;
}

export interface NotionRootPreviewItem {
  sourceId: string;
  normalizedId: string;
  title: string;
  icon: string;
  kind: 'page' | 'database';
  descendantCount: number;
  rowCount: number;
  alreadyImported: boolean;
}

export interface NotionWorkspaceImportPlan extends MigrationDryRunReport {
  workspaceName: string;
  conflictPolicy: NotionConflictPolicy;
  skippedCount: number;
  databaseCount: number;
  databaseRowCount: number;
  databaseRowPageCount: number;
  adaptedCount: number;
  guardrailNotices: NotionGuardrailNotice[];
  rootItems: NotionRootPreviewItem[];
}

export interface NotionMultiWorkspaceOptions extends NotionImportOptions {
  selectedWorkspaceKeys?: string[];
  groupWorkspacesIntoFolders?: boolean;
}

export interface NotionMultiWorkspaceItemSummary {
  workspaceKey: string;
  workspaceId: string;
  workspaceName: string;
  workspaceIcon: string;
  pageCount: number;
  databaseCount: number;
  rowCount: number;
  plannedCount: number;
  alreadyImported: boolean;
  selected: boolean;
}

export interface NotionMultiWorkspaceImportPlan extends NotionWorkspaceImportPlan {
  workspaceCount: number;
  selectedWorkspaceCount: number;
  groupedIntoFolders: boolean;
  workspaceSummaries: NotionMultiWorkspaceItemSummary[];
}

// ---------------------------------------------------------------------------
// 2. ID Normalization, Safe URL Guardrail & Color Mapping
// ---------------------------------------------------------------------------

const MAX_BLOCK_INDENT = 5;
const MAX_BLOCKS_PER_PAGE = 2500;
const NOTION_DELIMITED_HEX_32_RE = /(?:^|[^0-9a-f])([0-9a-f]{32})(?:$|[^0-9a-f])/i;
const NOTION_UUID_RE =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

export function normalizeNotionId(rawId: string | null | undefined): string {
  if (!rawId || typeof rawId !== 'string') return '';
  const trimmed = rawId.trim();
  const uuidMatch = trimmed.match(NOTION_UUID_RE);
  if (uuidMatch) {
    return uuidMatch[1].replace(/-/g, '').toLowerCase();
  }
  const delimitedHexMatch = trimmed.match(NOTION_DELIMITED_HEX_32_RE);
  if (delimitedHexMatch) {
    return delimitedHexMatch[1].toLowerCase();
  }
  const compact = trimmed.replace(/-/g, '').toLowerCase();
  if (/^[0-9a-f]{32}$/.test(compact)) {
    return compact;
  }
  return trimmed
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function toFolioNotionPageId(rawNotionId: string): string {
  const norm = normalizeNotionId(rawNotionId) || 'unnamed';
  return `page_notion_${norm}`;
}

export function toNotionImportedSourceId(rawNotionId: string): string {
  const norm = normalizeNotionId(rawNotionId) || 'unnamed';
  return `notion:${norm}`;
}

export function sanitizeExternalUrl(
  rawUrl: unknown
): { safeUrl: string | null; blockedScheme: string | null; isExpiringSignedUrl: boolean } {
  if (typeof rawUrl !== 'string') {
    return { safeUrl: null, blockedScheme: null, isExpiringSignedUrl: false };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { safeUrl: null, blockedScheme: null, isExpiringSignedUrl: false };
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'https:' && protocol !== 'http:') {
      return {
        safeUrl: null,
        blockedScheme: protocol.replace(':', ''),
        isExpiringSignedUrl: false,
      };
    }
    const isSigned =
      parsed.hostname.includes('amazonaws.com') &&
      (parsed.searchParams.has('X-Amz-Signature') ||
        parsed.searchParams.has('X-Amz-Expires'));
    return {
      safeUrl: parsed.toString(),
      blockedScheme: null,
      isExpiringSignedUrl: isSigned,
    };
  } catch {
    const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (schemeMatch) {
      return {
        safeUrl: null,
        blockedScheme: schemeMatch[1].toLowerCase(),
        isExpiringSignedUrl: false,
      };
    }
    return { safeUrl: null, blockedScheme: null, isExpiringSignedUrl: false };
  }
}

export function mapNotionBlockColor(rawColor: unknown): BlockColor {
  if (typeof rawColor !== 'string') return 'default';
  const base = rawColor.toLowerCase().replace(/_background$/, '');
  switch (base) {
    case 'gray':
    case 'brown':
      return 'gray';
    case 'yellow':
    case 'orange':
      return 'amber';
    case 'blue':
    case 'purple':
      return 'blue';
    case 'green':
      return 'green';
    case 'red':
    case 'pink':
      return 'rose';
    default:
      return 'default';
  }
}

export function mapNotionCategoryColor(rawColor: unknown): CategoryColorKey {
  if (typeof rawColor !== 'string') return 'gray';
  switch (rawColor.toLowerCase()) {
    case 'purple':
      return 'purple';
    case 'yellow':
      return 'amber';
    case 'orange':
      return 'orange';
    case 'red':
    case 'pink':
      return 'rose';
    case 'blue':
      return 'blue';
    case 'brown':
      return 'brown';
    case 'green':
      return 'green';
    default:
      return 'gray';
  }
}

function extractNotionIcon(icon: NotionApiIcon | undefined, fallback: string): string {
  if (!icon || typeof icon !== 'object') return fallback;
  if (icon.type === 'emoji' && typeof icon.emoji === 'string' && icon.emoji.trim()) {
    return icon.emoji.trim();
  }
  return fallback;
}

function extractNotionCover(
  cover: NotionApiCover | undefined,
  onGuardrail?: (kind: NotionGuardrailKind, summary: string) => void
): string | null {
  if (!cover || typeof cover !== 'object') return null;
  const raw =
    cover.type === 'external'
      ? cover.external?.url
      : cover.type === 'file'
        ? cover.file?.url
        : undefined;
  const checked = sanitizeExternalUrl(raw);
  if (checked.blockedScheme) {
    onGuardrail?.(
      'unsafe_url_blocked',
      `Blocked unsafe cover URL scheme "${checked.blockedScheme}:"`
    );
    return null;
  }
  if (checked.isExpiringSignedUrl) {
    onGuardrail?.(
      'signed_media_url_noted',
      'Cover image uses a temporary Notion S3 URL; link preserved as provided.'
    );
  }
  return checked.safeUrl;
}

// ---------------------------------------------------------------------------
// 3. Rich-Text & Internal Notion Link Remapping
// ---------------------------------------------------------------------------

export interface TranslationContext {
  sourceId: string;
  pageTitle: string;
  titleByNormalizedId: Map<string, string>;
  folioPageIdByNormalizedId: Map<string, string>;
  remappedLinks: Array<{ from: string; to: string }>;
  guardrails: NotionGuardrailNotice[];
}

function pushGuardrail(
  ctx: TranslationContext,
  kind: NotionGuardrailKind,
  severity: 'info' | 'adapted' | 'warning',
  summary: string
): void {
  ctx.guardrails.push({
    id: `gr_${ctx.sourceId}_${ctx.guardrails.length + 1}`,
    kind,
    severity,
    sourceId: ctx.sourceId,
    pageTitle: ctx.pageTitle,
    summary,
  });
}

function tryExtractNotionTargetIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      !host.endsWith('notion.so') &&
      !host.endsWith('notion.site')
    ) {
      return null;
    }
    const pathPart = parsed.pathname;
    const uuidMatch = pathPart.match(NOTION_UUID_RE);
    if (uuidMatch) return normalizeNotionId(uuidMatch[1]);
    const hexMatch = pathPart.match(/([0-9a-f]{32})(?:$|[/?#])/i);
    if (hexMatch) return hexMatch[1].toLowerCase();
    return null;
  } catch {
    return null;
  }
}

export function extractPlainTextFromRichText(items: unknown): string {
  if (!Array.isArray(items)) return '';
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') return '';
      const rt = item as NotionApiRichTextItem;
      if (typeof rt.plain_text === 'string') return rt.plain_text;
      if (typeof rt.text?.content === 'string') return rt.text.content;
      if (typeof rt.equation?.expression === 'string') return rt.equation.expression;
      return '';
    })
    .join('');
}

export function extractRichTextToMarkdown(
  items: unknown,
  ctx: TranslationContext
): string {
  if (!Array.isArray(items)) return '';
  const parts: string[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as NotionApiRichTextItem;

    // 1. Mentions (@page, @database, @date, @user, @link_preview)
    if (item.type === 'mention' && item.mention) {
      const m = item.mention;
      if (m.type === 'page' && m.page?.id) {
        const normId = normalizeNotionId(m.page.id);
        const targetTitle =
          ctx.titleByNormalizedId.get(normId) ||
          (item.plain_text || '').trim() ||
          `Notion Page ${normId.slice(0, 8)}`;
        ctx.remappedLinks.push({ from: `@page:${normId.slice(0, 8)}`, to: `[[${targetTitle}]]` });
        parts.push(`[[${targetTitle}]]`);
        continue;
      }
      if (m.type === 'database' && m.database?.id) {
        const normId = normalizeNotionId(m.database.id);
        const targetTitle =
          ctx.titleByNormalizedId.get(normId) ||
          (item.plain_text || '').trim() ||
          `Notion Database ${normId.slice(0, 8)}`;
        ctx.remappedLinks.push({
          from: `@database:${normId.slice(0, 8)}`,
          to: `[[${targetTitle}]]`,
        });
        parts.push(`[[${targetTitle}]]`);
        continue;
      }
      if (m.type === 'date' && m.date?.start) {
        parts.push(m.date.end ? `${m.date.start} → ${m.date.end}` : m.date.start);
        continue;
      }
      if (m.type === 'user') {
        const name = m.user?.name || (item.plain_text || '').replace(/^@/, '') || 'Collaborator';
        parts.push(`@${name}`);
        continue;
      }
      if (m.type === 'link_preview' && m.link_preview?.url) {
        const checked = sanitizeExternalUrl(m.link_preview.url);
        if (checked.safeUrl) {
          parts.push(`[${item.plain_text || checked.safeUrl}](${checked.safeUrl})`);
          continue;
        }
      }
    }

    // 2. Inline equations
    if (item.type === 'equation' && item.equation?.expression) {
      parts.push(`$${item.equation.expression}$`);
      continue;
    }

    // 3. Standard text + annotations + links
    const rawContent =
      typeof item.text?.content === 'string'
        ? item.text.content
        : typeof item.plain_text === 'string'
          ? item.plain_text
          : '';
    if (!rawContent) continue;

    const rawLink = item.text?.link?.url ?? item.href ?? null;
    if (rawLink) {
      const notionTargetNorm = tryExtractNotionTargetIdFromUrl(rawLink);
      if (notionTargetNorm && ctx.titleByNormalizedId.has(notionTargetNorm)) {
        const targetTitle = ctx.titleByNormalizedId.get(notionTargetNorm)!;
        ctx.remappedLinks.push({ from: rawLink, to: `[[${targetTitle}]]` });
        parts.push(`[[${targetTitle}]]`);
        continue;
      }

      const checked = sanitizeExternalUrl(rawLink);
      if (checked.blockedScheme) {
        pushGuardrail(
          ctx,
          'unsafe_url_blocked',
          'warning',
          `Stripped unsafe link scheme "${checked.blockedScheme}:" on text "${rawContent.slice(0, 40)}"`
        );
      } else if (checked.safeUrl) {
        parts.push(`[${rawContent}](${checked.safeUrl})`);
        continue;
      }
    }

    let formatted = rawContent;
    const ann = item.annotations;
    if (ann && formatted.trim().length > 0) {
      if (ann.code) {
        formatted = `\`${formatted.replace(/`/g, "'")}\``;
      } else {
        if (ann.bold) formatted = `**${formatted}**`;
        if (ann.italic) formatted = `*${formatted}*`;
        if (ann.strikethrough) formatted = `~~${formatted}~~`;
      }
    }
    parts.push(formatted);
  }

  return parts.join('');
}

export function extractPageTitleFromNotionProperties(
  properties: Record<string, Record<string, unknown>> | undefined,
  fallback = 'Untitled'
): string {
  if (!properties || typeof properties !== 'object') return fallback;
  for (const prop of Object.values(properties)) {
    if (prop && typeof prop === 'object' && prop.type === 'title' && Array.isArray(prop.title)) {
      const text = extractPlainTextFromRichText(prop.title).trim();
      if (text) return text;
    }
  }
  // Fallback: check common Name/Title keys even if `type` was omitted in an export
  for (const [key, prop] of Object.entries(properties)) {
    if (
      (key.toLowerCase() === 'title' || key.toLowerCase() === 'name') &&
      prop &&
      typeof prop === 'object' &&
      Array.isArray(prop.title)
    ) {
      const text = extractPlainTextFromRichText(prop.title).trim();
      if (text) return text;
    }
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// 4. Fault-Isolated Notion Block Tree Translator
// ---------------------------------------------------------------------------

export type DraftFolioBlock = Omit<NotionBlock, 'id' | 'order' | 'hlc'>;

function extractFallbackSummaryFromUnknownBlock(block: NotionApiBlock, ctx: TranslationContext): string {
  const bType = typeof block.type === 'string' && block.type ? block.type : 'unknown';
  const payload =
    block[bType] && typeof block[bType] === 'object'
      ? (block[bType] as Record<string, unknown>)
      : {};

  const fragments: string[] = [];
  if (Array.isArray(payload.rich_text)) {
    const rt = extractRichTextToMarkdown(payload.rich_text, ctx).trim();
    if (rt) fragments.push(rt);
  }
  if (Array.isArray(payload.caption)) {
    const cap = extractRichTextToMarkdown(payload.caption, ctx).trim();
    if (cap) fragments.push(`Caption: ${cap}`);
  }
  if (typeof payload.url === 'string') {
    const checked = sanitizeExternalUrl(payload.url);
    if (checked.safeUrl) {
      fragments.push(`URL: ${checked.safeUrl}`);
    } else if (checked.blockedScheme) {
      pushGuardrail(
        ctx,
        'unsafe_url_blocked',
        'warning',
        `Blocked unsafe "${checked.blockedScheme}:" URL inside ${bType} block`
      );
    }
  }
  if (typeof payload.expression === 'string' && payload.expression.trim()) {
    fragments.push(`Expression: \`${payload.expression.trim()}\``);
  }

  // Capture any extra scalar metadata keys safely without overflowing
  const scalarMeta: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (k === 'rich_text' || k === 'caption' || k === 'url' || k === 'expression' || k === 'children') {
      continue;
    }
    if (typeof v === 'string' && v.trim()) {
      scalarMeta.push(`${k}: ${v.trim().slice(0, 120)}`);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      scalarMeta.push(`${k}: ${String(v)}`);
    }
  }
  if (scalarMeta.length > 0) {
    fragments.push(scalarMeta.join(' · '));
  }

  const label = bType === 'unsupported' ? 'Notion widget / integration block' : `Notion "${bType}" block`;
  if (fragments.length === 0) {
    return `Preserved ${label} (block ID ${normalizeNotionId(block.id).slice(0, 8) || 'n/a'})`;
  }
  return `Preserved ${label} — ${fragments.join(' · ')}`;
}

function extractTableBlockData(block: NotionApiBlock, ctx: TranslationContext): SimpleTableData {
  const tablePayload = (block.table as Record<string, unknown> | undefined) ?? {};
  const hasColumnHeader = Boolean(tablePayload.has_column_header);
  const hasRowHeader = Boolean(tablePayload.has_row_header);
  const rows = Array.isArray(block.children) ? block.children : [];
  if (rows.length === 0) {
    return {
      rows: [
        ['Column 1', 'Column 2'],
        ['', ''],
      ],
      hasColumnHeader,
      hasRowHeader,
    };
  }

  const parsedGrid: string[][] = [];
  let maxCols = 1;

  for (const rowBlock of rows) {
    if (!rowBlock || typeof rowBlock !== 'object') continue;
    const rowPayload = (rowBlock.table_row as Record<string, unknown> | undefined) ?? {};
    const cells = Array.isArray(rowPayload.cells) ? rowPayload.cells : [];
    const renderedCells = cells.map((cell) =>
      extractRichTextToMarkdown(cell, ctx)
        .replace(/\r?\n/g, ' ')
        .trim()
    );
    if (renderedCells.length > maxCols) maxCols = renderedCells.length;
    parsedGrid.push(renderedCells);
  }

  if (parsedGrid.length === 0) {
    return {
      rows: [
        ['Column 1', 'Column 2'],
        ['', ''],
      ],
      hasColumnHeader,
      hasRowHeader,
    };
  }

  const normalizedGrid = parsedGrid.map((r) => {
    const padded = [...r];
    while (padded.length < maxCols) padded.push('');
    return padded;
  });

  return {
    rows: normalizedGrid,
    hasColumnHeader,
    hasRowHeader,
  };
}

function flattenBlocksToColumnMarkdown(blocks: DraftFolioBlock[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'heading1':
        case 'toggle_h1':
          return `# ${b.content}${b.toggleBody ? `\n${b.toggleBody}` : ''}`;
        case 'heading2':
        case 'toggle_h2':
          return `## ${b.content}${b.toggleBody ? `\n${b.toggleBody}` : ''}`;
        case 'heading3':
        case 'toggle_h3':
          return `### ${b.content}${b.toggleBody ? `\n${b.toggleBody}` : ''}`;
        case 'bulleted_list':
          return `- ${b.content}`;
        case 'numbered_list':
          return `1. ${b.content}`;
        case 'todo':
          return `- [${b.checked ? 'x' : ' '}] ${b.content}`;
        case 'quote':
          return `> ${b.content}`;
        case 'callout':
          return `${b.icon ? `${b.icon} ` : ''}${b.content}`;
        case 'code':
          return `\`\`\`${b.language || ''}\n${b.content}\n\`\`\``;
        case 'equation':
          return `$$${b.content}$$`;
        case 'simple_table': {
          const grid = b.tableData?.rows ?? [];
          if (grid.length === 0) return '';
          const header = `| ${grid[0].join(' | ')} |`;
          const sep = `| ${grid[0].map(() => '---').join(' | ')} |`;
          const rest = grid.slice(1).map((r) => `| ${r.join(' | ')} |`);
          return [header, sep, ...rest].join('\n');
        }
        case 'bookmark':
        case 'embed': {
          const u = b.embedMeta?.url || b.imageUrl || '';
          const label = b.embedMeta?.title || b.content || u;
          return u ? `[${label}](${u})` : label;
        }
        case 'divider':
          return '---';
        default:
          return b.content;
      }
    })
    .filter((line) => line.length > 0)
    .join('\n\n');
}

export function translateNotionBlockTree(
  blocks: unknown,
  ctx: TranslationContext,
   syncedOriginalTextMap?: Map<string, string>
): DraftFolioBlock[] {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return [{ type: 'paragraph', content: '' }];
  }

  const sharedSyncMap = syncedOriginalTextMap ?? new Map<string, string>();

  // Pre-index original synced_block text so reference synced_blocks mirror content faithfully
  const indexSyncedOriginals = (list: unknown[], depth: number) => {
    if (depth > 8) return;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const blk = raw as NotionApiBlock;
      if (blk.type === 'synced_block') {
        const sp = (blk.synced_block as Record<string, unknown> | undefined) ?? {};
        if (!sp.synced_from && Array.isArray(blk.children) && blk.children.length > 0) {
          const normId = normalizeNotionId(blk.id);
          const childDrafts = translateBlockListInternal(blk.children, 0, true);
          const text = flattenBlocksToColumnMarkdown(childDrafts);
          if (normId && text) {
            sharedSyncMap.set(normId, text);
          }
        }
      }
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        indexSyncedOriginals(blk.children, depth + 1);
      }
    }
  };

  let emittedCount = 0;
  let depthNoticeLogged = false;

  const translateBlockListInternal = (
    list: unknown[],
    depth: number,
    quietPass = false
  ): DraftFolioBlock[] => {
    const out: DraftFolioBlock[] = [];
    const clampedIndent = Math.min(depth, MAX_BLOCK_INDENT);
    if (depth > MAX_BLOCK_INDENT && !depthNoticeLogged && !quietPass) {
      depthNoticeLogged = true;
      pushGuardrail(
        ctx,
        'deep_nesting_flattened',
        'adapted',
        `Nested blocks deeper than ${MAX_BLOCK_INDENT + 1} levels were flattened to level ${MAX_BLOCK_INDENT + 1} to keep layout readable.`
      );
    }

    for (const rawItem of list) {
      if (emittedCount >= MAX_BLOCKS_PER_PAGE) break;
      if (!rawItem || typeof rawItem !== 'object') continue;
      const block = rawItem as NotionApiBlock;
      if (block.archived || block.in_trash) continue;

      try {
        const bType = typeof block.type === 'string' ? block.type : 'unknown';
        const payload =
          block[bType] && typeof block[bType] === 'object'
            ? (block[bType] as Record<string, unknown>)
            : {};
        const children = Array.isArray(block.children) ? block.children : [];
        const bgColor = mapNotionBlockColor(payload.color);

        const appendChildren = (nextDepth: number) => {
          if (children.length > 0) {
            const nested = translateBlockListInternal(children, nextDepth, quietPass);
            out.push(...nested);
          }
        };

        switch (bType) {
          case 'paragraph': {
            const content = extractRichTextToMarkdown(payload.rich_text, ctx);
            if (content || children.length === 0) {
              emittedCount += 1;
              out.push({
                type: 'paragraph',
                content,
                indent: clampedIndent > 0 ? clampedIndent : undefined,
                bgColor: bgColor !== 'default' ? bgColor : undefined,
              });
            }
            appendChildren(depth + 1);
            break;
          }

          case 'heading_1':
          case 'heading_2':
          case 'heading_3': {
            const isToggleable = Boolean(payload.is_toggleable);
            const content = extractRichTextToMarkdown(payload.rich_text, ctx) || 'Untitled Section';
            if (isToggleable) {
              const toggleHeadingType =
                bType === 'heading_1'
                  ? 'toggle_h1'
                  : bType === 'heading_2'
                    ? 'toggle_h2'
                    : 'toggle_h3';
              let toggleBody: string | undefined;
              if (children.length > 0) {
                const childDrafts = translateBlockListInternal(children, 0, quietPass);
                toggleBody = flattenBlocksToColumnMarkdown(childDrafts);
              }
              emittedCount += 1;
              out.push({
                type: toggleHeadingType,
                content,
                collapsed: false,
                toggleBody,
                indent: clampedIndent > 0 ? clampedIndent : undefined,
                bgColor: bgColor !== 'default' ? bgColor : undefined,
              });
            } else {
              const hType =
                bType === 'heading_1'
                  ? 'heading1'
                  : bType === 'heading_2'
                    ? 'heading2'
                    : 'heading3';
              emittedCount += 1;
              out.push({
                type: hType,
                content,
                indent: clampedIndent > 0 ? clampedIndent : undefined,
                bgColor: bgColor !== 'default' ? bgColor : undefined,
              });
              appendChildren(depth + 1);
            }
            break;
          }

          case 'bulleted_list_item': {
            emittedCount += 1;
            out.push({
              type: 'bulleted_list',
              content: extractRichTextToMarkdown(payload.rich_text, ctx),
              indent: clampedIndent > 0 ? clampedIndent : undefined,
              bgColor: bgColor !== 'default' ? bgColor : undefined,
            });
            appendChildren(depth + 1);
            break;
          }

          case 'numbered_list_item': {
            emittedCount += 1;
            out.push({
              type: 'numbered_list',
              content: extractRichTextToMarkdown(payload.rich_text, ctx),
              indent: clampedIndent > 0 ? clampedIndent : undefined,
              bgColor: bgColor !== 'default' ? bgColor : undefined,
            });
            appendChildren(depth + 1);
            break;
          }

          case 'to_do': {
            emittedCount += 1;
            out.push({
              type: 'todo',
              content: extractRichTextToMarkdown(payload.rich_text, ctx),
              checked: Boolean(payload.checked),
              indent: clampedIndent > 0 ? clampedIndent : undefined,
              bgColor: bgColor !== 'default' ? bgColor : undefined,
            });
            appendChildren(depth + 1);
            break;
          }

          case 'toggle': {
            const header = extractRichTextToMarkdown(payload.rich_text, ctx) || 'Details';
            let toggleBody: string | undefined;
            if (children.length > 0) {
              const childDrafts = translateBlockListInternal(children, 0, quietPass);
              toggleBody = flattenBlocksToColumnMarkdown(childDrafts);
            }
            emittedCount += 1;
            out.push({
              type: 'toggle',
              content: header,
              collapsed: false,
              toggleBody,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
              bgColor: bgColor !== 'default' ? bgColor : undefined,
            });
            break;
          }

          case 'quote': {
            emittedCount += 1;
            out.push({
              type: 'quote',
              content: extractRichTextToMarkdown(payload.rich_text, ctx),
              indent: clampedIndent > 0 ? clampedIndent : undefined,
              bgColor: bgColor !== 'default' ? bgColor : undefined,
            });
            appendChildren(depth + 1);
            break;
          }

          case 'callout': {
            const icon = extractNotionIcon(payload.icon as NotionApiIcon | undefined, '💡');
            const mainText = extractRichTextToMarkdown(payload.rich_text, ctx);
            let combined = mainText;
            if (children.length > 0) {
              const childDrafts = translateBlockListInternal(children, 0, quietPass);
              const extra = flattenBlocksToColumnMarkdown(childDrafts);
              if (extra) {
                combined = combined ? `${combined}\n${extra}` : extra;
              }
            }
            emittedCount += 1;
            out.push({
              type: 'callout',
              icon,
              content: combined,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
              bgColor: bgColor !== 'default' ? bgColor : 'gray',
            });
            break;
          }

          case 'code': {
            const codeText = extractPlainTextFromRichText(payload.rich_text);
            const caption = extractRichTextToMarkdown(payload.caption, ctx).trim();
            const lang =
              typeof payload.language === 'string' && payload.language.trim()
                ? payload.language.trim().toLowerCase()
                : 'plaintext';
            emittedCount += 1;
            out.push({
              type: 'code',
              language: lang,
              content: codeText,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
            });
            if (caption) {
              emittedCount += 1;
              out.push({
                type: 'paragraph',
                content: `*${caption}*`,
                indent: clampedIndent > 0 ? clampedIndent : undefined,
              });
            }
            break;
          }

          case 'equation': {
            const expr = typeof payload.expression === 'string' ? payload.expression : '';
            emittedCount += 1;
            out.push({
              type: 'equation',
              content: expr,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
            });
            break;
          }

          case 'divider': {
            emittedCount += 1;
            out.push({ type: 'divider', content: '' });
            break;
          }

          case 'image': {
            const rawImgUrl =
              payload.type === 'external'
                ? (payload.external as { url?: string } | undefined)?.url
                : payload.type === 'file'
                  ? (payload.file as { url?: string } | undefined)?.url
                  : (payload.url as string | undefined);
            const caption = extractRichTextToMarkdown(payload.caption, ctx).trim();
            const checked = sanitizeExternalUrl(rawImgUrl);

            if (checked.blockedScheme && !quietPass) {
              pushGuardrail(
                ctx,
                'unsafe_url_blocked',
                'warning',
                `Blocked unsafe image URL scheme "${checked.blockedScheme}:"`
              );
            } else if (checked.isExpiringSignedUrl && !quietPass) {
              pushGuardrail(
                ctx,
                'signed_media_url_noted',
                'info',
                'Image block references a temporary Notion-hosted S3 URL; preserved link and caption.'
              );
            }

            if (checked.safeUrl) {
              emittedCount += 1;
              out.push({
                type: 'image',
                imageUrl: checked.safeUrl,
                content: caption || 'Imported Notion image',
              });
            } else {
              emittedCount += 1;
              out.push({
                type: 'callout',
                icon: '🖼️',
                bgColor: 'gray',
                content: caption
                  ? `Image placeholder: ${caption}`
                  : 'Image placeholder (no accessible external URL provided by Notion)',
              });
            }
            break;
          }

          case 'bookmark':
          case 'embed':
          case 'link_preview':
          case 'video':
          case 'audio':
          case 'file':
          case 'pdf': {
            const directUrl =
              typeof payload.url === 'string'
                ? payload.url
                : payload.type === 'external'
                  ? (payload.external as { url?: string } | undefined)?.url
                  : payload.type === 'file'
                    ? (payload.file as { url?: string } | undefined)?.url
                    : undefined;
            const caption = extractRichTextToMarkdown(payload.caption, ctx).trim();
            const nameHint =
              typeof payload.name === 'string' && payload.name.trim()
                ? payload.name.trim()
                : caption || `Notion ${bType.replace(/_/g, ' ')}`;
            const checked = sanitizeExternalUrl(directUrl);
            if (checked.blockedScheme && !quietPass) {
              pushGuardrail(
                ctx,
                'unsafe_url_blocked',
                'warning',
                `Blocked unsafe ${bType} URL scheme "${checked.blockedScheme}:"`
              );
            }
            if (checked.safeUrl) {
              const folioBlockType =
                bType === 'bookmark' || bType === 'link_preview' ? 'bookmark' : 'embed';
              const mediaKind =
                bType === 'video'
                  ? 'video'
                  : bType === 'audio'
                    ? 'audio'
                    : bType === 'pdf'
                      ? 'pdf'
                      : folioBlockType === 'embed'
                        ? 'embed'
                        : 'bookmark';
              emittedCount += 1;
              out.push({
                type: folioBlockType,
                content: caption || nameHint,
                imageUrl: checked.safeUrl,
                embedMeta: {
                  url: checked.safeUrl,
                  title: nameHint,
                  caption: caption || undefined,
                  mediaKind,
                },
                indent: clampedIndent > 0 ? clampedIndent : undefined,
              });
            } else {
              emittedCount += 1;
              out.push({
                type: 'callout',
                icon: bType === 'bookmark' || bType === 'link_preview' ? '🔗' : '📎',
                bgColor: 'gray',
                content: `${nameHint}${caption && caption !== nameHint ? ` — ${caption}` : ''}`,
              });
            }
            break;
          }

          case 'column_list': {
            const colBlocks = children.filter(
              (c) => c && typeof c === 'object' && c.type === 'column'
            );
            if (colBlocks.length > 0) {
              const widthPct = Math.max(15, Math.round(100 / colBlocks.length));
              const items: BlockColumnItem[] = colBlocks.map((col, idx) => {
                const colChildren = Array.isArray(col.children) ? col.children : [];
                const translatedCol = translateBlockListInternal(colChildren, 0, quietPass);
                return {
                  id: `col_${normalizeNotionId(col.id) || idx}`,
                  title: `Column ${idx + 1}`,
                  content: flattenBlocksToColumnMarkdown(translatedCol),
                  widthPct,
                };
              });
              emittedCount += 1;
              out.push({
                type: 'columns',
                content: '',
                columns: items,
              });
            } else {
              appendChildren(depth);
            }
            break;
          }

          case 'column': {
            appendChildren(depth);
            break;
          }

          case 'synced_block': {
            const syncedFrom = payload.synced_from as { block_id?: string } | null | undefined;
            const originNormId = syncedFrom?.block_id
              ? normalizeNotionId(syncedFrom.block_id)
              : normalizeNotionId(block.id);
            const syncGroupId = `notion_sync_${originNormId || 'group'}`;
            let bodyText = '';
            if (children.length > 0) {
              const childDrafts = translateBlockListInternal(children, 0, quietPass);
              bodyText = flattenBlocksToColumnMarkdown(childDrafts);
            } else if (originNormId && sharedSyncMap.has(originNormId)) {
              bodyText = sharedSyncMap.get(originNormId)!;
            }
            emittedCount += 1;
            out.push({
              type: 'synced_block',
              syncGroupId,
              content: bodyText || 'Synced Notion block',
            });
            break;
          }

          case 'table': {
            const tableData = extractTableBlockData(block, ctx);
            emittedCount += 1;
            out.push({
              type: 'simple_table',
              content: '',
              tableData,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
            });
            break;
          }

          case 'table_row': {
            // Handled inside parent `table`; if orphaned at top level, render cells cleanly
            const cells = Array.isArray(payload.cells) ? payload.cells : [];
            const rowStr = cells
              .map((cell) => extractRichTextToMarkdown(cell, ctx).trim())
              .join(' | ');
            emittedCount += 1;
            out.push({
              type: 'paragraph',
              content: rowStr,
            });
            break;
          }

          case 'child_page': {
            const normChildId = normalizeNotionId(block.id);
            const childTitle =
              ctx.titleByNormalizedId.get(normChildId) ||
              (typeof payload.title === 'string' && payload.title.trim()) ||
              'Subpage';
            emittedCount += 1;
            out.push({
              type: 'paragraph',
              content: `📄 [[${childTitle}]]`,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
            });
            break;
          }

          case 'child_database': {
            const normDbId = normalizeNotionId(block.id);
            const dbTitle =
              ctx.titleByNormalizedId.get(normDbId) ||
              (typeof payload.title === 'string' && payload.title.trim()) ||
              'Embedded Database';
            const targetDbFolioId = ctx.folioPageIdByNormalizedId.get(normDbId);
            if (targetDbFolioId) {
              emittedCount += 1;
              out.push({
                type: 'linked_database',
                content: dbTitle,
                linkedDbConfig: {
                  sourceDatabasePageId: targetDbFolioId,
                  viewType: 'table',
                  titleOverride: dbTitle,
                },
              });
            } else {
              emittedCount += 1;
              out.push({
                type: 'paragraph',
                content: `🗃️ [[${dbTitle}]]`,
              });
            }
            break;
          }

          case 'link_to_page': {
            const targetRaw =
              (payload.page_id as string | undefined) ||
              (payload.database_id as string | undefined) ||
              '';
            const normTarget = normalizeNotionId(targetRaw);
            const targetTitle =
              ctx.titleByNormalizedId.get(normTarget) ||
              `Linked Page ${normTarget.slice(0, 8) || ''}`.trim();
            if (normTarget && ctx.titleByNormalizedId.has(normTarget)) {
              ctx.remappedLinks.push({
                from: `link_to_page:${normTarget.slice(0, 8)}`,
                to: `[[${targetTitle}]]`,
              });
            }
            emittedCount += 1;
            out.push({
              type: 'paragraph',
              content: `↗ [[${targetTitle}]]`,
            });
            break;
          }

          case 'template': {
            const tplTitle = extractRichTextToMarkdown(payload.rich_text, ctx) || 'Notion Template';
            let tplBody = '';
            if (children.length > 0) {
              const childDrafts = translateBlockListInternal(children, 0, quietPass);
              tplBody = flattenBlocksToColumnMarkdown(childDrafts);
            }
            emittedCount += 1;
            out.push({
              type: 'toggle',
              content: `Template: ${tplTitle}`,
              collapsed: true,
              toggleBody: tplBody,
            });
            break;
          }

          case 'table_of_contents':
          case 'breadcrumb': {
            // Structural navigation chrome in Notion; Folio renders native BreadcrumbBar & outline
            break;
          }

          default: {
            // Unbreakable guardrail for `unsupported` or unrecognized future Notion blocks
            const preservedText = extractFallbackSummaryFromUnknownBlock(block, ctx);
            if (!quietPass) {
              pushGuardrail(
                ctx,
                'unsupported_block_preserved',
                'adapted',
                `Preserved ${bType === 'unsupported' ? 'unsupported Notion widget/embed' : `unrecognized "${bType}" block`} as a protected callout block.`
              );
            }
            emittedCount += 1;
            out.push({
              type: 'callout',
              icon: '🛡️',
              bgColor: 'amber',
              content: preservedText,
              indent: clampedIndent > 0 ? clampedIndent : undefined,
            });
            appendChildren(depth + 1);
            break;
          }
        }
      } catch (err) {
        if (!quietPass) {
          pushGuardrail(
            ctx,
            'malformed_item_isolated',
            'warning',
            `Isolated malformed block (${err instanceof Error ? err.message : 'unexpected shape'}) so page import continued safely.`
          );
        }
        emittedCount += 1;
        out.push({
          type: 'callout',
          icon: '🛡️',
          bgColor: 'amber',
          content: 'Preserved malformed Notion block payload safely.',
        });
      }
    }

    return out;
  };

  indexSyncedOriginals(blocks, 0);
  const translated = translateBlockListInternal(blocks, 0, false);
  return translated.length > 0 ? translated : [{ type: 'paragraph', content: '' }];
}

// ---------------------------------------------------------------------------
// 5. Fault-Isolated Notion Database Schema & Row Translator
// ---------------------------------------------------------------------------

function mapNotionRollupFunction(fn: string | undefined): RollupAggregationType {
  switch ((fn || '').toLowerCase()) {
    case 'sum':
      return 'sum';
    case 'average':
    case 'median':
      return 'avg';
    case 'min':
    case 'earliest_date':
      return 'min';
    case 'max':
    case 'latest_date':
      return 'max';
    case 'percent_checked':
      return 'percent_checked';
    case 'show_original':
    case 'show_unique':
      return 'list_titles';
    default:
      return 'count';
  }
}

function mapNotionNumberFormat(fmt: string | undefined): 'number' | 'currency' | 'percent' {
  if (!fmt) return 'number';
  const lower = fmt.toLowerCase();
  if (lower === 'percent') return 'percent';
  if (
    lower.includes('dollar') ||
    lower.includes('euro') ||
    lower.includes('pound') ||
    lower.includes('yen') ||
    lower.includes('franc') ||
    lower.includes('rupee') ||
    lower.includes('won') ||
    lower.includes('yuan')
  ) {
    return 'currency';
  }
  return 'number';
}

interface MappedPropertyMeta {
  folioProp: DatabaseProperty;
  notionKey: string;
  notionType: string;
  uniqueIdPrefix?: string;
}

function extractNotionCellValue(
  rawCell: Record<string, unknown> | undefined,
  meta: MappedPropertyMeta,
  ctx: TranslationContext
): PropertyValue | undefined {
  if (!rawCell || typeof rawCell !== 'object') return undefined;
  const cellType = typeof rawCell.type === 'string' ? rawCell.type : meta.notionType;

  switch (cellType) {
    case 'title':
      return extractPlainTextFromRichText(rawCell.title).trim();

    case 'rich_text':
      return extractRichTextToMarkdown(rawCell.rich_text, ctx).trim();

    case 'number':
      return typeof rawCell.number === 'number' && Number.isFinite(rawCell.number)
        ? rawCell.number
        : '';

    case 'select': {
      const sel = rawCell.select as { name?: string } | null | undefined;
      return sel?.name ?? '';
    }

    case 'status': {
      const st = rawCell.status as { name?: string } | null | undefined;
      return st?.name ?? '';
    }

    case 'multi_select': {
      const arr = Array.isArray(rawCell.multi_select) ? rawCell.multi_select : [];
      return arr
        .map((opt) =>
          opt && typeof opt === 'object' && typeof (opt as { name?: string }).name === 'string'
            ? (opt as { name: string }).name
            : ''
        )
        .filter(Boolean);
    }

    case 'checkbox':
      return Boolean(rawCell.checkbox);

    case 'date': {
      const dt = rawCell.date as { start?: string; end?: string | null } | null | undefined;
      if (!dt?.start) return '';
      return dt.end ? `${dt.start} → ${dt.end}` : dt.start.slice(0, 10);
    }

    case 'url': {
      const checked = sanitizeExternalUrl(rawCell.url);
      if (checked.blockedScheme) {
        pushGuardrail(
          ctx,
          'unsafe_url_blocked',
          'warning',
          `Blocked unsafe URL scheme "${checked.blockedScheme}:" in column "${meta.folioProp.name}"`
        );
        return '';
      }
      return checked.safeUrl ?? '';
    }

    case 'email':
      return typeof rawCell.email === 'string' ? rawCell.email : '';

    case 'phone_number':
      return typeof rawCell.phone_number === 'string' ? rawCell.phone_number : '';

    case 'people': {
      const people = Array.isArray(rawCell.people) ? rawCell.people : [];
      return people
        .map((p) => {
          if (!p || typeof p !== 'object') return '';
          const person = p as { name?: string; person?: { email?: string } };
          return person.name || person.person?.email || '';
        })
        .filter(Boolean)
        .join(', ');
    }

    case 'relation': {
      const rels = Array.isArray(rawCell.relation) ? rawCell.relation : [];
      return rels
        .map((r) => {
          if (!r || typeof r !== 'object') return '';
          const rawId = (r as { id?: string }).id;
          const norm = normalizeNotionId(rawId);
          if (!norm) return '';
          return (
            ctx.folioPageIdByNormalizedId.get(norm) ||
            ctx.titleByNormalizedId.get(norm) ||
            `row_${norm}`
          );
        })
        .filter(Boolean);
    }

    case 'formula': {
      const f = rawCell.formula as Record<string, unknown> | undefined;
      if (!f || typeof f !== 'object') return '';
      if (f.type === 'number' && typeof f.number === 'number') return f.number;
      if (f.type === 'boolean') return Boolean(f.boolean);
      if (f.type === 'string' && typeof f.string === 'string') return f.string;
      if (f.type === 'date') {
        const fd = f.date as { start?: string } | null | undefined;
        return fd?.start ?? '';
      }
      return '';
    }

    case 'rollup': {
      const r = rawCell.rollup as Record<string, unknown> | undefined;
      if (!r || typeof r !== 'object') return '';
      if (r.type === 'number' && typeof r.number === 'number') return r.number;
      if (r.type === 'date') {
        const rd = r.date as { start?: string } | null | undefined;
        return rd?.start ?? '';
      }
      if (r.type === 'array' && Array.isArray(r.array)) {
        return r.array
          .map((entry) => {
            if (!entry || typeof entry !== 'object') return '';
            const rec = entry as Record<string, unknown>;
            if (Array.isArray(rec.title)) return extractPlainTextFromRichText(rec.title);
            if (Array.isArray(rec.rich_text)) return extractPlainTextFromRichText(rec.rich_text);
            if (typeof rec.number === 'number') return String(rec.number);
            return '';
          })
          .filter(Boolean)
          .join(', ');
      }
      return '';
    }

    case 'files': {
      const files = Array.isArray(rawCell.files) ? rawCell.files : [];
      return files
        .map((f) => {
          if (!f || typeof f !== 'object') return '';
          const fileObj = f as {
            name?: string;
            external?: { url?: string };
            file?: { url?: string };
          };
          const rawUrl = fileObj.external?.url ?? fileObj.file?.url;
          const checked = sanitizeExternalUrl(rawUrl);
          return checked.safeUrl || fileObj.name || '';
        })
        .filter(Boolean);
    }

    case 'created_time':
      return typeof rawCell.created_time === 'string' ? rawCell.created_time.slice(0, 10) : '';

    case 'last_edited_time':
      return typeof rawCell.last_edited_time === 'string'
        ? rawCell.last_edited_time.slice(0, 10)
        : '';

    case 'created_by': {
      const cb = rawCell.created_by as { name?: string } | undefined;
      return cb?.name ?? '';
    }

    case 'last_edited_by': {
      const eb = rawCell.last_edited_by as { name?: string } | undefined;
      return eb?.name ?? '';
    }

    case 'unique_id': {
      const uid = rawCell.unique_id as { prefix?: string | null; number?: number } | undefined;
      if (!uid || typeof uid.number !== 'number') return '';
      const prefix = uid.prefix ?? meta.uniqueIdPrefix ?? '';
      return prefix ? `${prefix}-${uid.number}` : String(uid.number);
    }

    case 'verification': {
      const ver = rawCell.verification as { state?: string } | null | undefined;
      return ver?.state ?? '';
    }

    default: {
      // Unknown future property cell: serialize safely so zero cell values are lost
      try {
        const inner = rawCell[cellType];
        if (typeof inner === 'string' || typeof inner === 'number' || typeof inner === 'boolean') {
          return inner;
        }
        if (inner && typeof inner === 'object') {
          return JSON.stringify(inner).slice(0, 240);
        }
      } catch {
        // Ignore serialization failure
      }
      return '';
    }
  }
}

export interface TranslatedDatabaseResult {
  database: NotionDatabase;
  rowPages: Array<{
    sourceId: string;
    normalizedId: string;
    targetPageId: string;
    title: string;
    icon: string;
    cover: string | null;
    blocks: DraftFolioBlock[];
  }>;
}

export function translateNotionDatabase(
  db: NotionApiDatabase,
  rowPagesInput: NotionApiPage[],
  targetDbPageId: string,
  ctx: TranslationContext,
  hlc: string,
  syncedOriginalTextMap?: Map<string, string>
): TranslatedDatabaseResult {
  const dbTitle =
    extractPlainTextFromRichText(db.title).trim() || ctx.pageTitle || 'Imported Database';
  const dbDescription = extractPlainTextFromRichText(db.description).trim() || undefined;
  const dbIcon = extractNotionIcon(db.icon, '🗃️');

  const rawSchema = db.properties && typeof db.properties === 'object' ? db.properties : {};
  const mappedProps: MappedPropertyMeta[] = [];

  // Ensure Title property comes first
  const entries = Object.entries(rawSchema).sort(([, a], [, b]) => {
    if (a?.type === 'title' && b?.type !== 'title') return -1;
    if (b?.type === 'title' && a?.type !== 'title') return 1;
    return 0;
  });

  const propIdByName = new Map<string, string>();
  const usedPropIds = new Set<string>();

  entries.forEach(([propName, spec], idx) => {
    if (!spec || typeof spec !== 'object') return;
    const rawPropId =
      spec.type === 'title'
        ? 'title'
        : `prop_${(spec.id || propName)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '') || idx}`;
    const propId = usedPropIds.has(rawPropId) ? `${rawPropId}_${idx}` : rawPropId;
    usedPropIds.add(propId);
    propIdByName.set(propName, propId);

    const nType = typeof spec.type === 'string' ? spec.type : 'rich_text';
    let folioType: DatabasePropertyType = 'select';
    let options: string[] | undefined;
    let optionColors: Record<string, CategoryColorKey> | undefined;
    let format: 'number' | 'currency' | 'percent' | undefined;
    let formula: string | undefined;
    let relationDatabasePageId: string | undefined;

    switch (nType) {
      case 'title':
        folioType = 'title';
        break;
      case 'status': {
        folioType = 'status';
        const rawOpts = spec.status?.options ?? [];
        options = rawOpts.map((o) => o.name).filter(Boolean);
        optionColors = {};
        for (const o of rawOpts) {
          if (o.name) optionColors[o.name] = mapNotionCategoryColor(o.color);
        }
        break;
      }
      case 'select': {
        folioType = 'select';
        const rawOpts = spec.select?.options ?? [];
        options = rawOpts.map((o) => o.name).filter(Boolean);
        optionColors = {};
        for (const o of rawOpts) {
          if (o.name) optionColors[o.name] = mapNotionCategoryColor(o.color);
        }
        break;
      }
      case 'multi_select': {
        folioType = 'multi_select';
        const rawOpts = spec.multi_select?.options ?? [];
        options = rawOpts.map((o) => o.name).filter(Boolean);
        optionColors = {};
        for (const o of rawOpts) {
          if (o.name) optionColors[o.name] = mapNotionCategoryColor(o.color);
        }
        break;
      }
      case 'number':
        folioType = 'number';
        format = mapNotionNumberFormat(spec.number?.format);
        break;
      case 'checkbox':
        folioType = 'checkbox';
        break;
      case 'date':
        folioType = 'date';
        break;
      case 'created_time':
        folioType = 'created_time';
        break;
      case 'last_edited_time':
        folioType = 'last_edited_time';
        break;
      case 'url':
        folioType = 'url';
        break;
      case 'files':
        folioType = 'files';
        break;
      case 'email':
        folioType = 'email';
        break;
      case 'phone_number':
        folioType = 'phone';
        break;
      case 'unique_id':
        folioType = 'unique_id';
        break;
      case 'people':
      case 'created_by':
      case 'last_edited_by':
      case 'rich_text':
        folioType = 'person';
        break;
      case 'formula':
        folioType = 'formula';
        formula = spec.formula?.expression;
        break;
      case 'relation': {
        folioType = 'relation';
        const targetDbNorm = normalizeNotionId(spec.relation?.database_id);
        if (targetDbNorm) {
          relationDatabasePageId =
            ctx.folioPageIdByNormalizedId.get(targetDbNorm) || toFolioNotionPageId(targetDbNorm);
        }
        break;
      }
      case 'rollup':
        folioType = 'person';
        break;
      case 'button':
        folioType = 'button';
        break;
      default: {
        folioType = 'person';
        pushGuardrail(
          ctx,
          'unknown_property_adapted',
          'adapted',
          `Adapted specialized Notion property "${propName}" (${nType}) into a text column so cell values remain intact.`
        );
        break;
      }
    }

    const uniqueIdPrefix =
      nType === 'unique_id' && typeof spec.unique_id?.prefix === 'string' && spec.unique_id.prefix.trim()
        ? spec.unique_id.prefix.trim()
        : undefined;

    const folioProp: DatabaseProperty = {
      id: propId,
      name: propName,
      type: folioType,
      options,
      optionColors: optionColors && Object.keys(optionColors).length > 0 ? optionColors : undefined,
      format,
      formula,
      uniqueIdPrefix,
      relationDatabasePageId,
      twoWayRelation: nType === 'relation' && Boolean(spec.relation?.synced_property_name) ? true : undefined,
    };

    if (nType === 'rollup' && spec.rollup) {
      const relPropId = spec.rollup.relation_property_name
        ? propIdByName.get(spec.rollup.relation_property_name)
        : undefined;
      if (relPropId) {
        folioProp.type = 'rollup';
        folioProp.rollupRelationPropId = relPropId;
        folioProp.rollupAggregation = mapNotionRollupFunction(spec.rollup.function);
      }
    }

    mappedProps.push({
      folioProp,
      notionKey: propName,
      notionType: nType,
      uniqueIdPrefix,
    });
  });

  if (!mappedProps.some((m) => m.folioProp.type === 'title')) {
    mappedProps.unshift({
      folioProp: { id: 'title', name: 'Name', type: 'title' },
      notionKey: 'Name',
      notionType: 'title',
    });
  }

  const groupCandidate = mappedProps.find(
    (m) => m.folioProp.type === 'status' || m.folioProp.type === 'select'
  );
  const groupByPropertyId = groupCandidate?.folioProp.id || mappedProps[0].folioProp.id;

  const activeRows = rowPagesInput.filter((r) => r && !r.archived && !r.in_trash);
  const rowOrderKeys = generateSequentialOrderKeys(activeRows.length);
  const rowsRecord: Record<string, DatabaseRow> = {};
  const generatedRowPages: TranslatedDatabaseResult['rowPages'] = [];

  activeRows.forEach((rowPage, idx) => {
    try {
      const normRowId = normalizeNotionId(rowPage.id) || `row_${idx}`;
      const rowId = `row_${normRowId}`;
      const rowProps: Record<string, PropertyValue> = {};
      const rowTitle = extractPageTitleFromNotionProperties(
        rowPage.properties,
        `Untitled Item ${idx + 1}`
      );

      for (const meta of mappedProps) {
        const rawCell = rowPage.properties?.[meta.notionKey];
        const val = extractNotionCellValue(rawCell, meta, ctx);
        if (val !== undefined && val !== '') {
          rowProps[meta.folioProp.id] = val;
          // Auto-collect missing select/status options discovered in row values
          if (
            (meta.folioProp.type === 'select' || meta.folioProp.type === 'status') &&
            typeof val === 'string' &&
            meta.folioProp.options &&
            !meta.folioProp.options.includes(val)
          ) {
            meta.folioProp.options.push(val);
          } else if (
            meta.folioProp.type === 'multi_select' &&
            Array.isArray(val) &&
            meta.folioProp.options
          ) {
            for (const tag of val) {
              if (!meta.folioProp.options.includes(tag)) {
                meta.folioProp.options.push(tag);
              }
            }
          }
        }
      }

      if (!rowProps.title) {
        rowProps.title = rowTitle;
      }

      const rowIcon = extractNotionIcon(rowPage.icon, '📄');
      const rowCover = extractNotionCover(rowPage.cover, (kind, summary) =>
        pushGuardrail(ctx, kind, 'info', summary)
      );

      let linkedRowPageId: string | undefined;
      let notesPreview: string | undefined;

      if (Array.isArray(rowPage.blocks) && rowPage.blocks.length > 0) {
        const rowCtx: TranslationContext = {
          ...ctx,
          sourceId: toNotionImportedSourceId(normRowId),
          pageTitle: rowTitle,
        };
        const translatedBlocks = translateNotionBlockTree(
          rowPage.blocks,
          rowCtx,
          syncedOriginalTextMap
        );
        const hasRealContent = translatedBlocks.some(
          (b) => b.content.trim().length > 0 || b.type !== 'paragraph'
        );
        if (hasRealContent) {
          linkedRowPageId =
            ctx.folioPageIdByNormalizedId.get(normRowId) || toFolioNotionPageId(normRowId);
          notesPreview = flattenBlocksToColumnMarkdown(translatedBlocks).slice(0, 1200);
          generatedRowPages.push({
            sourceId: toNotionImportedSourceId(normRowId),
            normalizedId: normRowId,
            targetPageId: linkedRowPageId,
            title: rowTitle,
            icon: rowIcon,
            cover: rowCover,
            blocks: translatedBlocks,
          });
        }
      }

      rowsRecord[rowId] = {
        id: rowId,
        pageId: linkedRowPageId,
        properties: rowProps,
        icon: rowIcon,
        cover: rowCover ?? undefined,
        notes: notesPreview,
        createdAt: rowPage.created_time ? Date.parse(rowPage.created_time) || undefined : undefined,
        updatedAt: rowPage.last_edited_time ? Date.parse(rowPage.last_edited_time) || Date.now() : Date.now(),
        order: rowOrderKeys[idx],
        hlc,
      };
    } catch (err) {
      pushGuardrail(
        ctx,
        'malformed_item_isolated',
        'warning',
        `Isolated malformed row #${idx + 1} in "${dbTitle}" (${err instanceof Error ? err.message : 'invalid row'})`
      );
    }
  });

  let maxUniqueIdNum = 0;
  for (const rowPage of activeRows) {
    for (const meta of mappedProps) {
      if (meta.notionType === 'unique_id') {
        const rawCell = rowPage.properties?.[meta.notionKey];
        const uid = rawCell?.unique_id as { number?: number } | undefined;
        if (uid && typeof uid.number === 'number' && uid.number > maxUniqueIdNum) {
          maxUniqueIdNum = uid.number;
        }
      }
    }
  }

  const normDbId = normalizeNotionId(db.id) || 'db';
  return {
    database: {
      id: `db_${targetDbPageId || normDbId}`,
      title: dbTitle,
      icon: dbIcon,
      description: dbDescription,
      defaultView: 'table',
      groupByPropertyId,
      properties: mappedProps.map((m) => m.folioProp),
      rows: rowsRecord,
      nextUniqueIdSeq: maxUniqueIdNum > 0 ? maxUniqueIdNum + 1 : undefined,
      syncSource: {
        provider: 'notion',
        sourceLabel: dbTitle,
        externalId: normDbId,
        lastSyncedAt: Date.now(),
      },
      hlc,
    },
    rowPages: generatedRowPages,
  };
}

// ---------------------------------------------------------------------------
// 6. Snapshot Validation, Hierarchy & Cycle Resolution, and Import Planner
// ---------------------------------------------------------------------------

export function parseNotionSnapshotJson(rawJson: string): {
  ok: true;
  snapshot: NotionWorkspaceSnapshot;
} | {
  ok: false;
  error: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      error: 'Invalid JSON file. Expected a Notion workspace snapshot or Notion API JSON response.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Snapshot JSON must be an object or Notion search results array.' };
  }

  // Case A: Full NotionWorkspaceSnapshot
  const rec = parsed as Record<string, unknown>;
  if (Array.isArray(rec.pages) || Array.isArray(rec.databases)) {
    return {
      ok: true,
      snapshot: {
        version: 'notion-snapshot-v1',
        workspaceName:
          typeof rec.workspaceName === 'string' && rec.workspaceName.trim()
            ? rec.workspaceName.trim()
            : 'Notion Workspace',
        workspaceId: typeof rec.workspaceId === 'string' ? rec.workspaceId : undefined,
        exportedAt:
          typeof rec.exportedAt === 'string' ? rec.exportedAt : new Date().toISOString(),
        pages: Array.isArray(rec.pages) ? (rec.pages as NotionApiPage[]) : [],
        databases: Array.isArray(rec.databases) ? (rec.databases as NotionApiDatabase[]) : [],
        partialErrors: Array.isArray(rec.partialErrors)
          ? (rec.partialErrors as NotionWorkspaceFetchError[])
          : undefined,
        rateLimitRetries:
          typeof rec.rateLimitRetries === 'number' ? rec.rateLimitRetries : undefined,
      },
    };
  }

  // Case B: Raw Notion `/v1/search` response (`{ results: [...] }`)
  if (Array.isArray(rec.results)) {
    const pages: NotionApiPage[] = [];
    const databases: NotionApiDatabase[] = [];
    for (const item of rec.results) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { object?: string };
      if (obj.object === 'database') {
        databases.push(item as NotionApiDatabase);
      } else if (obj.object === 'page') {
        pages.push(item as NotionApiPage);
      }
    }
    return {
      ok: true,
      snapshot: {
        version: 'notion-snapshot-v1',
        workspaceName: 'Notion Search Export',
        exportedAt: new Date().toISOString(),
        pages,
        databases,
      },
    };
  }

  // Case C: Single Notion Page or Database JSON
  if (rec.object === 'page' && typeof rec.id === 'string') {
    return {
      ok: true,
      snapshot: {
        version: 'notion-snapshot-v1',
        workspaceName: 'Notion Page Export',
        exportedAt: new Date().toISOString(),
        pages: [rec as unknown as NotionApiPage],
        databases: [],
      },
    };
  }
  if (rec.object === 'database' && typeof rec.id === 'string') {
    return {
      ok: true,
      snapshot: {
        version: 'notion-snapshot-v1',
        workspaceName: 'Notion Database Export',
        exportedAt: new Date().toISOString(),
        pages: [],
        databases: [rec as unknown as NotionApiDatabase],
      },
    };
  }

  return {
    ok: false,
    error:
      'Unrecognized JSON structure. Expected Notion pages/databases or a Notion API /v1/search payload.',
  };
}

function indexBlockOwnersRecursive(
  blocks: NotionApiBlock[] | undefined,
  ownerNormalizedPageId: string,
  blockToPageMap: Map<string, string>,
  depth = 0
): void {
  if (!Array.isArray(blocks) || depth > 10) return;
  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    const normBlkId = normalizeNotionId(blk.id);
    if (normBlkId) {
      blockToPageMap.set(normBlkId, ownerNormalizedPageId);
    }
    if (Array.isArray(blk.children) && blk.children.length > 0) {
      indexBlockOwnersRecursive(blk.children, ownerNormalizedPageId, blockToPageMap, depth + 1);
    }
  }
}

export function planNotionWorkspaceImport(
  existingPages: Record<string, NotionPage>,
  snapshot: NotionWorkspaceSnapshot,
  options: NotionImportOptions = {},
  hlc = `${Date.now()}-0000-notion`
): NotionWorkspaceImportPlan {
  const conflictPolicy: NotionConflictPolicy = options.conflictPolicy ?? 'update_existing';
  const includeArchived = Boolean(options.includeArchived);
  const selectedFilter =
    options.selectedSourceIds && options.selectedSourceIds.length > 0
      ? new Set(options.selectedSourceIds)
      : null;

  // Map existing Folio pages by `importedSourceId` and normalized ID
  const existingBySourceId = new Map<string, NotionPage>();
  const titleByNormalizedId = new Map<string, string>();
  const folioPageIdByNormalizedId = new Map<string, string>();

  for (const page of Object.values(existingPages)) {
    if (page.isTrashed) continue;
    if (page.importedSourceId) {
      existingBySourceId.set(page.importedSourceId, page);
      if (page.importedSourceId.startsWith('notion:')) {
        const norm = page.importedSourceId.slice('notion:'.length);
        titleByNormalizedId.set(norm, page.title);
        folioPageIdByNormalizedId.set(norm, page.id);
      }
    }
  }

  // Separate standalone Notion pages from database row pages (`parent.type === 'database_id'`)
  const databaseByNormId = new Map<string, NotionApiDatabase>();
  const rowsByDbNormId = new Map<string, NotionApiPage[]>();
  const standalonePagesByNormId = new Map<string, NotionApiPage>();
  const blockToOwnerNormId = new Map<string, string>();

  for (const db of snapshot.databases ?? []) {
    if (!db || typeof db !== 'object' || !db.id) continue;
    if (!includeArchived && (db.archived || db.in_trash)) continue;
    const normId = normalizeNotionId(db.id);
    if (!normId) continue;
    databaseByNormId.set(normId, db);
    const dbTitle = extractPlainTextFromRichText(db.title).trim() || 'Untitled Database';
    const sourceId = toNotionImportedSourceId(normId);
    const existingMatch = existingBySourceId.get(sourceId);
    titleByNormalizedId.set(normId, dbTitle);
    folioPageIdByNormalizedId.set(normId, existingMatch?.id ?? toFolioNotionPageId(normId));
    indexBlockOwnersRecursive(db.blocks, normId, blockToOwnerNormId);

    if (Array.isArray(db.rows)) {
      rowsByDbNormId.set(normId, [...db.rows]);
      for (const r of db.rows) {
        if (!r || (!includeArchived && (r.archived || r.in_trash))) continue;
        const rNorm = normalizeNotionId(r.id);
        if (!rNorm) continue;
        const rTitle = extractPageTitleFromNotionProperties(r.properties, 'Untitled Item');
        const rSourceId = toNotionImportedSourceId(rNorm);
        const rExisting = existingBySourceId.get(rSourceId);
        titleByNormalizedId.set(rNorm, rTitle);
        folioPageIdByNormalizedId.set(rNorm, rExisting?.id ?? toFolioNotionPageId(rNorm));
        indexBlockOwnersRecursive(r.blocks, rNorm, blockToOwnerNormId);
      }
    }
  }

  for (const pg of snapshot.pages ?? []) {
    if (!pg || typeof pg !== 'object' || !pg.id) continue;
    if (!includeArchived && (pg.archived || pg.in_trash)) continue;
    const normId = normalizeNotionId(pg.id);
    if (!normId) continue;

    const parent = pg.parent;
    if (parent && parent.type === 'database_id' && typeof parent.database_id === 'string') {
      const parentDbNorm = normalizeNotionId(parent.database_id);
      if (databaseByNormId.has(parentDbNorm)) {
        const bucket = rowsByDbNormId.get(parentDbNorm) ?? [];
        if (!bucket.some((existingRow) => normalizeNotionId(existingRow.id) === normId)) {
          bucket.push(pg);
          rowsByDbNormId.set(parentDbNorm, bucket);
        }
        const rTitle = extractPageTitleFromNotionProperties(pg.properties, 'Untitled Item');
        const rSourceId = toNotionImportedSourceId(normId);
        const rExisting = existingBySourceId.get(rSourceId);
        titleByNormalizedId.set(normId, rTitle);
        folioPageIdByNormalizedId.set(normId, rExisting?.id ?? toFolioNotionPageId(normId));
        indexBlockOwnersRecursive(pg.blocks, normId, blockToOwnerNormId);
        continue;
      }
    }

    standalonePagesByNormId.set(normId, pg);
    const pgTitle = extractPageTitleFromNotionProperties(pg.properties, 'Untitled');
    const sourceId = toNotionImportedSourceId(normId);
    const existingMatch = existingBySourceId.get(sourceId);
    titleByNormalizedId.set(normId, pgTitle);
    folioPageIdByNormalizedId.set(normId, existingMatch?.id ?? toFolioNotionPageId(normId));
    indexBlockOwnersRecursive(pg.blocks, normId, blockToOwnerNormId);
  }

  // Unified catalog of top-level & nested workspace nodes (pages + databases)
  interface WorkspaceNodeEntry {
    normId: string;
    sourceId: string;
    kind: 'page' | 'database';
    title: string;
    icon: string;
    rawParent: NotionApiParent | undefined;
    page?: NotionApiPage;
    database?: NotionApiDatabase;
  }

  const allNodes = new Map<string, WorkspaceNodeEntry>();
  for (const [normId, pg] of standalonePagesByNormId.entries()) {
    allNodes.set(normId, {
      normId,
      sourceId: toNotionImportedSourceId(normId),
      kind: 'page',
      title: titleByNormalizedId.get(normId) || 'Untitled',
      icon: extractNotionIcon(pg.icon, '📄'),
      rawParent: pg.parent,
      page: pg,
    });
  }
  for (const [normId, db] of databaseByNormId.entries()) {
    allNodes.set(normId, {
      normId,
      sourceId: toNotionImportedSourceId(normId),
      kind: 'database',
      title: titleByNormalizedId.get(normId) || 'Untitled Database',
      icon: extractNotionIcon(db.icon, '🗃️'),
      rawParent: db.parent,
      database: db,
    });
  }

  const guardrails: NotionGuardrailNotice[] = [];
  const omissions: MigrationOmissionItem[] = [];

  for (const partialErr of snapshot.partialErrors ?? []) {
    guardrails.push({
      id: `gr_api_${guardrails.length + 1}`,
      kind: 'partial_api_warning',
      severity: 'warning',
      sourceId: partialErr.resourceId,
      pageTitle: snapshot.workspaceName,
      summary: `Notion API returned ${partialErr.statusCode ?? 'an error'} on ${partialErr.resourceType} (${partialErr.resourceId}): ${partialErr.message}`,
    });
  }

  // Resolve parent links (`page_id`, `database_id`, `block_id`) & break cycles
  const resolvedParentNormByNode = new Map<string, string | null>();

  for (const [normId, node] of allNodes.entries()) {
    const p = node.rawParent;
    if (!p || p.type === 'workspace') {
      resolvedParentNormByNode.set(normId, null);
      continue;
    }

    let candidateNorm: string | null = null;
    if (p.type === 'page_id' && typeof p.page_id === 'string') {
      candidateNorm = normalizeNotionId(p.page_id);
    } else if (p.type === 'database_id' && typeof p.database_id === 'string') {
      candidateNorm = normalizeNotionId(p.database_id);
    } else if (p.type === 'block_id' && typeof p.block_id === 'string') {
      const blkNorm = normalizeNotionId(p.block_id);
      candidateNorm = blockToOwnerNormId.get(blkNorm) ?? null;
    }

    if (!candidateNorm || candidateNorm === normId) {
      if (candidateNorm === normId) {
        guardrails.push({
          id: `gr_self_${normId}`,
          kind: 'cycle_broken',
          severity: 'adapted',
          sourceId: node.sourceId,
          pageTitle: node.title,
          summary: `Broke self-referential parent pointer on "${node.title}" and promoted it to workspace root.`,
        });
      } else if (p.type !== 'workspace') {
        guardrails.push({
          id: `gr_orphan_${normId}`,
          kind: 'missing_parent_promoted',
          severity: 'adapted',
          sourceId: node.sourceId,
          pageTitle: node.title,
          summary: `Parent of "${node.title}" was not shared with the integration; promoted cleanly to workspace root.`,
        });
        omissions.push({
          kind: 'missing_parent',
          sourceId: node.sourceId,
          detail: `Unshared parent (${p.type}) promoted to root.`,
        });
      }
      resolvedParentNormByNode.set(normId, null);
      continue;
    }

    if (!allNodes.has(candidateNorm) && !folioPageIdByNormalizedId.has(candidateNorm)) {
      guardrails.push({
        id: `gr_unshared_${normId}`,
        kind: 'missing_parent_promoted',
        severity: 'adapted',
        sourceId: node.sourceId,
        pageTitle: node.title,
        summary: `Parent (${candidateNorm.slice(0, 8)}) of "${node.title}" is outside shared Notion scope; promoted to workspace root.`,
      });
      omissions.push({
        kind: 'missing_parent',
        sourceId: node.sourceId,
        detail: `Parent ${candidateNorm.slice(0, 8)} outside shared Notion scope; promoted to root.`,
      });
      resolvedParentNormByNode.set(normId, null);
    } else {
      resolvedParentNormByNode.set(normId, candidateNorm);
    }
  }

  // Detect and break multi-hop parent cycles (`A -> B -> A`)
  for (const normId of allNodes.keys()) {
    const visited = new Set<string>([normId]);
    let cur = resolvedParentNormByNode.get(normId) ?? null;
    while (cur) {
      if (visited.has(cur)) {
        const node = allNodes.get(normId)!;
        resolvedParentNormByNode.set(normId, null);
        guardrails.push({
          id: `gr_cycle_${normId}`,
          kind: 'cycle_broken',
          severity: 'adapted',
          sourceId: node.sourceId,
          pageTitle: node.title,
          summary: `Detected circular parent chain involving "${node.title}"; promoted "${node.title}" to root so hierarchy stays acyclic.`,
        });
        break;
      }
      visited.add(cur);
      cur = resolvedParentNormByNode.get(cur) ?? null;
    }
  }

  // Build children index for root preview & scoped subtree inclusion
  const childrenByParentNorm = new Map<string | null, WorkspaceNodeEntry[]>();
  for (const node of allNodes.values()) {
    const pNorm = resolvedParentNormByNode.get(node.normId) ?? null;
    const key = pNorm && allNodes.has(pNorm) ? pNorm : null;
    const arr = childrenByParentNorm.get(key) ?? [];
    arr.push(node);
    childrenByParentNorm.set(key, arr);
  }

  const countDescendants = (normId: string): number => {
    const kids = childrenByParentNorm.get(normId) ?? [];
    let total = kids.length;
    for (const k of kids) total += countDescendants(k.normId);
    return total;
  };

  const rootItems: NotionRootPreviewItem[] = (childrenByParentNorm.get(null) ?? []).map((n) => ({
    sourceId: n.sourceId,
    normalizedId: n.normId,
    title: n.title,
    icon: n.icon,
    kind: n.kind,
    descendantCount: countDescendants(n.normId),
    rowCount: n.kind === 'database' ? (rowsByDbNormId.get(n.normId)?.length ?? 0) : 0,
    alreadyImported: existingBySourceId.has(n.sourceId),
  }));

  // Determine active included nodes (if `selectedSourceIds` specified, include selected roots + their full subtrees)
  const includedNormIds = new Set<string>();
  if (!selectedFilter) {
    for (const normId of allNodes.keys()) includedNormIds.add(normId);
  } else {
    const includeSubtree = (normId: string) => {
      if (includedNormIds.has(normId)) return;
      includedNormIds.add(normId);
      for (const child of childrenByParentNorm.get(normId) ?? []) {
        includeSubtree(child.normId);
      }
    };
    for (const node of allNodes.values()) {
      if (selectedFilter.has(node.sourceId)) {
        includeSubtree(node.normId);
      }
    }
  }

  // Topological order (parents before children)
  const orderedNodes: WorkspaceNodeEntry[] = [];
  const visitQueue = (parentKey: string | null) => {
    for (const child of childrenByParentNorm.get(parentKey) ?? []) {
      if (includedNormIds.has(child.normId)) {
        orderedNodes.push(child);
      }
      visitQueue(child.normId);
    }
  };
  visitQueue(null);

  // Track last sibling order key per parentId so newly created pages append cleanly
  const lastOrderByParentId = new Map<string, string | null>();
  const getNextSiblingOrder = (parentId: string | null): string => {
    const key = parentId ?? '__root__';
    if (!lastOrderByParentId.has(key)) {
      const siblings = Object.values(existingPages)
        .filter((p) => !p.isTrashed && (p.parentId ?? null) === parentId)
        .sort((a, b) => (a.order < b.order ? -1 : 1));
      lastOrderByParentId.set(
        key,
        siblings.length > 0 ? siblings[siblings.length - 1].order : null
      );
    }
    const prevOrder = lastOrderByParentId.get(key) ?? null;
    const nextOrder = generateOrderKey(prevOrder, null);
    lastOrderByParentId.set(key, nextOrder);
    return nextOrder;
  };

  const plannedPages: MigrationPlannedPage[] = [];
  let createCount = 0;
  let updateCount = 0;
  let skippedCount = 0;
  let preservedHierarchyLinks = 0;
  let remappedWikiLinksCount = 0;
  let databaseCount = 0;
  let databaseRowCount = 0;
  let databaseRowPageCount = 0;

  const materializeBlocksRecord = (
    pageId: string,
    draftBlocks: DraftFolioBlock[]
  ): Record<string, NotionBlock> => {
    const nonEmpty =
      draftBlocks.length > 0 ? draftBlocks : [{ type: 'paragraph' as const, content: '' }];
    const keys = generateSequentialOrderKeys(nonEmpty.length);
    const rec: Record<string, NotionBlock> = {};
    nonEmpty.forEach((b, idx) => {
      const bId = `blk_${pageId}_${idx}`;
      rec[bId] = {
        ...b,
        id: bId,
        order: keys[idx],
        hlc,
      };
    });
    return rec;
  };

  // Pre-index original `synced_block` bodies across the entire workspace so cross-page
  // `synced_from` references mirror their canonical text regardless of visit order.
  const workspaceSyncedOriginalMap = new Map<string, string>();
  const quietIndexCtx: TranslationContext = {
    sourceId: 'notion:sync_index',
    pageTitle: snapshot.workspaceName || 'Notion Workspace',
    titleByNormalizedId,
    folioPageIdByNormalizedId,
    remappedLinks: [],
    guardrails: [],
  };
  for (const node of allNodes.values()) {
    if (node.page?.blocks?.length) {
      translateNotionBlockTree(node.page.blocks, quietIndexCtx, workspaceSyncedOriginalMap);
    }
    if (node.database?.blocks?.length) {
      translateNotionBlockTree(node.database.blocks, quietIndexCtx, workspaceSyncedOriginalMap);
    }
  }
  for (const rowList of rowsByDbNormId.values()) {
    for (const rowPg of rowList) {
      if (rowPg?.blocks?.length) {
        translateNotionBlockTree(rowPg.blocks, quietIndexCtx, workspaceSyncedOriginalMap);
      }
    }
  }

  for (const node of orderedNodes) {
    const existing = existingBySourceId.get(node.sourceId);
    if (existing && conflictPolicy === 'skip_existing') {
      skippedCount += 1;
      continue;
    }

    const targetPageId = folioPageIdByNormalizedId.get(node.normId) || toFolioNotionPageId(node.normId);
    const parentNorm = resolvedParentNormByNode.get(node.normId) ?? null;
    const resolvedParentPageId =
      parentNorm && (includedNormIds.has(parentNorm) || folioPageIdByNormalizedId.has(parentNorm))
        ? (folioPageIdByNormalizedId.get(parentNorm) ?? null)
        : null;

    if (resolvedParentPageId) {
      preservedHierarchyLinks += 1;
    }

    const ctx: TranslationContext = {
      sourceId: node.sourceId,
      pageTitle: node.title,
      titleByNormalizedId,
      folioPageIdByNormalizedId,
      remappedLinks: [],
      guardrails,
    };

    if (node.kind === 'page' && node.page) {
      const pg = node.page;
      const draftBlocks = translateNotionBlockTree(
        pg.blocks ?? [],
        ctx,
        workspaceSyncedOriginalMap
      );
      // Strip redundant leading H1 if identical to page title
      const cleanedDrafts =
        draftBlocks.length > 1 &&
        draftBlocks[0].type === 'heading1' &&
        draftBlocks[0].content.trim().toLowerCase() === node.title.trim().toLowerCase()
          ? draftBlocks.slice(1)
          : draftBlocks;
      const blocksRecord = materializeBlocksRecord(targetPageId, cleanedDrafts);
      const cover = extractNotionCover(pg.cover, (kind, summary) =>
        pushGuardrail(ctx, kind, 'info', summary)
      );

      // Extract any multi_select `Tags` property from page properties onto `page.tags`
      const extractedTags = new Set<string>(existing?.tags ?? ['notion-import']);
      if (pg.properties) {
        for (const [propName, propVal] of Object.entries(pg.properties)) {
          if (
            propName.toLowerCase().includes('tag') &&
            propVal?.type === 'multi_select' &&
            Array.isArray(propVal.multi_select)
          ) {
            for (const opt of propVal.multi_select) {
              if (opt && typeof opt === 'object' && typeof (opt as { name?: string }).name === 'string') {
                extractedTags.add((opt as { name: string }).name);
              }
            }
          }
        }
      }

      const action: 'create' | 'update_existing' = existing ? 'update_existing' : 'create';
      if (action === 'create') createCount += 1;
      else updateCount += 1;
      remappedWikiLinksCount += ctx.remappedLinks.length;

      const nowMs = Date.now();
      const pageObj: NotionPage = {
        id: targetPageId,
        importedSourceId: node.sourceId,
        title: node.title,
        icon: node.icon,
        cover: cover ?? existing?.cover ?? null,
        parentId: resolvedParentPageId,
        pageType: 'page',
        isFavorite: existing?.isFavorite ?? false,
        isPinnedProject: existing?.isPinnedProject ?? false,
        isTrashed: false,
        isReadOnly: existing?.isReadOnly ?? false,
        mcpExposed: existing?.mcpExposed ?? false,
        mcpConsentHlc: existing?.mcpConsentHlc,
        tags: Array.from(extractedTags),
        style: existing?.style ?? { font: 'sans', smallText: false, fullWidth: false },
        blocks: blocksRecord,
        order: existing?.order ?? getNextSiblingOrder(resolvedParentPageId),
        createdAt:
          existing?.createdAt ??
          (pg.created_time ? Date.parse(pg.created_time) || nowMs : nowMs),
        updatedAt: pg.last_edited_time ? Date.parse(pg.last_edited_time) || nowMs : nowMs,
        hlc,
      };

      plannedPages.push({
        sourceId: node.sourceId,
        action,
        targetPageId,
        parentSourceId: parentNorm ? toNotionImportedSourceId(parentNorm) : null,
        resolvedParentPageId,
        title: node.title,
        icon: node.icon,
        pageType: 'page',
        blockCount: Object.keys(blocksRecord).length,
        rowCount: 0,
        remappedLinks: ctx.remappedLinks,
        pageObject: pageObj,
      });
    } else if (node.kind === 'database' && node.database) {
      const db = node.database;
      const rawRows = rowsByDbNormId.get(node.normId) ?? [];
      const translatedDb = translateNotionDatabase(
        db,
        rawRows,
        targetPageId,
        ctx,
        hlc,
        workspaceSyncedOriginalMap
      );
      const dbDraftBlocks =
        Array.isArray(db.blocks) && db.blocks.length > 0
          ? translateNotionBlockTree(db.blocks, ctx, workspaceSyncedOriginalMap)
          : [{ type: 'paragraph' as const, content: translatedDb.database.description ?? '' }];
      const blocksRecord = materializeBlocksRecord(targetPageId, dbDraftBlocks);
      const cover = extractNotionCover(db.cover, (kind, summary) =>
        pushGuardrail(ctx, kind, 'info', summary)
      );

      const action: 'create' | 'update_existing' = existing ? 'update_existing' : 'create';
      if (action === 'create') createCount += 1;
      else updateCount += 1;
      databaseCount += 1;
      const rowCount = Object.keys(translatedDb.database.rows).length;
      databaseRowCount += rowCount;
      remappedWikiLinksCount += ctx.remappedLinks.length;

      const nowMs = Date.now();
      const dbPageObj: NotionPage = {
        id: targetPageId,
        importedSourceId: node.sourceId,
        title: node.title,
        icon: node.icon,
        cover: cover ?? existing?.cover ?? null,
        parentId: resolvedParentPageId,
        pageType: 'database',
        isFavorite: existing?.isFavorite ?? false,
        isPinnedProject: existing?.isPinnedProject ?? false,
        isTrashed: false,
        isReadOnly: existing?.isReadOnly ?? false,
        mcpExposed: existing?.mcpExposed ?? false,
        mcpConsentHlc: existing?.mcpConsentHlc,
        tags: existing?.tags ?? ['notion-import', 'database'],
        style: existing?.style ?? { font: 'sans', smallText: false, fullWidth: true },
        blocks: blocksRecord,
        database: translatedDb.database,
        order: existing?.order ?? getNextSiblingOrder(resolvedParentPageId),
        createdAt:
          existing?.createdAt ??
          (db.created_time ? Date.parse(db.created_time) || nowMs : nowMs),
        updatedAt: db.last_edited_time ? Date.parse(db.last_edited_time) || nowMs : nowMs,
        hlc,
      };

      plannedPages.push({
        sourceId: node.sourceId,
        action,
        targetPageId,
        parentSourceId: parentNorm ? toNotionImportedSourceId(parentNorm) : null,
        resolvedParentPageId,
        title: node.title,
        icon: node.icon,
        pageType: 'database',
        blockCount: Object.keys(blocksRecord).length,
        rowCount,
        remappedLinks: ctx.remappedLinks,
        pageObject: dbPageObj,
      });

      // Emit linked row body pages so database items with rich content open natively in Folio Side-Peek
      for (const rp of translatedDb.rowPages) {
        const existingRowPage = existingBySourceId.get(rp.sourceId);
        if (existingRowPage && conflictPolicy === 'skip_existing') {
          skippedCount += 1;
          continue;
        }
        const rpAction: 'create' | 'update_existing' = existingRowPage
          ? 'update_existing'
          : 'create';
        if (rpAction === 'create') createCount += 1;
        else updateCount += 1;
        databaseRowPageCount += 1;
        preservedHierarchyLinks += 1;

        const rpBlocks = materializeBlocksRecord(rp.targetPageId, rp.blocks);
        const rpPageObj: NotionPage = {
          id: rp.targetPageId,
          importedSourceId: rp.sourceId,
          title: rp.title,
          icon: rp.icon,
          cover: rp.cover ?? existingRowPage?.cover ?? null,
          parentId: targetPageId,
          pageType: 'page',
          isDatabaseRowPage: true,
          sourceDatabasePageId: targetPageId,
          sourceRowId: `row_${rp.normalizedId}`,
          isFavorite: existingRowPage?.isFavorite ?? false,
          isTrashed: false,
          mcpExposed: existingRowPage?.mcpExposed ?? false,
          mcpConsentHlc: existingRowPage?.mcpConsentHlc,
          tags: existingRowPage?.tags ?? ['notion-import'],
          style: existingRowPage?.style ?? { font: 'sans', smallText: false, fullWidth: false },
          blocks: rpBlocks,
          order: existingRowPage?.order ?? getNextSiblingOrder(targetPageId),
          createdAt: existingRowPage?.createdAt ?? nowMs,
          updatedAt: nowMs,
          hlc,
        };

        plannedPages.push({
          sourceId: rp.sourceId,
          action: rpAction,
          targetPageId: rp.targetPageId,
          parentSourceId: node.sourceId,
          resolvedParentPageId: targetPageId,
          title: rp.title,
          icon: rp.icon,
          pageType: 'page',
          blockCount: Object.keys(rpBlocks).length,
          rowCount: 0,
          remappedLinks: [],
          pageObject: rpPageObj,
        });
      }
    }
  }

  return {
    bundleId: `notion_ws_${normalizeNotionId(snapshot.workspaceId || snapshot.workspaceName) || 'import'}`,
    projectName: snapshot.workspaceName || 'Notion Workspace',
    workspaceName: snapshot.workspaceName || 'Notion Workspace',
    conflictPolicy,
    totalSourceItems: orderedNodes.length + databaseRowPageCount,
    createCount,
    updateCount,
    skippedCount,
    duplicateCount: 0,
    preservedHierarchyLinks,
    remappedWikiLinksCount,
    databaseCount,
    databaseRowCount,
    databaseRowPageCount,
    adaptedCount: guardrails.length,
    verifiedAttachmentsCount: 0,
    failedAttachmentsCount: 0,
    omissions,
    guardrailNotices: guardrails,
    rootItems,
    plannedPages,
    verifiedAttachments: [],
  };
}

// ---------------------------------------------------------------------------
// 7. Deterministic Sample Notion API v1 Workspace Snapshot (Preview & Tests)
// ---------------------------------------------------------------------------

export function buildSampleNotionWorkspaceSnapshot(): NotionWorkspaceSnapshot {
  const rootHubId = '11111111-2222-3333-4444-555555555555';
  const subSpecId = '22222222-3333-4444-5555-666666666666';
  const roadmapDbId = '33333333-4444-5555-6666-777777777777';
  const rowAlphaId = '44444444-5555-6666-7777-888888888888';
  const rowBetaId = '55555555-6666-7777-8888-999999999999';
  const syncedOrigBlockId = '66666666-7777-8888-9999-aaaaaaaaaaaa';
  const unsharedChildId = '77777777-8888-9999-aaaa-bbbbbbbbbbbb';

  return {
    version: 'notion-snapshot-v1',
    workspaceName: 'Acme Product & Engineering Notion',
    workspaceId: '99999999-aaaa-bbbb-cccc-dddddddddddd',
    exportedAt: '2026-11-24T16:00:00.000Z',
    pages: [
      {
        object: 'page',
        id: rootHubId,
        created_time: '2026-11-01T10:00:00.000Z',
        last_edited_time: '2026-11-24T15:30:00.000Z',
        parent: { type: 'workspace', workspace: true },
        icon: { type: 'emoji', emoji: '🧭' },
        properties: {
          title: {
            type: 'title',
            title: [{ type: 'text', plain_text: 'Engineering Workspace Hub' }],
          },
          Tags: {
            type: 'multi_select',
            multi_select: [{ name: 'handbook' }, { name: 'architecture' }],
          },
        },
        blocks: [
          {
            id: 'b_callout_1',
            type: 'callout',
            callout: {
              icon: { type: 'emoji', emoji: '📌' },
              color: 'blue_background',
              rich_text: [
                {
                  type: 'text',
                  plain_text: 'Imported from Notion with nested subpages, databases, and cross-links to ',
                },
                {
                  type: 'mention',
                  plain_text: 'System Reliability Spec',
                  mention: { type: 'page', page: { id: subSpecId } },
                },
                { type: 'text', plain_text: '.' },
              ],
            },
          },
          {
            id: syncedOrigBlockId,
            type: 'synced_block',
            synced_block: { synced_from: null },
            children: [
              {
                id: 'b_sync_inner',
                type: 'paragraph',
                paragraph: {
                  rich_text: [
                    {
                      type: 'text',
                      plain_text: 'Release Guardrail: Zero unverified migrations enter production.',
                      annotations: { bold: true },
                    },
                  ],
                },
              },
            ],
          },
          {
            id: 'b_cols_1',
            type: 'column_list',
            column_list: {},
            children: [
              {
                id: 'b_col_left',
                type: 'column',
                children: [
                  {
                    id: 'b_col_left_h',
                    type: 'heading_3',
                    heading_3: {
                      rich_text: [{ type: 'text', plain_text: 'Core Priorities' }],
                    },
                  },
                  {
                    id: 'b_col_left_todo',
                    type: 'to_do',
                    to_do: {
                      checked: true,
                      rich_text: [{ type: 'text', plain_text: 'Verify Notion hierarchy fidelity' }],
                    },
                  },
                ],
              },
              {
                id: 'b_col_right',
                type: 'column',
                children: [
                  {
                    id: 'b_col_right_h',
                    type: 'heading_3',
                    heading_3: {
                      rich_text: [{ type: 'text', plain_text: 'Quick Links' }],
                    },
                  },
                  {
                    id: 'b_col_right_p',
                    type: 'paragraph',
                    paragraph: {
                      rich_text: [
                        {
                          type: 'text',
                          plain_text: 'Open Roadmap Database',
                          href: `https://www.notion.so/acme/Product-Roadmap-${roadmapDbId.replace(/-/g, '')}`,
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
          {
            id: roadmapDbId,
            type: 'child_database',
            child_database: { title: 'Q4 Product Roadmap' },
          },
          {
            id: 'b_unsupported_widget',
            type: 'unsupported',
            unsupported: {
              caption: [{ type: 'text', plain_text: 'Legacy Figma live embed widget' }],
              url: 'https://www.figma.com/file/example-spec',
            },
          },
        ],
      },
      {
        object: 'page',
        id: subSpecId,
        created_time: '2026-11-05T09:00:00.000Z',
        last_edited_time: '2026-11-24T15:45:00.000Z',
        parent: { type: 'page_id', page_id: rootHubId },
        icon: { type: 'emoji', emoji: '🛡️' },
        properties: {
          title: {
            type: 'title',
            title: [{ type: 'text', plain_text: 'System Reliability Spec' }],
          },
        },
        blocks: [
          {
            id: 'b_sub_h2',
            type: 'heading_2',
            heading_2: {
              rich_text: [{ type: 'text', plain_text: 'Service Level Objectives' }],
            },
          },
          {
            id: 'b_sub_sync_ref',
            type: 'synced_block',
            synced_block: { synced_from: { block_id: syncedOrigBlockId } },
          },
          {
            id: 'b_sub_table',
            type: 'table',
            table: { has_column_header: true, table_width: 3 },
            children: [
              {
                id: 'b_tr_1',
                type: 'table_row',
                table_row: {
                  cells: [
                    [{ type: 'text', plain_text: 'Tier' }],
                    [{ type: 'text', plain_text: 'Availability Target' }],
                    [{ type: 'text', plain_text: 'P99 Latency' }],
                  ],
                },
              },
              {
                id: 'b_tr_2',
                type: 'table_row',
                table_row: {
                  cells: [
                    [{ type: 'text', plain_text: 'Core Sync Engine' }],
                    [{ type: 'text', plain_text: '99.95%' }],
                    [{ type: 'text', plain_text: '< 120 ms' }],
                  ],
                },
              },
            ],
          },
        ],
      },
      {
        object: 'page',
        id: unsharedChildId,
        created_time: '2026-11-10T12:00:00.000Z',
        last_edited_time: '2026-11-24T15:50:00.000Z',
        parent: { type: 'page_id', page_id: 'ffffffff-eeee-dddd-cccc-bbbbbbbbbbbb' },
        icon: { type: 'emoji', emoji: '📝' },
        properties: {
          title: {
            type: 'title',
            title: [{ type: 'text', plain_text: 'Shared Field Notes (Parent Private)' }],
          },
        },
        blocks: [
          {
            id: 'b_orphan_p',
            type: 'paragraph',
            paragraph: {
              rich_text: [
                {
                  type: 'text',
                  plain_text:
                    'This page had an unshared private parent in Notion and was safely promoted to root.',
                },
              ],
            },
          },
        ],
      },
    ],
    databases: [
      {
        object: 'database',
        id: roadmapDbId,
        created_time: '2026-11-02T11:00:00.000Z',
        last_edited_time: '2026-11-24T15:55:00.000Z',
        parent: { type: 'page_id', page_id: rootHubId },
        icon: { type: 'emoji', emoji: '🚀' },
        title: [{ type: 'text', plain_text: 'Q4 Product Roadmap' }],
        description: [
          {
            type: 'text',
            plain_text: 'Imported Notion database with status colors, currency budgets, and row pages.',
          },
        ],
        properties: {
          Initiative: { id: 'title', type: 'title' },
          Status: {
            id: 'st_1',
            type: 'status',
            status: {
              options: [
                { name: 'Planned', color: 'gray' },
                { name: 'In Progress', color: 'blue' },
                { name: 'Shipped', color: 'green' },
              ],
            },
          },
          Owner: { id: 'own_1', type: 'people' },
          Budget: { id: 'bud_1', type: 'number', number: { format: 'dollar' } },
          Ticket: { id: 'uid_1', type: 'unique_id', unique_id: { prefix: 'ACME' } },
          Spec: { id: 'rel_1', type: 'relation', relation: { database_id: subSpecId } },
        },
        rows: [
          {
            object: 'page',
            id: rowAlphaId,
            parent: { type: 'database_id', database_id: roadmapDbId },
            icon: { type: 'emoji', emoji: '⚡' },
            properties: {
              Initiative: {
                type: 'title',
                title: [{ type: 'text', plain_text: 'Zero-Downtime Notion Cutover' }],
              },
              Status: { type: 'status', status: { name: 'Shipped', color: 'green' } },
              Owner: { type: 'people', people: [{ name: 'Alex Morgan' }] },
              Budget: { type: 'number', number: 18500 },
              Ticket: { type: 'unique_id', unique_id: { prefix: 'ACME', number: 101 } },
              Spec: { type: 'relation', relation: [{ id: subSpecId }] },
            },
            blocks: [
              {
                id: 'b_row_alpha_1',
                type: 'heading_3',
                heading_3: {
                  rich_text: [{ type: 'text', plain_text: 'Cutover Verification Checklist' }],
                },
              },
              {
                id: 'b_row_alpha_2',
                type: 'to_do',
                to_do: {
                  checked: true,
                  rich_text: [
                    {
                      type: 'text',
                      plain_text: 'Preserve full row body blocks inside Folio Side-Peek',
                    },
                  ],
                },
              },
            ],
          },
          {
            object: 'page',
            id: rowBetaId,
            parent: { type: 'database_id', database_id: roadmapDbId },
            icon: { type: 'emoji', emoji: '🔐' },
            properties: {
              Initiative: {
                type: 'title',
                title: [{ type: 'text', plain_text: 'Encrypted Offline Vault Audit' }],
              },
              Status: { type: 'status', status: { name: 'In Progress', color: 'blue' } },
              Owner: { type: 'people', people: [{ name: 'Priya K.' }] },
              Budget: { type: 'number', number: 12000 },
              Ticket: { type: 'unique_id', unique_id: { prefix: 'ACME', number: 102 } },
            },
            blocks: [],
          },
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// 8. Multi-Workspace (50+ Workspaces) Batch Parser, Folder Grouping & Fleet
// ---------------------------------------------------------------------------

export function computeNotionWorkspaceKey(
  snapshot: Pick<NotionWorkspaceSnapshot, 'workspaceId' | 'workspaceName'>,
  fallbackIndex = 0
): string {
  const baseRaw = snapshot.workspaceId?.trim() || snapshot.workspaceName?.trim() || '';
  const norm = normalizeNotionId(baseRaw);
  if (norm) return norm;
  return `ws_${fallbackIndex + 1}`;
}

export function parseMultiNotionSnapshotsJson(
  rawJson: string,
  fallbackWorkspaceName?: string
):
  | { ok: true; snapshots: NotionWorkspaceSnapshot[] }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      error:
        'Invalid JSON file. Expected one or more Notion workspace snapshots or Notion API JSON payloads.',
    };
  }

  // Case 1: Top-level JSON array of workspace snapshots (`[ws1, ws2, ... ws50]`)
  if (Array.isArray(parsed)) {
    // Could also be a raw array of Notion pages/databases from a custom export
    const looksLikeSnapshots = parsed.some(
      (item) =>
        item &&
        typeof item === 'object' &&
        (Array.isArray((item as Record<string, unknown>).pages) ||
          Array.isArray((item as Record<string, unknown>).databases) ||
          Array.isArray((item as Record<string, unknown>).results))
    );

    if (looksLikeSnapshots) {
      const snapshots: NotionWorkspaceSnapshot[] = [];
      for (let i = 0; i < parsed.length; i += 1) {
        const sub = parseNotionSnapshotJson(JSON.stringify(parsed[i]));
        if (sub.ok) {
          if (
            sub.snapshot.workspaceName === 'Notion Workspace' &&
            fallbackWorkspaceName
          ) {
            sub.snapshot.workspaceName = `${fallbackWorkspaceName} (${i + 1})`;
          }
          snapshots.push(sub.snapshot);
        }
      }
      if (snapshots.length > 0) {
        return { ok: true, snapshots };
      }
    }

    // Raw array of Notion page/database objects
    const singleFromArray = parseNotionSnapshotJson(
      JSON.stringify({ results: parsed })
    );
    if (singleFromArray.ok) {
      if (fallbackWorkspaceName) {
        singleFromArray.snapshot.workspaceName = fallbackWorkspaceName;
      }
      return { ok: true, snapshots: [singleFromArray.snapshot] };
    }
  }

  // Case 2: Multi-workspace bundle `{ workspaces: [...] }` or `{ snapshots: [...] }`
  if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    const listCandidate = Array.isArray(rec.workspaces)
      ? rec.workspaces
      : Array.isArray(rec.snapshots)
        ? rec.snapshots
        : null;
    if (listCandidate) {
      const snapshots: NotionWorkspaceSnapshot[] = [];
      for (let i = 0; i < listCandidate.length; i += 1) {
        const sub = parseNotionSnapshotJson(JSON.stringify(listCandidate[i]));
        if (sub.ok) {
          snapshots.push(sub.snapshot);
        }
      }
      if (snapshots.length > 0) {
        return { ok: true, snapshots };
      }
    }
  }

  // Case 3: Single workspace snapshot
  const single = parseNotionSnapshotJson(rawJson);
  if (!single.ok) return single;
  if (
    fallbackWorkspaceName &&
    (single.snapshot.workspaceName === 'Notion Workspace' ||
      single.snapshot.workspaceName === 'Notion Search Export')
  ) {
    single.snapshot.workspaceName = fallbackWorkspaceName;
  }
  return { ok: true, snapshots: [single.snapshot] };
}

/**
 * Plans a faithful, collision-free import across arbitrarily many Notion workspaces (1 to 100+).
 * When `groupWorkspacesIntoFolders` is enabled (default `true` for 2+ workspaces), each Notion
 * workspace is organized under its own dedicated top-level Folio Workspace Folder Page.
 */
export function planMultiNotionWorkspacesImport(
  existingPages: Record<string, NotionPage>,
  snapshots: NotionWorkspaceSnapshot[],
  options: NotionMultiWorkspaceOptions = {},
  hlc = `${Date.now()}-0000-notion-multi`
): NotionMultiWorkspaceImportPlan {
  const conflictPolicy: NotionConflictPolicy = options.conflictPolicy ?? 'update_existing';

  if (snapshots.length === 0) {
    return {
      bundleId: 'notion_multi_empty',
      projectName: 'Notion Workspaces',
      workspaceName: 'Notion Workspaces',
      workspaceCount: 0,
      selectedWorkspaceCount: 0,
      groupedIntoFolders: false,
      workspaceSummaries: [],
      conflictPolicy,
      totalSourceItems: 0,
      createCount: 0,
      updateCount: 0,
      skippedCount: 0,
      duplicateCount: 0,
      preservedHierarchyLinks: 0,
      remappedWikiLinksCount: 0,
      databaseCount: 0,
      databaseRowCount: 0,
      databaseRowPageCount: 0,
      adaptedCount: 0,
      verifiedAttachmentsCount: 0,
      failedAttachmentsCount: 0,
      omissions: [],
      guardrailNotices: [],
      rootItems: [],
      plannedPages: [],
      verifiedAttachments: [],
    };
  }

  // Assign unique workspace keys across all snapshots (even if two workspaces share a display name)
  const seenWsKeys = new Set<string>();
  const indexedSnapshots = snapshots.map((snap, idx) => {
    let wsKey = computeNotionWorkspaceKey(snap, idx);
    if (seenWsKeys.has(wsKey)) {
      wsKey = `${wsKey}_${idx + 1}`;
    }
    seenWsKeys.add(wsKey);
    return { snap, wsKey, idx };
  });

  const selectedWsSet =
    options.selectedWorkspaceKeys !== undefined
      ? new Set(options.selectedWorkspaceKeys)
      : null;

  const groupedIntoFolders =
    options.groupWorkspacesIntoFolders !== undefined
      ? options.groupWorkspacesIntoFolders
      : snapshots.length > 1;

  // Map existing workspace folder pages by `importedSourceId` (`notion_ws:<wsKey>`)
  const existingBySourceId = new Map<string, NotionPage>();
  for (const p of Object.values(existingPages)) {
    if (!p.isTrashed && p.importedSourceId) {
      existingBySourceId.set(p.importedSourceId, p);
    }
  }

  // Track root sibling ordering across existing Folio root pages + newly created workspace folders
  const existingRoots = Object.values(existingPages)
    .filter((p) => !p.isTrashed && (p.parentId ?? null) === null)
    .sort((a, b) => (a.order < b.order ? -1 : 1));
  let rollingRootOrder: string | null =
    existingRoots.length > 0 ? existingRoots[existingRoots.length - 1].order : null;
  const nextRootOrder = (): string => {
    rollingRootOrder = generateOrderKey(rollingRootOrder, null);
    return rollingRootOrder;
  };

  // Virtual existing pages map grows as each workspace is planned so cross-workspace IDs never collide
  const rollingExistingPages: Record<string, NotionPage> = { ...existingPages };
  const claimedTargetIdsInBatch = new Set<string>();

  const workspaceSummaries: NotionMultiWorkspaceItemSummary[] = [];
  const allPlannedPages: MigrationPlannedPage[] = [];
  const allGuardrails: NotionGuardrailNotice[] = [];
  const allOmissions: MigrationOmissionItem[] = [];
  const allRootItems: NotionRootPreviewItem[] = [];

  let totalSourceItems = 0;
  let createCount = 0;
  let updateCount = 0;
  let skippedCount = 0;
  let preservedHierarchyLinks = 0;
  let remappedWikiLinksCount = 0;
  let databaseCount = 0;
  let databaseRowCount = 0;
  let databaseRowPageCount = 0;
  let selectedWorkspaceCount = 0;

  for (const { snap, wsKey } of indexedSnapshots) {
    const wsName = snap.workspaceName?.trim() || 'Notion Workspace';
    const isSelected = selectedWsSet === null ? true : selectedWsSet.has(wsKey);
    const wsFolderSourceId = `notion_ws:${wsKey}`;
    const existingWsFolder = existingBySourceId.get(wsFolderSourceId);

    const rawPageCount = (snap.pages ?? []).filter(
      (p) => p && !p.archived && !p.in_trash && p.parent?.type !== 'database_id'
    ).length;
    const rawDbCount = (snap.databases ?? []).filter(
      (d) => d && !d.archived && !d.in_trash
    ).length;
    const rawRowCount = (snap.databases ?? []).reduce(
      (sum, d) =>
        sum +
        (Array.isArray(d?.rows)
          ? d.rows.filter((r) => r && !r.archived && !r.in_trash).length
          : 0),
      0
    );

    if (!isSelected) {
      workspaceSummaries.push({
        workspaceKey: wsKey,
        workspaceId: snap.workspaceId || wsKey,
        workspaceName: wsName,
        workspaceIcon: '📓',
        pageCount: rawPageCount,
        databaseCount: rawDbCount,
        rowCount: rawRowCount,
        plannedCount: 0,
        alreadyImported: Boolean(existingWsFolder),
        selected: false,
      });
      continue;
    }

    selectedWorkspaceCount += 1;

    // Namespace any page/database IDs in `snap` ONLY if they collide with a different workspace in the same batch
    const subPlan = planNotionWorkspaceImport(
      rollingExistingPages,
      snap,
      {
        conflictPolicy,
        selectedSourceIds: snapshots.length === 1 ? options.selectedSourceIds : undefined,
        includeArchived: options.includeArchived,
      },
      hlc
    );

    // Remap colliding targetPageIds across distinct workspaces (e.g., cloned template IDs)
    const idRemap = new Map<string, string>();
    for (const pp of subPlan.plannedPages) {
      if (claimedTargetIdsInBatch.has(pp.targetPageId)) {
        const scopedId = `page_notion_${wsKey.slice(0, 8)}_${pp.targetPageId.replace(/^page_notion_/, '')}`;
        idRemap.set(pp.targetPageId, scopedId);
      }
    }

    let wsFolderPageId: string | null = null;
    let wsFolderPlannedCount = 0;

    if (groupedIntoFolders) {
      wsFolderPageId = existingWsFolder?.id ?? `page_notion_ws_${wsKey}`;
      claimedTargetIdsInBatch.add(wsFolderPageId);

      if (existingWsFolder && conflictPolicy === 'skip_existing' && subPlan.plannedPages.length === 0) {
        skippedCount += 1;
      } else {
        const wsAction: 'create' | 'update_existing' = existingWsFolder
          ? 'update_existing'
          : 'create';
        if (wsAction === 'create') createCount += 1;
        else updateCount += 1;
        wsFolderPlannedCount = 1;
        totalSourceItems += 1;

        const rootLinksMd = subPlan.rootItems.map(
          (item) => `${item.icon} [[${item.title}]]`
        );
        const hubDrafts: DraftFolioBlock[] = [
          {
            type: 'callout',
            icon: '📓',
            bgColor: 'blue',
            content: `Imported Notion workspace "${wsName}" (${rawPageCount} pages · ${rawDbCount} databases · ${rawRowCount} database rows).`,
          },
          {
            type: 'heading2',
            content: 'Workspace Directory',
          },
          ...(rootLinksMd.length > 0
            ? rootLinksMd.map((line) => ({
                type: 'bulleted_list' as const,
                content: line,
              }))
            : [
                {
                  type: 'paragraph' as const,
                  content: 'Workspace contains no top-level pages.',
                },
              ]),
        ];

        const hubOrderKeys = generateSequentialOrderKeys(hubDrafts.length);
        const hubBlocks: Record<string, NotionBlock> = {};
        hubDrafts.forEach((b, bIdx) => {
          const bId = `blk_${wsFolderPageId}_${bIdx}`;
          hubBlocks[bId] = {
            ...b,
            id: bId,
            order: hubOrderKeys[bIdx],
            hlc,
          };
        });

        const nowMs = Date.now();
        const wsFolderObj: NotionPage = {
          id: wsFolderPageId,
          importedSourceId: wsFolderSourceId,
          title: wsName,
          icon: existingWsFolder?.icon || '📓',
          cover: existingWsFolder?.cover ?? null,
          parentId: existingWsFolder?.parentId ?? null,
          pageType: 'page',
          isFavorite: existingWsFolder?.isFavorite ?? false,
          isPinnedProject: existingWsFolder?.isPinnedProject ?? false,
          isTrashed: false,
          isReadOnly: existingWsFolder?.isReadOnly ?? false,
          mcpExposed: existingWsFolder?.mcpExposed ?? false,
          mcpConsentHlc: existingWsFolder?.mcpConsentHlc,
          tags: existingWsFolder?.tags ?? ['notion-workspace', 'notion-import'],
          style: existingWsFolder?.style ?? {
            font: 'sans',
            smallText: false,
            fullWidth: false,
          },
          blocks: hubBlocks,
          order: existingWsFolder?.order ?? nextRootOrder(),
          createdAt: existingWsFolder?.createdAt ?? nowMs,
          updatedAt: nowMs,
          hlc,
        };

        const plannedHub: MigrationPlannedPage = {
          sourceId: wsFolderSourceId,
          action: wsAction,
          targetPageId: wsFolderPageId,
          parentSourceId: null,
          resolvedParentPageId: wsFolderObj.parentId,
          title: wsName,
          icon: wsFolderObj.icon,
          pageType: 'page',
          blockCount: hubDrafts.length,
          rowCount: 0,
          remappedLinks: [],
          pageObject: wsFolderObj,
        };

        allPlannedPages.push(plannedHub);
        rollingExistingPages[wsFolderPageId] = wsFolderObj;
      }
    }

    // Track sibling ordering under `wsFolderPageId` when reparenting workspace roots
    let lastWsChildOrder: string | null = null;
    const nextWsChildOrder = (): string => {
      lastWsChildOrder = generateOrderKey(lastWsChildOrder, null);
      return lastWsChildOrder;
    };

    for (const pp of subPlan.plannedPages) {
      const finalTargetId = idRemap.get(pp.targetPageId) ?? pp.targetPageId;
      const remappedParent = pp.resolvedParentPageId
        ? (idRemap.get(pp.resolvedParentPageId) ?? pp.resolvedParentPageId)
        : null;
      const finalParentId =
        remappedParent ?? (groupedIntoFolders ? wsFolderPageId : null);

      if (!remappedParent && groupedIntoFolders && wsFolderPageId) {
        preservedHierarchyLinks += 1;
      }

      const finalSourceId = idRemap.has(pp.targetPageId)
        ? `notion:${wsKey}:${pp.sourceId.replace(/^notion:/, '')}`
        : pp.sourceId;

      const updatedPageObj: NotionPage = {
        ...pp.pageObject,
        id: finalTargetId,
        importedSourceId: finalSourceId,
        parentId: finalParentId,
        sourceDatabasePageId: pp.pageObject.sourceDatabasePageId
          ? (idRemap.get(pp.pageObject.sourceDatabasePageId) ??
            pp.pageObject.sourceDatabasePageId)
          : undefined,
        order:
          !remappedParent && groupedIntoFolders && pp.action === 'create'
            ? nextWsChildOrder()
            : pp.pageObject.order,
      };

      // Remap `row.pageId` references inside databases if any row body ID was scoped
      if (updatedPageObj.database && idRemap.size > 0) {
        const nextRows: Record<string, DatabaseRow> = {};
        for (const [rk, rv] of Object.entries(updatedPageObj.database.rows)) {
          nextRows[rk] = {
            ...rv,
            pageId: rv.pageId ? (idRemap.get(rv.pageId) ?? rv.pageId) : undefined,
          };
        }
        updatedPageObj.database = {
          ...updatedPageObj.database,
          rows: nextRows,
        };
      }

      claimedTargetIdsInBatch.add(finalTargetId);
      rollingExistingPages[finalTargetId] = updatedPageObj;

      allPlannedPages.push({
        ...pp,
        sourceId: finalSourceId,
        targetPageId: finalTargetId,
        parentSourceId:
          pp.parentSourceId ?? (groupedIntoFolders ? wsFolderSourceId : null),
        resolvedParentPageId: finalParentId,
        pageObject: updatedPageObj,
      });
    }

    totalSourceItems += subPlan.totalSourceItems;
    createCount += subPlan.createCount;
    updateCount += subPlan.updateCount;
    skippedCount += subPlan.skippedCount;
    preservedHierarchyLinks += subPlan.preservedHierarchyLinks;
    remappedWikiLinksCount += subPlan.remappedWikiLinksCount;
    databaseCount += subPlan.databaseCount;
    databaseRowCount += subPlan.databaseRowCount;
    databaseRowPageCount += subPlan.databaseRowPageCount;

    for (const g of subPlan.guardrailNotices) {
      allGuardrails.push({
        ...g,
        id: `gr_${wsKey.slice(0, 8)}_${allGuardrails.length + 1}`,
        pageTitle:
          snapshots.length > 1 ? `${wsName} / ${g.pageTitle}` : g.pageTitle,
      });
    }
    allOmissions.push(...subPlan.omissions);

    if (snapshots.length === 1) {
      allRootItems.push(...subPlan.rootItems);
    } else {
      allRootItems.push({
        sourceId: wsFolderSourceId,
        normalizedId: wsKey,
        title: wsName,
        icon: '📓',
        kind: 'page',
        descendantCount: subPlan.plannedPages.length,
        rowCount: subPlan.databaseRowCount,
        alreadyImported:
          Boolean(existingWsFolder) ||
          (subPlan.rootItems.length > 0 &&
            subPlan.rootItems.every((r) => r.alreadyImported)),
      });
    }

    workspaceSummaries.push({
      workspaceKey: wsKey,
      workspaceId: snap.workspaceId || wsKey,
      workspaceName: wsName,
      workspaceIcon: '📓',
      pageCount: rawPageCount,
      databaseCount: rawDbCount,
      rowCount: rawRowCount,
      plannedCount: subPlan.plannedPages.length + wsFolderPlannedCount,
      alreadyImported:
        Boolean(existingWsFolder) ||
        (subPlan.rootItems.length > 0 &&
          subPlan.rootItems.every((r) => r.alreadyImported)),
      selected: true,
    });
  }

  const label =
    selectedWorkspaceCount === 1
      ? workspaceSummaries.find((w) => w.selected)?.workspaceName || 'Notion Workspace'
      : `${selectedWorkspaceCount} Notion Workspaces`;

  return {
    bundleId: `notion_multi_${snapshots.length}`,
    projectName: label,
    workspaceName: label,
    workspaceCount: snapshots.length,
    selectedWorkspaceCount,
    groupedIntoFolders,
    workspaceSummaries,
    conflictPolicy,
    totalSourceItems,
    createCount,
    updateCount,
    skippedCount,
    duplicateCount: 0,
    preservedHierarchyLinks,
    remappedWikiLinksCount,
    databaseCount,
    databaseRowCount,
    databaseRowPageCount,
    adaptedCount: allGuardrails.length,
    verifiedAttachmentsCount: 0,
    failedAttachmentsCount: 0,
    omissions: allOmissions,
    guardrailNotices: allGuardrails,
    rootItems: allRootItems,
    plannedPages: allPlannedPages,
    verifiedAttachments: [],
  };
}

const SAMPLE_WORKSPACE_DOMAINS = [
  { dept: 'Platform Engineering', icon: '⚙️' },
  { dept: 'Product Strategy', icon: '🧭' },
  { dept: 'Design Systems', icon: '🎨' },
  { dept: 'Security & Trust', icon: '🛡️' },
  { dept: 'Data & Analytics', icon: '📊' },
  { dept: 'Customer Reliability', icon: '⚡' },
  { dept: 'Mobile & Edge', icon: '📱' },
  { dept: 'Developer Experience', icon: '🧰' },
  { dept: 'Revenue Operations', icon: '📈' },
  { dept: 'Research Lab', icon: '🔬' },
];

/**
 * Generates a deterministic fleet of `count` distinct Notion workspaces (default 50)
 * with nested pages, H1–H3 sections, and structured databases for full-scale batch import testing.
 */
export function buildSampleNotionWorkspaceFleet(
  count = 50
): NotionWorkspaceSnapshot[] {
  const safeCount = Math.max(1, Math.min(count, 200));
  const snapshots: NotionWorkspaceSnapshot[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const num = i + 1;
    const hexIdx = num.toString(16).padStart(4, '0');
    const domain = SAMPLE_WORKSPACE_DOMAINS[i % SAMPLE_WORKSPACE_DOMAINS.length];
    const wsId = `${hexIdx}0000-1111-2222-3333-${hexIdx.repeat(3)}`;
    const hubId = `${hexIdx}aaaa-1111-2222-3333-${hexIdx.repeat(3)}`;
    const specId = `${hexIdx}bbbb-1111-2222-3333-${hexIdx.repeat(3)}`;
    const dbId = `${hexIdx}cccc-1111-2222-3333-${hexIdx.repeat(3)}`;
    const row1Id = `${hexIdx}dddd-1111-2222-3333-${hexIdx.repeat(3)}`;

    snapshots.push({
      version: 'notion-snapshot-v1',
      workspaceName: `Workspace ${String(num).padStart(2, '0')} · ${domain.dept}`,
      workspaceId: wsId,
      exportedAt: '2026-11-24T17:00:00.000Z',
      pages: [
        {
          object: 'page',
          id: hubId,
          parent: { type: 'workspace', workspace: true },
          icon: { type: 'emoji', emoji: domain.icon },
          properties: {
            title: {
              type: 'title',
              title: [{ type: 'text', plain_text: `${domain.dept} Home (#${num})` }],
            },
          },
          blocks: [
            {
              id: `b_${hexIdx}_h1`,
              type: 'heading_1',
              heading_1: {
                rich_text: [{ type: 'text', plain_text: 'Charter & Architecture' }],
              },
            },
            {
              id: `b_${hexIdx}_p1`,
              type: 'paragraph',
              paragraph: {
                rich_text: [
                  {
                    type: 'text',
                    plain_text: `Canonical runbooks and roadmap for ${domain.dept} (Workspace #${num}). Linked spec: `,
                  },
                  {
                    type: 'mention',
                    plain_text: `${domain.dept} Operations Spec`,
                    mention: { type: 'page', page: { id: specId } },
                  },
                ],
              },
            },
            {
              id: `b_${hexIdx}_h2`,
              type: 'heading_2',
              heading_2: {
                rich_text: [{ type: 'text', plain_text: 'Quarterly Milestones' }],
              },
            },
            {
              id: dbId,
              type: 'child_database',
              child_database: { title: `${domain.dept} Tracker` },
            },
          ],
        },
        {
          object: 'page',
          id: specId,
          parent: { type: 'page_id', page_id: hubId },
          icon: { type: 'emoji', emoji: '📄' },
          properties: {
            title: {
              type: 'title',
              title: [{ type: 'text', plain_text: `${domain.dept} Operations Spec (#${num})` }],
            },
          },
          blocks: [
            {
              id: `b_${hexIdx}_sh2`,
              type: 'heading_2',
              heading_2: {
                rich_text: [{ type: 'text', plain_text: 'Verification Checklist' }],
              },
            },
            {
              id: `b_${hexIdx}_todo`,
              type: 'to_do',
              to_do: {
                checked: true,
                rich_text: [
                  {
                    type: 'text',
                    plain_text: `Verified faithful Notion import for workspace #${num}`,
                  },
                ],
              },
            },
          ],
        },
      ],
      databases: [
        {
          object: 'database',
          id: dbId,
          parent: { type: 'page_id', page_id: hubId },
          icon: { type: 'emoji', emoji: '🗃️' },
          title: [{ type: 'text', plain_text: `${domain.dept} Tracker (#${num})` }],
          properties: {
            Deliverable: { id: 'title', type: 'title' },
            Status: {
              id: 'st',
              type: 'status',
              status: {
                options: [
                  { name: 'Active', color: 'blue' },
                  { name: 'Done', color: 'green' },
                ],
              },
            },
          },
          rows: [
            {
              object: 'page',
              id: row1Id,
              parent: { type: 'database_id', database_id: dbId },
              properties: {
                Deliverable: {
                  type: 'title',
                  title: [{ type: 'text', plain_text: `Cutover Workspace #${num}` }],
                },
                Status: { type: 'status', status: { name: 'Done', color: 'green' } },
              },
              blocks: [],
            },
          ],
        },
      ],
    });
  }

  return snapshots;
}
