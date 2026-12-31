'use client';

import { Check, Trash2 } from 'lucide-react';
import { RulerDial } from './RulerDial';

interface KeyframePanelProps {
  zoom: number;
  x: number;
  y: number;
  canRemove: boolean;
  disabled?: boolean;
  onPreview: (next: { zoom: number; x: number; y: number }) => void;
  onCommit: (next: { zoom: number; x: number; y: number }) => void;
  onCancel?: (restore: { zoom: number; x: number; y: number }) => void;
  onRemove: () => void;
  onClose: () => void;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function sliderToZoom(v: number): number {
  return Math.round(clamp(v, 100, 300)) / 100;
}

function zoomToSlider(zoom: number): number {
  return Math.round(clamp(zoom, 1, 3) * 100);
}

function sliderToOffset(v: number): number {
  return Math.round(clamp(v, -50, 50)) / 100;
}

function offsetToSlider(offset: number): number {
  return Math.round(clamp(offset, -0.5, 0.5) * 100);
}

function formatSigned(v: number): string {
  const n = Math.round(v);
  if (n > 0) return `+${n}`;
  return String(n);
}

export function KeyframePanel({
  zoom,
  x,
  y,
  canRemove,
  disabled = false,
  onPreview,
  onCommit,
  onCancel,
  onRemove,
  onClose,
}: KeyframePanelProps) {
  const zoomSlider = zoomToSlider(zoom);
  const xSlider = offsetToSlider(x);
  const ySlider = offsetToSlider(y);
  const zoomLabel = `${sliderToZoom(zoomSlider).toFixed(2)}x`;

  return (
    <section
      aria-label="Keyframe"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {/* Header row */}
      <div className="h-11 px-3.5 border-b border-[var(--jx-border)]/70 flex items-center justify-between gap-2 shrink-0">
        <span className="text-[13px] font-semibold text-[var(--jx-text)] truncate">
          Keyframe
        </span>
        <button
          type="button"
          onClick={onClose}
          disabled={disabled}
          aria-label="Done editing keyframe"
          className="w-11 h-11 min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-accent)] jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Check className="w-5 h-5" strokeWidth={2.2} />
        </button>
      </div>

      {/* Three compact RulerDial rows */}
      <div className="px-3.5 py-1 flex flex-col gap-0.5">
        <div className="flex items-center gap-2 h-11">
          <span className="w-[74px] text-[12px] font-medium text-[var(--jx-text-2)] whitespace-nowrap shrink-0">
            Zoom
          </span>
          <RulerDial
            min={100}
            max={300}
            step={1}
            value={zoomSlider}
            defaultValue={100}
            majorEvery={25}
            pxPerUnit={2}
            snapRadius={3}
            disabled={disabled}
            ariaLabel="Zoom"
            valueText={zoomLabel}
            onPreview={(v) => onPreview({ zoom: sliderToZoom(v), x, y })}
            onCommit={(v) => onCommit({ zoom: sliderToZoom(v), x, y })}
            onCancel={(v) => onCancel?.({ zoom: sliderToZoom(v), x, y })}
          />
          <span className="w-12 text-right text-[12.5px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
            {zoomLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 h-11">
          <span className="w-[74px] text-[12px] font-medium text-[var(--jx-text-2)] whitespace-nowrap shrink-0">
            Left / Right
          </span>
          <RulerDial
            min={-50}
            max={50}
            step={1}
            value={xSlider}
            defaultValue={0}
            majorEvery={10}
            pxPerUnit={3}
            snapRadius={2}
            disabled={disabled}
            ariaLabel="Left / Right"
            valueText={formatSigned(xSlider)}
            onPreview={(v) => onPreview({ zoom, x: sliderToOffset(v), y })}
            onCommit={(v) => onCommit({ zoom, x: sliderToOffset(v), y })}
            onCancel={(v) => onCancel?.({ zoom, x: sliderToOffset(v), y })}
          />
          <span className="w-12 text-right text-[12.5px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
            {formatSigned(xSlider)}
          </span>
        </div>

        <div className="flex items-center gap-2 h-11">
          <span className="w-[74px] text-[12px] font-medium text-[var(--jx-text-2)] whitespace-nowrap shrink-0">
            Up / Down
          </span>
          <RulerDial
            min={-50}
            max={50}
            step={1}
            value={ySlider}
            defaultValue={0}
            majorEvery={10}
            pxPerUnit={3}
            snapRadius={2}
            disabled={disabled}
            ariaLabel="Up / Down"
            valueText={formatSigned(ySlider)}
            onPreview={(v) => onPreview({ zoom, x, y: sliderToOffset(v) })}
            onCommit={(v) => onCommit({ zoom, x, y: sliderToOffset(v) })}
            onCancel={(v) => onCancel?.({ zoom, x, y: sliderToOffset(v) })}
          />
          <span className="w-12 text-right text-[12.5px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
            {formatSigned(ySlider)}
          </span>
        </div>
      </div>

      {/* Remove action */}
      <div className="px-3.5 pb-1.5 flex items-center justify-start">
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled || !canRemove}
          className="min-h-[44px] px-2 -ml-2 rounded-xl inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#EF4444] jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.9} />
          <span>Remove this keyframe</span>
        </button>
      </div>
    </section>
  );
}
