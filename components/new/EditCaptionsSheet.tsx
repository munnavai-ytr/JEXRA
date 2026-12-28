'use client';

import { useMemo, useState } from 'react';
import { Check, Plus, Send, Trash2 } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import {
  formatFixClock,
  getCaptionPresetChoices,
  groupCaptionLines,
  type CaptionEditOp,
} from '@/lib/edit';
import { CAPTION_PRESETS } from '@/lib/render3d/captions';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { SpringSwitch } from '@/components/settings/SettingsPrimitives';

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
  const presetChoices = useMemo(
    () => getCaptionPresetChoices(CAPTION_PRESETS),
    []
  );

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingText, setEditingText] = useState('');
  const [addText, setAddText] = useState('');
  const [addDuration, setAddDuration] = useState(1.5);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [askText, setAskText] = useState('');

  const addStart = Math.max(0, Math.min(Math.max(0, durationSec - 0.5), currentTimeSec));
  const addEnd = Math.min(durationSec, Math.round((addStart + addDuration) * 10) / 10);

  const hasOverlapAtAdd = useMemo(() => {
    const words = spec.captions.words ?? [];
    return words.some((w) => w.t0 < addEnd - 0.01 && w.t1 > addStart + 0.01);
  }, [spec.captions.words, addStart, addEnd]);

  const captionsOn = spec.captions.mode === 'words';
  const activePreset = spec.captions.stylePreset || 'default';

  const handleToggleCaptions = (nextOn: boolean) => {
    onClose();
    onReviewCaptionOps(
      [{ op: 'mode', mode: nextOn ? 'words' : 'none' }],
      nextOn ? 'Turn captions on' : 'Turn captions off'
    );
  };

  const handlePickPreset = (presetKey: string, label: string) => {
    if (presetKey === activePreset) return;
    onClose();
    onReviewCaptionOps(
      [{ op: 'style', preset: presetKey }],
      `Switch caption style to ${label}`
    );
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
      onClose={onClose}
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

        {/* Style chips */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Caption style
          </p>
          <div className="flex flex-wrap gap-2">
            {presetChoices.map((choice) => {
              const active = activePreset === choice.key;
              return (
                <button
                  key={choice.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => handlePickPreset(choice.key, choice.label)}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                  }`}
                >
                  {choice.label}
                </button>
              );
            })}
          </div>
          <div className="rounded-xl bg-[#0b0b10] border border-[var(--jx-border)] py-3 text-center">
            <span className="text-base font-extrabold tracking-tight text-white">
              Sample caption
            </span>
          </div>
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
