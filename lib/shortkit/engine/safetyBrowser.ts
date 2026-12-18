import { classifyThrottle, restAfterBurst, type Heat } from './safety';

export type PressureState = 'nominal' | 'fair' | 'serious' | 'critical';

export interface SafetySnapshot {
  heat: Heat;
  pressure: PressureState | null;
  avgFrameMs: number;
  baselineMs: number | null;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  consecutiveHotBursts: number;
}

export interface BurstOptions {
  heatOverride?: Heat;
  signal?: AbortSignal;
  onCoolingTick?: (secondsLeft: number, heat: Heat) => void;
  onHotPause?: (heat: Heat) => Promise<'resume' | 'cancel'>;
}

export interface SafetyGuard {
  beforeJob(kind: string): void;
  report(frameMs: number, dropped?: number): Heat;
  burst(opts?: BurstOptions): Promise<{ heat: Heat; restedMs: number }>;
  snapshot(): SafetySnapshot;
  dispose(): void;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Cancelled');
    err.name = 'AbortError';
    throw err;
  }
}

const sleepMs = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

export function createSafetyGuard(): SafetyGuard {
  let pressure: PressureState | null = null;
  let batteryLevel: number | null = null;
  let batteryCharging: boolean | null = null;

  let baselineMs: number | null = null;
  const baselineSamples: number[] = [];
  const windowSamples: number[] = [];
  let droppedTotal = 0;
  let currentHeat: Heat = 'cool';
  let consecutiveHotBursts = 0;
  let pressureObserver: { disconnect?: () => void } | null = null;

  // Optional Compute Pressure API (Chromium Android / Desktop)
  if (typeof window !== 'undefined') {
    const PO = (
      window as unknown as {
        PressureObserver?: new (
          cb: (records: Array<{ state?: PressureState }>) => void
        ) => { observe: (src: string, opts?: { sampleInterval?: number }) => Promise<void>; disconnect: () => void };
      }
    ).PressureObserver;

    if (typeof PO === 'function') {
      try {
        const obs = new PO((records) => {
          const last = records[records.length - 1];
          if (last?.state) {
            pressure = last.state;
          }
        });
        obs.observe('cpu', { sampleInterval: 1000 }).catch(() => undefined);
        pressureObserver = obs;
      } catch {
        pressureObserver = null;
      }
    }

    // Optional Battery Status API
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener?: (type: string, cb: () => void) => void;
      }>;
    };
    if (typeof nav.getBattery === 'function') {
      nav
        .getBattery()
        .then((bat) => {
          const sync = () => {
            batteryLevel = bat.level;
            batteryCharging = bat.charging;
          };
          sync();
          bat.addEventListener?.('levelchange', sync);
          bat.addEventListener?.('chargingchange', sync);
        })
        .catch(() => undefined);
    }
  }

  const computeAvg = () => {
    if (windowSamples.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < windowSamples.length; i++) sum += windowSamples[i];
    return sum / windowSamples.length;
  };

  const reclassify = (): Heat => {
    const avg = computeAvg();
    currentHeat = classifyThrottle({
      frameMs: avg,
      baselineMs,
      pressure,
      batteryLevel,
      batteryCharging,
      dropped: droppedTotal,
    });
    return currentHeat;
  };

  return {
    beforeJob(_kind: string) {
      windowSamples.length = 0;
      baselineSamples.length = 0;
      baselineMs = null;
      droppedTotal = 0;
      consecutiveHotBursts = 0;
      currentHeat = classifyThrottle({
        frameMs: 0,
        baselineMs: null,
        pressure,
        batteryLevel,
        batteryCharging,
      });
    },

    report(frameMs: number, dropped = 0) {
      if (Number.isFinite(frameMs) && frameMs >= 0) {
        if (baselineMs === null) {
          baselineSamples.push(frameMs);
          if (baselineSamples.length >= 6) {
            // Discard first cold shader compile sample, average next 5
            const warm = baselineSamples.slice(1);
            baselineMs = warm.reduce((a, b) => a + b, 0) / warm.length;
          }
        }
        windowSamples.push(frameMs);
        if (windowSamples.length > 12) windowSamples.shift();
      }
      droppedTotal += Math.max(0, dropped);
      return reclassify();
    },

    async burst(opts?: BurstOptions) {
      throwIfAborted(opts?.signal);
      const heat = opts?.heatOverride ?? reclassify();

      if (heat === 'hot' || heat === 'critical') {
        consecutiveHotBursts++;
      } else {
        consecutiveHotBursts = 0;
      }

      if ((heat === 'critical' || consecutiveHotBursts >= 2) && opts?.onHotPause) {
        const decision = await opts.onHotPause(heat);
        if (decision === 'cancel') {
          const err = new Error('Export paused and cancelled due to device heat.');
          err.name = 'AbortError';
          throw err;
        }
        consecutiveHotBursts = 0;
      }

      const waitMs = restAfterBurst(heat);
      if (waitMs <= 0) {
        await sleepMs(0);
        return { heat, restedMs: 0 };
      }

      const start = performance.now();
      let remaining = waitMs;
      while (remaining > 0) {
        throwIfAborted(opts?.signal);
        opts?.onCoolingTick?.(Math.ceil(remaining / 1000), heat);
        const step = Math.min(250, remaining);
        await sleepMs(step);
        remaining = waitMs - (performance.now() - start);
      }
      opts?.onCoolingTick?.(0, heat);

      return { heat, restedMs: waitMs };
    },

    snapshot(): SafetySnapshot {
      return {
        heat: currentHeat,
        pressure,
        avgFrameMs: computeAvg(),
        baselineMs,
        batteryLevel,
        batteryCharging,
        consecutiveHotBursts,
      };
    },

    dispose() {
      try {
        pressureObserver?.disconnect?.();
      } catch {
        // ignore
      }
      pressureObserver = null;
    },
  };
}
