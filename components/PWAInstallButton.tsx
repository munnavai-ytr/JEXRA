'use client';

import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '@/hooks/usePWAInstall';

export function PWAInstallButton({
  compact = false,
  showStatusFallback = false,
}: {
  compact?: boolean;
  showStatusFallback?: boolean;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    if (!showStatusFallback) return null;
    return (
      <span className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap">
        App installed
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-900/5 dark:bg-white/[0.07] hover:bg-zinc-900/10 dark:hover:bg-white/[0.12] border border-zinc-200 dark:border-white/[0.08] text-zinc-900 dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
      >
        <Download className="w-4 h-4 text-[#F5C451]" />
        {!compact && <span>Install app</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-900/5 dark:bg-white/[0.07] hover:bg-zinc-900/10 dark:hover:bg-white/[0.12] border border-zinc-200 dark:border-white/[0.08] text-zinc-900 dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150"
        >
          <Share className="w-4 h-4 text-[#60A5FA]" />
          {!compact && <span>Install app</span>}
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-[20px] bg-white dark:bg-[#14151a] border border-zinc-200 dark:border-white/[0.1] p-6 shadow-2xl">
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
                  Install JEXRA on iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close guide"
                  className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-zinc-600 dark:text-zinc-300">
                <li>1. Tap the Share icon in the Safari toolbar.</li>
                <li>2. Scroll down and select Add to Home Screen.</li>
                <li>3. Tap Add to launch JEXRA as a standalone app.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full min-h-[44px] rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (!showStatusFallback) return null;

  return (
    <span className="min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.05] border border-zinc-200 dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400 text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap">
      <Download className="w-3.5 h-3.5" />
      <span>Use browser menu to install</span>
    </span>
  );
}
