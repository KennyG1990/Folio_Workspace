export interface ParsedWorkflowStep {
  id: string;
  name: string;
  uses: string;
  with: Record<string, string>;
}

export interface ParsedWorkflowDefinition {
  name: string;
  on: string[];
  steps: ParsedWorkflowStep[];
}

export interface ParsedDiffLine {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'context';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

const SECRET_NAME_REGEX = /^[A-Z][A-Z0-9_]{1,63}$/;

export function isValidSecretName(name: string): boolean {
  return SECRET_NAME_REGEX.test(name.trim());
}

export function maskSecretHint(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

/**
 * Redacts any decrypted secret values from workflow execution logs so secrets
 * can never leak to SQLite logs or browser UIs.
 */
export function redactSecrets(text: string, secretValues: string[]): string {
  let output = text;
  const nonEmpty = secretValues
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length);

  for (const val of nonEmpty) {
    output = output.split(val).join('***');
  }
  return output;
}

/**
 * Interpolates GitHub Actions style expressions:
 *   ${{ secrets.MY_TOKEN }}
 *   ${{ github.repository }}
 *   ${{ folio.workspace }}
 */
export function interpolateTemplate(
  template: string,
  context: {
    secrets?: Record<string, string>;
    github?: Record<string, string>;
    folio?: Record<string, string>;
  }
): { resolved: string; referencedSecrets: string[]; missingSecrets: string[] } {
  const referencedSecrets = new Set<string>();
  const missingSecrets = new Set<string>();

  const resolved = template.replace(/\$\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, expr: string) => {
    const [ns, ...rest] = expr.split('.');
    const key = rest.join('.');
    if (ns === 'secrets') {
      referencedSecrets.add(key);
      if (context.secrets && Object.prototype.hasOwnProperty.call(context.secrets, key)) {
        return context.secrets[key];
      }
      missingSecrets.add(key);
      return '';
    }
    if (ns === 'github') {
      return context.github?.[key] ?? '';
    }
    if (ns === 'folio') {
      return context.folio?.[key] ?? '';
    }
    return '';
  });

  return {
    resolved,
    referencedSecrets: Array.from(referencedSecrets),
    missingSecrets: Array.from(missingSecrets),
  };
}

function stripQuotes(raw: string): string {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

/**
 * Deterministic lightweight GitHub Actions YAML subset parser for Folio Actions.
 * Supports `name:`, `on: [a, b]` or multiline `on:` list, and `steps:` with
 * `- name:`, `uses:`, and `with:` key/value pairs.
 */
export function parseWorkflowYaml(yaml: string): ParsedWorkflowDefinition {
  const lines = yaml.replace(/\r\n/g, '\n').split('\n');
  let name = 'Untitled Folio Workflow';
  const triggers: string[] = [];
  const steps: ParsedWorkflowStep[] = [];

  let section: 'root' | 'on' | 'steps' = 'root';
  let currentStep: ParsedWorkflowStep | null = null;
  let inWith = false;
  let stepCounter = 0;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;

    if (indent === 0) {
      inWith = false;
      if (trimmed.startsWith('name:')) {
        name = stripQuotes(trimmed.slice(5)) || name;
        section = 'root';
        continue;
      }
      if (trimmed.startsWith('on:')) {
        const rest = trimmed.slice(3).trim();
        if (rest.startsWith('[') && rest.endsWith(']')) {
          rest
            .slice(1, -1)
            .split(',')
            .map((s) => stripQuotes(s))
            .filter(Boolean)
            .forEach((ev) => triggers.push(ev));
          section = 'root';
        } else if (rest) {
          triggers.push(stripQuotes(rest));
          section = 'root';
        } else {
          section = 'on';
        }
        continue;
      }
      if (trimmed === 'steps:' || trimmed === 'jobs:') {
        section = 'steps';
        continue;
      }
    }

    if (section === 'on') {
      if (trimmed.startsWith('- ')) {
        const ev = stripQuotes(trimmed.slice(2));
        if (ev) triggers.push(ev);
      } else if (trimmed.endsWith(':')) {
        const ev = stripQuotes(trimmed.slice(0, -1));
        if (ev) triggers.push(ev);
      }
      continue;
    }

    // Handle nested `steps:` inside `jobs:` blocks transparently
    if (trimmed === 'steps:') {
      section = 'steps';
      inWith = false;
      continue;
    }

    if (section === 'steps') {
      if (trimmed.startsWith('- ')) {
        inWith = false;
        stepCounter += 1;
        currentStep = {
          id: `step_${stepCounter}`,
          name: `Step ${stepCounter}`,
          uses: 'folio/quality-gate@v1',
          with: {},
        };
        steps.push(currentStep);
        const inline = trimmed.slice(2).trim();
        if (inline.startsWith('name:')) {
          currentStep.name = stripQuotes(inline.slice(5)) || currentStep.name;
        } else if (inline.startsWith('uses:')) {
          currentStep.uses = stripQuotes(inline.slice(5));
        }
        continue;
      }

      if (currentStep) {
        if (trimmed === 'with:') {
          inWith = true;
          continue;
        }
        if (trimmed.startsWith('name:') && !inWith) {
          currentStep.name = stripQuotes(trimmed.slice(5)) || currentStep.name;
          continue;
        }
        if (trimmed.startsWith('id:') && !inWith) {
          currentStep.id = stripQuotes(trimmed.slice(3)) || currentStep.id;
          continue;
        }
        if (trimmed.startsWith('uses:')) {
          inWith = false;
          currentStep.uses = stripQuotes(trimmed.slice(5));
          continue;
        }
        if (inWith) {
          const colonIdx = trimmed.indexOf(':');
          if (colonIdx > 0) {
            const k = trimmed.slice(0, colonIdx).trim();
            const v = stripQuotes(trimmed.slice(colonIdx + 1));
            currentStep.with[k] = v;
          }
        }
      }
    }
  }

  return {
    name,
    on: triggers.length > 0 ? Array.from(new Set(triggers)) : ['workflow_dispatch'],
    steps,
  };
}

/**
 * Parses a unified Git diff string into structured line entries with old/new
 * line numbers for GitHub-style code review rendering.
 */
export function parseUnifiedDiff(diffText: string): ParsedDiffLine[] {
  const result: ParsedDiffLine[] = [];
  if (!diffText.trim()) return result;

  let oldNum = 0;
  let newNum = 0;

  for (const line of diffText.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      result.push({ kind: 'meta', oldLine: null, newLine: null, text: line });
      continue;
    }
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      oldNum = Number.parseInt(hunkMatch[1], 10);
      newNum = Number.parseInt(hunkMatch[2], 10);
      result.push({ kind: 'hunk', oldLine: null, newLine: null, text: line });
      continue;
    }
    if (line.startsWith('+')) {
      result.push({ kind: 'add', oldLine: null, newLine: newNum, text: line });
      newNum += 1;
    } else if (line.startsWith('-')) {
      result.push({ kind: 'del', oldLine: oldNum, newLine: null, text: line });
      oldNum += 1;
    } else {
      result.push({ kind: 'context', oldLine: oldNum || null, newLine: newNum || null, text: line });
      if (oldNum > 0) oldNum += 1;
      if (newNum > 0) newNum += 1;
    }
  }

  return result;
}
