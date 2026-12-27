'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, ShieldCheck } from 'lucide-react';
import {
  OAUTH_DIAG_CALLBACK_STORAGE_KEY,
  OAUTH_DIAG_STATE_STORAGE_KEY,
  type OAuthDiagCallbackPayload,
} from '@/lib/connections/elevenlabs/browser/oauthTest';

function OAuthCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const errorParam = searchParams.get('error');
  const statusText = errorParam
    ? `Returned error (${errorParam}). Returning to diagnostic...`
    : 'Completing connection check...';

  useEffect(() => {
    const code = searchParams.get('code') ?? undefined;
    const state = searchParams.get('state') ?? undefined;
    const error = searchParams.get('error') ?? undefined;
    const errorDescription = searchParams.get('error_description') ?? undefined;

    let expectedState: string | null = null;
    try {
      expectedState = window.sessionStorage.getItem(OAUTH_DIAG_STATE_STORAGE_KEY);
    } catch {
      expectedState = null;
    }

    const stateMatch = Boolean(expectedState && state && expectedState === state);
    const payload: OAuthDiagCallbackPayload = {
      code,
      state,
      stateMatch,
      error,
      errorDescription,
      receivedAt: new Date().toISOString(),
    };

    try {
      window.sessionStorage.setItem(OAUTH_DIAG_CALLBACK_STORAGE_KEY, JSON.stringify(payload));
      window.history.replaceState(null, '', '/oauth/callback');
    } catch {
      // Best-effort storage & URL cleanup
    }

    const timer = window.setTimeout(() => {
      router.replace('/lab/eleven-oauth');
    }, 150);

    return () => window.clearTimeout(timer);
  }, [router, searchParams]);

  return (
    <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-6 text-center space-y-3">
        <div className="w-10 h-10 rounded-xl bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/30 mx-auto flex items-center justify-center">
          <ShieldCheck className="w-5 h-5 text-[var(--jx-accent)]" />
        </div>
        <h1 className="text-sm font-semibold">OAuth Callback</h1>
        <p className="text-xs text-[var(--jx-text-2)] flex items-center justify-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)]" />
          <span>{statusText}</span>
        </p>
        <Link
          href="/lab/eleven-oauth"
          className="inline-flex items-center justify-center min-h-[40px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
        >
          Back to diagnostic
        </Link>
      </div>
    </div>
  );
}

export default function OAuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-6 text-xs text-[var(--jx-text-2)]">
          Loading callback...
        </div>
      }
    >
      <OAuthCallbackInner />
    </Suspense>
  );
}
