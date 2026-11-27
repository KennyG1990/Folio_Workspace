import type { BlockType, NotionBlock, NotionDatabase, NotionPage } from '../types/notion';
import { generateSequentialOrderKeys, getOrderedBlocks, getOrderedRows } from './crdt';

export type InlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strike'; text: string }
  | { kind: 'link'; label: string; url: string }
  | { kind: 'wikilink'; target: string };

/**
 * Validates URLs to prevent javascript:, vbscript:, and data: XSS injections.
 */
export function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Parses inline Markdown into safe structured tokens (zero dangerouslySetInnerHTML).
 */
export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const regex =
    /(\[\[([^\]]+)\]\])|(\[([^\]]+)\]\(([^)]+)\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(\*([^*]+)\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', text: input.slice(lastIndex, match.index) });
    }

    if (match[1]) {
      tokens.push({ kind: 'wikilink', target: match[2].trim() });
    } else if (match[3]) {
      const label = match[4];
      const url = match[5].trim();
      if (isSafeUrl(url)) {
        tokens.push({ kind: 'link', label, url });
      } else {
        tokens.push({ kind: 'text', text: label });
      }
    } else if (match[6]) {
      tokens.push({ kind: 'code', text: match[7] });
    } else if (match[8]) {
      tokens.push({ kind: 'bold', text: match[9] });
    } else if (match[10]) {
      tokens.push({ kind: 'strike', text: match[11] });
    } else if (match[12]) {
      tokens.push({ kind: 'italic', text: match[13] });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: 'text', text: input.slice(lastIndex) });
  }

  return tokens.length > 0 ? tokens : [{ kind: 'text', text: input }];
}

export function detectMarkdownShortcut(
  rawText: string
): { type: BlockType; remaining: string; checked?: boolean } | null {
  if (rawText.startsWith('# ')) return { type: 'heading1', remaining: rawText.slice(2) };
  if (rawText.startsWith('## ')) return { type: 'heading2', remaining: rawText.slice(3) };
  if (rawText.startsWith('### ')) return { type: 'heading3', remaining: rawText.slice(4) };
  if (rawText.startsWith('- ') || rawText.startsWith('* ')) {
    return { type: 'bulleted_list', remaining: rawText.slice(2) };
  }
  if (/^\d+\.\s/.test(rawText)) {
    return { type: 'numbered_list', remaining: rawText.replace(/^\d+\.\s/, '') };
  }
  if (rawText.startsWith('[] ') || rawText.startsWith('[ ] ')) {
    return { type: 'todo', remaining: rawText.replace(/^\[ ?\]\s/, ''), checked: false };
  }
  if (rawText.startsWith('[x] ') || rawText.startsWith('[X] ')) {
    return { type: 'todo', remaining: rawText.slice(4), checked: true };
  }
  if (rawText.startsWith('> ')) return { type: 'toggle', remaining: rawText.slice(2) };
  if (rawText.startsWith('" ') || rawText.startsWith('| ')) {
    return { type: 'quote', remaining: rawText.slice(2) };
  }
  if (rawText === '---' || rawText === '***') {
    return { type: 'divider', remaining: '' };
  }
  if (rawText === '```') {
    return { type: 'code', remaining: '' };
  }
  return null;
}

export function databaseToMarkdownTable(db: NotionDatabase): string {
  const rows = getOrderedRows(db);
  if (db.properties.length === 0) return '';
  const headers = db.properties.map((p) => p.name.replace(/\|/g, '\\|'));
  const divider = db.properties.map(() => '---');
  const lines = [`| ${headers.join(' | ')} |`, `| ${divider.join(' | ')} |`];

  for (const row of rows) {
    const cells = db.properties.map((prop) => {
      const val = row.properties[prop.id];
      if (Array.isArray(val)) return val.join(', ').replace(/\|/g, '\\|');
      if (typeof val === 'boolean') return val ? 'Yes' : 'No';
      return String(val ?? '').replace(/\|/g, '\\|');
    });
    lines.push(`| ${cells.join(' | ')} |`);
  }

  return lines.join('\n');
}

export function pageToMarkdown(page: NotionPage): string {
  const lines: string[] = [];
  const blocks = getOrderedBlocks(page);
  let numberedIndex = 1;

  for (const block of blocks) {
    if (block.type !== 'numbered_list') {
      numberedIndex = 1;
    }

    const indent = '  '.repeat(Math.max(0, block.indent ?? 0));

    switch (block.type) {
      case 'heading1':
        lines.push(`# ${block.content}`);
        break;
      case 'heading2':
        lines.push(`## ${block.content}`);
        break;
      case 'heading3':
        lines.push(`### ${block.content}`);
        break;
      case 'bulleted_list':
        lines.push(`${indent}- ${block.content}`);
        break;
      case 'numbered_list':
        lines.push(`${indent}${numberedIndex}. ${block.content}`);
        numberedIndex += 1;
        break;
      case 'todo':
        lines.push(`${indent}- [${block.checked ? 'x' : ' '}] ${block.content}`);
        break;
      case 'toggle':
        lines.push(`<details>\n<summary>${block.content}</summary>\n\n${block.toggleBody ?? ''}\n</details>`);
        break;
      case 'quote':
        lines.push(`> ${block.content}`);
        break;
      case 'callout':
        lines.push(`> [!NOTE] ${block.icon ?? '💡'} ${block.content}`);
        break;
      case 'code':
        lines.push(`\`\`\`${block.language ?? 'typescript'}\n${block.content}\n\`\`\``);
        break;
      case 'divider':
        lines.push('---');
        break;
      case 'image':
        lines.push(`![${block.content || 'Image'}](${block.imageUrl ?? ''})`);
        break;
      case 'database':
        if (page.database) {
          lines.push(`### ${page.database.title}\n\n${databaseToMarkdownTable(page.database)}`);
        }
        break;
      case 'columns':
        if (block.columns && block.columns.length > 0) {
          const colMd = block.columns
            .map((col, idx) => `#### ${col.title || `Column ${idx + 1}`}\n\n${col.content}`)
            .join('\n\n');
          lines.push(colMd);
        } else {
          lines.push(block.content);
        }
        break;
      case 'synced_block':
        lines.push(`> [Synced Block] ${block.content}`);
        break;
      case 'button':
        lines.push(`[Action: ${block.buttonConfig?.label || block.content || 'Run Action'}]`);
        break;
      case 'sketch':
        lines.push(`> [Sketch · ${(block.sketchStrokes ?? []).length} strokes] ${block.content || ''}`.trim());
        break;
      case 'proposal_estimate': {
        const cfg = block.proposalConfig;
        if (cfg) {
          const itemLines = cfg.lineItems
            .map(
              (li) =>
                `- ${li.description} (${li.quantity} × ${li.unitPrice.toFixed(2)} ${cfg.currency}${li.optional ? ' · Optional' : ''})`
            )
            .join('\n');
          lines.push(`### Proposal: ${cfg.title} (${cfg.status})\nClient: ${cfg.clientName}\n${itemLines}`);
        } else {
          lines.push(block.content || '[Proposal & Estimate]');
        }
        break;
      }
      case 'flowchart': {
        const fc = block.flowchartConfig;
        if (fc) {
          lines.push(`### Flowchart: ${fc.title || 'Process Diagram'} (${fc.direction})\n\`\`\`text\n${fc.shorthand}\n\`\`\``);
        } else {
          lines.push(block.content || '[Flowchart]');
        }
        break;
      }
      case 'paragraph':
      default:
        lines.push(block.content);
        break;
    }
  }

  if (page.pageType === 'database' && page.database) {
    if (lines.length > 0) lines.push('');
    lines.push(databaseToMarkdownTable(page.database));
  }

  return lines.join('\n\n').trim();
}

export function markdownToBlocks(
  markdown: string,
  nextHlc: () => string,
  makeId: (idx: number) => string = (idx) => `blk_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`
): NotionBlock[] {
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n');
  const parsed: Omit<NotionBlock, 'order'>[] = [];

  let i = 0;
  let blockIdx = 0;

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < rawLines.length && !rawLines[i].trim().startsWith('```')) {
        codeLines.push(rawLines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      parsed.push({
        id: makeId(blockIdx++),
        type: 'code',
        language,
        content: codeLines.join('\n'),
        hlc: nextHlc(),
      });
      continue;
    }

    // HTML <details> toggle
    if (trimmed.startsWith('<details>')) {
      const toggleLines: string[] = [];
      let summary = 'Toggle section';
      i += 1;
      while (i < rawLines.length && !rawLines[i].trim().startsWith('</details>')) {
        const cur = rawLines[i].trim();
        const sumMatch = cur.match(/^<summary>(.*)<\/summary>$/i);
        if (sumMatch) {
          summary = sumMatch[1];
        } else {
          toggleLines.push(rawLines[i]);
        }
        i += 1;
      }
      i += 1;
      parsed.push({
        id: makeId(blockIdx++),
        type: 'toggle',
        content: summary,
        toggleBody: toggleLines.join('\n').trim(),
        collapsed: false,
        hlc: nextHlc(),
      });
      continue;
    }

    // Headings
    if (trimmed.startsWith('### ')) {
      parsed.push({ id: makeId(blockIdx++), type: 'heading3', content: trimmed.slice(4), hlc: nextHlc() });
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      parsed.push({ id: makeId(blockIdx++), type: 'heading2', content: trimmed.slice(3), hlc: nextHlc() });
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      parsed.push({ id: makeId(blockIdx++), type: 'heading1', content: trimmed.slice(2), hlc: nextHlc() });
      i += 1;
      continue;
    }

    // Divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      parsed.push({ id: makeId(blockIdx++), type: 'divider', content: '', hlc: nextHlc() });
      i += 1;
      continue;
    }

    // Callout
    const calloutMatch = trimmed.match(/^>\s*\[!NOTE\]\s*(.*)$/i);
    if (calloutMatch) {
      parsed.push({
        id: makeId(blockIdx++),
        type: 'callout',
        icon: '💡',
        content: calloutMatch[1].replace(/^💡\s*/, '').trim(),
        hlc: nextHlc(),
      });
      i += 1;
      continue;
    }

    // Quote
    if (trimmed.startsWith('> ')) {
      parsed.push({ id: makeId(blockIdx++), type: 'quote', content: trimmed.slice(2), hlc: nextHlc() });
      i += 1;
      continue;
    }

    // Todo checkbox
    const todoMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (todoMatch) {
      const indent = Math.floor(todoMatch[1].length / 2);
      parsed.push({
        id: makeId(blockIdx++),
        type: 'todo',
        checked: todoMatch[2].toLowerCase() === 'x',
        content: todoMatch[3],
        indent,
        hlc: nextHlc(),
      });
      i += 1;
      continue;
    }

    // Bulleted list
    const bulletMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
    if (bulletMatch) {
      const indent = Math.floor(bulletMatch[1].length / 2);
      parsed.push({
        id: makeId(blockIdx++),
        type: 'bulleted_list',
        content: bulletMatch[2],
        indent,
        hlc: nextHlc(),
      });
      i += 1;
      continue;
    }

    // Numbered list
    const numMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
    if (numMatch) {
      const indent = Math.floor(numMatch[1].length / 2);
      parsed.push({
        id: makeId(blockIdx++),
        type: 'numbered_list',
        content: numMatch[2],
        indent,
        hlc: nextHlc(),
      });
      i += 1;
      continue;
    }

    // Image
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch && isSafeUrl(imgMatch[2])) {
      parsed.push({
        id: makeId(blockIdx++),
        type: 'image',
        content: imgMatch[1],
        imageUrl: imgMatch[2],
        hlc: nextHlc(),
      });
      i += 1;
      continue;
    }

    // Default paragraph
    parsed.push({
      id: makeId(blockIdx++),
      type: 'paragraph',
      content: trimmed,
      hlc: nextHlc(),
    });
    i += 1;
  }

  if (parsed.length === 0) {
    parsed.push({
      id: makeId(0),
      type: 'paragraph',
      content: '',
      hlc: nextHlc(),
    });
  }

  const orderKeys = generateSequentialOrderKeys(parsed.length);
  return parsed.map((b, idx) => ({ ...b, order: orderKeys[idx] }));
}
