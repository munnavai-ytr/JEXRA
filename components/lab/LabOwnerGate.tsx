'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, ShieldOff } from 'lucide-react';
import { getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';

export interface LabOwnerGateProps {
  children: React.ReactNode;
}

/**
 * Reuses the exact same owner verification flow as `components/admin/AdminDashboard.tsx`:
 * requires `isAdminSessionActive` AND a live `supabase.rpc('is_current_user_admin') === true` check.
 */
export function LabOwnerGate({ children }: LabOwnerGateProps) {
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);

  const [checking, setChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let active = true;

    const verify = async () => {
      if (!isAdminSessionActive) {
        if (active) {
          setAllowed(false);
          setChecking(false);
        }
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        if (active) {
          setAllowed(false);
          setChecking(false);
        }
        return;
      }

      try {
        const { data, error } = await supabase.rpc('is_current_user_admin');
        if (!active) return;
        if (error || data !== true) {
          setAdminSessionActive(false);
          setAllowed(false);
        } else {
          setAllowed(true);
        }
      } catch {
        if (active) {
          setAdminSessionActive(false);
          setAllowed(false);
        }
      } finally {
        if (active) setChecking(false);
      }
    };

    void verify();
    return () => {
      active = false;
    };
  }, [isAdminSessionActive, setAdminSessionActive]);

  if (checking) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Verifying admin permissions...</span>
        </div>
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto">
            <ShieldOff className="w-6 h-6 text-rose-500" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-display font-bold text-[var(--jx-text)] leading-[1.3]">
              No access
            </h1>
            <p className="text-sm text-[var(--jx-text-2)] leading-[1.6]">
              Engine Lab is available only to the JEXRA owner through the Admin panel.
            </p>
          </div>
          <Link
            href="/"
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:border-[var(--jx-accent)]/50"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to home</span>
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
