'use client';

import {
  AudioLines,
  AudioWaveform,
  ChevronLeft,
  Gauge,
  Mic,
  RotateCcw,
  Scissors,
  Trash2,
  Volume2,
} from 'lucide-react';

export type VoiceToolId = 'volume' | 'sync' | 'fade';

interface VoiceToolBarProps {
  hasVoice: boolean;
  voiceClipSelected?: boolean;
  hasVoiceEdit?: boolean;
  allVoiceDeleted?: boolean;
  canSplit?: boolean;
  splitHint?: string;
  activeTool: VoiceToolId | null;
  speedActive?: boolean;
  disabled?: boolean;
  onBack: () => void;
  onSelectTool: (tool: VoiceToolId) => void;
  onOpenSpeed?: () => void;
  onSplit?: () => void;
  onSplitDisabledTap?: (hint: string) => void;
  onDelete?: () => void;
  onResetVoice?: () => void;
  onOpenVoice: () => void;
  onRequestRemove: () => void;
}

export function VoiceToolBar({
  hasVoice,
  voiceClipSelected = false,
  hasVoiceEdit = false,
  allVoiceDeleted = false,
  canSplit = false,
  splitHint,
  activeTool,
  speedActive = false,
  disabled = false,
  onBack,
  onSelectTool,
  onOpenSpeed,
  onSplit,
  onSplitDisabledTap,
  onDelete,
  onResetVoice,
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

      {hasVoice && voiceClipSelected ? (
        <div className="flex-1 min-w-0 flex items-stretch h-16 overflow-x-auto no-scrollbar px-0.5">
          <button
            type="button"
            disabled={disabled}
            aria-disabled={!canSplit}
            onClick={() => {
              if (!canSplit) {
                if (splitHint) onSplitDisabledTap?.(splitHint);
                return;
              }
              onSplit?.();
            }}
            className={`relative shrink-0 min-w-[60px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              canSplit ? 'text-[var(--jx-text-2)]' : 'text-[var(--jx-text-3)] opacity-55'
            }`}
          >
            <Scissors strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0" />
            <span className="leading-none whitespace-nowrap">Split</span>
            <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={() => onDelete?.()}
            className="relative shrink-0 min-w-[60px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#EF4444] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Trash2 strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0 text-[#EF4444]" />
            <span className="leading-none whitespace-nowrap">Delete</span>
            <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-pressed={speedActive}
            onClick={() => onOpenSpeed?.()}
            className="relative shrink-0 min-w-[60px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Gauge
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                speedActive ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap ${
                speedActive ? 'text-[var(--jx-text)]' : ''
              }`}
            >
              Speed
            </span>
            <span
              aria-hidden="true"
              className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                speedActive ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-pressed={activeTool === 'volume'}
            onClick={() => onSelectTool('volume')}
            className="relative shrink-0 min-w-[60px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Volume2
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'volume' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap ${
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
            aria-pressed={activeTool === 'fade'}
            onClick={() => onSelectTool('fade')}
            className="relative shrink-0 min-w-[60px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <AudioWaveform
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'fade' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap ${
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
            disabled={disabled || !hasVoiceEdit}
            onClick={() => onResetVoice?.()}
            className="relative shrink-0 min-w-[68px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RotateCcw strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0" />
            <span className="leading-none whitespace-nowrap">Reset voice</span>
            <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
          </button>
        </div>
      ) : hasVoice && allVoiceDeleted ? (
        <div className="flex-1 min-w-0 flex items-center justify-center gap-2 h-16 px-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onResetVoice?.()}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold inline-flex items-center gap-2 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RotateCcw className="w-4 h-4" strokeWidth={2} />
            <span>Reset voice</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onOpenVoice}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-[13px] font-medium inline-flex items-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Mic className="w-4 h-4" strokeWidth={1.75} />
            <span>Voice</span>
          </button>
        </div>
      ) : hasVoice ? (
        <div
          className={
            hasVoiceEdit
              ? 'flex-1 min-w-0 flex items-stretch h-16 overflow-x-auto no-scrollbar px-0.5'
              : 'flex-1 min-w-0 grid grid-cols-5 items-stretch h-16 px-0.5'
          }
        >
          <button
            type="button"
            disabled={disabled}
            aria-pressed={activeTool === 'volume'}
            onClick={() => onSelectTool('volume')}
            className={`relative min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              hasVoiceEdit ? 'shrink-0 min-w-[60px] flex-1 px-1.5' : 'w-full min-w-0 px-0.5'
            }`}
          >
            <Volume2
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'volume' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap ${
                hasVoiceEdit ? '' : 'truncate max-w-full'
              } ${activeTool === 'volume' ? 'text-[var(--jx-text)]' : ''}`}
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
            className={`relative min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              hasVoiceEdit ? 'shrink-0 min-w-[60px] flex-1 px-1.5' : 'w-full min-w-0 px-0.5'
            }`}
          >
            <AudioLines
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'sync' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap ${
                hasVoiceEdit ? '' : 'truncate max-w-full'
              } ${activeTool === 'sync' ? 'text-[var(--jx-text)]' : ''}`}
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
            className={`relative min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              hasVoiceEdit ? 'shrink-0 min-w-[60px] flex-1 px-1.5' : 'w-full min-w-0 px-0.5'
            }`}
          >
            <AudioWaveform
              strokeWidth={1.75}
              className={`w-[20px] h-[20px] shrink-0 ${
                activeTool === 'fade' ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
              }`}
            />
            <span
              className={`leading-none whitespace-nowrap ${
                hasVoiceEdit ? '' : 'truncate max-w-full'
              } ${activeTool === 'fade' ? 'text-[var(--jx-text)]' : ''}`}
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
            className={`relative min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              hasVoiceEdit ? 'shrink-0 min-w-[60px] flex-1 px-1.5' : 'w-full min-w-0 px-0.5'
            }`}
          >
            <Mic strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0 text-[var(--jx-text-2)]" />
            <span
              className={`leading-none whitespace-nowrap ${
                hasVoiceEdit ? '' : 'truncate max-w-full'
              }`}
            >
              Voice
            </span>
            <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
          </button>

          {hasVoiceEdit && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onResetVoice?.()}
              className="relative shrink-0 min-w-[68px] flex-1 min-h-[52px] px-1.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[var(--jx-text-2)] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <RotateCcw strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0" />
              <span className="leading-none whitespace-nowrap">Reset voice</span>
              <span aria-hidden="true" className="w-4 h-[2px] rounded-full opacity-0" />
            </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={onRequestRemove}
            className={`relative min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-[#EF4444] disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              hasVoiceEdit ? 'shrink-0 min-w-[60px] flex-1 px-1.5' : 'w-full min-w-0 px-0.5'
            }`}
          >
            <Trash2 strokeWidth={1.75} className="w-[20px] h-[20px] shrink-0 text-[#EF4444]" />
            <span
              className={`leading-none whitespace-nowrap ${
                hasVoiceEdit ? '' : 'truncate max-w-full'
              }`}
            >
              Remove
            </span>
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
