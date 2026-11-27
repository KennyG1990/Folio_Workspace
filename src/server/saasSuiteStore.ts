import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PropertyValue } from '../types/notion';
import {
  computeAvailableBookingSlots,
  hasBookingSlotConflict,
  sanitizePlainInput,
  validateGuestBookingInput,
  validatePublicFormGuestSubmission,
  validateWalkthroughUploadInput,
  type AnonymizedBusyInterval,
  type BookingAvailabilityResult,
  type BookingProfileConfig,
  type PublicFormFieldSpec,
} from '../lib/saasSuiteEngine';

export interface PublishedPublicFormRecord {
  token: string;
  ownerKeyHash: string;
  databaseId: string;
  databasePageId: string;
  title: string;
  description: string;
  submitLabel: string;
  fields: PublicFormFieldSpec[];
  createdAt: string;
  updatedAt: string;
}

export interface QueuedPublicFormSubmission {
  id: string;
  token: string;
  databaseId: string;
  databasePageId: string;
  title: string;
  properties: Record<string, PropertyValue>;
  submitterEmail: string;
  notes: string;
  submittedAt: string;
  drainedAt: string | null;
}

export interface PublishedBookingProfileRecord {
  token: string;
  ownerKeyHash: string;
  config: BookingProfileConfig;
  busyIntervals: AnonymizedBusyInterval[];
  createdAt: string;
  updatedAt: string;
}

export interface ConfirmedGuestBookingRecord {
  id: string;
  token: string;
  dateKey: string;
  startMinutes: number;
  durationMinutes: number;
  guestName: string;
  guestEmail: string;
  topic: string;
  createdAt: string;
  drainedAt: string | null;
}

interface SaasSuitePersistedStore {
  version: 1;
  forms: Record<string, PublishedPublicFormRecord>;
  formSubmissions: QueuedPublicFormSubmission[];
  bookingProfiles: Record<string, PublishedBookingProfileRecord>;
  confirmedBookings: ConfirmedGuestBookingRecord[];
}

const PRISMA_DIR = path.resolve(process.cwd(), 'prisma');
const STORE_PATH = path.resolve(PRISMA_DIR, 'saas-suite-store.json');
const WALKTHROUGH_DIR = path.resolve(PRISMA_DIR, 'walkthroughs');

function ensureDirs(): void {
  if (!fs.existsSync(PRISMA_DIR)) {
    fs.mkdirSync(PRISMA_DIR, { recursive: true });
  }
  if (!fs.existsSync(WALKTHROUGH_DIR)) {
    fs.mkdirSync(WALKTHROUGH_DIR, { recursive: true });
  }
}

function defaultStore(): SaasSuitePersistedStore {
  return {
    version: 1,
    forms: {},
    formSubmissions: [],
    bookingProfiles: {},
    confirmedBookings: [],
  };
}

function readStore(): SaasSuitePersistedStore {
  ensureDirs();
  if (!fs.existsSync(STORE_PATH)) {
    return defaultStore();
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SaasSuitePersistedStore>;
    return {
      version: 1,
      forms: parsed.forms && typeof parsed.forms === 'object' ? parsed.forms : {},
      formSubmissions: Array.isArray(parsed.formSubmissions) ? parsed.formSubmissions : [],
      bookingProfiles:
        parsed.bookingProfiles && typeof parsed.bookingProfiles === 'object'
          ? parsed.bookingProfiles
          : {},
      confirmedBookings: Array.isArray(parsed.confirmedBookings) ? parsed.confirmedBookings : [],
    };
  } catch {
    return defaultStore();
  }
}

function writeStore(data: SaasSuitePersistedStore): void {
  ensureDirs();
  const tmpPath = `${STORE_PATH}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function hashOwnerKey(ownerKey: string): string {
  return crypto.createHash('sha256').update(ownerKey).digest('hex');
}

function verifyOwnerKey(ownerKey: string, expectedHash: string): boolean {
  if (!ownerKey || ownerKey.length < 16 || !expectedHash) return false;
  const candidate = Buffer.from(hashOwnerKey(ownerKey), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

// ============================================================================
// Public Intake Forms (Publish, Public Read, Guest Submit, Owner Drain)
// ============================================================================

export function publishPublicForm(params: {
  ownerKey: string;
  existingToken?: string;
  databaseId: string;
  databasePageId: string;
  title: string;
  description?: string;
  submitLabel?: string;
  fields: PublicFormFieldSpec[];
}): { ok: true; form: Omit<PublishedPublicFormRecord, 'ownerKeyHash'> } | { ok: false; status: number; error: string } {
  if (!params.ownerKey || params.ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Missing workspace owner verification key.' };
  }
  const databaseId = sanitizePlainInput(params.databaseId, 120);
  const databasePageId = sanitizePlainInput(params.databasePageId, 120);
  if (!databaseId) {
    return { ok: false, status: 400, error: 'Board identifier is required.' };
  }

  const store = readStore();
  const ownerHash = hashOwnerKey(params.ownerKey.trim());

  let token = '';
  if (params.existingToken && /^[a-zA-Z0-9_-]{12,64}$/.test(params.existingToken)) {
    const existing = store.forms[params.existingToken];
    if (existing && verifyOwnerKey(params.ownerKey.trim(), existing.ownerKeyHash)) {
      token = existing.token;
    }
  }
  if (!token) {
    // Also reuse existing form for same owner + databaseId if present
    const found = Object.values(store.forms).find(
      (f) => f.databaseId === databaseId && verifyOwnerKey(params.ownerKey.trim(), f.ownerKeyHash)
    );
    token = found ? found.token : `frm_${crypto.randomBytes(12).toString('base64url')}`;
  }

  const nowIso = new Date().toISOString();
  const safeFields: PublicFormFieldSpec[] = (params.fields || [])
    .slice(0, 12)
    .map((f): PublicFormFieldSpec => ({
      id: sanitizePlainInput(f.id, 80) || 'title',
      name: sanitizePlainInput(f.name, 80) || 'Field',
      kind: f.kind,
      required: Boolean(f.required),
      options: Array.isArray(f.options)
        ? f.options.map((o) => sanitizePlainInput(o, 60)).filter(Boolean).slice(0, 20)
        : undefined,
      placeholder: f.placeholder ? sanitizePlainInput(f.placeholder, 120) : undefined,
    }));

  if (safeFields.length === 0) {
    safeFields.push({
      id: 'title',
      name: 'Request or Name',
      kind: 'title',
      required: true,
    });
  }

  const record: PublishedPublicFormRecord = {
    token,
    ownerKeyHash: ownerHash,
    databaseId,
    databasePageId,
    title: sanitizePlainInput(params.title, 120) || 'Submit a Request',
    description:
      sanitizePlainInput(params.description, 360) ||
      'Fill out the details below and your response will go straight to our project board.',
    submitLabel: sanitizePlainInput(params.submitLabel, 50) || 'Send submission',
    fields: safeFields,
    createdAt: store.forms[token]?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  store.forms[token] = record;
  writeStore(store);

  const { ownerKeyHash: _unused, ...publicSafe } = record;
  return { ok: true, form: publicSafe };
}

export function getPublicFormByToken(token: string): {
  token: string;
  title: string;
  description: string;
  submitLabel: string;
  fields: PublicFormFieldSpec[];
} | null {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) return null;
  const store = readStore();
  const record = store.forms[token];
  if (!record) return null;
  // Never expose ownerKeyHash, databaseId, or any workspace row data
  return {
    token: record.token,
    title: record.title,
    description: record.description,
    submitLabel: record.submitLabel,
    fields: record.fields,
  };
}

export function submitPublicFormEntry(
  token: string,
  body: Record<string, unknown>
): { ok: true; submissionId: string } | { ok: false; status: number; error: string } {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
    return { ok: false, status: 404, error: 'Public form not found.' };
  }
  const store = readStore();
  const form = store.forms[token];
  if (!form) {
    return { ok: false, status: 404, error: 'This form link is no longer active.' };
  }

  const rawValues =
    body.values && typeof body.values === 'object'
      ? (body.values as Record<string, unknown>)
      : {};
  const validated = validatePublicFormGuestSubmission(
    form.fields,
    rawValues,
    body.submitterEmail,
    body.notes
  );
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const submissionId = `sub_${crypto.randomBytes(10).toString('base64url')}`;
  store.formSubmissions.push({
    id: submissionId,
    token: form.token,
    databaseId: form.databaseId,
    databasePageId: form.databasePageId,
    title: validated.submission.title,
    properties: validated.submission.properties,
    submitterEmail: validated.submission.submitterEmail,
    notes: validated.submission.notes,
    submittedAt: new Date().toISOString(),
    drainedAt: null,
  });

  // Bound queue length for safety
  if (store.formSubmissions.length > 500) {
    store.formSubmissions = store.formSubmissions.slice(-500);
  }
  writeStore(store);

  return { ok: true, submissionId };
}

export function drainPublicFormSubmissions(ownerKey: string):
  | { ok: true; submissions: QueuedPublicFormSubmission[] }
  | { ok: false; status: number; error: string } {
  if (!ownerKey || ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Owner verification key required.' };
  }
  const store = readStore();
  const trimmedKey = ownerKey.trim();
  const ownedTokens = new Set(
    Object.values(store.forms)
      .filter((f) => verifyOwnerKey(trimmedKey, f.ownerKeyHash))
      .map((f) => f.token)
  );

  if (ownedTokens.size === 0) {
    return { ok: true, submissions: [] };
  }

  const nowIso = new Date().toISOString();
  const drained: QueuedPublicFormSubmission[] = [];
  let mutated = false;

  for (const sub of store.formSubmissions) {
    if (!sub.drainedAt && ownedTokens.has(sub.token)) {
      sub.drainedAt = nowIso;
      drained.push({ ...sub });
      mutated = true;
    }
  }

  if (mutated) {
    writeStore(store);
  }
  return { ok: true, submissions: drained };
}

// ============================================================================
// Focus-Aware Shareable Booking Link (Publish, Public Slots, Book, Owner Drain)
// ============================================================================

export function publishBookingProfile(params: {
  ownerKey: string;
  existingToken?: string;
  config: BookingProfileConfig;
  busyIntervals: AnonymizedBusyInterval[];
}):
  | { ok: true; profile: Omit<PublishedBookingProfileRecord, 'ownerKeyHash'>; confirmedCount: number }
  | { ok: false; status: number; error: string } {
  if (!params.ownerKey || params.ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Missing workspace owner verification key.' };
  }
  const store = readStore();
  const trimmedKey = params.ownerKey.trim();
  const ownerHash = hashOwnerKey(trimmedKey);

  let token = '';
  if (params.existingToken && /^[a-zA-Z0-9_-]{12,64}$/.test(params.existingToken)) {
    const existing = store.bookingProfiles[params.existingToken];
    if (existing && verifyOwnerKey(trimmedKey, existing.ownerKeyHash)) {
      token = existing.token;
    }
  }
  if (!token) {
    const found = Object.values(store.bookingProfiles).find((p) =>
      verifyOwnerKey(trimmedKey, p.ownerKeyHash)
    );
    token = found ? found.token : `cal_${crypto.randomBytes(12).toString('base64url')}`;
  }

  const durRaw = Number(params.config?.durationMinutes);
  const durationMinutes: 15 | 30 | 45 | 60 =
    durRaw === 15 || durRaw === 30 || durRaw === 45 || durRaw === 60 ? durRaw : 30;
  const dayStartMinutes = Math.max(
    6 * 60,
    Math.min(20 * 60, Number(params.config?.dayStartMinutes) || 9 * 60)
  );
  const dayEndMinutes = Math.max(
    dayStartMinutes + durationMinutes,
    Math.min(23 * 60, Number(params.config?.dayEndMinutes) || 17 * 60)
  );

  const safeBusy: AnonymizedBusyInterval[] = (params.busyIntervals || [])
    .slice(0, 300)
    .filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.dateKey))
    .map((b) => ({
      dateKey: b.dateKey,
      startMinutes: Math.max(0, Math.min(24 * 60, Math.round(Number(b.startMinutes) || 0))),
      endMinutes: Math.max(0, Math.min(24 * 60, Math.round(Number(b.endMinutes) || 0))),
      source: b.source === 'calendar' ? 'calendar' : 'focus',
    }));

  const nowIso = new Date().toISOString();
  const record: PublishedBookingProfileRecord = {
    token,
    ownerKeyHash: ownerHash,
    config: {
      title: sanitizePlainInput(params.config?.title, 120) || '30-Minute Meeting',
      hostName: sanitizePlainInput(params.config?.hostName, 80) || 'Workspace Host',
      description:
        sanitizePlainInput(params.config?.description, 360) ||
        'Pick an open time that works for you. Focus hours and existing meetings are automatically protected.',
      durationMinutes,
      dayStartMinutes,
      dayEndMinutes,
      protectFocusBlocks: params.config?.protectFocusBlocks !== false,
    },
    busyIntervals: safeBusy,
    createdAt: store.bookingProfiles[token]?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  store.bookingProfiles[token] = record;
  writeStore(store);

  const confirmedCount = store.confirmedBookings.filter((b) => b.token === token).length;
  const { ownerKeyHash: _unused, ...publicSafe } = record;
  return { ok: true, profile: publicSafe, confirmedCount };
}

export function getPublicBookingView(
  token: string,
  dateKey: string
): {
  token: string;
  config: BookingProfileConfig;
  availability: BookingAvailabilityResult;
} | null {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;

  const store = readStore();
  const profile = store.bookingProfiles[token];
  if (!profile) return null;

  const confirmedForToken = store.confirmedBookings
    .filter((b) => b.token === token)
    .map((b) => ({
      id: b.id,
      dateKey: b.dateKey,
      startMinutes: b.startMinutes,
      durationMinutes: b.durationMinutes,
    }));

  const availability = computeAvailableBookingSlots({
    dateKey,
    config: profile.config,
    busyIntervals: profile.busyIntervals,
    confirmedBookings: confirmedForToken,
  });

  return {
    token: profile.token,
    config: profile.config,
    availability,
  };
}

export function createGuestBooking(
  token: string,
  body: Record<string, unknown>
):
  | { ok: true; booking: ConfirmedGuestBookingRecord }
  | { ok: false; status: number; error: string } {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
    return { ok: false, status: 404, error: 'Booking page not found.' };
  }
  const store = readStore();
  const profile = store.bookingProfiles[token];
  if (!profile) {
    return { ok: false, status: 404, error: 'This booking link is no longer active.' };
  }

  const validated = validateGuestBookingInput(body);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const confirmedForToken = store.confirmedBookings
    .filter((b) => b.token === token)
    .map((b) => ({
      id: b.id,
      dateKey: b.dateKey,
      startMinutes: b.startMinutes,
      durationMinutes: b.durationMinutes,
    }));

  const conflict = hasBookingSlotConflict({
    dateKey: validated.booking.dateKey,
    startMinutes: validated.booking.startMinutes,
    durationMinutes: profile.config.durationMinutes,
    config: profile.config,
    busyIntervals: profile.busyIntervals,
    confirmedBookings: confirmedForToken,
  });

  if (conflict.conflict) {
    return {
      ok: false,
      status: 409,
      error: conflict.reason || 'That time slot is no longer available.',
    };
  }

  const record: ConfirmedGuestBookingRecord = {
    id: `bk_${crypto.randomBytes(10).toString('base64url')}`,
    token,
    dateKey: validated.booking.dateKey,
    startMinutes: validated.booking.startMinutes,
    durationMinutes: profile.config.durationMinutes,
    guestName: validated.booking.guestName,
    guestEmail: validated.booking.guestEmail,
    topic: validated.booking.topic,
    createdAt: new Date().toISOString(),
    drainedAt: null,
  };

  store.confirmedBookings.push(record);
  if (store.confirmedBookings.length > 500) {
    store.confirmedBookings = store.confirmedBookings.slice(-500);
  }
  writeStore(store);

  return { ok: true, booking: record };
}

export function drainConfirmedBookings(ownerKey: string):
  | { ok: true; bookings: ConfirmedGuestBookingRecord[] }
  | { ok: false; status: number; error: string } {
  if (!ownerKey || ownerKey.trim().length < 16) {
    return { ok: false, status: 401, error: 'Owner verification key required.' };
  }
  const store = readStore();
  const trimmedKey = ownerKey.trim();
  const ownedTokens = new Set(
    Object.values(store.bookingProfiles)
      .filter((p) => verifyOwnerKey(trimmedKey, p.ownerKeyHash))
      .map((p) => p.token)
  );

  if (ownedTokens.size === 0) {
    return { ok: true, bookings: [] };
  }

  const nowIso = new Date().toISOString();
  const drained: ConfirmedGuestBookingRecord[] = [];
  let mutated = false;

  for (const bk of store.confirmedBookings) {
    if (!bk.drainedAt && ownedTokens.has(bk.token)) {
      bk.drainedAt = nowIso;
      drained.push({ ...bk });
      mutated = true;
    }
  }

  if (mutated) {
    writeStore(store);
  }
  return { ok: true, bookings: drained };
}

export function listOwnedFormsAndBookingProfiles(ownerKey: string): {
  forms: Array<
    Omit<PublishedPublicFormRecord, 'ownerKeyHash'> & {
      totalSubmissions: number;
      pendingSubmissions: number;
    }
  >;
  bookingProfiles: Array<
    Omit<PublishedBookingProfileRecord, 'ownerKeyHash'> & {
      totalConfirmedBookings: number;
      pendingBookings: number;
    }
  >;
} {
  if (!ownerKey || ownerKey.trim().length < 16) {
    return { forms: [], bookingProfiles: [] };
  }
  const trimmedKey = ownerKey.trim();
  const store = readStore();

  const forms = Object.values(store.forms)
    .filter((f) => verifyOwnerKey(trimmedKey, f.ownerKeyHash))
    .map(({ ownerKeyHash: _unused, ...rest }) => {
      const subs = store.formSubmissions.filter((s) => s.token === rest.token);
      return {
        ...rest,
        totalSubmissions: subs.length,
        pendingSubmissions: subs.filter((s) => !s.drainedAt).length,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const bookingProfiles = Object.values(store.bookingProfiles)
    .filter((p) => verifyOwnerKey(trimmedKey, p.ownerKeyHash))
    .map(({ ownerKeyHash: _unused, ...rest }) => {
      const bks = store.confirmedBookings.filter((b) => b.token === rest.token);
      return {
        ...rest,
        totalConfirmedBookings: bks.length,
        pendingBookings: bks.filter((b) => !b.drainedAt).length,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return { forms, bookingProfiles };
}

// ============================================================================
// Walkthrough Clip Upload & Confined Media Resolution
// ============================================================================

const SAFE_CLIP_FILENAME_RE = /^clip_[a-zA-Z0-9_-]{8,40}\.(webm|wav)$/;

export function saveWalkthroughClip(rawBody: Record<string, unknown>):
  | {
      ok: true;
      fileName: string;
      kind: 'video' | 'audio';
      mimeType: 'video/webm' | 'audio/wav';
      title: string;
      durationSeconds: number;
      transcript: string;
    }
  | { ok: false; status: number; error: string } {
  const validated = validateWalkthroughUploadInput(rawBody);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  ensureDirs();
  const clipId = `clip_${crypto.randomBytes(10).toString('base64url')}`;
  const fileName = `${clipId}.${validated.clip.extension}`;
  if (!SAFE_CLIP_FILENAME_RE.test(fileName)) {
    return { ok: false, status: 400, error: 'Invalid generated clip filename.' };
  }

  const resolvedPath = path.resolve(WALKTHROUGH_DIR, fileName);
  if (!resolvedPath.startsWith(WALKTHROUGH_DIR + path.sep)) {
    return { ok: false, status: 400, error: 'Invalid storage path.' };
  }

  const bytes = Buffer.from(validated.clip.base64Data, 'base64');
  if (bytes.byteLength < 24 || bytes.byteLength > 18 * 1024 * 1024) {
    return { ok: false, status: 400, error: 'Walkthrough media size is invalid.' };
  }

  fs.writeFileSync(resolvedPath, bytes);
  return {
    ok: true,
    fileName,
    kind: validated.clip.kind,
    mimeType: validated.clip.mimeType,
    title: validated.clip.title,
    durationSeconds: validated.clip.durationSeconds,
    transcript: validated.clip.transcript,
  };
}

export function resolveWalkthroughClipPath(rawFileName: string): {
  ok: true;
  filePath: string;
  mimeType: 'video/webm' | 'audio/wav';
} | null {
  if (!SAFE_CLIP_FILENAME_RE.test(rawFileName)) {
    return null;
  }
  ensureDirs();
  const resolvedPath = path.resolve(WALKTHROUGH_DIR, rawFileName);
  if (!resolvedPath.startsWith(WALKTHROUGH_DIR + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolvedPath)) {
    return null;
  }
  const mimeType = rawFileName.endsWith('.webm') ? 'video/webm' : 'audio/wav';
  return {
    ok: true,
    filePath: resolvedPath,
    mimeType,
  };
}
