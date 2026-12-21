import { describe, expect, test } from 'bun:test';
import { BUILTIN_ANIM_CLIPS, checkClipAllRigs } from '../lib/shortkit/library/animations';

describe('animBuiltin', () => {
  test('contains >= 32 unique builtin clips with valid IDs', () => {
    expect(BUILTIN_ANIM_CLIPS.length).toBeGreaterThanOrEqual(32);
    const ids = new Set(BUILTIN_ANIM_CLIPS.map((c) => c.id));
    expect(ids.size).toBe(BUILTIN_ANIM_CLIPS.length);
  });

  test('every builtin clip passes checkClipAllRigs with ZERO errors', () => {
    const failures = [];
    const warningsSummary = [];

    for (const clip of BUILTIN_ANIM_CLIPS) {
      const res = checkClipAllRigs(clip);
      if (!res.ok) {
        failures.push({
          id: clip.id,
          errors: res.errors.map((e) => `${e.code}${e.rig ? `(${e.rig})` : ''}${e.frame !== undefined ? `@f${e.frame}` : ''}: ${e.message}`),
        });
      }
      if (res.warnings.length > 0) {
        warningsSummary.push({
          id: clip.id,
          warnings: res.warnings.map((w) => `${w.code}${w.frame !== undefined ? `@f${w.frame}` : ''}: ${w.message}`),
        });
      }
    }

    if (warningsSummary.length > 0) {
      console.log('ANIM_WARNINGS_REPORT:', JSON.stringify(warningsSummary, null, 2));
    }
    if (failures.length > 0) {
      console.log('ANIM_ERRORS_REPORT:', JSON.stringify(failures, null, 2));
    }

    expect(failures).toEqual([]);
  });
});
