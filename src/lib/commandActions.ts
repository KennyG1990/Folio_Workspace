import type { NotionPage } from '../types/notion';

export type CommandActionId =
  | 'move'
  | 'convert'
  | 'duplicate'
  | 'export'
  | 'trash'
  | 'favorite'
  | 'width'
  | 'split'
  | 'capture'
  | 'import'
  | 'graph'
  | 'publish'
  | 'undo'
  | 'redo'
  | 'new-page'
  | 'new-db'
  | 'readonly'
  | 'edgeless'
  | 'mindmap'
  | 'github'
  | 'glass'
  | 'help';

export type CommandActionCategory = 'page' | 'workspace' | 'view' | 'history' | 'share';

export interface CommandActionItem {
  id: CommandActionId;
  command: string;
  label: string;
  description: string;
  category: CommandActionCategory;
  requiresActivePage: boolean;
  requiresTargetPage?: boolean;
  shortcut?: string;
  aliases: string[];
}

export type CommandAction = CommandActionItem;

export const COMMAND_ACTIONS: CommandActionItem[] = [
  {
    id: 'move',
    command: '/move',
    label: 'Move page to another page',
    description: 'Nest the current page inside another page or promote it to Workspace Root.',
    category: 'page',
    requiresActivePage: true,
    requiresTargetPage: true,
    aliases: ['reparent', 'nest', 'relocate', 'parent'],
  },
  {
    id: 'convert',
    command: '/convert',
    label: 'Convert page to database',
    description: 'Transform the active page blocks into a live Table, Board, and Timeline database.',
    category: 'page',
    requiresActivePage: true,
    aliases: ['database', 'table', 'db', 'convert to database'],
  },
  {
    id: 'split',
    command: '/split',
    label: 'Toggle side-by-side split view',
    description: 'Open or close a second page pane alongside your active document.',
    category: 'view',
    requiresActivePage: true,
    aliases: ['pane', 'dual', 'side by side', 'compare'],
  },
  {
    id: 'mindmap',
    command: '/mindmap',
    label: 'Auto-arrange page as Edgeless Mind Map',
    description: 'Switch the active page or database to Edgeless mode and lay out hierarchical Mind Map branches ($0 tokens).',
    category: 'view',
    requiresActivePage: true,
    aliases: ['mind map', 'tree', 'branches', 'affine', 'auto layout', 'nodes'],
  },
  {
    id: 'edgeless',
    command: '/edgeless',
    label: 'Toggle Document / Edgeless mode',
    description: 'Switch the active page or database between linear Document view and spatial Edgeless canvas.',
    category: 'view',
    requiresActivePage: true,
    aliases: ['canvas', 'spatial', 'whiteboard', 'document mode'],
  },
  {
    id: 'publish',
    command: '/publish',
    label: 'Publish zero-knowledge link',
    description: 'Generate an encrypted read-only share URL with the key strictly in the #hash fragment.',
    category: 'share',
    requiresActivePage: true,
    aliases: ['share', 'link', 'public', 'snapshot'],
  },
  {
    id: 'capture',
    command: '/capture',
    label: 'Quick-capture to Daily Inbox',
    description: 'Clip a fast note, task, or link directly into your local-first Daily Inbox.',
    category: 'workspace',
    requiresActivePage: false,
    shortcut: '⌘⇧N',
    aliases: ['inbox', 'clip', 'daily', 'note'],
  },
  {
    id: 'import',
    command: '/import',
    label: 'Import Notion or Obsidian files',
    description: 'Drag-and-drop Markdown (.md) or CSV (.csv) exports straight into your encrypted vault.',
    category: 'workspace',
    requiresActivePage: false,
    aliases: ['notion', 'obsidian', 'csv', 'markdown', 'migrate'],
  },
  {
    id: 'graph',
    command: '/graph',
    label: 'Open Workspace Knowledge Graph',
    description: 'Visualize backlinks, #tags, orphan pages, and one-click unlinked mentions.',
    category: 'view',
    requiresActivePage: false,
    aliases: ['backlinks', 'map', 'network', 'orphans', 'mentions'],
  },
  {
    id: 'github',
    command: '/github',
    label: 'Open GitHub Auto-Mirror & Mind Maps',
    description: 'Browse mirrored GitHub READMEs & repo overviews in Document or Mind Map view ($0 tokens).',
    category: 'view',
    requiresActivePage: false,
    aliases: ['repos', 'mirrored docs', 'actions', 'runners', 'github hub'],
  },
  {
    id: 'export',
    command: '/export',
    label: 'Export current page as Markdown',
    description: 'Download the active page and all its blocks as a clean .md file.',
    category: 'share',
    requiresActivePage: true,
    aliases: ['download', 'markdown', 'md'],
  },
  {
    id: 'duplicate',
    command: '/duplicate',
    label: 'Duplicate current page',
    description: 'Create an exact CRDT clone of the active page and its blocks.',
    category: 'page',
    requiresActivePage: true,
    aliases: ['clone', 'copy'],
  },
  {
    id: 'favorite',
    command: '/favorite',
    label: 'Toggle Favorite status',
    description: 'Pin or unpin the active page in your sidebar Favorites.',
    category: 'page',
    requiresActivePage: true,
    aliases: ['star', 'pin'],
  },
  {
    id: 'width',
    command: '/width',
    label: 'Toggle Full-Width layout',
    description: 'Expand or narrow the active page reading column width.',
    category: 'view',
    requiresActivePage: true,
    aliases: ['full width', 'wide', 'layout'],
  },
  {
    id: 'readonly',
    command: '/lock',
    label: 'Toggle Read-Only view mode',
    description: 'Lock or unlock the current page to prevent accidental edits while reviewing.',
    category: 'page',
    requiresActivePage: true,
    aliases: ['readonly', 'read-only', 'unlock', 'freeze', 'review'],
  },
  {
    id: 'undo',
    command: '/undo',
    label: 'Undo last workspace edit',
    description: 'Revert the previous single or batch block change.',
    category: 'history',
    requiresActivePage: false,
    shortcut: '⌘Z',
    aliases: ['revert', 'back'],
  },
  {
    id: 'redo',
    command: '/redo',
    label: 'Redo undone edit',
    description: 'Re-apply the most recently undone workspace change.',
    category: 'history',
    requiresActivePage: false,
    shortcut: '⌘⇧Z',
    aliases: ['forward'],
  },
  {
    id: 'new-page',
    command: '/new',
    label: 'Create new page',
    description: 'Add a blank encrypted page to your workspace.',
    category: 'workspace',
    requiresActivePage: false,
    aliases: ['create', 'page', 'add'],
  },
  {
    id: 'new-db',
    command: '/database',
    label: 'Create new database',
    description: 'Create a standalone Table, Board, and Timeline database page.',
    category: 'workspace',
    requiresActivePage: false,
    aliases: ['new database', 'table', 'board'],
  },
  {
    id: 'trash',
    command: '/trash',
    label: 'Move current page to Trash',
    description: 'Soft-delete the active page (recoverable anytime from Sidebar Trash).',
    category: 'page',
    requiresActivePage: true,
    aliases: ['delete', 'remove', 'archive'],
  },
  {
    id: 'glass',
    command: '/glass',
    label: 'Toggle Aero glass panels',
    description: 'Switch translucent Windows Vista / 7 frosted glass panels and scenic backdrop on or off.',
    category: 'view',
    requiresActivePage: false,
    aliases: ['aero', 'vista', 'windows 7', 'frosted', 'translucent', 'backdrop'],
  },
  {
    id: 'help',
    command: '/help',
    label: 'Show all keyboard shortcuts',
    description: 'Open the full searchable Folio keyboard shortcuts directory.',
    category: 'view',
    requiresActivePage: false,
    shortcut: '⌘/',
    aliases: ['shortcuts', 'keys', 'hotkeys'],
  },
];

export function isSlashCommandQuery(rawQuery: string): boolean {
  return rawQuery.trimStart().startsWith('/');
}

export function filterCommandActions(
  rawQuery: string,
  hasActivePage: boolean
): CommandActionItem[] {
  const trimmed = rawQuery.trim().toLowerCase();
  const normalized = trimmed.startsWith('/') ? trimmed.slice(1).trim() : trimmed;

  return COMMAND_ACTIONS.filter((item) => {
    if (item.requiresActivePage && !hasActivePage) return false;
    if (!normalized) return true;
    const slug = item.command.slice(1);
    const haystack = [slug, item.label, item.description, ...item.aliases].join(' ').toLowerCase();
    return haystack.includes(normalized);
  });
}

/**
 * Computes valid target parent pages for `/move`, preventing self-parenting or cycles
 * (cannot move a page inside itself or any of its own descendants).
 */
export function getValidMoveTargets(
  pages: Record<string, NotionPage>,
  sourcePageId: string
): NotionPage[] {
  const descendants = new Set<string>([sourcePageId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const p of Object.values(pages)) {
      if (p.parentId && descendants.has(p.parentId) && !descendants.has(p.id)) {
        descendants.add(p.id);
        expanded = true;
      }
    }
  }

  return Object.values(pages)
    .filter((p) => !p.isTrashed && !descendants.has(p.id))
    .sort((a, b) => a.title.localeCompare(b.title));
}
