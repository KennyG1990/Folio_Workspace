import type {
  DatabaseProperty,
  DatabaseRow,
  NotionBlock,
  NotionDatabase,
  NotionPage,
  PropertyValue,
} from '../types/notion';
import { generateSequentialOrderKeys, getOrderedBlocks, getOrderedRows } from './crdt';
import { markdownToBlocks } from './markdown';

// ============================================================================
// 1. Safe Database Formula & Rollup Engine (ZERO eval / ZERO Function)
// ============================================================================

type FormulaVal = string | number | boolean;

const FORBIDDEN_FORMULA_TOKENS = /\b(__proto__|constructor|prototype|window|globalThis|process|eval|Function)\b/;

interface Token {
  kind: 'number' | 'string' | 'ident' | 'op' | 'paren' | 'comma';
  value: string;
}

function tokenizeFormula(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let str = '';
      i += 1;
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          str += expr[i + 1];
          i += 2;
        } else {
          str += expr[i];
          i += 1;
        }
      }
      i += 1; // closing quote
      tokens.push({ kind: 'string', value: str });
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i];
        i += 1;
      }
      tokens.push({ kind: 'number', value: num });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        ident += expr[i];
        i += 1;
      }
      tokens.push({ kind: 'ident', value: ident });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=') {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/><'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'paren', value: ch });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unsupported character in formula: ${ch}`);
  }
  return tokens;
}

/**
 * Pure recursive-descent database formula evaluator (Formula 2.0 compatible, zero eval/Function).
 * Supports: prop("Name"), if(cond, a, b), and(...), or(...), not(x), empty(x),
 * round(n, digits), ceil(n), floor(n), abs(n), min(...), max(...),
 * dateBetween(d1, d2, unit), dateAdd(d, n, unit), formatDate(d, fmt), daysUntil(date), now(), today(),
 * contains(s, sub), upper(s), lower(s), replace(s, pat, rep), trim(s), concat(...), len(s),
 * count(x), join(x, sep), includes(x, item), progress(done, total),
 * arithmetic (+ - * /), comparisons (== != > < >= <=).
 */
export function evaluateDatabaseFormula(
  expression: string,
  row: DatabaseRow,
  properties: DatabaseProperty[],
  nowMs = Date.now()
): string {
  const trimmed = expression.trim();
  if (!trimmed) return '—';
  if (trimmed.length > 600 || FORBIDDEN_FORMULA_TOKENS.test(trimmed)) {
    return '#BLOCKED';
  }

  const propByName = new Map<string, DatabaseProperty>();
  for (const p of properties) {
    propByName.set(p.name.toLowerCase(), p);
    propByName.set(p.id.toLowerCase(), p);
  }

  const toIsoDateStr = (ms: number): string => {
    if (!Number.isFinite(ms)) return '';
    return new Date(ms).toISOString().slice(0, 10);
  };

  const parseDateMs = (val: FormulaVal | undefined): number | null => {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    const s = String(val ?? '').trim();
    if (!s) return null;
    const parsed = Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
    return Number.isNaN(parsed) ? null : parsed;
  };

  try {
    const tokens = tokenizeFormula(trimmed);
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    const parseComparison = (): FormulaVal => {
      let left = parseAdditive();
      while (
        peek()?.kind === 'op' &&
        ['==', '!=', '>', '<', '>=', '<='].includes(peek()!.value)
      ) {
        const op = consume().value;
        const right = parseAdditive();
        if (op === '==') left = left == right;
        else if (op === '!=') left = left != right;
        else if (op === '>') left = Number(left) > Number(right);
        else if (op === '<') left = Number(left) < Number(right);
        else if (op === '>=') left = Number(left) >= Number(right);
        else if (op === '<=') left = Number(left) <= Number(right);
      }
      return left;
    };

    const parseAdditive = (): FormulaVal => {
      let left = parseMultiplicative();
      while (peek()?.kind === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
        const op = consume().value;
        const right = parseMultiplicative();
        if (op === '+') {
          if (typeof left === 'string' || typeof right === 'string') {
            left = `${left}${right}`;
          } else {
            left = Number(left) + Number(right);
          }
        } else {
          left = Number(left) - Number(right);
        }
      }
      return left;
    };

    const parseMultiplicative = (): FormulaVal => {
      let left = parsePrimary();
      while (peek()?.kind === 'op' && (peek()!.value === '*' || peek()!.value === '/')) {
        const op = consume().value;
        const right = parsePrimary();
        if (op === '*') {
          left = Number(left) * Number(right);
        } else {
          const denom = Number(right);
          left = denom === 0 ? 0 : Number(left) / denom;
        }
      }
      return left;
    };

    const parsePrimary = (): FormulaVal => {
      const tok = peek();
      if (!tok) return '';

      if (tok.kind === 'op' && tok.value === '-') {
        consume();
        return -Number(parsePrimary());
      }
      if (tok.kind === 'number') {
        consume();
        return Number(tok.value);
      }
      if (tok.kind === 'string') {
        consume();
        return tok.value;
      }
      if (tok.kind === 'paren' && tok.value === '(') {
        consume();
        const val = parseComparison();
        if (peek()?.kind === 'paren' && peek()?.value === ')') consume();
        return val;
      }
      if (tok.kind === 'ident') {
        consume();
        const fn = tok.value.toLowerCase();
        if (fn === 'true') return true;
        if (fn === 'false') return false;

        if (peek()?.kind === 'paren' && peek()?.value === '(') {
          consume();
          const args: FormulaVal[] = [];
          while (peek() && !(peek()!.kind === 'paren' && peek()!.value === ')')) {
            args.push(parseComparison());
            if (peek()?.kind === 'comma') consume();
          }
          if (peek()?.kind === 'paren' && peek()?.value === ')') consume();

          if (fn === 'prop') {
            const name = String(args[0] ?? '').toLowerCase();
            const found = propByName.get(name);
            if (!found) return '';
            if (found.type === 'created_time' && !row.properties[found.id] && row.createdAt) {
              return toIsoDateStr(row.createdAt);
            }
            if (found.type === 'last_edited_time' && !row.properties[found.id] && row.updatedAt) {
              return toIsoDateStr(row.updatedAt);
            }
            const raw = row.properties[found.id];
            if (Array.isArray(raw)) return raw.join(', ');
            return raw ?? '';
          }
          if (fn === 'if' || fn === 'ifs') {
            return Boolean(args[0]) ? (args[1] ?? '') : (args[2] ?? '');
          }
          if (fn === 'and') {
            return args.every((a) => Boolean(a));
          }
          if (fn === 'or') {
            return args.some((a) => Boolean(a));
          }
          if (fn === 'not') {
            return !Boolean(args[0]);
          }
          if (fn === 'empty') {
            const v = args[0];
            if (v === undefined || v === null || v === false) return true;
            return String(v).trim().length === 0;
          }
          if (fn === 'round') {
            const n = Number(args[0] ?? 0);
            const digits = Number(args[1] ?? 0);
            const factor = Math.pow(10, Math.max(0, Math.min(4, digits)));
            return Math.round(n * factor) / factor;
          }
          if (fn === 'ceil') {
            return Math.ceil(Number(args[0] ?? 0));
          }
          if (fn === 'floor') {
            return Math.floor(Number(args[0] ?? 0));
          }
          if (fn === 'abs') {
            return Math.abs(Number(args[0] ?? 0));
          }
          if (fn === 'min') {
            const nums = args.map((a) => Number(a)).filter((n) => Number.isFinite(n));
            return nums.length > 0 ? Math.min(...nums) : 0;
          }
          if (fn === 'max') {
            const nums = args.map((a) => Number(a)).filter((n) => Number.isFinite(n));
            return nums.length > 0 ? Math.max(...nums) : 0;
          }
          if (fn === 'now' || fn === 'today') {
            return toIsoDateStr(nowMs);
          }
          if (fn === 'daysuntil') {
            const parsed = parseDateMs(args[0]);
            if (parsed === null) return String(args[0] ?? '').trim() ? 'Invalid date' : 'No date';
            const diffDays = Math.ceil((parsed - nowMs) / (1000 * 60 * 60 * 24));
            if (diffDays === 0) return 'Due today';
            return diffDays > 0 ? `in ${diffDays}d` : `${Math.abs(diffDays)}d overdue`;
          }
          if (fn === 'datebetween') {
            const d1 = parseDateMs(args[0]);
            const d2 = parseDateMs(args[1]);
            const unit = String(args[2] ?? 'days').toLowerCase();
            if (d1 === null || d2 === null) return 0;
            const diffMs = d1 - d2;
            if (unit.startsWith('hour')) return Math.trunc(diffMs / (1000 * 60 * 60));
            if (unit.startsWith('week')) return Math.trunc(diffMs / (1000 * 60 * 60 * 24 * 7));
            if (unit.startsWith('month')) return Math.trunc(diffMs / (1000 * 60 * 60 * 24 * 30));
            if (unit.startsWith('year')) return Math.trunc(diffMs / (1000 * 60 * 60 * 24 * 365));
            return Math.trunc(diffMs / (1000 * 60 * 60 * 24));
          }
          if (fn === 'dateadd' || fn === 'datesubtract') {
            const baseMs = parseDateMs(args[0]);
            const deltaRaw = Number(args[1] ?? 0);
            const delta = fn === 'datesubtract' ? -deltaRaw : deltaRaw;
            const unit = String(args[2] ?? 'days').toLowerCase();
            if (baseMs === null || !Number.isFinite(delta)) return '';
            const dt = new Date(baseMs);
            if (unit.startsWith('year')) dt.setUTCFullYear(dt.getUTCFullYear() + delta);
            else if (unit.startsWith('month')) dt.setUTCMonth(dt.getUTCMonth() + delta);
            else if (unit.startsWith('week')) dt.setUTCDate(dt.getUTCDate() + delta * 7);
            else if (unit.startsWith('hour')) dt.setUTCHours(dt.getUTCHours() + delta);
            else dt.setUTCDate(dt.getUTCDate() + delta);
            return dt.toISOString().slice(0, 10);
          }
          if (fn === 'formatdate') {
            const ms = parseDateMs(args[0]);
            if (ms === null) return '';
            const fmt = String(args[1] ?? 'YYYY-MM-DD');
            const dt = new Date(ms);
            const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            const yyyy = String(dt.getUTCFullYear());
            const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
            const dd = String(dt.getUTCDate()).padStart(2, '0');
            const mmm = monthsShort[dt.getUTCMonth()];
            return fmt
              .replace(/YYYY/g, yyyy)
              .replace(/MMM/g, mmm)
              .replace(/MM/g, mm)
              .replace(/DD/g, dd);
          }
          if (fn === 'progress') {
            const done = Number(args[0] ?? 0);
            const total = Math.max(1, Number(args[1] ?? 100));
            const pct = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
            const filled = Math.round(pct / 20);
            return `${'█'.repeat(filled)}${'░'.repeat(5 - filled)} ${pct}%`;
          }
          if (fn === 'concat') {
            return args.map((a) => String(a ?? '')).join('');
          }
          if (fn === 'len' || fn === 'length') {
            return String(args[0] ?? '').length;
          }
          if (fn === 'contains') {
            return String(args[0] ?? '')
              .toLowerCase()
              .includes(String(args[1] ?? '').toLowerCase());
          }
          if (fn === 'upper') {
            return String(args[0] ?? '').toUpperCase();
          }
          if (fn === 'lower') {
            return String(args[0] ?? '').toLowerCase();
          }
          if (fn === 'trim') {
            return String(args[0] ?? '').trim();
          }
          if (fn === 'replace') {
            const src = String(args[0] ?? '');
            const needle = String(args[1] ?? '');
            const rep = String(args[2] ?? '');
            return needle ? src.split(needle).join(rep) : src;
          }
          if (fn === 'count') {
            const rawStr = String(args[0] ?? '').trim();
            if (!rawStr) return 0;
            return rawStr.split(',').map((s) => s.trim()).filter(Boolean).length;
          }
          if (fn === 'join') {
            const rawStr = String(args[0] ?? '').trim();
            const sep = String(args[1] ?? ', ');
            if (!rawStr) return '';
            return rawStr.split(',').map((s) => s.trim()).filter(Boolean).join(sep);
          }
          if (fn === 'includes') {
            const rawStr = String(args[0] ?? '').trim();
            const needle = String(args[1] ?? '').trim().toLowerCase();
            if (!rawStr || !needle) return false;
            return rawStr
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .includes(needle);
          }
          return '#UNKNOWN_FN';
        }
        return '';
      }
      return '';
    };

    const result = parseComparison();
    if (typeof result === 'boolean') return result ? 'Yes' : 'No';
    if (typeof result === 'number') {
      return Number.isFinite(result) ? String(Math.round(result * 100) / 100) : '0';
    }
    return String(result);
  } catch {
    return '#ERROR';
  }
}

export interface DatabaseRollupSummary {
  totalRows: number;
  completedCount: number;
  completionPercent: number;
  numericSums: Array<{ propId: string; propName: string; sum: number; avg: number }>;
}

export function computeDatabaseRollups(database: NotionDatabase): DatabaseRollupSummary {
  const rows = getOrderedRows(database);
  const checkboxProp = database.properties.find((p) => p.type === 'checkbox');
  const statusProp = database.properties.find((p) => p.type === 'status');

  let completedCount = 0;
  for (const r of rows) {
    const isChecked = checkboxProp ? Boolean(r.properties[checkboxProp.id]) : false;
    const isShipped =
      statusProp &&
      ['shipped', 'done', 'completed', 'verified'].includes(
        String(r.properties[statusProp.id] ?? '').toLowerCase()
      );
    if (isChecked || isShipped) completedCount += 1;
  }

  const numericSums = database.properties
    .filter((p) => p.type === 'number')
    .map((p) => {
      const vals = rows
        .map((r) => Number(r.properties[p.id]))
        .filter((n) => Number.isFinite(n));
      const sum = vals.reduce((acc, n) => acc + n, 0);
      return {
        propId: p.id,
        propName: p.name,
        sum: Math.round(sum * 100) / 100,
        avg: vals.length > 0 ? Math.round((sum / vals.length) * 100) / 100 : 0,
      };
    });

  return {
    totalRows: rows.length,
    completedCount,
    completionPercent: rows.length > 0 ? Math.round((completedCount / rows.length) * 100) : 0,
    numericSums,
  };
}

// ============================================================================
// 2. One-Click Notion & Obsidian Importer (Markdown + CSV -> E2EE Pages/DBs)
// ============================================================================

export function stripNotionUuidFromTitle(rawFileName: string): string {
  const withoutExt = rawFileName.replace(/\.(md|markdown|csv|txt)$/i, '');
  // Notion exports append a space + 32 hex chars to every page/csv filename
  const cleaned = withoutExt.replace(/\s+[0-9a-f]{32}$/i, '').trim();
  return cleaned || 'Imported Page';
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const normalized = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }
  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c.length > 0)) {
    rows.push(currentRow);
  }
  return rows;
}

export function parseCsvToDatabase(
  title: string,
  csvText: string,
  hlc: string
): NotionDatabase {
  const matrix = parseCsvRows(csvText);
  const headers = matrix[0] ?? ['Name'];
  const dataRows = matrix.slice(1);

  const properties: DatabaseProperty[] = headers.map((header, idx) => {
    const colVals = dataRows.map((r) => r[idx] ?? '').filter(Boolean);
    const id = `prop_imp_${idx}`;
    if (idx === 0) {
      return { id, name: header || 'Name', type: 'title', width: 240 };
    }
    const allBool =
      colVals.length > 0 &&
      colVals.every((v) => ['true', 'false', 'yes', 'no'].includes(v.toLowerCase()));
    if (allBool) {
      return { id, name: header, type: 'checkbox', width: 90 };
    }
    const allNum = colVals.length > 0 && colVals.every((v) => !Number.isNaN(Number(v)));
    if (allNum) {
      return { id, name: header, type: 'number', width: 110 };
    }
    const allDate = colVals.length > 0 && colVals.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v));
    if (allDate) {
      return { id, name: header, type: 'date', width: 125 };
    }
    const unique = Array.from(new Set(colVals));
    if (unique.length > 0 && unique.length <= 8 && dataRows.length >= 2) {
      const isStatus = /status|state|stage/i.test(header);
      return {
        id,
        name: header,
        type: isStatus ? 'status' : 'select',
        options: unique,
        width: 130,
      };
    }
    return { id, name: header, type: 'person', width: 150 };
  });

  const orderKeys = generateSequentialOrderKeys(dataRows.length);
  const rows: Record<string, DatabaseRow> = {};

  dataRows.forEach((rawRow, rIdx) => {
    const rowId = `imp_row_${Date.now().toString(36)}_${rIdx}`;
    const propsMap: Record<string, PropertyValue> = {};
    properties.forEach((prop, cIdx) => {
      const cell = rawRow[cIdx] ?? '';
      if (prop.type === 'checkbox') {
        propsMap[prop.id] = ['true', 'yes', '1'].includes(cell.toLowerCase());
      } else if (prop.type === 'number') {
        propsMap[prop.id] = Number(cell) || 0;
      } else {
        propsMap[prop.id] = cell;
      }
    });
    rows[rowId] = {
      id: rowId,
      order: orderKeys[rIdx],
      hlc,
      properties: propsMap,
    };
  });

  const statusProp = properties.find((p) => p.type === 'status' || p.type === 'select');

  return {
    id: `db_imp_${Date.now().toString(36)}`,
    title,
    icon: '🗂️',
    description: `Imported ${dataRows.length} rows from CSV`,
    defaultView: 'table',
    groupByPropertyId: statusProp?.id ?? properties[0].id,
    properties,
    rows,
    hlc,
  };
}

export interface ImportedPagePayload {
  title: string;
  icon: string;
  pageType: 'page' | 'database';
  tags: string[];
  blocks: Array<Omit<NotionBlock, 'id' | 'order' | 'hlc'>>;
  database?: NotionDatabase;
}

/**
 * Parses a Notion or Obsidian Markdown (.md) or CSV (.csv) file into a Folio page/database payload.
 * Supports Obsidian YAML frontmatter tags, Obsidian `> [!note]` callouts, and Notion UUID filename stripping.
 */
export function parseImportedDocument(
  fileName: string,
  rawContent: string,
  hlc: string
): ImportedPagePayload {
  const title = stripNotionUuidFromTitle(fileName);
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.csv')) {
    const database = parseCsvToDatabase(title, rawContent, hlc);
    return {
      title,
      icon: '🗂️',
      pageType: 'database',
      tags: ['imported', 'csv'],
      blocks: [
        {
          type: 'callout',
          icon: '📥',
          content: `Imported ${Object.keys(database.rows).length} rows from ${fileName} into your E2EE workspace.`,
        },
      ],
      database,
    };
  }

  let body = rawContent.replace(/\r\n/g, '\n');
  const tags: string[] = [];

  // Extract Obsidian YAML frontmatter (--- ... ---)
  const fmMatch = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    const fm = fmMatch[1];
    const inlineTags = fm.match(/tags:\s*\[([^\]]+)\]/i);
    if (inlineTags) {
      inlineTags[1]
        .split(',')
        .map((t) => t.trim().replace(/^['"#]|['"]$/g, ''))
        .filter(Boolean)
        .forEach((t) => tags.push(t));
    }
    const listTags = fm.matchAll(/^\s*-\s*#?([a-zA-Z0-9_-]+)\s*$/gm);
    for (const m of listTags) {
      if (m[1]) tags.push(m[1]);
    }
    body = body.slice(fmMatch[0].length);
  }

  // Convert Obsidian callouts `> [!warning] Text` into Folio callout Markdown `!warning Text`
  body = body.replace(/^>\s*\[!([a-zA-Z]+)\]\s*(.*)$/gm, (_m, kind, rest) => {
    const icon =
      kind.toLowerCase() === 'warning' || kind.toLowerCase() === 'danger'
        ? '⚠️'
        : kind.toLowerCase() === 'tip'
          ? '💡'
          : '📌';
    return `> ${icon} ${rest || kind}`;
  });

  // Extract leading H1 if it matches or replaces title
  let resolvedTitle = title;
  const h1Match = body.match(/^#\s+(.+)\n+/);
  if (h1Match && (title === 'Imported Page' || title.toLowerCase() === 'untitled')) {
    resolvedTitle = h1Match[1].trim();
    body = body.slice(h1Match[0].length);
  }

  const parsedBlocks = markdownToBlocks(body, () => hlc).map(
    ({ id: _id, order: _order, hlc: _hlc, ...rest }) => rest
  );

  return {
    title: resolvedTitle,
    icon: lowerName.includes('obsidian') ? '🧠' : '📄',
    pageType: 'page',
    tags: Array.from(new Set(tags)),
    blocks: parsedBlocks.length > 0 ? parsedBlocks : [{ type: 'paragraph', content: '' }],
  };
}

// ============================================================================
// 3. Workspace Knowledge Graph & Unlinked Mentions Detector
// ============================================================================

export interface WorkspaceGraphNode {
  id: string;
  label: string;
  icon: string;
  kind: 'page' | 'database' | 'tag';
  linkCount: number;
  isOrphan: boolean;
  unlinkedMentionCount: number;
  outboundUnlinkedCount: number;
  inboundUnlinkedCount: number;
}

export interface WorkspaceGraphEdge {
  source: string;
  target: string;
  relation: 'wikilink' | 'parent' | 'tag' | 'unlinked_mention';
}

export interface UnlinkedMention {
  sourcePageId: string;
  sourcePageTitle: string;
  blockId: string;
  targetPageId: string;
  targetPageTitle: string;
  matchedTerm: string;
  matchKind: 'exact_title' | 'title_term';
  snippet: string;
}

export interface WorkspaceKnowledgeGraph {
  nodes: WorkspaceGraphNode[];
  edges: WorkspaceGraphEdge[];
  orphanPages: WorkspaceGraphNode[];
  flaggedPages: WorkspaceGraphNode[];
  unlinkedMentions: UnlinkedMention[];
}

const UNLINKED_TERM_STOPWORDS = new Set([
  'about', 'after', 'agenda', 'board', 'check', 'daily', 'document', 'draft',
  'first', 'folio', 'general', 'guide', 'handbook', 'home', 'index', 'items',
  'local', 'meeting', 'meetings', 'notes', 'overview', 'page', 'pages',
  'personal', 'plan', 'project', 'quick', 'readme', 'review', 'sheet',
  'start', 'summary', 'sync', 'system', 'systems', 'table', 'tasks', 'team',
  'template', 'untitled', 'update', 'weekly', 'welcome', 'work', 'workspace',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Masks existing [[wiki-links]], inline `code`, fenced ```code```, and http(s) URLs
 * with same-length spaces so index offsets remain 1:1 with the original text.
 */
function maskNonLinkableSpans(content: string): string {
  return content.replace(
    /```[\s\S]*?```|`[^`\n]+`|\[\[[^\]]+\]\]|https?:\/\/\S+/g,
    (match) => ' '.repeat(match.length)
  );
}

/**
 * Extracts ordered match candidates from a page title:
 * 1. Exact full title (`exact_title`)
 * 2. Meaningful sub-phrases separated by `:`, `—`, `–`, `-`, `/`, `|` (`title_term`)
 * 3. Meaningful 2-word combinations or distinctive words (`title_term`)
 */
export function extractTitleMatchCandidates(
  title: string
): Array<{ term: string; kind: 'exact_title' | 'title_term' }> {
  const cleaned = title.trim();
  if (cleaned.length < 4) return [];

  const seen = new Set<string>();
  const out: Array<{ term: string; kind: 'exact_title' | 'title_term' }> = [];

  const pushCandidate = (raw: string, kind: 'exact_title' | 'title_term') => {
    const t = raw.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (t.length < 4) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    if (kind === 'title_term') {
      const words = key.split(/\s+/).filter(Boolean);
      if (words.length === 1) {
        // Single-word sub-terms must be specific (length >= 6 and not a generic stopword)
        if (t.length < 6 || UNLINKED_TERM_STOPWORDS.has(key)) return;
      } else {
        // Multi-word sub-terms must contain at least one non-stopword token
        const hasSpecificWord = words.some(
          (w) => w.length >= 3 && !UNLINKED_TERM_STOPWORDS.has(w)
        );
        if (!hasSpecificWord) return;
      }
    }
    seen.add(key);
    out.push({ term: t, kind });
  };

  pushCandidate(cleaned, 'exact_title');

  // Split around common title separators (e.g., "Engineering RFC: CRDT Sync" -> "CRDT Sync", "Engineering RFC")
  const segments = cleaned.split(/\s*[:—–\-/|]\s*/).filter(Boolean);
  if (segments.length > 1) {
    for (const seg of segments) {
      pushCandidate(seg, 'title_term');
    }
  }

  // Extract trailing/adjacent 2-word meaningful phrases (e.g., "Personal Security Vault" -> "Security Vault")
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length >= 3) {
    for (let i = 0; i <= tokens.length - 2; i++) {
      const pair = `${tokens[i]} ${tokens[i + 1]}`;
      pushCandidate(pair, 'title_term');
    }
  }

  // Sort exact_title first, then longer terms first so the most specific match wins
  return out.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'exact_title' ? -1 : 1;
    return b.term.length - a.term.length;
  });
}

export function findUnlinkedTermMatch(
  content: string,
  candidateTerm: string
): { index: number; matchedText: string } | null {
  const term = candidateTerm.trim();
  if (!content || term.length < 4) return null;
  const masked = maskNonLinkableSpans(content);
  const regex = new RegExp(`(?<![\\w\\[])(${escapeRegExp(term)})(?![\\w\\]])`, 'i');
  const match = regex.exec(masked);
  if (!match || match.index === undefined) return null;
  return {
    index: match.index,
    matchedText: content.slice(match.index, match.index + match[0].length),
  };
}

/**
 * Safely wraps the first unlinked occurrence of `matchedTerm` (outside existing [[...]],
 * inline/fenced code, or URLs) into a canonical `[[Target Page Title]]` wiki-link.
 */
export function autoLinkTermInText(
  content: string,
  matchedTerm: string,
  targetTitle: string
): string {
  const trimmedTarget = targetTitle.trim();
  if (!content || !trimmedTarget) return content;

  // Prefer replacing the exact target title if present unlinked; otherwise replace matchedTerm
  const primary = findUnlinkedTermMatch(content, trimmedTarget);
  const fallback =
    !primary && matchedTerm.trim() && matchedTerm.trim().toLowerCase() !== trimmedTarget.toLowerCase()
      ? findUnlinkedTermMatch(content, matchedTerm)
      : null;

  const hit = primary ?? fallback;
  if (!hit) return content;

  return (
    content.slice(0, hit.index) +
    `[[${trimmedTarget}]]` +
    content.slice(hit.index + hit.matchedText.length)
  );
}

export function buildWorkspaceKnowledgeGraph(
  pages: Record<string, NotionPage>
): WorkspaceKnowledgeGraph {
  const livePages = Object.values(pages).filter((p) => !p.isTrashed);
  const titleToPage = new Map<string, NotionPage>();
  const pageCandidates = new Map<string, Array<{ term: string; kind: 'exact_title' | 'title_term' }>>();

  for (const p of livePages) {
    if (p.title.trim().length >= 3) {
      titleToPage.set(p.title.trim().toLowerCase(), p);
    }
    pageCandidates.set(p.id, extractTitleMatchCandidates(p.title));
  }

  const edges: WorkspaceGraphEdge[] = [];
  const edgeKeys = new Set<string>();
  const degree = new Map<string, number>();
  const tagNodes = new Map<string, WorkspaceGraphNode>();
  const unlinkedMentions: UnlinkedMention[] = [];
  const outboundUnlinked = new Map<string, number>();
  const inboundUnlinked = new Map<string, number>();

  const addEdge = (source: string, target: string, relation: WorkspaceGraphEdge['relation']) => {
    if (source === target) return;
    const key = `${source}->${target}:${relation}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ source, target, relation });
    // Unlinked mentions are discovery indicators, not real links — do not hide orphan status
    if (relation !== 'unlinked_mention') {
      degree.set(source, (degree.get(source) ?? 0) + 1);
      degree.set(target, (degree.get(target) ?? 0) + 1);
    }
  };

  for (const page of livePages) {
    if (page.parentId && pages[page.parentId] && !pages[page.parentId].isTrashed) {
      addEdge(page.parentId, page.id, 'parent');
    }

    const blocks = getOrderedBlocks(page);
    const pageTags = new Set<string>(page.tags ?? []);
    const directWikiTargets = new Set<string>();

    // First pass: detect explicit [[Wiki-Links]] and #tags
    for (const blk of blocks) {
      const content = blk.content || '';
      const wikiMatches = content.matchAll(/\[\[([^\]]+)\]\]/g);
      for (const m of wikiMatches) {
        const rawRef = m[1].split('|')[0].trim().toLowerCase();
        const target = titleToPage.get(rawRef);
        if (target) {
          addEdge(page.id, target.id, 'wikilink');
          directWikiTargets.add(target.id);
        }
      }

      const tagMatches = content.matchAll(/(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]{1,24})/g);
      for (const m of tagMatches) {
        pageTags.add(m[1].toLowerCase());
      }
    }

    // Second pass: detect Unlinked Mentions (exact titles + distinctive title terms)
    for (const blk of blocks) {
      if (blk.type === 'code') continue;
      const content = blk.content || '';
      if (!content.trim()) continue;

      for (const candidate of livePages) {
        if (candidate.id === page.id) continue;
        const candidates = pageCandidates.get(candidate.id) ?? [];
        for (const item of candidates) {
          const hit = findUnlinkedTermMatch(content, item.term);
          if (!hit) continue;

          const alreadyExists = unlinkedMentions.some(
            (u) => u.sourcePageId === page.id && u.blockId === blk.id && u.targetPageId === candidate.id
          );
          if (!alreadyExists && unlinkedMentions.length < 40) {
            const snippetStart = Math.max(0, hit.index - 36);
            const snippetEnd = Math.min(content.length, hit.index + hit.matchedText.length + 72);
            const prefix = snippetStart > 0 ? '…' : '';
            const suffix = snippetEnd < content.length ? '…' : '';
            unlinkedMentions.push({
              sourcePageId: page.id,
              sourcePageTitle: page.title,
              blockId: blk.id,
              targetPageId: candidate.id,
              targetPageTitle: candidate.title,
              matchedTerm: hit.matchedText,
              matchKind: item.kind,
              snippet: `${prefix}${content.slice(snippetStart, snippetEnd)}${suffix}`,
            });
            outboundUnlinked.set(page.id, (outboundUnlinked.get(page.id) ?? 0) + 1);
            inboundUnlinked.set(candidate.id, (inboundUnlinked.get(candidate.id) ?? 0) + 1);
            if (!directWikiTargets.has(candidate.id)) {
              addEdge(page.id, candidate.id, 'unlinked_mention');
            }
          }
          break; // Stop after highest-priority candidate match for this page/block/target pair
        }
      }
    }

    for (const tg of pageTags) {
      const tagId = `tag:${tg}`;
      if (!tagNodes.has(tagId)) {
        tagNodes.set(tagId, {
          id: tagId,
          label: `#${tg}`,
          icon: '#',
          kind: 'tag',
          linkCount: 0,
          isOrphan: false,
          unlinkedMentionCount: 0,
          outboundUnlinkedCount: 0,
          inboundUnlinkedCount: 0,
        });
      }
      addEdge(page.id, tagId, 'tag');
    }
  }

  const pageNodes: WorkspaceGraphNode[] = livePages.map((p) => {
    const count = degree.get(p.id) ?? 0;
    const outUnlinked = outboundUnlinked.get(p.id) ?? 0;
    const inUnlinked = inboundUnlinked.get(p.id) ?? 0;
    return {
      id: p.id,
      label: p.title || 'Untitled',
      icon: p.icon || '📄',
      kind: p.pageType === 'database' || Boolean(p.database) ? 'database' : 'page',
      linkCount: count,
      isOrphan: count === 0,
      unlinkedMentionCount: outUnlinked + inUnlinked,
      outboundUnlinkedCount: outUnlinked,
      inboundUnlinkedCount: inUnlinked,
    };
  });

  const finalizedTags = Array.from(tagNodes.values()).map((n) => ({
    ...n,
    linkCount: degree.get(n.id) ?? 0,
  }));

  return {
    nodes: [...pageNodes, ...finalizedTags],
    edges,
    orphanPages: pageNodes.filter((n) => n.isOrphan),
    flaggedPages: pageNodes.filter((n) => n.unlinkedMentionCount > 0),
    unlinkedMentions,
  };
}

// ============================================================================
// 4. Zero-Knowledge Public Snapshot URL Fragment Codec
// ============================================================================

export function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(base64url: string): string {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const rem = padded.length % 4;
  return rem === 0 ? padded : padded + '='.repeat(4 - rem);
}

export function encodePublicSnapshotFragment(slug: string, keyBase64: string): string {
  return `#folio-pub=${encodeURIComponent(slug)}&key=${encodeURIComponent(toBase64Url(keyBase64))}`;
}

export function parsePublicSnapshotFragment(
  hash: string
): { slug: string; keyBase64: string } | null {
  if (!hash || !hash.includes('folio-pub=')) return null;
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);
  const slug = params.get('folio-pub')?.trim() ?? '';
  const keyUrl = params.get('key')?.trim() ?? '';
  if (!slug || !keyUrl || !/^[a-zA-Z0-9_-]{6,64}$/.test(slug)) return null;
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(keyUrl)) return null;
  return { slug, keyBase64: fromBase64Url(keyUrl) };
}
