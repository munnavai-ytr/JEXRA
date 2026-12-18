import {
  characterCacheSize,
  clearCharacterCaches,
} from '../kit/character/build';
import { clearHatCaches, hatCacheSize } from '../kit/character/hats';
import { clearPropCaches, propCacheSize } from '../kit/character/props3';

export interface CharacterCacheStats {
  build: number;
  hats: number;
  props: number;
  total: number;
}

export function characterCacheStats(): CharacterCacheStats {
  const build = characterCacheSize();
  const hats = hatCacheSize();
  const props = propCacheSize();
  return {
    build,
    hats,
    props,
    total: build + hats + props,
  };
}

/**
 * Releases all module-level geometry, material, and texture caches inside
 * the vendored character kit so WebGL resources are freed on teardown/reset.
 */
export function releaseAllCharacterCaches(): CharacterCacheStats {
  const prev = characterCacheStats();
  clearCharacterCaches();
  clearHatCaches();
  clearPropCaches();
  return prev;
}
