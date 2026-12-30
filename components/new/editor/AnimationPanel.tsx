'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import type { CaptionLook } from '@/lib/engine';
import type { CaptionEditOp } from '@/lib/edit';
import {
  CAPTION_ANIM_SPEED_DEFAULT,
  CAPTION_IN_ANIMS,
  CAPTION_IN_ANIM_LABELS,
  CAPTION_OUT_ANIMS,
  CAPTION_OUT_ANIM_LABELS,
  computeGraphemeReveal,
  computeTypewriterClipRect,
  evalCaptionAnim,
  type CaptionAnimId,
  type CaptionOutAnimId,
} from '@/lib/render3d/captionAnims';
import { detectTextDirection } from '@/lib/fonts/scripts';
import { RulerDial } from './RulerDial';

type AnimTab = 'in' | 'out';

interface AnimationPanelProps {
  activeAnim: CaptionAnimId;
  activeAnimOut: CaptionOutAnimId;
  activeSpeed: number;
  currentLook?: CaptionLook;
  sampleText: string;
  disabled?: boolean;
  isVideoPlaying?: boolean;
  onApplyOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string }
  ) => void;
  onPreviewLook?: (nextLook: CaptionLook) => void;
  onReplayCaption?: (phase: AnimTab) => void;
  onClose: () => void;
}

interface TileCanvasRecord {
  key: string;
  phase: AnimTab;
  id: CaptionAnimId | CaptionOutAnimId;
  canvas: HTMLCanvasElement;
  button: HTMLButtonElement;
}

const LOOP_INTERVAL_MS = 50; // ~20 fps
const TILE_CYCLE_MS = 1400;
const TILE_HOLD_RATIO = 0.25;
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

function readReducedMotionOrSafeGfx(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const html = document.documentElement;
  if (
    html.getAttribute('data-gfx') === 'safe' ||
    html.classList.contains('low-end-mode') ||
    document.body?.classList.contains('low-end-mode')
  ) {
    return true;
  }
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

function sanitizeSampleText(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  return cleaned || 'Text';
}

function resolveTileProgress(phase: AnimTab, cycleRatio: number): number {
  if (phase === 'in') {
    const activePortion = 1 - TILE_HOLD_RATIO;
    if (cycleRatio >= activePortion) return 1;
    return Math.max(0, Math.min(1, cycleRatio / activePortion));
  }
  // Out tile starts settled so user sees the word before it exits
  const holdPortion = TILE_HOLD_RATIO;
  if (cycleRatio <= holdPortion) return 0;
  return Math.max(0, Math.min(1, (cycleRatio - holdPortion) / (1 - holdPortion)));
}

function drawTileCanvas(
  canvas: HTMLCanvasElement,
  phase: AnimTab,
  id: CaptionAnimId | CaptionOutAnimId,
  speed: number,
  sampleText: string,
  progress: number,
  direction: 'ltr' | 'rtl',
  accentText: string,
  mutedText: string
): void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || 64));
  const cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || 32));
  const dpr = Math.min(MAX_TILE_DPR, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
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

  const fontPx = Math.max(11, Math.min(15, Math.round(cssH * 0.44)));
  const maxTextW = Math.max(12, cssW - 10);
  ctx.font = `700 ${fontPx}px "Noto Sans Bengali","Hind Siliguri","Noto Sans",system-ui,sans-serif`;
  const measured = ctx.measureText(sampleText).width;
  const fitScale = measured > maxTextW && measured > 0 ? maxTextW / measured : 1;
  const finalFontPx = Math.max(9, fontPx * fitScale);
  ctx.font = `700 ${finalFontPx}px "Noto Sans Bengali","Hind Siliguri","Noto Sans",system-ui,sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = direction;

  const isNone = id === 'none';
  const animTransform = evalCaptionAnim({
    anim: phase === 'in' ? (id as CaptionAnimId) : 'none',
    animOut: phase === 'out' ? (id as CaptionOutAnimId) : 'none',
    speed,
    progress: isNone ? 0.5 : progress,
  });

  const cx = cssW * 0.5;
  const cy = cssH * 0.5;

  ctx.save();
  ctx.translate(cx, cy);
  if (animTransform.rotationRad !== 0) {
    ctx.rotate(animTransform.rotationRad);
  }
  ctx.scale(animTransform.scale, animTransform.scale);
  if (animTransform.offsetX !== 0 || animTransform.offsetY !== 0) {
    ctx.translate(animTransform.offsetX * finalFontPx, animTransform.offsetY * finalFontPx);
  }
  if (animTransform.alpha !== 1) {
    ctx.globalAlpha = Math.max(0, Math.min(1, animTransform.alpha));
  }

  ctx.fillStyle = isNone ? mutedText : accentText;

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
      ctx.fillText(sampleText, 0, 0);
      ctx.restore();
    }
  } else {
    ctx.fillText(sampleText, 0, 0);
  }

  ctx.restore();
}

export function AnimationPanel({
  activeAnim,
  activeAnimOut,
  activeSpeed,
  currentLook,
  sampleText,
  disabled = false,
  isVideoPlaying = false,
  onApplyOps,
  onPreviewLook,
  onReplayCaption,
  onClose,
}: AnimationPanelProps) {
  const [tab, setTab] = useState<AnimTab>('in');
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const [docHidden, setDocHidden] = useState<boolean>(
    () => (typeof document !== 'undefined' ? document.hidden : false)
  );
  const [reducedGfx, setReducedGfx] = useState<boolean>(() => readReducedMotionOrSafeGfx());
  const [oneShotKey, setOneShotKey] = useState<string | null>(null);

  const tilesRef = useRef<Map<string, TileCanvasRecord>>(new Map());
  const visibleKeysRef = useRef<Set<string>>(new Set());
  const oneShotStateRef = useRef<{ key: string; startMs: number | null } | null>(null);
  const startMsRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number>(0);

  const cleanSample = useMemo(() => sanitizeSampleText(sampleText), [sampleText]);
  const sampleDirection = useMemo(() => detectTextDirection(cleanSample), [cleanSample]);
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

  // Track reduced-motion media query and safe-gfx attribute changes.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const sync = () => setReducedGfx(readReducedMotionOrSafeGfx());
    sync();

    let mq: MediaQueryList | null = null;
    try {
      mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      mq.addEventListener?.('change', sync);
    } catch {
      mq = null;
    }

    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(sync)
        : null;
    mo?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-gfx', 'class'],
    });

    return () => {
      mq?.removeEventListener?.('change', sync);
      mo?.disconnect();
    };
  }, []);

  const drawRestingFrame = useCallback(
    (record: TileCanvasRecord) => {
      const restingProgress = record.phase === 'in' ? 1 : 0.2;
      drawTileCanvas(
        record.canvas,
        record.phase,
        record.id,
        speedRef.current,
        cleanSample,
        restingProgress,
        sampleDirection,
        '#f4f4f5',
        '#71717a'
      );
    },
    [cleanSample, sampleDirection]
  );

  // Observe visible tiles inside the scroll container.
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
  }, [tab, scrollRoot, drawRestingFrame]);

  // Single shared requestAnimationFrame loop (~20 fps) for all visible tiles.
  useEffect(() => {
    if (docHidden || isVideoPlaying) return;

    const activeOneShot = oneShotKey;
    if (reducedGfx && !activeOneShot) {
      // Static mode: ensure every registered tile shows its crisp resting frame.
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
          if (elapsed >= TILE_CYCLE_MS) {
            drawRestingFrame(rec);
            oneShotStateRef.current = null;
            setOneShotKey(null);
            return;
          }
          const ratio = elapsed / TILE_CYCLE_MS;
          const p = resolveTileProgress(rec.phase, ratio);
          drawTileCanvas(
            rec.canvas,
            rec.phase,
            rec.id,
            speedRef.current,
            cleanSample,
            p,
            sampleDirection,
            '#f4f4f5',
            '#71717a'
          );
        } else {
          const cycleRatio = ((now - startMsRef.current) % TILE_CYCLE_MS) / TILE_CYCLE_MS;
          const visible = visibleKeysRef.current;
          for (const rec of tilesRef.current.values()) {
            if (!visible.has(rec.key)) continue;
            const p = rec.id === 'none' ? 0.5 : resolveTileProgress(rec.phase, cycleRatio);
            drawTileCanvas(
              rec.canvas,
              rec.phase,
              rec.id,
              speedRef.current,
              cleanSample,
              p,
              sampleDirection,
              '#f4f4f5',
              '#71717a'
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
  }, [tab, docHidden, isVideoPlaying, reducedGfx, oneShotKey, cleanSample, sampleDirection, drawRestingFrame]);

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
      if (button && canvas) {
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

    if (reducedGfx) {
      oneShotStateRef.current = { key, startMs: null };
      setOneShotKey(key);
    }

    onReplayCaption?.(tab);
  };

  return (
    <div
      role="region"
      aria-label="Caption animation picker"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
    >
      {/* 1. Text tabs (no underline, matches Basic and Font) */}
      <div
        role="tablist"
        aria-label="Animation phase"
        className="h-11 px-4 flex items-center justify-center gap-8 shrink-0"
      >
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
              className={`min-h-[44px] px-3 text-[13px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                selected ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 2. Fixed-height scrollable 4-column tile grid */}
      <div
        ref={setScrollRoot}
        className="h-[86px] shrink-0 overflow-y-auto px-3 pb-1"
      >
        <div className="grid grid-cols-4 gap-1.5">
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

      {/* 3. Speed ruler (0.5x to 2x, default 1x) */}
      <div className="h-11 px-3 flex items-center gap-2.5 shrink-0 border-t border-[var(--jx-border)]">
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

      {/* 4. Bottom bar (48px + safe-area) replacing the caption toolbar */}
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
            className="min-h-[44px] px-2.5 rounded-xl text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
            <span>Reset</span>
          </button>
        </div>

        <span className="text-[13px] font-semibold text-[var(--jx-text)] whitespace-nowrap shrink-0">
          Animation
        </span>

        <div className="flex-1 basis-0 min-w-0 flex items-center justify-end">
          <button
            type="button"
            aria-label="Done choosing animation"
            onClick={onClose}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Check className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>
      </div>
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

  return (
    <button
      ref={buttonRef}
      type="button"
      data-anim-key={tileKey}
      disabled={disabled}
      aria-pressed={selected}
      onClick={onTap}
      className="min-h-[60px] flex flex-col items-center gap-1 text-center disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-xl"
    >
      <span
        className={`w-full h-[42px] rounded-lg border bg-[var(--jx-surface-2)] flex items-center justify-center overflow-hidden ${
          selected ? 'border-[var(--jx-accent)]' : 'border-[var(--jx-border)]'
        }`}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="w-full h-full block"
        />
      </span>
      <span
        className={`w-full text-[10.5px] leading-tight truncate ${
          selected ? 'font-semibold text-[var(--jx-text)]' : 'font-medium text-[var(--jx-text-2)]'
        }`}
      >
        {label}
      </span>
    </button>
  );
}
