'use client';

import {
  AlignVerticalJustifyCenter,
  CaseSensitive,
  ChevronLeft,
  Clock,
  Eye,
  EyeOff,
  Frame,
  Move,
  Palette,
  Pencil,
  Play,
  Scissors,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';

export type CaptionToolId =
  | 'edit'
  | 'style'
  | 'font'
  | 'anim'
  | 'colour'
  | 'size'
  | 'position'
  | 'outline'
  | 'basic'
  | 'timing';

interface CaptionToolBarProps {
  activeTool: CaptionToolId | null;
  captionsVisible: boolean;
  captionSelected?: boolean;
  canSplit?: boolean;
  splitHint?: string;
  disabled?: boolean;
  onBack: () => void;
  onSelectTool: (tool: CaptionToolId) => void;
  onSplit?: () => void;
  onSplitDisabledTap?: (hint: string) => void;
  onDelete?: () => void;
  onToggleVisible: () => void;
}

export function CaptionToolBar({
  activeTool,
  captionsVisible,
  captionSelected = false,
  canSplit = false,
  splitHint = 'Move the playhead inside the caption to split.',
  disabled = false,
  onBack,
  onSelectTool,
  onSplit,
  onSplitDisabledTap,
  onDelete,
  onToggleVisible,
}: CaptionToolBarProps) {
  const trailingTools: Array<{ id: CaptionToolId; label: string; Icon: typeof Pencil }> = [
    { id: 'style', label: 'Styles', Icon: Sparkles },
    { id: 'font', label: 'Font', Icon: CaseSensitive },
    { id: 'anim', label: 'Animation', Icon: Play },
    { id: 'colour', label: 'Colour', Icon: Palette },
    { id: 'size', label: 'Size', Icon: Type },
    { id: 'position', label: 'Position', Icon: AlignVerticalJustifyCenter },
    { id: 'outline', label: 'Outline', Icon: Frame },
    { id: 'basic', label: 'Basic', Icon: Move },
    { id: 'timing', label: 'Timing', Icon: Clock },
  ];

  const editActive = activeTool === 'edit';

  return (
    <nav
      aria-label="Caption tools"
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
        className="shrink-0 w-12 min-w-[44px] min-h-[64px] flex items-center justify-center text-[var(--jx-text)] border-r border-[var(--jx-border)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
      >
        <ChevronLeft className="w-5 h-5" strokeWidth={2} />
      </button>

      <div className="relative flex-1 min-w-0">
        <div className="overflow-x-auto h-full">
          <div className="flex items-center min-w-max h-16 pl-1.5 pr-6 gap-0.5">
            {/* Edit text */}
            <button
              type="button"
              disabled={disabled}
              aria-pressed={editActive}
              onClick={() => onSelectTool('edit')}
              className="relative min-w-[60px] min-h-[52px] px-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Pencil
                strokeWidth={1.75}
                className={`w-[20px] h-[20px] ${
                  editActive ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                }`}
              />
              <span className={`leading-none whitespace-nowrap ${editActive ? 'text-[var(--jx-text)]' : ''}`}>
                Edit text
              </span>
              <span
                aria-hidden="true"
                className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                  editActive ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </button>

            {/* Split & Delete (shown when a caption chip is selected) */}
            {captionSelected && (
              <>
                <button
                  type="button"
                  disabled={disabled}
                  aria-disabled={!canSplit || disabled}
                  title={!canSplit ? splitHint : undefined}
                  onClick={() => {
                    if (disabled) return;
                    if (!canSplit) {
                      onSplitDisabledTap?.(splitHint);
                      return;
                    }
                    onSplit?.();
                  }}
                  className={`relative min-w-[58px] min-h-[52px] px-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    !canSplit ? 'opacity-35' : ''
                  }`}
                >
                  <Scissors strokeWidth={1.75} className="w-[20px] h-[20px] text-[var(--jx-text-2)]" />
                  <span className="leading-none whitespace-nowrap">Split</span>
                  <span aria-hidden="true" className="w-4 h-[2px] rounded-full bg-[var(--jx-accent)] opacity-0" />
                </button>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onDelete?.()}
                  className="relative min-w-[58px] min-h-[52px] px-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <Trash2 strokeWidth={1.75} className="w-[20px] h-[20px] text-[var(--jx-text-2)]" />
                  <span className="leading-none whitespace-nowrap">Delete</span>
                  <span aria-hidden="true" className="w-4 h-[2px] rounded-full bg-[var(--jx-accent)] opacity-0" />
                </button>

                <div
                  aria-hidden="true"
                  className="mx-1 h-7 w-px bg-[var(--jx-border)] shrink-0"
                />
              </>
            )}

            {trailingTools.map(({ id, label, Icon }) => {
              const active = activeTool === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => onSelectTool(id)}
                  className="relative min-w-[58px] min-h-[52px] px-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <Icon
                    strokeWidth={1.75}
                    className={`w-[20px] h-[20px] ${
                      active ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                    }`}
                  />
                  <span className={`leading-none whitespace-nowrap ${active ? 'text-[var(--jx-text)]' : ''}`}>
                    {label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                      active ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                </button>
              );
            })}

            <div className="ml-1 pl-1.5 border-l border-[var(--jx-border)] flex items-center h-9 shrink-0">
              <button
                type="button"
                disabled={disabled}
                aria-pressed={!captionsVisible}
                onClick={onToggleVisible}
                className="relative min-w-[58px] min-h-[52px] px-2.5 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {captionsVisible ? (
                  <Eye strokeWidth={1.75} className="w-[20px] h-[20px] text-[var(--jx-text-2)]" />
                ) : (
                  <EyeOff strokeWidth={1.75} className="w-[20px] h-[20px] text-[var(--jx-accent)]" />
                )}
                <span className={`leading-none whitespace-nowrap ${!captionsVisible ? 'text-[var(--jx-text)]' : ''}`}>
                  {captionsVisible ? 'Hide' : 'Show'}
                </span>
                <span
                  aria-hidden="true"
                  className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                    !captionsVisible ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--jx-surface)] to-transparent"
        />
      </div>
    </nav>
  );
}
