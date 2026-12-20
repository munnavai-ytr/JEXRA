'use client';

import React, { useEffect, useState } from 'react';

function isEditableTarget(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable;
}

export function FilmActionBar({
  disabledReason,
  children,
}: {
  disabledReason?: string | null;
  children: React.ReactNode;
}) {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

    let blurTimer: number | null = null;
    const updateFromViewport = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const shrunk = window.innerHeight - vv.height > 120;
      if (shrunk) {
        setKeyboardOpen(true);
      } else if (!isEditableTarget(document.activeElement)) {
        setKeyboardOpen(false);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      if (blurTimer) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isCoarsePointer && isEditableTarget(e.target)) {
        setKeyboardOpen(true);
      }
    };

    const onFocusOut = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        const vv = window.visualViewport;
        const shrunk = vv ? window.innerHeight - vv.height > 120 : false;
        if (!shrunk && !isEditableTarget(document.activeElement)) {
          setKeyboardOpen(false);
        }
      }, 120);
    };

    const root = document.getElementById('film-wizard-root') ?? document;
    root.addEventListener('focusin', onFocusIn as EventListener);
    root.addEventListener('focusout', onFocusOut as EventListener);
    window.visualViewport?.addEventListener('resize', updateFromViewport);

    return () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      root.removeEventListener('focusin', onFocusIn as EventListener);
      root.removeEventListener('focusout', onFocusOut as EventListener);
      window.visualViewport?.removeEventListener('resize', updateFromViewport);
    };
  }, []);

  if (keyboardOpen) {
    return null;
  }

  return (
    <div className="fixed bottom-0 right-0 left-0 md:left-64 z-40 bg-[var(--jx-page)]/95 backdrop-blur-md border-t border-[var(--jx-border)] px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="max-w-xl mx-auto space-y-1.5">
        {disabledReason && (
          <p className="text-[12px] text-[var(--jx-text-2)] leading-snug truncate">
            {disabledReason}
          </p>
        )}
        <div className="flex items-center gap-2.5">{children}</div>
      </div>
    </div>
  );
}

export function FilmActionBarSpacer() {
  return <div className="h-[calc(7rem+env(safe-area-inset-bottom))]" aria-hidden="true" />;
}
