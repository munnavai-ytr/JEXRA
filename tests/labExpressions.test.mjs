import { describe, expect, test } from 'bun:test';
import {
  EXPRESSION_IDS,
  FaceSchema,
  applyExpression,
} from '../lib/shortkit/library';

describe('labExpressions', () => {
  const baseFace = {
    eyes: 'O',
    mouth: 'smile',
    brows: { ang: 0.05, height: 0.02 },
    eyesY: 0.02,
  };

  test('every expression preset returns a valid Face and does not mutate baseFace', () => {
    const snapshot = structuredClone(baseFace);
    for (const id of EXPRESSION_IDS) {
      const next = applyExpression(baseFace, id);
      expect(next).not.toBe(baseFace);
      expect(FaceSchema.safeParse(next).success).toBe(true);
    }
    expect(baseFace).toEqual(snapshot);
  });

  test('neutral preserves resting face and overrides clamp numeric fields safely', () => {
    const neutral = applyExpression(baseFace, 'neutral');
    expect(neutral).toEqual(baseFace);

    const clamped = applyExpression(baseFace, 'shocked', {
      lid: 5,
      blink: -2,
      mouthOpen: 99,
      brows: { ang: 9, height: -5 },
    });
    expect(clamped.lid).toBe(1);
    expect(clamped.blink).toBe(0);
    expect(clamped.mouthOpen).toBe(1);
    expect(clamped.brows?.ang).toBe(0.8);
    expect(clamped.brows?.height).toBe(-0.15);
  });
});
