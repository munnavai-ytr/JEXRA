import type { FrameTimings, LayerFlags, ShadowRes } from './types';

export interface PerfConfig {
  id: string;
  label: string;
  scale: number;
  shadow: ShadowRes;
  antialias: boolean;
  layers: LayerFlags;
}

export interface PerfRow {
  id: string;
  label: string;
  avgMs: number;
  updateMs: number;
  charsMs: number;
  renderMs: number;
  gpuMs: number;
}

const ALL_LAYERS: LayerFlags = {
  sky: true,
  sea: true,
  ship: true,
  chars: true,
  ink: true,
  hull: true,
  sails: true,
  rigging: true,
  lanterns: true,
  deckProps: true,
  skipShipUpdate: false,
};

export const PERF_LAB_CONFIGS: PerfConfig[] = [
  { id: 'baseline', label: 'baseline (1080, 4096, AA)', scale: 1, shadow: 4096, antialias: true, layers: { ...ALL_LAYERS } },
  { id: 'half-res', label: 'half-res (540, 2048, AA)', scale: 0.5, shadow: 2048, antialias: true, layers: { ...ALL_LAYERS } },
  { id: 'no-aa', label: 'no-AA (540, 2048)', scale: 0.5, shadow: 2048, antialias: false, layers: { ...ALL_LAYERS } },
  { id: 'shadow-1024', label: 'shadow 1024 (540, no-AA)', scale: 0.5, shadow: 1024, antialias: false, layers: { ...ALL_LAYERS } },
  { id: 'shadow-off', label: 'shadow off (540, no-AA)', scale: 0.5, shadow: 0, antialias: false, layers: { ...ALL_LAYERS } },
  { id: 'no-ink', label: 'no ink (540, no-AA)', scale: 0.5, shadow: 2048, antialias: false, layers: { ...ALL_LAYERS, ink: false } },
  { id: 'no-chars', label: 'no chars (540, no-AA)', scale: 0.5, shadow: 2048, antialias: false, layers: { ...ALL_LAYERS, chars: false } },
  { id: 'no-sea', label: 'no sea (540, no-AA)', scale: 0.5, shadow: 2048, antialias: false, layers: { ...ALL_LAYERS, sea: false } },
  { id: 'no-sky', label: 'no sky (540, no-AA)', scale: 0.5, shadow: 2048, antialias: false, layers: { ...ALL_LAYERS, sky: false } },
  { id: 'ship-only', label: 'ship only (540, no-AA)', scale: 0.5, shadow: 2048, antialias: false, layers: { ...ALL_LAYERS, sky: false, sea: false, ship: true, chars: false, ink: true } },
];

export const PERF_LAB_CONFIGS_PHONE: PerfConfig[] = PERF_LAB_CONFIGS.filter(
  (cfg) => cfg.id !== 'baseline'
);

export const PERF_FRAMES: number[] = Array.from({ length: 30 }, (_, i) => 100 + i);
export const PERF_WARMUP_COUNT = 3;

export interface PerfSample {
  totalMs: number;
  timings: FrameTimings | null;
}

export function aggregatePerfSamples(
  id: string,
  label: string,
  samples: PerfSample[],
  discardFirst = PERF_WARMUP_COUNT
): PerfRow {
  const kept = samples.slice(Math.max(0, discardFirst));
  const n = kept.length || 1;
  let total = 0;
  let upd = 0;
  let chars = 0;
  let render = 0;
  let gpu = 0;

  for (const s of kept) {
    total += s.totalMs;
    if (s.timings) {
      upd += s.timings.update;
      chars += s.timings.chars;
      render += s.timings.render;
      gpu += s.timings.gpu ?? s.timings.render;
    }
  }

  return {
    id,
    label,
    avgMs: total / n,
    updateMs: upd / n,
    charsMs: chars / n,
    renderMs: render / n,
    gpuMs: gpu / n,
  };
}

export function formatPerfTable(rows: PerfRow[]): string {
  const padR = (s: string, w: number) => s.padEnd(w, ' ');
  const padL = (s: string, w: number) => s.padStart(w, ' ');
  const header = `${padR('config', 26)} ${padL('avg', 7)} ${padL('upd', 6)} ${padL('chr', 6)} ${padL('rnd', 6)} ${padL('gpu', 7)}`;
  const sep = '-'.repeat(header.length);
  const body = rows.map((r) =>
    `${padR(r.label.slice(0, 26), 26)} ${padL(r.avgMs.toFixed(1), 7)} ${padL(r.updateMs.toFixed(1), 6)} ${padL(r.charsMs.toFixed(1), 6)} ${padL(r.renderMs.toFixed(1), 6)} ${padL(r.gpuMs.toFixed(1), 7)}`
  );
  return [header, sep, ...body].join('\n');
}

export interface LayerDeterminismPreset {
  id:
    | 'all'
    | 'no-chars'
    | 'no-sea'
    | 'no-ship'
    | 'only-hull'
    | 'only-sails'
    | 'only-rigging'
    | 'only-lanterns'
    | 'only-deck-props'
    | 'all-ship'
    | 'ship-no-update';
  label: string;
  layers: LayerFlags;
}

export const LAYER_DETERMINISM_PRESETS: LayerDeterminismPreset[] = [
  { id: 'all', label: 'all layers', layers: { ...ALL_LAYERS } },
  { id: 'no-chars', label: 'no chars', layers: { ...ALL_LAYERS, chars: false } },
  { id: 'no-sea', label: 'no sea', layers: { ...ALL_LAYERS, sea: false } },
  { id: 'no-ship', label: 'no ship', layers: { ...ALL_LAYERS, ship: false, ink: false } },
];

const NO_SHIP_PARTS = {
  hull: false,
  sails: false,
  rigging: false,
  lanterns: false,
  deckProps: false,
  skipShipUpdate: false,
} as const;

export const SHIP_SUBLAYER_DETERMINISM_PRESETS: LayerDeterminismPreset[] = [
  {
    id: 'only-hull',
    label: 'only hull',
    layers: { ...ALL_LAYERS, sea: false, chars: false, ...NO_SHIP_PARTS, hull: true },
  },
  {
    id: 'only-sails',
    label: 'only sails',
    layers: { ...ALL_LAYERS, sea: false, chars: false, ...NO_SHIP_PARTS, sails: true },
  },
  {
    id: 'only-rigging',
    label: 'only rigging',
    layers: { ...ALL_LAYERS, sea: false, chars: false, ...NO_SHIP_PARTS, rigging: true },
  },
  {
    id: 'only-lanterns',
    label: 'only lanterns',
    layers: { ...ALL_LAYERS, sea: false, chars: false, ...NO_SHIP_PARTS, lanterns: true },
  },
  {
    id: 'only-deck-props',
    label: 'only deck props',
    layers: { ...ALL_LAYERS, sea: false, chars: false, ...NO_SHIP_PARTS, deckProps: true },
  },
  {
    id: 'all-ship',
    label: 'all ship',
    layers: { ...ALL_LAYERS, sea: false, chars: false },
  },
  {
    id: 'ship-no-update',
    label: 'ship without update',
    layers: { ...ALL_LAYERS, sea: false, chars: false, skipShipUpdate: true },
  },
];
