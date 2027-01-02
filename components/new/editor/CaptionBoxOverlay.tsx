'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Pencil, RotateCcw, Scaling } from 'lucide-react';
import type { CaptionLook, VideoSpec } from '@/lib/engine';
import { ensureFontLoaded } from '@/lib/fonts/store';
import {
  clearPhraseLayoutCache,
  collectRequiredCaptionFontLoads,
  computeCaptionBoundsForSpec,
  ensureCaptionFontsLoaded,
} from '@/lib/render3d';
import {
  computeCaptionOverlayButtonPositions,
  moveCaptionLookByDeltaPx,
  transformCaptionLookFromCornerHandle,
} from '@/lib/edit';

interface CaptionBoxOverlayProps {
  spec: VideoSpec;
  timeSec: number;
  language?: string;
  disabled?: boolean;
  onPreviewLook: (nextLook: CaptionLook) => void;
  onCommitLook: (nextLook: CaptionLook) => void;
  onResetBasic: () => void;
  onOpenEdit: () => void;
}

type DragState =
  | {
      mode: 'move';
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startDx: number;
      startDy: number;
      baseLook: CaptionLook;
      stageW: number;
      stageH: number;
      baseYRatio: number;
    }
  | {
      mode: 'transform';
      pointerId: number;
      centerClientX: number;
      centerClientY: number;
      startClientX: number;
      startClientY: number;
      startZoom: number;
      startRotate: number;
      baseLook: CaptionLook;
    };

let sharedMeasureCtx: CanvasRenderingContext2D | null = null;

function getSharedMeasureCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!sharedMeasureCtx) {
    const canvas = document.createElement('canvas');
    sharedMeasureCtx = canvas.getContext('2d');
  }
  return sharedMeasureCtx;
}

export function CaptionBoxOverlay({
  spec,
  timeSec,
  language,
  disabled = false,
  onPreviewLook,
  onCommitLook,
  onResetBasic,
  onOpenEdit,
}: CaptionBoxOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const latestDraftRef = useRef<CaptionLook | null>(null);
  const rafRef = useRef<number | null>(null);
  const onPreviewRef = useRef(onPreviewLook);

  useEffect(() => {
    onPreviewRef.current = onPreviewLook;
  }, [onPreviewLook]);

  const [dragLook, setDragLook] = useState<CaptionLook | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [fontRevision, setFontRevision] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const bounds = el.getBoundingClientRect();
      if (bounds.width > 0 && bounds.height > 0) {
        setStageSize((prev) =>
          prev.w === bounds.width && prev.h === bounds.height
            ? prev
            : { w: bounds.width, h: bounds.height }
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const shownLook = dragLook ?? spec.captions.look;
  const shownSpec = useMemo<VideoSpec>(
    () =>
      shownLook === spec.captions.look
        ? spec
        : {
            ...spec,
            captions: {
              ...spec.captions,
              look: shownLook,
            },
          },
    [spec, shownLook]
  );

  // Preload required caption fonts and re-measure once registered fonts finish loading
  const captionFont = shownLook?.font;
  const captionFontLoads = useMemo(
    () =>
      collectRequiredCaptionFontLoads(
        {
          phraseStyle: spec.captions.phraseStyle,
          look: captionFont ? { font: captionFont } : undefined,
          words: spec.captions.words,
        },
        language
      ),
    [spec.captions.phraseStyle, captionFont, spec.captions.words, language]
  );

  useEffect(() => {
    let active = true;
    const run = async () => {
      for (const req of captionFontLoads) {
        if (!active) return;
        const lookObj = req.fontId ? { font: req.fontId } : undefined;
        await ensureFontLoaded(req.fontId, req.text, {
          projectLanguage: language,
        });
        await ensureCaptionFontsLoaded(
          lookObj,
          typeof document !== 'undefined' ? document.fonts : undefined,
          req.text,
          language,
          req.phraseStyle
        );
      }
      if (!active) return;
      clearPhraseLayoutCache();
      setFontRevision((v) => v + 1);
    };
    void run();
    return () => {
      active = false;
    };
  }, [captionFontLoads, language]);

  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts?.addEventListener) return;
    const handleFontsLoaded = () => {
      clearPhraseLayoutCache();
      setFontRevision((v) => v + 1);
    };
    document.fonts.addEventListener('loadingdone', handleFontsLoaded);
    return () => {
      document.fonts?.removeEventListener?.('loadingdone', handleFontsLoaded);
    };
  }, []);

  const scheduleDraft = useCallback((nextLook: CaptionLook) => {
    latestDraftRef.current = nextLook;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      if (latestDraftRef.current) {
        setDragLook(latestDraftRef.current);
        onPreviewRef.current(latestDraftRef.current);
      }
    });
  }, []);

  const clearRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const capturePointer = (target: EventTarget & HTMLElement, pointerId: number) => {
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
  };

  const releasePointer = (target: EventTarget & HTMLElement, pointerId: number) => {
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      // Ignore release errors
    }
  };

  const bounds = useMemo(() => {
    void fontRevision;
    if (stageSize.w <= 0 || stageSize.h <= 0) return null;
    const ctx = getSharedMeasureCtx();
    if (!ctx) return null;
    return computeCaptionBoundsForSpec({
      ctx,
      spec: shownSpec,
      timeSec,
      width: stageSize.w,
      height: stageSize.h,
      language,
      paddingPx: 8,
    });
  }, [fontRevision, stageSize.w, stageSize.h, shownSpec, timeSec, language]);

  const visualW = bounds ? Math.max(44, bounds.width) : 0;
  const visualH = bounds ? Math.max(36, bounds.height) : 0;
  const rotateDeg = bounds ? (bounds.rotationRad * 180) / Math.PI : 0;

  const buttonPositions = useMemo(() => {
    if (!bounds || stageSize.w <= 0 || stageSize.h <= 0) return null;
    return computeCaptionOverlayButtonPositions({
      cx: bounds.cx,
      cy: bounds.cy,
      boxW: visualW,
      boxH: visualH,
      rotationRad: bounds.rotationRad,
      stageW: stageSize.w,
      stageH: stageSize.h,
    });
  }, [bounds, visualW, visualH, stageSize.w, stageSize.h]);

  const startMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !bounds) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    e.stopPropagation();
    e.preventDefault();

    const baseLook: CaptionLook = { ...(spec.captions.look ?? {}) };
    dragRef.current = {
      mode: 'move',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startDx: baseLook.dx ?? 0,
      startDy: baseLook.dy ?? 0,
      baseLook,
      stageW: rect.width,
      stageH: rect.height,
      baseYRatio: bounds.baseYRatio,
    };
    latestDraftRef.current = baseLook;
    setDragLook(baseLook);
    capturePointer(e.currentTarget, e.pointerId);
  };

  const startCornerTransform = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || !bounds) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    e.stopPropagation();
    e.preventDefault();

    const baseLook: CaptionLook = { ...(spec.captions.look ?? {}) };
    dragRef.current = {
      mode: 'transform',
      pointerId: e.pointerId,
      centerClientX: rect.left + bounds.anchorCx,
      centerClientY: rect.top + bounds.anchorCy,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startZoom: baseLook.zoom ?? 1,
      startRotate: baseLook.rotate ?? 0,
      baseLook,
    };
    latestDraftRef.current = baseLook;
    setDragLook(baseLook);
    capturePointer(e.currentTarget, e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();

    if (drag.mode === 'move') {
      const moved = moveCaptionLookByDeltaPx(
        drag.startDx,
        drag.startDy,
        e.clientX - drag.startClientX,
        e.clientY - drag.startClientY,
        drag.stageW,
        drag.stageH,
        drag.baseYRatio
      );
      scheduleDraft({
        ...drag.baseLook,
        dx: moved.dx,
        dy: moved.dy,
      });
    } else {
      const next = transformCaptionLookFromCornerHandle({
        startZoom: drag.startZoom,
        startRotate: drag.startRotate,
        centerPxX: drag.centerClientX,
        centerPxY: drag.centerClientY,
        startClientX: drag.startClientX,
        startClientY: drag.startClientY,
        curClientX: e.clientX,
        curClientY: e.clientY,
      });
      scheduleDraft({
        ...drag.baseLook,
        zoom: next.zoom,
        rotate: next.rotate,
      });
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = null;
    clearRaf();
    releasePointer(e.currentTarget, e.pointerId);

    const finalLook = latestDraftRef.current;
    latestDraftRef.current = null;
    setDragLook(null);

    if (!cancelled && finalLook) {
      onCommitLook(finalLook);
    } else {
      onPreviewRef.current(drag.baseLook);
    }
  };

  return (
    <div
      ref={containerRef}
      aria-label="Caption adjustment box"
      className="pointer-events-none absolute inset-0 z-10"
    >
      {bounds && (
        <>
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={startMove}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => finishDrag(e, false)}
            onPointerCancel={(e) => finishDrag(e, true)}
            style={{
              left: `${bounds.cx}px`,
              top: `${bounds.cy}px`,
              width: `${visualW}px`,
              height: `${visualH}px`,
              transform: `translate(-50%, -50%) rotate(${rotateDeg}deg)`,
              touchAction: 'none',
            }}
            className={`absolute rounded-[6px] border-[1.5px] border-white ${
              disabled ? 'pointer-events-none opacity-55' : 'pointer-events-auto cursor-move'
            }`}
          />

          {!disabled && buttonPositions && (
            <>
              <button
                type="button"
                aria-label="Reset caption position"
                onClick={(e) => {
                  e.stopPropagation();
                  onResetBasic();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                style={{
                  left: `${buttonPositions.reset.x}px`,
                  top: `${buttonPositions.reset.y}px`,
                  transform: 'translate(-50%, -50%)',
                }}
                className="pointer-events-auto absolute w-11 h-11 flex items-center justify-center bg-transparent border-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <span className="w-7 h-7 rounded-full bg-[var(--jx-surface)] border border-white/25 text-[var(--jx-text)] flex items-center justify-center">
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={2.25} />
                </span>
              </button>

              <button
                type="button"
                aria-label="Edit caption text"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenEdit();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                style={{
                  left: `${buttonPositions.edit.x}px`,
                  top: `${buttonPositions.edit.y}px`,
                  transform: 'translate(-50%, -50%)',
                }}
                className="pointer-events-auto absolute w-11 h-11 flex items-center justify-center bg-transparent border-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <span className="w-7 h-7 rounded-full bg-[var(--jx-surface)] border border-white/25 text-[var(--jx-text)] flex items-center justify-center">
                  <Pencil className="w-3.5 h-3.5" strokeWidth={2} />
                </span>
              </button>

              <button
                type="button"
                aria-label="Zoom and rotate caption"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={startCornerTransform}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => finishDrag(e, false)}
                onPointerCancel={(e) => finishDrag(e, true)}
                style={{
                  left: `${buttonPositions.transform.x}px`,
                  top: `${buttonPositions.transform.y}px`,
                  transform: 'translate(-50%, -50%)',
                  touchAction: 'none',
                }}
                className="pointer-events-auto absolute w-11 h-11 flex items-center justify-center bg-transparent border-0 cursor-nwse-resize rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <span className="w-7 h-7 rounded-full bg-white border border-black/15 text-[#09090b] flex items-center justify-center">
                  <Scaling className="w-3.5 h-3.5" strokeWidth={2.25} />
                </span>
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
