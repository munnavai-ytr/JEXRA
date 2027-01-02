import { formatFixClock, neutralizeFixText, type FixRegion } from './fixContext';

export interface NormalizedRect {
  nx0: number;
  ny0: number;
  nx1: number;
  ny1: number;
}

export interface RegionHit {
  nodeId: string;
  label: string;
}

export interface RegionSelection {
  rect: NormalizedRect;
  objects: RegionHit[];
  sceneIndex: number;
  timeSec: number;
  nearbyCaption?: string;
  isTap?: boolean;
}

export const TAP_THRESHOLD_PX = 12;
export const GRID_STEP = 0.05;
export const MIN_GRID_SIDE = 3;
export const MAX_GRID_SIDE = 20;
export const MAX_GRID_SAMPLES = 150;
export const MAX_SELECTED_OBJECTS = 12;

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

export function rectFromPoints(
  a: { nx: number; ny: number },
  b: { nx: number; ny: number }
): NormalizedRect {
  const ax = clamp01(a.nx);
  const ay = clamp01(a.ny);
  const bx = clamp01(b.nx);
  const by = clamp01(b.ny);
  return {
    nx0: Math.min(ax, bx),
    ny0: Math.min(ay, by),
    nx1: Math.max(ax, bx),
    ny1: Math.max(ay, by),
  };
}

export function isTapGesture(
  rect: NormalizedRect,
  stageWidthPx: number,
  stageHeightPx: number
): boolean {
  const w = Math.abs(rect.nx1 - rect.nx0) * Math.max(0, stageWidthPx);
  const h = Math.abs(rect.ny1 - rect.ny0) * Math.max(0, stageHeightPx);
  return w < TAP_THRESHOLD_PX && h < TAP_THRESHOLD_PX;
}

export function gridSamplePoints(rect: NormalizedRect): Array<{ nx: number; ny: number }> {
  const nx0 = clamp01(Math.min(rect.nx0, rect.nx1));
  const nx1 = clamp01(Math.max(rect.nx0, rect.nx1));
  const ny0 = clamp01(Math.min(rect.ny0, rect.ny1));
  const ny1 = clamp01(Math.max(rect.ny0, rect.ny1));

  const w = nx1 - nx0;
  const h = ny1 - ny0;

  let cols = Math.min(MAX_GRID_SIDE, Math.max(MIN_GRID_SIDE, Math.ceil(w / GRID_STEP) + 1));
  let rows = Math.min(MAX_GRID_SIDE, Math.max(MIN_GRID_SIDE, Math.ceil(h / GRID_STEP) + 1));

  if (cols * rows > MAX_GRID_SAMPLES) {
    const scale = Math.sqrt(MAX_GRID_SAMPLES / (cols * rows));
    cols = Math.max(1, Math.floor(cols * scale));
    rows = Math.max(1, Math.floor(rows * scale));
    while (cols * rows > MAX_GRID_SAMPLES) {
      if (rows >= cols && rows > 1) rows -= 1;
      else if (cols > 1) cols -= 1;
      else break;
    }
  }

  const pts: Array<{ nx: number; ny: number }> = [];
  for (let r = 0; r < rows; r += 1) {
    const ty = rows === 1 ? 0.5 : (r + 0.5) / rows;
    const ny = clamp01(ny0 + h * ty);
    for (let c = 0; c < cols; c += 1) {
      const tx = cols === 1 ? 0.5 : (c + 0.5) / cols;
      const nx = clamp01(nx0 + w * tx);
      pts.push({ nx, ny });
    }
  }
  return pts;
}

export function aggregateHits(
  hits: readonly (RegionHit | null | undefined)[]
): RegionHit[] {
  const counts = new Map<string, { hit: RegionHit; count: number; firstIndex: number }>();

  for (let i = 0; i < hits.length; i += 1) {
    const raw = hits[i];
    if (!raw || !raw.nodeId) continue;
    const nodeId = raw.nodeId.trim();
    if (!nodeId) continue;
    const existing = counts.get(nodeId);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(nodeId, {
        hit: { nodeId, label: (raw.label || nodeId).trim() },
        count: 1,
        firstIndex: i,
      });
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.firstIndex - b.firstIndex;
    })
    .slice(0, MAX_SELECTED_OBJECTS)
    .map((entry) => entry.hit);
}

export function rectToPercentBox(rect: NormalizedRect): FixRegion {
  const x0 = Math.max(0, Math.min(100, Math.round(clamp01(Math.min(rect.nx0, rect.nx1)) * 100)));
  const y0 = Math.max(0, Math.min(100, Math.round(clamp01(Math.min(rect.ny0, rect.ny1)) * 100)));
  const x1 = Math.max(x0, Math.min(100, Math.round(clamp01(Math.max(rect.nx0, rect.nx1)) * 100)));
  const y1 = Math.max(y0, Math.min(100, Math.round(clamp01(Math.max(rect.ny0, rect.ny1)) * 100)));
  return { x0, y0, x1, y1 };
}

export const MAX_FRIENDLY_LABEL_CHARS = 24;

export function friendlyObjectLabel(raw: string): string {
  let clean = neutralizeFixText(raw);
  if (!clean) return 'Object';
  clean = clean.replace(/\[id=[^\]]*\]/gi, ' ');
  clean = clean.replace(/^(?:prim|mesh|node|obj|object|model|group|asset)\s*[·:\-–—]\s*/i, '');
  clean = clean.replace(/[_\-]+/g, ' ');
  clean = clean.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Object';
  if (clean.length > MAX_FRIENDLY_LABEL_CHARS) {
    clean = clean.slice(0, MAX_FRIENDLY_LABEL_CHARS).trim();
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function formatSelectionTag(objects: readonly RegionHit[]): string {
  const labels = objects
    .map((o) => friendlyObjectLabel(o.label))
    .filter(Boolean);
  if (labels.length === 0) return 'Selected: area';
  if (labels.length === 1) return `Selected: ${labels[0]}`;
  if (labels.length === 2) return `Selected: ${labels[0]}, ${labels[1]}`;
  return `Selected: ${labels[0]}, ${labels[1]} +${labels.length - 2}`;
}

export function formatSelectionLabel(
  selection: Pick<RegionSelection, 'objects' | 'sceneIndex' | 'timeSec'>
): string {
  const tag = formatSelectionTag(selection.objects);
  const sceneNum = Number.isFinite(selection.sceneIndex)
    ? Math.max(1, Math.trunc(selection.sceneIndex) + 1)
    : 1;
  return `${tag} · Scene ${sceneNum} · ${formatFixClock(selection.timeSec)}`;
}
