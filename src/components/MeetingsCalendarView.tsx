import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ExternalLink,
  FilePlus2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { NotionPage } from '../types/notion';
import {
  clearCachedWorkspaceAccessToken,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
  subscribeGoogleWorkspaceAuth,
} from '../lib/googleDriveAuth';
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  fetchUpcomingGoogleCalendarEvents,
  GoogleCalendarAuthError,
  updateGoogleCalendarEventTitleAndTime,
} from '../lib/googleCalendar';
import { formatCompactSidebarEvents, type SidebarCalendarEvent } from '../lib/notionOverhaul';
import { GoogleSignInButton } from './GoogleSignInButton';
import { LiveMeetingListenerPanel } from './LiveMeetingListenerPanel';
import { BookingLinkStudioPanel } from './PublicFormAndBookingViews';
import type { TodayScheduledBlock } from '../lib/todayAndLinearEngine';
import type {
  MeetingActionItemDraft,
  MeetingSynthesisResult,
  WorkspacePersonaId,
} from '../lib/meetingAndPersonaEngine';

interface MeetingsCalendarViewProps {
  pages: Record<string, NotionPage>;
  personaId?: WorkspacePersonaId;
  authToken?: string | null;
  hostName?: string;
  blocksByDate?: Record<string, TodayScheduledBlock[]>;
  activeTab?: 'meetings' | 'booking';
  onChangeTab?: (tab: 'meetings' | 'booking') => void;
  publishedBookingToken?: string | null;
  onPublishedBookingTokenChange?: (token: string | null) => void;
  onSyncConfirmedBookings?: () => Promise<number>;
  onOpenPage: (pageId: string) => void;
  onCreateMeetingNoteFromEvent: (event: SidebarCalendarEvent) => void;
  onSaveSynthesizedMeeting?: (payload: {
    synthesis: MeetingSynthesisResult;
    roughNotes: string;
    transcript: string;
    projectId: string | null;
    selectedActions: MeetingActionItemDraft[];
    scheduleSelectedIntoToday: boolean;
  }) => void;
}

export function MeetingsCalendarView({
  pages,
  personaId = 'business',
  authToken = null,
  hostName = 'Riley',
  blocksByDate = {},
  activeTab: controlledActiveTab,
  onChangeTab,
  publishedBookingToken,
  onPublishedBookingTokenChange,
  onSyncConfirmedBookings,
  onOpenPage,
  onCreateMeetingNoteFromEvent,
  onSaveSynthesizedMeeting,
}: MeetingsCalendarViewProps) {
  const [localActiveTab, setLocalActiveTab] = useState<'meetings' | 'booking'>('meetings');
  const activeTab = controlledActiveTab ?? localActiveTab;
  const setActiveTab = (tab: 'meetings' | 'booking') => {
    setLocalActiveTab(tab);
    onChangeTab?.(tab);
  };
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [events, setEvents] = useState<SidebarCalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Create event form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newStartLocal, setNewStartLocal] = useState(() => {
    const d = new Date(Date.now() + 3600 * 1000);
    d.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  });
  const [newDurationMin, setNewDurationMin] = useState<number>(30);
  const [newDescription, setNewDescription] = useState('');

  // Mandatory explicit user confirmation modal for mutating / deleting user calendar events
  const [pendingMutation, setPendingMutation] = useState<
    | {
        kind: 'delete';
        event: SidebarCalendarEvent;
      }
    | {
        kind: 'update';
        event: SidebarCalendarEvent;
        nextTitle: string;
        nextStartLocal: string;
        nextDurationMin: number;
      }
    | null
  >(null);

  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editTitleDraft, setEditTitleDraft] = useState('');
  const [editStartDraft, setEditStartDraft] = useState('');

  useEffect(() => {
    return subscribeGoogleWorkspaceAuth((state) => {
      setNeedsAuth(state.needsAuth);
      setAccessToken(state.accessToken);
      setUserEmail(state.user?.email ?? null);
    });
  }, []);

  const loadEvents = useCallback(async (token: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchUpcomingGoogleCalendarEvents(token, {
        maxResults: 25,
        daysAhead: 21,
      });
      setEvents(list);
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        clearCachedWorkspaceAccessToken();
        setNeedsAuth(true);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Could not load Google Calendar events.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (accessToken && !needsAuth) {
      void loadEvents(accessToken);
    }
  }, [accessToken, loadEvents, needsAuth]);

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    setErrorMsg(null);
    try {
      const result = await signInWithGoogleWorkspace();
      if (result) {
        setAccessToken(result.accessToken);
        setUserEmail(result.user.email);
        setNeedsAuth(false);
        await loadEvents(result.accessToken);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Calendar sign-in was cancelled or failed.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) {
      setNeedsAuth(true);
      return;
    }
    if (!newTitle.trim() || !newStartLocal) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const startDt = new Date(newStartLocal);
      const endDt = new Date(startDt.getTime() + newDurationMin * 60 * 1000);
      await createGoogleCalendarEvent(accessToken, {
        title: newTitle.trim(),
        startIso: startDt.toISOString(),
        endIso: endDt.toISOString(),
        description: newDescription.trim() || undefined,
      });
      setNewTitle('');
      setNewDescription('');
      setShowCreateForm(false);
      setStatusNotice('Added event to Google Calendar.');
      await loadEvents(accessToken);
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        clearCachedWorkspaceAccessToken();
        setNeedsAuth(true);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to create event.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmMutation = async () => {
    if (!pendingMutation) return;
    if (!accessToken) {
      setNeedsAuth(true);
      setPendingMutation(null);
      return;
    }
    const action = pendingMutation;
    setPendingMutation(null);
    setLoading(true);
    setErrorMsg(null);
    try {
      if (action.kind === 'delete') {
        await deleteGoogleCalendarEvent(accessToken, action.event.id);
        setStatusNotice(`Deleted "${action.event.title}" from Google Calendar.`);
      } else {
        const startDt = new Date(action.nextStartLocal);
        const endDt = new Date(startDt.getTime() + action.nextDurationMin * 60 * 1000);
        await updateGoogleCalendarEventTitleAndTime(accessToken, action.event.id, {
          title: action.nextTitle,
          startIso: startDt.toISOString(),
          endIso: endDt.toISOString(),
          description: action.event.description,
        });
        setEditingEventId(null);
        setStatusNotice(`Updated "${action.nextTitle}" on Google Calendar.`);
      }
      await loadEvents(accessToken);
    } catch (err) {
      if (err instanceof GoogleCalendarAuthError) {
        clearCachedWorkspaceAccessToken();
        setNeedsAuth(true);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Calendar update failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const formattedEvents = useMemo(() => formatCompactSidebarEvents(events), [events]);

  const meetingNotePages = useMemo(
    () =>
      Object.values(pages)
        .filter((p) => !p.isTrashed && p.objectType === 'meeting')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [pages]
  );

  return (
    <div data-testid="meetings-calendar-view" className="mx-auto max-w-4xl px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#37352F] dark:text-[#E6E5E1]">
            Meetings &amp; Calendar
          </h1>
          <p className="mt-1 text-[13px] text-[#787774] dark:text-[#9B9A97]">
            Live call listener, instant action-item extractor, and upcoming Google Calendar schedule.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!needsAuth && accessToken ? (
            <>
              <button
                type="button"
                onClick={() => void loadEvents(accessToken)}
                disabled={loading}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/[0.1] px-2.5 text-[12.5px] text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                data-testid="calendar-new-event-btn"
                onClick={() => setShowCreateForm((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2383E2] px-3 text-[12.5px] font-medium text-white hover:bg-[#1B70C5]"
              >
                <Plus className="h-3.5 w-3.5" />
                New event
              </button>
              <button
                type="button"
                onClick={() => void signOutGoogleWorkspace()}
                title={userEmail ? `Disconnect ${userEmail}` : 'Disconnect Google Calendar'}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[12px] text-[#787774] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </>
          ) : (
            <GoogleSignInButton
              onClick={handleSignIn}
              disabled={isLoggingIn}
              testId="meetings-google-signin-btn"
            />
          )}
        </div>
      </div>

      {/* Segmented switcher: Live Listener & Schedule vs Shareable Booking Link */}
      <div className="mt-4 inline-flex items-center gap-1 rounded-xl bg-[#F5F5F3] p-1 dark:bg-[#252524]">
        <button
          type="button"
          data-testid="meetings-tab-listener"
          onClick={() => setActiveTab('meetings')}
          className={`h-8 rounded-lg px-3.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'meetings'
              ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#191919] dark:text-[#F1F1EF]'
              : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white'
          }`}
        >
          Meetings &amp; Live Listener
        </button>
        <button
          type="button"
          data-testid="meetings-tab-booking"
          onClick={() => setActiveTab('booking')}
          className={`h-8 rounded-lg px-3.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'booking'
              ? 'bg-white text-[#2C2B28] shadow-2xs dark:bg-[#191919] dark:text-[#F1F1EF]'
              : 'text-[#757470] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white'
          }`}
        >
          Shareable Booking Link
        </button>
      </div>

      {errorMsg && (
        <div className="mt-4 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {statusNotice && (
        <div className="mt-4 flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-800 dark:text-emerald-300">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-[11px] opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {showCreateForm && !needsAuth && (
        <form
          onSubmit={handleCreateSubmit}
          className="mt-4 space-y-3 rounded-lg border border-black/[0.09] bg-[#FBFBFA] p-4 dark:border-white/[0.1] dark:bg-[#202020]"
        >
          <div className="text-[13px] font-semibold text-[#37352F] dark:text-white">
            Schedule Google Calendar Event
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[11.5px] text-[#787774] sm:col-span-2">
              <span>Event title</span>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Architecture Sync with Riley"
                className="h-8 rounded border border-black/[0.12] bg-white px-2.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11.5px] text-[#787774]">
              <span>Start date &amp; time</span>
              <input
                type="datetime-local"
                required
                value={newStartLocal}
                onChange={(e) => setNewStartLocal(e.target.value)}
                className="h-8 rounded border border-black/[0.12] bg-white px-2 font-mono text-[12px] tabular-nums text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[11.5px] text-[#787774] sm:col-span-2">
              <span>Notes / Agenda (optional)</span>
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Agenda or link..."
                className="h-8 rounded border border-black/[0.12] bg-white px-2.5 text-[12.5px] text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11.5px] text-[#787774]">
              <span>Duration</span>
              <select
                value={newDurationMin}
                onChange={(e) => setNewDurationMin(Number(e.target.value))}
                className="h-8 rounded border border-black/[0.12] bg-white px-2 text-[12.5px] text-[#37352F] outline-none dark:border-white/[0.14] dark:bg-[#191919] dark:text-[#E6E5E1]"
              >
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>1 hour</option>
                <option value={90}>1.5 hours</option>
              </select>
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="h-7 rounded px-2.5 text-[12px] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="h-7 rounded bg-[#2383E2] px-3 text-[12px] font-medium text-white hover:bg-[#1B70C5]"
            >
              Create Event
            </button>
          </div>
        </form>
      )}

      {activeTab === 'booking' && (
        <BookingLinkStudioPanel
          hostName={hostName}
          blocksByDate={blocksByDate}
          calendarEvents={events.map((ev) => ({
            id: ev.id,
            title: ev.title,
            startIso: ev.startIso,
            endIso: ev.endIso,
          }))}
          authToken={authToken}
          publishedToken={publishedBookingToken}
          onPublishedTokenChange={onPublishedBookingTokenChange}
          onSyncConfirmedBookings={onSyncConfirmedBookings}
        />
      )}

      {activeTab === 'meetings' && onSaveSynthesizedMeeting && (
        <LiveMeetingListenerPanel
          pages={pages}
          personaId={personaId}
          authToken={authToken}
          onSaveSynthesizedMeeting={onSaveSynthesizedMeeting}
        />
      )}

      {/* Upcoming Google Calendar Section */}
      <section className="mt-7">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-[12px] font-semibold text-[#787774] dark:text-[#9B9A97]">
            Upcoming Google Calendar Events {userEmail ? `· ${userEmail}` : ''}
          </h2>
        </div>

        {needsAuth ? (
          <div className="flex flex-col items-start justify-between gap-4 rounded-lg border border-black/[0.08] bg-[#FBFBFA] p-5 sm:flex-row sm:items-center dark:border-white/[0.09] dark:bg-[#202020]">
            <div>
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#37352F] dark:text-[#E6E5E1]">
                <Calendar className="h-4 w-4 text-[#2383E2]" />
                Connect Google Calendar
              </div>
              <p className="mt-1 max-w-lg text-[12.5px] text-[#787774] dark:text-[#9B9A97]">
                Sign in with Google to view your live upcoming events directly in the sidebar and create encrypted Folio meeting notes in one click.
              </p>
            </div>
            <GoogleSignInButton
              onClick={handleSignIn}
              disabled={isLoggingIn}
              testId="meetings-card-google-signin-btn"
            />
          </div>
        ) : loading && formattedEvents.length === 0 ? (
          <div className="space-y-2 rounded-lg border border-black/[0.07] p-4 dark:border-white/[0.08]">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-8 animate-pulse rounded bg-black/[0.04] dark:bg-white/[0.05]"
              />
            ))}
          </div>
        ) : formattedEvents.length === 0 ? (
          <div className="rounded-lg border border-black/[0.08] p-5 text-[12.5px] text-[#787774] dark:border-white/[0.08] dark:text-[#9B9A97]">
            No upcoming events in the next 21 days. Click <strong>New event</strong> to schedule one.
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] rounded-lg border border-black/[0.08] dark:divide-white/[0.07] dark:border-white/[0.09]">
            {formattedEvents.map((ev) => {
              const isEditing = editingEventId === ev.id;
              return (
                <div key={ev.id} className="px-3.5 py-2.5 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                        style={{ backgroundColor: ev.colorHex }}
                      />
                      <span className="truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                        {ev.title}
                      </span>
                      {ev.calendarName && (
                        <span className="hidden text-[11.5px] text-[#787774] sm:inline dark:text-[#8E8D89]">
                          · {ev.calendarName}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[11.5px] tabular-nums text-[#787774] dark:text-[#9B9A97]">
                        {ev.compactTimeLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => onCreateMeetingNoteFromEvent(ev)}
                        className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] text-[#5A5852] hover:bg-black/[0.05] hover:text-[#37352F] dark:text-[#B4B3AE] dark:hover:bg-white/[0.07] dark:hover:text-white"
                      >
                        <FilePlus2 className="h-3 w-3" />
                        Note
                      </button>
                      {ev.htmlLink && (
                        <a
                          href={ev.htmlLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${ev.title} in Google Calendar`}
                          className="rounded p-1 text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        aria-label={`Edit ${ev.title}`}
                        onClick={() => {
                          if (isEditing) {
                            setEditingEventId(null);
                          } else {
                            setEditingEventId(ev.id);
                            setEditTitleDraft(ev.title);
                            const dt = new Date(ev.startIso);
                            const pad = (n: number) => String(n).padStart(2, '0');
                            setEditStartDraft(
                              `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`
                            );
                          }
                        }}
                        className="rounded p-1 text-[#787774] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${ev.title}`}
                        onClick={() => setPendingMutation({ kind: 'delete', event: ev })}
                        className="rounded p-1 text-[#787774] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
                      <input
                        type="text"
                        value={editTitleDraft}
                        onChange={(e) => setEditTitleDraft(e.target.value)}
                        className="h-7 min-w-[200px] flex-1 rounded border border-black/[0.12] bg-transparent px-2 text-[12px] outline-none dark:border-white/[0.14]"
                      />
                      <input
                        type="datetime-local"
                        value={editStartDraft}
                        onChange={(e) => setEditStartDraft(e.target.value)}
                        className="h-7 rounded border border-black/[0.12] bg-transparent px-2 font-mono text-[11.5px] tabular-nums outline-none dark:border-white/[0.14]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setPendingMutation({
                            kind: 'update',
                            event: ev,
                            nextTitle: editTitleDraft.trim() || ev.title,
                            nextStartLocal: editStartDraft,
                            nextDurationMin: 30,
                          })
                        }
                        className="h-7 rounded bg-[#2383E2] px-2.5 text-[11.5px] font-medium text-white"
                      >
                        Review update
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingEventId(null)}
                        className="h-7 px-2 text-[11.5px] text-[#787774]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Workspace Meeting Notes Section */}
      <section className="mt-8">
        <h2 className="mb-2.5 text-[12px] font-semibold text-[#787774] dark:text-[#9B9A97]">
          Workspace Meeting Notes ({meetingNotePages.length})
        </h2>
        {meetingNotePages.length === 0 ? (
          <p className="text-[12.5px] text-[#787774]">No meeting notes created yet.</p>
        ) : (
          <div className="divide-y divide-black/[0.06] rounded-lg border border-black/[0.08] dark:divide-white/[0.07] dark:border-white/[0.09]">
            {meetingNotePages.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onOpenPage(p.id)}
                className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[13px] transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-2 truncate font-medium text-[#37352F] dark:text-[#E6E5E1]">
                  <span>{p.icon}</span>
                  <span className="truncate">{p.title || 'Untitled'}</span>
                </span>
                <span className="font-mono text-[11.5px] tabular-nums text-[#787774]">
                  {String(p.objectProperties?.date ?? '')}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Mandatory User Confirmation Dialog for Mutating / Deleting Google Calendar Events */}
      {pendingMutation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm Google Calendar change"
            className="w-full max-w-md rounded-xl border border-black/[0.1] bg-white p-5 shadow-2xl dark:border-white/[0.12] dark:bg-[#252525]"
          >
            <h3 className="text-[15px] font-semibold text-[#37352F] dark:text-white">
              {pendingMutation.kind === 'delete'
                ? `Delete "${pendingMutation.event.title}" from Google Calendar?`
                : `Update "${pendingMutation.event.title}" on Google Calendar?`}
            </h3>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
              {pendingMutation.kind === 'delete'
                ? `This permanently deletes the event "${pendingMutation.event.title}" (${pendingMutation.event.calendarName || 'Primary calendar'}) from your Google Calendar.`
                : `This modifies your Google Calendar event to "${pendingMutation.nextTitle}" starting at ${pendingMutation.nextStartLocal.replace('T', ' ')}.`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingMutation(null)}
                className="h-8 rounded-md border border-black/[0.1] px-3 text-[12.5px] text-[#37352F] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmMutation()}
                className={`h-8 rounded-md px-3.5 text-[12.5px] font-medium text-white ${
                  pendingMutation.kind === 'delete'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#2383E2] hover:bg-[#1B70C5]'
                }`}
              >
                {pendingMutation.kind === 'delete' ? 'Delete Event' : 'Confirm Update'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
