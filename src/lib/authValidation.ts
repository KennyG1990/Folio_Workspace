export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  valid: boolean;
  reasons: string[];
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  const email = normalizeEmail(raw);
  if (email.length < 5 || email.length > 160) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function sanitizeDisplayName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 64);
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const reasons: string[] = [];
  if (password.length < 8) {
    reasons.push('At least 8 characters');
  }
  if (password.length > 128) {
    reasons.push('At most 128 characters');
  }

  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;

  if (!/[a-zA-Z]/.test(password)) {
    reasons.push('Include at least one letter');
  }
  if (!/\d/.test(password)) {
    reasons.push('Include at least one number');
  }

  const boundedScore = Math.min(4, Math.max(0, password.length < 8 ? 0 : score)) as 0 | 1 | 2 | 3 | 4;
  const labelMap: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    0: 'Too short',
    1: 'Weak',
    2: 'Fair',
    3: 'Good',
    4: 'Strong',
  };

  return {
    score: boundedScore,
    label: labelMap[boundedScore],
    valid: password.length >= 8 && password.length <= 128 && /[a-zA-Z]/.test(password) && /\d/.test(password),
    reasons,
  };
}

export function validateRegistrationInput(input: {
  email: string;
  displayName: string;
  password: string;
  confirmPassword?: string;
}): { ok: true; email: string; displayName: string } | { ok: false; error: string } {
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  const displayName = sanitizeDisplayName(input.displayName);
  if (displayName.length < 2) {
    return { ok: false, error: 'Display name must be at least 2 characters.' };
  }
  const strength = evaluatePasswordStrength(input.password);
  if (!strength.valid) {
    return {
      ok: false,
      error: `Password requirements: ${strength.reasons.join(', ')}.`,
    };
  }
  if (input.confirmPassword !== undefined && input.password !== input.confirmPassword) {
    return { ok: false, error: 'Passwords do not match.' };
  }
  return { ok: true, email, displayName };
}

const AVATAR_PALETTE = ['#2383E2', '#0F7B6C', '#D9730D', '#6940A5', '#AD1A72', '#448361'];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}
