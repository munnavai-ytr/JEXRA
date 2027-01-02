'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from 'lucide-react';
import {
  CAPTION_PHRASE_STYLE_IDS,
  type CaptionLook,
  type VideoSpec,
} from '@/lib/engine';
import {
  CAPTION_BOXES,
  CAPTION_COLOR_HEX,
  CAPTION_COLORS,
  CAPTION_OUTLINES,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  DEFAULT_CAPTION_STYLE,
  parseCaptionStyleId,
  type CaptionAnimId,
  type CaptionBoxId,
  type CaptionColor,
  type CaptionFontId,
  type CaptionOutAnimId,
  type CaptionOutlineId,
  type CaptionPosition,
  type CaptionSize,
} from '@/lib/render3d/captions';
import { CAPTION_ANIM_SPEED_DEFAULT } from '@/lib/render3d/captionAnims';
import {
  collectCaptionText,
  detectScriptsInCaptionWords,
} from '@/lib/fonts/scripts';
import {
  CAPTION_ROTATE_MAX,
  CAPTION_ROTATE_MIN,
  dxToSliderValue,
  dyToSliderValue,
  formatCaptionTime,
  formatSignedInt,
  getCaptionPresetChoices,
  getLineTimingBounds,
  groupCaptionLines,
  isCaptionBasicModified,
  nextTimingValue,
  percentToZoom,
  pickCurrentLineIndex,
  sliderValueToDx,
  sliderValueToDy,
  zoomToPercent,
  type CaptionEditOp,
} from '@/lib/edit';
import type { CaptionToolId } from './CaptionToolBar';
import { AnimationPanel } from './AnimationPanel';
import { CaptionStyleSheet } from './CaptionStyleSheet';
import { FontPanel } from './FontPanel';
import { RulerDial } from './RulerDial';

const COLOR_LABELS: Record<CaptionColor, string> = {
  white: 'White',
  yellow: 'Yellow',
  cyan: 'Cyan',
  green: 'Green',
  pink: 'Pink',
  orange: 'Orange',
};

const LIGHT_SWATCHES = new Set<CaptionColor>(['white', 'yellow', 'cyan', 'green']);

const POSITION_LABELS: Record<CaptionPosition, string> = {
  top: 'Top',
  middle: 'Middle',
  lower: 'Lower',
  bottom: 'Bottom',
};

const POSITION_BAR_TOP: Record<CaptionPosition, string> = {
  top: 'top-[18%]',
  middle: 'top-[44%]',
  lower: 'top-[64%]',
  bottom: 'top-[78%]',
};

const OUTLINE_LABELS: Record<CaptionOutlineId, string> = {
  none: 'None',
  thin: 'Thin',
  normal: 'Normal',
  thick: 'Thick',
};

const BOX_LABELS: Record<CaptionBoxId, string> = {
  none: 'None',
  dark: 'Dark',
  light: 'Light',
  yellow: 'Yellow',
};

const TOOL_TITLES: Record<CaptionToolId, string> = {
  edit: 'Edit text',
  style: 'Style',
  font: 'Font',
  anim: 'Animation',
  colour: 'Colour',
  size: 'Size',
  position: 'Position',
  outline: 'Outline',
  basic: 'Basic',
  timing: 'Timing',
};

interface CaptionToolPanelProps {
  tool: CaptionToolId;
  spec: VideoSpec;
  currentTimeSec: number;
  durationSec: number;
  selectedLineIndex: number | null;
  hasCaptionAtPlayhead?: boolean;
  disabled?: boolean;
  showResetNotice: boolean;
  sheetTopBarHeightPx?: number;
  sheetContainerHeightPx?: number;
  onSelectLine: (lineIndex: number, seekTimeSec: number) => void;
  onApplyOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string }
  ) => void;
  onPreviewLook?: (nextLook: CaptionLook) => void;
  onEditingTextChange?: (editing: boolean) => void;
  onCloseBasic?: () => void;
  onCloseStyleSheet?: () => void;
  onCloseEditSheet?: () => void;
  isVideoPlaying?: boolean;
  onReplayCaption?: (phase: 'in' | 'out') => void;
  projectLanguage?: string;
}

interface HoldStepButtonProps {
  label: string;
  disabled: boolean;
  direction: -1 | 1;
  onStep: (delta: number) => void;
}

function HoldStepButton({ label, disabled, direction, onStep }: HoldStepButtonProps) {
  const onStepRef = useRef(onStep);
  useEffect(() => {
    onStepRef.current = onStep;
  }, [onStep]);

  const delayTimerRef = useRef<number | null>(null);
  const repeatTimerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  const stop = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return stop;
  }, [stop]);

  const handlePointerDown = () => {
    if (disabled) return;
    stop();
    startedAtRef.current = Date.now();
    onStepRef.current(direction * 0.1);
    delayTimerRef.current = window.setTimeout(() => {
      delayTimerRef.current = null;
      repeatTimerRef.current = window.setInterval(() => {
        const heldMs = Date.now() - startedAtRef.current;
        const mag = heldMs >= 2000 ? 0.5 : 0.1;
        onStepRef.current(direction * mag);
      }, 120);
    }, 400);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      onPointerDown={handlePointerDown}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!disabled) onStepRef.current(direction * 0.1);
        }
      }}
      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center disabled:opacity-35 jx-press select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
    >
      {direction < 0 ? (
        <Minus className="w-4 h-4" strokeWidth={2} />
      ) : (
        <Plus className="w-4 h-4" strokeWidth={2} />
      )}
    </button>
  );
}

export function CaptionToolPanel({
  tool,
  spec,
  currentTimeSec,
  durationSec,
  selectedLineIndex,
  disabled = false,
  showResetNotice,
  sheetTopBarHeightPx = 52,
  sheetContainerHeightPx = 800,
  onSelectLine,
  onApplyOps,
  onPreviewLook,
  onEditingTextChange,
  onCloseBasic,
  onCloseStyleSheet,
  onCloseEditSheet,
  isVideoPlaying = false,
  onReplayCaption,
  projectLanguage,
}: CaptionToolPanelProps) {
  const [basicTab, setBasicTab] = useState<'position' | 'zoom' | 'rotate'>('position');
  const currentLook = spec.captions.look;
  const activeFont: CaptionFontId = currentLook?.font ?? 'standard';
  const activeAnim: CaptionAnimId = currentLook?.anim ?? 'pop';
  const activeAnimOut: CaptionOutAnimId = currentLook?.animOut ?? 'none';
  const activeAnimSpeed = currentLook?.animSpeed ?? CAPTION_ANIM_SPEED_DEFAULT;
  const activeBox: CaptionBoxId = currentLook?.box ?? 'none';
  const lines = useMemo(() => groupCaptionLines(spec.captions.words), [spec.captions.words]);
  const presetChoices = useMemo(() => getCaptionPresetChoices(), []);
  const currentStyle = useMemo(
    () => parseCaptionStyleId(spec.captions.stylePreset) ?? DEFAULT_CAPTION_STYLE,
    [spec.captions.stylePreset]
  );
  const currentPresetKey = useMemo(() => {
    const raw = (spec.captions.stylePreset ?? 'default').trim().toLowerCase();
    return presetChoices.some((p) => p.key === raw) ? raw : 'default';
  }, [presetChoices, spec.captions.stylePreset]);

  const resolvedLineIndex = useMemo(() => {
    if (lines.length === 0) return null;
    if (selectedLineIndex !== null && lines[selectedLineIndex]) return selectedLineIndex;
    return pickCurrentLineIndex(lines, currentTimeSec);
  }, [lines, selectedLineIndex, currentTimeSec]);

  const activeLine = resolvedLineIndex !== null ? lines[resolvedLineIndex] ?? null : null;

  const lineKey = activeLine ? `${activeLine.index}:${activeLine.text}` : 'none';
  const [draftState, setDraftState] = useState<{ key: string; value: string }>({
    key: lineKey,
    value: activeLine?.text ?? '',
  });
  const [emptyTextWarning, setEmptyTextWarning] = useState<string | null>(null);
  const [keyboardInsetPx, setKeyboardInsetPx] = useState<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeLineRef = useRef(activeLine);
  const editValueRef = useRef('');
  const skipUnmountCommitRef = useRef(false);

  const editValue = draftState.key === lineKey ? draftState.value : (activeLine?.text ?? '');

  useEffect(() => {
    activeLineRef.current = activeLine;
  }, [activeLine]);

  useEffect(() => {
    editValueRef.current = editValue;
  }, [editValue]);

  useEffect(() => {
    if (tool !== 'edit') return;
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = 128;
    const nextH = Math.max(54, Math.min(maxH, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [tool, editValue, lineKey]);

  useEffect(() => {
    if (tool !== 'edit' || typeof window === 'undefined') {
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
      setKeyboardInsetPx(inset);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      setKeyboardInsetPx(0);
    };
  }, [tool]);

  const commitLineText = useCallback(
    (opts?: { silentEmpty?: boolean }): boolean => {
      const line = activeLineRef.current;
      if (!line || disabled) return true;
      const trimmed = editValueRef.current.replace(/\s+/g, ' ').trim();
      if (!trimmed) {
        if (!opts?.silentEmpty) {
          setEmptyTextWarning('Text cannot be empty. Keeping the previous text.');
          setDraftState({ key: `${line.index}:${line.text}`, value: line.text });
        }
        return false;
      }
      setEmptyTextWarning(null);
      if (trimmed === line.text) return true;
      onApplyOps(
        [{ op: 'replace', lineIndex: line.index, text: trimmed }],
        'Edit caption text',
        { showToast: false }
      );
      return true;
    },
    [disabled, onApplyOps]
  );

  // Save pending edit when unmounting the edit sheet
  const commitOnCloseRef = useRef<() => boolean>(() => true);
  useEffect(() => {
    commitOnCloseRef.current = () => commitLineText({ silentEmpty: true });
  }, [commitLineText]);
  useEffect(() => {
    if (tool !== 'edit') return;
    skipUnmountCommitRef.current = false;
    return () => {
      if (!skipUnmountCommitRef.current) {
        commitOnCloseRef.current();
      }
      onEditingTextChange?.(false);
    };
  }, [tool, onEditingTextChange]);

  const bounds = useMemo(() => {
    if (!activeLine) return null;
    return getLineTimingBounds(lines, activeLine.index, durationSec);
  }, [activeLine, lines, durationSec]);

  const stepStart = useCallback(
    (delta: number) => {
      if (!activeLine || !bounds || disabled) return;
      const nextT0 = nextTimingValue(activeLine.t0, delta, bounds.minStart, bounds.maxStart);
      if (Math.abs(nextT0 - activeLine.t0) < 0.001) return;
      onApplyOps(
        [{ op: 'retime', lineIndex: activeLine.index, t0: nextT0, t1: activeLine.t1 }],
        'Edit caption timing',
        { showToast: false, coalesceKey: `cap_time_${activeLine.index}` }
      );
    },
    [activeLine, bounds, disabled, onApplyOps]
  );

  const stepEnd = useCallback(
    (delta: number) => {
      if (!activeLine || !bounds || disabled) return;
      const nextT1 = nextTimingValue(activeLine.t1, delta, bounds.minEnd, bounds.maxEnd);
      if (Math.abs(nextT1 - activeLine.t1) < 0.001) return;
      onApplyOps(
        [{ op: 'retime', lineIndex: activeLine.index, t0: activeLine.t0, t1: nextT1 }],
        'Edit caption timing',
        { showToast: false, coalesceKey: `cap_time_${activeLine.index}` }
      );
    },
    [activeLine, bounds, disabled, onApplyOps]
  );

  const hasPrev = activeLine !== null && activeLine.index > 0;
  const hasNext = activeLine !== null && activeLine.index < lines.length - 1;

  const basicModified = isCaptionBasicModified(currentLook);
  const captionTextForFonts = useMemo(
    () => collectCaptionText(spec.captions.words),
    [spec.captions.words]
  );
  const usedCaptionScripts = useMemo(
    () => detectScriptsInCaptionWords(spec.captions.words, projectLanguage),
    [spec.captions.words, projectLanguage]
  );

  if (tool === 'edit') {
    const closeSheet = () => {
      const ok = commitLineText();
      if (!ok) return;
      skipUnmountCommitRef.current = true;
      onEditingTextChange?.(false);
      textareaRef.current?.blur();
      onCloseEditSheet?.();
    };

    return (
      <div
        role="region"
        aria-label="Edit text sheet"
        style={{
          bottom: `${keyboardInsetPx}px`,
          paddingBottom: keyboardInsetPx > 0 ? '8px' : 'env(safe-area-inset-bottom)',
        }}
        className="fixed inset-x-0 z-30 rounded-t-[16px] bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
      >
        <div className="h-11 px-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
          <h3 className="px-1 text-[14px] font-semibold text-[var(--jx-text)] truncate min-w-0">
            Edit text
          </h3>
          <button
            type="button"
            aria-label="Done editing text"
            onClick={closeSheet}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
          >
            <Check className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>

        <div className="px-3.5 pt-2.5 pb-3 space-y-2">
          {activeLine ? (
            <>
              <textarea
                ref={textareaRef}
                rows={2}
                value={editValue}
                disabled={disabled}
                aria-label="Caption text"
                enterKeyHint="done"
                autoFocus
                onFocus={() => onEditingTextChange?.(true)}
                onBlur={() => onEditingTextChange?.(false)}
                onChange={(e) => {
                  if (emptyTextWarning) setEmptyTextWarning(null);
                  setDraftState({ key: lineKey, value: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    closeSheet();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    closeSheet();
                  }
                }}
                className="w-full min-h-[54px] max-h-[128px] px-3 py-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[16px] leading-snug text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] resize-none overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />

              {emptyTextWarning && (
                <p role="alert" className="text-[12px] text-[var(--jx-accent)] leading-snug">
                  {emptyTextWarning}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={disabled || !hasPrev}
                  aria-label="Previous line"
                  onClick={() => {
                    if (!hasPrev || !activeLine) return;
                    if (!commitLineText()) return;
                    const target = lines[activeLine.index - 1];
                    if (target) onSelectLine(target.index, target.t0);
                  }}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" strokeWidth={1.75} />
                </button>

                <span className="text-[13px] font-medium text-[var(--jx-text-2)] tabular-nums whitespace-nowrap">
                  Line {activeLine.index + 1} of {lines.length}
                </span>

                <button
                  type="button"
                  disabled={disabled || !hasNext}
                  aria-label="Next line"
                  onClick={() => {
                    if (!hasNext || !activeLine) return;
                    if (!commitLineText()) return;
                    const target = lines[activeLine.index + 1];
                    if (target) onSelectLine(target.index, target.t0);
                  }}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
                >
                  <ChevronRight className="w-5 h-5" strokeWidth={1.75} />
                </button>
              </div>
            </>
          ) : (
            <p className="text-[13px] text-[var(--jx-text-3)] py-2">
              No caption line selected.
            </p>
          )}
        </div>
      </div>
    );
  }

  if (tool === 'font') {
    return (
      <CaptionStyleSheet
        key="font"
        title="Font"
        topBarHeightPx={sheetTopBarHeightPx}
        containerHeightPx={sheetContainerHeightPx}
        onClose={() => onCloseStyleSheet?.()}
      >
        <FontPanel
          activeFont={activeFont}
          captionText={captionTextForFonts}
          usedScripts={usedCaptionScripts}
          projectLanguage={projectLanguage}
          disabled={disabled}
          onSelectFont={(fontId) =>
            onApplyOps([{ op: 'set_look', patch: { font: fontId as CaptionFontId } }], 'Caption font', {
              showToast: false,
              coalesceKey: 'caption-look',
            })
          }
          onResetFont={() =>
            onApplyOps([{ op: 'set_look', reset: ['font'] }], 'Reset caption font', {
              showToast: false,
              coalesceKey: 'caption-look',
            })
          }
        />
      </CaptionStyleSheet>
    );
  }

  if (tool === 'anim') {
    return (
      <CaptionStyleSheet
        key="anim"
        title="Animation"
        topBarHeightPx={sheetTopBarHeightPx}
        containerHeightPx={sheetContainerHeightPx}
        onClose={() => onCloseStyleSheet?.()}
      >
        <AnimationPanel
          activeAnim={activeAnim}
          activeAnimOut={activeAnimOut}
          activeSpeed={activeAnimSpeed}
          currentLook={currentLook}
          usedScripts={usedCaptionScripts}
          disabled={disabled}
          isVideoPlaying={isVideoPlaying}
          onApplyOps={onApplyOps}
          onPreviewLook={onPreviewLook}
          onReplayCaption={onReplayCaption}
        />
      </CaptionStyleSheet>
    );
  }

  if (tool === 'basic') {
    const dx = currentLook?.dx ?? 0;
    const dy = currentLook?.dy ?? 0;
    const zoom = currentLook?.zoom ?? 1;
    const rotate = Math.round(currentLook?.rotate ?? 0);
    const xSlider = dxToSliderValue(dx);
    const ySlider = dyToSliderValue(dy);
    const zoomPct = zoomToPercent(zoom);

    const buildPatchLook = (patch: Partial<CaptionLook>): CaptionLook => ({
      ...(currentLook ?? {}),
      ...patch,
    });

    const commitPatch = (patch: Partial<CaptionLook>) => {
      onApplyOps(
        [
          {
            op: 'set_look',
            patch: {
              dx: patch.dx ?? dx,
              dy: patch.dy ?? dy,
              zoom: patch.zoom ?? zoom,
              rotate: patch.rotate ?? rotate,
            },
          },
        ],
        'Caption position',
        { showToast: false, coalesceKey: 'caption-look' }
      );
    };

    const restoreLook = (patch: Partial<CaptionLook>) => {
      onPreviewLook?.(buildPatchLook(patch));
    };

    return (
      <div
        role="region"
        aria-label="Caption basic settings"
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
      >
        {/* 1. Text tabs (no underline) */}
        <div
          role="tablist"
          aria-label="Basic adjustments"
          className="h-11 px-4 flex items-center justify-center gap-7 shrink-0"
        >
          {(
            [
              { id: 'position', label: 'Position' },
              { id: 'zoom', label: 'Zoom' },
              { id: 'rotate', label: 'Rotate' },
            ] as const
          ).map((tab) => {
            const selected = basicTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={disabled}
                onClick={() => setBasicTab(tab.id)}
                className={`min-h-[44px] px-2 text-[13px] font-semibold whitespace-nowrap disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-md ${
                  selected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 2. Fixed-height ruler area (identical height across all 3 tabs) */}
        <div className="h-[100px] px-3.5 flex flex-col justify-center gap-1 shrink-0">
          {basicTab === 'position' && (
            <>
              <div className="flex items-center gap-2 h-11">
                <span className="w-11 text-[12px] font-medium text-[var(--jx-text-2)] whitespace-nowrap shrink-0">
                  X axis
                </span>
                <RulerDial
                  min={-100}
                  max={100}
                  step={1}
                  value={xSlider}
                  defaultValue={0}
                  majorEvery={10}
                  pxPerUnit={5}
                  disabled={disabled}
                  ariaLabel="X axis"
                  valueText={formatSignedInt(xSlider)}
                  onPreview={(v) => onPreviewLook?.(buildPatchLook({ dx: sliderValueToDx(v) }))}
                  onCommit={(v) => commitPatch({ dx: sliderValueToDx(v) })}
                  onCancel={(v) => restoreLook({ dx: sliderValueToDx(v) })}
                />
                <span className="w-11 text-right text-[13px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
                  {formatSignedInt(xSlider)}
                </span>
              </div>

              <div className="flex items-center gap-2 h-11">
                <span className="w-11 text-[12px] font-medium text-[var(--jx-text-2)] whitespace-nowrap shrink-0">
                  Y axis
                </span>
                <RulerDial
                  min={-100}
                  max={100}
                  step={1}
                  value={ySlider}
                  defaultValue={0}
                  majorEvery={10}
                  pxPerUnit={5}
                  disabled={disabled}
                  ariaLabel="Y axis"
                  valueText={formatSignedInt(ySlider)}
                  onPreview={(v) => onPreviewLook?.(buildPatchLook({ dy: sliderValueToDy(v) }))}
                  onCommit={(v) => commitPatch({ dy: sliderValueToDy(v) })}
                  onCancel={(v) => restoreLook({ dy: sliderValueToDy(v) })}
                />
                <span className="w-11 text-right text-[13px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
                  {formatSignedInt(ySlider)}
                </span>
              </div>
            </>
          )}

          {basicTab === 'zoom' && (
            <div className="flex items-center gap-2.5 h-11">
              <RulerDial
                min={50}
                max={200}
                step={1}
                value={zoomPct}
                defaultValue={100}
                majorEvery={10}
                pxPerUnit={5}
                disabled={disabled}
                ariaLabel="Caption zoom"
                valueText={`${zoomPct}%`}
                onPreview={(v) => onPreviewLook?.(buildPatchLook({ zoom: percentToZoom(v) }))}
                onCommit={(v) => commitPatch({ zoom: percentToZoom(v) })}
                onCancel={(v) => restoreLook({ zoom: percentToZoom(v) })}
              />
              <span className="w-14 text-right text-[14px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
                {zoomPct}%
              </span>
            </div>
          )}

          {basicTab === 'rotate' && (
            <div className="flex items-center gap-2.5 h-11">
              <RulerDial
                min={CAPTION_ROTATE_MIN}
                max={CAPTION_ROTATE_MAX}
                step={1}
                value={rotate}
                defaultValue={0}
                majorEvery={10}
                pxPerUnit={4}
                disabled={disabled}
                ariaLabel="Caption rotation"
                valueText={`${rotate}°`}
                onPreview={(v) => onPreviewLook?.(buildPatchLook({ rotate: v }))}
                onCommit={(v) => commitPatch({ rotate: v })}
                onCancel={(v) => restoreLook({ rotate: v })}
              />
              <span className="w-14 text-right text-[14px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
                {rotate}°
              </span>
            </div>
          )}
        </div>

        {/* 3. Bottom bar (48px) replacing the caption toolbar */}
        <div
          className="border-t border-[var(--jx-border)] px-2 flex items-center justify-between gap-2 shrink-0"
          style={{
            minHeight: 'calc(48px + env(safe-area-inset-bottom))',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          <div className="flex-1 basis-0 min-w-0 flex items-center justify-start">
            <button
              type="button"
              disabled={disabled || !basicModified}
              onClick={() =>
                onApplyOps(
                  [{ op: 'set_look', reset: ['basic'] }],
                  'Reset caption position',
                  { showToast: false, coalesceKey: 'caption-look' }
                )
              }
              className="min-h-[44px] px-2.5 rounded-xl text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span>Reset</span>
            </button>
          </div>

          <span className="text-[13px] font-semibold text-[var(--jx-text)] whitespace-nowrap shrink-0">
            Basic
          </span>

          <div className="flex-1 basis-0 min-w-0 flex items-center justify-end">
            <button
              type="button"
              aria-label="Done adjusting captions"
              onClick={() => onCloseBasic?.()}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Check className="w-5 h-5" strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Caption settings"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-3.5 pt-1.5 pb-2.5 overflow-y-auto max-h-[224px] space-y-2"
    >
      {/* Consistent 36px panel header row */}
      <div className="h-9 flex items-center justify-between gap-2 min-w-0">
        <h3 className="text-[13px] font-semibold text-[var(--jx-text)] truncate">
          {TOOL_TITLES[tool]}
        </h3>
        <span className="text-[11px] text-[var(--jx-text-3)] whitespace-nowrap shrink-0">
          {tool === 'timing' ? 'Selected line' : 'All captions'}
        </span>
      </div>

      {showResetNotice && tool === 'timing' && (
        <p className="text-[11px] text-[var(--jx-text-3)] leading-snug">
          If you re-sync or regenerate the voice later, manual caption edits may reset.
        </p>
      )}

      {tool === 'style' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {presetChoices.map((preset) => {
              const selected = currentPresetKey === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', preset: preset.key }], 'Caption style', {
                      showToast: false,
                      coalesceKey: 'cap_style',
                    })
                  }
                  className={`min-h-[44px] px-4 rounded-xl border text-[13px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[var(--jx-border)]">
            <button
              type="button"
              disabled={disabled}
              aria-pressed={!spec.captions.phraseStyle}
              onClick={() =>
                onApplyOps([{ op: 'phrase_style', phraseStyle: null }], 'Caption phrase style', {
                  showToast: false,
                  coalesceKey: 'cap_phrase_style',
                })
              }
              className={`min-h-[44px] px-3 rounded-xl border text-[12px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                !spec.captions.phraseStyle
                  ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                  : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
              }`}
            >
              None
            </button>
            {CAPTION_PHRASE_STYLE_IDS.map((styleId) => {
              const selected = spec.captions.phraseStyle === styleId;
              return (
                <button
                  key={styleId}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps(
                      [{ op: 'phrase_style', phraseStyle: styleId }],
                      'Caption phrase style',
                      {
                        showToast: false,
                        coalesceKey: 'cap_phrase_style',
                      }
                    )
                  }
                  className={`min-h-[44px] px-3 rounded-xl border text-[12px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                  }`}
                >
                  {styleId}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tool === 'size' && (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-2">
            {CAPTION_SIZES.map((size: CaptionSize) => {
              const selected = currentStyle.size === size;
              return (
                <button
                  key={size}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', style: { size } }], 'Caption size', {
                      showToast: false,
                      coalesceKey: 'cap_size',
                    })
                  }
                  className={`min-h-[44px] rounded-xl border text-[13px] font-semibold disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                  }`}
                >
                  {size.toUpperCase()}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tool === 'colour' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            {CAPTION_COLORS.map((color: CaptionColor) => {
              const selected = currentStyle.color === color;
              const hex = CAPTION_COLOR_HEX[color];
              const isLight = LIGHT_SWATCHES.has(color);
              return (
                <button
                  key={color}
                  type="button"
                  disabled={disabled}
                  aria-label={COLOR_LABELS[color]}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', style: { color } }], 'Caption colour', {
                      showToast: false,
                      coalesceKey: 'cap_colour',
                    })
                  }
                  style={{}}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <span
                    style={{ backgroundColor: hex }}
                    className={`w-8 h-8 rounded-full border-2 flex items-center justify-center ${
                      selected ? 'border-[var(--jx-accent)]' : 'border-white/15'
                    }`}
                  >
                    {selected && (
                      <Check
                        className={`w-4 h-4 ${isLight ? 'text-[#0b0b10]' : 'text-white'}`}
                        strokeWidth={2.5}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tool === 'position' && (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-2">
            {CAPTION_POSITIONS.map((position: CaptionPosition) => {
              const selected = currentStyle.position === position;
              return (
                <button
                  key={position}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', style: { position } }], 'Caption position', {
                      showToast: false,
                      coalesceKey: 'cap_position',
                    })
                  }
                  className={`min-h-[60px] py-2 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1.5 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="relative w-5 h-8 rounded-[4px] border border-[var(--jx-border)] bg-[var(--jx-page)]"
                  >
                    <div
                      className={`absolute inset-x-1 h-1 rounded-full ${POSITION_BAR_TOP[position]} ${
                        selected ? 'bg-[var(--jx-accent)]' : 'bg-[var(--jx-text-3)]'
                      }`}
                    />
                  </div>
                  <span className="text-[11.5px] font-medium leading-none">
                    {POSITION_LABELS[position]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tool === 'outline' && (() => {
        const effectiveOutline: CaptionOutlineId =
          currentLook?.outline ??
          ((activeBox === 'light' || activeBox === 'yellow') && currentStyle.color === 'white'
            ? 'none'
            : 'normal');
        return (
          <div className="space-y-2">
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--jx-text-3)]">Outline</p>
              <div className="grid grid-cols-4 gap-2">
                {CAPTION_OUTLINES.map((outlineId: CaptionOutlineId) => {
                  const selected = effectiveOutline === outlineId;
                  return (
                    <button
                      key={outlineId}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() =>
                        onApplyOps(
                          [{ op: 'set_look', patch: { outline: outlineId } }],
                          'Caption outline',
                          { showToast: false, coalesceKey: 'caption-look' }
                        )
                      }
                      className={`min-h-[44px] rounded-xl border text-[12.5px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        selected
                          ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                      }`}
                    >
                      {OUTLINE_LABELS[outlineId]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--jx-text-3)]">Box</p>
              <div className="grid grid-cols-4 gap-2">
                {CAPTION_BOXES.map((boxId: CaptionBoxId) => {
                  const selected = activeBox === boxId;
                  const dotColor =
                    boxId === 'dark'
                      ? '#18181b'
                      : boxId === 'light'
                        ? '#ffffff'
                        : boxId === 'yellow'
                          ? '#fde047'
                          : null;
                  return (
                    <button
                      key={boxId}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() =>
                        onApplyOps(
                          [{ op: 'set_look', patch: { box: boxId } }],
                          'Caption box',
                          { showToast: false, coalesceKey: 'caption-look' }
                        )
                      }
                      className={`min-h-[44px] px-2 rounded-xl border text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        selected
                          ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                      }`}
                    >
                      {dotColor ? (
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: dotColor }}
                          className="w-3.5 h-3.5 rounded-full border border-[var(--jx-border)] shrink-0"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="w-3.5 h-3.5 rounded-full border border-dashed border-[var(--jx-text-3)] shrink-0"
                        />
                      )}
                      <span>{BOX_LABELS[boxId]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {tool === 'timing' && (
        <div className="space-y-2">
          {activeLine && bounds ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--jx-text-2)] min-w-[44px]">
                  Start
                </span>
                <div className="flex items-center gap-2">
                  <HoldStepButton
                    label="Move start earlier"
                    direction={-1}
                    disabled={disabled || activeLine.t0 <= bounds.minStart + 0.005}
                    onStep={stepStart}
                  />
                  <span className="min-w-[64px] text-center text-[14px] font-semibold text-[var(--jx-text)] font-mono tabular-nums">
                    {formatCaptionTime(activeLine.t0)}
                  </span>
                  <HoldStepButton
                    label="Move start later"
                    direction={1}
                    disabled={disabled || activeLine.t0 >= bounds.maxStart - 0.005}
                    onStep={stepStart}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--jx-text-2)] min-w-[44px]">
                  End
                </span>
                <div className="flex items-center gap-2">
                  <HoldStepButton
                    label="Move end earlier"
                    direction={-1}
                    disabled={disabled || activeLine.t1 <= bounds.minEnd + 0.005}
                    onStep={stepEnd}
                  />
                  <span className="min-w-[64px] text-center text-[14px] font-semibold text-[var(--jx-text)] font-mono tabular-nums">
                    {formatCaptionTime(activeLine.t1)}
                  </span>
                  <HoldStepButton
                    label="Move end later"
                    direction={1}
                    disabled={disabled || activeLine.t1 >= bounds.maxEnd - 0.005}
                    onStep={stepEnd}
                  />
                </div>
              </div>
            </>
          ) : (
            <p className="text-[12.5px] text-[var(--jx-text-3)] py-2">
              Add a caption line first to adjust timing.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
