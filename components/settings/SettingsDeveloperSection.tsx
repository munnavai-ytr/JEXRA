'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Cpu,
  KeyRound,
  Monitor,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { testSupabaseProjectRoundTrip } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import {
  getContextEventCounts,
  getWebGLContextsAlive,
  isPreviewSleepingNow,
} from '@/lib/render3d';
import {
  applySafeGfxToDocument,
  readSafeGfxMode,
  writeSafeGfxMode,
} from '@/lib/gfx/safeMode';
import {
  readPreviewSleepEnabled,
  writePreviewSleepEnabled,
} from '@/lib/gfx/previewSleepPref';
import {
  readAdvancedPreviewEnabled,
  writeAdvancedPreviewEnabled,
} from '@/lib/gfx/advancedPreviewPref';
import {
  collectBrowserGraphicsInfo,
  formatGraphicsInfo,
} from '@/lib/gfx/graphicsInfo';
import { SpringSwitch } from './SettingsPrimitives';

export function SettingsDeveloperSection({
  isAdmin = false,
  displayedUserId,
  sessionStatus,
  unsyncedLocalCount,
  onAuthUserIdChange,
  onSessionStatusChange,
}: {
  isAdmin?: boolean;
  displayedUserId: string;
  sessionStatus: string;
  unsyncedLocalCount: number;
  onAuthUserIdChange: (uid: string | null) => void;
  onSessionStatusChange: (status: string) => void;
}) {
  const lastSaveError = useAppStore((s) => s.lastSaveError);
  const addToast = useAppStore((s) => s.addToast);

  const [safeGfx, setSafeGfx] = useState<boolean>(() => readSafeGfxMode());
  const [previewSleep, setPreviewSleep] = useState<boolean>(() => readPreviewSleepEnabled());
  const [advancedPreview, setAdvancedPreview] = useState<boolean>(() =>
    readAdvancedPreviewEnabled()
  );
  const [gfxCopied, setGfxCopied] = useState(false);

  const graphicsText = useMemo(() => {
    const snap = collectBrowserGraphicsInfo(getContextEventCounts(), safeGfx);
    return formatGraphicsInfo({
      ...snap,
      previewSleepEnabled: previewSleep,
      previewSleeping: isPreviewSleepingNow(),
      webglContextsAlive: getWebGLContextsAlive(),
    });
  }, [safeGfx, previewSleep]);

  const [testingInsert, setTestingInsert] = useState(false);
  const [testInsertResult, setTestInsertResult] = useState<{
    ok: boolean;
    message: string;
    code?: string;
  } | null>(null);

  const handleToggleSafeGfx = (next: boolean) => {
    setSafeGfx(next);
    writeSafeGfxMode(next);
    applySafeGfxToDocument(next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('jexra:safegfx'));
    }
    addToast({
      type: 'success',
      title: next ? 'Safe graphics mode enabled' : 'Safe graphics mode disabled',
      message: next
        ? 'Animations, blur effects, and live preview loop are turned off.'
        : 'Standard preview playback restored.',
    });
  };

  const handleTogglePreviewSleep = (next: boolean) => {
    setPreviewSleep(next);
    writePreviewSleepEnabled(next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('jexra:previewsleep'));
    }
    addToast({
      type: 'success',
      title: next ? 'Preview GPU sleep enabled' : 'Preview GPU sleep disabled',
      message: next
        ? '3D preview pauses and frees GPU memory during AI voice and export.'
        : '3D preview stays mounted while busy.',
    });
  };

  const handleToggleAdvancedPreview = (next: boolean) => {
    setAdvancedPreview(next);
    writeAdvancedPreviewEnabled(next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('jexra:advancedpreview'));
    }
    addToast({
      type: 'success',
      title: next ? 'Advanced preview controls shown' : 'Advanced preview controls hidden',
      message: next
        ? 'Stats HUD, Loop, 0.5x speed, quality/look selector, and export technical details are visible.'
        : 'Preview stays minimal by default.',
    });
  };

  const handleCopyGraphicsInfo = async () => {
    try {
      await navigator.clipboard.writeText(graphicsText);
      setGfxCopied(true);
      window.setTimeout(() => setGfxCopied(false), 1800);
      addToast({ type: 'success', title: 'Graphics info copied' });
    } catch {
      addToast({ type: 'error', title: 'Could not copy graphics info' });
    }
  };

  const handleTestSupabaseInsert = async () => {
    setTestingInsert(true);
    setTestInsertResult(null);
    try {
      const res = await testSupabaseProjectRoundTrip();
      onAuthUserIdChange(res.userId);
      onSessionStatusChange(res.sessionStatus);
      setTestInsertResult({
        ok: res.ok,
        code: res.code,
        message: res.message,
      });
      addToast({
        type: res.ok ? 'success' : 'error',
        title: res.ok ? 'Supabase test insert passed' : 'Supabase test insert failed',
        message: res.code ? `${res.code}: ${res.message}` : res.message,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected test failure';
      setTestInsertResult({ ok: false, code: 'ERR', message: msg });
      addToast({ type: 'error', title: 'Test insert error', message: msg });
    } finally {
      setTestingInsert(false);
    }
  };

  return (
    <div className="px-4 pb-4 pt-3 border-t border-[var(--jx-border)] space-y-3.5">
      {/* Safe graphics mode (visible to everyone) */}
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 flex items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 mt-0.5">
            <ShieldAlert className="w-4 h-4 text-[var(--jx-accent)]" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--jx-text)]">Safe graphics mode</p>
            <p className="text-[11px] text-[var(--jx-text-2)] leading-relaxed mt-0.5">
              Disables animations and limits 3D preview to one frame per tap to prevent screen
              corruption on affected phone GPUs.
            </p>
          </div>
        </div>
        <SpringSwitch
          checked={safeGfx}
          onChange={handleToggleSafeGfx}
          ariaLabel="Safe graphics mode"
        />
      </div>

      {/* Preview GPU sleep (visible to everyone, default ON) */}
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 flex items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 mt-0.5">
            <Cpu className="w-4 h-4 text-[var(--jx-accent)]" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--jx-text)]">Preview GPU sleep</p>
            <p className="text-[11px] text-[var(--jx-text-2)] leading-relaxed mt-0.5">
              Replaces the 3D preview with a still poster while generating AI voice, choosing a
              voice, or exporting to reduce GPU memory pressure.
            </p>
          </div>
        </div>
        <SpringSwitch
          checked={previewSleep}
          onChange={handleTogglePreviewSleep}
          ariaLabel="Preview GPU sleep"
        />
      </div>

      {/* Advanced preview controls (visible to everyone, default OFF) */}
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 flex items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 mt-0.5">
            <SlidersHorizontal className="w-4 h-4 text-[var(--jx-accent)]" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--jx-text)]">
              Advanced preview controls
            </p>
            <p className="text-[11px] text-[var(--jx-text-2)] leading-relaxed mt-0.5">
              Shows FPS/draw-call HUD stats, Loop, 0.5x speed, preview quality/look controls, and
              export technical details.
            </p>
          </div>
        </div>
        <SpringSwitch
          checked={advancedPreview}
          onChange={handleToggleAdvancedPreview}
          ariaLabel="Advanced preview controls"
        />
      </div>

      {/* Graphics info (visible to everyone) */}
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--jx-text)]">
            <Monitor className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
            <span>Graphics info</span>
          </span>
          <button
            type="button"
            onClick={() => void handleCopyGraphicsInfo()}
            className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
          >
            {gfxCopied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
        <pre className="text-[11px] font-mono text-[var(--jx-text-2)] whitespace-pre-wrap break-all leading-relaxed bg-[var(--jx-surface)] border border-[var(--jx-border)] rounded-lg p-2.5">
          {graphicsText}
        </pre>
      </div>

      {/* Admin-only diagnostics & labs */}
      {isAdmin && (
        <>
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5 text-xs font-mono">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--jx-text-2)] shrink-0">User ID</span>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[var(--jx-text)] truncate">{displayedUserId || 'None'}</span>
                {displayedUserId && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(displayedUserId);
                      addToast({ type: 'success', title: 'User ID copied' });
                    }}
                    aria-label="Copy user ID"
                    className="min-h-[36px] min-w-[36px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--jx-text-2)]">Session</span>
              <span
                className={`px-2 py-0.5 rounded-md font-sans font-medium ${
                  sessionStatus === 'Active session'
                    ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                    : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                }`}
              >
                {sessionStatus}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--jx-text-2)]">Unsynced Local Rows</span>
              <span className="text-[var(--jx-text)]">{unsyncedLocalCount}</span>
            </div>
          </div>

          {lastSaveError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs font-mono text-rose-500 dark:text-rose-400 break-all">
              Last Save Error:{' '}
              {lastSaveError.code ? `${lastSaveError.code}: ` : ''}
              {lastSaveError.message}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--jx-border)]">
            <button
              type="button"
              onClick={handleTestSupabaseInsert}
              disabled={testingInsert}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
            >
              <span>{testingInsert ? 'Testing…' : 'Test insert'}</span>
            </button>

            {testInsertResult && (
              <div
                role="status"
                className={`flex-1 min-w-[200px] rounded-xl px-3 py-2 flex items-center gap-2 text-xs font-mono ${
                  testInsertResult.ok
                    ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400'
                }`}
              >
                {testInsertResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate">
                  {testInsertResult.code ? `[${testInsertResult.code}] ` : ''}
                  {testInsertResult.message}
                </span>
              </div>
            )}
          </div>

          <Link
            href="/lab/engine"
            className="w-full min-h-[48px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--jx-text)] transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[var(--jx-accent)]" />
              <span>Engine Inspector</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)]" />
          </Link>

          <Link
            href="/lab/eleven-oauth"
            className="w-full min-h-[48px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--jx-text)] transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--jx-accent)]" />
              <span>ElevenLabs connection test</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)]" />
          </Link>
        </>
      )}
    </div>
  );
}
