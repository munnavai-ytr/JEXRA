import { describe, expect, test } from 'bun:test';
import { createCompositor } from '../lib/shortkit/engine/compose';

describe('fxCompositor (E3)', () => {
  test('createCompositor draws FX after vignette and before subtitles', () => {
    const order = [];
    const origDoc = globalThis.document;
    const makeGrad = () => ({ addColorStop: () => {} });
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      lineJoin: 'round',
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      rotate: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      clearRect: () => order.push('clear'),
      drawImage: () => order.push('scene'),
      fillRect: (x, y, w, h) => {
        if (x === -2 && y === -2 && w === 4 && h === 4) order.push('vignette');
        else order.push('fx');
      },
      strokeText: () => order.push('subtitle'),
      fillText: () => order.push('subtitleFill'),
      measureText: () => ({ width: 80 }),
      createRadialGradient: () => makeGrad(),
    };

    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => mockCtx,
      }),
    };

    try {
      const fakeScene = {
        id: 'fake',
        fps: 30,
        frames: 60,
        width: 1080,
        height: 1920,
        words: [{ t: 'BOOM', f0: 0, f1: 30 }],
        defaultCam: () => ({ pos: [0, 1.5, 4], target: [0, 1, 0], fov: 46, roll: 0 }),
        canvas: {},
        load: async () => ({ skyOk: true }),
        renderFrame: () => {},
        stats: () => ({ geometries: 0, textures: 0 }),
        dispose: () => {},
      };

      const comp = createCompositor(fakeScene, 0.5, {
        fx: [{ id: 'flash', f0: 0, f1: 10 }],
        tier: 'low',
      });
      comp.draw(2, { subtitles: true });

      const vIdx = order.indexOf('vignette');
      const fxIdx = order.indexOf('fx');
      const subIdx = order.indexOf('subtitle');
      expect(vIdx).toBeGreaterThan(-1);
      expect(fxIdx).toBeGreaterThan(vIdx);
      expect(subIdx).toBeGreaterThan(fxIdx);
    } finally {
      globalThis.document = origDoc;
    }
  });
});
