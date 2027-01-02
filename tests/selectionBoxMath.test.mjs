import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRectToStage,
  MIN_BOX_PX,
  moveRect,
  resizeRectFromCorner,
} from '../lib/edit/selectionBoxMath.ts';

function approxEqual(a, b, eps = 1e-6) {
  assert.ok(Math.abs(a - b) <= eps, `Expected ${a} ≈ ${b}`);
}

test('clampRectToStage normalizes inverted rects and bounds to 0..1', () => {
  assert.deepEqual(
    clampRectToStage({ nx0: 1.2, ny0: 0.8, nx1: -0.3, ny1: 0.1 }),
    { nx0: 0, ny0: 0.1, nx1: 1, ny1: 0.8 }
  );
});

test('moveRect shifts rect and clamps cleanly at all four edges', () => {
  const base = { nx0: 0.2, ny0: 0.3, nx1: 0.5, ny1: 0.6 };

  const moved = moveRect(base, 0.1, -0.1);
  approxEqual(moved.nx0, 0.3);
  approxEqual(moved.ny0, 0.2);
  approxEqual(moved.nx1, 0.6);
  approxEqual(moved.ny1, 0.5);

  // Left & top overflow
  const lt = moveRect(base, -1, -1);
  approxEqual(lt.nx0, 0);
  approxEqual(lt.ny0, 0);
  approxEqual(lt.nx1, 0.3);
  approxEqual(lt.ny1, 0.3);

  // Right & bottom overflow
  const rb = moveRect(base, 1, 1);
  approxEqual(rb.nx0, 0.7);
  approxEqual(rb.ny0, 0.7);
  approxEqual(rb.nx1, 1);
  approxEqual(rb.ny1, 1);
});

test('resizeRectFromCorner keeps opposite corner fixed for all four corners', () => {
  const base = { nx0: 0.2, ny0: 0.2, nx1: 0.6, ny1: 0.6 };
  const W = 240;
  const H = 480;

  const nw = resizeRectFromCorner(base, 'nw', 0.1, 0.15, W, H);
  approxEqual(nw.nx1, base.nx1);
  approxEqual(nw.ny1, base.ny1);
  approxEqual(nw.nx0, 0.1);
  approxEqual(nw.ny0, 0.15);

  const ne = resizeRectFromCorner(base, 'ne', 0.8, 0.1, W, H);
  approxEqual(ne.nx0, base.nx0);
  approxEqual(ne.ny1, base.ny1);
  approxEqual(ne.nx1, 0.8);
  approxEqual(ne.ny0, 0.1);

  const sw = resizeRectFromCorner(base, 'sw', 0.05, 0.85, W, H);
  approxEqual(sw.nx1, base.nx1);
  approxEqual(sw.ny0, base.ny0);
  approxEqual(sw.nx0, 0.05);
  approxEqual(sw.ny1, 0.85);

  const se = resizeRectFromCorner(base, 'se', 0.9, 0.95, W, H);
  approxEqual(se.nx0, base.nx0);
  approxEqual(se.ny0, base.ny0);
  approxEqual(se.nx1, 0.9);
  approxEqual(se.ny1, 0.95);
});

test('resizeRectFromCorner enforces minimum size, forbids inversion, and stays within 0..1', () => {
  const base = { nx0: 0.3, ny0: 0.3, nx1: 0.7, ny1: 0.7 };
  const W = 240;
  const H = 480;
  const minNormW = MIN_BOX_PX / W;
  const minNormH = MIN_BOX_PX / H;

  // Attempt to drag SE past NW
  const seClamped = resizeRectFromCorner(base, 'se', 0.0, 0.0, W, H);
  approxEqual(seClamped.nx0, 0.3);
  approxEqual(seClamped.ny0, 0.3);
  approxEqual(seClamped.nx1, 0.3 + minNormW);
  approxEqual(seClamped.ny1, 0.3 + minNormH);
  assert.ok(seClamped.nx1 > seClamped.nx0);
  assert.ok(seClamped.ny1 > seClamped.ny0);

  // Attempt to drag NW past SE
  const nwClamped = resizeRectFromCorner(base, 'nw', 1.5, 1.5, W, H);
  approxEqual(nwClamped.nx1, 0.7);
  approxEqual(nwClamped.ny1, 0.7);
  approxEqual(nwClamped.nx0, 0.7 - minNormW);
  approxEqual(nwClamped.ny0, 0.7 - minNormH);

  // Attempt to drag past stage boundaries
  const outside = resizeRectFromCorner(base, 'se', 2.0, 2.0, W, H);
  approxEqual(outside.nx1, 1);
  approxEqual(outside.ny1, 1);
});
