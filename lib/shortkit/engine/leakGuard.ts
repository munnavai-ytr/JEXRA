import type { SceneStats } from './types';

export type LeakGuardStatus = 'OK' | 'WARNING';

export interface LeakCheckResult {
  status: LeakGuardStatus;
  deltaGeometries: number;
  deltaTextures: number;
  message: string;
}

export const LEAK_THRESHOLD = 5;

/**
 * Pure comparison between stats taken before and after redrawing the same frame.
 * Flags a warning when geometries or textures grow by more than 5 resources.
 */
export function compareStatsForLeak(
  before: Pick<SceneStats, 'geometries' | 'textures'>,
  after: Pick<SceneStats, 'geometries' | 'textures'>,
  label = 'frame'
): LeakCheckResult {
  const deltaGeometries = after.geometries - before.geometries;
  const deltaTextures = after.textures - before.textures;
  const leaked = deltaGeometries > LEAK_THRESHOLD || deltaTextures > LEAK_THRESHOLD;
  const status: LeakGuardStatus = leaked ? 'WARNING' : 'OK';
  const message = leaked
    ? `[leakGuard] WARNING on ${label}: +${deltaGeometries} geometries, +${deltaTextures} textures (threshold > ${LEAK_THRESHOLD})`
    : `OK (${deltaGeometries >= 0 ? `+${deltaGeometries}` : deltaGeometries} geo, ${deltaTextures >= 0 ? `+${deltaTextures}` : deltaTextures} tex)`;

  return { status, deltaGeometries, deltaTextures, message };
}

export interface LeakGuard {
  check: (
    before: Pick<SceneStats, 'geometries' | 'textures'>,
    after: Pick<SceneStats, 'geometries' | 'textures'>,
    label?: string
  ) => LeakCheckResult;
  lastResult: () => LeakCheckResult | null;
  reset: () => void;
}

export function createLeakGuard(): LeakGuard {
  let latest: LeakCheckResult | null = null;

  return {
    check(before, after, label = 'frame') {
      const result = compareStatsForLeak(before, after, label);
      if (result.status === 'WARNING' && typeof console !== 'undefined') {
        console.warn(result.message);
      }
      latest = result;
      return result;
    },
    lastResult() {
      return latest;
    },
    reset() {
      latest = null;
    },
  };
}
