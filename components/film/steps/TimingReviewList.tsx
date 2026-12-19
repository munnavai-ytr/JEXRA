'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Magnet, Minus, Play, Plus, Square } from 'lucide-react';
import { formatTimestamp, type SentenceTime } from '@/lib/film/types';

function truncateSentence(text: string, maxLen = 62): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function confidenceMeta(confidence: number): { color: string; label: string } {
  if (confidence >= 0.85) {
    return { color: 'bg-emerald-500', label: 'Matched pause' };
  }
  if (confidence >= 0.65) {
    return { color: 'bg-amber-500', label: 'Partially matched' };
  }
  return { color: 'bg-rose-500', label: 'Estimated' };
}

export function TimingReviewList({
  sentences,
  playingSentenceId,
  onPlaySentence,
  onStopPlayback,
  onNudgeStart,
  onSnapStart,
}: {
  sentences: SentenceTime[];
  playingSentenceId: string | null;
  onPlaySentence: (s: SentenceTime) => void;
  onStopPlayback: () => void;
  onNudgeStart: (index: number, deltaSec: number) => void;
  onSnapStart: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-t border-[var(--jx-border)] pt-3">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="w-full min-h-[44px] px-1 rounded-xl flex items-center justify-between gap-2 text-left text-sm font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <span>
          Review timing{' '}
          <span className="font-normal text-[var(--jx-text-3)] tabular-nums">
            ({sentences.length})
          </span>
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
        )}
      </button>

      {open && (
        <ul className="mt-2 divide-y divide-[var(--jx-border)]">
          {sentences.map((s, idx) => {
            const isPlaying = playingSentenceId === s.id;
            const conf = confidenceMeta(s.confidence);
            const canAdjustStart = idx > 0;

            return (
              <li key={s.id} className="py-3 space-y-2">
                <div className="flex items-start gap-2.5">
                  <span className="w-6 text-xs font-semibold tabular-nums text-[var(--jx-text-3)] pt-0.5 shrink-0">
                    {idx + 1}
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--jx-text-2)]">
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(s.start)}–{formatTimestamp(s.end)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full ${conf.color}`}
                        />
                        <span>{conf.label}</span>
                      </span>
                    </div>
                    <p
                      className="text-sm text-[var(--jx-text)] leading-[1.55] break-words"
                      style={{ fontFamily: "var(--font-sans), 'Noto Sans Bengali', sans-serif" }}
                    >
                      {truncateSentence(s.text)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => (isPlaying ? onStopPlayback() : onPlaySentence(s))}
                    aria-label={isPlaying ? `Stop sentence ${idx + 1}` : `Play sentence ${idx + 1}`}
                    className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                      isPlaying
                        ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                        : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] hover:opacity-85'
                    }`}
                  >
                    {isPlaying ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                </div>

                {canAdjustStart && (
                  <div className="pl-8 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[var(--jx-text-3)] mr-1">Start:</span>
                    <button
                      type="button"
                      onClick={() => onNudgeStart(idx, -0.1)}
                      aria-label={`Move sentence ${idx + 1} start 0.1 seconds earlier`}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface-2)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1 tabular-nums hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <Minus className="w-3 h-3" />
                      0.1s
                    </button>
                    <button
                      type="button"
                      onClick={() => onNudgeStart(idx, 0.1)}
                      aria-label={`Move sentence ${idx + 1} start 0.1 seconds later`}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface-2)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1 tabular-nums hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <Plus className="w-3 h-3" />
                      0.1s
                    </button>
                    <button
                      type="button"
                      onClick={() => onSnapStart(idx)}
                      aria-label={`Snap sentence ${idx + 1} start to nearest pause`}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface-2)] text-xs font-medium text-[var(--jx-accent)] inline-flex items-center gap-1 hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <Magnet className="w-3 h-3" />
                      Snap
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
