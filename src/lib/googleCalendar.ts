import type { SidebarCalendarEvent } from './notionOverhaul';

export interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  backgroundColor?: string;
  primary?: boolean;
  selected?: boolean;
}

interface RawGoogleCalendarEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

const DEFAULT_CALENDAR_COLORS = [
  '#448361',
  '#D44C47',
  '#337EA9',
  '#9065B0',
  '#CB912F',
  '#D9730D',
];

export class GoogleCalendarAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleCalendarAuthError';
  }
}

export async function fetchGoogleCalendars(
  accessToken: string
): Promise<GoogleCalendarListEntry[]> {
  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401 || res.status === 403) {
    throw new GoogleCalendarAuthError('Google Calendar session expired or lacks permission.');
  }
  if (!res.ok) {
    throw new Error(`Google Calendar list failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { items?: GoogleCalendarListEntry[] };
  return (data.items ?? []).filter((c) => c.selected !== false);
}

export async function fetchUpcomingGoogleCalendarEvents(
  accessToken: string,
  options?: { maxResults?: number; daysAhead?: number }
): Promise<SidebarCalendarEvent[]> {
  const maxResults = options?.maxResults ?? 16;
  const daysAhead = options?.daysAhead ?? 14;
  const now = new Date();
  const timeMin = now.toISOString();
  const timeMax = new Date(now.getTime() + daysAhead * 86400 * 1000).toISOString();

  let calendars: GoogleCalendarListEntry[] = [];
  try {
    calendars = await fetchGoogleCalendars(accessToken);
  } catch (err) {
    if (err instanceof GoogleCalendarAuthError) throw err;
    calendars = [{ id: 'primary', summary: 'Primary', primary: true, backgroundColor: '#448361' }];
  }

  const targetCalendars =
    calendars.length > 0
      ? calendars.slice(0, 5)
      : [{ id: 'primary', summary: 'Primary', primary: true, backgroundColor: '#448361' }];

  const perCalendarPromises = targetCalendars.map(async (cal, idx) => {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin,
      timeMax,
      maxResults: String(maxResults),
    });
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (res.status === 401 || res.status === 403) {
      throw new GoogleCalendarAuthError('Google Calendar authorization required.');
    }
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: RawGoogleCalendarEvent[] };
    const colorHex =
      cal.backgroundColor || DEFAULT_CALENDAR_COLORS[idx % DEFAULT_CALENDAR_COLORS.length];

    return (data.items ?? [])
      .filter((item) => item.status !== 'cancelled' && (item.start?.dateTime || item.start?.date))
      .map((item): SidebarCalendarEvent => {
        const allDay = Boolean(!item.start?.dateTime && item.start?.date);
        const startIso = item.start?.dateTime
          ? item.start.dateTime
          : `${item.start!.date!}T09:00:00`;
        const endIso = item.end?.dateTime || item.end?.date;
        return {
          id: `${cal.id}::${item.id}`,
          title: item.summary?.trim() || '(No title)',
          startIso,
          endIso,
          allDay,
          calendarName: cal.summary,
          colorHex,
          htmlLink: item.htmlLink,
          location: item.location,
          description: item.description,
        };
      });
  });

  const nested = await Promise.all(perCalendarPromises);
  const merged = nested
    .flat()
    .sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));
  return merged.slice(0, maxResults);
}

export interface CreateCalendarEventInput {
  title: string;
  startIso: string;
  endIso: string;
  description?: string;
  location?: string;
  calendarId?: string;
}

export async function createGoogleCalendarEvent(
  accessToken: string,
  input: CreateCalendarEventInput
): Promise<SidebarCalendarEvent> {
  const calendarId = input.calendarId || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: input.title.trim(),
        description: input.description?.trim() || undefined,
        location: input.location?.trim() || undefined,
        start: { dateTime: new Date(input.startIso).toISOString() },
        end: { dateTime: new Date(input.endIso).toISOString() },
      }),
    }
  );
  if (res.status === 401 || res.status === 403) {
    throw new GoogleCalendarAuthError('Google Calendar authorization required.');
  }
  if (!res.ok) {
    throw new Error(`Could not create Google Calendar event (HTTP ${res.status}).`);
  }
  const created = (await res.json()) as RawGoogleCalendarEvent;
  return {
    id: `${calendarId}::${created.id}`,
    title: created.summary || input.title,
    startIso: created.start?.dateTime || input.startIso,
    endIso: created.end?.dateTime || input.endIso,
    colorHex: '#448361',
    htmlLink: created.htmlLink,
    location: created.location,
    description: created.description,
  };
}

/**
 * Updates an existing Google Calendar event.
 * Caller MUST display an explicit user confirmation modal before invoking this mutation.
 */
export async function updateGoogleCalendarEventTitleAndTime(
  accessToken: string,
  compositeId: string,
  patch: { title: string; startIso: string; endIso: string; description?: string }
): Promise<void> {
  const sepIdx = compositeId.indexOf('::');
  const calendarId = sepIdx >= 0 ? compositeId.slice(0, sepIdx) : 'primary';
  const rawEventId = sepIdx >= 0 ? compositeId.slice(sepIdx + 2) : compositeId;

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(rawEventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: patch.title.trim(),
        description: patch.description?.trim() || undefined,
        start: { dateTime: new Date(patch.startIso).toISOString() },
        end: { dateTime: new Date(patch.endIso).toISOString() },
      }),
    }
  );
  if (res.status === 401 || res.status === 403) {
    throw new GoogleCalendarAuthError('Google Calendar authorization required.');
  }
  if (!res.ok) {
    throw new Error(`Could not update Google Calendar event (HTTP ${res.status}).`);
  }
}

/**
 * Deletes an existing Google Calendar event.
 * Caller MUST display an explicit user confirmation modal before invoking this destructive operation.
 */
export async function deleteGoogleCalendarEvent(
  accessToken: string,
  compositeId: string
): Promise<void> {
  const sepIdx = compositeId.indexOf('::');
  const calendarId = sepIdx >= 0 ? compositeId.slice(0, sepIdx) : 'primary';
  const rawEventId = sepIdx >= 0 ? compositeId.slice(sepIdx + 2) : compositeId;

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(rawEventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401 || res.status === 403) {
    throw new GoogleCalendarAuthError('Google Calendar authorization required.');
  }
  if (!res.ok && res.status !== 204) {
    throw new Error(`Could not delete Google Calendar event (HTTP ${res.status}).`);
  }
}
