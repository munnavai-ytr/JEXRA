'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, KeyRound, Loader2, RotateCcw, X } from 'lucide-react';
import type { ChatProgress } from '@/lib/ai/types';
import type { GenerateStage } from '@/lib/shortkit/llm/generate';
import type { MappedStoryError } from '@/lib/story/errors';

function stageLabel(stage: GenerateStage): string {
  switch (stage) {
    case 'generating':
      return 'Writing your story…';
    case 'repairing':
      return 'Fixing timing & details…';
    case 'compiling':
      return 'Checking shots & camera…';
    case 'done':
      return 'Ready!';
  }
}

function formatElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function getLiveStatusLine(
  stage: GenerateStage,
  streamProgress: ChatProgress | null | undefined,
  elapsedSec: number
): string {
  if (stage === 'compiling') return 'Checking shots & camera…';
  if (stage === 'done') return 'Ready!';
  if (streamProgress?.phase === 'streaming') {
    const rounded = Math.max(0, Math.round(streamProgress.chars / 50) * 50);
    return `Writing story… ${rounded.toLocaleString()} characters`;
  }
  if (!streamProgress || streamProgress.phase === 'connecting') {
    return elapsedSec >= 8
      ? 'Model is thinking… (big models can take 1–3 min)'
      : 'Connecting…';
  }
  return elapsedSec >= 8
    ? 'Model is thinking… (big models can take 1–3 min)'
    : 'Waiting for model…';
}

export interface RetryStatusInfo {
  attempt: number;
  maxRetries: number;
  remainingSec: number;
}

export interface SwitchKeyOption {
  id: string;
  label: string;
}

export function ScriptStep({
  busy,
  stage,
  startedAtMs,
  streamProgress = null,
  error,
  retryStatus,
  cooldownSec = 0,
  fallbackModels = [],
  otherKeys = [],
  onCancel,
  onRetry,
  onChangeKey,
  onPickFallbackModel,
  onSwitchKey,
  onUseSample,
  onBackToIdea,
}: {
  busy: boolean;
  stage: GenerateStage;
  startedAtMs: number | null;
  streamProgress?: ChatProgress | null;
  error: MappedStoryError | null;
  retryStatus?: RetryStatusInfo | null;
  cooldownSec?: number;
  fallbackModels?: readonly string[];
  otherKeys?: readonly SwitchKeyOption[];
  onCancel: () => void;
  onRetry: () => void;
  onChangeKey: () => void;
  onPickFallbackModel?: (modelId: string) => void;
  onSwitchKey?: (keyId: string) => void;
  onUseSample: () => void;
  onBackToIdea: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!busy || startedAtMs === null) {
      return;
    }
    const update = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)));
    };
    const kick = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 1000);
    const onVis = () => {
      if (!document.hidden) update();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [busy, startedAtMs]);

  if (busy) {
    const liveStatus = getLiveStatusLine(stage, streamProgress, elapsedSec);
    return (
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 sm:p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-2xl jexra-gradient flex items-center justify-center mx-auto">
          <Loader2 className="w-6 h-6 text-zinc-950 animate-spin" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-base sm:text-lg font-display font-bold text-[var(--jx-text)] leading-[1.4]">
            {retryStatus
              ? `Busy — retrying in ${retryStatus.remainingSec} s (${retryStatus.attempt}/${retryStatus.maxRetries})`
              : stageLabel(stage)}
          </h2>
          <p className="text-xs font-medium text-[var(--jx-accent)] leading-[1.45]" aria-live="polite">
            {retryStatus ? 'Waiting to retry…' : liveStatus}
          </p>
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
            স্ক্রিপ্ট লেখা হচ্ছে — একটু অপেক্ষা করুন ({formatElapsed(elapsedSec)})
          </p>
          <p className="text-[11px] font-mono text-[var(--jx-text-3)] tabular-nums">
            {formatElapsed(elapsedSec)}
          </p>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] px-5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <X className="w-4 h-4" />
          <span>Cancel</span>
        </button>
      </section>
    );
  }

  return (
    <section
      role="alert"
      className="rounded-2xl bg-[var(--jx-surface)] border border-rose-500/35 p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center shrink-0">
          <AlertTriangle className="w-5 h-5 text-rose-500" />
        </div>
        <div className="space-y-1 min-w-0">
          <h2 className="text-sm sm:text-base font-display font-semibold text-[var(--jx-text)]">
            {error?.title ?? 'Script was not finished'}
          </h2>
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5] break-words">
            {error?.message ?? 'Tap Try again or use one of the ready sample stories.'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          disabled={cooldownSec > 0}
          onClick={onRetry}
          className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <RotateCcw className="w-4 h-4" />
          <span>{cooldownSec > 0 ? `Try again in ${cooldownSec} s` : 'Try again'}</span>
        </button>
        <button
          type="button"
          onClick={onChangeKey}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <KeyRound className="w-4 h-4 text-[var(--jx-accent)]" />
          <span>Change model / key</span>
        </button>
      </div>

      {fallbackModels.length > 0 && onPickFallbackModel && (
        <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
          <p className="text-[11px] font-medium text-[var(--jx-text-2)]">
            Try another model instead:
          </p>
          <div className="flex flex-wrap gap-2">
            {fallbackModels.slice(0, 3).map((modelId) => (
              <button
                key={modelId}
                type="button"
                onClick={() => onPickFallbackModel(modelId)}
                className="min-h-[44px] max-w-full px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)]/60 truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Try with {modelId}
              </button>
            ))}
          </div>
        </div>
      )}

      {otherKeys.length > 0 && onSwitchKey && (
        <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
          <p className="text-[11px] font-medium text-[var(--jx-text-2)]">
            Or switch to another saved key:
          </p>
          <div className="flex flex-wrap gap-2">
            {otherKeys.slice(0, 3).map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => onSwitchKey(k.id)}
                className="min-h-[44px] max-w-full px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/40 text-[11px] font-medium text-[var(--jx-text)] hover:border-[var(--jx-accent)] truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Switch to {k.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--jx-border)]">
        <button
          type="button"
          onClick={onBackToIdea}
          className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          ← Edit idea
        </button>
        <button
          type="button"
          onClick={onUseSample}
          className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <BookOpen className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
          <span>Use a sample instead</span>
        </button>
      </div>
    </section>
  );
}
