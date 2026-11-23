import type { BlockType } from '../types/notion';

export interface SmartContextSuggestion {
  id: string;
  blockType: BlockType;
  label: string;
  reason: string;
  starterContent: string;
  language?: string;
  icon?: string;
  confidence: number;
  source: 'local' | string;
}

export interface SmartContextInput {
  pageTitle?: string;
  currentBlockType: BlockType;
  currentContent: string;
  previousBlocks?: Array<{ type: BlockType; content: string }>;
}

const ALLOWED_SUGGESTION_TYPES = new Set<BlockType>([
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'bulleted_list',
  'numbered_list',
  'todo',
  'toggle',
  'quote',
  'callout',
  'code',
  'divider',
  'database',
]);

function inferCodeLanguage(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(sql|select|prisma|sqlite|postgres|schema|query)\b/.test(lower)) return 'sql';
  if (/\b(python|py|def |pytest|pandas|torch)\b/.test(lower)) return 'python';
  if (/\b(json|payload|webhook|manifest|response)\b/.test(lower)) return 'json';
  if (/\b(bash|shell|cli|curl|docker|npm|git|ssh)\b/.test(lower)) return 'bash';
  return 'typescript';
}

/**
 * Deterministic, sub-millisecond local Smart Context engine that infers the most logical
 * next block types from the current block type, heading/text intent, and surrounding context.
 */
export function computeLocalSmartContext(
  input: SmartContextInput
): SmartContextSuggestion[] {
  const text = (input.currentContent ?? '').trim();
  const lower = text.toLowerCase();
  const suggestions: SmartContextSuggestion[] = [];

  const pushUnique = (item: Omit<SmartContextSuggestion, 'id' | 'source'>) => {
    if (suggestions.some((s) => s.blockType === item.blockType)) return;
    suggestions.push({
      ...item,
      id: `local-${item.blockType}-${suggestions.length}`,
      source: 'local',
    });
  };

  // 1. Action items / checklists / tasks
  if (
    /\b(action items?|next steps?|todo|to-do|checklist|tasks?|deliverables?|launch list|milestones?)\b/.test(
      lower
    )
  ) {
    pushUnique({
      blockType: 'todo',
      label: 'To-do item',
      reason: 'Actionable section detected',
      starterContent: '',
      confidence: 0.96,
    });
    pushUnique({
      blockType: 'database',
      label: 'Inline Database',
      reason: 'Track owners, status & due dates',
      starterContent: '',
      confidence: 0.84,
    });
  }

  // 2. Code / API / Architecture / Schema / CLI snippets
  if (
    /\b(code|api|endpoint|payload|snippet|example|schema|sql|query|cli|curl|command|config|typescript|python|json|script|function|webhook)\b/.test(
      lower
    )
  ) {
    const lang = inferCodeLanguage(lower);
    pushUnique({
      blockType: 'code',
      label: `Code block (${lang})`,
      reason: 'Technical snippet context detected',
      starterContent: '',
      language: lang,
      confidence: 0.94,
    });
    pushUnique({
      blockType: 'callout',
      label: 'Technical Callout',
      reason: 'Highlight implementation constraints',
      starterContent: '',
      icon: '⚙️',
      confidence: 0.78,
    });
  }

  // 3. Warnings / Security / Risks / Decisions / Notes
  if (
    /\b(warning|caution|risk|security|important|note|decision|rfc|blocker|friction|caveat|rule|invariant)\b/.test(
      lower
    )
  ) {
    const icon = /\b(security|encrypt|auth|key)\b/.test(lower)
      ? '🔐'
      : /\b(warning|risk|blocker|caution)\b/.test(lower)
        ? '⚠️'
        : '💡';
    pushUnique({
      blockType: 'callout',
      label: 'Callout box',
      reason: 'Key warning or decision highlight',
      starterContent: '',
      icon,
      confidence: 0.93,
    });
  }

  // 4. Collapsible FAQ / Deep dive / Reference / Appendix / Details
  if (
    /\b(faq|details?|appendix|deep dive|reference|background|troubleshooting|logs?|specs?)\b/.test(
      lower
    )
  ) {
    pushUnique({
      blockType: 'toggle',
      label: 'Toggle list',
      reason: 'Keep dense details collapsible',
      starterContent: 'Expand details',
      confidence: 0.91,
    });
  }

  // 5. Trackers / Roadmaps / Sprints / Inventory / Metrics
  if (
    /\b(roadmap|sprint|tracker|matrix|inventory|backlog|pipeline|table|schedule|timeline|bugs?)\b/.test(
      lower
    )
  ) {
    pushUnique({
      blockType: 'database',
      label: 'Inline Database',
      reason: 'Structured rows fit this section',
      starterContent: '',
      confidence: 0.92,
    });
  }

  // 6. Steps / Process / Walkthrough / Guide / Procedure
  if (/\b(steps?|how to|guide|walkthrough|procedure|setup|onboarding|install|workflow)\b/.test(lower)) {
    pushUnique({
      blockType: 'numbered_list',
      label: 'Numbered step',
      reason: 'Sequential instructions detected',
      starterContent: '',
      confidence: 0.9,
    });
  }

  // 7. Summary / Takeaways / Decisions / Agenda / Highlights
  if (/\b(summary|takeaways?|agenda|highlights?|goals?|objectives?|pros|cons|overview)\b/.test(lower)) {
    pushUnique({
      blockType: 'bulleted_list',
      label: 'Bulleted list',
      reason: 'Concise points fit summaries',
      starterContent: '',
      confidence: 0.89,
    });
  }

  // 8. Quotes / Principles / Mission
  if (/\b(quote|principle|mission|vision|thesis|motto)\b/.test(lower)) {
    pushUnique({
      blockType: 'quote',
      label: 'Quote block',
      reason: 'Editorial callout for key principle',
      starterContent: '',
      confidence: 0.87,
    });
  }

  // Structural fallbacks based on currentBlockType
  if (input.currentBlockType === 'code') {
    pushUnique({
      blockType: 'callout',
      label: 'Explanation Callout',
      reason: 'Document how the snippet works',
      starterContent: 'Key takeaway: ',
      icon: '💡',
      confidence: 0.82,
    });
    pushUnique({
      blockType: 'paragraph',
      label: 'Follow-up Text',
      reason: 'Explain output or edge cases',
      starterContent: '',
      confidence: 0.76,
    });
  } else if (input.currentBlockType === 'heading1') {
    pushUnique({
      blockType: 'callout',
      label: 'Executive Summary Callout',
      reason: 'Frame the section at a glance',
      starterContent: '',
      icon: '🧭',
      confidence: 0.8,
    });
    pushUnique({
      blockType: 'heading2',
      label: 'Subsection (H2)',
      reason: 'Break major heading into subsections',
      starterContent: '',
      confidence: 0.75,
    });
  } else if (input.currentBlockType === 'heading2' || input.currentBlockType === 'heading3') {
    pushUnique({
      blockType: 'bulleted_list',
      label: 'Bulleted list',
      reason: 'Outline key points under heading',
      starterContent: '',
      confidence: 0.77,
    });
    pushUnique({
      blockType: 'todo',
      label: 'To-do item',
      reason: 'Turn section into actionable tasks',
      starterContent: '',
      confidence: 0.72,
    });
  } else if (input.currentBlockType === 'todo') {
    pushUnique({
      blockType: 'todo',
      label: 'Next To-do',
      reason: 'Continue task checklist',
      starterContent: '',
      confidence: 0.85,
    });
    pushUnique({
      blockType: 'callout',
      label: 'Blocker / Note',
      reason: 'Flag a dependency or risk',
      starterContent: '',
      icon: '⚠️',
      confidence: 0.72,
    });
  } else if (input.currentBlockType === 'callout' || input.currentBlockType === 'quote') {
    pushUnique({
      blockType: 'heading2',
      label: 'Next Section (H2)',
      reason: 'Transition cleanly after a highlight',
      starterContent: '',
      confidence: 0.74,
    });
    pushUnique({
      blockType: 'divider',
      label: 'Section Divider',
      reason: 'Create visual separation',
      starterContent: '',
      confidence: 0.68,
    });
  } else {
    pushUnique({
      blockType: 'bulleted_list',
      label: 'Bulleted list',
      reason: 'Break prose into scannable points',
      starterContent: '',
      confidence: 0.72,
    });
    pushUnique({
      blockType: 'callout',
      label: 'Callout',
      reason: 'Emphasize a key takeaway',
      starterContent: '',
      icon: '💡',
      confidence: 0.68,
    });
    pushUnique({
      blockType: 'todo',
      label: 'To-do item',
      reason: 'Capture an immediate follow-up',
      starterContent: '',
      confidence: 0.65,
    });
  }

  return suggestions.slice(0, 3);
}

/**
 * Safely parses JSON block suggestions returned by an external/local LLM provider.
 * Strictly validates `blockType` against ALLOWED_SUGGESTION_TYPES and caps output at 3 items.
 */
export function parseAiSmartContextJson(
  rawText: string,
  providerLabel: string
): SmartContextSuggestion[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  const slice =
    jsonStart !== -1 && jsonEnd > jsonStart ? cleaned.slice(jsonStart, jsonEnd + 1) : cleaned;

  try {
    const parsed = JSON.parse(slice) as {
      suggestions?: Array<{
        blockType?: string;
        label?: string;
        reason?: string;
        starterContent?: string;
        language?: string;
        icon?: string;
      }>;
    };
    if (!Array.isArray(parsed.suggestions)) return [];

    const valid: SmartContextSuggestion[] = [];
    for (const item of parsed.suggestions) {
      if (!item || typeof item.blockType !== 'string') continue;
      if (!ALLOWED_SUGGESTION_TYPES.has(item.blockType as BlockType)) continue;
      valid.push({
        id: `ai-${item.blockType}-${valid.length}`,
        blockType: item.blockType as BlockType,
        label: String(item.label || item.blockType).slice(0, 40),
        reason: String(item.reason || 'Suggested by AI').slice(0, 80),
        starterContent: String(item.starterContent || '').slice(0, 240),
        language: typeof item.language === 'string' ? item.language.slice(0, 24) : undefined,
        icon: typeof item.icon === 'string' ? item.icon.slice(0, 4) : undefined,
        confidence: 0.95,
        source: providerLabel,
      });
      if (valid.length >= 3) break;
    }
    return valid;
  } catch {
    return [];
  }
}
