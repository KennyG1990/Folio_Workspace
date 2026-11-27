import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Mic,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { evaluatePasswordStrength, validateRegistrationInput } from '../lib/authValidation';
import {
  getGoogleAuthIdToken,
  signInWithGoogleAccount,
  signInWithGoogleWorkspace,
} from '../lib/googleDriveAuth';
import {
  WORKSPACE_PERSONAS,
  type WorkspacePersonaId,
} from '../lib/meetingAndPersonaEngine';
import type { AuthUserProfile } from '../types/notion';

interface AuthScreenProps {
  initialMode: 'login' | 'register';
  accountCount: number;
  darkMode: boolean;
  selectedPersonaId?: WorkspacePersonaId;
  onSelectPersona?: (personaId: WorkspacePersonaId, createStarterProject?: boolean) => void;
  onAuthenticated: (user: AuthUserProfile, sessionToken: string) => void;
  onContinueOffline: () => void;
  onStartFreshWithJarvis?: (personaId: WorkspacePersonaId) => void;
  onBackToLanding?: () => void;
  onLaunchSandbox?: () => void;
  initialMagicToken?: string | null;
  initialResetToken?: string | null;
  pendingPlanLabel?: string | null;
  onClearUrlTokens?: () => void;
}

const PERSONA_ORDER: WorkspacePersonaId[] = ['business', 'creator', 'personal', 'software'];

export function AuthScreen({
  initialMode,
  accountCount,
  selectedPersonaId = 'business',
  onSelectPersona,
  onAuthenticated,
  onContinueOffline,
  onStartFreshWithJarvis,
  onBackToLanding,
  onLaunchSandbox,
  initialMagicToken = null,
  initialResetToken = null,
  pendingPlanLabel = null,
  onClearUrlTokens,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [recoveryMode, setRecoveryMode] = useState<
    'none' | 'magic_link' | 'forgot_password' | 'reset_password'
  >(initialResetToken ? 'reset_password' : 'none');
  const [activeResetToken, setActiveResetToken] = useState<string | null>(initialResetToken);
  const [recoveryBanner, setRecoveryBanner] = useState<string | null>(null);
  const [localDevOutbox, setLocalDevOutbox] = useState<{
    kind: 'password_reset' | 'magic_link';
    token: string;
    actionUrl: string;
    expiresInMinutes: number;
  } | null>(null);
  const [verifyingMagicLink, setVerifyingMagicLink] = useState<boolean>(Boolean(initialMagicToken));
  const [personaId, setPersonaId] = useState<WorkspacePersonaId>(selectedPersonaId);
  const [addStarterProject, setAddStarterProject] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = evaluatePasswordStrength(password);

  useEffect(() => {
    if (initialResetToken) {
      setActiveResetToken(initialResetToken);
      setRecoveryMode('reset_password');
    }
  }, [initialResetToken]);

  const consumeMagicToken = React.useCallback(
    async (tokenToVerify: string) => {
      setVerifyingMagicLink(true);
      setError(null);
      try {
        const resp = await fetch('/api/auth/verify-magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ token: tokenToVerify }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          user?: AuthUserProfile;
          sessionToken?: string;
          error?: string;
        };
        onClearUrlTokens?.();
        if (!resp.ok || !data.user || !data.sessionToken) {
          setError(data.error || 'This sign-in link has expired or was already used.');
          return;
        }
        setLocalDevOutbox(null);
        onAuthenticated(data.user, data.sessionToken);
      } catch {
        onClearUrlTokens?.();
        setError('Could not verify your magic sign-in link right now.');
      } finally {
        setVerifyingMagicLink(false);
      }
    },
    [onAuthenticated, onClearUrlTokens]
  );

  useEffect(() => {
    if (!initialMagicToken) return;
    void consumeMagicToken(initialMagicToken);
  }, [initialMagicToken, consumeMagicToken]);

  const handleRequestRecovery = async (kind: 'magic_link' | 'password_reset') => {
    setError(null);
    setRecoveryBanner(null);
    setLocalDevOutbox(null);
    if (!email.trim()) {
      setError('Enter your account email address first.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/auth/request-recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: email.trim(), kind }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        localDevOutbox?: {
          kind: 'password_reset' | 'magic_link';
          token: string;
          actionUrl: string;
          expiresInMinutes: number;
        };
      };
      if (!resp.ok) {
        setError(data.error || 'Could not send recovery email right now.');
        return;
      }
      setRecoveryBanner(
        data.message ||
          (kind === 'magic_link'
            ? 'If an account matches that email, a 15-minute single-use sign-in link has been sent.'
            : 'If an account matches that email, a 15-minute password reset link has been sent.')
      );
      if (data.localDevOutbox?.token) {
        setLocalDevOutbox(data.localDevOutbox);
      }
    } catch {
      setError('Network error while requesting email link.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const tokenToUse = activeResetToken || initialResetToken;
    if (!tokenToUse) {
      setError('Missing password reset token. Request a fresh link.');
      return;
    }
    if (!strength.valid) {
      setError('Choose a password with at least 8 characters and a number.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ token: tokenToUse, newPassword: password }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        user?: AuthUserProfile;
        sessionToken?: string;
        error?: string;
      };
      if (!resp.ok || !data.user || !data.sessionToken) {
        setError(data.error || 'Reset link expired or invalid. Request a fresh link.');
        return;
      }
      onClearUrlTokens?.();
      onAuthenticated(data.user, data.sessionToken);
    } catch {
      setError('Network error while resetting password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChoosePersona = (nextId: WorkspacePersonaId) => {
    setPersonaId(nextId);
    onSelectPersona?.(nextId, false);
  };

  const handleUnifiedGoogleSignIn = async () => {
    setError(null);
    setGoogleSubmitting(true);
    try {
      try {
        await signInWithGoogleWorkspace();
      } catch {
        await signInWithGoogleAccount();
      }

      const idToken = await getGoogleAuthIdToken(true);
      if (!idToken) {
        setError('Google sign-in finished, but no identity token was returned. Please try again.');
        return;
      }

      const resp = await fetch('/api/auth/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ idToken }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        user?: AuthUserProfile;
        sessionToken?: string;
        error?: string;
      };

      if (!resp.ok || !data.user || !data.sessionToken) {
        setError(data.error || 'Could not complete Google sign-in.');
        return;
      }

      onSelectPersona?.(personaId, addStarterProject);
      onAuthenticated(data.user, data.sessionToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/popup-closed-by-user|cancelled/i.test(msg)) {
        setError('Google sign-in window was closed before finishing.');
      } else {
        setError(msg || 'Google sign-in could not complete. You can also sign in with email below.');
      }
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register') {
      const check = validateRegistrationInput({
        email,
        displayName,
        password,
        confirmPassword,
      });
      if (!check.ok) {
        setError(check.error);
        return;
      }
    } else if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? { email: email.trim(), displayName: displayName.trim(), password }
          : { email: email.trim(), password };

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        user?: AuthUserProfile;
        sessionToken?: string;
        error?: string;
      };

      if (!resp.ok || !data.user || !data.sessionToken) {
        setError(
          data.error ||
            (mode === 'register' ? 'Could not create account.' : 'Invalid email or password.')
        );
        return;
      }

      onSelectPersona?.(personaId, addStarterProject);
      onAuthenticated(data.user, data.sessionToken);
    } catch {
      setError('Could not reach Folio right now. Check your connection or continue offline.');
    } finally {
      setSubmitting(false);
    }
  };

  const strengthColors = [
    'bg-black/[0.12] dark:bg-white/[0.12]',
    'bg-red-500',
    'bg-amber-500',
    'bg-[#2383E2]',
    'bg-[#0F7B6C]',
  ];

  const activePersonaCfg = WORKSPACE_PERSONAS[personaId] ?? WORKSPACE_PERSONAS.business;

  return (
    <div
      data-testid="auth-screen"
      className="flex min-h-screen w-full items-center justify-center bg-[#F7F6F3] px-4 py-8 text-[#37352F] sm:px-6 dark:bg-[#141414] dark:text-[#E6E5E1]"
    >
      <div className="grid w-full max-w-5xl grid-cols-1 items-stretch overflow-hidden rounded-xl border border-black/[0.09] bg-white shadow-sm lg:grid-cols-12 dark:border-white/[0.1] dark:bg-[#1B1B1B]">
        {/* Left Column: Plain-English Value + Workspace Focus Picker */}
        <div className="flex flex-col justify-between border-b border-black/[0.07] bg-[#FBFBFA] p-7 lg:col-span-6 lg:border-r lg:border-b-0 lg:p-10 dark:border-white/[0.08] dark:bg-[#171717]">
          <div>
            {(onBackToLanding || onLaunchSandbox) && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-xs">
                {onBackToLanding ? (
                  <button
                    type="button"
                    data-testid="auth-back-to-landing-btn"
                    onClick={onBackToLanding}
                    className="inline-flex items-center gap-1.5 font-medium text-[#5A5852] transition-colors hover:text-[#37352F] dark:text-[#A5A4A0] dark:hover:text-white"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Overview &amp; Pricing</span>
                  </button>
                ) : (
                  <span />
                )}
                {onLaunchSandbox && (
                  <button
                    type="button"
                    data-testid="auth-try-sandbox-btn"
                    onClick={onLaunchSandbox}
                    className="font-medium text-[#2383E2] hover:underline dark:text-[#68B5F8]"
                  >
                    Try Live Sandbox (no signup) →
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#37352F] text-sm font-bold text-white dark:bg-[#E6E5E1] dark:text-[#191919]">
                  F
                </span>
                <span className="text-base font-semibold tracking-tight whitespace-nowrap text-[#37352F] dark:text-white">
                  Folio Workspace
                </span>
              </div>
              {pendingPlanLabel && (
                <span className="font-mono text-[11px] font-medium text-[#0F7B6C] dark:text-[#4DAB9A]">
                  Plan: {pendingPlanLabel}
                </span>
              )}
            </div>

            <h1
              className="mt-6 text-2xl font-bold tracking-tight text-[#37352F] sm:text-3xl dark:text-white"
              style={{ textWrap: 'balance' }}
            >
              Your projects, daily schedule, meeting notes, and voice assistant — in one calm place.
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
              Replace scattered tabs with one private workspace that remembers what you are working on, blocks time for what matters today, and turns calls into clear action items.
            </p>

            {/* Plain-English Persona Selector */}
            <div className="mt-6">
              <div className="text-xs font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                What are you using Folio for?
              </div>
              <p className="mt-0.5 text-[11.5px] text-[#787774] dark:text-[#9B9A97]">
                Tailors your sidebar and sample templates — you can switch anytime.
              </p>

              <div
                role="radiogroup"
                aria-label="What are you using Folio for?"
                className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2"
              >
                {PERSONA_ORDER.map((id) => {
                  const item = WORKSPACE_PERSONAS[id];
                  const selected = personaId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`auth-persona-${id}`}
                      onClick={() => handleChoosePersona(id)}
                      className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? 'border-[#2383E2] bg-[#2383E2]/[0.07] dark:border-[#529CCA] dark:bg-[#2383E2]/[0.14]'
                          : 'border-black/[0.09] bg-white hover:bg-black/[0.02] dark:border-white/[0.1] dark:bg-[#1E1E1D] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="text-xs font-semibold text-[#37352F] dark:text-white">
                        {item.label}
                      </span>
                      <span className="mt-0.5 text-[11px] leading-snug text-[#787774] dark:text-[#9B9A97]">
                        {item.tagline}
                      </span>
                    </button>
                  );
                })}
              </div>

              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                <input
                  type="checkbox"
                  data-testid="auth-starter-project-checkbox"
                  checked={addStarterProject}
                  onChange={(e) => setAddStarterProject(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#2383E2]"
                />
                <span>
                  Include starter project: <strong>{activePersonaCfg.starterProject.title}</strong>
                </span>
              </label>
            </div>

            <div className="mt-6 space-y-3 border-t border-black/[0.07] pt-5 dark:border-white/[0.08]">
              <div className="flex items-start gap-2.5">
                <Mic className="mt-0.5 h-4 w-4 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                <div className="text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                  <strong className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Built-in voice chief-of-staff:
                  </strong>{' '}
                  Talk naturally to summarize projects, block focus time, or turn call notes into follow-ups.
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#2383E2]" />
                <div className="text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                  <strong className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Daily schedule &amp; Google Calendar:
                  </strong>{' '}
                  Connect Google once to see upcoming meetings alongside your daily focus plan.
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#D9730D]" />
                <div className="text-xs leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
                  <strong className="font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Private by default:
                  </strong>{' '}
                  Your pages and notes stay protected under your own account, even when working offline.
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 border-t border-black/[0.07] pt-3.5 text-xs text-[#787774] dark:border-white/[0.08] dark:text-[#9B9A97]">
            {accountCount === 0
              ? 'Ready in seconds — sign in with Google or create an email login.'
              : `${accountCount} workspace member${accountCount === 1 ? '' : 's'} active · Offline access ready`}
          </div>
        </div>

        {/* Right Column: Unified 1-Click Google Front Door + Email Fallback */}
        <div className="flex flex-col justify-center p-7 lg:col-span-6 lg:p-10">
          <div>
            <h2 className="text-lg font-semibold text-[#37352F] dark:text-white">
              Get started in one click
            </h2>
            <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
              Sign in with Google to unlock your workspace, Google Calendar, and Gemini voice assistant together.
            </p>

            <button
              type="button"
              data-testid="auth-google-continue-btn"
              onClick={() => void handleUnifiedGoogleSignIn()}
              disabled={googleSubmitting || submitting}
              className="mt-4 flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-black/[0.14] bg-white px-4 text-sm font-semibold whitespace-nowrap text-[#1F1F1F] shadow-2xs transition-colors hover:bg-[#F8F9FA] disabled:opacity-60 dark:border-white/[0.18] dark:bg-white dark:text-[#1F1F1F] dark:hover:bg-[#F1F3F4]"
            >
              {googleSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#4285F4]" />
              ) : (
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v2.98h3.86c2.26-2.09 3.56-5.17 3.56-8.8z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-2.98c-1.08.72-2.45 1.16-4.07 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.31c-.24-.72-.38-1.49-.38-2.31s.14-1.59.38-2.31V6.6H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.4l3.99-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.6l3.99 3.09c.95-2.85 3.6-4.94 6.72-4.94z"
                  />
                </svg>
              )}
              <span>
                {googleSubmitting ? 'Connecting Google account...' : 'Continue with Google'}
              </span>
            </button>
          </div>

          <div className="my-5 flex items-center gap-3 text-[11px] text-[#787774] dark:text-[#8E8D89]">
            <span className="h-px flex-1 bg-black/[0.08] dark:bg-white/[0.09]" />
            <span>or use email &amp; password</span>
            <span className="h-px flex-1 bg-black/[0.08] dark:bg-white/[0.09]" />
          </div>

          {/* Segmented Mode Switcher */}
          <div
            role="tablist"
            aria-label="Account mode"
            className="grid grid-cols-2 rounded-lg bg-black/[0.045] p-1 dark:bg-white/[0.06]"
          >
            <button
              type="button"
              role="tab"
              data-testid="auth-tab-login"
              aria-selected={mode === 'login'}
              onClick={() => {
                setMode('login');
                setRecoveryMode('none');
                setRecoveryBanner(null);
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === 'login'
                  ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2C2C2C] dark:text-white'
                  : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              data-testid="auth-tab-register"
              aria-selected={mode === 'register'}
              onClick={() => {
                setMode('register');
                setRecoveryMode('none');
                setRecoveryBanner(null);
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === 'register'
                  ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2C2C2C] dark:text-white'
                  : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Create Account
            </button>
          </div>

          {verifyingMagicLink && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#2383E2]/30 bg-[#2383E2]/[0.07] px-3 py-2.5 text-xs text-[#2383E2] dark:text-[#68B5F8]">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>Verifying your single-use sign-in link…</span>
            </div>
          )}

          {recoveryBanner && (
            <div
              role="status"
              data-testid="auth-recovery-status-banner"
              className="mt-4 flex items-start gap-2 rounded-lg border border-[#0F7B6C]/30 bg-[#0F7B6C]/[0.08] px-3 py-2.5 text-xs text-[#0F7B6C] dark:text-[#4DAB9A]"
            >
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{recoveryBanner}</span>
            </div>
          )}

          {localDevOutbox && (
            <div
              data-testid="auth-local-dev-outbox"
              className="mt-3 space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/[0.08] p-3 text-xs text-[#37352F] dark:text-[#EAE9E5]"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <span>LOCAL DEV OUTBOX · RESEND_API_KEY UNSET</span>
                <span>TTL: {localDevOutbox.expiresInMinutes}m</span>
              </div>
              <p className="text-[11.5px] leading-relaxed text-[#5A5852] dark:text-[#C2C1BC]">
                Outbound SMTP/Resend is not configured in this local environment. Open the single-use verification link directly below:
              </p>
              <button
                type="button"
                data-testid="auth-local-dev-outbox-open-btn"
                onClick={() => {
                  if (localDevOutbox.kind === 'magic_link') {
                    void consumeMagicToken(localDevOutbox.token);
                  } else {
                    setActiveResetToken(localDevOutbox.token);
                    setRecoveryMode('reset_password');
                    setLocalDevOutbox(null);
                    setRecoveryBanner(null);
                  }
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#37352F] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#23211C] dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>
                  {localDevOutbox.kind === 'magic_link'
                    ? 'Complete Single-Use Magic Link Sign-In'
                    : 'Open Single-Use Password Reset Form'}
                </span>
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              data-testid="auth-error-banner"
              className="mt-4 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/[0.07] px-3 py-2.5 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {recoveryMode === 'reset_password' ? (
            <form onSubmit={handleResetPasswordSubmit} className="mt-4 space-y-3.5">
              <div className="text-xs font-medium text-[#5A5852] dark:text-[#B4B3AE]">
                Choose a new password for your Folio account:
              </div>
              <div>
                <label
                  htmlFor="auth-new-password"
                  className="mb-1 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  New password
                </label>
                <input
                  id="auth-new-password"
                  data-testid="auth-new-password-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters with a number"
                  className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="auth-reset-confirm-password"
                  className="mb-1 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  Confirm new password
                </label>
                <input
                  id="auth-reset-confirm-password"
                  data-testid="auth-reset-confirm-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your new password"
                  className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                />
              </div>
              <button
                type="submit"
                data-testid="auth-reset-submit-btn"
                disabled={submitting}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#37352F] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#23211C] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                <KeyRound className="h-4 w-4" />
                <span>{submitting ? 'Updating password…' : 'Save New Password & Sign In'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecoveryMode('none');
                  onClearUrlTokens?.();
                }}
                className="text-xs font-medium text-[#787774] hover:text-[#37352F] dark:hover:text-white"
              >
                ← Back to sign-in
              </button>
            </form>
          ) : recoveryMode === 'magic_link' || recoveryMode === 'forgot_password' ? (
            <div className="mt-4 space-y-3.5">
              <p className="text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                {recoveryMode === 'magic_link'
                  ? 'Enter your email to receive a single-use 15-minute passwordless sign-in link.'
                  : 'Enter your email to receive a 15-minute password reset link.'}
              </p>
              <div>
                <label
                  htmlFor="auth-recovery-email"
                  className="mb-1 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  Email address
                </label>
                <input
                  id="auth-recovery-email"
                  data-testid="auth-recovery-email-input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                />
              </div>
              <button
                type="button"
                data-testid="auth-send-recovery-btn"
                disabled={submitting}
                onClick={() =>
                  void handleRequestRecovery(
                    recoveryMode === 'magic_link' ? 'magic_link' : 'password_reset'
                  )
                }
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#37352F] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#23211C] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
              >
                <Mail className="h-4 w-4" />
                <span>
                  {submitting
                    ? 'Sending link…'
                    : recoveryMode === 'magic_link'
                      ? 'Send Passwordless Sign-In Link'
                      : 'Send Password Reset Link'}
                </span>
              </button>
              <button
                type="button"
                data-testid="auth-cancel-recovery-btn"
                onClick={() => {
                  setRecoveryMode('none');
                  setRecoveryBanner(null);
                  setError(null);
                }}
                className="text-xs font-medium text-[#787774] hover:text-[#37352F] dark:hover:text-white"
              >
                ← Back to password sign-in
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              {mode === 'register' && (
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="mb-1 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Your name
                  </label>
                  <input
                    id="auth-display-name"
                    data-testid="auth-name-input"
                    type="text"
                    autoComplete="name"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="mb-1 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  Email address
                </label>
                <input
                  id="auth-email"
                  data-testid="auth-email-input"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Password
                  </label>
                  {mode === 'login' && (
                    <div className="flex items-center gap-3 text-[11px]">
                      <button
                        type="button"
                        data-testid="auth-magic-link-trigger"
                        onClick={() => {
                          setRecoveryMode('magic_link');
                          setRecoveryBanner(null);
                          setError(null);
                        }}
                        className="font-medium text-[#2383E2] hover:underline dark:text-[#68B5F8]"
                      >
                        Email sign-in link
                      </button>
                      <button
                        type="button"
                        data-testid="auth-forgot-password-trigger"
                        onClick={() => {
                          setRecoveryMode('forgot_password');
                          setRecoveryBanner(null);
                          setError(null);
                        }}
                        className="text-[#787774] hover:text-[#37352F] hover:underline dark:text-[#9B9A97] dark:hover:text-white"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    data-testid="auth-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'At least 8 characters with a number' : 'Enter your password'}
                    className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent pr-10 pl-3 text-sm text-[#37352F] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#787774] hover:text-[#37352F] dark:hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {mode === 'register' && password.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1 rounded-full transition-colors ${
                            strength.score >= step
                              ? strengthColors[strength.score]
                              : 'bg-black/[0.08] dark:bg-white/[0.1]'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#787774]">
                      <span>Strength: {strength.label}</span>
                      {strength.valid && (
                        <span className="inline-flex items-center gap-1 text-[#0F7B6C] dark:text-[#4DAB9A]">
                          <Check className="h-3 w-3" /> Ready
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {mode === 'register' && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="mb-1 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                  >
                    Confirm password
                  </label>
                  <input
                    id="auth-confirm-password"
                    data-testid="auth-confirm-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                  />
                </div>
              )}

              <button
                type="submit"
                data-testid="auth-submit-btn"
                disabled={submitting || googleSubmitting}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#37352F] px-4 text-sm font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#23211C] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
              >
                {mode === 'register' ? (
                  <>
                    <UserPlus className="h-4 w-4" />
                    <span>{submitting ? 'Creating account...' : 'Create Email Account'}</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="h-4 w-4" />
                    <span>{submitting ? 'Signing in...' : 'Sign In with Email'}</span>
                  </>
                )}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.07] pt-4 text-xs dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setMode((m) => (m === 'login' ? 'register' : 'login'));
                setError(null);
              }}
              className="font-medium whitespace-nowrap text-[#2383E2] hover:underline"
            >
              {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
            </button>

            <button
              type="button"
              data-testid="auth-continue-offline-btn"
              onClick={() => {
                onSelectPersona?.(personaId, addStarterProject);
                onContinueOffline();
              }}
              className="whitespace-nowrap text-[#787774] hover:text-[#37352F] hover:underline dark:text-[#9B9A97] dark:hover:text-white"
            >
              Continue without signing in
            </button>
          </div>

          {onStartFreshWithJarvis && (
            <div className="mt-3 rounded-xl border border-black/[0.07] bg-[#F8F8F6] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-[#242423]">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 text-xs text-[#5A5852] dark:text-[#B4B3AE]">
                  Skip sample clutter — tell Jarvis your projects in 30s.
                </div>
                <button
                  type="button"
                  data-testid="auth-start-fresh-jarvis-btn"
                  onClick={() => onStartFreshWithJarvis(personaId)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F7B6C] px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#0B6256]"
                >
                  <Mic className="h-3.5 w-3.5" />
                  <span>Start Fresh with Jarvis</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
