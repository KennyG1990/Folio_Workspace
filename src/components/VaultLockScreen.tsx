import React, { useState } from 'react';
import { Lock } from 'lucide-react';

interface VaultLockScreenProps {
  fingerprint: string;
  onUnlockPassphrase: (passphrase: string) => Promise<{ ok: boolean; error?: string }>;
  onUnlockRecoveryKey: (recoveryKey: string) => Promise<{ ok: boolean; error?: string }>;
}

export function VaultLockScreen({
  fingerprint,
  onUnlockPassphrase,
  onUnlockRecoveryKey,
}: VaultLockScreenProps) {
  const [mode, setMode] = useState<'passphrase' | 'recovery'>('passphrase');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    const res =
      mode === 'passphrase'
        ? await onUnlockPassphrase(value)
        : await onUnlockRecoveryKey(value);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error || 'Could not decrypt vault.');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F7F5] px-4 dark:bg-[#191919]">
      <div className="w-full max-w-md rounded-xl border border-black/[0.09] bg-white p-7 shadow-lg dark:border-white/[0.1] dark:bg-[#222222]">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#37352F] text-white dark:bg-[#E6E5E1] dark:text-[#191919]">
          <Lock className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-[#37352F] dark:text-white">
          Unlock Encrypted Folio Vault
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-[#787774] dark:text-[#9B9A97]">
          Your pages and databases are encrypted client-side with AES-256-GCM. Enter your vault
          passphrase or 256-bit recovery key to decrypt locally.
        </p>
        <div className="mt-2 font-mono text-[11px] text-[#787774]">
          Key fingerprint: {fingerprint}
        </div>

        <div className="mt-4 flex gap-1 rounded-md bg-black/[0.045] p-0.5 dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setMode('passphrase');
              setValue('');
              setError('');
            }}
            className={`flex-1 rounded py-1.5 text-xs font-medium ${
              mode === 'passphrase'
                ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                : 'text-[#787774]'
            }`}
          >
            Passphrase
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('recovery');
              setValue('');
              setError('');
            }}
            className={`flex-1 rounded py-1.5 text-xs font-medium ${
              mode === 'recovery'
                ? 'bg-white text-[#37352F] shadow-xs dark:bg-[#2E2E2E] dark:text-white'
                : 'text-[#787774]'
            }`}
          >
            Recovery Key
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <input
            type={mode === 'passphrase' ? 'password' : 'text'}
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={mode === 'passphrase' ? 'Vault passphrase...' : 'FOLIO-XXXX-XXXX-...'}
            className={`h-10 w-full rounded-md border border-black/[0.12] bg-transparent px-3 text-sm text-[#37352F] outline-none focus:border-[#2383E2] dark:border-white/[0.14] dark:text-white ${
              mode === 'recovery' ? 'font-mono text-xs' : ''
            }`}
          />
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="h-10 w-full rounded-md bg-[#37352F] text-sm font-medium text-white hover:bg-[#24231F] disabled:opacity-50 dark:bg-[#E6E5E1] dark:text-[#191919]"
          >
            {submitting ? 'Deriving Key & Decrypting...' : 'Unlock Workspace'}
          </button>
        </form>
      </div>
    </div>
  );
}
