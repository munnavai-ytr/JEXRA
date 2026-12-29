'use client';

import { Clapperboard, Mic, ScanSearch, Subtitles } from 'lucide-react';

interface EditorToolbarProps {
  disabled?: boolean;
  videoActive?: boolean;
  fixActive?: boolean;
  captionsActive?: boolean;
  voiceActive?: boolean;
  onOpenVideo: () => void;
  onOpenCaptions: () => void;
  onOpenVoice: () => void;
  onOpenFix: () => void;
}

export function EditorToolbar({
  disabled = false,
  videoActive = false,
  fixActive = false,
  captionsActive = false,
  voiceActive = false,
  onOpenVideo,
  onOpenCaptions,
  onOpenVoice,
  onOpenFix,
}: EditorToolbarProps) {
  const items = [
    {
      id: 'video',
      label: 'Video',
      active: videoActive,
      onClick: onOpenVideo,
      Icon: Clapperboard,
    },
    {
      id: 'captions',
      label: 'Captions',
      active: captionsActive,
      onClick: onOpenCaptions,
      Icon: Subtitles,
    },
    {
      id: 'voice',
      label: 'Voice',
      active: voiceActive,
      onClick: onOpenVoice,
      Icon: Mic,
    },
    {
      id: 'fix',
      label: 'Fix',
      active: fixActive,
      onClick: onOpenFix,
      Icon: ScanSearch,
    },
  ] as const;

  return (
    <nav
      aria-label="Editor tools"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] overflow-x-auto"
      style={{
        minHeight: 'calc(64px + env(safe-area-inset-bottom))',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div className="flex items-center justify-around min-w-full h-16 px-2 gap-1">
        {items.map(({ id, label, active, onClick, Icon }) => (
          <button
            key={id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={onClick}
            className="relative min-w-[72px] min-h-[52px] px-3 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Icon
              strokeWidth={1.75}
              className={`w-[22px] h-[22px] ${
                active ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span className={`leading-none ${active ? 'text-[var(--jx-text)]' : ''}`}>
              {label}
            </span>
            <span
              aria-hidden="true"
              className={`w-[3px] h-[3px] rounded-full bg-[var(--jx-accent)] transition-opacity duration-150 ${
                active ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>
        ))}
      </div>
    </nav>
  );
}
