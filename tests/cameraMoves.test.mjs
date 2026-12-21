import { describe, expect, test } from 'bun:test';
import { evalTrack, isFastMoveFrame } from '../lib/shortkit/engine/camera/moves';

const BASE = { pos: [0, 1.5, 4], target: [0, 1, 0], fov: 46, roll: 0 };

describe('cameraMoves (E3)', () => {
  test('truck moves laterally while preserving target', () => {
    const track = { base: BASE, moves: [{ type: 'truck', f0: 0, f1: 30, dx: 1.0, ease: 'linear' }] };
    const start = evalTrack(track, 0);
    const end = evalTrack(track, 30);
    expect(end.target).toEqual(start.target);
    expect(end.pos[0]).toBeGreaterThan(start.pos[0] + 0.95);
    expect(Math.abs(end.pos[1] - start.pos[1])).toBeLessThan(1e-6);
  });

  test('crane rises/falls while keeping target', () => {
    const track = { base: BASE, moves: [{ type: 'crane', f0: 0, f1: 30, dy: 0.8, ease: 'linear' }] };
    const end = evalTrack(track, 30);
    expect(end.pos[1]).toBeCloseTo(2.3, 4);
    expect(end.target).toEqual(BASE.target);
  });

  test('zoom changes fov without moving camera position', () => {
    const track = { base: BASE, moves: [{ type: 'zoom', f0: 0, f1: 30, to: 0.78, ease: 'linear' }] };
    const end = evalTrack(track, 30);
    expect(end.pos).toEqual(BASE.pos);
    expect(end.fov).toBeCloseTo(46 * 0.78, 3);
  });

  test('dollyZoom keeps apparent target height constant', () => {
    const track = { base: BASE, moves: [{ type: 'dollyZoom', f0: 0, f1: 30, k: 0.3 }] };
    const c0 = evalTrack(track, 0);
    const c1 = evalTrack(track, 30);
    const h = (c) => {
      const d = Math.hypot(c.pos[0] - c.target[0], c.pos[1] - c.target[1], c.pos[2] - c.target[2]);
      return d * Math.tan((c.fov * Math.PI) / 360);
    };
    expect(h(c1)).toBeCloseTo(h(c0), 3);
    expect(c1.fov).toBeGreaterThan(c0.fov);
  });

  test('roll clamps to +-12 degrees', () => {
    const track = { base: BASE, moves: [{ type: 'roll', f0: 0, f1: 30, deg: 25 }] };
    expect(evalTrack(track, 30).roll).toBe(12);
    const neg = { base: BASE, moves: [{ type: 'roll', f0: 0, f1: 30, deg: -25 }] };
    expect(evalTrack(neg, 30).roll).toBe(-12);
  });

  test('handheld is deterministic, bounded, and fades at both ends', () => {
    const track = { base: BASE, moves: [{ type: 'handheld', f0: 0, f1: 60, amp: 0.02 }] };
    expect(evalTrack(track, 0).pos).toEqual(BASE.pos);
    expect(evalTrack(track, 60).pos).toEqual(BASE.pos);
    expect(evalTrack(track, 27)).toEqual(evalTrack(track, 27));
    const mid = evalTrack(track, 27);
    expect(Math.abs(mid.roll ?? 0)).toBeLessThanOrEqual(0.6);
    expect(Math.hypot(mid.pos[0] - BASE.pos[0], mid.pos[1] - BASE.pos[1], mid.pos[2] - BASE.pos[2])).toBeGreaterThan(0);
  });

  test('punch pushes in quickly and marks fast move frames', () => {
    const track = { base: BASE, moves: [{ type: 'punch', f0: 10, f1: 50, to: 0.7 }] };
    expect(isFastMoveFrame(track, 9)).toBe(false);
    expect(isFastMoveFrame(track, 12)).toBe(true);
    expect(evalTrack(track, 10).pos[2]).toBeCloseTo(4, 3);
    expect(evalTrack(track, 30).pos[2]).toBeLessThan(3.0);
  });
});
