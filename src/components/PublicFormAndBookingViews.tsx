import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { NotionDatabase } from '../types/notion';
import {
  addDaysToDateKey,
  formatDateKeyLocal,
  formatMinutesAsClock,
  type CalendarSlotInput,
  type TodayScheduledBlock,
} from '../lib/todayAndLinearEngine';
import {
  buildAnonymizedBusyIntervals,
  buildPublicFormFieldsFromDatabase,
  computeAvailableBookingSlots,
  type BookingAvailabilityResult,
  type BookingProfileConfig,
  type PublicFormFieldSpec,
} from '../lib/saasSuiteEngine';

// Held strictly in JS module memory (never written to localStorage/sessionStorage)
let inMemoryOwnerClaimKey = '';

export function getOrCreateInMemoryOwnerKey(): string {
  if (inMemoryOwnerClaimKey) return inMemoryOwnerClaimKey;
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    inMemoryOwnerClaimKey = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return inMemoryOwnerClaimKey;
  }
  inMemoryOwnerClaimKey = `owner_${Date.now()}_${Math.random().toString(36).slice(2, 14)}`;
  return inMemoryOwnerClaimKey;
}

// ============================================================================
// 1. Owner Modal: Share Board as 1-Click Public Intake Form
// ============================================================================

interface PublicFormShareModalProps {
  isOpen: boolean;
  database: NotionDatabase;
  databasePageId: string;
  pageTitle: string;
  authToken?: string | null;
  onClose: () => void;
  onSyncNow?: () => Promise<number>;
}

export function PublicFormShareModal({
  isOpen,
  database,
  databasePageId,
  pageTitle,
  authToken = null,
  onClose,
  onSyncNow,
}: PublicFormShareModalProps) {
  const [title, setTitle] = useState(pageTitle || 'Submit a Request');
  const [description, setDescription] = useState(
    'Share your details below and your submission will go straight into our workspace board.'
  );
  const [submitLabel, setSubmitLabel] = useState('Send submission');
  const [publishedToken, setPublishedToken] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fields = useMemo(
    () => buildPublicFormFieldsFromDatabase(database.properties),
    [database.properties]
  );

  useEffect(() => {
    if (isOpen) {
      setTitle(pageTitle || 'Submit a Request');
      setErrorMsg(null);
      setSyncNotice(null);
    }
  }, [isOpen, pageTitle]);

  if (!isOpen) return null;

  const shareUrl = publishedToken
    ? `${window.location.origin}/?publicForm=${encodeURIComponent(publishedToken)}`
    : '';

  const handlePublish = async () => {
    setPublishing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/public-forms/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          existingToken: publishedToken || undefined,
          databaseId: database.id,
          databasePageId,
          title,
          description,
          submitLabel,
          fields,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        form?: { token: string };
        error?: string;
      };
      if (!resp.ok || !data.form?.token) {
        setErrorMsg(data.error || 'Could not publish public form link.');
        return;
      }
      setPublishedToken(data.form.token);
    } catch {
      setErrorMsg('Network error publishing form link.');
    } finally {
      setPublishing(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard denial
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-form-share-title"
      data-testid="public-form-share-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-black/[0.08] bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#0F7B6C] dark:text-[#4DAB9A]">
              1-click public intake form · Private rows stay hidden
            </p>
            <h2
              id="public-form-share-title"
              className="mt-1 text-lg font-bold tracking-tight text-[#2C2B28] dark:text-[#F1F1EF]"
            >
              Share Board as Web Form
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Share Form dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#757470] hover:bg-black/[0.05] hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:bg-white/[0.07] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="public-form-title-input"
              className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
            >
              Public form heading
            </label>
            <input
              id="public-form-title-input"
              data-testid="public-form-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          </div>

          <div>
            <label
              htmlFor="public-form-desc-input"
              className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
            >
              Welcome note for guests
            </label>
            <input
              id="public-form-desc-input"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          </div>

          <div>
            <label
              htmlFor="public-form-btn-label"
              className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
            >
              Submit button label
            </label>
            <input
              id="public-form-btn-label"
              type="text"
              value={submitLabel}
              onChange={(e) => setSubmitLabel(e.target.value)}
              className="mt-1 h-9 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
            />
          </div>

          <div className="rounded-xl border border-black/[0.07] bg-[#F8F8F6] p-3 text-xs dark:border-white/[0.09] dark:bg-[#252524]">
            <span className="font-medium text-[#2C2B28] dark:text-[#F1F1EF]">
              Included fields (<span className="tabular-nums">{fields.length + 1}</span>):
            </span>{' '}
            <span className="text-[#757470] dark:text-[#9B9A97]">
              {fields.map((f) => f.name).join(' · ')} · Additional details
            </span>
          </div>

          {publishedToken && (
            <div
              data-testid="public-form-published-box"
              className="space-y-2 rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.06] p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
                  Live public form link ready
                </span>
                <a
                  href={shareUrl}
                  data-testid="public-form-preview-guest-link"
                  onClick={(e) => {
                    e.preventDefault();
                    window.history.pushState(null, '', shareUrl);
                    window.dispatchEvent(
                      new CustomEvent('folio:open-public-preview', {
                        detail: { publicForm: publishedToken },
                      })
                    );
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
                >
                  <span>Preview guest form</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  data-testid="public-form-share-url-input"
                  value={shareUrl}
                  className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[11.5px] text-[#2C2B28] outline-none dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#E6E5E1]"
                />
                <button
                  type="button"
                  data-testid="public-form-copy-url-btn"
                  onClick={() => void handleCopy()}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2C2B28] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#EAE9E5] dark:text-[#191919]"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy link'}</span>
                </button>
              </div>
              {onSyncNow && (
                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="text-[#5A5852] dark:text-[#B4B3AE]">
                    {syncNotice || 'Responses sync automatically into this board.'}
                  </span>
                  <button
                    type="button"
                    data-testid="public-form-sync-now-btn"
                    onClick={async () => {
                      const count = await onSyncNow();
                      setSyncNotice(
                        count > 0
                          ? `Pulled ${count} new response${count === 1 ? '' : 's'} into board.`
                          : 'Up to date — no pending responses.'
                      );
                    }}
                    className="font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
                  >
                    Check for new responses
                  </button>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl px-3 text-xs font-medium text-[#757470] whitespace-nowrap shrink-0 hover:text-[#2C2B28] dark:text-[#9B9A97] dark:hover:text-white"
            >
              Done
            </button>
            <button
              type="button"
              data-testid="public-form-publish-btn"
              onClick={() => void handlePublish()}
              disabled={publishing}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              {publishing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Publishing...</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{publishedToken ? 'Update Form Link' : 'Publish Shareable Form'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Standalone Guest View: Public Intake Form (?publicForm=<token>)
// ============================================================================

export function PublicIntakeFormView({
  token,
  onExitToWorkspace,
}: {
  token: string;
  onExitToWorkspace?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [formSpec, setFormSpec] = useState<{
    title: string;
    description: string;
    submitLabel: string;
    fields: PublicFormFieldSpec[];
  } | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [submitterEmail, setSubmitterEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/public-forms/${encodeURIComponent(token)}`)
      .then(async (resp) => {
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          form?: {
            title: string;
            description: string;
            submitLabel: string;
            fields: PublicFormFieldSpec[];
          };
          error?: string;
        };
        if (cancelled) return;
        if (!resp.ok || !data.form) {
          setErrorMsg(data.error || 'This form link could not be found.');
        } else {
          setFormSpec(data.form);
        }
      })
      .catch(() => {
        if (!cancelled) setErrorMsg('Could not load this form.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/public-forms/${encodeURIComponent(token)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values,
          submitterEmail,
          notes,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setErrorMsg(data.error || 'Please check your entries and try again.');
        return;
      }
      setSubmitted(true);
    } catch {
      setErrorMsg('Network error sending submission.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="public-intake-form-page"
      className="min-h-screen bg-[#F7F7F5] px-4 py-12 text-[#2C2B28] dark:bg-[#161615] dark:text-[#F1F1EF]"
    >
      <main className="mx-auto max-w-xl rounded-2xl border border-black/[0.08] bg-white p-7 shadow-sm sm:p-9 dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        {loading ? (
          <div className="space-y-3 py-6">
            <div className="h-6 w-2/3 animate-pulse rounded bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="h-4 w-full animate-pulse rounded bg-black/[0.04] dark:bg-white/[0.06]" />
            <div className="h-10 w-full animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.06]" />
          </div>
        ) : !formSpec ? (
          <div className="py-6 text-center">
            <h1 className="text-lg font-bold">Form Unavailable</h1>
            <p className="mt-2 text-sm text-[#757470] dark:text-[#9B9A97]">
              {errorMsg || 'This public form link is inactive or invalid.'}
            </p>
          </div>
        ) : submitted ? (
          <div data-testid="public-form-success-state" className="py-6 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#0F7B6C]/15 text-[#0F7B6C] dark:text-[#4DAB9A]">
              <Check className="h-5 w-5" />
            </div>
            <h1 className="mt-4 text-xl font-bold">Thank you — received!</h1>
            <p className="mt-1.5 text-sm text-[#757470] dark:text-[#9B9A97]">
              Your response has been delivered directly to the team&apos;s board.
            </p>
            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setValues({});
                  setNotes('');
                  setSubmitted(false);
                }}
                className="h-9 rounded-xl border border-black/[0.1] px-4 text-xs font-medium whitespace-nowrap shrink-0 hover:bg-black/[0.04] dark:border-white/[0.12]"
              >
                Submit another response
              </button>
              {onExitToWorkspace && (
                <button
                  type="button"
                  data-testid="public-form-return-workspace-btn"
                  onClick={onExitToWorkspace}
                  className="h-9 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
                >
                  Return to Folio
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">{formSpec.title}</h1>
              <p className="mt-1.5 text-sm text-[#757470] dark:text-[#9B9A97]">
                {formSpec.description}
              </p>
            </div>

            {formSpec.fields.map((field) => (
              <div key={field.id}>
                <label
                  htmlFor={`pub-field-${field.id}`}
                  className="block text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]"
                >
                  {field.name} {field.required ? '*' : ''}
                </label>
                {field.kind === 'select' ? (
                  <select
                    id={`pub-field-${field.id}`}
                    data-testid={`public-form-field-${field.id}`}
                    value={String(values[field.id] ?? '')}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-black/[0.14] bg-white px-3 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
                  >
                    <option value="">Select an option...</option>
                    {(field.options || []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.kind === 'checkbox' ? (
                  <label className="mt-1.5 inline-flex items-center gap-2 text-sm">
                    <input
                      id={`pub-field-${field.id}`}
                      type="checkbox"
                      checked={Boolean(values[field.id])}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, [field.id]: e.target.checked }))
                      }
                    />
                    <span>Yes</span>
                  </label>
                ) : (
                  <input
                    id={`pub-field-${field.id}`}
                    data-testid={`public-form-field-${field.id}`}
                    type={
                      field.kind === 'email'
                        ? 'email'
                        : field.kind === 'number'
                          ? 'number'
                          : field.kind === 'date'
                            ? 'date'
                            : field.kind === 'url'
                              ? 'url'
                              : 'text'
                    }
                    required={field.required}
                    value={String(values[field.id] ?? '')}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                    }
                    placeholder={field.placeholder || ''}
                    className="mt-1.5 h-10 w-full rounded-xl border border-black/[0.14] bg-white px-3.5 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
                  />
                )}
              </div>
            ))}

            <div>
              <label
                htmlFor="pub-submitter-email"
                className="block text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]"
              >
                Your email (optional, for follow-up)
              </label>
              <input
                id="pub-submitter-email"
                data-testid="public-form-email-input"
                type="email"
                value={submitterEmail}
                onChange={(e) => setSubmitterEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 h-10 w-full rounded-xl border border-black/[0.14] bg-white px-3.5 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
              />
            </div>

            <div>
              <label
                htmlFor="pub-submitter-notes"
                className="block text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]"
              >
                Additional details
              </label>
              <textarea
                id="pub-submitter-notes"
                data-testid="public-form-notes-input"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Share context, timeline, or links..."
                className="mt-1.5 w-full rounded-xl border border-black/[0.14] bg-white p-3.5 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                data-testid="public-form-error"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              data-testid="public-form-submit-btn"
              disabled={submitting}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#2383E2] px-4 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
            >
              {submitting ? 'Sending...' : formSpec.submitLabel}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}

// ============================================================================
// 3. Owner Panel: Focus-Block-Aware Shareable Booking Link Studio
// ============================================================================

interface BookingLinkStudioPanelProps {
  hostName: string;
  blocksByDate: Record<string, TodayScheduledBlock[]>;
  calendarEvents: CalendarSlotInput[];
  authToken?: string | null;
  publishedToken?: string | null;
  onPublishedTokenChange?: (token: string | null) => void;
  onSyncConfirmedBookings?: () => Promise<number>;
}

export function BookingLinkStudioPanel({
  hostName,
  blocksByDate,
  calendarEvents,
  authToken = null,
  publishedToken: controlledPublishedToken,
  onPublishedTokenChange,
  onSyncConfirmedBookings,
}: BookingLinkStudioPanelProps) {
  const [title, setTitle] = useState('30-Minute Intro & Planning Call');
  const [durationMinutes, setDurationMinutes] = useState<15 | 30 | 45 | 60>(30);
  const [protectFocusBlocks, setProtectFocusBlocks] = useState(true);
  const [dayStartMinutes, setDayStartMinutes] = useState(9 * 60);
  const [dayEndMinutes, setDayEndMinutes] = useState(17 * 60);
  const [localPublishedToken, setLocalPublishedToken] = useState<string | null>(null);
  const publishedToken =
    controlledPublishedToken !== undefined ? controlledPublishedToken : localPublishedToken;
  const setPublishedToken = (next: string | null) => {
    setLocalPublishedToken(next);
    onPublishedTokenChange?.(next);
  };
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const todayKey = useMemo(() => formatDateKeyLocal(), []);

  const busyIntervals = useMemo(
    () => buildAnonymizedBusyIntervals(blocksByDate, calendarEvents, protectFocusBlocks),
    [blocksByDate, calendarEvents, protectFocusBlocks]
  );

  const todayPreview = useMemo(
    () =>
      computeAvailableBookingSlots({
        dateKey: todayKey,
        config: {
          title,
          hostName,
          description: '',
          durationMinutes,
          dayStartMinutes,
          dayEndMinutes,
          protectFocusBlocks,
        },
        busyIntervals,
        confirmedBookings: [],
      }),
    [
      busyIntervals,
      dayEndMinutes,
      dayStartMinutes,
      durationMinutes,
      hostName,
      protectFocusBlocks,
      title,
      todayKey,
    ]
  );

  const bookingUrl = publishedToken
    ? `${window.location.origin}/?publicBooking=${encodeURIComponent(publishedToken)}`
    : '';

  const handlePublishBookingLink = async () => {
    setPublishing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/public-bookings/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-folio-owner-key': getOrCreateInMemoryOwnerKey(),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          existingToken: publishedToken || undefined,
          config: {
            title,
            hostName,
            description:
              'Choose an open time below. Protected deep-work blocks and existing calendar commitments are automatically hidden.',
            durationMinutes,
            dayStartMinutes,
            dayEndMinutes,
            protectFocusBlocks,
          },
          busyIntervals,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        profile?: { token: string };
        error?: string;
      };
      if (!resp.ok || !data.profile?.token) {
        setErrorMsg(data.error || 'Could not publish booking page.');
        return;
      }
      setPublishedToken(data.profile.token);
    } catch {
      setErrorMsg('Network error publishing booking page.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <section
      data-testid="booking-link-studio-panel"
      className="mt-6 rounded-2xl border border-black/[0.08] bg-white p-5 sm:p-6 dark:border-white/[0.1] dark:bg-[#20201F]"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#0F7B6C] dark:text-[#4DAB9A]">
            Shareable scheduling page · Task titles stay private
          </p>
          <h2 className="mt-1 text-lg font-bold text-[#2C2B28] dark:text-[#F1F1EF]">
            Booking Page That Respects Your Focus Blocks
          </h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-[#757470] dark:text-[#9B9A97]">
            Stop letting outside calls overwrite the deep-work hours you planned on Home. Guests only see open windows—never what you are working on.
          </p>
        </div>

        <button
          type="button"
          data-testid="booking-publish-btn"
          onClick={() => void handlePublishBookingLink()}
          disabled={publishing}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
        >
          {publishing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Publishing...</span>
            </>
          ) : (
            <>
              <Link2 className="h-3.5 w-3.5" />
              <span>{publishedToken ? 'Update Booking Link' : 'Publish Booking Link'}</span>
            </>
          )}
        </button>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label
            htmlFor="booking-title-input"
            className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
          >
            Meeting title shown to guests
          </label>
          <input
            id="booking-title-input"
            data-testid="booking-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 h-9 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-xs text-[#2C2B28] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
          />
        </div>

        <div>
          <label
            htmlFor="booking-duration-select"
            className="block text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]"
          >
            Slot length
          </label>
          <select
            id="booking-duration-select"
            data-testid="booking-duration-select"
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Number(e.target.value) as 15 | 30 | 45 | 60)}
            className="mt-1 h-9 w-full rounded-xl border border-black/[0.12] bg-white px-3 text-xs tabular-nums text-[#2C2B28] outline-none dark:border-white/[0.14] dark:bg-[#161615] dark:text-[#F1F1EF]"
          >
            <option value={15}>15 minutes</option>
            <option value={30}>30 minutes</option>
            <option value={45}>45 minutes</option>
            <option value={60}>60 minutes</option>
          </select>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-[#F8F8F6] px-4 py-3 dark:border-white/[0.09] dark:bg-[#262625]">
        <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[#2C2B28] dark:text-[#EAE9E5]">
          <input
            type="checkbox"
            data-testid="booking-protect-focus-checkbox"
            checked={protectFocusBlocks}
            onChange={(e) => setProtectFocusBlocks(e.target.checked)}
            className="h-4 w-4 rounded accent-[#0F7B6C]"
          />
          <span>Protect my Home Focus Blocks &amp; Calendar busy hours</span>
        </label>

        <div
          data-testid="booking-protection-proof"
          className="flex items-center gap-1.5 text-xs tabular-nums text-[#5A5852] dark:text-[#B4B3AE]"
        >
          <ShieldCheck className="h-3.5 w-3.5 text-[#0F7B6C] dark:text-[#4DAB9A]" />
          <span>
            Today: {todayPreview.availableSlots.length} open slots ·{' '}
            {todayPreview.protectedByFocusCount} hidden for Focus Blocks
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[#757470] dark:text-[#9B9A97]">
        <label className="inline-flex items-center gap-2">
          <span>Available from</span>
          <select
            value={dayStartMinutes}
            onChange={(e) => setDayStartMinutes(Number(e.target.value))}
            className="h-7 rounded-lg border border-black/[0.1] bg-white px-2 font-mono text-xs tabular-nums text-[#2C2B28] dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#E6E5E1]"
          >
            <option value={480}>08:00</option>
            <option value={540}>09:00</option>
            <option value={600}>10:00</option>
          </select>
        </label>
        <label className="inline-flex items-center gap-2">
          <span>until</span>
          <select
            value={dayEndMinutes}
            onChange={(e) => setDayEndMinutes(Number(e.target.value))}
            className="h-7 rounded-lg border border-black/[0.1] bg-white px-2 font-mono text-xs tabular-nums text-[#2C2B28] dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#E6E5E1]"
          >
            <option value={960}>16:00</option>
            <option value={1020}>17:00</option>
            <option value={1080}>18:00</option>
          </select>
        </label>
      </div>

      {publishedToken && (
        <div
          data-testid="booking-published-box"
          className="mt-4 space-y-2 rounded-xl border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.06] p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0F7B6C] dark:text-[#4DAB9A]">
              Shareable booking page is live
            </span>
            <a
              href={bookingUrl}
              data-testid="booking-preview-guest-link"
              onClick={(e) => {
                e.preventDefault();
                window.history.pushState(null, '', bookingUrl);
                window.dispatchEvent(
                  new CustomEvent('folio:open-public-preview', {
                    detail: { publicBooking: publishedToken },
                  })
                );
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
            >
              <span>Preview guest view</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              data-testid="booking-share-url-input"
              value={bookingUrl}
              className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 font-mono text-[11.5px] text-[#2C2B28] outline-none dark:border-white/[0.12] dark:bg-[#161615] dark:text-[#E6E5E1]"
            />
            <button
              type="button"
              data-testid="booking-copy-url-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(bookingUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                } catch {
                  // Ignore clipboard denial
                }
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2C2B28] px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-[#EAE9E5] dark:text-[#191919]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy link'}</span>
            </button>
          </div>
          {onSyncConfirmedBookings && (
            <div className="flex items-center justify-between pt-1 text-xs">
              <span className="text-[#5A5852] dark:text-[#B4B3AE]">
                {syncMessage || 'Confirmed guest bookings block your schedule automatically.'}
              </span>
              <button
                type="button"
                data-testid="booking-sync-confirmed-btn"
                onClick={async () => {
                  const synced = await onSyncConfirmedBookings();
                  setSyncMessage(
                    synced > 0
                      ? `Added ${synced} new booking${synced === 1 ? '' : 's'} to Meetings & Today.`
                      : 'All confirmed bookings are synced.'
                  );
                }}
                className="font-medium text-[#2383E2] whitespace-nowrap shrink-0 hover:underline dark:text-[#6CB2F7]"
              >
                Sync new bookings
              </button>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}
    </section>
  );
}

// ============================================================================
// 4. Standalone Guest View: Public Booking Page (?publicBooking=<token>)
// ============================================================================

export function PublicBookingPageView({
  token,
  onExitToWorkspace,
}: {
  token: string;
  onExitToWorkspace?: () => void;
}) {
  const [dateKey, setDateKey] = useState(() => formatDateKeyLocal());
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<BookingProfileConfig | null>(null);
  const [availability, setAvailability] = useState<BookingAvailabilityResult | null>(null);
  const [selectedStartMinutes, setSelectedStartMinutes] = useState<number | null>(null);
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [topic, setTopic] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmedSlot, setConfirmedSlot] = useState<{
    dateKey: string;
    startMinutes: number;
    durationMinutes: number;
    guestName: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const upcomingDates = useMemo(() => {
    const base = formatDateKeyLocal();
    return [0, 1, 2, 3, 4].map((offset) => addDaysToDateKey(base, offset));
  }, []);

  const loadAvailability = useCallback(
    async (targetDate: string) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const resp = await fetch(
          `/api/public-bookings/${encodeURIComponent(token)}?date=${encodeURIComponent(targetDate)}`
        );
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          config?: BookingProfileConfig;
          availability?: BookingAvailabilityResult;
          error?: string;
        };
        if (!resp.ok || !data.config || !data.availability) {
          setErrorMsg(data.error || 'Booking link could not be loaded.');
          return;
        }
        setConfig(data.config);
        setAvailability(data.availability);
        setSelectedStartMinutes(data.availability.availableSlots[0]?.startMinutes ?? null);
      } catch {
        setErrorMsg('Could not load available times.');
      } finally {
        setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void loadAvailability(dateKey);
  }, [dateKey, loadAvailability]);

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStartMinutes === null) {
      setErrorMsg('Please choose an available time slot.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/public-bookings/${encodeURIComponent(token)}/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateKey,
          startMinutes: selectedStartMinutes,
          guestName,
          guestEmail,
          topic,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        booking?: {
          dateKey: string;
          startMinutes: number;
          durationMinutes: number;
          guestName: string;
        };
        error?: string;
      };
      if (!resp.ok || !data.booking) {
        setErrorMsg(data.error || 'Could not confirm booking.');
        if (resp.status === 409) {
          void loadAvailability(dateKey);
        }
        return;
      }
      setConfirmedSlot(data.booking);
    } catch {
      setErrorMsg('Network error confirming booking.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="public-booking-page"
      className="min-h-screen bg-[#F7F7F5] px-4 py-12 text-[#2C2B28] dark:bg-[#161615] dark:text-[#F1F1EF]"
    >
      <main className="mx-auto max-w-2xl rounded-2xl border border-black/[0.08] bg-white p-7 shadow-sm sm:p-9 dark:border-white/[0.1] dark:bg-[#1E1E1D]">
        {loading && !config ? (
          <div className="space-y-3 py-6">
            <div className="h-6 w-1/2 animate-pulse rounded bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="h-24 w-full animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.06]" />
          </div>
        ) : !config ? (
          <div className="py-6 text-center">
            <h1 className="text-lg font-bold">Booking Link Unavailable</h1>
            <p className="mt-2 text-sm text-[#757470] dark:text-[#9B9A97]">
              {errorMsg || 'This scheduling link is no longer active.'}
            </p>
          </div>
        ) : confirmedSlot ? (
          <div data-testid="public-booking-confirmed-state" className="py-6 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#0F7B6C]/15 text-[#0F7B6C] dark:text-[#4DAB9A]">
              <Check className="h-5 w-5" />
            </div>
            <h1 className="mt-4 text-xl font-bold">Meeting Confirmed</h1>
            <p className="mt-1.5 text-sm tabular-nums text-[#5A5852] dark:text-[#B4B3AE]">
              {config.title} with {config.hostName} · {confirmedSlot.dateKey} at{' '}
              {formatMinutesAsClock(confirmedSlot.startMinutes)} ({confirmedSlot.durationMinutes}m)
            </p>
            {onExitToWorkspace && (
              <button
                type="button"
                data-testid="public-booking-return-workspace-btn"
                onClick={onExitToWorkspace}
                className="mt-6 h-9 rounded-xl bg-[#2383E2] px-4 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#1B6EC2]"
              >
                Return to Folio
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="border-b border-black/[0.07] pb-4 dark:border-white/[0.08]">
              <p className="text-xs font-medium text-[#757470] dark:text-[#9B9A97]">
                Hosted by {config.hostName} ·{' '}
                <span className="tabular-nums">{config.durationMinutes} minutes</span>
              </p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight">{config.title}</h1>
              <p className="mt-1 text-sm text-[#757470] dark:text-[#9B9A97]">
                {config.description}
              </p>
            </div>

            <div>
              <span className="block text-xs font-semibold text-[#5A5852] dark:text-[#B4B3AE]">
                Select a day
              </span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {upcomingDates.map((d) => (
                  <button
                    key={d}
                    type="button"
                    data-testid={`public-booking-date-${d}`}
                    onClick={() => setDateKey(d)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 font-mono text-xs tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                      dateKey === d
                        ? 'border-[#2383E2] bg-[#2383E2]/[0.1] font-semibold text-[#1B6EC2] dark:border-[#529CCA] dark:text-[#8CC6F9]'
                        : 'border-black/[0.1] text-[#5A5852] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#C8C7C3]'
                    }`}
                  >
                    <Calendar className="h-3.5 w-3.5" />
                    <span>{d}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#5A5852] dark:text-[#B4B3AE]">
                  Open times on <span className="tabular-nums">{dateKey}</span>
                </span>
                {availability && availability.protectedByFocusCount > 0 && (
                  <span className="text-xs tabular-nums text-[#757470] dark:text-[#9B9A97]">
                    {availability.protectedByFocusCount} busy focus block
                    {availability.protectedByFocusCount === 1 ? '' : 's'} hidden
                  </span>
                )}
              </div>

              {availability && availability.availableSlots.length === 0 ? (
                <p className="mt-3 rounded-xl border border-black/[0.07] bg-[#F8F8F6] p-4 text-xs text-[#757470] dark:border-white/[0.09] dark:bg-[#252524] dark:text-[#9B9A97]">
                  No open slots remaining on this day. Please pick another date above.
                </p>
              ) : (
                <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(availability?.availableSlots || []).map((slot) => {
                    const active = selectedStartMinutes === slot.startMinutes;
                    return (
                      <button
                        key={slot.startMinutes}
                        type="button"
                        data-testid={`public-booking-slot-${slot.startMinutes}`}
                        onClick={() => setSelectedStartMinutes(slot.startMinutes)}
                        className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2.5 font-mono text-xs tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'border-[#0F7B6C] bg-[#0F7B6C] font-semibold text-white'
                            : 'border-black/[0.1] text-[#2C2B28] hover:bg-black/[0.04] dark:border-white/[0.12] dark:text-[#E6E5E1]'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        <span>{formatMinutesAsClock(slot.startMinutes)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => void handleConfirmBooking(e)}
              className="space-y-3.5 border-t border-black/[0.07] pt-5 dark:border-white/[0.08]"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="guest-booking-name"
                    className="block text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Your name *
                  </label>
                  <input
                    id="guest-booking-name"
                    data-testid="public-booking-name-input"
                    type="text"
                    required
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1 h-9 w-full rounded-xl border border-black/[0.14] bg-white px-3 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="guest-booking-email"
                    className="block text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Your email *
                  </label>
                  <input
                    id="guest-booking-email"
                    data-testid="public-booking-email-input"
                    type="email"
                    required
                    value={guestEmail}
                    onChange={(e) => setGuestEmail(e.target.value)}
                    placeholder="alex@example.com"
                    className="mt-1 h-9 w-full rounded-xl border border-black/[0.14] bg-white px-3 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="guest-booking-topic"
                  className="block text-xs font-semibold text-[#37352F] dark:text-[#E6E5E1]"
                >
                  What would you like to cover?
                </label>
                <input
                  id="guest-booking-topic"
                  data-testid="public-booking-topic-input"
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Project scope, timeline, or quick walkthrough..."
                  className="mt-1 h-9 w-full rounded-xl border border-black/[0.14] bg-white px-3 text-sm outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:bg-[#161615]"
                />
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  data-testid="public-booking-error"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                data-testid="public-booking-submit-btn"
                disabled={submitting || selectedStartMinutes === null}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#2383E2] px-4 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1B6EC2] disabled:opacity-50"
              >
                {submitting ? 'Confirming...' : 'Confirm Booking'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
