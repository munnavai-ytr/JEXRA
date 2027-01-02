'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, RotateCcw } from 'lucide-react';
import type { CaptionLook } from '@/lib/engine';
import type { CaptionEditOp } from '@/lib/edit';
import type { ScriptId } from '@/lib/fonts/catalog';
import { detectTextDirection } from '@/lib/fonts/scripts';
import {
  CAPTION_ANIM_SPEED_DEFAULT,
  CAPTION_IN_ANIMS,
  CAPTION_IN_ANIM_LABELS,
  CAPTION_OUT_ANIMS,
  CAPTION_OUT_ANIM_LABELS,
  GLITCH_COPY_CYAN,
  GLITCH_COPY_MAGENTA,
  clampAnimSpeed,
  computeAnimClipRect,
  computeGraphemeReveal,
  computeInAnimWindow,
  computeOutAnimWindow,
  computeTypewriterClipRect,
  evalCaptionAnim,
  type CaptionAnimId,
  type CaptionOutAnimId,
} from '@/lib/render3d/captionAnims';
import { useCaptionStyleSheet } from './CaptionStyleSheet';
import { RulerDial } from './RulerDial';

type AnimTab = 'in' | 'out';

interface AnimationPanelProps {
  activeAnim: CaptionAnimId;
  activeAnimOut: CaptionOutAnimId;
  activeSpeed: number;
  currentLook?: CaptionLook;
  usedScripts: readonly ScriptId[];
  disabled?: boolean;
  isVideoPlaying?: boolean;
  onApplyOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string }
  ) => void;
  onPreviewLook?: (nextLook: CaptionLook) => void;
  onReplayCaption?: (phase: AnimTab) => void;
}

interface TileCanvasRecord {
  key: string;
  phase: AnimTab;
  id: CaptionAnimId | CaptionOutAnimId;
  canvas: HTMLCanvasElement;
  button: HTMLButtonElement;
}

const LOOP_INTERVAL_MS = 50; // ~20 fps
const TILE_BASE_ANIM_MS = 900;
const TILE_HOLD_MS = 600;
const TILE_BLANK_MS = 150;
const MAX_TILE_DPR = 1.5;

const SPEED_SLIDER_MIN = 10; // 0.50x
const SPEED_SLIDER_MAX = 40; // 2.00x
const SPEED_SLIDER_DEFAULT = 20; // 1.00x

function speedToDialValue(speed: number): number {
  const clamped = Math.max(0.5, Math.min(2, Number.isFinite(speed) ? speed : 1));
  return Math.round(clamped * 20);
}

function dialValueToSpeed(val: number): number {
  return Math.round(Math.max(SPEED_SLIDER_MIN, Math.min(SPEED_SLIDER_MAX, val)) * 5) / 100;
}

function formatSpeed(speed: number): string {
  const rounded = Math.round(speed * 100) / 100;
  if (Number.isInteger(rounded)) return `${rounded}x`;
  return `${rounded.toFixed(2).replace(/0$/, '')}x`;
}

export function getAnimationSampleText(usedScripts: readonly ScriptId[]): string {
  if (usedScripts.includes('bengali')) return 'কখগ১২৩';
  if (usedScripts.includes('arabic')) return 'أبج١٢٣';
  return 'ABC123';
}

export function getTileCycleDurationMs(speed: number): {
  animDurationMs: number;
  holdMs: number;
  blankMs: number;
  cycleMs: number;
} {
  const s = clampAnimSpeed(speed);
  const animDurationMs = TILE_BASE_ANIM_MS / s;
  const holdMs = TILE_HOLD_MS;
  const blankMs = TILE_BLANK_MS;
  return {
    animDurationMs,
    holdMs,
    blankMs,
    cycleMs: animDurationMs + holdMs + blankMs,
  };
}

export function resolveTileFrame(
  phase: AnimTab,
  elapsedMs: number,
  id: CaptionAnimId | CaptionOutAnimId,
  speed: number
): { blank: boolean; progress: number } {
  if (id === 'none') {
    return { blank: false, progress: phase === 'in' ? 1 : 0 };
  }
  const { animDurationMs, holdMs, cycleMs } = getTileCycleDurationMs(speed);
  const t = ((elapsedMs % cycleMs) + cycleMs) % cycleMs;

  if (phase === 'in') {
    if (t < animDurationMs) {
      const u = Math.max(0, Math.min(1, t / animDurationMs));
      const win = computeInAnimWindow(id as CaptionAnimId, speed);
      return { blank: false, progress: u * win };
    }
    if (t < animDurationMs + holdMs) {
      return { blank: false, progress: 1 };
    }
    return { blank: true, progress: 1 };
  }

  // Out animation: hold 600ms -> animate 900/speed ms -> blank 150ms -> repeat
  if (t < holdMs) {
    return { blank: false, progress: 0 };
  }
  if (t < holdMs + animDurationMs) {
    const u = Math.max(0, Math.min(1, (t - holdMs) / animDurationMs));
    const win = computeOutAnimWindow(id as CaptionOutAnimId, speed);
    return { blank: false, progress: 1 - win + u * win };
  }
  return { blank: true, progress: 1 };
}

function drawTileCanvas(
  canvas: HTMLCanvasElement,
  phase: AnimTab,
  id: CaptionAnimId | CaptionOutAnimId,
  speed: number,
  sampleText: string,
  progress: number,
  blank: boolean,
  direction: 'ltr' | 'rtl'
): void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || 72));
  const cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || 72));
  const dpr = Math.min(
    MAX_TILE_DPR,
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );
  const pxW = Math.max(1, Math.round(cssW * dpr));
  const pxH = Math.max(1, Math.round(cssH * dpr));

  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  if (blank) return;

  const baseFontPx = 18;
  const maxTextW = Math.max(12, cssW - 10);
  const fontStack = '"Noto Sans Bengali","Hind Siliguri","Noto Sans",system-ui,sans-serif';
  ctx.font = `700 ${baseFontPx}px ${fontStack}`;
  const measured = ctx.measureText(sampleText).width;
  const fitScale = measured > maxTextW && measured > 0 ? maxTextW / measured : 1;
  const finalFontPx = Math.max(10, baseFontPx * fitScale);
  ctx.font = `700 ${finalFontPx}px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = direction;

  const animTransform = evalCaptionAnim({
    anim: phase === 'in' ? (id as CaptionAnimId) : 'none',
    animOut: phase === 'out' ? (id as CaptionOutAnimId) : 'none',
    speed,
    progress,
  });

  const cx = cssW * 0.5;
  const cy = cssH * 0.5;

  // Clip strictly inside the tile
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cssW, cssH);
  ctx.clip();

  ctx.translate(cx, cy);
  if (animTransform.rotationRad !== 0) {
    ctx.rotate(animTransform.rotationRad);
  }
  ctx.scale(
    animTransform.scale * animTransform.scaleX,
    animTransform.scale * animTransform.scaleY
  );

  if (animTransform.clipMode !== 'none' && animTransform.clipProgress < 1) {
    if (animTransform.clipProgress <= 0) {
      ctx.restore();
      return;
    }
    const fullW = ctx.measureText(sampleText).width;
    const textH = finalFontPx * 1.4;
    const clipRect = computeAnimClipRect({
      x: -fullW * 0.5,
      y: -textH * 0.5,
      width: fullW,
      height: textH,
      clipProgress: animTransform.clipProgress,
      clipMode: animTransform.clipMode,
      direction,
      pad: 3,
    });
    ctx.beginPath();
    ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
    ctx.clip();
  }

  // Tile previews only: 2x offset multiplier makes motion clearly readable inside small tiles
  const tileOffsetX = animTransform.offsetX * 2;
  const tileOffsetY = animTransform.offsetY * 2;
  if (tileOffsetX !== 0 || tileOffsetY !== 0) {
    ctx.translate(tileOffsetX * finalFontPx, tileOffsetY * finalFontPx);
  }
  if (animTransform.alpha !== 1) {
    ctx.globalAlpha = Math.max(0, Math.min(1, animTransform.alpha));
  }

  const drawTileText = () => {
    const glitchDx = animTransform.glitchOffsetX * finalFontPx;
    if (glitchDx > 0 && animTransform.glitchAlpha > 0) {
      const currentAlpha = ctx.globalAlpha;
      ctx.save();
      ctx.globalAlpha = currentAlpha * animTransform.glitchAlpha;
      ctx.fillStyle = GLITCH_COPY_CYAN;
      ctx.fillText(sampleText, -glitchDx, 0);
      ctx.fillStyle = GLITCH_COPY_MAGENTA;
      ctx.fillText(sampleText, glitchDx, 0);
      ctx.restore();
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillText(sampleText, 0, 0);
  };

  if (animTransform.reveal < 1) {
    const revealInfo = computeGraphemeReveal(sampleText, animTransform.reveal);
    if (revealInfo.visibleCount > 0) {
      const fullW = ctx.measureText(sampleText).width;
      const prefixW =
        revealInfo.visibleCount >= revealInfo.total
          ? fullW
          : ctx.measureText(revealInfo.revealedPrefix).width;
      const clipRect = computeTypewriterClipRect({
        fullW,
        prefixW,
        visibleCount: revealInfo.visibleCount,
        total: revealInfo.total,
        textH: finalFontPx * 1.2,
        fontPx: finalFontPx,
        lineWidth: 1,
        direction,
      });
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
      ctx.clip();
      drawTileText();
      ctx.restore();
    }
  } else {
    drawTileText();
  }

  ctx.restore();
}

export function AnimationPanel({
  activeAnim,
  activeAnimOut,
  activeSpeed,
  currentLook,
  usedScripts,
  disabled = false,
  isVideoPlaying = false,
  onApplyOps,
  onPreviewLook,
  onReplayCaption,
}: AnimationPanelProps) {
  const {
    scrollRoot,
    snap,
    isDragging: isSheetDragging,
    reducedMotion: reducedGfx,
    setSubHeaderEl,
    setScrollEl,
    setFooterEl,
  } = useCaptionStyleSheet();

  const [tab, setTab] = useState<AnimTab>('in');
  const [docHidden, setDocHidden] = useState<boolean>(
    () => (typeof document !== 'undefined' ? document.hidden : false)
  );
  const [oneShotKey, setOneShotKey] = useState<string | null>(null);

  const tilesRef = useRef<Map<string, TileCanvasRecord>>(new Map());
  const visibleKeysRef = useRef<Set<string>>(new Set());
  const oneShotStateRef = useRef<{ key: string; startMs: number | null } | null>(null);
  const startMsRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number>(0);

  const fixedSample = useMemo(() => getAnimationSampleText(usedScripts), [usedScripts]);
  const sampleDirection = useMemo(() => detectTextDirection(fixedSample), [fixedSample]);
  const speedRef = useRef<number>(activeSpeed);
  useEffect(() => {
    speedRef.current = activeSpeed;
  }, [activeSpeed]);

  // Listen to document visibility changes so previews pause when backgrounded.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setDocHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const drawRestingFrame = useCallback(
    (record: TileCanvasRecord) => {
      const restingProgress = record.phase === 'in' ? 1 : 0;
      drawTileCanvas(
        record.canvas,
        record.phase,
        record.id,
        speedRef.current,
        fixedSample,
        restingProgress,
        false,
        sampleDirection
      );
    },
    [fixedSample, sampleDirection]
  );

  // Observe visible tiles inside the scroll container (updates on tab or snap changes too).
  useEffect(() => {
    const records = Array.from(tilesRef.current.values());
    if (records.length === 0) return;

    for (const rec of records) {
      drawRestingFrame(rec);
    }

    if (typeof IntersectionObserver === 'undefined') {
      visibleKeysRef.current = new Set(records.map((r) => r.key));
      return;
    }

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.animKey;
          if (!key) continue;
          if (entry.isIntersecting) {
            visible.add(key);
          } else {
            visible.delete(key);
          }
        }
        visibleKeysRef.current = visible;
      },
      {
        root: scrollRoot,
        rootMargin: '12px 0px',
        threshold: 0.01,
      }
    );

    for (const rec of records) {
      observer.observe(rec.button);
    }

    return () => {
      observer.disconnect();
      visibleKeysRef.current.clear();
    };
  }, [tab, snap, scrollRoot, drawRestingFrame]);

  // Single shared requestAnimationFrame loop (~20 fps) for visible tiles; pauses when
  // page hidden, main video playing, sheet dragging, or reduced motion / low-end active.
  useEffect(() => {
    if (docHidden || isVideoPlaying || isSheetDragging) return;

    const activeOneShot = oneShotKey;
    if (reducedGfx && !activeOneShot) {
      for (const rec of tilesRef.current.values()) {
        drawRestingFrame(rec);
      }
      return;
    }

    let rafId = 0;
    let cancelled = false;
    startMsRef.current = null;
    lastFrameMsRef.current = 0;

    const tick = (now: number) => {
      if (cancelled) return;

      if (startMsRef.current === null) {
        startMsRef.current = now;
      }

      if (lastFrameMsRef.current === 0 || now - lastFrameMsRef.current >= LOOP_INTERVAL_MS) {
        lastFrameMsRef.current = now;

        if (reducedGfx && activeOneShot) {
          const state = oneShotStateRef.current;
          const rec = tilesRef.current.get(activeOneShot);
          if (!state || state.key !== activeOneShot || !rec) {
            setOneShotKey(null);
            return;
          }
          if (state.startMs === null) state.startMs = now;
          const elapsed = now - state.startMs;
          const { animDurationMs, holdMs } = getTileCycleDurationMs(speedRef.current);
          const oneShotMs = animDurationMs + holdMs;
          if (elapsed >= oneShotMs) {
            drawRestingFrame(rec);
            oneShotStateRef.current = null;
            setOneShotKey(null);
            return;
          }
          const frame = resolveTileFrame(rec.phase, elapsed, rec.id, speedRef.current);
          drawTileCanvas(
            rec.canvas,
            rec.phase,
            rec.id,
            speedRef.current,
            fixedSample,
            frame.progress,
            frame.blank,
            sampleDirection
          );
        } else {
          const elapsed = now - startMsRef.current;
          const visible = visibleKeysRef.current;
          for (const rec of tilesRef.current.values()) {
            if (!visible.has(rec.key)) continue;
            const frame = resolveTileFrame(rec.phase, elapsed, rec.id, speedRef.current);
            drawTileCanvas(
              rec.canvas,
              rec.phase,
              rec.id,
              speedRef.current,
              fixedSample,
              frame.progress,
              frame.blank,
              sampleDirection
            );
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    tab,
    docHidden,
    isVideoPlaying,
    isSheetDragging,
    reducedGfx,
    oneShotKey,
    fixedSample,
    sampleDirection,
    drawRestingFrame,
  ]);

  // Redraw resting frames immediately when speed changes while paused/reduced.
  useEffect(() => {
    if (reducedGfx && !oneShotKey) {
      for (const rec of tilesRef.current.values()) {
        drawRestingFrame(rec);
      }
    }
  }, [activeSpeed, reducedGfx, oneShotKey, drawRestingFrame]);

  const registerTile = useCallback(
    (
      key: string,
      phase: AnimTab,
      id: CaptionAnimId | CaptionOutAnimId,
      button: HTMLButtonElement | null,
      canvas: HTMLCanvasElement | null
    ) => {
      if (id !== 'none' && button && canvas) {
        tilesRef.current.set(key, { key, phase, id, button, canvas });
      } else {
        tilesRef.current.delete(key);
        visibleKeysRef.current.delete(key);
      }
    },
    []
  );

  const items = useMemo(() => {
    if (tab === 'in') {
      return CAPTION_IN_ANIMS.map((id) => ({
        id,
        label: CAPTION_IN_ANIM_LABELS[id],
        selected: activeAnim === id,
      }));
    }
    return CAPTION_OUT_ANIMS.map((id) => ({
      id,
      label: CAPTION_OUT_ANIM_LABELS[id],
      selected: activeAnimOut === id,
    }));
  }, [tab, activeAnim, activeAnimOut]);

  const canReset =
    activeAnim !== 'pop' ||
    activeAnimOut !== 'none' ||
    Math.abs(activeSpeed - CAPTION_ANIM_SPEED_DEFAULT) >= 0.005;

  const showSpeedRuler = activeAnim !== 'none' || activeAnimOut !== 'none';
  const speedDialValue = speedToDialValue(activeSpeed);

  const buildLookWithSpeed = (nextSpeed: number): CaptionLook => ({
    ...(currentLook ?? {}),
    animSpeed: nextSpeed,
  });

  const handleTileTap = (id: CaptionAnimId | CaptionOutAnimId) => {
    if (disabled) return;
    const key = `${tab}:${id}`;

    if (tab === 'in') {
      onApplyOps(
        [{ op: 'set_look', patch: { anim: id as CaptionAnimId } }],
        'Caption animation',
        { showToast: false, coalesceKey: 'caption-look' }
      );
    } else {
      onApplyOps(
        [{ op: 'set_look', patch: { animOut: id as CaptionOutAnimId } }],
        'Caption out animation',
        { showToast: false, coalesceKey: 'caption-look' }
      );
    }

    if (reducedGfx && id !== 'none') {
      oneShotStateRef.current = { key, startMs: null };
      setOneShotKey(key);
    }

    onReplayCaption?.(tab);
  };

  return (
    <div
      role="tabpanel"
      aria-label="Caption animations"
      className="flex-1 min-h-0 flex flex-col relative"
    >
      {/* Sub-header: In / Out tabs on left, Reset icon button on right */}
      <div
        ref={setSubHeaderEl}
        className="h-11 px-3 flex items-center justify-between gap-2 shrink-0"
      >
        <div role="tablist" aria-label="Animation phase" className="flex items-center gap-5">
          {(
            [
              { id: 'in', label: 'In' },
              { id: 'out', label: 'Out' },
            ] as const
          ).map((item) => {
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                disabled={disabled}
                onClick={() => {
                  setOneShotKey(null);
                  oneShotStateRef.current = null;
                  setTab(item.id);
                }}
                className={`min-h-[44px] px-1.5 text-[13px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  selected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-label="Reset animation"
          disabled={disabled || !canReset}
          onClick={() => {
            setOneShotKey(null);
            oneShotStateRef.current = null;
            onApplyOps(
              [{ op: 'set_look', reset: ['anim'] }],
              'Reset caption animation',
              { showToast: false, coalesceKey: 'caption-look' }
            );
          }}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text-2)] flex items-center justify-center shrink-0 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={2} />
        </button>
      </div>

      {/* Scrollable 4-column grid of square tiles */}
      <div
        ref={setScrollEl}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pt-1.5 pb-4"
        style={
          showSpeedRuler
            ? undefined
            : { paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }
        }
      >
        <div className="grid grid-cols-4 gap-2">
          {items.map((item) => {
            const tileKey = `${tab}:${item.id}`;
            return (
              <TileButton
                key={tileKey}
                tileKey={tileKey}
                phase={tab}
                id={item.id}
                label={item.label}
                selected={item.selected}
                disabled={disabled}
                onRegister={registerTile}
                onTap={() => handleTileTap(item.id)}
              />
            );
          })}
        </div>
      </div>

      {/* Footer Speed ruler (only shown when selected In or Out animation is not None) */}
      {showSpeedRuler && (
        <div
          ref={setFooterEl}
          className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-3 flex items-center gap-2.5 will-change-transform"
          style={{
            minHeight: 'calc(48px + env(safe-area-inset-bottom))',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          <span className="w-11 shrink-0 text-[12px] font-medium text-[var(--jx-text-2)] whitespace-nowrap">
            Speed
          </span>
          <div className="flex-1 min-w-0">
            <RulerDial
              ariaLabel="Animation speed"
              value={speedDialValue}
              min={SPEED_SLIDER_MIN}
              max={SPEED_SLIDER_MAX}
              step={1}
              defaultValue={SPEED_SLIDER_DEFAULT}
              majorEvery={5}
              pxPerUnit={12}
              snapRadius={1}
              disabled={disabled}
              valueText={formatSpeed(activeSpeed)}
              onPreview={(v) => {
                onPreviewLook?.(buildLookWithSpeed(dialValueToSpeed(v)));
              }}
              onCommit={(v) => {
                const nextSpeed = dialValueToSpeed(v);
                onApplyOps(
                  [{ op: 'set_look', patch: { animSpeed: nextSpeed } }],
                  'Caption animation speed',
                  { showToast: false, coalesceKey: 'caption-look' }
                );
              }}
              onCancel={(restoreValue) => {
                onPreviewLook?.(buildLookWithSpeed(dialValueToSpeed(restoreValue)));
              }}
            />
          </div>
          <span className="w-11 shrink-0 text-right text-[12px] font-mono tabular-nums text-[var(--jx-text)] whitespace-nowrap">
            {formatSpeed(activeSpeed)}
          </span>
        </div>
      )}
    </div>
  );
}

interface TileButtonProps {
  tileKey: string;
  phase: AnimTab;
  id: CaptionAnimId | CaptionOutAnimId;
  label: string;
  selected: boolean;
  disabled: boolean;
  onRegister: (
    key: string,
    phase: AnimTab,
    id: CaptionAnimId | CaptionOutAnimId,
    button: HTMLButtonElement | null,
    canvas: HTMLCanvasElement | null
  ) => void;
  onTap: () => void;
}

function TileButton({
  tileKey,
  phase,
  id,
  label,
  selected,
  disabled,
  onRegister,
  onTap,
}: TileButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const btn = buttonRef.current;
    const cvs = canvasRef.current;
    onRegister(tileKey, phase, id, btn, cvs);
    return () => {
      onRegister(tileKey, phase, id, null, null);
    };
  }, [tileKey, phase, id, onRegister]);

  const isNone = id === 'none';

  return (
    <button
      ref={buttonRef}
      type="button"
      data-anim-key={tileKey}
      disabled={disabled}
      aria-pressed={selected}
      onClick={onTap}
      className="flex flex-col items-center gap-1 text-center disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-[8px]"
    >
      <span
        className={`w-full aspect-square rounded-[8px] border-2 bg-[var(--jx-surface-2)] flex items-center justify-center overflow-hidden ${
          selected ? 'border-[var(--jx-accent)]' : 'border-transparent'
        }`}
      >
        {isNone ? (
          <Ban
            className={`w-5 h-5 ${selected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'}`}
            strokeWidth={1.75}
          />
        ) : (
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="w-full h-full block"
          />
        )}
      </span>
      <span
        className={`w-full text-[11px] leading-tight truncate ${
          selected ? 'font-semibold text-[var(--jx-text)]' : 'font-medium text-[var(--jx-text-2)]'
        }`}
      >
        {label}
      </span>
    </button>
  );
}
