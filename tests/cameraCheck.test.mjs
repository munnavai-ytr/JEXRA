import { describe, expect, test } from 'bun:test';
import { checkCameraTrack } from '../lib/shortkit/engine/camera/check';

const BOX = { x: [-5, 5], y: [0.5, 4], z: [-5, 5] };

describe('cameraCheck (E3)', () => {
  test('passes a smooth in-box track', () => {
    const track = {
      base: { pos: [0, 1.5, 4], target: [0, 1, 0], fov: 46, roll: 0 },
      moves: [{ type: 'truck', f0: 0, f1: 30, dx: 0.8 }],
    };
    const res = checkCameraTrack(track, BOX, 31);
    expect(res.pass).toBe(true);
    expect(res.errors).toEqual([]);
  });

  test('fails on out-of-box position, low y, out-of-range fov, and excessive speed', () => {
    const outBox = checkCameraTrack(
      { base: { pos: [6, 1.5, 4], target: [0, 1, 0], fov: 46 }, moves: [] },
      BOX,
      5
    );
    expect(outBox.pass).toBe(false);

    const lowY = checkCameraTrack(
      { base: { pos: [0, 0.2, 4], target: [0, 1, 0], fov: 46 }, moves: [] },
      { x: [-5, 5], y: [0, 4], z: [-5, 5] },
      5
    );
    expect(lowY.pass).toBe(false);

    const badFov = checkCameraTrack(
      { base: { pos: [0, 1.5, 4], target: [0, 1, 0], fov: 75 }, moves: [] },
      BOX,
      5
    );
    expect(badFov.pass).toBe(false);

    const tooFast = checkCameraTrack(
      {
        base: { pos: [0, 1.5, 4], target: [0, 1, 0], fov: 46 },
        moves: [{ type: 'truck', f0: 0, f1: 2, dx: 2.0, ease: 'linear' }],
      },
      BOX,
      4
    );
    expect(tooFast.pass).toBe(false);
  });

  test('exempts punch and cut frames from slow-speed check', () => {
    const res = checkCameraTrack(
      {
        base: { pos: [0, 1.5, 4], target: [0, 1, 0], fov: 46 },
        moves: [{ type: 'punch', f0: 5, f1: 25, to: 0.6 }],
      },
      BOX,
      26
    );
    expect(res.pass).toBe(true);
  });
});
