'use client';

import { AudioLines, AudioWaveform, ChevronLeft, Mic, Trash2, Volume2 } from 'lucide-react';

export type VoiceToolId = 'volume' | 'sync' | 'fade';

interface VoiceToolBarProps {
  hasVoice: boolean;
  activeTool: VoiceToolId | null;
  disabled?: boolean;
  onBack: () => void;
  onSelectTool: (tool: VoiceToolId) => void;
  onOpenVoice: () => void;
  onRequestRemove: () => void;
}

export function VoiceToolBar({
  hasVoice,
  activeTool,
  disabled = false,
  onBack,
  onSelectTool,
  onOpenVoice,
  onRequestRemove,
}: VoiceToolBarProps) {
  return (
    <nav
      aria-label="Voice tools"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex items-stretch"
      style={{
        minHeight: 'calc(64px + env(safe-area-inset-bottom))',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to editor tools"
        className="shrink-0 w-11 min-w-[44px] min-h-[64px] flex items-center justify-center text-[var(--jx-text)] border-r border-[var(--jx-border)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
      >
        <ChevronLeft className="w-5 h-5" strokeWidth={2} />
      </button>

      {hasVoice ? (
        <div className="flex-1 min-w-0 grid grid-cols-5 items-stretch h-16 px-0.5">
          <button
            type="button"
            disabled={disabled}
            aria-pressed={activeTool === 'volume'}
            onClick={() => onSelectTool('volume')}
            className="relative w-full min-w-0 min-h-[52px] px-0.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Volume2
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'volume' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap truncate max-w-full ${
                activeTool === 'volume' ? 'text-[var(--jx-text)]' : ''
              }`}
            >
              Volume
            </span>
            <span
              aria-hidden="true"
              className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                activeTool === 'volume' ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-pressed={activeTool === 'sync'}
            onClick={() => onSelectTool('sync')}
            className="relative w-full min-w-0 min-h-[52px] px-0.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <AudioLines
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'sync' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap truncate max-w-full ${
                activeTool === 'sync' ? 'text-[var(--jx-text)]' : ''
              }`}
            >
              Sync
            </span>
            <span
              aria-hidden="true"
              className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                activeTool === 'sync' ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-pressed={activeTool === 'fade'}
            onClick={() => onSelectTool('fade')}
            className="relative w-full min-w-0 min-h-[52px] px-0.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <AudioWaveform
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'fade' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap truncate max-w-full ${
                activeTool === 'fade' ? 'text-[var(--jx-text)]' : ''
              }`}
            >
              Fade
            </span>
            <span
              aria-hidden="true"
              className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                activeTool === 'fade' ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={onOpenVoice}
            className="relative w-full min-w-0 min-h-[52px] px-0.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Mic strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0 text-[var(--jx-text-2)]" />
            <span className="leading-none whitespace-nowrap truncate max-w-full">Voice</span>
            <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={onRequestRemove}
            className="relative w-full min-w-0 min-h-[52px] px-0.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#EF4444] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Trash2 strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0 text-[#EF4444]" />
            <span className="leading-none whitespace-nowrap truncate max-w-full">Remove</span>
            <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
          </button>
        </div>
      ) : (
        <div className="flex-1 min-w-0 flex items-center justify-center h-16 px-4">
          <button
            type="button"
            disabled={disabled}
            onClick={onOpenVoice}
            className="min-h-[44px] px-5 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13.5px] font-semibold inline-flex items-center gap-2 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Mic className="w-4 h-4" strokeWidth={2} />
            <span>Add voice</span>
          </button>
        </div>
      )}
    </nav>
  );
}
