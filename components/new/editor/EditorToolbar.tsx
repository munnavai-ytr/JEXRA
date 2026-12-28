'use client';

import { Mic, ScanSearch, Subtitles } from 'lucide-react';

interface EditorToolbarProps {
  disabled?: boolean;
  fixActive?: boolean;
  onOpenCaptions: () => void;
  onOpenVoice: () => void;
  onOpenFix: () => void;
}

export function EditorToolbar({
  disabled = false,
  fixActive = false,
  onOpenCaptions,
  onOpenVoice,
  onOpenFix,
}: EditorToolbarProps) {
  return (
    <nav
      aria-label="Editor tools"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-3 pt-1.5 grid grid-cols-3 gap-2"
      style={{
        minHeight: 'calc(64px + env(safe-area-inset-bottom))',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
      }}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onOpenCaptions}
        className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <Subtitles className="w-5 h-5 text-[var(--jx-accent)]" />
        <span>Captions</span>
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onOpenVoice}
        className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        <Mic className="w-5 h-5 text-[var(--jx-accent)]" />
        <span>Voice</span>
      </button>

      <button
        type="button"
        disabled={disabled}
        aria-pressed={fixActive}
        onClick={onOpenFix}
        className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-medium disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
          fixActive
            ? 'bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
            : 'text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]'
        }`}
      >
        <ScanSearch className="w-5 h-5 text-[var(--jx-accent)]" />
        <span>Fix</span>
      </button>
    </nav>
  );
}
