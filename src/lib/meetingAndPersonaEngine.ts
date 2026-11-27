import type { BlockType } from '../types/notion';
import type { LinearPriorityId } from './todayAndLinearEngine';

export type WorkspacePersonaId = 'business' | 'creator' | 'personal' | 'software';

export interface PersonaStarterProject {
  title: string;
  icon: string;
  outcome: string;
  nextAction: string;
  tasks: Array<{
    title: string;
    priority: LinearPriorityId;
    durationMinutes: number;
  }>;
}

export interface WorkspacePersonaConfig {
  id: WorkspacePersonaId;
  label: string;
  shortLabel: string;
  tagline: string;
  defaultDeveloperTools: boolean;
  sampleMeetingTitle: string;
  sampleRoughNotes: string;
  sampleTranscript: string;
  starterProject: PersonaStarterProject;
}

export const WORKSPACE_PERSONAS: Record<WorkspacePersonaId, WorkspacePersonaConfig> = {
  business: {
    id: 'business',
    label: 'Business & Clients',
    shortLabel: 'Business',
    tagline: 'Client projects, meeting follow-ups, proposals, and daily time-blocking.',
    defaultDeveloperTools: false,
    sampleMeetingTitle: 'Q4 Client Scope & Pricing Review — Northstar Studio',
    sampleRoughNotes: `- Client wants phase 1 live by Dec 12\n- Keep budget under $18k for initial launch\n- Need revised proposal PDF by Thursday afternoon\n- Ask Maya to confirm brand photography delivery date`,
    sampleTranscript: `[00:14] Sarah (Client): Thanks for jumping on, Riley. Our main goal is getting Phase 1 live before December 12th so our winter campaign has a clean landing page and booking flow.\n[01:02] Riley: Totally doable if we lock the scope to the core booking flow first and keep Phase 1 within the $18,000 cap.\n[01:45] Sarah: Agreed—let's push custom analytics to January. Can you send over the updated one-page proposal and payment milestones by Thursday at 3 PM?\n[02:18] Riley: Will do. I'll send the updated proposal by Thursday afternoon, and I'll check with Maya today so we have final product photos by Monday.`,
    starterProject: {
      title: 'Client Delivery & Proposals',
      icon: '💼',
      outcome: 'Keep active client deliverables, call follow-ups, and weekly deadlines on track in one place.',
      nextAction: 'Send revised one-page scope proposal before Thursday 3 PM',
      tasks: [
        { title: 'Send revised client scope & milestone proposal', priority: 'high', durationMinutes: 60 },
        { title: 'Follow up on client asset delivery for Monday launch', priority: 'medium', durationMinutes: 30 },
        { title: 'Block Friday 20-minute weekly client check-in', priority: 'low', durationMinutes: 30 },
      ],
    },
  },
  creator: {
    id: 'creator',
    label: 'Creator & Content',
    shortLabel: 'Creator',
    tagline: 'Video & podcast planning, sponsor deadlines, research clips, and publishing schedule.',
    defaultDeveloperTools: false,
    sampleMeetingTitle: 'Episode 42 Production & Sponsor Read Sync',
    sampleRoughNotes: `- Main hook: why 6 apps slow you down more than 1 calm workspace\n- Sponsor integration due Wednesday noon (60s mid-roll)\n- Cut intro b-roll down from 45s to 18s\n- Thumbnail title test: "I Replaced 5 Subscriptions With One Voice Assistant"`,
    sampleTranscript: `[00:10] Alex (Producer): Looking at retention from last week, viewers loved the live demo segment. For Episode 42, let's get straight into the live voice workflow within the first 20 seconds.\n[00:52] Riley: Love that. I'll trim the intro setup down to 18 seconds and record the 60-second mid-roll sponsor read tomorrow morning before noon.\n[01:30] Alex: Perfect. I'll export two clean thumbnail variations tonight so we can pick the winner before Friday's upload.`,
    starterProject: {
      title: 'Content Pipeline & Sponsor Schedule',
      icon: '🎬',
      outcome: 'Ship weekly episodes on schedule with research notes, scripts, and sponsor deliverables organized.',
      nextAction: 'Record 60-second mid-roll read and lock Episode 42 intro hook',
      tasks: [
        { title: 'Draft Episode 42 opening hook and live walkthrough outline', priority: 'high', durationMinutes: 60 },
        { title: 'Record 60-second sponsor read before Wednesday noon', priority: 'high', durationMinutes: 30 },
        { title: 'Review final thumbnail & title pair before publishing', priority: 'medium', durationMinutes: 30 },
      ],
    },
  },
  personal: {
    id: 'personal',
    label: 'Personal & Research',
    shortLabel: 'Personal',
    tagline: 'Reading clips, life admin, trip & home projects, and calm daily planning.',
    defaultDeveloperTools: false,
    sampleMeetingTitle: 'Home Workshop Upgrade & Contractor Walkthrough',
    sampleRoughNotes: `- Electrical subpanel needs 240V circuit on north wall\n- Compare insulated garage door quotes before Friday\n- Keep acoustic ceiling panels clear of overhead lighting tracks`,
    sampleTranscript: `[00:18] Contractor: We can run the dedicated 240-volt line along the north wall cleanly on Tuesday morning, takes about three hours.\n[00:55] Riley: Great—let's lock Tuesday 9 AM for the subpanel run. I'll compare the two insulated door quotes tonight and order the acoustic panels before Friday.`,
    starterProject: {
      title: 'Personal Projects & Research',
      icon: '🧭',
      outcome: 'Organize active life projects, saved articles, and weekly priorities without clutter.',
      nextAction: 'Compare quotes and confirm Tuesday morning schedule',
      tasks: [
        { title: 'Compare top two vendor quotes and confirm Tuesday slot', priority: 'high', durationMinutes: 45 },
        { title: 'Clip 3 reference articles into Library for weekend review', priority: 'medium', durationMinutes: 30 },
        { title: 'Plan next week top 3 personal priorities on Friday', priority: 'low', durationMinutes: 30 },
      ],
    },
  },
  software: {
    id: 'software',
    label: 'Software & Modding',
    shortLabel: 'Engineering',
    tagline: 'Specs, game/mod architecture, issue triage, GitHub & MCP agent tools.',
    defaultDeveloperTools: true,
    sampleMeetingTitle: 'AI Live Fleet Command & Release Gate Sync',
    sampleRoughNotes: `- Player Two tunnel latency looks solid (<180ms)\n- Need guard so ship captains ignore contradictory jump orders mid-docking\n- Ship patch v0.9.4 to testers Friday evening`,
    sampleTranscript: `[00:12] Riley: The Player Two tunnel into AI Live is responding fast—when I type a route for a ship captain, they acknowledge and plot course right away.\n[00:48] Dev Partner: Nice! One edge case I spotted: if the ship is mid-docking and gets a sector jump command, we should queue the jump until undock completes.\n[01:22] Riley: Good catch. Let's add a docking-state queue guard today, run a 20-minute siege test tomorrow, and cut v0.9.4 for testers on Friday.`,
    starterProject: {
      title: 'AI Live Mod & Release Roadmap',
      icon: '🚀',
      outcome: 'Ship reliable mod updates with clear architecture specs, bug triage, and verified builds.',
      nextAction: 'Add docking-state command queue guard before v0.9.4 build',
      tasks: [
        { title: 'Add docking-state queue guard for captain jump orders', priority: 'high', durationMinutes: 60 },
        { title: 'Run 20-minute siege & fleet command regression check', priority: 'medium', durationMinutes: 45 },
        { title: 'Package v0.9.4 release notes for Friday tester drop', priority: 'medium', durationMinutes: 30 },
      ],
    },
  },
};

export const EVERYDAY_HUB_IDS = [
  'daily-notes',
  'quick-capture',
  'import-notion',
  'settings',
] as const;

export const DEVELOPER_ONLY_HUB_IDS = [
  'agent-board',
  'new-board',
  'knowledge-graph',
  'notebooklm',
  'enterprise-hub',
  'typed-objects',
  'llm-wiki',
  'readiness',
  'github-hub',
  'external-databases',
  'discord-bots',
  'api-registry',
] as const;

export type HubItemId =
  | (typeof EVERYDAY_HUB_IDS)[number]
  | (typeof DEVELOPER_ONLY_HUB_IDS)[number];

export function resolveVisibleHubIds(developerToolsEnabled: boolean): HubItemId[] {
  if (developerToolsEnabled) {
    return [...EVERYDAY_HUB_IDS, ...DEVELOPER_ONLY_HUB_IDS];
  }
  return [...EVERYDAY_HUB_IDS];
}

export interface WorkspacePersonaPreferences {
  personaId: WorkspacePersonaId;
  developerToolsEnabled: boolean;
  onboardingCompleted: boolean;
}

export const DEFAULT_PERSONA_PREFERENCES: WorkspacePersonaPreferences = {
  personaId: 'business',
  developerToolsEnabled: false,
  onboardingCompleted: false,
};

export function applyPersonaSelection(
  personaId: WorkspacePersonaId
): WorkspacePersonaPreferences {
  const cfg = WORKSPACE_PERSONAS[personaId] ?? WORKSPACE_PERSONAS.business;
  return {
    personaId: cfg.id,
    developerToolsEnabled: cfg.defaultDeveloperTools,
    onboardingCompleted: true,
  };
}

/**
 * Translates engineering-heavy sync status strings into calm, plain-English copy
 * while preserving honest pending/offline/error states.
 */
export function formatPlainEnglishSyncLabel(rawSummary: string): string {
  const trimmed = (rawSummary || '').trim();
  if (!trimmed) return 'Private & saved';
  if (/e2ee vault synced/i.test(trimmed) || /^synced$/i.test(trimmed)) {
    return 'Private & saved';
  }
  if (/key mismatch/i.test(trimmed)) {
    return 'Vault locked — unlock to sync';
  }
  if (/failed attachment/i.test(trimmed)) {
    return trimmed.replace(/E2EE/gi, 'Private');
  }
  if (/pending/i.test(trimmed)) {
    return trimmed.replace(/E2EE/gi, 'Private');
  }
  if (/offline/i.test(trimmed)) {
    return 'Saved offline · syncs when online';
  }
  return trimmed.replace(/E2EE Vault/gi, 'Private workspace');
}

export interface MeetingActionItemDraft {
  id: string;
  title: string;
  owner: string;
  dueHint: string;
  durationMinutes: number;
  priority: LinearPriorityId;
  selected: boolean;
}

export interface MeetingSynthesisResult {
  title: string;
  executiveSummary: string;
  keyDecisions: string[];
  keyTakeaways: string[];
  actionItems: MeetingActionItemDraft[];
}

export interface MeetingSynthesisInput {
  meetingTitle?: string;
  roughNotes?: string;
  transcript?: string;
  projectName?: string;
}

function stripUnsafeMarkup(input: string): string {
  return (input || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/javascript:/gi, '')
    .trim();
}

export function validateMeetingSynthesisInput(
  input: MeetingSynthesisInput
):
  | {
      ok: true;
      meetingTitle: string;
      roughNotes: string;
      transcript: string;
      projectName: string;
    }
  | { ok: false; error: string } {
  const meetingTitle = stripUnsafeMarkup(input.meetingTitle || '').slice(0, 200);
  const roughNotes = stripUnsafeMarkup(input.roughNotes || '').slice(0, 24_000);
  const transcript = stripUnsafeMarkup(input.transcript || '').slice(0, 24_000);
  const projectName = stripUnsafeMarkup(input.projectName || '').slice(0, 140);

  if (roughNotes.length + transcript.length < 10) {
    return {
      ok: false,
      error: 'Record a voice segment or jot a few rough notes before generating a meeting summary.',
    };
  }

  return {
    ok: true,
    meetingTitle: meetingTitle || 'Meeting Summary',
    roughNotes,
    transcript,
    projectName,
  };
}

function normalizeDurationMinutes(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 30;
  if (num <= 20) return 15;
  if (num <= 37) return 30;
  if (num <= 52) return 45;
  if (num <= 75) return 60;
  return 90;
}

function normalizePriority(raw: unknown): LinearPriorityId {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'urgent') return 'urgent';
  if (val === 'high') return 'high';
  if (val === 'low') return 'low';
  return 'medium';
}

export function normalizeMeetingSynthesisPayload(
  raw: unknown,
  fallbackTitle: string
): MeetingSynthesisResult {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const cleanTitle =
    stripUnsafeMarkup(typeof obj.title === 'string' ? obj.title : '') ||
    stripUnsafeMarkup(fallbackTitle) ||
    'Meeting Summary';

  const executiveSummary =
    stripUnsafeMarkup(typeof obj.executiveSummary === 'string' ? obj.executiveSummary : '') ||
    'Captured meeting discussion, key decisions, and concrete follow-up actions.';

  const toCleanList = (arr: unknown, maxItems = 6): string[] => {
    if (!Array.isArray(arr)) return [];
    return arr
      .map((item) => stripUnsafeMarkup(typeof item === 'string' ? item : ''))
      .filter((s) => s.length > 0)
      .slice(0, maxItems);
  };

  const rawActions = Array.isArray(obj.actionItems) ? obj.actionItems : [];
  const actionItems: MeetingActionItemDraft[] = rawActions
    .map((entry, idx): MeetingActionItemDraft | null => {
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const title = stripUnsafeMarkup(typeof rec.title === 'string' ? rec.title : '').slice(0, 220);
      if (!title) return null;
      const owner =
        stripUnsafeMarkup(typeof rec.owner === 'string' ? rec.owner : '').slice(0, 60) || 'Me';
      const dueHint =
        stripUnsafeMarkup(typeof rec.dueHint === 'string' ? rec.dueHint : '').slice(0, 60) ||
        'This week';
      return {
        id: `mtg_act_${idx + 1}`,
        title,
        owner,
        dueHint,
        durationMinutes: normalizeDurationMinutes(rec.durationMinutes),
        priority: normalizePriority(rec.priority),
        selected: true,
      };
    })
    .filter((item): item is MeetingActionItemDraft => item !== null)
    .slice(0, 8);

  return {
    title: cleanTitle.slice(0, 180),
    executiveSummary: executiveSummary.slice(0, 1200),
    keyDecisions: toCleanList(obj.keyDecisions, 6),
    keyTakeaways: toCleanList(obj.keyTakeaways, 6),
    actionItems,
  };
}

export interface CompiledMeetingBlock {
  id?: string;
  actionItemId?: string;
  type: BlockType;
  content: string;
  checked?: boolean;
}

export function buildMeetingNoteBlocksFromSynthesis(
  synthesis: MeetingSynthesisResult,
  roughNotes: string,
  transcript: string
): CompiledMeetingBlock[] {
  const blocks: CompiledMeetingBlock[] = [
    {
      type: 'callout',
      content: synthesis.executiveSummary,
    },
  ];

  if (synthesis.keyDecisions.length > 0) {
    blocks.push({ type: 'heading2', content: 'Decisions Locked' });
    for (const dec of synthesis.keyDecisions) {
      blocks.push({ type: 'bulleted_list', content: dec });
    }
  }

  if (synthesis.actionItems.length > 0) {
    blocks.push({ type: 'heading2', content: 'Follow-Up Action Items' });
    for (let idx = 0; idx < synthesis.actionItems.length; idx += 1) {
      const item = synthesis.actionItems[idx];
      const metaParts = [item.owner, item.dueHint, `${item.durationMinutes}m`].filter(Boolean);
      const deterministicBlockId = `mblk_${Date.now().toString(36)}_${idx}_${Math.random()
        .toString(36)
        .slice(2, 5)}`;
      blocks.push({
        id: deterministicBlockId,
        actionItemId: item.id,
        type: 'todo',
        content: `${item.title} (${metaParts.join(' · ')})`,
        checked: false,
      });
    }
  }

  if (synthesis.keyTakeaways.length > 0) {
    blocks.push({ type: 'heading2', content: 'Key Takeaways' });
    for (const pt of synthesis.keyTakeaways) {
      blocks.push({ type: 'bulleted_list', content: pt });
    }
  }

  const trimmedNotes = stripUnsafeMarkup(roughNotes);
  if (trimmedNotes) {
    blocks.push({ type: 'heading2', content: 'Original Jotted Notes' });
    for (const line of trimmedNotes.split(/\r?\n/).map((l) => l.replace(/^[-*•]\s*/, '').trim())) {
      if (line) {
        blocks.push({ type: 'bulleted_list', content: line });
      }
    }
  }

  const trimmedTranscript = stripUnsafeMarkup(transcript);
  if (trimmedTranscript) {
    blocks.push({ type: 'heading2', content: 'Captured Transcript Excerpt' });
    blocks.push({
      type: 'quote',
      content: trimmedTranscript.slice(0, 2500),
    });
  }

  return blocks;
}
