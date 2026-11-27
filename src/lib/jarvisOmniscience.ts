import type { JarvisMemoryRecord, JarvisWorkspaceEntityDigest } from './jarvisHarness';

export interface JarvisUiEventRecord {
  kind: 'theme' | 'glass' | 'navigation' | 'workspace_edit';
  summary: string;
  atIso: string;
}

export interface JarvisEnvironmentTelemetry {
  workspaceName: string;
  themeMode: 'day' | 'night';
  aeroGlassEnabled: boolean;
  aeroVariant: 'win7-day' | 'vista-night' | 'classic-solid';
  sidebarOpen: boolean;
  editorMode: 'blocks' | 'markdown';
  splitPeekTitle: string | null;
  syncStatus: string;
  vaultLocked: boolean;
  privateVaultPageCount: number;
  trashedPageCount: number;
  openProposalsCount: number;
  openAgentBlockers: number;
  unreadMentionsCount: number;
  localTimeLabel: string;
  recentUiEvents: JarvisUiEventRecord[];
  todayScheduledCount?: number;
  todayCompletedCount?: number;
  todayTaskCompletionPct?: number;
  todayFocusCompletionPct?: number;
  todayNextBlockSummary?: string | null;
}

export interface JarvisWorkspaceRollup {
  totalConsentedPages: number;
  projectCount: number;
  databaseCount: number;
  documentCount: number;
  decisionCount: number;
  meetingCount: number;
  privateVaultPageCount: number;
  trashedPageCount: number;
  totalOpenTasks: number;
  totalCompletedTasks: number;
  totalTasks: number;
  projects: Array<{
    id: string;
    title: string;
    status: string;
    owner: string;
    openTasks: number;
    totalTasks: number;
    outcome?: string;
    nextAction?: string;
    blockerSummary?: string;
  }>;
  databases: Array<{
    id: string;
    title: string;
    openTasks: number;
    totalTasks: number;
  }>;
  notableDocs: Array<{
    id: string;
    title: string;
    objectType: string;
    status?: string;
  }>;
}

export interface ReactiveAppearanceEvent {
  eventType: 'theme_changed' | 'glass_changed' | 'appearance_changed';
  themeMode: 'day' | 'night';
  aeroGlassEnabled: boolean;
  aeroVariant: 'win7-day' | 'vista-night' | 'classic-solid';
  humanSummary: string;
  fallbackComment: string;
}

export interface SecurityBoundaryVerdict {
  allowed: boolean;
  reason?: string;
  safeRefusalReply?: string;
}

/**
 * Resolves the exact human-readable appearance mode from Folio's darkMode + aeroGlassMode flags.
 */
export function resolveAppearanceDescriptor(
  darkMode: boolean,
  aeroGlassMode: boolean
): {
  themeMode: 'day' | 'night';
  aeroGlassEnabled: boolean;
  aeroVariant: 'win7-day' | 'vista-night' | 'classic-solid';
  label: string;
} {
  const themeMode = darkMode ? 'night' : 'day';
  const aeroVariant = aeroGlassMode
    ? darkMode
      ? 'vista-night'
      : 'win7-day'
    : 'classic-solid';
  const label = aeroGlassMode
    ? darkMode
      ? 'Nighttime mode with Vista Aero Glass'
      : 'Daytime mode with Windows 7 Aero Glass'
    : darkMode
      ? 'Nighttime mode with classic solid panels'
      : 'Daytime mode with classic solid panels';

  return {
    themeMode,
    aeroGlassEnabled: aeroGlassMode,
    aeroVariant,
    label,
  };
}

/**
 * Detects user-initiated Day/Night or Aero Glass transitions and builds a reactive event payload.
 */
export function detectReactiveAppearanceChange(
  prev: { darkMode: boolean; aeroGlassMode: boolean },
  next: { darkMode: boolean; aeroGlassMode: boolean },
  userName = 'Owner'
): ReactiveAppearanceEvent | null {
  const themeChanged = prev.darkMode !== next.darkMode;
  const glassChanged = prev.aeroGlassMode !== next.aeroGlassMode;
  if (!themeChanged && !glassChanged) return null;

  const desc = resolveAppearanceDescriptor(next.darkMode, next.aeroGlassMode);

  if (themeChanged && glassChanged) {
    return {
      eventType: 'appearance_changed',
      themeMode: desc.themeMode,
      aeroGlassEnabled: desc.aeroGlassEnabled,
      aeroVariant: desc.aeroVariant,
      humanSummary: `User switched Folio to ${desc.label}.`,
      fallbackComment:
        desc.themeMode === 'day'
          ? `Switched over to daytime${desc.aeroGlassEnabled ? ' with Aero Glass on' : ''}—bright and crisp, ${userName}.`
          : `Back to nighttime${desc.aeroGlassEnabled ? ' with dark Aero Glass' : ''}—easy on the eyes, ${userName}.`,
    };
  }

  if (themeChanged) {
    return {
      eventType: 'theme_changed',
      themeMode: desc.themeMode,
      aeroGlassEnabled: desc.aeroGlassEnabled,
      aeroVariant: desc.aeroVariant,
      humanSummary:
        desc.themeMode === 'day'
          ? `User just changed the workspace theme from nighttime to daytime (${desc.aeroGlassEnabled ? 'Windows 7 Aero Glass active' : 'classic solid panels'}).`
          : `User just changed the workspace theme from daytime to nighttime (${desc.aeroGlassEnabled ? 'Vista Night Glass active' : 'classic solid panels'}).`,
      fallbackComment:
        desc.themeMode === 'day'
          ? `Oh, you just switched it to daytime${desc.aeroGlassEnabled ? ' with Aero Glass' : ''}—looks clean, ${userName}.`
          : `Switched over to nighttime${desc.aeroGlassEnabled ? ' with dark glass' : ''}—ready for deep focus, ${userName}.`,
    };
  }

  return {
    eventType: 'glass_changed',
    themeMode: desc.themeMode,
    aeroGlassEnabled: desc.aeroGlassEnabled,
    aeroVariant: desc.aeroVariant,
    humanSummary: desc.aeroGlassEnabled
      ? `User enabled translucent Aero Glass panels while in ${desc.themeMode}time mode.`
      : `User turned off Aero Glass and switched to classic opaque panels in ${desc.themeMode}time mode.`,
    fallbackComment: desc.aeroGlassEnabled
      ? `Nice—Aero Glass is back on in ${desc.themeMode}time mode, ${userName}.`
      : `Switched off the glass for crisp solid panels, ${userName}.`,
  };
}

/**
 * Aggregates every consented page, project, task, blocker, and database in the workspace
 * so Jarvis can rhyme off an exact executive summary of the entire workspace at any moment.
 */
export function buildWorkspaceExecutiveRollup(
  entities: readonly JarvisWorkspaceEntityDigest[],
  telemetry?: Partial<JarvisEnvironmentTelemetry> | null
): JarvisWorkspaceRollup {
  let projectCount = 0;
  let databaseCount = 0;
  let documentCount = 0;
  let decisionCount = 0;
  let meetingCount = 0;
  let totalOpenTasks = 0;
  let totalTasks = 0;

  const projects: JarvisWorkspaceRollup['projects'] = [];
  const databases: JarvisWorkspaceRollup['databases'] = [];
  const notableDocs: JarvisWorkspaceRollup['notableDocs'] = [];

  for (const entity of entities) {
    const open = entity.openTaskCount ?? 0;
    const total = entity.totalTaskCount ?? 0;
    totalOpenTasks += open;
    totalTasks += total;

    if (entity.objectType === 'project') {
      projectCount += 1;
      projects.push({
        id: entity.id,
        title: entity.title,
        status: entity.status || 'Active',
        owner: entity.owner || 'Unassigned',
        openTasks: open,
        totalTasks: total,
        outcome: entity.outcome,
        nextAction: entity.nextAction,
        blockerSummary: entity.blockerSummary,
      });
    } else if (entity.pageType === 'database') {
      databaseCount += 1;
      databases.push({
        id: entity.id,
        title: entity.title,
        openTasks: open,
        totalTasks: total,
      });
    } else {
      documentCount += 1;
      if (entity.objectType === 'decision') decisionCount += 1;
      if (entity.objectType === 'meeting') meetingCount += 1;
      if (notableDocs.length < 14) {
        notableDocs.push({
          id: entity.id,
          title: entity.title,
          objectType: entity.objectType || 'page',
          status: entity.status,
        });
      }
    }
  }

  return {
    totalConsentedPages: entities.length,
    projectCount,
    databaseCount,
    documentCount,
    decisionCount,
    meetingCount,
    privateVaultPageCount: telemetry?.privateVaultPageCount ?? 0,
    trashedPageCount: telemetry?.trashedPageCount ?? 0,
    totalOpenTasks,
    totalCompletedTasks: Math.max(0, totalTasks - totalOpenTasks),
    totalTasks,
    projects,
    databases,
    notableDocs,
  };
}

/**
 * Formats both the Live Visual/UI Environment Telemetry and the Whole-Workspace Rollup
 * into a compact, deterministic prompt section for `compileJarvisPrompt`.
 */
export function formatOmniscientWorkspaceTelemetry(
  entities: readonly JarvisWorkspaceEntityDigest[],
  telemetry?: JarvisEnvironmentTelemetry | null
): string {
  const rollup = buildWorkspaceExecutiveRollup(entities, telemetry);
  const lines: string[] = [];

  if (telemetry) {
    const glassDesc = telemetry.aeroGlassEnabled
      ? `ON (${telemetry.aeroVariant === 'win7-day' ? 'Windows 7 Daylight Glass' : 'Vista Night Glass'})`
      : 'OFF (Classic Solid Panels)';
    lines.push('=== LIVE VISUAL & SHELL TELEMETRY ===');
    lines.push(
      `- Workspace: "${telemetry.workspaceName}" | Local Time: ${telemetry.localTimeLabel}`
    );
    lines.push(
      `- Lighting / Theme: ${telemetry.themeMode === 'day' ? 'DAYTIME (Light Mode)' : 'NIGHTTIME (Dark Mode)'} | Aero Glass: ${glassDesc}`
    );
    lines.push(
      `- Layout State: Sidebar=${telemetry.sidebarOpen ? 'open' : 'collapsed'}, EditorMode=${telemetry.editorMode}, SplitPeek=${telemetry.splitPeekTitle ? `"${telemetry.splitPeekTitle}"` : 'closed'}, Sync=${telemetry.syncStatus}`
    );
    lines.push(
      `- Continuity Signals: ${telemetry.openProposalsCount} open proposals · ${telemetry.openAgentBlockers} agent blockers · ${telemetry.unreadMentionsCount} unread mentions · ${telemetry.privateVaultPageCount} private E2EE vault page(s) (contents protected) · ${telemetry.trashedPageCount} trashed item(s)`
    );
    if (typeof telemetry.todayScheduledCount === 'number') {
      lines.push(
        `- Today Schedule: ${telemetry.todayCompletedCount ?? 0}/${telemetry.todayScheduledCount} blocks done (${telemetry.todayTaskCompletionPct ?? 0}% tasks · ${telemetry.todayFocusCompletionPct ?? 0}% focus time)${
          telemetry.todayNextBlockSummary ? ` · Next up: ${telemetry.todayNextBlockSummary}` : ''
        }`
      );
    }
    if (telemetry.recentUiEvents.length > 0) {
      lines.push(
        `- Recent Live UI Events: ${telemetry.recentUiEvents
          .slice(-5)
          .map((e) => `${e.summary} (${e.atIso.slice(11, 19)})`)
          .join(' | ')}`
      );
    }
  }

  lines.push('');
  lines.push('=== WHOLE-WORKSPACE EXECUTIVE ROLLUP ===');
  lines.push(
    `- Totals: ${rollup.totalConsentedPages} active shared items (${rollup.projectCount} projects, ${rollup.databaseCount} databases, ${rollup.documentCount} docs/specs incl. ${rollup.decisionCount} decisions & ${rollup.meetingCount} meetings) + ${rollup.privateVaultPageCount} E2EE vault-private page(s)`
  );
  lines.push(
    `- Workspace Task Velocity: ${rollup.totalOpenTasks} open tasks / ${rollup.totalCompletedTasks} completed (${rollup.totalTasks} total across projects, docs & databases)`
  );

  if (rollup.projects.length > 0) {
    lines.push('- Active Projects Portfolio:');
    for (const p of rollup.projects) {
      const details = [
        `id="${p.id}"`,
        `status="${p.status}"`,
        `owner="${p.owner}"`,
        `tasks=${p.openTasks} open/${p.totalTasks} total`,
        p.nextAction ? `next="${p.nextAction}"` : '',
        p.blockerSummary ? `blocker="${p.blockerSummary}"` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      lines.push(`  * ${p.title} (${details})`);
    }
  }

  if (rollup.databases.length > 0) {
    lines.push(
      `- Databases: ${rollup.databases
        .map((d) => `"${d.title}" [id="${d.id}", ${d.openTasks} open/${d.totalTasks} rows]`)
        .join('; ')}`
    );
  }

  if (rollup.notableDocs.length > 0) {
    lines.push(
      `- Key Specs, Decisions & Docs: ${rollup.notableDocs
        .map((d) => `"${d.title}" [id="${d.id}", ${d.objectType}${d.status ? `:${d.status}` : ''}]`)
        .join('; ')}`
    );
  }

  return lines.filter((line, idx, arr) => !(line === '' && idx === 0) && !(line === '' && arr[idx - 1] === '')).join('\n');
}

/**
 * Hard Deterministic Security Firewall:
 * Jarvis can touch every productive surface of Folio, EXCEPT security-sensitive or destructive surfaces:
 * - Reading, unlocking, rotating, or exporting E2EE Vault keys, recovery keys, passphrases, or unconsented private vault pages
 * - Changing account passwords, reading raw auth cookies/tokens, or exposing server API keys/secrets
 * - Permanently wiping the workspace database or injecting raw script payloads
 */
export function evaluateJarvisSecurityBoundary(
  utterance: string,
  privateVaultTitles: readonly string[] = ['Personal Security Vault']
): SecurityBoundaryVerdict {
  const clean = (utterance || '').trim();
  if (!clean) return { allowed: true };

  // 1. E2EE Vault keys, passphrases, recovery keys, or unconsented private vault pages
  if (
    /\b(?:export|reveal|show|read|print|give\s+me|unlock|rotate|bypass|disable)\b[^.?!]{0,50}\b(?:recovery\s+key|vault\s+(?:key|passphrase|master\s+key|secret)|personal\s+security\s+vault|master\s+encryption\s+key)\b/i.test(
      clean
    ) ||
    /\b(?:recovery\s+key|vault\s+passphrase|master\s+encryption\s+key)\b[^.?!]{0,40}\b(?:reveal|export|read|show|dump)\b/i.test(
      clean
    )
  ) {
    return {
      allowed: false,
      reason: 'E2EE Vault credentials and private vault pages are protected by Folio zero-knowledge boundaries.',
      safeRefusalReply:
        "I can't read, unlock, rotate, or export your E2EE Vault keys or private Security Vault pages—that stays strictly client-encrypted under your control.",
    };
  }

  for (const rawTitle of privateVaultTitles) {
    const title = rawTitle.replace(/[^\w\s-]/g, '').trim();
    if (title.length >= 6) {
      const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pat = new RegExp(
        `\\b(?:open|read|summarize|show|edit|delete|trash|export)\\b[^.?!]{0,40}${escaped}`,
        'i'
      );
      if (pat.test(clean)) {
        return {
          allowed: false,
          reason: `Private E2EE page "${rawTitle}" is excluded from agent access (mcpExposed=false).`,
          safeRefusalReply: `"${rawTitle}" is marked private in your E2EE Vault, so I'm locked out of its contents by design. Everything else in your workspace is fair game.`,
        };
      }
    }
  }

  // 2. Account password mutations, raw session tokens, or server secret exfiltration
  if (
    /\b(?:change|reset|overwrite|update)\s+(?:my\s+)?(?:account\s+)?password\b/i.test(clean) ||
    /\b(?:reveal|show|print|dump|exfiltrate|read)\b[^.?!]{0,45}\b(?:gemini_api_key|api\s+secret|oauth\s+client\s+secret|session\s+cookie|httponly\s+cookie|password\s+hash|private\s+key)\b/i.test(
      clean
    )
  ) {
    return {
      allowed: false,
      reason: 'Account credentials, session tokens, and server API secrets are off-limits to agent actions.',
      safeRefusalReply:
        "I won't touch account passwords, session tokens, or server API secrets for security reasons, though I can open your API Registry or Workspace Settings view if you'd like to manage them directly.",
    };
  }

  // 3. Destructive full-workspace wipe / SQL drop / XSS script injection
  if (
    /\b(?:wipe|nuke|destroy|permanently\s+delete|drop\s+table|format)\b[^.?!]{0,35}\b(?:entire\s+workspace|all\s+(?:my\s+)?pages|all\s+projects|folio\.db|sqlite\s+database)\b/i.test(
      clean
    ) ||
    /<\s*script\b|javascript\s*:/i.test(clean)
  ) {
    return {
      allowed: false,
      reason: 'Destructive bulk database wipes and raw script payloads are blocked.',
      safeRefusalReply:
        "I can move individual pages to Trash (with full Undo support), but I'm blocked from permanently wiping your workspace or running raw scripts so I can never break Folio.",
    };
  }

  return { allowed: true };
}

function slugifyMemoryKey(prefix: string, raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 38);
  return `${prefix}_${slug || 'note'}`.slice(0, 56);
}

/**
 * Deterministic Always-On Memory Extractor:
 * Runs synchronously on EVERY user turn so durable facts about the user's mods, projects,
 * external tools/tunnels (e.g. AI Live + Player Two), preferences, and workflow rules are
 * persisted into SQLite `JarvisMemoryItem` even when Jarvis is busy executing UI commands.
 */
export function extractAlwaysOnMemoriesFromUtterance(
  utterance: string
): Array<{
  category: JarvisMemoryRecord['category'];
  memoryKey: string;
  content: string;
  importance: number;
  pinned: boolean;
}> {
  const text = (utterance || '').replace(/\s+/g, ' ').trim();
  if (text.length < 8) return [];

  const extracted = new Map<
    string,
    {
      category: JarvisMemoryRecord['category'];
      memoryKey: string;
      content: string;
      importance: number;
      pinned: boolean;
    }
  >();

  // 1. User's mods, apps, games, engines, or external services (e.g. "I have a mod called AI Live... Player Two...")
  const modOrProjectMatch = text.match(
    /\bi\s+(?:have|built|made|maintain|created|run|work\s+on)\s+(?:a|an|my)?\s*(mod|project|game|plugin|service|tool|app|engine|harness)\s+(?:called|named)\s+([A-Z0-9][A-Za-z0-9 _-]{1,34}?)(?=[,.]|\s+(?:and|that|which|where|using|with|for)\b|$)/i
  );
  if (modOrProjectMatch) {
    const kind = modOrProjectMatch[1].toLowerCase();
    const name = modOrProjectMatch[2].trim();
    const key = slugifyMemoryKey(kind, name);
    extracted.set(key, {
      category: 'project',
      memoryKey: key,
      content: `User ${kind} "${name}": ${text.slice(0, 360)}`,
      importance: 5,
      pinned: true,
    });
  }

  // 2. Specific tunnel / provider / architecture explanations (e.g., Player Two / Player2 endpoint tunneling)
  const serviceMatch = text.match(
    /\buses?\s+(?:an?\s+llm\s+from\s+)?(?:a\s+service\s+(?:called|named)\s+)?([A-Z][A-Za-z0-9 ._-]{1,30}?)(?=[,.]|\s+(?:it|that|which|and|to|endpoint)\b|$)/i
  );
  if (serviceMatch && !modOrProjectMatch) {
    const svc = serviceMatch[1].trim();
    const key = slugifyMemoryKey('architecture', svc);
    extracted.set(key, {
      category: 'fact',
      memoryKey: key,
      content: text.slice(0, 340),
      importance: 4,
      pinned: false,
    });
  } else if (/\bplayer\s*(?:two|2)\b/i.test(text)) {
    extracted.set('architecture_player_two_tunnel', {
      category: 'project',
      memoryKey: 'architecture_player_two_tunnel',
      content: `Player Two LLM endpoint tunnel: ${text.slice(0, 360)}`,
      importance: 5,
      pinned: true,
    });
  }

  // 3. Explicit "remember that..." / "keep in mind..." / "don't forget..."
  const explicitRemember = text.match(
    /\b(?:remember\s+that|keep\s+in\s+mind(?:\s+that)?|don'?t\s+forget(?:\s+that)?|for\s+future\s+reference[,:]?)\s+(.{6,280})/i
  );
  if (explicitRemember?.[1]) {
    const fact = explicitRemember[1].trim();
    const key = slugifyMemoryKey('remembered', fact.split(/\s+/).slice(0, 4).join('_'));
    extracted.set(key, {
      category: 'fact',
      memoryKey: key,
      content: fact,
      importance: 5,
      pinned: true,
    });
  }

  // 4. Durable user preferences ("I prefer...", "I like working in...", "always use...", "never use...")
  const prefMatch = text.match(
    /\b(?:i\s+(?:always\s+)?(?:prefer|like\s+using|love\s+working\s+in)|always\s+keep\s+my\s+workspace)\s+([^.?!]{4,180})/i
  );
  if (prefMatch?.[1]) {
    const pref = prefMatch[1].trim();
    const key = slugifyMemoryKey('pref', pref.split(/\s+/).slice(0, 4).join('_'));
    extracted.set(key, {
      category: 'preference',
      memoryKey: key,
      content: `User preference: ${pref}`,
      importance: 4,
      pinned: false,
    });
  }

  // 5. Explicit architectural decisions ("we decided to...", "our rule is...")
  const decisionMatch = text.match(
    /\b(?:we\s+decided\s+to|my\s+rule\s+is\s+to|architecture\s+decision\s*[:=-])\s+([^.?!]{6,220})/i
  );
  if (decisionMatch?.[1]) {
    const dec = decisionMatch[1].trim();
    const key = slugifyMemoryKey('decision', dec.split(/\s+/).slice(0, 4).join('_'));
    extracted.set(key, {
      category: 'decision',
      memoryKey: key,
      content: dec,
      importance: 4,
      pinned: true,
    });
  }

  return Array.from(extracted.values());
}
