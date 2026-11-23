import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Lock,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { evaluatePasswordStrength, validateRegistrationInput } from '../lib/authValidation';
import type { AuthUserProfile } from '../types/notion';

interface AuthScreenProps {
  initialMode: 'login' | 'register';
  accountCount: number;
  darkMode: boolean;
  onAuthenticated: (user: AuthUserProfile, sessionToken: string) => void;
  onContinueOffline: () => void;
}

export function AuthScreen({
  initialMode,
  accountCount,
  onAuthenticated,
  onContinueOffline,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = evaluatePasswordStrength(password);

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
        setError(data.error || (mode === 'register' ? 'Could not create account.' : 'Invalid email or password.'));
        return;
      }

      onAuthenticated(data.user, data.sessionToken);
    } catch {
      setError('Could not reach the Folio server. Check your connection or continue offline.');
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

  return (
    <div
      data-testid="auth-screen"
      className="flex min-h-screen w-full items-center justify-center bg-[#F7F6F3] px-6 py-10 text-[#37352F] dark:bg-[#141414] dark:text-[#E6E5E1]"
    >
      <div className="grid w-full max-w-5xl grid-cols-1 items-stretch overflow-hidden rounded-xl border border-black/[0.09] bg-white shadow-sm lg:grid-cols-12 dark:border-white/[0.1] dark:bg-[#1B1B1B]">
        {/* Left Editorial Column */}
        <div className="flex flex-col justify-between border-b border-black/[0.07] bg-[#FBFBFA] p-8 lg:col-span-6 lg:border-r lg:border-b-0 lg:p-11 dark:border-white/[0.08] dark:bg-[#171717]">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#37352F] text-sm font-bold text-white dark:bg-[#E6E5E1] dark:text-[#191919]">
                F
              </span>
              <span className="text-base font-semibold tracking-tight text-[#37352F] dark:text-white">
                Folio Workspace
              </span>
            </div>

            <h1
              className="mt-8 text-3xl font-bold tracking-tight text-[#37352F] dark:text-white"
              style={{ textWrap: 'balance' }}
            >
              Your private workspace, canvas, and agent hub — under your own account.
            </h1>

            <p className="mt-4 text-sm leading-relaxed text-[#5A5852] dark:text-[#A5A4A0]">
              Sign in or create an account to persist your workspace identity, spatial canvas layouts, databases, and agent workflows on your self-hosted Folio server.
            </p>

            <div className="mt-8 space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                <div>
                  <div className="text-xs font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Salted Password Security &amp; Sessions
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                    Passwords are never stored in plaintext — each credential is hashed server-side with unique random salts and verified in constant time.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#2383E2]" />
                <div>
                  <div className="text-xs font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    Documents, Databases &amp; Spatial Canvas
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                    Switch any page or database between structured tables and a freeform spatial canvas whose coordinates persist across sessions.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#D9730D]" />
                <div>
                  <div className="text-xs font-semibold text-[#37352F] dark:text-[#F1F1EF]">
                    End-to-End Encrypted Local Vault
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
                    Workspace pages encrypt client-side with AES-256-GCM before syncing to SQLite, with optional offline-first access.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-10 border-t border-black/[0.07] pt-4 text-xs text-[#787774] dark:border-white/[0.08] dark:text-[#9B9A97]">
            {accountCount === 0
              ? 'First-run setup: the first account you create becomes the Workspace Owner.'
              : `${accountCount} registered account${accountCount === 1 ? '' : 's'} on this self-hosted instance.`}
          </div>
        </div>

        {/* Right Form Column */}
        <div className="flex flex-col justify-center p-8 lg:col-span-6 lg:p-11">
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
                setError(null);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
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
                setError(null);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                mode === 'register'
                  ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2C2C2C] dark:text-white'
                  : 'text-[#787774] hover:text-[#37352F] dark:text-[#9B9A97] dark:hover:text-white'
              }`}
            >
              Create Account
            </button>
          </div>

          <div className="mt-6">
            <h2 className="text-lg font-semibold text-[#37352F] dark:text-white">
              {mode === 'register' ? 'Create your Folio account' : 'Welcome back'}
            </h2>
            <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
              {mode === 'register'
                ? 'Set your name, email, and a strong password stored securely on your Folio server.'
                : 'Enter your email and password to unlock your workspace session.'}
            </p>
          </div>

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

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="mb-1.5 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
                >
                  Full name
                </label>
                <input
                  id="auth-display-name"
                  data-testid="auth-name-input"
                  type="text"
                  autoComplete="name"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="h-10 w-full rounded-md border border-black/[0.14] bg-transparent px-3 text-sm text-[#37352F] outline-none transition-colors focus:border-[#2383E2] dark:border-white/[0.16] dark:text-white"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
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
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
              >
                Password
              </label>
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
                        <Check className="h-3 w-3" /> Meets policy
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
                  className="mb-1.5 block text-xs font-medium text-[#37352F] dark:text-[#E6E5E1]"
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
              disabled={submitting}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#37352F] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#23211C] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919] dark:hover:bg-white"
            >
              {mode === 'register' ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  {submitting ? 'Creating account...' : 'Create Account'}
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  {submitting ? 'Signing in...' : 'Sign In'}
                </>
              )}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.07] pt-4 text-xs dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setMode((m) => (m === 'login' ? 'register' : 'login'));
                setError(null);
              }}
              className="font-medium text-[#2383E2] hover:underline"
            >
              {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
            </button>

            <button
              type="button"
              data-testid="auth-continue-offline-btn"
              onClick={onContinueOffline}
              className="text-[#787774] hover:text-[#37352F] hover:underline dark:text-[#9B9A97] dark:hover:text-white"
            >
              Continue in Local Offline Mode
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
