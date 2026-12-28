'use client';

import { useMemo, useState } from 'react';
import { Check, Plus, Send, Trash2 } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import {
  formatCaptionStyleSummary,
  formatFixClock,
  groupCaptionLines,
  type CaptionEditOp,
} from '@/lib/edit';
import {
  CAPTION_COLOR_HEX,
  CAPTION_COLORS,
  CAPTION_POSITION_Y,
  CAPTION_POSITIONS,
  CAPTION_SIZE_RATIOS,
  CAPTION_SIZES,
  captionStyleId,
  DEFAULT_CAPTION_STYLE,
  getCaptionPreset,
  parseCaptionStyleId,
  type CaptionColor,
  type CaptionPosition,
  type CaptionSize,
} from '@/lib/render3d/captions';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { SpringSwitch } from '@/components/settings/SettingsPrimitives';

const SIZE_LABELS: Record<CaptionSize, string> = {
  s: 'S',
  m: 'M',
  l: 'L',
  xl: 'XL',
};

const COLOR_LABELS: Record<CaptionColor, string> = {
  white: 'White',
  yellow: 'Yellow',
  cyan: 'Cyan',
  green: 'Green',
  pink: 'Pink',
  orange: 'Orange',
};

const POSITION_LABELS: Record<CaptionPosition, string> = {
  top: 'Top',
  middle: 'Middle',
  lower: 'Lower',
  bottom: 'Bottom',
};

interface EditCaptionsSheetProps {
  open: boolean;
  spec: VideoSpec;
  currentTimeSec: number;
  hasVoice: boolean;
  disabled?: boolean;
  onClose: () => void;
  onReviewCaptionOps: (
    ops: CaptionEditOp[],
    summary: string,
    replaceExistingOnAdd?: boolean
  ) => void;
  onAskAiEdit: (requestText: string) => void;
}

export function EditCaptionsSheet({
  open,
  spec,
  currentTimeSec,
  hasVoice,
  disabled,
  onClose,
  onReviewCaptionOps,
  onAskAiEdit,
}: EditCaptionsSheetProps) {
  const durationSec = useMemo(
    () => spec.scenes.reduce((sum, s) => sum + s.dur, 0) || spec.meta.durationSec,
    [spec]
  );
  const lines = useMemo(
    () => groupCaptionLines(spec.captions.words),
    [spec.captions.words]
  );
  const currentStyle = useMemo(
    () => parseCaptionStyleId(spec.captions.stylePreset) ?? DEFAULT_CAPTION_STYLE,
    [spec.captions.stylePreset]
  );

  const [draftSize, setDraftSize] = useState<CaptionSize | null>(null);
  const [draftColor, setDraftColor] = useState<CaptionColor | null>(null);
  const [draftPosition, setDraftPosition] = useState<CaptionPosition | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingText, setEditingText] = useState('');
  const [addText, setAddText] = useState('');
  const [addDuration, setAddDuration] = useState(1.5);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [askText, setAskText] = useState('');

  const selectedSize = draftSize ?? currentStyle.size;
  const selectedColor = draftColor ?? currentStyle.color;
  const selectedPosition = draftPosition ?? currentStyle.position;

  const currentStyleId = captionStyleId(currentStyle);
  const selectedStyleId = captionStyleId({
    size: selectedSize,
    color: selectedColor,
    position: selectedPosition,
  });
  const styleChanged = selectedStyleId !== currentStyleId;
  const previewPreset = useMemo(
    () => getCaptionPreset(selectedStyleId),
    [selectedStyleId]
  );
  const previewFontPx = Math.round(
    (CAPTION_SIZE_RATIOS[selectedSize] / CAPTION_SIZE_RATIOS.m) * 16
  );
  const previewTopPct = Math.round(CAPTION_POSITION_Y[selectedPosition] * 100);

  const addStart = Math.max(0, Math.min(Math.max(0, durationSec - 0.5), currentTimeSec));
  const addEnd = Math.min(durationSec, Math.round((addStart + addDuration) * 10) / 10);

  const hasOverlapAtAdd = useMemo(() => {
    const words = spec.captions.words ?? [];
    return words.some((w) => w.t0 < addEnd - 0.01 && w.t1 > addStart + 0.01);
  }, [spec.captions.words, addStart, addEnd]);

  const captionsOn = spec.captions.mode === 'words';

  const resetStyleDraft = () => {
    setDraftSize(null);
    setDraftColor(null);
    setDraftPosition(null);
  };

  const handleClose = () => {
    resetStyleDraft();
    onClose();
  };

  const handleToggleCaptions = (nextOn: boolean) => {
    handleClose();
    onReviewCaptionOps(
      [{ op: 'mode', mode: nextOn ? 'words' : 'none' }],
      nextOn ? 'Turn captions on' : 'Turn captions off'
    );
  };

  const handleApplyStyle = () => {
    if (!styleChanged) return;
    const summary = `Caption look — ${formatCaptionStyleSummary(selectedStyleId)}`;
    const stylePatch = {
      size: selectedSize,
      color: selectedColor,
      position: selectedPosition,
    };
    handleClose();
    onReviewCaptionOps([{ op: 'style', style: stylePatch }], summary);
  };

  const handleSaveLine = (idx: number) => {
    const clean = editingText.trim();
    if (!clean) return;
    setEditingIndex(null);
    onClose();
    onReviewCaptionOps(
      [{ op: 'replace', lineIndex: idx, text: clean }],
      `Edit caption line ${idx + 1}`
    );
  };

  const handleRemoveLine = (idx: number) => {
    onClose();
    onReviewCaptionOps(
      [{ op: 'remove', lineIndex: idx }],
      `Remove caption line ${idx + 1}`
    );
  };

  const handleAddCaption = () => {
    const clean = addText.trim();
    if (!clean) return;
    if (hasOverlapAtAdd && !replaceExisting) return;
    setAddText('');
    onClose();
    onReviewCaptionOps(
      [{ op: 'add', t0: addStart, t1: addEnd, text: clean }],
      `Add caption at ${formatFixClock(addStart)}`,
      replaceExisting
    );
  };

  const handleAskSubmit = () => {
    const clean = askText.trim();
    if (!clean) return;
    setAskText('');
    onClose();
    onAskAiEdit(clean);
  };

  return (
    <BottomSheetFrame
      open={open}
      onClose={handleClose}
      title="Edit captions"
      subtitle={
        hasVoice
          ? 'All edits here are free. Re-syncing voice later may reset manual caption edits.'
          : 'All caption edits are free.'
      }
    >
      <div className="space-y-4">
        {/* On / off toggle */}
        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[var(--jx-text)]">Show captions</p>
            <p className="text-[11px] text-[var(--jx-text-3)]">
              {captionsOn ? 'Captions appear on the video' : 'Captions are hidden'}
            </p>
          </div>
          <SpringSwitch
            checked={captionsOn}
            onChange={handleToggleCaptions}
            ariaLabel="Show captions"
          />
        </div>

        {/* Caption look: size / colour / position */}
        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              Caption look
            </p>
            <span className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
              {formatCaptionStyleSummary(selectedStyleId)}
            </span>
          </div>

          {/* Size */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-[var(--jx-text-2)]">Size</p>
            <div className="grid grid-cols-4 gap-1.5">
              {CAPTION_SIZES.map((sz) => {
                const active = selectedSize === sz;
                return (
                  <button
                    key={sz}
                    type="button"
                    disabled={disabled}
                    onClick={() => setDraftSize(sz)}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text)]'
                    }`}
                  >
                    {SIZE_LABELS[sz]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Colour */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-[var(--jx-text-2)]">Colour</p>
            <div className="flex items-center justify-between gap-2">
              {CAPTION_COLORS.map((col) => {
                const active = selectedColor === col;
                return (
                  <button
                    key={col}
                    type="button"
                    disabled={disabled}
                    onClick={() => setDraftColor(col)}
                    aria-label={COLOR_LABELS[col]}
                    aria-pressed={active}
                    className={`h-9 flex-1 rounded-lg border flex items-center justify-center transition-colors ${
                      active
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/15'
                        : 'border-[var(--jx-border)] bg-[var(--jx-surface)]'
                    }`}
                  >
                    <span
                      className="w-5 h-5 rounded-full border border-black/30"
                      style={{ backgroundColor: CAPTION_COLOR_HEX[col] }}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Position */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-[var(--jx-text-2)]">Position</p>
            <div className="grid grid-cols-4 gap-1.5">
              {CAPTION_POSITIONS.map((pos) => {
                const active = selectedPosition === pos;
                return (
                  <button
                    key={pos}
                    type="button"
                    disabled={disabled}
                    onClick={() => setDraftPosition(pos)}
                    className={`min-h-[36px] rounded-lg text-[11px] font-semibold border transition-colors ${
                      active
                        ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text)]'
                    }`}
                  >
                    {POSITION_LABELS[pos]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live sample preview */}
          <div className="relative h-28 rounded-xl bg-[#0b0b10] border border-[var(--jx-border)] overflow-hidden">
            <div
              className="absolute inset-x-2 text-center pointer-events-none select-none"
              style={{ top: `${previewTopPct}%`, transform: 'translateY(-50%)' }}
            >
              <span
                className="font-extrabold tracking-tight leading-none"
                style={{
                  fontSize: `${previewFontPx}px`,
                  color: previewPreset.fillColor,
                  WebkitTextStroke: `2px ${previewPreset.strokeColor}`,
                  paintOrder: 'stroke fill',
                }}
              >
                Sample caption
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={disabled || !styleChanged}
            onClick={handleApplyStyle}
            className="w-full min-h-[38px] rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold disabled:opacity-45"
          >
            {styleChanged ? 'Apply caption look (free)' : 'Matches current caption look'}
          </button>
        </div>

        {/* Add caption at current time */}
        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--jx-text)]">
              Add caption at {formatFixClock(addStart)}
            </p>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--jx-text-2)]">
              <button
                type="button"
                onClick={() => setAddDuration((d) => Math.max(0.5, Math.round((d - 0.5) * 10) / 10))}
                className="min-h-[26px] min-w-[26px] rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)]"
                aria-label="Shorter duration"
              >
                -
              </button>
              <span className="w-8 text-center tabular-nums">{addDuration.toFixed(1)}s</span>
              <button
                type="button"
                onClick={() => setAddDuration((d) => Math.min(5, Math.round((d + 0.5) * 10) / 10))}
                className="min-h-[26px] min-w-[26px] rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)]"
                aria-label="Longer duration"
              >
                +
              </button>
            </div>
          </div>

          <input
            type="text"
            value={addText}
            onChange={(e) => setAddText(e.target.value)}
            maxLength={160}
            placeholder="Type caption text…"
            className="w-full min-h-[38px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
          />

          {hasOverlapAtAdd && (
            <label className="flex items-center gap-2 text-[11px] text-amber-500">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
              />
              <span>Caption already exists at {formatFixClock(addStart)} — replace it</span>
            </label>
          )}

          <button
            type="button"
            disabled={disabled || !addText.trim() || (hasOverlapAtAdd && !replaceExisting)}
            onClick={handleAddCaption}
            className="w-full min-h-[38px] rounded-xl bg-[var(--jx-accent)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Review new caption (free)</span>
          </button>
        </div>

        {/* Lines list */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Lines ({lines.length})
          </p>
          {lines.length === 0 ? (
            <p className="text-xs text-[var(--jx-text-3)] py-2">
              No caption lines yet. Add one above or generate a voice.
            </p>
          ) : (
            <ul className="space-y-2 max-h-[220px] overflow-y-auto pr-0.5">
              {lines.map((line) => {
                const isEditing = editingIndex === line.index;
                return (
                  <li
                    key={`${line.index}-${line.t0}`}
                    className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--jx-text-3)]">
                      <span className="tabular-nums">
                        {formatFixClock(line.t0)} – {formatFixClock(line.t1)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {!isEditing && (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setEditingIndex(line.index);
                              setEditingText(line.text);
                            }}
                            className="text-[var(--jx-accent)] font-medium"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => handleRemoveLine(line.index)}
                          aria-label={`Delete line ${line.index + 1}`}
                          className="p-1 rounded-md text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          maxLength={160}
                          className="flex-1 min-h-[34px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-xs text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveLine(line.index)}
                          disabled={!editingText.trim()}
                          aria-label="Save caption line"
                          className="min-h-[34px] min-w-[34px] rounded-lg bg-[var(--jx-accent)] text-white flex items-center justify-center disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--jx-text)] leading-relaxed">
                        {line.text}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Describe a change */}
        <div className="pt-2 border-t border-[var(--jx-border)] space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Describe a change
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={askText}
              onChange={(e) => setAskText(e.target.value)}
              maxLength={240}
              placeholder="e.g. Fix spelling in line 2"
              className="flex-1 min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
            <button
              type="button"
              disabled={disabled || !askText.trim()}
              onClick={handleAskSubmit}
              aria-label="Ask AI to edit captions"
              className="min-h-[38px] min-w-[38px] rounded-xl bg-[var(--jx-accent)] text-white flex items-center justify-center disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </BottomSheetFrame>
  );
}
