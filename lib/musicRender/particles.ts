import type { MusicEffectType } from '@/lib/music/types';

export const PARTICLE_EFFECT_TYPES = new Set<MusicEffectType>([
  'dust',
  'petals',
  'snow',
  'rain',
  'embers',
  'sparkles',
  'stars',
]);

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash01(seed: number, index: number, salt: number): number {
  const s = Math.sin(seed * 12.9898 + index * 78.233 + salt * 37.719) * 43758.5453;
  return fract(s);
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * Closed-form deterministic particle renderer: f(seed, t, beatPulse) with zero mutable state.
 * Guarantees seeking in Preview produces the exact same frame as sequential Export.
 */
export function drawDeterministicParticles(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  effects: MusicEffectType[];
  seed: number;
  t: number;
  beatPulse: number;
  energy: number;
  width: number;
  height: number;
  lowEndMode: boolean;
  palette: [string, string, string, string, string];
}): void {
  const { ctx, effects, seed, t, beatPulse, energy, width, height, lowEndMode, palette } =
    params;

  const activeParticles = effects.filter((e) => PARTICLE_EFFECT_TYPES.has(e));
  if (activeParticles.length === 0) return;

  const pulseBoost = 1 + Math.max(0, beatPulse - 1) * 14;
  const densityScale = lowEndMode ? 0.5 : 1;
  const minDim = Math.min(width, height);

  for (let eIdx = 0; eIdx < activeParticles.length; eIdx++) {
    const kind = activeParticles[eIdx];
    const subSeed = seed + (eIdx + 1) * 97;

    switch (kind) {
      case 'dust': {
        const count = Math.max(10, Math.round(28 * densityScale));
        ctx.save();
        for (let i = 0; i < count; i++) {
          const rx = hash01(subSeed, i, 1);
          const ry = hash01(subSeed, i, 2);
          const sp = 0.012 + hash01(subSeed, i, 3) * 0.025;
          const phase = hash01(subSeed, i, 4) * Math.PI * 2;
          const radius = (1.2 + hash01(subSeed, i, 5) * 2.4) * (minDim / 720);
          const x = fract(rx + t * sp * 0.4 + Math.sin(t * 0.6 + phase) * 0.018) * width;
          const y = fract(ry - t * sp + Math.cos(t * 0.45 + phase) * 0.012) * height;
          const alpha = (0.14 + 0.22 * (0.5 + 0.5 * Math.sin(t * 1.4 + phase))) * clamp01(0.75 + energy * 0.25);

          ctx.fillStyle = palette[3] || '#F8FAFC';
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }

      case 'petals': {
        const count = Math.max(8, Math.round(20 * densityScale));
        ctx.save();
        const tintA = palette[2] || '#F472B6';
        const tintB = palette[3] || '#FCE7F3';
        for (let i = 0; i < count; i++) {
          const rx = hash01(subSeed, i, 1);
          const ry = hash01(subSeed, i, 2);
          const fallSpeed = 0.045 + hash01(subSeed, i, 3) * 0.045;
          const swayFreq = 0.8 + hash01(subSeed, i, 4) * 1.1;
          const phase = hash01(subSeed, i, 5) * Math.PI * 2;
          const sz = (4.5 + hash01(subSeed, i, 6) * 5.0) * (minDim / 720);
          const x = fract(rx + t * 0.02 + Math.sin(t * swayFreq + phase) * 0.045) * width;
          const y = fract(ry + t * fallSpeed) * height;
          const rot = t * 1.3 * (i % 2 === 0 ? 1 : -1) + phase;

          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(rot);
          ctx.fillStyle = i % 3 === 0 ? tintB : tintA;
          ctx.globalAlpha = 0.36 + hash01(subSeed, i, 7) * 0.25;
          ctx.beginPath();
          ctx.ellipse(0, 0, sz, sz * 0.52, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
        break;
      }

      case 'snow': {
        const count = Math.max(14, Math.round(42 * densityScale));
        ctx.save();
        ctx.fillStyle = '#F8FAFC';
        for (let i = 0; i < count; i++) {
          const rx = hash01(subSeed, i, 1);
          const ry = hash01(subSeed, i, 2);
          const speed = 0.04 + hash01(subSeed, i, 3) * 0.06;
          const phase = hash01(subSeed, i, 4) * Math.PI * 2;
          const r = (1.4 + hash01(subSeed, i, 5) * 2.8) * (minDim / 720);
          const x = fract(rx + Math.sin(t * 0.9 + phase) * 0.025 + t * 0.008) * width;
          const y = fract(ry + t * speed) * height;
          ctx.globalAlpha = 0.28 + hash01(subSeed, i, 6) * 0.35;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }

      case 'rain': {
        const count = Math.max(20, Math.round(64 * densityScale));
        ctx.save();
        ctx.strokeStyle = 'rgba(210, 228, 250, 0.55)';
        ctx.lineCap = 'round';
        const windDx = -width * 0.018;
        const dropLen = Math.max(14, height * 0.036);
        for (let i = 0; i < count; i++) {
          const rx = hash01(subSeed, i, 1);
          const ry = hash01(subSeed, i, 2);
          const speed = 0.95 + hash01(subSeed, i, 3) * 0.65;
          const x = fract(rx - t * 0.08) * width;
          const y = fract(ry + t * speed) * (height + dropLen * 2) - dropLen;
          ctx.lineWidth = (1.0 + hash01(subSeed, i, 4) * 0.8) * (minDim / 720);
          ctx.globalAlpha = 0.16 + hash01(subSeed, i, 5) * 0.24;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + windDx, y + dropLen);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case 'embers': {
        const count = Math.max(12, Math.round(32 * densityScale));
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < count; i++) {
          const rx = hash01(subSeed, i, 1);
          const ry = hash01(subSeed, i, 2);
          const riseSpeed = 0.07 + hash01(subSeed, i, 3) * 0.12 * (0.7 + energy * 0.6);
          const phase = hash01(subSeed, i, 4) * Math.PI * 2;
          const r = (1.4 + hash01(subSeed, i, 5) * 2.6) * (minDim / 720) * Math.min(1.35, pulseBoost * 0.9);
          const x = fract(rx + Math.sin(t * 2.1 + phase) * 0.03) * width;
          const y = fract(ry - t * riseSpeed) * height;
          const flicker = 0.45 + 0.55 * Math.sin(t * 6.5 + phase);
          ctx.fillStyle = i % 2 === 0 ? palette[4] || '#F59E0B' : '#FB7185';
          ctx.globalAlpha = clamp01((0.28 + flicker * 0.42) * (0.7 + energy * 0.3));
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }

      case 'sparkles': {
        const count = Math.max(10, Math.round(24 * densityScale));
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < count; i++) {
          const x = hash01(subSeed, i, 1) * width;
          const y = hash01(subSeed, i, 2) * height;
          const phase = hash01(subSeed, i, 3) * Math.PI * 2;
          const rate = 1.6 + hash01(subSeed, i, 4) * 2.4;
          const twinkle = Math.pow(Math.max(0, Math.sin(t * rate + phase)), 4);
          if (twinkle < 0.08) continue;

          const arm = (4 + hash01(subSeed, i, 5) * 6) * (minDim / 720) * twinkle * Math.min(1.4, pulseBoost);
          ctx.strokeStyle = i % 2 === 0 ? palette[4] || '#FDE68A' : '#FFFFFF';
          ctx.globalAlpha = twinkle * 0.72;
          ctx.lineWidth = Math.max(1, 1.4 * (minDim / 720));
          ctx.beginPath();
          ctx.moveTo(x - arm, y);
          ctx.lineTo(x + arm, y);
          ctx.moveTo(x, y - arm);
          ctx.lineTo(x, y + arm);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case 'stars': {
        const count = Math.max(16, Math.round(44 * densityScale));
        ctx.save();
        for (let i = 0; i < count; i++) {
          const x = hash01(subSeed, i, 1) * width;
          const y = hash01(subSeed, i, 2) * (height * 0.76);
          const phase = hash01(subSeed, i, 3) * Math.PI * 2;
          const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.9 + phase));
          const r = (0.9 + hash01(subSeed, i, 4) * 1.6) * (minDim / 720);
          ctx.fillStyle = i % 4 === 0 ? palette[3] || '#E0E7FF' : '#F8FAFC';
          ctx.globalAlpha = twinkle * 0.55;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }
    }
  }
}
