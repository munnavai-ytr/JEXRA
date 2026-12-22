import type { CharacterDef } from '../shortkit/library/character';
import type { PropDef } from '../shortkit/library/props/types';
import { createLabStudioStage, detectWebGLAvailable } from './characterRender';
import { getCachedThumb, propThumbCacheKey, putCachedThumb, thumbCacheKey } from './db';

const THUMB_W = 240;
const THUMB_H = 280;

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

/**
 * Loads cached thumbnails from IndexedDB and renders any missing ones strictly ONE at a time
 * on a single temporary WebGL context that is disposed immediately on completion or abort.
 */
export async function hydrateCharacterThumbs(
  defs: readonly CharacterDef[],
  opts: {
    signal?: AbortSignal;
    onThumb: (id: string, blob: Blob) => void;
    onWebGLUnavailable?: () => void;
  }
): Promise<void> {
  const missing: Array<{ def: CharacterDef; key: string }> = [];

  for (const def of defs) {
    if (opts.signal?.aborted) return;
    const key = thumbCacheKey(def);
    const cached = await getCachedThumb(key);
    if (opts.signal?.aborted) return;
    if (cached) {
      opts.onThumb(def.id, cached);
    } else {
      missing.push({ def, key });
    }
  }

  if (missing.length === 0 || opts.signal?.aborted) return;
  if (!detectWebGLAvailable()) {
    opts.onWebGLUnavailable?.();
    return;
  }

  let stage: ReturnType<typeof createLabStudioStage> | null = null;
  try {
    stage = createLabStudioStage({
      width: THUMB_W,
      height: THUMB_H,
      label: `lab-thumbs@${THUMB_W}x${THUMB_H}`,
    });

    for (const item of missing) {
      if (opts.signal?.aborted) break;
      try {
        stage.renderCharacterFrame(item.def, item.def.face, 0.32, 0, 0.06);
        const blob = await canvasToPngBlob(stage.canvas);
        if (blob && !opts.signal?.aborted) {
          await putCachedThumb(item.key, blob);
          opts.onThumb(item.def.id, blob);
        }
      } catch {
        // Skip single failed thumbnail gracefully; UI keeps flat color placeholder
      }
      // Yield to event loop so scrolling & taps stay responsive
      await new Promise<void>((r) => setTimeout(r, 12));
    }
  } catch {
    opts.onWebGLUnavailable?.();
  } finally {
    stage?.dispose();
  }
}

const PROP_THUMB_CACHE_VERSION = 'e41-v2';

export async function hydratePropThumbs(
  props: readonly PropDef[],
  opts: {
    signal?: AbortSignal;
    onThumb: (id: string, blob: Blob) => void;
    onWebGLUnavailable?: () => void;
  }
): Promise<void> {
  const missing: Array<{ def: PropDef; key: string }> = [];

  for (const def of props) {
    if (opts.signal?.aborted) return;
    const key = `${PROP_THUMB_CACHE_VERSION}:${propThumbCacheKey(def)}`;
    const cached = await getCachedThumb(key);
    if (opts.signal?.aborted) return;
    if (cached) {
      opts.onThumb(def.id, cached);
    } else {
      missing.push({ def, key });
    }
  }

  if (missing.length === 0 || opts.signal?.aborted) return;
  if (!detectWebGLAvailable()) {
    opts.onWebGLUnavailable?.();
    return;
  }

  let stage: ReturnType<typeof createLabStudioStage> | null = null;
  try {
    stage = createLabStudioStage({
      width: 220,
      height: 220,
      label: 'lab-prop-thumbs@220x220',
    });

    for (const item of missing) {
      if (opts.signal?.aborted) break;
      try {
        stage.renderPropFrame(item.def, 0.62, 0.32);
        const blob = await canvasToPngBlob(stage.canvas);
        if (blob && !opts.signal?.aborted) {
          await putCachedThumb(item.key, blob);
          opts.onThumb(item.def.id, blob);
        }
      } catch {
        // Skip single failed thumbnail gracefully
      }
      await new Promise<void>((r) => setTimeout(r, 12));
    }
  } catch {
    opts.onWebGLUnavailable?.();
  } finally {
    stage?.dispose();
  }
}
