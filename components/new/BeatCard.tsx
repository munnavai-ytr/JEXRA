'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import { Beat, estimateSpeechSeconds, PLAN_LIMITS, roundOneDecimal } from '@/lib/engine/plan';

interface BeatCardProps {
  beat: Beat;
  index: number;
  total: number;
  language: string;
  titleInputRef?: React.Ref<HTMLInputElement>;
  onUpdate: (patch: Partial<Omit<Beat, 'id'>>) => void;
  onMove: (direction: 'up' | 'down') => void;
  onDelete: () => void;
  onAddAfter: () => void;
}

export function BeatCard({
  beat,
  index,
  total,
  language,
  titleInputRef,
  onUpdate,
  onMove,
  onDelete,
  onAddAfter,
}: BeatCardProps) {
  const [expanded, setExpanded] = useState(true);

  const speechEst = beat.narration.trim()
    ? estimateSpeechSeconds(beat.narration, language)
    : 0;
  const narrationTooLong = speechEst > beat.seconds + 0.1;

  const canMoveUp = index > 0;
  const canMoveDown = index < total - 1;
  const canDelete = total > PLAN_LIMITS.minBeats;
  const canAdd = total < PLAN_LIMITS.maxBeats;

  return (
    <article
      style={index < 8 ? ({ '--i': index } as React.CSSProperties) : undefined}
      className={`${
        index < 8 ? 'jx-stagger ' : ''
      }rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden`}
    >
      <div className="p-3 sm:p-4 flex items-center gap-2 border-b border-[var(--jx-border)]">
        <span className="w-7 h-7 rounded-lg bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] font-mono text-xs font-bold flex items-center justify-center shrink-0">
          {index + 1}
        </span>

        <input
          ref={titleInputRef}
          type="text"
          aria-label={`Beat ${index + 1} title`}
          maxLength={40}
          value={beat.title}
          onChange={(e) => onUpdate({ title: e.target.value })}
          className="flex-1 min-w-0 min-h-[44px] bg-transparent text-sm font-display font-semibold text-[var(--jx-text)] px-1.5 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />

        <span className="text-xs font-mono tabular-nums text-[var(--jx-text-2)] shrink-0">
          {beat.seconds.toFixed(1)}s
        </span>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse beat ${index + 1}` : `Expand beat ${index + 1}`}
          className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ChevronRight
            data-open={expanded ? 'true' : 'false'}
            className="jx-chevron w-4 h-4"
          />
        </button>
      </div>

      {expanded && (
        <div className="jx-accordion-enter p-3.5 sm:p-4 space-y-3.5">
          {/* Duration stepper */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
              Duration
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={`Decrease beat ${index + 1} duration`}
                disabled={beat.seconds <= 1}
                onClick={() => onUpdate({ seconds: roundOneDecimal(Math.max(1, beat.seconds - 0.5)) })}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="min-w-[52px] text-center text-sm font-mono font-semibold tabular-nums text-[var(--jx-text)]">
                {beat.seconds.toFixed(1)}s
              </span>
              <button
                type="button"
                aria-label={`Increase beat ${index + 1} duration`}
                disabled={beat.seconds >= 30}
                onClick={() => onUpdate({ seconds: roundOneDecimal(Math.min(30, beat.seconds + 0.5)) })}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Narration */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`jx-beat-${beat.id}-narration`}
                className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
              >
                Narration (spoken)
              </label>
              {speechEst > 0 && (
                <span
                  className={`text-[11px] font-mono tabular-nums ${
                    narrationTooLong
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-[var(--jx-text-3)]'
                  }`}
                >
                  ~{speechEst.toFixed(1)}s speech
                </span>
              )}
            </div>
            <textarea
              id={`jx-beat-${beat.id}-narration`}
              rows={2}
              maxLength={320}
              value={beat.narration}
              onChange={(e) => onUpdate({ narration: e.target.value })}
              placeholder="Words spoken during this beat (leave empty for silent)"
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.6] break-words resize-y focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              style={{ fontFamily: "'Noto Sans Bengali', var(--font-sans), sans-serif" }}
            />
            {narrationTooLong && (
              <p className="text-xs text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Narration (~{speechEst.toFixed(1)}s) is longer than {beat.seconds.toFixed(1)}s.</span>
              </p>
            )}
          </div>

          {/* Visuals */}
          <div className="space-y-1.5">
            <label
              htmlFor={`jx-beat-${beat.id}-visuals`}
              className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
            >
              Visuals (no on-screen text)
            </label>
            <textarea
              id={`jx-beat-${beat.id}-visuals`}
              rows={2}
              maxLength={280}
              value={beat.visuals}
              onChange={(e) => onUpdate({ visuals: e.target.value })}
              placeholder="What the viewer sees — objects, movement, framing"
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.5] break-words resize-y focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          {/* Camera (optional) */}
          <div className="space-y-1.5">
            <label
              htmlFor={`jx-beat-${beat.id}-camera`}
              className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
            >
              Camera (optional)
            </label>
            <input
              id={`jx-beat-${beat.id}-camera`}
              type="text"
              maxLength={120}
              value={beat.camera ?? ''}
              onChange={(e) => onUpdate({ camera: e.target.value || undefined })}
              placeholder="e.g. Slow push-in from eye level"
              className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          {/* Reorder / Add / Delete actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--jx-border)]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canMoveUp}
                onClick={() => onMove('up')}
                aria-label={`Move beat ${index + 1} up`}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <ArrowUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!canMoveDown}
                onClick={() => onMove('down')}
                aria-label={`Move beat ${index + 1} down`}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <ArrowDown className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canAdd}
                onClick={onAddAfter}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add beat</span>
              </button>
              <button
                type="button"
                disabled={!canDelete}
                onClick={onDelete}
                aria-label={`Delete beat ${index + 1}`}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500 dark:text-rose-400 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
