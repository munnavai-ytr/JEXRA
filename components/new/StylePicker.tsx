'use client';

import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Lock, Palette, Sparkles } from 'lucide-react';
import {
  getPaletteForStyle,
  getStyleById,
  isReadyConcreteStyleId,
  VIDEO_STYLES,
  VideoPace,
  VideoStyleId,
} from '@/lib/styles';
import { AspectRatio, ToastItem } from '@/lib/types';
import { StylePreviewCanvas } from './StylePreviewCanvas';

interface StylePickerProps {
  selectedStyle: VideoStyleId;
  selectedPaletteId: string;
  selectedPace: VideoPace;
  aspect: AspectRatio;
  lowEndMode: boolean;
  onSelectStyle: (styleId: VideoStyleId) => void;
  onSelectPalette: (paletteId: string) => void;
  onSelectPace: (pace: VideoPace) => void;
  onToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const PACE_OPTIONS: { value: VideoPace; label: string }[] = [
  { value: 'calm', label: 'Calm' },
  { value: 'normal', label: 'Normal' },
  { value: 'fast', label: 'Fast' },
];

const SOON_GRADIENTS: Record<string, string> = {
  whiteboard: 'from-stone-200/20 via-amber-200/15 to-zinc-800',
  'line-art': 'from-cyan-500/20 via-slate-700/30 to-zinc-900',
  '2d-character': 'from-rose-500/20 via-amber-500/20 to-indigo-900/40',
  screencast: 'from-blue-500/25 via-indigo-500/20 to-zinc-900',
  documentary: 'from-amber-700/25 via-stone-700/30 to-zinc-900',
};

export function StylePicker({
  selectedStyle,
  selectedPaletteId,
  selectedPace,
  aspect,
  lowEndMode,
  onSelectStyle,
  onSelectPalette,
  onSelectPace,
  onToast,
}: StylePickerProps) {
  const [customizeOpen, setCustomizeOpen] = useState(false);

  const activeStyleDef = getStyleById(selectedStyle);
  const canCustomize = isReadyConcreteStyleId(selectedStyle) && activeStyleDef.palettes.length > 0;
  const activePalette = canCustomize
    ? getPaletteForStyle(selectedStyle, selectedPaletteId)
    : null;

  return (
    <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.06] space-y-3">
      {/* Header */}
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
          Video Style
        </span>
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
          ভিডিওর ধরন বেছে নিন
        </span>
      </div>

      {/* Horizontal scroll-snap carousel */}
      <div
        className="flex gap-3 overflow-x-auto pb-1.5 snap-x snap-mandatory [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="group"
        aria-label="Video Style options"
      >
        {VIDEO_STYLES.map((style) => {
          const isAuto = style.id === 'auto';
          const isSoon = style.status === 'soon';
          const isSelected = selectedStyle === style.id;
          const previewPaletteId = isSelected ? selectedPaletteId : style.palettes[0]?.id;

          return (
            <button
              key={style.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => {
                if (isSoon) {
                  onToast({
                    type: 'info',
                    title: 'Coming soon',
                    message: `${style.name} style is coming in a future update.`,
                  });
                  return;
                }
                onSelectStyle(style.id);
              }}
              className={`snap-start shrink-0 w-[44vw] min-w-[150px] max-w-[190px] rounded-2xl p-2 text-left transition-all flex flex-col gap-2 min-h-[44px] border ${
                isSelected
                  ? 'bg-[#F5C451]/[0.08] border-[#F5C451] ring-1 ring-[#F5C451]/40'
                  : isSoon
                    ? 'bg-zinc-100/70 dark:bg-[#1a1b23]/60 border-zinc-200 dark:border-white/[0.05] opacity-65'
                    : 'bg-zinc-50 dark:bg-[#1a1b23] border-zinc-200 dark:border-white/[0.08] hover:border-white/[0.18]'
              }`}
            >
              {/* Preview Thumbnail Box */}
              <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-[#09090b] border border-white/[0.06]">
                {isAuto ? (
                  <div className="w-full h-full relative flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#F5C451]/20 via-[#60A5FA]/15 to-[#A78BFA]/20">
                    <div
                      className={`w-10 h-10 rounded-full jexra-gradient flex items-center justify-center shadow-lg ${
                        lowEndMode ? '' : 'animate-pulse'
                      }`}
                    >
                      <Sparkles className="w-5 h-5 text-zinc-950" />
                    </div>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-200">
                      AI Smart Pick
                    </span>
                  </div>
                ) : isReadyConcreteStyleId(style.id) ? (
                  <StylePreviewCanvas
                    styleId={style.id}
                    aspect={aspect}
                    paletteId={previewPaletteId}
                    lowEndMode={lowEndMode}
                  />
                ) : (
                  <div
                    className={`w-full h-full relative flex items-center justify-center bg-gradient-to-br ${
                      SOON_GRADIENTS[style.id] ?? 'from-zinc-700/30 to-zinc-900'
                    }`}
                  >
                    <div className="absolute inset-0 backdrop-blur-[2px] bg-black/35" />
                    <span className="relative z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 border border-white/15 text-[10px] font-medium text-zinc-200">
                      <Lock className="w-3 h-3 text-zinc-400" />
                      Coming soon
                    </span>
                  </div>
                )}

                {isSelected && !isSoon && (
                  <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[#F5C451] text-zinc-950 flex items-center justify-center shadow">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                )}
              </div>

              {/* Card Text Info */}
              <div className="px-0.5 space-y-1 flex-1 flex flex-col justify-between">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {style.name}
                  </p>
                  <p className="text-[11px] leading-snug text-zinc-500 dark:text-zinc-400 line-clamp-2">
                    {style.tagBn}
                  </p>
                </div>

                {/* Max 2 tiny tags */}
                <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                  {style.tags.slice(0, 2).map((tag) => (
                    <span
                      key={tag}
                      className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-400"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Collapsible Customize Drawer (hidden when Auto is selected) */}
      {canCustomize && (
        <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23]/70 border border-zinc-200 dark:border-white/[0.06] overflow-hidden">
          <button
            type="button"
            onClick={() => setCustomizeOpen((prev) => !prev)}
            className="w-full min-h-[44px] px-3 flex items-center justify-between text-xs text-zinc-700 dark:text-zinc-300"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Palette className="w-3.5 h-3.5 text-[#F5C451]" />
              <span>Customize</span>
              {activePalette && (
                <span className="text-[11px] font-mono text-zinc-500">
                  · {activePalette.name} · {selectedPace}
                </span>
              )}
            </span>
            {customizeOpen ? (
              <ChevronUp className="w-4 h-4 text-zinc-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-500" />
            )}
          </button>

          {customizeOpen && (
            <div className="px-3 pb-3 pt-1 border-t border-zinc-200 dark:border-white/[0.06] space-y-3">
              {/* Palette Swatches */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                  Palette
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeStyleDef.palettes.map((pal) => {
                    const active = activePalette?.id === pal.id;
                    return (
                      <button
                        key={pal.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSelectPalette(pal.id)}
                        className={`min-h-[44px] px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                          active
                            ? 'bg-[#F5C451]/10 border-[#F5C451]/50 text-[#F5C451]'
                            : 'bg-white dark:bg-[#13141a] border-zinc-200 dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${pal.bg[0]} 50%, ${pal.accent} 50%)`,
                          }}
                        />
                        <span>{pal.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pace Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                  Pace
                </span>
                <div className="flex items-center gap-1.5">
                  {PACE_OPTIONS.map((opt) => {
                    const active = selectedPace === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSelectPace(opt.value)}
                        className={`min-h-[44px] px-3 rounded-lg font-mono text-xs transition-colors ${
                          active
                            ? 'bg-[#F5C451]/10 border border-[#F5C451]/40 text-[#F5C451] font-semibold'
                            : 'bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] text-zinc-500'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
