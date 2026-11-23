/**
 * Client-side PII & Secret Anonymization Engine for E2EE-respecting AI calls.
 * Redacts emails, API tokens/keys, bearer tokens, IPv4 addresses, phone numbers,
 * and recovery keys locally BEFORE any excerpt leaves the browser to an AI API,
 * and deterministically rehydrates placeholders on return.
 */

export interface RedactionEntry {
  placeholder: string;
  original: string;
  category: 'EMAIL' | 'SECRET' | 'IP' | 'PHONE' | 'KEY';
}

export interface AnonymizationResult {
  sanitized: string;
  redactions: RedactionEntry[];
}

const PATTERNS: Array<{ category: RedactionEntry['category']; regex: RegExp }> = [
  {
    category: 'KEY',
    regex: /\bFOLIO-(?:[0-9A-F]{4}-){15}[0-9A-F]{4}\b/gi,
  },
  {
    category: 'SECRET',
    regex: /\b(?:sk-[a-zA-Z0-9_-]{16,}|fl_(?:live|sec|code)_[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[a-zA-Z0-9._-]{16,})\b/g,
  },
  {
    category: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    category: 'IP',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
  },
  {
    category: 'PHONE',
    regex: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g,
  },
];

export function anonymizeText(input: string): AnonymizationResult {
  let sanitized = input;
  const redactions: RedactionEntry[] = [];
  const counts: Record<string, number> = {};
  const reverseMap = new Map<string, string>();

  for (const { category, regex } of PATTERNS) {
    sanitized = sanitized.replace(regex, (match) => {
      const existing = reverseMap.get(match);
      if (existing) return existing;
      counts[category] = (counts[category] || 0) + 1;
      const placeholder = `[${category}_${counts[category]}]`;
      reverseMap.set(match, placeholder);
      redactions.push({ placeholder, original: match, category });
      return placeholder;
    });
  }

  return { sanitized, redactions };
}

export function rehydrateText(aiOutput: string, redactions: RedactionEntry[]): string {
  let restored = aiOutput;
  for (const entry of redactions) {
    restored = restored.split(entry.placeholder).join(entry.original);
  }
  return restored;
}
