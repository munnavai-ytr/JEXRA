'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Sun, AlertTriangle, Loader2 } from 'lucide-react';
import { createPirateStill, type PirateStill } from '@/lib/shortkit/runtime/pirateStill';
import type { Hour } from '@/lib/shortkit/examples/pirate_ship/lights';

interface StatusInfo {
  skyOk: boolean | null;
  lastMs: number | null;
  geometries: number;
  textures: number;
}

function probeWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function StudioTest() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stillRef = useRef<PirateStill | null>(null);
  const rafRef = useRef<number>(0);

  const [webgl2Available] = useState<boolean>(() => probeWebGL2());
  const [frame, setFrame] = useState<number>(120);
  const [hour, setHour] = useState<Hour>('afternoon');
  const [heavyScale, setHeavyScale] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(() => webgl2Available);
  const [error, setError] = useState<string | null>(() =>
    webgl2Available ? null : 'WebGL2 is unavailable in this browser/device.'
  );
  const [status, setStatus] = useState<StatusInfo>({
    skyOk: null,
    lastMs: null,
    geometries: 0,
    textures: 0,
  });

  const frameRef = useRef(frame);
  const hourRef = useRef(hour);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== 0) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      const still = stillRef.current;
      if (!still) return;
      try {
        const { ms } = still.draw(frameRef.current, hourRef.current);
        const mem = still.info();
        setStatus({
          skyOk: mem.skyOk,
          lastMs: ms,
          geometries: mem.geometries,
          textures: mem.textures,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }, []);

  useEffect(() => {
    if (!webgl2Available) return;
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    let activeStill: PirateStill | null = null;
    const scale = heavyScale ? 1 : 0.5;

    const canvas = document.createElement('canvas');
    canvas.className = 'block w-full h-full';
    container.replaceChildren(canvas);

    createPirateStill(canvas, scale)
      .then((still) => {
        if (cancelled) {
          still.dispose();
          return;
        }
        activeStill = still;
        stillRef.current = still;
        const { ms } = still.draw(frameRef.current, hourRef.current);
        const mem = still.info();
        setStatus({
          skyOk: mem.skyOk,
          lastMs: ms,
          geometries: mem.geometries,
          textures: mem.textures,
        });
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      if (rafRef.current !== 0) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      if (stillRef.current === activeStill) {
        stillRef.current = null;
      }
      if (activeStill) {
        activeStill.dispose();
        activeStill = null;
      }
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, [heavyScale, webgl2Available]);

  const handleFrameChange = (nextFrame: number) => {
    frameRef.current = nextFrame;
    setFrame(nextFrame);
    scheduleDraw();
  };

  const handleHourChange = (nextHour: Hour) => {
    hourRef.current = nextHour;
    setHour(nextHour);
    scheduleDraw();
  };

  const handleHeavyScaleChange = (checked: boolean) => {
    if (webgl2Available) {
      setLoading(true);
      setError(null);
    }
    setHeavyScale(checked);
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-display font-bold text-[var(--jx-text)]">
          Story Engine Test
        </h1>
        <p className="text-xs text-[var(--jx-text-2)]">
          ডেভেলপার টেস্ট পেজ — ভিডিও ইঞ্জিনের ভিত্তি
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="break-words">{error}</div>
        </div>
      )}

      <div className="mx-auto w-full max-w-[360px]">
        <div className="relative w-full aspect-[9/16] overflow-hidden rounded-2xl border border-[var(--jx-border)] bg-[#cfe3f2]">
          <div ref={mountRef} className="w-full h-full" />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 80% 70% at 50% 48%, rgba(0,0,0,0) 62%, rgba(40,20,10,0.28) 100%)',
            }}
          />
          {loading && !error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/35 text-white text-xs font-medium">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Loading 3D scene…</span>
            </div>
          )}
        </div>
      </div>

      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text)]">
            <label htmlFor="studio-frame-slider">Frame</label>
            <span className="font-mono text-[var(--jx-text-2)]">{frame} / 299</span>
          </div>
          <input
            id="studio-frame-slider"
            type="range"
            min={0}
            max={299}
            step={1}
            value={frame}
            onChange={(e) => handleFrameChange(Number(e.target.value))}
            className="w-full accent-[var(--jx-accent)] cursor-pointer"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleHourChange('afternoon')}
            className={`min-h-[42px] rounded-xl px-3 py-2 text-sm font-medium inline-flex items-center justify-center gap-2 border transition-colors ${
              hour === 'afternoon'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            <Sun className="w-4 h-4" />
            <span>Afternoon</span>
          </button>
          <button
            type="button"
            onClick={() => handleHourChange('night')}
            className={`min-h-[42px] rounded-xl px-3 py-2 text-sm font-medium inline-flex items-center justify-center gap-2 border transition-colors ${
              hour === 'night'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span>Night</span>
          </button>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-[var(--jx-text)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={heavyScale}
            onChange={(e) => handleHeavyScaleChange(e.target.checked)}
            className="h-4 w-4 rounded accent-[var(--jx-accent)]"
          />
          <span>1080×1920 (heavy)</span>
        </label>
      </section>

      <section
        aria-label="Renderer status"
        className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-xs space-y-2"
      >
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">WebGL2 available</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {webgl2Available ? 'yes' : 'no'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Sky loaded</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.skyOk === null
              ? 'loading…'
              : status.skyOk
                ? 'yes'
                : 'no → flat sky fallback'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Last draw time</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.lastMs === null ? '—' : `${status.lastMs.toFixed(1)} ms`}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">Geometries / Textures</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.geometries} / {status.textures}
          </span>
        </div>
      </section>
    </div>
  );
}
