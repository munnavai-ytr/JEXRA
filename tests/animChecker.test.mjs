import { describe, expect, test } from 'bun:test';
import { checkClip } from '../lib/shortkit/library/animations/check';

function makeBaseClip(overrides = {}) {
  return {
    version: 1,
    id: 'checkDemo',
    name: 'Check Demo',
    blurb: 'Synthetic clip for checker unit tests',
    category: 'gesture',
    tags: [],
    frames: 24,
    loop: false,
    startsNeutral: true,
    endsNeutral: true,
    source: 'custom',
    keys: [
      { t: 0 },
      { t: 0.5, handR: [0.55, 0.85, 0.25] },
      { t: 1 },
    ],
    ...overrides,
  };
}

describe('animChecker', () => {
  test('passes a clean synthetic gesture clip', () => {
    const res = checkClip(makeBaseClip());
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
  });

  test('detects START_NOT_NEUTRAL and END_NOT_NEUTRAL', () => {
    const res = checkClip(
      makeBaseClip({
        keys: [
          { t: 0, handR: [0.9, 1.2, 0.2] },
          { t: 1, handR: [0.9, 1.2, 0.2] },
        ],
      })
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === 'START_NOT_NEUTRAL')).toBe(true);
    expect(res.errors.some((e) => e.code === 'END_NOT_NEUTRAL')).toBe(true);
  });

  test('detects LOOP_SEAM mismatch on looping clip', () => {
    const res = checkClip(
      makeBaseClip({
        loop: true,
        startsNeutral: false,
        endsNeutral: false,
        keys: [
          { t: 0, handR: [0.5, 0.34, 0.14] },
          { t: 1, handR: [0.7, 1.1, 0.4] },
        ],
      })
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === 'LOOP_SEAM')).toBe(true);
  });

  test('detects OVERREACH when hand is far beyond arm reach', () => {
    const res = checkClip(
      makeBaseClip({
        frames: 30,
        keys: [
          { t: 0 },
          { t: 0.25, handR: [2.5, 2.2, 1.5] },
          { t: 0.75, handR: [2.5, 2.2, 1.5] },
          { t: 1 },
        ],
      })
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === 'OVERREACH')).toBe(true);
  });

  test('detects GROUND_PENETRATION for non-exempt clips', () => {
    const res = checkClip(
      makeBaseClip({
        keys: [
          { t: 0 },
          { t: 0.5, footR: { right: 0.28, up: -0.4, front: 0 } },
          { t: 1 },
        ],
      })
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === 'GROUND_PENETRATION')).toBe(true);
  });

  test('warns on FROZEN frames unless tagged hold', () => {
    const unfrozen = checkClip(
      makeBaseClip({
        frames: 40,
        keys: [
          { t: 0 },
          { t: 0.25, handR: [0.58, 0.72, 0.22] },
          { t: 0.75, handR: [0.58, 0.72, 0.22] },
          { t: 1 },
        ],
      })
    );
    expect(unfrozen.warnings.some((w) => w.code === 'FROZEN')).toBe(true);

    const held = checkClip(
      makeBaseClip({
        frames: 40,
        tags: ['hold'],
        keys: [
          { t: 0 },
          { t: 0.25, handR: [0.58, 0.72, 0.22] },
          { t: 0.75, handR: [0.58, 0.72, 0.22] },
          { t: 1 },
        ],
      })
    );
    expect(held.warnings.some((w) => w.code === 'FROZEN')).toBe(false);
  });
});
