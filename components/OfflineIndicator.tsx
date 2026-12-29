'use client';

import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { isUiMotionActive } from '@/lib/gfx/uiMotionPref';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const [exiting, setExiting] = useState(false);
  const [prevOnline, setPrevOnline] = useState(isOnline);

  if (isOnline !== prevOnline) {
    setPrevOnline(isOnline);
    if (isOnline) {
      setExiting(true);
    } else {
      setExiting(false);
    }
  }

  useEffect(() => {
    if (!exiting) return;
    const delay = isUiMotionActive() ? 145 : 0;
    const t = window.setTimeout(() => setExiting(false), delay);
    return () => window.clearTimeout(t);
  }, [exiting]);

  if (isOnline && !exiting) return null;

  return (
    <div
      role="status"
      className={`${
        exiting ? 'jx-slide-down-exit' : 'jx-slide-down'
      } fixed bottom-20 md:bottom-4 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-500 text-zinc-950 px-3.5 py-2 text-xs font-semibold shadow-lg`}
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline mode — cached workspace active</span>
    </div>
  );
}
