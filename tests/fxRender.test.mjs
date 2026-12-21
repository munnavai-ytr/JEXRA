import { describe, expect, test } from 'bun:test';
import { FX_IDS, drawFx, particleCountForFx } from '../lib/shortkit/library/fx';

function createMockCtx() {
  const ops = [];
  const makeGrad = () => ({ addColorStop: () => {} });
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    globalCompositeOperation: 'source-over',
    save: () => ops.push(['save']),
    restore: () => ops.push(['restore']),
    translate: (x, y) => ops.push(['translate', Math.round(x * 100), Math.round(y * 100)]),
    scale: (x, y) => ops.push(['scale', Math.round(x * 100), Math.round(y * 100)]),
    rotate: (a) => ops.push(['rotate', Math.round(a * 100)]),
    beginPath: () => ops.push(['beginPath']),
    moveTo: (x, y) => ops.push(['moveTo', Math.round(x * 10), Math.round(y * 10)]),
    lineTo: (x, y) => ops.push(['lineTo', Math.round(x * 10), Math.round(y * 10)]),
    arc: (x, y, r) => ops.push(['arc', Math.round(x * 10), Math.round(y * 10), Math.round(r * 10)]),
    fill: () => ops.push(['fill']),
    stroke: () => ops.push(['stroke']),
    fillRect: (x, y, w, h) => ops.push(['fillRect', Math.round(x), Math.round(y), Math.round(w), Math.round(h)]),
    createRadialGradient: () => makeGrad(),
  };
  return { ctx, ops };
}

const VIEW = {
  width: 540,
  height: 960,
  cam: { pos: [0, 1.5, 4], target: [0, 1, 0], fov: 46, roll: 0 },
  tier: 'mid',
};

describe('fxRender (E3)', () => {
  test('all 16 effects render deterministically with identical ops for same frame', () => {
    expect(FX_IDS.length).toBe(16);
    for (const id of FX_IDS) {
      const ev = { id, f0: 0, f1: 30, at: [0, 1, 0], seed: 7, intensity: 1 };
      const a = createMockCtx();
      const b = createMockCtx();
      const cA = drawFx(a.ctx, [ev], 10, VIEW);
      const cB = drawFx(b.ctx, [ev], 10, VIEW);
      expect(cA).toBe(1);
      expect(cB).toBe(1);
      expect(a.ops.length).toBeGreaterThan(0);
      expect(a.ops).toEqual(b.ops);
    }
  });

  test('drawFx caps active drawn events at 2 per frame and honors tier particle caps', () => {
    const events = [
      { id: 'flash', f0: 0, f1: 30 },
      { id: 'dust', f0: 0, f1: 30, at: [0, 0.1, 0] },
      { id: 'rain', f0: 0, f1: 30 },
    ];
    const mock = createMockCtx();
    expect(drawFx(mock.ctx, events, 5, VIEW)).toBe(2);
    expect(particleCountForFx('rain', 'low')).toBeLessThanOrEqual(14);
    expect(particleCountForFx('rain', 'mid')).toBeLessThanOrEqual(28);
    expect(particleCountForFx('rain', 'high')).toBeLessThanOrEqual(56);
  });

  test('returns 0 outside event window', () => {
    const mock = createMockCtx();
    expect(drawFx(mock.ctx, [{ id: 'flash', f0: 10, f1: 20 }], 5, VIEW)).toBe(0);
    expect(mock.ops.length).toBe(0);
  });
});
