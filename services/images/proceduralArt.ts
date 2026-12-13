import {
  PROCEDURAL_ART_STYLES,
  type MusicMood,
  type MusicSectionLabel,
  type ProceduralArtStyle,
} from '@/lib/music/types';
import { get2dContext, type Ctx2D } from '@/lib/musicRender/canvasUtil';
import type { CameraTransformState } from '@/lib/musicRender/types';

export { PROCEDURAL_ART_STYLES };
export type { ProceduralArtStyle };

export interface ProceduralArtOptions {
  seed: string;
  mood: MusicMood;
  palette: string[];
  width: number;
  height: number;
  style?: ProceduralArtStyle;
  sceneIndex?: number;
  t?: number;
  sceneProgress?: number;
  beatPulse?: number;
  camera?: CameraTransformState;
  lowEndMode?: boolean;
}

export function hashStringSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 0x9e3779b9;
}

export function createSeededRng(seedInput: string | number): () => number {
  let a = typeof seedInput === 'number' ? seedInput >>> 0 : hashStringSeed(seedInput);
  if (a === 0) a = 0x6d2b79f5;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MOOD_TO_STYLES: Record<MusicMood, ProceduralArtStyle[]> = {
  calm: ['ocean-horizon', 'cloud-sea', 'aurora-ribbons', 'forest-fireflies', 'paper-cut-hills'],
  romantic: ['bokeh-sky', 'falling-petals', 'paper-lanterns', 'mountain-dawn', 'rain-glass'],
  sad: ['rain-glass', 'ocean-horizon', 'ink-watercolor', 'cloud-sea', 'night-city'],
  nostalgic: ['sunset-mountains', 'paper-lanterns', 'falling-petals', 'dust-light-shafts', 'bokeh-sky'],
  hopeful: ['mountain-dawn', 'sunset-mountains', 'cloud-sea', 'dust-light-shafts', 'aurora-ribbons'],
  joyful: ['falling-petals', 'bokeh-sky', 'paper-lanterns', 'flow-field', 'geometric-mandala'],
  energetic: ['neon-grid', 'geometric-prism', 'city-bokeh', 'smoke-embers', 'flow-field'],
  intense: ['smoke-embers', 'neon-grid', 'geometric-prism', 'geometric-mandala', 'night-city'],
  dark: ['night-city', 'rain-glass', 'starry-night', 'smoke-embers', 'city-bokeh'],
  epic: ['mountain-dawn', 'desert-dunes', 'starry-night', 'aurora-ribbons', 'geometric-mandala'],
  dreamy: ['aurora-ribbons', 'starry-night', 'ink-watercolor', 'cloud-sea', 'forest-fireflies'],
};

const ENERGY_HIGH_STYLES: ProceduralArtStyle[] = [
  'neon-grid',
  'geometric-prism',
  'smoke-embers',
  'city-bokeh',
  'geometric-mandala',
  'flow-field',
];

const ENERGY_LOW_STYLES: ProceduralArtStyle[] = [
  'ocean-horizon',
  'cloud-sea',
  'rain-glass',
  'ink-watercolor',
  'forest-fireflies',
  'starry-night',
  'paper-cut-hills',
];

export function selectProceduralStyleForScene(
  mood: MusicMood,
  sceneId: string,
  sceneIndex = 0
): ProceduralArtStyle {
  const candidates = MOOD_TO_STYLES[mood] ?? PROCEDURAL_ART_STYLES;
  const seedHash = hashStringSeed(`${mood}:${sceneId}`);
  return candidates[(sceneIndex + (seedHash % candidates.length)) % candidates.length];
}

/**
 * Assigns diverse procedural styles across a full song timeline:
 * - Enforces a minimum 5-scene gap before reusing any style (when styles remain).
 * - Enforces at most 2 uses within any rolling 60-second window.
 * - Matches mood + section energy + chorus visual callback.
 */
export function selectProceduralStyleSequence(params: {
  scenes: ReadonlyArray<{
    id: string;
    start: number;
    end: number;
    mood: MusicMood;
    energy: number;
    sectionLabel: MusicSectionLabel;
  }>;
  seed: string;
}): ProceduralArtStyle[] {
  const { scenes, seed } = params;
  if (scenes.length === 0) return [];

  const result: ProceduralArtStyle[] = [];
  const lastUsedIdx = new Map<ProceduralArtStyle, number>();
  const usedTimes = new Map<ProceduralArtStyle, number[]>();
  let firstChorusStyle: ProceduralArtStyle | null = null;
  let seenChorus = false;
  let prevSection: MusicSectionLabel | null = null;

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const rand = createSeededRng(`${seed}:style:${sc.id}:${i}`);
    const isChorusStart = sc.sectionLabel === 'chorus' && prevSection !== 'chorus';
    prevSection = sc.sectionLabel;

    // Candidate pool scored by mood, energy, spacing, and rolling 60s quota
    const moodPool = MOOD_TO_STYLES[sc.mood] ?? [];
    let bestStyle: ProceduralArtStyle = PROCEDURAL_ART_STYLES[i % PROCEDURAL_ART_STYLES.length];
    let bestScore = -Infinity;

    for (const style of PROCEDURAL_ART_STYLES) {
      const prevIdx = lastUsedIdx.get(style);
      const gap = prevIdx === undefined ? 999 : i - prevIdx;
      const times = (usedTimes.get(style) ?? []).filter((t) => sc.start - t <= 60);

      let score = 0;
      if (gap < 5) {
        score -= (5 - gap) * 180;
      } else {
        score += Math.min(gap, 16) * 2.2;
      }

      if (times.length >= 2) {
        score -= 220;
      } else if (times.length === 1) {
        score -= 22;
      } else {
        score += 18; // fresh unused bonus
      }

      const moodRank = moodPool.indexOf(style);
      if (moodRank >= 0) {
        score += 32 - moodRank * 4;
      }

      if (sc.energy >= 0.65 && ENERGY_HIGH_STYLES.includes(style)) {
        score += 24;
      } else if (sc.energy <= 0.42 && ENERGY_LOW_STYLES.includes(style)) {
        score += 24;
      } else if (sc.energy > 0.42 && sc.energy < 0.65) {
        score += 8;
      }

      if (sc.sectionLabel === 'bridge' && moodRank < 0) {
        score += 12; // Encourage contrasting look in bridge
      }

      // Chorus callback: give returning chorus opening a gentle affinity for the first chorus look
      // when spacing (>=5 scenes) and rolling window (<=2 in 60s) allow it cleanly.
      if (seenChorus && isChorusStart && firstChorusStyle === style && gap >= 5 && times.length < 2) {
        score += 48;
      }

      // Seeded tie-break
      score += rand() * 14;

      if (score > bestScore) {
        bestScore = score;
        bestStyle = style;
      }
    }

    if (sc.sectionLabel === 'chorus' && !seenChorus) {
      firstChorusStyle = bestStyle;
      seenChorus = true;
    }

    result.push(bestStyle);
    lastUsedIdx.set(bestStyle, i);
    const list = usedTimes.get(bestStyle) ?? [];
    list.push(sc.start);
    usedTimes.set(bestStyle, list);
  }

  return result;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) || 20;
    const g = parseInt(clean[1] + clean[1], 16) || 20;
    const b = parseInt(clean[2] + clean[2], 16) || 28;
    return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [Number.isFinite(r) ? r : 20, Number.isFinite(g) ? g : 24, Number.isFinite(b) ? b : 36];
  }
  return [20, 24, 36];
}

function rgbaStr(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0.5;
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

function normalizePalette(palette: string[]): [string, string, string, string, string] {
  const defaults = ['#0D1420', '#1E3148', '#D97B48', '#F6E2C4', '#F2B84B'];
  return [
    palette[0] || defaults[0],
    palette[1] || defaults[1],
    palette[2] || defaults[2],
    palette[3] || defaults[3],
    palette[4] || defaults[4],
  ];
}

function safeLayerTransform(
  ctx: Ctx2D,
  w: number,
  h: number,
  camera: CameraTransformState | undefined,
  parallaxDepth: number,
  fn: () => void
): void {
  if (!camera) {
    fn();
    return;
  }
  const s = 1 + (camera.scale - 1) * parallaxDepth;
  const tx = camera.txPx * parallaxDepth;
  const ty = camera.tyPx * parallaxDepth;
  const rot = camera.rotRad * parallaxDepth * 0.65;
  ctx.save();
  ctx.translate(w * 0.5 + tx, h * 0.5 + ty);
  if (Math.abs(rot) > 0.0001) {
    ctx.rotate(rot);
  }
  ctx.scale(s, s);
  ctx.translate(-w * 0.5, -h * 0.5);
  fn();
  ctx.restore();
}

function drawPolygonRidge(
  ctx: Ctx2D,
  w: number,
  h: number,
  baseY: number,
  amp: number,
  freq: number,
  phase: number,
  shiftX: number,
  fill: string
): void {
  const step = Math.max(8, Math.round(w / 42));
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(-w * 0.25, h * 1.15);
  for (let x = -w * 0.25; x <= w * 1.25; x += step) {
    const wx = x + shiftX;
    const y =
      baseY -
      Math.abs(Math.sin(wx * freq + phase)) * amp -
      Math.sin(wx * freq * 2.17 + phase * 1.6) * (amp * 0.36);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w * 1.25, h * 1.15);
  ctx.closePath();
  ctx.fill();
}

/**
 * Draws any of 18 seeded multi-layer parallax procedural families continuously in time t.
 * Uses only basic Canvas 2D primitives compatible with OffscreenCanvas and test mocks (zero ctx.filter).
 */
export function drawAnimatedProceduralScene(
  ctx: Ctx2D,
  opts: ProceduralArtOptions
): ProceduralArtStyle {
  const w = Math.max(64, Math.round(opts.width));
  const h = Math.max(64, Math.round(opts.height));
  const style =
    opts.style ?? selectProceduralStyleForScene(opts.mood, opts.seed, opts.sceneIndex ?? 0);
  const pal = normalizePalette(opts.palette);
  const t = Number.isFinite(opts.t) ? (opts.t as number) : 1.25;
  const u = Number.isFinite(opts.sceneProgress) ? Math.max(0, Math.min(1, opts.sceneProgress as number)) : 0.5;
  const pulse = Number.isFinite(opts.beatPulse) ? Math.max(1, opts.beatPulse as number) : 1;
  const pulseBoost = Math.min(0.25, (pulse - 1) * 7.5);
  const densityScale = opts.lowEndMode ? 0.65 : 1;
  const rand = createSeededRng(`${style}:${opts.seed}:${opts.mood}`);

  // Layer 0: Base atmospheric backdrop (fixed + gentle sky drift)
  const bg = ctx.createLinearGradient(0, 0, w * 0.28, h);
  bg.addColorStop(0, pal[0]);
  bg.addColorStop(0.54, pal[1]);
  bg.addColorStop(1, pal[0]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  switch (style) {
    case 'bokeh-sky': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.2, () => {
        const g = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.max(w, h) * 0.72);
        g.addColorStop(0, rgbaStr(pal[4], 0.34 + pulseBoost * 0.5));
        g.addColorStop(0.55, rgbaStr(pal[2], 0.16));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.7, () => {
        const count = Math.round(32 * densityScale);
        for (let i = 0; i < count; i++) {
          const bx = rand();
          const by = rand();
          const vx = (rand() - 0.5) * 0.03;
          const vy = -0.015 - rand() * 0.025;
          const cx = (((bx + vx * t) % 1.2) + 1.2) % 1.2 * w - w * 0.1;
          const cy = (((by + vy * t) % 1.2) + 1.2) % 1.2 * h - h * 0.1;
          const r = (0.03 + rand() * 0.1) * Math.min(w, h) * (1 + pulseBoost * 0.35);
          const col = pal[2 + (i % 3)];
          const a = 0.1 + rand() * 0.22;
          const og = ctx.createRadialGradient(cx, cy, r * 0.06, cx, cy, r);
          og.addColorStop(0, rgbaStr(col, a * 1.15));
          og.addColorStop(0.75, rgbaStr(col, a * 0.45));
          og.addColorStop(1, rgbaStr(col, 0));
          ctx.fillStyle = og;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }

    case 'sunset-mountains':
    case 'mountain-dawn': {
      const isDawn = style === 'mountain-dawn';
      const sunX = w * (isDawn ? 0.28 + rand() * 0.44 : 0.35 + rand() * 0.3);
      const sunY = h * ((isDawn ? 0.54 : 0.44) - u * 0.06);
      const sunR = Math.min(w, h) * (isDawn ? 0.2 : 0.25);

      safeLayerTransform(ctx, w, h, opts.camera, 0.18, () => {
        const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
        sky.addColorStop(0, pal[0]);
        sky.addColorStop(0.6, pal[isDawn ? 2 : 1]);
        sky.addColorStop(1, pal[isDawn ? 3 : 2]);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h * 0.75);

        const sunGrad = ctx.createRadialGradient(sunX, sunY, sunR * 0.1, sunX, sunY, sunR * 2.5);
        sunGrad.addColorStop(0, rgbaStr(pal[3], 0.94));
        sunGrad.addColorStop(0.32, rgbaStr(pal[4], 0.56 + pulseBoost * 0.3));
        sunGrad.addColorStop(0.7, rgbaStr(pal[2], 0.22));
        sunGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sunGrad;
        ctx.fillRect(0, 0, w, h);

        ctx.fillStyle = rgbaStr(pal[3], 0.9);
        ctx.beginPath();
        ctx.arc(sunX, sunY, sunR * 0.42, 0, Math.PI * 2);
        ctx.fill();
      });

      const layers = isDawn ? 5 : 4;
      for (let layer = 0; layer < layers; layer++) {
        const depth = 0.3 + layer * 0.16;
        const baseY = h * (0.48 + layer * 0.1);
        const amp = h * (0.1 - layer * 0.012);
        const freq = 0.0036 + layer * 0.0022;
        const phase = rand() * 12;
        const ridgeCol = layer === 0 ? pal[2] : layer <= 2 ? pal[1] : pal[0];
        safeLayerTransform(ctx, w, h, opts.camera, depth, () => {
          drawPolygonRidge(
            ctx,
            w,
            h,
            baseY,
            amp,
            freq,
            phase,
            t * (6 + layer * 5),
            rgbaStr(ridgeCol, 0.55 + layer * 0.12)
          );
        });
      }
      break;
    }

    case 'night-city':
    case 'city-bokeh': {
      const horizon = h * 0.6;
      const isBokehCity = style === 'city-bokeh';
      safeLayerTransform(ctx, w, h, opts.camera, 0.2, () => {
        const sky = ctx.createLinearGradient(0, 0, 0, horizon);
        sky.addColorStop(0, pal[0]);
        sky.addColorStop(1, rgbaStr(pal[2], 0.42));
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, horizon);
      });

      safeLayerTransform(ctx, w, h, opts.camera, 0.52, () => {
        let bx = -w * 0.06;
        while (bx < w * 1.06) {
          const bw = w * (0.06 + rand() * 0.085);
          const bh = h * (0.14 + rand() * 0.34);
          const by = horizon - bh;
          ctx.fillStyle = rgbaStr(pal[0], isBokehCity ? 0.72 : 0.92);
          ctx.fillRect(bx, by, bw - 2, bh + 4);
          const cols = Math.max(2, Math.floor(bw / 16));
          const rows = Math.max(3, Math.floor(bh / 18));
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              if (rand() > 0.34) continue;
              const flicker = 0.55 + 0.45 * Math.sin(t * 2.2 + r * 1.7 + c * 3.1);
              const winCol = (r + c) % 3 === 0 ? pal[4] : pal[3];
              ctx.fillStyle = rgbaStr(winCol, (0.35 + rand() * 0.4) * flicker);
              ctx.fillRect(bx + 4 + c * ((bw - 10) / cols), by + 6 + r * ((bh - 12) / rows), 4, 6);
            }
          }
          bx += bw * 0.92;
        }
      });

      safeLayerTransform(ctx, w, h, opts.camera, 0.85, () => {
        const road = ctx.createLinearGradient(0, horizon, 0, h);
        road.addColorStop(0, rgbaStr(pal[1], 0.9));
        road.addColorStop(1, rgbaStr(pal[0], 0.98));
        ctx.fillStyle = road;
        ctx.fillRect(0, horizon, w, h - horizon);

        const streakCount = Math.round((isBokehCity ? 36 : 28) * densityScale);
        for (let i = 0; i < streakCount; i++) {
          const base = rand();
          const dir = i % 2 === 0 ? 1 : -1;
          const x = (((base + dir * t * (0.03 + rand() * 0.06)) % 1.2) + 1.2) % 1.2 * w - w * 0.1;
          const y = horizon + 4 + rand() * (h - horizon - 8);
          const col = pal[i % 2 === 0 ? 4 : 2];
          if (isBokehCity) {
            const rad = (0.02 + rand() * 0.055) * Math.min(w, h) * (1 + pulseBoost * 0.25);
            const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
            g.addColorStop(0, rgbaStr(col, 0.48));
            g.addColorStop(1, rgbaStr(col, 0));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(x, y, rad, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = rgbaStr(col, 0.25 + rand() * 0.25);
            ctx.fillRect(x - 16, y, 18 + rand() * 42, 2.5);
          }
        }
      });
      break;
    }

    case 'ocean-horizon': {
      const horizon = h * 0.53;
      const moonX = w * (0.36 + rand() * 0.28);
      const moonY = horizon * 0.5;
      const moonR = Math.min(w, h) * 0.11;

      safeLayerTransform(ctx, w, h, opts.camera, 0.18, () => {
        const sky = ctx.createLinearGradient(0, 0, 0, horizon);
        sky.addColorStop(0, pal[0]);
        sky.addColorStop(0.65, pal[1]);
        sky.addColorStop(1, pal[2]);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, horizon);

        const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.15, moonX, moonY, moonR * 3);
        halo.addColorStop(0, rgbaStr(pal[3], 0.78));
        halo.addColorStop(0.45, rgbaStr(pal[4], 0.28 + pulseBoost * 0.2));
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, w, horizon);

        ctx.fillStyle = rgbaStr(pal[3], 0.94);
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR * 0.52, 0, Math.PI * 2);
        ctx.fill();
      });

      safeLayerTransform(ctx, w, h, opts.camera, 0.68, () => {
        const sea = ctx.createLinearGradient(0, horizon, 0, h);
        sea.addColorStop(0, pal[1]);
        sea.addColorStop(1, pal[0]);
        ctx.fillStyle = sea;
        ctx.fillRect(0, horizon, w, h - horizon);

        const rows = Math.round(52 * densityScale);
        for (let i = 0; i < rows; i++) {
          const prog = i / rows;
          const y = horizon + prog * (h - horizon);
          const sway = Math.sin(t * 1.9 + prog * 14) * w * (0.015 + prog * 0.03);
          const spread = (0.04 + prog * 0.26) * w;
          const sx = moonX + sway + (rand() - 0.5) * spread;
          const sw = (0.04 + prog * 0.13) * w * (0.45 + 0.55 * Math.sin(t + i));
          ctx.fillStyle = rgbaStr(pal[3], 0.16 + prog * 0.28);
          ctx.fillRect(sx - Math.abs(sw) * 0.5, y, Math.abs(sw), 1.6 + prog * 2.4);
        }
      });
      break;
    }

    case 'rain-glass': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.25, () => {
        const blobs = Math.round(18 * densityScale);
        for (let i = 0; i < blobs; i++) {
          const bx = rand() * w;
          const by = rand() * h;
          const br = (0.06 + rand() * 0.14) * Math.min(w, h);
          const col = i % 3 === 0 ? pal[4] : i % 2 === 0 ? pal[2] : pal[3];
          const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
          g.addColorStop(0, rgbaStr(col, 0.36));
          g.addColorStop(0.65, rgbaStr(col, 0.12));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      safeLayerTransform(ctx, w, h, opts.camera, 0.85, () => {
        const streaks = Math.round(64 * densityScale);
        for (let i = 0; i < streaks; i++) {
          const bx = rand() * w;
          const speed = 0.22 + rand() * 0.35;
          const ry = (((rand() + t * speed) % 1.15) * h) - h * 0.08;
          const len = 18 + rand() * 58;
          ctx.strokeStyle = rgbaStr(pal[3], 0.1 + rand() * 0.2);
          ctx.lineWidth = 1 + rand() * 1.4;
          ctx.beginPath();
          ctx.moveTo(bx, ry);
          ctx.lineTo(bx - 5, ry + len);
          ctx.stroke();
        }
      });
      break;
    }

    case 'starry-night': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.2, () => {
        for (let i = 0; i < 6; i++) {
          const nx = w * (0.15 + rand() * 0.7);
          const ny = h * (0.15 + rand() * 0.7);
          const nr = Math.max(w, h) * (0.28 + rand() * 0.22);
          const col = i % 2 === 0 ? pal[2] : pal[4];
          const neb = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
          neb.addColorStop(0, rgbaStr(col, 0.25 + pulseBoost * 0.2));
          neb.addColorStop(0.55, rgbaStr(pal[1], 0.12));
          neb.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = neb;
          ctx.fillRect(0, 0, w, h);
        }
      });

      safeLayerTransform(ctx, w, h, opts.camera, 0.65, () => {
        const count = Math.round(130 * densityScale);
        for (let i = 0; i < count; i++) {
          const sx = rand() * w;
          const sy = rand() * h;
          const sr = 0.8 + rand() * 2.2;
          const tw = 0.5 + 0.5 * Math.sin(t * (1.8 + rand() * 3) + i);
          ctx.fillStyle = rgbaStr(pal[3], (0.25 + rand() * 0.7) * tw);
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }

    case 'flow-field':
    case 'aurora-ribbons': {
      const isAurora = style === 'aurora-ribbons';
      safeLayerTransform(ctx, w, h, opts.camera, 0.4, () => {
        const ribbons = Math.round((isAurora ? 10 : 13) * densityScale);
        for (let r = 0; r < ribbons; r++) {
          const yBase = (isAurora ? 0.16 + (r / ribbons) * 0.56 : 0.1 + (r / ribbons) * 0.8) * h;
          const amp = h * (0.05 + rand() * 0.09);
          const freq = 0.0038 + rand() * 0.0045;
          const phase = rand() * Math.PI * 2 + t * (0.45 + r * 0.06);
          const col = pal[2 + (r % 3)];
          ctx.strokeStyle = rgbaStr(col, (isAurora ? 0.18 : 0.15) + rand() * 0.18 + pulseBoost * 0.15);
          ctx.lineWidth = (isAurora ? 14 : 8) + rand() * 22;
          ctx.beginPath();
          const step = Math.max(8, Math.round(w / 36));
          for (let x = 0; x <= w; x += step) {
            const y =
              yBase +
              Math.sin(x * freq + phase) * amp +
              Math.cos(x * freq * 0.55 - phase * 0.7) * (amp * 0.45);
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      });
      break;
    }

    case 'geometric-prism': {
      const cx = w * (0.42 + rand() * 0.16);
      const cy = h * (0.4 + rand() * 0.18);
      safeLayerTransform(ctx, w, h, opts.camera, 0.55, () => {
        const shards = Math.round(18 * densityScale);
        for (let i = 0; i < shards; i++) {
          const spin = t * (0.14 + (i % 3) * 0.05);
          const a1 = (i / shards) * Math.PI * 2 + rand() * 0.25 + spin;
          const a2 = a1 + 0.22 + rand() * 0.34;
          const len = Math.max(w, h) * (0.45 + rand() * 0.55);
          const col = pal[1 + (i % 4)];
          const sg = ctx.createLinearGradient(
            cx,
            cy,
            cx + Math.cos((a1 + a2) * 0.5) * len,
            cy + Math.sin((a1 + a2) * 0.5) * len
          );
          sg.addColorStop(0, rgbaStr(col, 0.34 + pulseBoost * 0.35));
          sg.addColorStop(1, rgbaStr(col, 0.02));
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a1) * len, cy + Math.sin(a1) * len);
          ctx.lineTo(cx + Math.cos(a2) * len, cy + Math.sin(a2) * len);
          ctx.closePath();
          ctx.fill();
        }
      });
      break;
    }

    case 'paper-lanterns': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.22, () => {
        const g = ctx.createRadialGradient(w * 0.5, h * 0.7, 0, w * 0.5, h * 0.7, Math.max(w, h) * 0.75);
        g.addColorStop(0, rgbaStr(pal[2], 0.3));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.78, () => {
        const count = Math.round(24 * densityScale);
        for (let i = 0; i < count; i++) {
          const scaleD = 0.4 + rand() * 0.9;
          const speed = 0.03 + rand() * 0.055;
          const sway = Math.sin(t * (0.9 + rand() * 0.8) + i) * w * 0.02;
          const lx = rand() * w + sway;
          const ly = h * 1.1 - (((rand() + t * speed) % 1.2) * h);
          const rw = (10 + scaleD * 14) * (1 + pulseBoost * 0.2);
          const rh = rw * 1.35;
          const halo = ctx.createRadialGradient(lx, ly, rw * 0.2, lx, ly, rw * 2.2);
          halo.addColorStop(0, rgbaStr(pal[4], 0.42));
          halo.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(lx, ly, rw * 2.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = rgbaStr(pal[3], 0.82);
          ctx.fillRect(lx - rw * 0.5, ly - rh * 0.5, rw, rh);
        }
      });
      break;
    }

    case 'desert-dunes': {
      const sunX = w * (0.62 - u * 0.14);
      const sunY = h * (0.28 + u * 0.08);
      const sunR = Math.min(w, h) * 0.18;
      safeLayerTransform(ctx, w, h, opts.camera, 0.2, () => {
        const sunG = ctx.createRadialGradient(sunX, sunY, sunR * 0.1, sunX, sunY, sunR * 2.4);
        sunG.addColorStop(0, rgbaStr(pal[3], 0.9));
        sunG.addColorStop(0.45, rgbaStr(pal[4], 0.45));
        sunG.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sunG;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = rgbaStr(pal[3], 0.88);
        ctx.beginPath();
        ctx.arc(sunX, sunY, sunR * 0.45, 0, Math.PI * 2);
        ctx.fill();
      });
      for (let d = 0; d < 4; d++) {
        const depth = 0.35 + d * 0.18;
        const baseY = h * (0.48 + d * 0.12);
        const col = d % 2 === 0 ? pal[2] : pal[1];
        const phase = rand() * 8;
        safeLayerTransform(ctx, w, h, opts.camera, depth, () => {
          drawPolygonRidge(ctx, w, h, baseY, h * 0.075, 0.0028 + d * 0.001, phase, t * (4 + d * 4), rgbaStr(col, 0.6 + d * 0.1));
        });
      }
      break;
    }

    case 'forest-fireflies': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.45, () => {
        // Silhouette pine ridges
        drawPolygonRidge(ctx, w, h, h * 0.64, h * 0.1, 0.015, rand() * 5, t * 4, rgbaStr(pal[0], 0.82));
        drawPolygonRidge(ctx, w, h, h * 0.78, h * 0.12, 0.022, rand() * 7, t * 7, rgbaStr(pal[0], 0.94));
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.9, () => {
        const count = Math.round(36 * densityScale);
        for (let i = 0; i < count; i++) {
          const fx = (((rand() + Math.sin(t * 0.45 + i) * 0.05) % 1) + 1) % 1 * w;
          const fy = (((rand() + Math.cos(t * 0.35 + i * 1.7) * 0.05) % 1) + 1) % 1 * h;
          const glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 3 + i * 2.1));
          const r = (6 + rand() * 14) * (1 + pulseBoost * 0.35);
          const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
          g.addColorStop(0, rgbaStr(pal[4], glow * 0.85));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(fx, fy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }

    case 'geometric-mandala': {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const maxR = Math.min(w, h) * 0.44;
      safeLayerTransform(ctx, w, h, opts.camera, 0.6, () => {
        const rings = 4;
        for (let r = 0; r < rings; r++) {
          const rad = maxR * (0.28 + r * 0.22) * (1 + pulseBoost * 0.18);
          const petals = 8 + r * 4;
          const rotOffset = t * (r % 2 === 0 ? 0.28 : -0.22) + r;
          ctx.strokeStyle = rgbaStr(pal[2 + (r % 3)], 0.34 + r * 0.12);
          ctx.lineWidth = 2 + (rings - r) * 0.8;
          ctx.beginPath();
          for (let p = 0; p <= petals; p++) {
            const ang = (p / petals) * Math.PI * 2 + rotOffset;
            const px = cx + Math.cos(ang) * rad;
            const py = cy + Math.sin(ang) * rad;
            if (p === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();

          for (let p = 0; p < petals; p++) {
            const ang = (p / petals) * Math.PI * 2 + rotOffset;
            ctx.fillStyle = rgbaStr(pal[4 - (r % 3)], 0.25);
            ctx.beginPath();
            ctx.arc(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad, 4 + r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
      break;
    }

    case 'ink-watercolor': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.5, () => {
        const washes = Math.round(16 * densityScale);
        for (let i = 0; i < washes; i++) {
          const wx = w * (0.1 + rand() * 0.8) + Math.sin(t * 0.3 + i) * w * 0.04;
          const wy = h * (0.1 + rand() * 0.8) + Math.cos(t * 0.25 + i) * h * 0.04;
          const wr = Math.min(w, h) * (0.18 + rand() * 0.25) * (1 + pulseBoost * 0.2);
          const col = pal[1 + (i % 4)];
          const g = ctx.createRadialGradient(wx, wy, wr * 0.12, wx, wy, wr);
          g.addColorStop(0, rgbaStr(col, 0.28));
          g.addColorStop(0.65, rgbaStr(col, 0.14));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(wx, wy, wr, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }

    case 'dust-light-shafts': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.35, () => {
        for (let s = 0; s < 5; s++) {
          const topX = w * (0.12 + s * 0.18) + Math.sin(t * 0.4 + s) * w * 0.03;
          const botX = topX + w * 0.22;
          const beamW = w * (0.09 + (s % 2) * 0.05);
          const col = s % 2 === 0 ? pal[4] : pal[3];
          const lg = ctx.createLinearGradient(topX, 0, botX, h);
          lg.addColorStop(0, rgbaStr(col, 0.32 + pulseBoost * 0.25));
          lg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.moveTo(topX, 0);
          ctx.lineTo(topX + beamW, 0);
          ctx.lineTo(botX + beamW * 1.5, h);
          ctx.lineTo(botX, h);
          ctx.closePath();
          ctx.fill();
        }
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.88, () => {
        const specks = Math.round(48 * densityScale);
        for (let i = 0; i < specks; i++) {
          const sx = (((rand() + t * (0.015 + rand() * 0.02)) % 1) * w);
          const sy = (((rand() + Math.sin(t + i) * 0.04) % 1 + 1) % 1) * h;
          ctx.fillStyle = rgbaStr(pal[3], 0.22 + rand() * 0.45);
          ctx.beginPath();
          ctx.arc(sx, sy, 1 + rand() * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }

    case 'neon-grid': {
      const horizon = h * 0.48;
      safeLayerTransform(ctx, w, h, opts.camera, 0.22, () => {
        const sunR = Math.min(w, h) * 0.2;
        const g = ctx.createRadialGradient(w * 0.5, horizon * 0.72, 0, w * 0.5, horizon * 0.72, sunR * 2);
        g.addColorStop(0, rgbaStr(pal[4], 0.85));
        g.addColorStop(0.45, rgbaStr(pal[2], 0.4));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, horizon);
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.75, () => {
        const floor = ctx.createLinearGradient(0, horizon, 0, h);
        floor.addColorStop(0, rgbaStr(pal[0], 0.94));
        floor.addColorStop(1, rgbaStr(pal[1], 0.96));
        ctx.fillStyle = floor;
        ctx.fillRect(0, horizon, w, h - horizon);

        ctx.strokeStyle = rgbaStr(pal[4], 0.45 + pulseBoost * 0.35);
        ctx.lineWidth = 1.5;
        // Perspective radial lines
        for (let i = -8; i <= 8; i++) {
          const xTop = w * 0.5 + i * w * 0.035;
          const xBot = w * 0.5 + i * w * 0.16;
          ctx.beginPath();
          ctx.moveTo(xTop, horizon);
          ctx.lineTo(xBot, h);
          ctx.stroke();
        }
        // Moving horizontal perspective bars
        const rows = 10;
        const scroll = (t * 1.4) % 1;
        for (let r = 0; r < rows; r++) {
          const p = Math.pow((r + scroll) / rows, 1.85);
          const y = horizon + p * (h - horizon);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      });
      break;
    }

    case 'falling-petals': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.85, () => {
        const petals = Math.round(40 * densityScale);
        for (let i = 0; i < petals; i++) {
          const px = (((rand() + Math.sin(t * 0.8 + i) * 0.08 + t * 0.025) % 1.1) * w);
          const py = (((rand() + t * (0.08 + rand() * 0.09)) % 1.15) * h) - h * 0.08;
          const pr = (4 + rand() * 7) * (1 + pulseBoost * 0.25);
          const col = i % 3 === 0 ? pal[4] : i % 2 === 0 ? pal[3] : pal[2];
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(t * (0.8 + (i % 4) * 0.3) + i);
          ctx.fillStyle = rgbaStr(col, 0.42 + rand() * 0.4);
          ctx.beginPath();
          ctx.moveTo(0, -pr);
          ctx.lineTo(pr * 0.7, 0);
          ctx.lineTo(0, pr);
          ctx.lineTo(-pr * 0.7, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      });
      break;
    }

    case 'paper-cut-hills': {
      for (let layer = 0; layer < 5; layer++) {
        const depth = 0.25 + layer * 0.16;
        const baseY = h * (0.36 + layer * 0.13);
        const col = pal[Math.min(4, layer)];
        const phase = rand() * 9;
        safeLayerTransform(ctx, w, h, opts.camera, depth, () => {
          drawPolygonRidge(ctx, w, h, baseY, h * 0.085, 0.004 + layer * 0.0014, phase, t * (5 + layer * 4), rgbaStr(col, 0.88));
        });
      }
      break;
    }

    case 'smoke-embers': {
      safeLayerTransform(ctx, w, h, opts.camera, 0.4, () => {
        for (let i = 0; i < 8; i++) {
          const sx = w * (0.1 + rand() * 0.8) + Math.sin(t * 0.4 + i) * w * 0.05;
          const sy = h * (0.2 + rand() * 0.7) - (t * 18) % (h * 0.25);
          const sr = Math.min(w, h) * (0.16 + rand() * 0.18);
          const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
          g.addColorStop(0, rgbaStr(pal[2], 0.24));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.9, () => {
        const embers = Math.round(52 * densityScale);
        for (let i = 0; i < embers; i++) {
          const ex = (((rand() + Math.sin(t * 1.4 + i) * 0.04) % 1) + 1) % 1 * w;
          const ey = h * 1.05 - (((rand() + t * (0.12 + rand() * 0.18)) % 1.15) * h);
          const er = 1.5 + rand() * 3.5;
          ctx.fillStyle = rgbaStr(i % 2 === 0 ? pal[4] : pal[2], 0.55 + pulseBoost * 0.35);
          ctx.beginPath();
          ctx.arc(ex, ey, er, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }

    case 'cloud-sea':
    default: {
      safeLayerTransform(ctx, w, h, opts.camera, 0.25, () => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, pal[0]);
        g.addColorStop(0.55, pal[2]);
        g.addColorStop(1, pal[1]);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      });
      safeLayerTransform(ctx, w, h, opts.camera, 0.72, () => {
        const puffs = Math.round(28 * densityScale);
        for (let i = 0; i < puffs; i++) {
          const row = i % 4;
          const cx = (((rand() + t * (0.015 + row * 0.008)) % 1.3) * w) - w * 0.15;
          const cy = h * (0.48 + row * 0.13) + Math.sin(t * 0.5 + i) * 6;
          const cr = Math.min(w, h) * (0.12 + rand() * 0.14);
          const col = row % 2 === 0 ? pal[3] : pal[4];
          const cg = ctx.createRadialGradient(cx, cy, cr * 0.1, cx, cy, cr);
          cg.addColorStop(0, rgbaStr(col, 0.32));
          cg.addColorStop(0.7, rgbaStr(pal[1], 0.14));
          cg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(cx, cy, cr, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      break;
    }
  }

  return style;
}

export function drawProceduralArtToContext(
  ctx: Ctx2D,
  opts: ProceduralArtOptions
): ProceduralArtStyle {
  return drawAnimatedProceduralScene(ctx, opts);
}

export function createProceduralArtCanvas(opts: ProceduralArtOptions): {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  styleUsed: ProceduralArtStyle;
} {
  const w = Math.max(64, Math.round(opts.width));
  const h = Math.max(64, Math.round(opts.height));
  let canvas: HTMLCanvasElement | OffscreenCanvas;
  if (typeof document !== 'undefined') {
    const el = document.createElement('canvas');
    el.width = w;
    el.height = h;
    canvas = el;
  } else {
    canvas = new OffscreenCanvas(w, h);
  }
  const ctx = get2dContext(canvas);
  if (!ctx) {
    throw new Error('Could not initialize 2D context for procedural art.');
  }
  const styleUsed = drawProceduralArtToContext(ctx, opts);
  return { canvas, styleUsed };
}
