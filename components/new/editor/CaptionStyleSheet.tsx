'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check } from 'lucide-react';

export type CaptionStyleSheetTab = 'font' | 'anim';
export type CaptionStyleSheetSnap = 'compact' | 'expanded';

export interface SheetGeometry {
  expandedTop: number;
  expandedH: number;
  compactH: number;
  compactOffset: number;
}

const COMPACT_HEIGHT_RATIO = 0.44;
const DRAG_THRESHOLD_PX = 6;
const SNAP_TRANSITION = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
const SNAP_VELOCITY_PX_PER_MS = 0.35;

export function computeSheetGeometry(
  viewportHeight: number,
  topBarHeight = 52
): SheetGeometry {
  const safeVh = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const safeTopBar =
    Number.isFinite(topBarHeight) && topBarHeight >= 0 ? Math.round(topBarHeight) : 52;
  const expandedTop = Math.min(Math.max(0, safeTopBar + 4), Math.max(0, safeVh - 220));
  const expandedH = Math.max(220, Math.round(safeVh - expandedTop));
  const rawCompact = Math.round(safeVh * COMPACT_HEIGHT_RATIO);
  const compactH = Math.max(220, Math.min(expandedH - 32, rawCompact));
  const compactOffset = Math.max(0, expandedH - compactH);
  return {
    expandedTop,
    expandedH,
    compactH,
    compactOffset,
  };
}

export function resolveSheetRelease(params: {
  startSnap: CaptionStyleSheetSnap;
  offsetY: number;
  velocityY: number;
  compactOffset: number;
  compactH: number;
}): CaptionStyleSheetSnap | 'close' {
  const { startSnap, offsetY, velocityY, compactOffset, compactH } = params;
  if (startSnap === 'expanded') {
    if (velocityY > SNAP_VELOCITY_PX_PER_MS || offsetY > compactOffset * 0.4) {
      return 'compact';
    }
    return 'expanded';
  }

  if (velocityY < -SNAP_VELOCITY_PX_PER_MS || offsetY < compactOffset * 0.62) {
    return 'expanded';
  }
  const closeThreshold = compactOffset + Math.min(88, Math.max(48, compactH * 0.28));
  if (velocityY > SNAP_VELOCITY_PX_PER_MS || offsetY > closeThreshold) {
    return 'close';
  }
  return 'compact';
}

export function readReducedMotionOrLowEnd(): boolean {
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

interface CaptionStyleSheetContextValue {
  snap: CaptionStyleSheetSnap;
  isDragging: boolean;
  reducedMotion: boolean;
  scrollRoot: HTMLDivElement | null;
  setSubHeaderEl: (el: HTMLDivElement | null) => void;
  setScrollEl: (el: HTMLDivElement | null) => void;
  setFooterEl: (el: HTMLDivElement | null) => void;
}

const CaptionStyleSheetContext = createContext<CaptionStyleSheetContextValue | null>(null);

export function useCaptionStyleSheet(): CaptionStyleSheetContextValue {
  const ctx = useContext(CaptionStyleSheetContext);
  if (!ctx) {
    throw new Error('useCaptionStyleSheet must be used inside CaptionStyleSheet');
  }
  return ctx;
}

interface CaptionStyleSheetProps {
  activeTab: CaptionStyleSheetTab;
  topBarHeightPx: number;
  containerHeightPx: number;
  onTabChange: (tab: CaptionStyleSheetTab) => void;
  onClose: () => void;
  children: ReactNode;
}

interface TouchDragTracker {
  source: 'header' | 'grid';
  touchId: number;
  startX: number;
  startY: number;
  mode: 'pending' | 'sheet' | 'scroll';
  startSnap: CaptionStyleSheetSnap;
  startOffsetY: number;
  currentOffsetY: number;
  lastSampleY: number;
  lastSampleTs: number;
  velocityY: number;
}

export function CaptionStyleSheet({
  activeTab,
  topBarHeightPx,
  containerHeightPx,
  onTabChange,
  onClose,
  children,
}: CaptionStyleSheetProps) {
  const [snap, setSnap] = useState<CaptionStyleSheetSnap>('compact');
  const [isDragging, setIsDragging] = useState(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    readReducedMotionOrLowEnd()
  );

  const [headerEl, setHeaderEl] = useState<HTMLDivElement | null>(null);
  const [subHeaderEl, setSubHeaderEl] = useState<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const snapRef = useRef<CaptionStyleSheetSnap>(snap);
  const footerElRef = useRef<HTMLDivElement | null>(null);
  const reducedMotionRef = useRef<boolean>(reducedMotion);

  const rafRef = useRef<number | null>(null);
  const pendingOffsetYRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const animatingSnapRef = useRef<boolean>(false);
  const suppressTapUntilRef = useRef<number>(0);

  const geometry = useMemo(
    () => computeSheetGeometry(containerHeightPx, topBarHeightPx),
    [containerHeightPx, topBarHeightPx]
  );
  const geometryRef = useRef<SheetGeometry>(geometry);

  useEffect(() => {
    geometryRef.current = geometry;
  }, [geometry]);

  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  useEffect(() => {
    footerElRef.current = footerEl;
  }, [footerEl]);

  useEffect(() => {
    reducedMotionRef.current = reducedMotion;
  }, [reducedMotion]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const sync = () => setReducedMotion(readReducedMotionOrLowEnd());
    sync();

    let mq: MediaQueryList | null = null;
    try {
      mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      mq.addEventListener?.('change', sync);
    } catch {
      mq = null;
    }

    const mo =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(sync) : null;
    mo?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-gfx', 'class'],
    });

    return () => {
      mq?.removeEventListener?.('change', sync);
      mo?.disconnect();
    };
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const clearRaf = useCallback(() => {
    if (rafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingOffsetYRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      clearRaf();
      clearSettleTimer();
    };
  }, [clearRaf, clearSettleTimer]);

  const applyFrameTransform = useCallback((offsetY: number) => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const g = geometryRef.current;
    const clampedY = Math.max(0, Math.min(g.expandedH, offsetY));
    sheet.style.transform = `translate3d(0, ${clampedY}px, 0)`;

    const footer = footerElRef.current;
    if (footer) {
      const footerCompensation = Math.min(clampedY, g.compactOffset);
      footer.style.transform =
        footerCompensation > 0 ? `translate3d(0, ${-footerCompensation}px, 0)` : 'translate3d(0, 0, 0)';
    }
  }, []);

  const enterExpandedTransformFrame = useCallback((initialOffsetY: number) => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const g = geometryRef.current;
    sheet.style.transition = 'none';
    sheet.style.height = `${g.expandedH}px`;
    const footer = footerElRef.current;
    if (footer) {
      footer.style.transition = 'none';
    }
    applyFrameTransform(initialOffsetY);
  }, [applyFrameTransform]);

  const settleAtSnap = useCallback((nextSnap: CaptionStyleSheetSnap) => {
    clearSettleTimer();
    animatingSnapRef.current = false;
    snapRef.current = nextSnap;
    const sheet = sheetRef.current;
    const footer = footerElRef.current;
    const g = geometryRef.current;
    if (sheet) {
      sheet.style.transition = '';
      sheet.style.transform = 'translate3d(0, 0, 0)';
      sheet.style.height = `${nextSnap === 'compact' ? g.compactH : g.expandedH}px`;
    }
    if (footer) {
      footer.style.transition = '';
      footer.style.transform = '';
    }
    setIsDragging(false);
    setSnap(nextSnap);
  }, [clearSettleTimer]);

  // Synchronize settled height on geometry / snap updates while not dragging or animating
  useLayoutEffect(() => {
    if (isDragging || animatingSnapRef.current) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    sheet.style.height = `${snap === 'compact' ? geometry.compactH : geometry.expandedH}px`;
    sheet.style.transform = 'translate3d(0, 0, 0)';
    if (footerElRef.current) {
      footerElRef.current.style.transform = '';
    }
  }, [geometry.compactH, geometry.expandedH, snap, isDragging]);

  const snapToOutcome = useCallback(
    (outcome: CaptionStyleSheetSnap | 'close', fromOffsetY: number) => {
      clearRaf();
      clearSettleTimer();

      const g = geometryRef.current;
      const targetOffsetY =
        outcome === 'expanded'
          ? 0
          : outcome === 'compact'
            ? g.compactOffset
            : g.expandedH;

      if (reducedMotionRef.current) {
        if (outcome === 'close') {
          setIsDragging(false);
          onClose();
          return;
        }
        settleAtSnap(outcome);
        return;
      }

      const sheet = sheetRef.current;
      const footer = footerElRef.current;
      if (!sheet) {
        if (outcome === 'close') onClose();
        else settleAtSnap(outcome);
        return;
      }

      animatingSnapRef.current = true;
      enterExpandedTransformFrame(fromOffsetY);
      // Force style flush before enabling transition so transform animates from drag position
      void sheet.offsetHeight;

      sheet.style.transition = SNAP_TRANSITION;
      if (footer) {
        footer.style.transition = SNAP_TRANSITION;
      }
      applyFrameTransform(targetOffsetY);

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        sheet.removeEventListener('transitionend', handleEnd);
        clearSettleTimer();
        if (outcome === 'close') {
          animatingSnapRef.current = false;
          setIsDragging(false);
          onClose();
        } else {
          settleAtSnap(outcome);
        }
      };

      const handleEnd = (ev: TransitionEvent) => {
        if (ev.target === sheet && ev.propertyName === 'transform') {
          finish();
        }
      };

      sheet.addEventListener('transitionend', handleEnd);
      settleTimerRef.current = window.setTimeout(finish, 260);
    },
    [applyFrameTransform, clearRaf, clearSettleTimer, enterExpandedTransformFrame, onClose, settleAtSnap]
  );

  const scheduleDragOffset = useCallback(
    (offsetY: number) => {
      pendingOffsetYRef.current = offsetY;
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        if (pendingOffsetYRef.current !== null) {
          const val = pendingOffsetYRef.current;
          pendingOffsetYRef.current = null;
          applyFrameTransform(val);
        }
      });
    },
    [applyFrameTransform]
  );

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const consumeTapBlock = useCallback(() => {
    return typeof performance !== 'undefined' && performance.now() < suppressTapUntilRef.current;
  }, []);

  // Touch drag wiring for drag zones (header + sub-header + scrollable grid)
  const attachDragListeners = useCallback(
    (el: HTMLDivElement | null, source: 'header' | 'grid') => {
      if (!el) return () => {};

      let tracker: TouchDragTracker | null = null;

      const startSheetDrag = (t: TouchDragTracker) => {
        t.mode = 'sheet';
        animatingSnapRef.current = false;
        clearSettleTimer();
        enterExpandedTransformFrame(t.startOffsetY);
        setIsDragging(true);
      };

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length !== 1 || animatingSnapRef.current) return;
        const touch = e.touches[0];
        const curSnap = snapRef.current;
        const startOffsetY = curSnap === 'compact' ? geometryRef.current.compactOffset : 0;
        const now = performance.now();
        tracker = {
          source,
          touchId: touch.identifier,
          startX: touch.clientX,
          startY: touch.clientY,
          mode: 'pending',
          startSnap: curSnap,
          startOffsetY,
          currentOffsetY: startOffsetY,
          lastSampleY: touch.clientY,
          lastSampleTs: now,
          velocityY: 0,
        };
      };

      const onTouchMove = (e: TouchEvent) => {
        if (!tracker) return;
        let touch: Touch | null = null;
        for (let i = 0; i < e.touches.length; i += 1) {
          if (e.touches[i].identifier === tracker.touchId) {
            touch = e.touches[i];
            break;
          }
        }
        if (!touch) return;

        if (tracker.mode === 'scroll') return;

        const dx = touch.clientX - tracker.startX;
        const dy = touch.clientY - tracker.startY;

        if (tracker.mode === 'pending') {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;

          const vertical = Math.abs(dy) >= Math.abs(dx);
          if (!vertical) {
            tracker.mode = 'scroll';
            return;
          }

          if (tracker.source === 'grid') {
            const topScroll = scrollEl ? scrollEl.scrollTop <= 1 : true;
            const shouldDragCompact =
              tracker.startSnap === 'compact' && (dy < 0 || topScroll);
            const shouldDragExpanded =
              tracker.startSnap === 'expanded' && dy > 0 && topScroll;
            if (!shouldDragCompact && !shouldDragExpanded) {
              tracker.mode = 'scroll';
              return;
            }
          }

          startSheetDrag(tracker);
        }

        if (tracker.mode === 'sheet') {
          if (e.cancelable) e.preventDefault();
          suppressTapUntilRef.current = performance.now() + 360;

          const g = geometryRef.current;
          const nextOffsetY = Math.max(0, Math.min(g.expandedH, tracker.startOffsetY + dy));
          const now = performance.now();
          const dt = now - tracker.lastSampleTs;
          if (dt > 0) {
            const instV = (touch.clientY - tracker.lastSampleY) / dt;
            tracker.velocityY = tracker.velocityY * 0.4 + instV * 0.6;
            tracker.lastSampleY = touch.clientY;
            tracker.lastSampleTs = now;
          }
          tracker.currentOffsetY = nextOffsetY;
          scheduleDragOffset(nextOffsetY);
        }
      };

      const finishTouch = () => {
        if (!tracker) return;
        const cur = tracker;
        tracker = null;
        if (cur.mode !== 'sheet') return;

        suppressTapUntilRef.current = performance.now() + 360;
        const g = geometryRef.current;
        const outcome = resolveSheetRelease({
          startSnap: cur.startSnap,
          offsetY: cur.currentOffsetY,
          velocityY: cur.velocityY,
          compactOffset: g.compactOffset,
          compactH: g.compactH,
        });
        snapToOutcome(outcome, cur.currentOffsetY);
      };

      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      el.addEventListener('touchend', finishTouch, { passive: true });
      el.addEventListener('touchcancel', finishTouch, { passive: true });

      return () => {
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', finishTouch);
        el.removeEventListener('touchcancel', finishTouch);
      };
    },
    [clearSettleTimer, enterExpandedTransformFrame, scheduleDragOffset, scrollEl, snapToOutcome]
  );

  useEffect(() => attachDragListeners(headerEl, 'header'), [attachDragListeners, headerEl]);
  useEffect(() => attachDragListeners(subHeaderEl, 'header'), [attachDragListeners, subHeaderEl]);
  useEffect(() => attachDragListeners(scrollEl, 'grid'), [attachDragListeners, scrollEl]);

  // Mouse drag support on header (handle + Fonts/Animations bar) for desktop testing
  useEffect(() => {
    if (!headerEl) return;
    let activeDrag: {
      pointerId: number;
      startY: number;
      startSnap: CaptionStyleSheetSnap;
      startOffsetY: number;
      currentOffsetY: number;
      lastY: number;
      lastTs: number;
      velocityY: number;
      dragging: boolean;
    } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || animatingSnapRef.current) return;
      const curSnap = snapRef.current;
      const startOffsetY = curSnap === 'compact' ? geometryRef.current.compactOffset : 0;
      activeDrag = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startSnap: curSnap,
        startOffsetY,
        currentOffsetY: startOffsetY,
        lastY: e.clientY,
        lastTs: performance.now(),
        velocityY: 0,
        dragging: false,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activeDrag || activeDrag.pointerId !== e.pointerId) return;
      const dy = e.clientY - activeDrag.startY;
      if (!activeDrag.dragging) {
        if (Math.abs(dy) < DRAG_THRESHOLD_PX) return;
        activeDrag.dragging = true;
        animatingSnapRef.current = false;
        clearSettleTimer();
        enterExpandedTransformFrame(activeDrag.startOffsetY);
        setIsDragging(true);
      }

      suppressTapUntilRef.current = performance.now() + 360;
      const g = geometryRef.current;
      const nextOffsetY = Math.max(0, Math.min(g.expandedH, activeDrag.startOffsetY + dy));
      const now = performance.now();
      const dt = now - activeDrag.lastTs;
      if (dt > 0) {
        const instV = (e.clientY - activeDrag.lastY) / dt;
        activeDrag.velocityY = activeDrag.velocityY * 0.4 + instV * 0.6;
        activeDrag.lastY = e.clientY;
        activeDrag.lastTs = now;
      }
      activeDrag.currentOffsetY = nextOffsetY;
      scheduleDragOffset(nextOffsetY);
    };

    const finishMouse = (e: PointerEvent) => {
      if (!activeDrag || activeDrag.pointerId !== e.pointerId) return;
      const cur = activeDrag;
      activeDrag = null;
      if (!cur.dragging) return;
      suppressTapUntilRef.current = performance.now() + 360;
      const g = geometryRef.current;
      const outcome = resolveSheetRelease({
        startSnap: cur.startSnap,
        offsetY: cur.currentOffsetY,
        velocityY: cur.velocityY,
        compactOffset: g.compactOffset,
        compactH: g.compactH,
      });
      snapToOutcome(outcome, cur.currentOffsetY);
    };

    headerEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finishMouse);
    window.addEventListener('pointercancel', finishMouse);

    return () => {
      headerEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finishMouse);
      window.removeEventListener('pointercancel', finishMouse);
    };
  }, [clearSettleTimer, enterExpandedTransformFrame, headerEl, scheduleDragOffset, snapToOutcome]);

  const handleToggleSnapClick = () => {
    if (consumeTapBlock()) return;
    const fromY = snap === 'compact' ? geometry.compactOffset : 0;
    const targetSnap: CaptionStyleSheetSnap = snap === 'compact' ? 'expanded' : 'compact';
    snapToOutcome(targetSnap, fromY);
  };

  const contextValue = useMemo<CaptionStyleSheetContextValue>(
    () => ({
      snap,
      isDragging,
      reducedMotion,
      scrollRoot: scrollEl,
      setSubHeaderEl,
      setScrollEl,
      setFooterEl,
    }),
    [snap, isDragging, reducedMotion, scrollEl]
  );

  return (
    <div
      ref={sheetRef}
      role="region"
      aria-label="Caption style sheet"
      data-sheet-snap={snap}
      onClickCapture={(e) => {
        if (consumeTapBlock()) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      style={{
        height: `${snap === 'compact' ? geometry.compactH : geometry.expandedH}px`,
      }}
      className="absolute inset-x-0 bottom-0 z-20 rounded-t-[16px] bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden will-change-transform"
    >
      {/* Drag header: handle row + main Fonts/Animations tab bar */}
      <div ref={setHeaderEl} className="shrink-0 select-none touch-none">
        <div className="h-11 flex items-center justify-center px-4">
          <button
            type="button"
            onClick={handleToggleSnapClick}
            aria-label={snap === 'expanded' ? 'Collapse style sheet' : 'Expand style sheet'}
            aria-expanded={snap === 'expanded'}
            className="min-w-[64px] min-h-[44px] h-11 flex items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <span
              aria-hidden="true"
              className="w-9 h-1 rounded-full bg-[var(--jx-text-3)]/55"
            />
          </button>
        </div>

        <div className="h-11 px-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-2">
          <div role="tablist" aria-label="Caption style category" className="flex items-center gap-6 min-w-0">
            {(
              [
                { id: 'font', label: 'Fonts' },
                { id: 'anim', label: 'Animations' },
              ] as const
            ).map((tabItem) => {
              const active = activeTab === tabItem.id;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (consumeTapBlock()) return;
                    onTabChange(tabItem.id);
                  }}
                  className={`relative min-h-[44px] px-1 text-[14px] font-semibold whitespace-nowrap shrink-0 flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-md ${
                    active ? 'text-[var(--jx-text)]' : 'text-[var(--jx-text-3)]'
                  }`}
                >
                  <span>{tabItem.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--jx-accent)]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="Done"
            onClick={() => {
              if (consumeTapBlock()) return;
              onClose();
            }}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
          >
            <Check className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>
      </div>

      <CaptionStyleSheetContext.Provider value={contextValue}>
        {children}
      </CaptionStyleSheetContext.Provider>
    </div>
  );
}
