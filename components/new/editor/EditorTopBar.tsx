'use client';

import { Undo2, X } from 'lucide-react';
import type { ExportTier } from '@/lib/export';

interface EditorTopBarProps {
  title: string;
  undoCount: number;
  lastUndoLabel?: string;
  exportQuality: ExportTier;
  busy?: boolean;
  onClose: () => void;
  onUndo: () => void;
  onOpenExport: () => void;
}

export function EditorTopBar({
  title,
  undoCount,
  lastUndoLabel,
  exportQuality,
  busy = false,
  onClose,
  onUndo,
  onOpenExport,
}: EditorTopBarProps) {
  const qualityLabel = exportQuality === 'high' ? '1080p' : '720p';

  return (
    <header
      className="shrink-0 bg-[var(--jx-surface)] border-b border-[var(--jx-border)] px-2 flex items-center gap-2"
      style={{
        minHeight: 'calc(52px + env(safe-area-inset-top))',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close editor"
        className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <X className="w-5 h-5" />
      </button>

      <h1 className="flex-1 min-w-0 text-sm font-display font-bold text-[var(--jx-text)] truncate">
        {title}
      </h1>

      <button
        type="button"
        disabled={busy || undoCount === 0}
        onClick={onUndo}
        aria-label={
          undoCount > 0 && lastUndoLabel
            ? `Undo ${lastUndoLabel} (${undoCount} available)`
            : 'Undo last change'
        }
        className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1 shrink-0 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <Undo2 className="w-4 h-4" />
        <span className="tabular-nums">{undoCount}</span>
      </button>

      <button
        type="button"
        onClick={onOpenExport}
        className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-xs font-semibold whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        Export · {qualityLabel}
      </button>
    </header>
  );
}
