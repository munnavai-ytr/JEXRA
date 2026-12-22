import { describe, expect, test } from 'bun:test';
import {
  WORLD_WEATHERS,
  resolveLighting,
  sampleForest,
  sampleRoom,
} from '../lib/shortkit/library/worlds';

describe('worldLighting', () => {
  test('returns valid base presets for afternoon, dawn, and night', () => {
    const afternoon = resolveLighting(sampleForest, 'afternoon');
    const dawn = resolveLighting(sampleForest, 'dawn');
    const night = resolveLighting(sampleForest, 'night');

    expect(afternoon.skyMode).toBe('hdr');
    expect(night.sunStrength).toBeLessThan(afternoon.sunStrength);
    expect(dawn.sunColor).not.toBe(afternoon.sunColor);
    expect(afternoon.fog[0]).toBeLessThan(afternoon.fog[1]);
    expect(night.fog[0]).toBeLessThan(night.fog[1]);
  });

  test('indoor mode keeps skyMode painted, distant fog 200..900, and softer sun/higher fill', () => {
    const outdoorDay = resolveLighting(sampleForest, 'afternoon');
    const indoorDay = resolveLighting(sampleRoom, 'afternoon');
    expect(indoorDay.skyMode).toBe('painted');
    expect(indoorDay.fog).toEqual([200, 900]);
    expect(indoorDay.sunStrength).toBeLessThan(outdoorDay.sunStrength);
    expect(indoorDay.skyFill).toBeGreaterThan(outdoorDay.skyFill);
  });

  test('all 5 weather modifiers apply deterministically and alter lighting parameters', () => {
    const clear = resolveLighting(sampleForest, 'afternoon', 'clear');
    const results = WORLD_WEATHERS.map((w) => resolveLighting(sampleForest, 'afternoon', w));
    for (const r of results) {
      expect(Number.isFinite(r.sunStrength)).toBe(true);
      expect(Number.isFinite(r.fog[0])).toBe(true);
      expect(Number.isFinite(r.fog[1])).toBe(true);
      expect(r.fog[0]).toBeLessThan(r.fog[1]);
    }

    const foggy = resolveLighting(sampleForest, 'afternoon', 'foggy');
    const storm = resolveLighting(sampleForest, 'afternoon', 'storm');
    const overcast = resolveLighting(sampleForest, 'afternoon', 'overcast');
    const dusk = resolveLighting(sampleForest, 'afternoon', 'dusk');

    expect(foggy.fog[1]).toBeLessThan(clear.fog[1]);
    expect(storm.sunStrength).toBeLessThan(clear.sunStrength);
    expect(overcast.sunStrength).toBeLessThan(clear.sunStrength);
    expect(dusk.sunColor).not.toBe(clear.sunColor);
  });

  test('overrides[hour] takes precedence over base and weather defaults', () => {
    const custom = structuredClone(sampleForest);
    custom.lighting = {
      base: 'day',
      weather: 'storm',
      overrides: {
        afternoon: {
          fog: [12, 42],
          sunStrength: 3.2,
          skyFill: 1.8,
          paintedTop: '#123456',
        },
      },
    };
    const resolved = resolveLighting(custom, 'afternoon');
    expect(resolved.fog).toEqual([12, 42]);
    expect(resolved.sunStrength).toBe(3.2);
    expect(resolved.skyFill).toBe(1.8);
    expect(resolved.paintedTop).toBe('#123456');
  });
});
