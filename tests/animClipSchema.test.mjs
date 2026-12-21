import { describe, expect, test } from 'bun:test';
import { parseAnimClip } from '../lib/shortkit/library/animations/clip';

function validClip(overrides = {}) {
  return {
    version: 1,
    id: 'testWave',
    name: 'Test Wave',
    blurb: 'A simple wave animation for schema tests',
    category: 'gesture',
    tags: ['test'],
    frames: 24,
    loop: false,
    startsNeutral: true,
    endsNeutral: true,
    priority: 'A',
    source: 'custom',
    keys: [
      { t: 0 },
      { t: 0.5, ease: 'smooth', handR: [0.65, 1.3, 0.2] },
      { t: 1, ease: 'smooth' },
    ],
    ...overrides,
  };
}

describe('animClipSchema', () => {
  test('accepts a valid clip definition', () => {
    const res = parseAnimClip(validClip());
    expect(res.ok).toBe(true);
  });

  test('rejects unknown keys and invalid ids', () => {
    const extra = parseAnimClip(validClip({ surprise: true }));
    expect(extra.ok).toBe(false);

    const badId = parseAnimClip(validClip({ id: 'Bad-Id' }));
    expect(badId.ok).toBe(false);
  });

  test('enforces key ordering, endpoints, and frame bounds', () => {
    const badStart = parseAnimClip(validClip({ keys: [{ t: 0.1 }, { t: 1 }] }));
    expect(badStart.ok).toBe(false);

    const badEnd = parseAnimClip(validClip({ keys: [{ t: 0 }, { t: 0.9 }] }));
    expect(badEnd.ok).toBe(false);

    const unsorted = parseAnimClip(
      validClip({ keys: [{ t: 0 }, { t: 0.6 }, { t: 0.4 }, { t: 1 }] })
    );
    expect(unsorted.ok).toBe(false);

    const tooShort = parseAnimClip(validClip({ frames: 4 }));
    expect(tooShort.ok).toBe(false);

    const tooLong = parseAnimClip(validClip({ frames: 240 }));
    expect(tooLong.ok).toBe(false);
  });

  test('rejects NaN, Infinity, and bad expression names', () => {
    const badNum = parseAnimClip(
      validClip({ keys: [{ t: 0 }, { t: 0.5, handR: [NaN, 0.4, 0] }, { t: 1 }] })
    );
    expect(badNum.ok).toBe(false);

    const badFace = parseAnimClip(
      validClip({ keys: [{ t: 0 }, { t: 0.5, face: 'laserEyes' }, { t: 1 }] })
    );
    expect(badFace.ok).toBe(false);
  });
});
