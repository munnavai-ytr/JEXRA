'use client';

import { X } from 'lucide-react';
import type { ExportTier } from '@/lib/export';

interface EditorTopBarProps {
  title: string;
  exportQuality: ExportTier;
  onClose: () => void;
  onOpenExport: () => void;
}

export function EditorTopBar({
  title,
  exportQuality,
  onClose,
  onOpenExport,
}: EditorTopBarProps) {
  const qualityLabel = exportQuality === 'high' ? '1080p' : '720p';

  return (
    <header
      className="shrink-0 bg-[var(--jx-surface)] border-b border-[var(--jx-border)] px-2 flex items-center gap-2"
      style={{
        height: 'calc(52px + env(safe-area-inset-top))',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close editor"
        className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <X className="w-5 h-5" />
      </button>

      <h1 className="flex-1 min-w-0 text-[15px] font-display font-semibold text-[var(--jx-text)] truncate">
        {title}
      </h1>

      <button
        type="button"
        onClick={onOpenExport}
        aria-label={`Export video in ${qualityLabel}`}
        className="h-9 min-h-[36px] px-3.5 rounded-full bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-xs font-semibold whitespace-nowrap shrink-0 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] relative before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
      >
        Export · {qualityLabel}
      </button>
    </header>
  );
}
