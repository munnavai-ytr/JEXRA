'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import * as THREE from 'three';
import { SPEC_BOUNDS } from '@/lib/engine';
import {
  DEFAULT_CLIP_TRANSITION_DUR_SEC,
  MIN_CLIP_TRANSITION_DUR_SEC,
  type ClipTransitionType,
} from '@/lib/editor/clipOps';
import {
  COMPOSITE_FRAG,
  FULLSCREEN_VERT,
  TRANSITION_GROUPS,
  TRANSITION_LABELS,
  transitionParams,
  type TransitionGroupId,
} from '@/lib/render3d';
import { readReducedMotionOrLowEnd } from './CaptionStyleSheet';

interface TransitionSheetProps {
  open: boolean;
  selectedType: ClipTransitionType;
  selectedDur: number;
  maxDur: number;
  disabled?: boolean;
  onSelectType: (type: ClipTransitionType, dur: number) => void;
  onChangeDuration: (dur: number) => void;
  onApplyToAll: (dur: number) => void;
  onClose: () => void;
}

const PREVIEW_W = 90;
const PREVIEW_H = 160;
const PREVIEW_ASPECT = PREVIEW_W / PREVIEW_H;
const FRAME_INTERVAL_MS = 67; // ~15 fps cap for smooth low-end mobile performance
const LOOP_PERIOD_MS = 2200; // transition sweep + short hold on A and B

const GROUP_BY_TYPE: Record<ClipTransitionType, TransitionGroupId> = (() => {
  const map = {} as Record<ClipTransitionType, TransitionGroupId>;
  for (const group of TRANSITION_GROUPS) {
    for (const id of group.ids) {
      map[id] = group.id;
    }
  }
  return map;
})();

function buildSampleCanvas(variant: 'a' | 'b'): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PREVIEW_W * 2;
  canvas.height = PREVIEW_H * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const w = canvas.width;
  const h = canvas.height;

  if (variant === 'a') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0F2537');
    grad.addColorStop(0.55, '#1B4B66');
    grad.addColorStop(1, '#2D7F9E');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle geometric horizon + sun disk
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.arc(w * 0.72, h * 0.24, w * 0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(8, 22, 34, 0.42)';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.74);
    ctx.lineTo(w * 0.38, h * 0.52);
    ctx.lineTo(w * 0.76, h * 0.68);
    ctx.lineTo(w, h * 0.58);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.font = `700 ${Math.round(w * 0.44)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('A', w * 0.5, h * 0.48);
  } else {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#4A1D1F');
    grad.addColorStop(0.52, '#A23E32');
    grad.addColorStop(1, '#E3A63F');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Soft geometric diagonal band + ring
    ctx.strokeStyle = 'rgba(255, 245, 220, 0.22)';
    ctx.lineWidth = Math.max(3, w * 0.045);
    ctx.beginPath();
    ctx.arc(w * 0.3, h * 0.26, w * 0.22, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(42, 12, 14, 0.36)';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.64);
    ctx.lineTo(w * 0.52, h * 0.78);
    ctx.lineTo(w, h * 0.56);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 250, 238, 0.95)';
    ctx.font = `700 ${Math.round(w * 0.44)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('B', w * 0.5, h * 0.48);
  }

  return canvas;
}

function drawFallbackTile(
  ctx: CanvasRenderingContext2D,
  sampleA: HTMLCanvasElement,
  sampleB: HTMLCanvasElement,
  w: number,
  h: number
): void {
  ctx.drawImage(sampleA, 0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(w * 0.65, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, h);
  ctx.lineTo(w * 0.35, h);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(sampleB, 0, 0, w, h);
  ctx.restore();
}

function readAccentHex(): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return '#E3A63F';
  }
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue('--jx-accent')
    .trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#E3A63F';
}

interface SharedShaderRig {
  renderer: THREE.WebGLRenderer | null;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  geometry: THREE.PlaneGeometry;
  material: THREE.ShaderMaterial;
  texA: THREE.CanvasTexture;
  texB: THREE.CanvasTexture;
  sampleA: HTMLCanvasElement;
  sampleB: HTMLCanvasElement;
  accentColor: THREE.Color;
}

function createSharedShaderRig(safeMode: boolean): SharedShaderRig {
  const sampleA = buildSampleCanvas('a');
  const sampleB = buildSampleCanvas('b');

  const texA = new THREE.CanvasTexture(sampleA);
  texA.colorSpace = THREE.SRGBColorSpace;
  texA.minFilter = THREE.LinearFilter;
  texA.magFilter = THREE.LinearFilter;
  texA.needsUpdate = true;

  const texB = new THREE.CanvasTexture(sampleB);
  texB.colorSpace = THREE.SRGBColorSpace;
  texB.minFilter = THREE.LinearFilter;
  texB.magFilter = THREE.LinearFilter;
  texB.needsUpdate = true;

  const accentColor = new THREE.Color(readAccentHex());

  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tIncoming: { value: texB },
      tOutgoing: { value: texA },
      tBloom: { value: texB },
      uHasTransition: { value: 1 },
      uTrMode: { value: 0 },
      uEased: { value: 0 },
      uProgress: { value: 0 },
      uAspect: { value: PREVIEW_ASPECT },
      uSafeMode: { value: safeMode ? 1 : 0 },
      uAccentColor: { value: accentColor },
      uOutOffset: { value: new THREE.Vector2(0, 0) },
      uInOffset: { value: new THREE.Vector2(0, 0) },
      uOutScale: { value: 1 },
      uInScale: { value: 1 },
      uOutAlpha: { value: 1 },
      uInAlpha: { value: 0 },
      uWipeAxis: { value: new THREE.Vector2(1, 0) },
      uWipeSign: { value: -1 },
      uWipeEdge: { value: 0.04 },
      uBloomAmount: { value: 0 },
      uVignetteAmount: { value: 0 },
      uTintColor: { value: new THREE.Color(0x000000) },
      uTintAmount: { value: 0 },
      uGrainAmount: { value: 0 },
      uGrainFrame: { value: 0 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let renderer: THREE.WebGLRenderer | null = null;
  try {
    const glCanvas = document.createElement('canvas');
    glCanvas.width = PREVIEW_W;
    glCanvas.height = PREVIEW_H;
    renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: safeMode ? 'low-power' : 'default',
    });
    renderer.setPixelRatio(1);
    renderer.setSize(PREVIEW_W, PREVIEW_H, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch {
    renderer = null;
  }

  return {
    renderer,
    scene,
    camera,
    geometry,
    material,
    texA,
    texB,
    sampleA,
    sampleB,
    accentColor,
  };
}

function disposeSharedShaderRig(rig: SharedShaderRig): void {
  rig.geometry.dispose();
  rig.material.dispose();
  rig.texA.dispose();
  rig.texB.dispose();
  if (rig.renderer) {
    try {
      rig.renderer.dispose();
      const maybeForce = rig.renderer as unknown as { forceContextLoss?: () => void };
      if (typeof maybeForce.forceContextLoss === 'function') {
        maybeForce.forceContextLoss();
      }
    } catch {
      // Ignore disposal errors when tearing down sheet
    }
    rig.renderer = null;
  }
}

function renderTileFrame(
  rig: SharedShaderRig,
  type: ClipTransitionType,
  progress: number,
  targetCanvas: HTMLCanvasElement
): void {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  if (!rig.renderer) {
    drawFallbackTile(ctx, rig.sampleA, rig.sampleB, targetCanvas.width, targetCanvas.height);
    return;
  }

  const tp = transitionParams(type, progress, 'l');
  const u = rig.material.uniforms;
  u.uHasTransition.value = 1;
  u.uTrMode.value = tp.mode;
  u.uEased.value = tp.eased;
  u.uProgress.value = tp.rawProgress;
  u.uOutOffset.value.set(tp.outOffset[0], tp.outOffset[1]);
  u.uInOffset.value.set(tp.inOffset[0], tp.inOffset[1]);
  u.uOutScale.value = tp.outScale;
  u.uInScale.value = tp.inScale;
  u.uOutAlpha.value = tp.outAlpha;
  u.uInAlpha.value = tp.inAlpha;
  u.uWipeAxis.value.set(tp.wipeAxis[0], tp.wipeAxis[1]);
  u.uWipeSign.value = tp.wipeSign;
  u.uWipeEdge.value = tp.wipeEdge;

  rig.renderer.render(rig.scene, rig.camera);
  ctx.drawImage(rig.renderer.domElement, 0, 0, targetCanvas.width, targetCanvas.height);
}

function loopProgress(nowMs: number, offsetIdx: number): number {
  const phase = ((nowMs + offsetIdx * 170) % LOOP_PERIOD_MS) / LOOP_PERIOD_MS;
  if (phase < 0.14) return 0;
  if (phase > 0.84) return 1;
  return (phase - 0.14) / 0.7;
}

export function TransitionSheet(props: TransitionSheetProps) {
  if (!props.open) return null;
  return <TransitionSheetBody {...props} />;
}

function TransitionSheetBody({
  open,
  selectedType,
  selectedDur,
  maxDur,
  disabled = false,
  onSelectType,
  onChangeDuration,
  onApplyToAll,
  onClose,
}: TransitionSheetProps) {
  const [activeTab, setActiveTab] = useState<TransitionGroupId>(
    () => GROUP_BY_TYPE[selectedType] ?? 'trending'
  );
  const [dragDur, setDragDur] = useState<number | null>(null);
  const [safeMode] = useState<boolean>(() => readReducedMotionOrLowEnd());

  const gridRef = useRef<HTMLDivElement | null>(null);
  const tileCanvasesRef = useRef<Map<ClipTransitionType, HTMLCanvasElement>>(new Map());
  const visibleIdsRef = useRef<Set<ClipTransitionType>>(new Set());
  const rigRef = useRef<SharedShaderRig | null>(null);
  const activeTypeRef = useRef<ClipTransitionType>(selectedType);
  const safeModeRef = useRef<boolean>(safeMode);
  const lastCommittedDurRef = useRef<number>(selectedDur);
  const dragDurRef = useRef<number | null>(null);

  const baseDur =
    selectedType !== 'cut' && selectedDur > 0
      ? selectedDur
      : DEFAULT_CLIP_TRANSITION_DUR_SEC;
  const currentDraftDur = dragDur ?? baseDur;

  useEffect(() => {
    activeTypeRef.current = selectedType;
  }, [selectedType]);

  useEffect(() => {
    safeModeRef.current = safeMode;
  }, [safeMode]);

  useEffect(() => {
    lastCommittedDurRef.current = selectedDur;
  }, [selectedDur]);

  const effectiveMaxDur = useMemo(() => {
    const cap = Math.min(SPEC_BOUNDS.transitionDurMax, Math.max(0, maxDur));
    return Math.round(cap * 100) / 100;
  }, [maxDur]);

  const clampedDisplayDur = useMemo(() => {
    if (selectedType === 'cut') return 0;
    if (effectiveMaxDur <= 0) return 0;
    const minVal = Math.min(MIN_CLIP_TRANSITION_DUR_SEC, effectiveMaxDur);
    return Math.round(Math.max(minVal, Math.min(currentDraftDur, effectiveMaxDur)) * 100) / 100;
  }, [selectedType, currentDraftDur, effectiveMaxDur]);

  const sliderMin = Math.min(MIN_CLIP_TRANSITION_DUR_SEC, effectiveMaxDur || MIN_CLIP_TRANSITION_DUR_SEC);
  const sliderMax = Math.max(sliderMin, effectiveMaxDur || SPEC_BOUNDS.transitionDurMax);
  const sliderDisabled = disabled || selectedType === 'cut' || effectiveMaxDur <= 0;

  const commitDurationIfChanged = useCallback(
    (nextVal?: number) => {
      const pending = nextVal ?? dragDurRef.current;
      dragDurRef.current = null;
      setDragDur(null);
      if (pending === null || disabled || activeTypeRef.current === 'cut' || effectiveMaxDur <= 0) {
        return;
      }
      const minVal = Math.min(MIN_CLIP_TRANSITION_DUR_SEC, effectiveMaxDur);
      const clamped = Math.round(Math.max(minVal, Math.min(pending, effectiveMaxDur)) * 100) / 100;
      if (Math.abs(clamped - lastCommittedDurRef.current) < 0.005) return;
      lastCommittedDurRef.current = clamped;
      onChangeDuration(clamped);
    },
    [disabled, effectiveMaxDur, onChangeDuration]
  );

  // Single shared WebGL context created once while open, disposed cleanly on close
  useEffect(() => {
    if (!open) return;

    const rig = createSharedShaderRig(safeModeRef.current);
    rigRef.current = rig;

    return () => {
      disposeSharedShaderRig(rig);
      rigRef.current = null;
    };
  }, [open]);

  // Keep safe-mode uniform in sync without recreating the WebGL context
  useEffect(() => {
    if (!rigRef.current) return;
    rigRef.current.material.uniforms.uSafeMode.value = safeMode ? 1 : 0;
  }, [safeMode]);

  // Observe visible tiles and animate at ~15 fps using the shared rig
  useEffect(() => {
    if (!open) return;
    const rig = rigRef.current;
    if (!rig) return;

    const activeGroup =
      TRANSITION_GROUPS.find((g) => g.id === activeTab) ?? TRANSITION_GROUPS[0];
    const idIndex = new Map<ClipTransitionType, number>();
    activeGroup.ids.forEach((id, idx) => idIndex.set(id, idx));

    visibleIdsRef.current.clear();

    const observer =
      typeof IntersectionObserver !== 'undefined' && gridRef.current
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const tid = (entry.target as HTMLElement).dataset.trId as
                  | ClipTransitionType
                  | undefined;
                if (!tid) continue;
                if (entry.isIntersecting) {
                  visibleIdsRef.current.add(tid);
                } else {
                  visibleIdsRef.current.delete(tid);
                }
              }
            },
            { root: gridRef.current, threshold: 0.05 }
          )
        : null;

    if (observer) {
      for (const id of activeGroup.ids) {
        const el = tileCanvasesRef.current.get(id)?.parentElement;
        if (el) observer.observe(el);
      }
    } else {
      visibleIdsRef.current = new Set(activeGroup.ids);
    }

    // Immediate crisp paint on tab switch / open
    for (const id of activeGroup.ids) {
      const canvas = tileCanvasesRef.current.get(id);
      if (!canvas) continue;
      const p = id === 'cut' ? 0.65 : 0.45;
      renderTileFrame(rig, id, p, canvas);
    }

    let rafId = 0;
    let lastDraw = 0;
    const tick = (now: number) => {
      if (!rigRef.current) return;
      if (now - lastDraw >= FRAME_INTERVAL_MS) {
        lastDraw = now;
        for (const id of activeGroup.ids) {
          if (observer && !visibleIdsRef.current.has(id)) continue;
          const canvas = tileCanvasesRef.current.get(id);
          if (!canvas) continue;
          const isSelected = id === activeTypeRef.current;
          if (safeModeRef.current && !isSelected) continue;
          const p =
            id === 'cut'
              ? loopProgress(now, idIndex.get(id) ?? 0) < 0.5
                ? 0
                : 1
              : loopProgress(now, idIndex.get(id) ?? 0);
          renderTileFrame(rigRef.current, id, p, canvas);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      visibleIdsRef.current.clear();
    };
  }, [open, activeTab, safeMode]);

  const registerCanvas = useCallback(
    (id: ClipTransitionType) => (el: HTMLCanvasElement | null) => {
      if (el) {
        tileCanvasesRef.current.set(id, el);
      } else {
        tileCanvasesRef.current.delete(id);
      }
    },
    []
  );

  if (!open) return null;

  const activeGroup =
    TRANSITION_GROUPS.find((g) => g.id === activeTab) ?? TRANSITION_GROUPS[0];

  return (
    <div
      role="region"
      aria-label="Transition sheet"
      className="absolute inset-x-0 bottom-0 z-30 max-h-[68%] rounded-t-[16px] bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
      style={{
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Header: title + tabs + Done */}
      <div className="h-12 px-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
        <h3 className="px-1 text-[14px] font-semibold text-[var(--jx-text)] shrink-0">
          Transition
        </h3>

        <div
          role="tablist"
          aria-label="Transition groups"
          className="flex items-center gap-1 min-w-0 overflow-x-auto"
        >
          {TRANSITION_GROUPS.map((group) => {
            const active = activeTab === group.id;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(group.id)}
                className={`px-2.5 h-8 rounded-lg text-[12px] font-semibold whitespace-nowrap shrink-0 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {group.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-label="Done"
          onClick={onClose}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
        >
          <Check className="w-5 h-5" strokeWidth={2} />
        </button>
      </div>

      {/* 4-column scrollable preview grid */}
      <div
        ref={gridRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 pt-3 pb-2"
      >
        <div className="grid grid-cols-4 gap-2">
          {activeGroup.ids.map((id) => {
            const active = selectedType === id;
            const label = TRANSITION_LABELS[id];
            return (
              <button
                key={id}
                type="button"
                data-tr-id={id}
                disabled={disabled}
                aria-pressed={active}
                aria-label={label}
                onClick={() => {
                  const targetDur = id === 'cut' ? 0 : clampedDisplayDur || DEFAULT_CLIP_TRANSITION_DUR_SEC;
                  onSelectType(id, targetDur);
                }}
                className={`flex flex-col items-center gap-1 rounded-xl p-1 bg-[var(--jx-surface-2)] jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'border-2 border-[var(--jx-accent)] text-[var(--jx-text)]'
                    : 'border border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <div className="w-full aspect-[9/16] rounded-lg overflow-hidden bg-black/40">
                  <canvas
                    ref={registerCanvas(id)}
                    width={PREVIEW_W}
                    height={PREVIEW_H}
                    className="w-full h-full block"
                  />
                </div>
                <span className="text-[10px] font-medium leading-tight text-center truncate w-full px-0.5 pb-0.5">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Duration slider + Apply to all */}
      <div className="px-3 pt-2 pb-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] space-y-2.5 shrink-0">
        <div className="flex items-center gap-3">
          <label
            htmlFor="jx-transition-dur"
            className="text-[12px] font-medium text-[var(--jx-text-2)] shrink-0"
          >
            Duration
          </label>
          <input
            id="jx-transition-dur"
            type="range"
            min={sliderMin}
            max={sliderMax}
            step={0.05}
            disabled={sliderDisabled}
            value={selectedType === 'cut' ? sliderMin : clampedDisplayDur}
            onChange={(e) => {
              const next = Number.parseFloat(e.target.value);
              if (Number.isFinite(next)) {
                setDragDur(next);
                dragDurRef.current = next;
              }
            }}
            onPointerUp={() => commitDurationIfChanged()}
            onMouseUp={() => commitDurationIfChanged()}
            onTouchEnd={() => commitDurationIfChanged()}
            onKeyUp={() => commitDurationIfChanged()}
            onBlur={() => commitDurationIfChanged()}
            className="flex-1 accent-[var(--jx-accent)] disabled:opacity-40"
          />
          <span className="text-[12px] font-semibold text-[var(--jx-text)] tabular-nums w-10 text-right shrink-0">
            {clampedDisplayDur.toFixed(2)}s
          </span>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onApplyToAll(selectedType === 'cut' ? 0 : clampedDisplayDur)}
          className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Apply to all
        </button>
      </div>
    </div>
  );
}
