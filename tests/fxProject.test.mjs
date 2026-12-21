import { describe, expect, test } from 'bun:test';
import { projectToScreen } from '../lib/shortkit/library/fx/project';

const CAM = { pos: [0, 1.5, 4], target: [0, 1.0, 0], fov: 46, roll: 0 };

describe('fxProject (E3)', () => {
  test('target projects to canvas center', () => {
    const p = projectToScreen(CAM, [0, 1.0, 0], 540, 960);
    expect(p.visible).toBe(true);
    expect(p.x).toBeCloseTo(270, 2);
    expect(p.y).toBeCloseTo(480, 2);
    expect(p.scale).toBeGreaterThan(0);
  });

  test('point behind camera is not visible', () => {
    const p = projectToScreen(CAM, [0, 1.5, 8], 540, 960);
    expect(p.visible).toBe(false);
  });

  test('point to camera right projects to x > center', () => {
    const p = projectToScreen(CAM, [1.0, 1.0, 0], 540, 960);
    expect(p.visible).toBe(true);
    expect(p.x).toBeGreaterThan(270);
  });

  test('roll rotates projected off-center point deterministically', () => {
    const p0 = projectToScreen({ ...CAM, roll: 0 }, [1.0, 1.0, 0], 540, 960);
    const p1 = projectToScreen({ ...CAM, roll: 10 }, [1.0, 1.0, 0], 540, 960);
    expect(p1.y).not.toBeCloseTo(p0.y, 1);
  });
});
