import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILTIN_TEMPLATES,
  WORLD_MAP_FONT_FAMILY,
  checkWorld,
  drawWorldMap,
  expandWorld,
  sampleCorner,
  sampleForest,
  sampleRoom,
} from '../lib/shortkit/library/worlds/index.ts';

function createMockCtx() {
  const ops = [];
  const ctx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    fillRect(x, y, w, h) { ops.push(['fillRect', Math.round(x), Math.round(y), Math.round(w), Math.round(h), this.fillStyle]); },
    beginPath() { ops.push(['beginPath']); },
    closePath() { ops.push(['closePath']); },
    moveTo(x, y) { ops.push(['moveTo', Math.round(x), Math.round(y)]); },
    lineTo(x, y) { ops.push(['lineTo', Math.round(x), Math.round(y)]); },
    arc(x, y, r, s, e) { ops.push(['arc', Math.round(x), Math.round(y), Math.round(r), s, e]); },
    stroke() { ops.push(['stroke', this.strokeStyle]); },
    fill() { ops.push(['fill', this.fillStyle]); },
    fillText(text, x, y) { ops.push(['fillText', text, Math.round(x), Math.round(y)]); },
  };
  return { ctx, ops };
}

describe('worldMap', () => {
  test('map.ts has zero Three.js imports and uses Bangla-safe font stack', () => {
    const src = readFileSync(join(process.cwd(), 'lib/shortkit/library/worlds/map.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]three/);
    expect(src).not.toMatch(/\bMath\.random\b|\bDate\.now\b|\bperformance\.now\b/);
    expect(WORLD_MAP_FONT_FAMILY).toContain('Noto Sans Bengali');
    expect(WORLD_MAP_FONT_FAMILY).toContain('Montserrat');
  });

  test('renders all 16 templates and 3 samples deterministically using only allowed ops', () => {
    const allowed = new Set([
      'save', 'restore', 'fillRect', 'beginPath', 'closePath',
      'moveTo', 'lineTo', 'arc', 'stroke', 'fill', 'fillText',
    ]);
    const worlds = [sampleRoom, sampleForest, sampleCorner, ...BUILTIN_TEMPLATES];

    for (const w of worlds) {
      const clean = checkWorld(w).world ?? w;
      const expanded = expandWorld(clean);

      const m1 = createMockCtx();
      const m2 = createMockCtx();
      drawWorldMap(m1.ctx, expanded, clean, { size: 320, showAnchors: true, showCams: true, showGrid: true });
      drawWorldMap(m2.ctx, expanded, clean, { size: 320, showAnchors: true, showCams: true, showGrid: true });

      expect(m1.ops.length).toBeGreaterThan(20);
      expect(JSON.stringify(m1.ops)).toBe(JSON.stringify(m2.ops));
      for (const op of m1.ops) {
        expect(allowed.has(op[0])).toBe(true);
      }
      expect(m1.ops.some((o) => o[0] === 'fillText' && o[1] === 'N')).toBe(true);
    }
  });
});
