import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        data-testid="pwa-install-btn"
        onClick={() => {
          if (isInstallable) {
            void install();
          } else {
            setShowGuide(true);
          }
        }}
        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[#37352F] transition-colors hover:bg-black/[0.05] dark:text-[#E6E5E1] dark:hover:bg-white/[0.06]"
      >
        <Download className="h-3.5 w-3.5 shrink-0 text-[#0F7B6C] dark:text-[#4DAB9A]" />
        <span className="truncate">{isIOS ? 'Install on iPhone / iPad' : 'Install Folio App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-label="Install Folio as an offline app"
            data-testid="pwa-install-guide-modal"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-black/[0.1] bg-white p-5 shadow-xl dark:border-white/[0.12] dark:bg-[#222222]"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#37352F] dark:text-white">
                <Smartphone className="h-4 w-4 text-[#0F7B6C] dark:text-[#4DAB9A]" />
                <span>{isIOS ? 'Install on iPhone or iPad' : 'Install Standalone App'}</span>
              </div>
              <button
                type="button"
                aria-label="Close install instructions"
                onClick={() => setShowGuide(false)}
                className="rounded p-1 text-[#787774] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                <li>Tap the <strong>Share</strong> button in the Safari toolbar.</li>
                <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                <li>Launch Folio directly from your Home Screen with full offline E2EE storage.</li>
              </ol>
            ) : (
              <div className="mt-3 space-y-2 text-xs leading-relaxed text-[#5A5852] dark:text-[#B4B3AE]">
                <p>
                  Folio is configured with an offline Service Worker and Web App Manifest for standalone desktop and mobile installation.
                </p>
                <p>
                  Open Folio in a top-level browser tab and click the <strong>Install Folio</strong> icon in your browser address bar (or <strong>Menu → Install App</strong>) to pin it to your dock or home screen.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full rounded-lg bg-[#37352F] py-2 text-xs font-medium text-white transition-colors hover:bg-[#262520] dark:bg-[#E6E5E1] dark:text-[#191919]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC<{ simulatedOffline?: boolean }> = ({
  simulatedOffline = false,
}) => {
  const isOnline = useOnlineStatus();

  if (isOnline && !simulatedOffline) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="pwa-offline-indicator"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-700/25 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 shadow-md dark:border-amber-400/25 dark:bg-[#2A2215] dark:text-amber-200"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
      <span>Offline mode — edits stay encrypted in IndexedDB and sync on reconnect</span>
    </div>
  );
};
