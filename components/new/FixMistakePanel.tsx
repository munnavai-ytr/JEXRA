'use client';

import { useState } from 'react';
import { Crosshair, Send, X } from 'lucide-react';
import {
  FIX_CATEGORY_OPTIONS,
  buildFixContext,
  formatFixClock,
  type FixCategory,
  type FixContext,
} from '@/lib/edit';

export interface ActivePick {
  nodeId: string;
  label: string;
  nx: number;
  ny: number;
}

interface FixMistakePanelProps {
  sceneIndex: number;
  timeSec: number;
  nearbyCaption?: string;
  pick: ActivePick | null;
  disabled?: boolean;
  onClearPick: () => void;
  onClose: () => void;
  onSend: (ctx: FixContext) => void;
}

export function FixMistakePanel({
  sceneIndex,
  timeSec,
  nearbyCaption,
  pick,
  disabled,
  onClearPick,
  onClose,
  onSend,
}: FixMistakePanelProps) {
  const [category, setCategory] = useState<FixCategory>('looks_wrong');
  const [note, setNote] = useState('');

  const handleSubmit = () => {
    const trimmed = note.trim();
    if (!trimmed) return;
    const ctx = buildFixContext({
      sceneIndex,
      timeSec,
      category,
      note: trimmed,
      pick: pick ?? undefined,
      nearbyCaption,
    });
    onSend(ctx);
  };

  return (
    <div
      data-slot="fix-mistake-panel"
      className="w-full rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--jx-text)] flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            <span>
              Fix Scene {sceneIndex + 1} · {formatFixClock(timeSec)}
            </span>
          </p>
          <p className="text-[11px] text-[var(--jx-text-3)] mt-0.5">
            Tap an object on the paused video above (optional), then describe what looks wrong.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close fix panel"
          className="min-h-[32px] min-w-[32px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {pick && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs">
          <span className="text-[var(--jx-text)] truncate">
            Picked: <strong className="font-semibold">{pick.label}</strong>
          </span>
          <button
            type="button"
            onClick={onClearPick}
            className="text-[11px] text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0"
          >
            Clear
          </button>
        </div>
      )}

      {nearbyCaption && (
        <p className="text-[11px] text-[var(--jx-text-2)] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] rounded-lg px-2.5 py-1.5 truncate">
          Caption here: &ldquo;{nearbyCaption}&rdquo;
        </p>
      )}

      <div className="flex flex-wrap gap-1.5">
        {FIX_CATEGORY_OPTIONS.map((opt) => {
          const active = category === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCategory(opt.id)}
              disabled={disabled}
              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                active
                  ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <div className="space-y-2">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          disabled={disabled}
          rows={2}
          maxLength={260}
          placeholder="What should change here? (e.g. make the lighting warmer, fix this word)"
          className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] resize-none focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--jx-text-3)]">
            1 AI call to review · asks before applying
          </span>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={disabled || !note.trim()}
            className="min-h-[38px] px-3.5 rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Review fix</span>
          </button>
        </div>
      </div>
    </div>
  );
}
