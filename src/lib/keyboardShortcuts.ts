export type ShortcutCategory =
  | 'navigation'
  | 'selection'
  | 'formatting'
  | 'editing';

export interface KeyboardShortcutItem {
  id: string;
  category: ShortcutCategory;
  label: string;
  description: string;
  keys: string[];
  keywords: string[];
}

export const SHORTCUT_CATEGORY_META: { id: ShortcutCategory; label: string }[] = [
  { id: 'navigation', label: 'Global & Navigation' },
  { id: 'selection', label: 'Multi-Block Selection' },
  { id: 'formatting', label: 'Markdown & Formatting' },
  { id: 'editing', label: 'Block Editing' },
];

export const KEYBOARD_SHORTCUTS: KeyboardShortcutItem[] = [
  // Global & Navigation
  {
    id: 'quick-search',
    category: 'navigation',
    label: 'Quick Search & Command Palette',
    description: 'Search decrypted pages, #tags, database rows, or run quick actions.',
    keys: ['⌘/Ctrl', 'K'],
    keywords: ['search', 'find', 'command', 'palette', 'jump'],
  },
  {
    id: 'help-shortcuts',
    category: 'navigation',
    label: 'Keyboard Shortcuts Help',
    description: 'Open this full shortcuts directory from anywhere or type "help" in Quick Search.',
    keys: ['⌘/Ctrl', '/'],
    keywords: ['help', 'shortcuts', 'hotkeys', 'guide', '?'],
  },
  {
    id: 'toggle-sidebar',
    category: 'navigation',
    label: 'Toggle Workspace Sidebar',
    description: 'Show or collapse the left navigation sidebar for distraction-free writing.',
    keys: ['⌘/Ctrl', '\\'],
    keywords: ['sidebar', 'panel', 'focus', 'hide'],
  },
  {
    id: 'escape-close',
    category: 'navigation',
    label: 'Close Modal or Clear Selection',
    description: 'Dismiss open dialogs, slash menus, or multi-block selection.',
    keys: ['Esc'],
    keywords: ['escape', 'close', 'cancel', 'clear', 'dismiss'],
  },

  // Multi-Block Selection & Batch Actions
  {
    id: 'shift-click-select',
    category: 'selection',
    label: 'Range-Select Multiple Blocks',
    description: 'Select all blocks between the active anchor block and the clicked block.',
    keys: ['Shift', 'Click'],
    keywords: ['multi', 'select', 'range', 'batch', 'blocks'],
  },
  {
    id: 'cmd-drag-marquee',
    category: 'selection',
    label: 'Marquee Box Multi-Select',
    description: 'Hold Cmd (or Ctrl) and drag across blocks to draw a selection box.',
    keys: ['⌘/Ctrl', 'Drag'],
    keywords: ['marquee', 'drag', 'lasso', 'box', 'multi', 'select'],
  },
  {
    id: 'cmd-click-toggle',
    category: 'selection',
    label: 'Toggle Individual Block Selection',
    description: 'Add or remove a non-contiguous block from the active batch selection.',
    keys: ['⌘/Ctrl', 'Click'],
    keywords: ['toggle', 'multi', 'non-contiguous', 'select'],
  },
  {
    id: 'batch-move',
    category: 'selection',
    label: 'Move Block(s) Up or Down',
    description: 'Reorder the focused block or the entire multi-selected block group.',
    keys: ['Alt', '↑ / ↓'],
    keywords: ['move', 'reorder', 'up', 'down', 'batch'],
  },
  {
    id: 'batch-delete',
    category: 'selection',
    label: 'Delete Selected Blocks',
    description: 'Batch-delete all currently multi-selected blocks (CRDT tombstone safe).',
    keys: ['Backspace / Del'],
    keywords: ['delete', 'remove', 'batch', 'trash'],
  },

  // Markdown & Formatting
  {
    id: 'slash-menu',
    category: 'formatting',
    label: 'Open Slash Command Menu',
    description: 'Insert headings, toggles, callouts, code blocks, images, or inline databases.',
    keys: ['/'],
    keywords: ['slash', 'insert', 'block', 'callout', 'toggle', 'database'],
  },
  {
    id: 'bold-inline',
    category: 'formatting',
    label: 'Bold Text',
    description: 'Wrap selected text in **bold** Markdown markers.',
    keys: ['⌘/Ctrl', 'B'],
    keywords: ['bold', 'strong', 'format', 'markdown'],
  },
  {
    id: 'italic-inline',
    category: 'formatting',
    label: 'Italic Text',
    description: 'Wrap selected text in *italic* Markdown markers.',
    keys: ['⌘/Ctrl', 'I'],
    keywords: ['italic', 'emphasis', 'format', 'markdown'],
  },
  {
    id: 'code-inline',
    category: 'formatting',
    label: 'Inline Code',
    description: 'Wrap selected text in `inline code` backticks.',
    keys: ['⌘/Ctrl', 'E'],
    keywords: ['code', 'monospace', 'backtick', 'inline'],
  },
  {
    id: 'md-headings',
    category: 'formatting',
    label: 'Headings 1 / 2 / 3',
    description: 'Type #, ##, or ### followed by Space on a fresh paragraph.',
    keys: ['#', 'Space'],
    keywords: ['heading', 'h1', 'h2', 'h3', 'title', 'markdown'],
  },
  {
    id: 'md-todo',
    category: 'formatting',
    label: 'To-do Checkbox Block',
    description: 'Type [] followed by Space to turn a line into a checkable task.',
    keys: ['[]', 'Space'],
    keywords: ['todo', 'checkbox', 'task', 'list'],
  },
  {
    id: 'md-lists-toggle',
    category: 'formatting',
    label: 'Lists, Toggles & Code Fences',
    description: 'Start a line with "- " (bullet), "1. " (numbered), "> " (toggle), or "```" (code).',
    keys: ['- / 1. / >'],
    keywords: ['bullet', 'numbered', 'toggle', 'code', 'markdown'],
  },

  // Block Editing
  {
    id: 'enter-new-block',
    category: 'editing',
    label: 'Create Block Below',
    description: 'Split or append a new block directly beneath the active block.',
    keys: ['Enter'],
    keywords: ['new', 'add', 'line', 'block'],
  },
  {
    id: 'shift-enter-newline',
    category: 'editing',
    label: 'Soft Line Break Inside Block',
    description: 'Insert a newline without creating a new block.',
    keys: ['Shift', 'Enter'],
    keywords: ['newline', 'break', 'multiline'],
  },
  {
    id: 'indent-outdent',
    category: 'editing',
    label: 'Indent / Outdent List Block',
    description: 'Nest or un-nest bulleted, numbered, and to-do items up to 3 levels.',
    keys: ['Tab / Shift+Tab'],
    keywords: ['indent', 'outdent', 'nest', 'hierarchy'],
  },
  {
    id: 'arrow-block-nav',
    category: 'editing',
    label: 'Jump Between Blocks',
    description: 'Move cursor to the previous or next block when at the start/end of text.',
    keys: ['↑ / ↓'],
    keywords: ['navigate', 'cursor', 'arrow', 'up', 'down'],
  },
];

/**
 * Returns true when the QuickSearchModal input query explicitly asks for the Help / Shortcuts command.
 */
export function isHelpCommandQuery(rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;
  return (
    q === '?' ||
    q === 'help' ||
    q === '/help' ||
    q === 'shortcuts' ||
    q === 'hotkeys' ||
    q === 'keys' ||
    q.startsWith('help ') ||
    q.startsWith('shortcut') ||
    q.startsWith('keyboard')
  );
}

/**
 * Filters the keyboard shortcut catalog by optional category and search query.
 */
export function filterShortcuts(
  shortcuts: KeyboardShortcutItem[],
  query: string,
  category: ShortcutCategory | 'all' = 'all'
): KeyboardShortcutItem[] {
  const q = query.trim().toLowerCase();
  return shortcuts.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!q) return true;
    const haystack = [
      item.label,
      item.description,
      item.category,
      ...item.keys,
      ...item.keywords,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
