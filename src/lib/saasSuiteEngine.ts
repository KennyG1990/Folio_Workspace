import type {
  BlockColor,
  BlockType,
  BookmarkEmbedMeta,
  DatabaseProperty,
  PropertyValue,
} from '../types/notion';
import type { WorkspacePersonaId } from './meetingAndPersonaEngine';
import {
  addDaysToDateKey,
  formatMinutesAsClock,
  type CalendarSlotInput,
  type LinearPriorityId,
  type TodayScheduledBlock,
  type WorkspaceActionableTask,
} from './todayAndLinearEngine';

export function sanitizePlainInput(value: unknown, maxLen = 600): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/(?:javascript|vbscript|data):/gi, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function containsUnsafeScheme(value: string): boolean {
  return /(?:javascript|vbscript|data)\s*:/i.test(value) || /<\s*script/i.test(value);
}

// ============================================================================
// 1. "Start Fresh with Jarvis" 30-Second Guided Onboarding
// ============================================================================

export interface StartFreshPresetPrompt {
  label: string;
  projectsAnswer: string;
  todayFocusAnswer: string;
}

export const START_FRESH_PERSONA_PRESETS: Record<WorkspacePersonaId, StartFreshPresetPrompt> = {
  business: {
    label: 'Client work & estimates',
    projectsAnswer: 'Northstar Kitchen Remodel and Q1 Client Proposals',
    todayFocusAnswer: 'Send the revised Phase 1 estimate PDF before 2 PM',
  },
  creator: {
    label: 'YouTube & sponsor pipeline',
    projectsAnswer: 'December Deep-Dive Video Series and Sponsor Deliverables',
    todayFocusAnswer: 'Lock the opening 90-second hook and record voiceover',
  },
  personal: {
    label: 'Home plans & research',
    projectsAnswer: 'Spring Trip Itinerary and Reading & Research Notes',
    todayFocusAnswer: 'Compare flight options and finalize lodging dates',
  },
  software: {
    label: 'App & mod shipping',
    projectsAnswer: 'AI Live Fleet Command Mod and Friday Tester Release',
    todayFocusAnswer: 'Add captain docking queue guard and run a 20m smoke check',
  },
};

export interface StartFreshValidatedInput {
  personaId: WorkspacePersonaId;
  projectsAnswer: string;
  todayFocusAnswer: string;
}

export interface StartFreshTaskSeed {
  title: string;
  priority: LinearPriorityId;
  durationMinutes: number;
}

export interface StartFreshProjectSeed {
  title: string;
  icon: string;
  outcome: string;
  nextAction: string;
  tasks: StartFreshTaskSeed[];
}

export interface StartFreshFocusBlockSeed {
  title: string;
  projectTitle: string;
  startMinutes: number;
  durationMinutes: number;
  priority: LinearPriorityId;
}

export interface StartFreshWorkspacePlan {
  welcomeHeadline: string;
  jarvisSpokenSummary: string;
  intakeBoardTitle: string;
  projects: StartFreshProjectSeed[];
  todayFocusBlocks: StartFreshFocusBlockSeed[];
  jarvisMemories: string[];
}

const VALID_PERSONA_IDS: readonly WorkspacePersonaId[] = [
  'business',
  'creator',
  'personal',
  'software',
];

export function validateStartFreshInput(
  raw: Record<string, unknown>
): { ok: true; input: StartFreshValidatedInput } | { ok: false; error: string } {
  const rawProjects = typeof raw.projectsAnswer === 'string' ? raw.projectsAnswer : '';
  const rawFocus = typeof raw.todayFocusAnswer === 'string' ? raw.todayFocusAnswer : '';
  if (containsUnsafeScheme(rawProjects) || containsUnsafeScheme(rawFocus)) {
    return { ok: false, error: 'Please enter plain text without script or unsafe link schemes.' };
  }

  const projectsAnswer = sanitizePlainInput(rawProjects, 400);
  const todayFocusAnswer = sanitizePlainInput(rawFocus, 300);

  if (projectsAnswer.length < 2) {
    return {
      ok: false,
      error: 'Tell Jarvis at least 1 project on your plate right now so he can build your workspace.',
    };
  }

  const rawPersona = typeof raw.personaId === 'string' ? raw.personaId : 'business';
  const personaId: WorkspacePersonaId = (VALID_PERSONA_IDS as readonly string[]).includes(rawPersona)
    ? (rawPersona as WorkspacePersonaId)
    : 'business';

  return {
    ok: true,
    input: {
      personaId,
      projectsAnswer,
      todayFocusAnswer,
    },
  };
}

function splitProjectTitlesFromAnswer(projectsAnswer: string): string[] {
  const parts = projectsAnswer
    .split(/(?:\r?\n|,|;|\s+\band\b\s+|\s*&\s*(?=[A-Z0-9]))/i)
    .map((item) => sanitizePlainInput(item.replace(/^[-*•\d.)\s]+/, ''), 80))
    .filter((item) => item.length >= 2);

  if (parts.length === 0) {
    return [sanitizePlainInput(projectsAnswer, 80) || 'Main Priority Project'];
  }
  return parts.slice(0, 2);
}

const PROJECT_ICONS_BY_PERSONA: Record<WorkspacePersonaId, [string, string]> = {
  business: ['💼', '📋'],
  creator: ['🎬', '✨'],
  personal: ['🌿', '📚'],
  software: ['🚀', '🛠️'],
};

const INTAKE_TITLES_BY_PERSONA: Record<WorkspacePersonaId, string> = {
  business: 'Client Inquiries & Requests',
  creator: 'Sponsor & Listener Submissions',
  personal: 'Ideas & Reading Inbox',
  software: 'Bug Reports & Tester Feedback',
};

export function buildDeterministicStartFreshPlan(
  input: StartFreshValidatedInput
): StartFreshWorkspacePlan {
  const titles = splitProjectTitlesFromAnswer(input.projectsAnswer);
  const icons = PROJECT_ICONS_BY_PERSONA[input.personaId] || ['📁', '📋'];
  const primaryFocus =
    input.todayFocusAnswer ||
    `Complete the next clear milestone for ${titles[0]}`;

  const projects: StartFreshProjectSeed[] = titles.map((title, idx) => {
    const isPrimary = idx === 0;
    const nextAction = isPrimary
      ? primaryFocus
      : `Outline top 3 deliverables and timeline for ${title}`;
    return {
      title,
      icon: icons[idx % icons.length],
      outcome: `Keep ${title} organized in one calm place with clear next steps and zero clutter.`,
      nextAction,
      tasks: isPrimary
        ? [
            { title: primaryFocus, priority: 'high', durationMinutes: 60 },
            {
              title: `Review open questions and upcoming dates for ${title}`,
              priority: 'medium',
              durationMinutes: 30,
            },
            {
              title: `Share quick progress update or next step on ${title}`,
              priority: 'low',
              durationMinutes: 30,
            },
          ]
        : [
            {
              title: `Outline top 3 deliverables and timeline for ${title}`,
              priority: 'medium',
              durationMinutes: 45,
            },
            {
              title: `Capture key notes and reference links for ${title}`,
              priority: 'low',
              durationMinutes: 30,
            },
          ],
    };
  });

  const todayFocusBlocks: StartFreshFocusBlockSeed[] = [
    {
      title: primaryFocus,
      projectTitle: projects[0].title,
      startMinutes: 9 * 60 + 30,
      durationMinutes: 60,
      priority: 'high',
    },
    {
      title:
        projects.length > 1
          ? projects[1].nextAction
          : `Review open questions and upcoming dates for ${projects[0].title}`,
      projectTitle: projects.length > 1 ? projects[1].title : projects[0].title,
      startMinutes: 11 * 60,
      durationMinutes: 45,
      priority: 'medium',
    },
  ];

  const intakeBoardTitle = INTAKE_TITLES_BY_PERSONA[input.personaId];
  const projectSummaryList = projects.map((p) => p.title).join(' and ');

  return {
    welcomeHeadline: `Your clean workspace for ${projectSummaryList} is ready.`,
    jarvisSpokenSummary: `All set. I cleared away the sample clutter, created ${
      projects.length === 1 ? `your project ${projects[0].title}` : `your projects ${projectSummaryList}`
    }, set up a shareable ${intakeBoardTitle} board, and protected focus time today for "${primaryFocus}".`,
    intakeBoardTitle,
    projects,
    todayFocusBlocks,
    jarvisMemories: [
      `Active projects on plate: ${projectSummaryList}.`,
      `Primary focus goal: ${primaryFocus}.`,
      `Workspace style: ${input.personaId} mode.`,
    ],
  };
}

export function normalizeProjectIcon(rawIcon: unknown, fallbackIcon: string): string {
  const cleaned = sanitizePlainInput(rawIcon, 24).trim();
  if (!cleaned) return fallbackIcon;
  if (/^[a-zA-Z0-9 _-]+$/.test(cleaned)) {
    const key = cleaned.toLowerCase();
    if (key.includes('home') || key.includes('house') || key.includes('kitchen')) return '🏠';
    if (key.includes('brief') || key.includes('work') || key.includes('client') || key.includes('business')) return '💼';
    if (key.includes('vid') || key.includes('film') || key.includes('camera') || key.includes('youtube')) return '🎬';
    if (key.includes('mic') || key.includes('pod') || key.includes('audio')) return '🎙️';
    if (key.includes('code') || key.includes('dev') || key.includes('app') || key.includes('mod')) return '⚡';
    if (key.includes('rocket') || key.includes('ship') || key.includes('launch')) return '🚀';
    if (key.includes('book') || key.includes('read') || key.includes('note') || key.includes('doc')) return '📚';
    if (key.includes('cal') || key.includes('plan') || key.includes('trip')) return '📅';
    return fallbackIcon;
  }
  return Array.from(cleaned)[0] || fallbackIcon;
}

export function normalizeStartFreshPlan(
  raw: Record<string, unknown>,
  fallbackInput: StartFreshValidatedInput
): StartFreshWorkspacePlan {
  const fallback = buildDeterministicStartFreshPlan(fallbackInput);
  const rawProjects = Array.isArray(raw.projects) ? raw.projects : [];

  const projects: StartFreshProjectSeed[] = rawProjects
    .slice(0, 3)
    .map((item, idx): StartFreshProjectSeed | null => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const title = sanitizePlainInput(rec.title, 80);
      if (!title) return null;
      const defaultIcon = PROJECT_ICONS_BY_PERSONA[fallbackInput.personaId][idx % 2];
      const icon = normalizeProjectIcon(rec.icon, defaultIcon);
      const outcome =
        sanitizePlainInput(rec.outcome, 200) ||
        `Move ${title} forward with clear milestones and calm daily execution.`;
      const rawTasks = Array.isArray(rec.tasks) ? rec.tasks : [];
      const tasks: StartFreshTaskSeed[] = rawTasks
        .slice(0, 4)
        .map((t): StartFreshTaskSeed | null => {
          if (!t || typeof t !== 'object') return null;
          const tr = t as Record<string, unknown>;
          const taskTitle = sanitizePlainInput(tr.title, 140);
          if (!taskTitle) return null;
          const pRaw = typeof tr.priority === 'string' ? tr.priority.toLowerCase() : 'medium';
          const priority: LinearPriorityId =
            pRaw === 'urgent' || pRaw === 'high' || pRaw === 'medium' || pRaw === 'low'
              ? pRaw
              : 'medium';
          const durRaw = Number(tr.durationMinutes);
          const durationMinutes = Number.isFinite(durRaw)
            ? Math.max(15, Math.min(120, Math.round(durRaw / 15) * 15))
            : 45;
          return { title: taskTitle, priority, durationMinutes };
        })
        .filter((t): t is StartFreshTaskSeed => t !== null);

      const ensuredTasks: StartFreshTaskSeed[] =
        tasks.length > 0
          ? tasks
          : [{ title: `Define next concrete deliverable for ${title}`, priority: 'high', durationMinutes: 45 }];

      const nextAction = sanitizePlainInput(rec.nextAction, 140) || ensuredTasks[0].title;
      return { title, icon, outcome, nextAction, tasks: ensuredTasks };
    })
    .filter((p): p is StartFreshProjectSeed => p !== null);

  const finalProjects = projects.length > 0 ? projects : fallback.projects;

  const rawBlocks = Array.isArray(raw.todayFocusBlocks) ? raw.todayFocusBlocks : [];
  const todayFocusBlocks: StartFreshFocusBlockSeed[] = rawBlocks
    .slice(0, 3)
    .map((b, idx): StartFreshFocusBlockSeed | null => {
      if (!b || typeof b !== 'object') return null;
      const br = b as Record<string, unknown>;
      const title = sanitizePlainInput(br.title, 140);
      if (!title) return null;
      const projectTitle = sanitizePlainInput(br.projectTitle, 80) || finalProjects[0].title;
      const startRaw = Number(br.startMinutes);
      const startMinutes = Number.isFinite(startRaw)
        ? Math.max(6 * 60, Math.min(20 * 60, Math.round(startRaw / 15) * 15))
        : 9 * 60 + 30 + idx * 90;
      const durRaw = Number(br.durationMinutes);
      const durationMinutes = Number.isFinite(durRaw)
        ? Math.max(15, Math.min(120, Math.round(durRaw / 15) * 15))
        : 45;
      const pRaw = typeof br.priority === 'string' ? br.priority.toLowerCase() : 'high';
      const priority: LinearPriorityId =
        pRaw === 'urgent' || pRaw === 'high' || pRaw === 'medium' || pRaw === 'low'
          ? pRaw
          : 'high';
      return { title, projectTitle, startMinutes, durationMinutes, priority };
    })
    .filter((b): b is StartFreshFocusBlockSeed => b !== null);

  return {
    welcomeHeadline: sanitizePlainInput(raw.welcomeHeadline, 140) || fallback.welcomeHeadline,
    jarvisSpokenSummary:
      sanitizePlainInput(raw.jarvisSpokenSummary, 320) || fallback.jarvisSpokenSummary,
    intakeBoardTitle:
      sanitizePlainInput(raw.intakeBoardTitle, 80) || fallback.intakeBoardTitle,
    projects: finalProjects,
    todayFocusBlocks: todayFocusBlocks.length > 0 ? todayFocusBlocks : fallback.todayFocusBlocks,
    jarvisMemories: fallback.jarvisMemories,
  };
}

// ============================================================================
// 2. Tally / Typeform-Style 1-Click Public Intake Forms for Boards
// ============================================================================

export type PublicFormFieldKind =
  | 'title'
  | 'text'
  | 'email'
  | 'phone'
  | 'url'
  | 'number'
  | 'date'
  | 'select'
  | 'multi_select'
  | 'checkbox';

export interface PublicFormFieldSpec {
  id: string;
  name: string;
  kind: PublicFormFieldKind;
  required: boolean;
  options?: string[];
  placeholder?: string;
}

const EXCLUDED_PUBLIC_PROP_TYPES = new Set([
  'unique_id',
  'created_time',
  'last_edited_time',
  'formula',
  'relation',
  'rollup',
  'button',
  'files',
  'person',
]);

export function buildPublicFormFieldsFromDatabase(
  properties: DatabaseProperty[]
): PublicFormFieldSpec[] {
  const fields: PublicFormFieldSpec[] = [];
  for (const prop of properties) {
    if (!prop || prop.sensitive || prop.hidden) continue;
    if (EXCLUDED_PUBLIC_PROP_TYPES.has(prop.type)) continue;

    if (prop.type === 'title') {
      fields.unshift({
        id: prop.id,
        name: sanitizePlainInput(prop.name, 80) || 'Name or Request Title',
        kind: 'title',
        required: true,
        placeholder: 'Short summary or your name',
      });
      continue;
    }

    // Keep workflow Status internal so external submitters don't set "Done" on new intake rows,
    // unless the user explicitly named a select field for category/topic.
    if (prop.type === 'status') {
      continue;
    }

    if (prop.type === 'select' || prop.type === 'multi_select') {
      const options = (prop.options || [])
        .map((opt) => sanitizePlainInput(opt, 60))
        .filter(Boolean)
        .slice(0, 20);
      fields.push({
        id: prop.id,
        name: sanitizePlainInput(prop.name, 80) || 'Category',
        kind: prop.type,
        required: false,
        options,
      });
      continue;
    }

    if (
      prop.type === 'email' ||
      prop.type === 'phone' ||
      prop.type === 'url' ||
      prop.type === 'number' ||
      prop.type === 'date' ||
      prop.type === 'checkbox'
    ) {
      fields.push({
        id: prop.id,
        name: sanitizePlainInput(prop.name, 80) || prop.type,
        kind: prop.type,
        required: false,
      });
    }
  }

  if (!fields.some((f) => f.kind === 'title')) {
    fields.unshift({
      id: 'title',
      name: 'Request or Name',
      kind: 'title',
      required: true,
      placeholder: 'How can we help?',
    });
  }

  return fields.slice(0, 12);
}

export interface ValidatedPublicFormSubmission {
  title: string;
  properties: Record<string, PropertyValue>;
  submitterEmail: string;
  notes: string;
}

export function validatePublicFormGuestSubmission(
  fields: PublicFormFieldSpec[],
  rawValues: Record<string, unknown>,
  rawSubmitterEmail?: unknown,
  rawNotes?: unknown
): { ok: true; submission: ValidatedPublicFormSubmission } | { ok: false; error: string } {
  const properties: Record<string, PropertyValue> = {};
  let resolvedTitle = '';

  for (const field of fields) {
    const rawVal = rawValues[field.id];

    if (typeof rawVal === 'string' && containsUnsafeScheme(rawVal)) {
      return { ok: false, error: `Invalid content in "${field.name}".` };
    }

    if (field.kind === 'checkbox') {
      properties[field.id] = Boolean(rawVal);
      continue;
    }

    if (field.kind === 'multi_select') {
      const arr = Array.isArray(rawVal)
        ? rawVal.map((item) => sanitizePlainInput(item, 60)).filter(Boolean)
        : typeof rawVal === 'string' && rawVal.trim()
          ? [sanitizePlainInput(rawVal, 60)]
          : [];
      const allowed = field.options && field.options.length > 0 ? new Set(field.options) : null;
      const filtered = allowed ? arr.filter((v) => allowed.has(v)) : arr;
      if (field.required && filtered.length === 0) {
        return { ok: false, error: `"${field.name}" is required.` };
      }
      properties[field.id] = filtered;
      continue;
    }

    if (field.kind === 'number') {
      if (rawVal === '' || rawVal === undefined || rawVal === null) {
        if (field.required) {
          return { ok: false, error: `"${field.name}" is required.` };
        }
        continue;
      }
      const num = Number(rawVal);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `"${field.name}" must be a valid number.` };
      }
      properties[field.id] = num;
      continue;
    }

    const strVal = sanitizePlainInput(rawVal, field.kind === 'title' ? 200 : 1000);
    if (field.required && !strVal) {
      return { ok: false, error: `"${field.name}" is required.` };
    }
    if (!strVal) continue;

    if (field.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(strVal)) {
      return { ok: false, error: `Please enter a valid email address for "${field.name}".` };
    }

    if (field.kind === 'url') {
      try {
        const parsed = new URL(strVal);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return { ok: false, error: `"${field.name}" must be an http or https link.` };
        }
      } catch {
        return { ok: false, error: `"${field.name}" must be a full web link (https://...).` };
      }
    }

    if (field.kind === 'select' && field.options && field.options.length > 0) {
      if (!field.options.includes(strVal)) {
        return { ok: false, error: `Please choose a valid option for "${field.name}".` };
      }
    }

    properties[field.id] = strVal;
    if (field.kind === 'title') {
      resolvedTitle = strVal;
    }
  }

  if (!resolvedTitle) {
    return { ok: false, error: 'Please provide a title or name for your submission.' };
  }

  if (typeof rawSubmitterEmail === 'string' && containsUnsafeScheme(rawSubmitterEmail)) {
    return { ok: false, error: 'Invalid contact email.' };
  }
  const submitterEmail = sanitizePlainInput(rawSubmitterEmail, 160);
  if (submitterEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submitterEmail)) {
    return { ok: false, error: 'Please enter a valid contact email address.' };
  }

  if (typeof rawNotes === 'string' && containsUnsafeScheme(rawNotes)) {
    return { ok: false, error: 'Additional details cannot contain script or unsafe links.' };
  }
  const notes = sanitizePlainInput(rawNotes, 3000);

  return {
    ok: true,
    submission: {
      title: resolvedTitle,
      properties,
      submitterEmail,
      notes,
    },
  };
}

// ============================================================================
// 3. Calendly / Cal.com-Style Shareable Booking Page Respecting Focus Blocks
// ============================================================================

export interface AnonymizedBusyInterval {
  dateKey: string; // YYYY-MM-DD
  startMinutes: number;
  endMinutes: number;
  source: 'focus' | 'calendar';
}

export interface BookingProfileConfig {
  title: string;
  hostName: string;
  description: string;
  durationMinutes: 15 | 30 | 45 | 60;
  dayStartMinutes: number;
  dayEndMinutes: number;
  protectFocusBlocks: boolean;
}

export interface ConfirmedGuestBookingSlot {
  id: string;
  dateKey: string;
  startMinutes: number;
  durationMinutes: number;
}

export interface ComputedBookingSlot {
  startMinutes: number;
  endMinutes: number;
  label: string;
}

export interface BookingAvailabilityResult {
  dateKey: string;
  availableSlots: ComputedBookingSlot[];
  protectedByFocusCount: number;
  protectedByCalendarCount: number;
  alreadyBookedCount: number;
}

export function buildAnonymizedBusyIntervals(
  blocksByDate: Record<string, TodayScheduledBlock[]>,
  calendarEvents: CalendarSlotInput[],
  protectFocusBlocks: boolean
): AnonymizedBusyInterval[] {
  const intervals: AnonymizedBusyInterval[] = [];

  if (protectFocusBlocks) {
    for (const [dateKey, blocks] of Object.entries(blocksByDate || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (!block || block.completed) continue;
        const start = Math.max(0, Math.min(24 * 60 - 15, Math.round(block.startMinutes)));
        const dur = Math.max(15, Math.min(240, Math.round(block.durationMinutes)));
        intervals.push({
          dateKey,
          startMinutes: start,
          endMinutes: Math.min(24 * 60, start + dur),
          source: 'focus',
        });
      }
    }
  }

  for (const ev of calendarEvents || []) {
    if (!ev || !ev.startIso) continue;
    const startDt = new Date(ev.startIso);
    if (Number.isNaN(startDt.getTime())) continue;
    const y = startDt.getFullYear();
    const m = String(startDt.getMonth() + 1).padStart(2, '0');
    const d = String(startDt.getDate()).padStart(2, '0');
    const dateKey = `${y}-${m}-${d}`;
    const startMinutes = startDt.getHours() * 60 + startDt.getMinutes();
    let endMinutes = startMinutes + 30;
    if (ev.endIso) {
      const endDt = new Date(ev.endIso);
      if (!Number.isNaN(endDt.getTime())) {
        const computedEnd = endDt.getHours() * 60 + endDt.getMinutes();
        if (computedEnd > startMinutes) {
          endMinutes = computedEnd;
        }
      }
    }
    intervals.push({
      dateKey,
      startMinutes,
      endMinutes: Math.min(24 * 60, endMinutes),
      source: 'calendar',
    });
  }

  return intervals;
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function computeAvailableBookingSlots(params: {
  dateKey: string;
  config: BookingProfileConfig;
  busyIntervals: AnonymizedBusyInterval[];
  confirmedBookings: ConfirmedGuestBookingSlot[];
}): BookingAvailabilityResult {
  const { dateKey, config, busyIntervals, confirmedBookings } = params;
  const duration = config.durationMinutes || 30;
  const step = duration <= 30 ? 30 : duration;
  const dayStart = Math.max(0, Math.min(22 * 60, config.dayStartMinutes));
  const dayEnd = Math.max(dayStart + duration, Math.min(23 * 60 + 30, config.dayEndMinutes));

  const sameDayBusy = (busyIntervals || []).filter((item) => item.dateKey === dateKey);
  const sameDayBooked = (confirmedBookings || []).filter((item) => item.dateKey === dateKey);

  const availableSlots: ComputedBookingSlot[] = [];
  let protectedByFocusCount = 0;
  let protectedByCalendarCount = 0;
  let alreadyBookedCount = 0;

  for (let start = dayStart; start + duration <= dayEnd; start += step) {
    const end = start + duration;

    const bookedHit = sameDayBooked.some((b) =>
      rangesOverlap(start, end, b.startMinutes, b.startMinutes + b.durationMinutes)
    );
    if (bookedHit) {
      alreadyBookedCount += 1;
      continue;
    }

    const focusHit =
      config.protectFocusBlocks &&
      sameDayBusy.some(
        (b) => b.source === 'focus' && rangesOverlap(start, end, b.startMinutes, b.endMinutes)
      );
    if (focusHit) {
      protectedByFocusCount += 1;
      continue;
    }

    const calHit = sameDayBusy.some(
      (b) => b.source === 'calendar' && rangesOverlap(start, end, b.startMinutes, b.endMinutes)
    );
    if (calHit) {
      protectedByCalendarCount += 1;
      continue;
    }

    availableSlots.push({
      startMinutes: start,
      endMinutes: end,
      label: `${formatMinutesAsClock(start)} – ${formatMinutesAsClock(end)}`,
    });
  }

  return {
    dateKey,
    availableSlots,
    protectedByFocusCount,
    protectedByCalendarCount,
    alreadyBookedCount,
  };
}

export function hasBookingSlotConflict(params: {
  dateKey: string;
  startMinutes: number;
  durationMinutes: number;
  config: BookingProfileConfig;
  busyIntervals: AnonymizedBusyInterval[];
  confirmedBookings: ConfirmedGuestBookingSlot[];
}): { conflict: boolean; reason?: string } {
  const { dateKey, startMinutes, durationMinutes, config, busyIntervals, confirmedBookings } = params;
  const endMinutes = startMinutes + durationMinutes;

  if (startMinutes < config.dayStartMinutes || endMinutes > config.dayEndMinutes) {
    return { conflict: true, reason: 'Selected time is outside available booking hours.' };
  }

  for (const booked of confirmedBookings) {
    if (
      booked.dateKey === dateKey &&
      rangesOverlap(
        startMinutes,
        endMinutes,
        booked.startMinutes,
        booked.startMinutes + booked.durationMinutes
      )
    ) {
      return { conflict: true, reason: 'That time slot was just booked. Please pick another open time.' };
    }
  }

  for (const busy of busyIntervals) {
    if (busy.dateKey !== dateKey) continue;
    if (busy.source === 'focus' && !config.protectFocusBlocks) continue;
    if (rangesOverlap(startMinutes, endMinutes, busy.startMinutes, busy.endMinutes)) {
      return { conflict: true, reason: 'That time slot is no longer available.' };
    }
  }

  return { conflict: false };
}

export interface ValidatedGuestBookingInput {
  dateKey: string;
  startMinutes: number;
  guestName: string;
  guestEmail: string;
  topic: string;
}

export function validateGuestBookingInput(
  raw: Record<string, unknown>
): { ok: true; booking: ValidatedGuestBookingInput } | { ok: false; error: string } {
  const rawName = typeof raw.guestName === 'string' ? raw.guestName : '';
  const rawEmail = typeof raw.guestEmail === 'string' ? raw.guestEmail : '';
  const rawTopic = typeof raw.topic === 'string' ? raw.topic : '';

  if (
    containsUnsafeScheme(rawName) ||
    containsUnsafeScheme(rawEmail) ||
    containsUnsafeScheme(rawTopic)
  ) {
    return { ok: false, error: 'Booking details cannot contain scripts or unsafe link schemes.' };
  }

  const dateKey = typeof raw.dateKey === 'string' ? raw.dateKey.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return { ok: false, error: 'Please select a valid booking date.' };
  }

  const startMinutes = Number(raw.startMinutes);
  if (!Number.isFinite(startMinutes) || startMinutes < 0 || startMinutes > 23 * 60 + 45) {
    return { ok: false, error: 'Please select a valid time slot.' };
  }

  const guestName = sanitizePlainInput(rawName, 120);
  if (guestName.length < 2) {
    return { ok: false, error: 'Please enter your name.' };
  }

  const guestEmail = sanitizePlainInput(rawEmail, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)) {
    return { ok: false, error: 'Please enter a valid email address so we can confirm your time.' };
  }

  const topic = sanitizePlainInput(rawTopic, 500) || 'Quick catch-up';

  return {
    ok: true,
    booking: {
      dateKey,
      startMinutes: Math.round(startMinutes),
      guestName,
      guestEmail,
      topic,
    },
  };
}

// ============================================================================
// 4. Friday "Weekly Reset" Coach (Calm Review, Zero Streaks)
// ============================================================================

export type RolloverTriageAction = 'split_30m' | 'move_monday' | 'drop';

export interface WeeklyResetSummary {
  completedBlocksCount: number;
  completedMinutes: number;
  completedTitles: string[];
  chronicRollovers: TodayScheduledBlock[];
  gentleRollovers: TodayScheduledBlock[];
  suggestedMondayPriorities: string[];
}

export function resolveNextMondayDateKey(fromDateKey: string): string {
  const parts = fromDateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return addDaysToDateKey(fromDateKey, 3);
  }
  const dt = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  const dayOfWeek = dt.getDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
  const daysUntilMonday = dayOfWeek === 0 ? 1 : 8 - dayOfWeek;
  return addDaysToDateKey(fromDateKey, daysUntilMonday);
}

export function buildWeeklyResetSummary(
  blocksByDate: Record<string, TodayScheduledBlock[]>,
  actionableTasks: WorkspaceActionableTask[]
): WeeklyResetSummary {
  let completedBlocksCount = 0;
  let completedMinutes = 0;
  const completedSet = new Set<string>();
  const chronicMap = new Map<string, TodayScheduledBlock>();
  const gentleMap = new Map<string, TodayScheduledBlock>();

  for (const blocks of Object.values(blocksByDate || {})) {
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      if (!block) continue;
      if (block.completed) {
        completedBlocksCount += 1;
        completedMinutes += Math.max(15, block.durationMinutes || 30);
        if (block.title) completedSet.add(block.title);
      } else if ((block.rolledOverCount || 0) >= 3) {
        chronicMap.set(block.id, block);
      } else if ((block.rolledOverCount || 0) >= 1) {
        gentleMap.set(block.id, block);
      }
    }
  }

  for (const task of actionableTasks || []) {
    if (task.completed && task.title) {
      completedSet.add(task.title);
    }
  }

  const suggestedMondayPriorities = (actionableTasks || [])
    .filter((t) => !t.completed)
    .slice(0, 5)
    .map((t) => t.title);

  return {
    completedBlocksCount,
    completedMinutes,
    completedTitles: Array.from(completedSet).slice(0, 10),
    chronicRollovers: Array.from(chronicMap.values()),
    gentleRollovers: Array.from(gentleMap.values()),
    suggestedMondayPriorities,
  };
}

export function applyRolloverTriageAction(
  block: TodayScheduledBlock,
  action: RolloverTriageAction,
  mondayDateKey: string
): TodayScheduledBlock | null {
  if (action === 'drop') {
    return null;
  }

  const baseTitle = block.title.replace(/^First 30m step:\s*/i, '').trim();
  if (action === 'split_30m') {
    return {
      ...block,
      dateKey: mondayDateKey,
      title: `First 30m step: ${baseTitle}`,
      durationMinutes: 30,
      rolledOverCount: 0,
    };
  }

  return {
    ...block,
    dateKey: mondayDateKey,
    rolledOverCount: 0,
  };
}

export interface ResetNoteSeedBlock {
  type: BlockType;
  content: string;
  checked?: boolean;
  icon?: string;
  bgColor?: BlockColor;
  embedMeta?: BookmarkEmbedMeta;
}

export function buildWeeklyResetNoteBlocks(params: {
  weekLabel: string;
  completedTitles: string[];
  triageDecisions: Array<{ title: string; decisionLabel: string }>;
  mondayPriorities: string[];
}): ResetNoteSeedBlock[] {
  const blocks: ResetNoteSeedBlock[] = [
    {
      type: 'callout',
      icon: '🌿',
      bgColor: 'green',
      content: `Weekly Reset (${params.weekLabel}) — Deck cleared calmly with ${params.completedTitles.length} finished win${params.completedTitles.length === 1 ? '' : 's'} and ${params.mondayPriorities.length} focused priorit${params.mondayPriorities.length === 1 ? 'y' : 'ies'} for Monday.`,
    },
    {
      type: 'heading2',
      content: 'What Moved Forward This Week',
    },
  ];

  if (params.completedTitles.length === 0) {
    blocks.push({
      type: 'bulleted_list',
      content: 'Cleared space and organized active priorities for a fresh start.',
    });
  } else {
    for (const title of params.completedTitles.slice(0, 8)) {
      blocks.push({ type: 'bulleted_list', content: title });
    }
  }

  if (params.triageDecisions.length > 0) {
    blocks.push({
      type: 'heading2',
      content: 'Rolled-Over Tasks Cleared',
    });
    for (const item of params.triageDecisions) {
      blocks.push({
        type: 'bulleted_list',
        content: `${item.title} — ${item.decisionLabel}`,
      });
    }
  }

  blocks.push({
    type: 'heading2',
    content: 'Monday Top 3 Focus Deck',
  });

  for (const goal of params.mondayPriorities.slice(0, 3)) {
    blocks.push({
      type: 'todo',
      content: goal,
      checked: false,
    });
  }

  return blocks;
}

// ============================================================================
// 5. Loom-Style Quick Voice & Screen Walkthroughs on Any Page
// ============================================================================

export function generateSampleWalkthroughWavBase64(): string {
  const sampleRate = 8000;
  const durationSec = 1.0;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = numSamples * 2; // 16-bit mono
  const totalBytes = 44 + dataBytes;
  const buffer = new Uint8Array(totalBytes);
  const view = new DataView(buffer.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      buffer[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, totalBytes - 8, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM = 1
  view.setUint16(22, 1, true); // Mono = 1
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const freq = t < 0.5 ? 523.25 : 659.25; // C5 -> E5 warm chime
    const envelope = Math.min(1, t * 20) * Math.exp(-t * 2.4);
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.35 * envelope;
    const pcm16 = Math.max(-32767, Math.min(32767, Math.round(sample * 32767)));
    view.setInt16(44 + i * 2, pcm16, true);
  }

  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < buffer.length; i += 1) {
    binary += String.fromCharCode(buffer[i]);
  }
  return btoa(binary);
}

export interface ValidatedWalkthroughUpload {
  title: string;
  kind: 'video' | 'audio';
  extension: 'webm' | 'wav';
  mimeType: 'video/webm' | 'audio/wav';
  base64Data: string;
  durationSeconds: number;
  transcript: string;
}

export function validateWalkthroughUploadInput(
  raw: Record<string, unknown>
): { ok: true; clip: ValidatedWalkthroughUpload } | { ok: false; error: string } {
  const rawTitle = typeof raw.title === 'string' ? raw.title : 'Quick Walkthrough Clip';
  const rawTranscript = typeof raw.transcript === 'string' ? raw.transcript : '';
  if (containsUnsafeScheme(rawTitle) || containsUnsafeScheme(rawTranscript)) {
    return { ok: false, error: 'Clip title or transcript contains unsupported script content.' };
  }

  const kind: 'video' | 'audio' = raw.kind === 'video' ? 'video' : 'audio';
  const rawMime = typeof raw.mimeType === 'string' ? raw.mimeType.toLowerCase() : '';
  const extension: 'webm' | 'wav' =
    kind === 'video' || rawMime.includes('webm') ? 'webm' : 'wav';
  const mimeType: 'video/webm' | 'audio/wav' =
    extension === 'webm' ? 'video/webm' : 'audio/wav';

  const rawBase64 = typeof raw.base64Data === 'string' ? raw.base64Data.trim() : '';
  const strippedBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');
  if (!strippedBase64 || strippedBase64.length < 32) {
    return { ok: false, error: 'Recording data is empty. Please record or choose a clip first.' };
  }
  if (strippedBase64.length > 24 * 1024 * 1024) {
    return { ok: false, error: 'Walkthrough clip exceeds the 18 MB inline page limit.' };
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(strippedBase64)) {
    return { ok: false, error: 'Invalid media encoding.' };
  }

  const durRaw = Number(raw.durationSeconds);
  const durationSeconds = Number.isFinite(durRaw)
    ? Math.max(1, Math.min(600, Math.round(durRaw)))
    : 12;

  return {
    ok: true,
    clip: {
      title: sanitizePlainInput(rawTitle, 140) || 'Quick Walkthrough Clip',
      kind,
      extension,
      mimeType,
      base64Data: strippedBase64.replace(/\s+/g, ''),
      durationSeconds,
      transcript: sanitizePlainInput(rawTranscript, 4000),
    },
  };
}

export function buildWalkthroughPageBlocks(params: {
  title: string;
  mediaUrl: string;
  kind: 'video' | 'audio';
  durationSeconds: number;
  transcript: string;
}): ResetNoteSeedBlock[] {
  const cleanTitle = sanitizePlainInput(params.title, 140) || 'Quick Walkthrough Clip';
  const cleanTranscript = sanitizePlainInput(params.transcript, 4000);
  const durLabel = `${Math.floor(params.durationSeconds / 60)}:${String(
    params.durationSeconds % 60
  ).padStart(2, '0')}`;

  const blocks: ResetNoteSeedBlock[] = [
    {
      type: 'embed',
      content: params.mediaUrl,
      embedMeta: {
        url: params.mediaUrl,
        title: `${cleanTitle} (${durLabel})`,
        caption: `${params.kind === 'video' ? 'Screen & voice walkthrough' : 'Voice walkthrough'} · ${durLabel} · Searchable by Jarvis`,
        mediaKind: params.kind,
      },
    },
  ];

  if (cleanTranscript) {
    blocks.push({
      type: 'callout',
      icon: '🎙️',
      bgColor: 'blue',
      content: `Walkthrough transcript (${cleanTitle}): ${cleanTranscript}`,
    });
  }

  return blocks;
}
