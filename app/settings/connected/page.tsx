'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { sanitizeReturnPath } from '@/lib/connections/redirect';

function ConnectedRedirectInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const next = new URLSearchParams();
    next.set('section', 'connected');
    const oauth = searchParams.get('oauth');
    if (oauth && /^[a-z_]{1,32}$/.test(oauth)) {
      next.set('oauth', oauth);
    }
    const ret = searchParams.get('return');
    if (ret) {
      next.set('return', sanitizeReturnPath(ret, '/'));
    }
    router.replace(`/settings?${next.toString()}`);
  }, [router, searchParams]);

  return (
    <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-6">
      <span className="inline-flex items-center gap-2 text-xs text-[var(--jx-text-2)]">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
        <span>Opening Connected settings…</span>
      </span>
    </div>
  );
}

export default function SettingsConnectedRedirectPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-6 text-xs text-[var(--jx-text-2)]">
          Opening Connected settings…
        </div>
      }
    >
      <ConnectedRedirectInner />
    </Suspense>
  );
}
