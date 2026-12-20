// Pure global 30 fps frame math for contiguous multi-scene film preview & MP4 export.
import type { FilmPlan } from '../types.ts';
import type { SceneFrameRange } from './types.ts';

export const FILM_FPS = 30;
export const FILM_FRAME_DURATION_US = Math.round(1_000_000 / FILM_FPS); // 33333 us

/** Total global frames at 30 fps for a plan duration in seconds. */
export function computeTotalFrames(totalSec: number, fps = FILM_FPS): number {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return 0;
  return Math.max(1, Math.round(totalSec * fps));
}

/** Global microsecond presentation timestamp for a given 0-based frame index. */
export function globalFrameTimestampUs(frame: number, fps = FILM_FPS): number {
  return Math.round((Math.max(0, frame) * 1_000_000) / fps);
}

/** Microsecond duration for one frame so consecutive timestamps align without drift. */
export function globalFrameDurationUs(frame: number, fps = FILM_FPS): number {
  const t0 = globalFrameTimestampUs(frame, fps);
  const t1 = globalFrameTimestampUs(frame + 1, fps);
  return Math.max(1, t1 - t0);
}

/**
 * Computes contiguous, non-overlapping 0-based `[startFrame, endFrame)` ranges for every scene
 * in `plan.scenes`. Guarantees:
 * - scene[0].startFrame === 0
 * - scene[i].endFrame === scene[i + 1].startFrame
 * - scene[last].endFrame === totalFrames
 * - sum(frameCount) === totalFrames (no drift over 60 s)
 */
export function computeSceneFrameRanges(
  plan: Pick<FilmPlan, 'timeline' | 'scenes'>,
  fps = FILM_FPS
): { totalFrames: number; scenes: SceneFrameRange[] } {
  const rawScenes = plan.scenes;
  const totalSec =
    Number.isFinite(plan.timeline.totalSec) && plan.timeline.totalSec > 0
      ? plan.timeline.totalSec
      : rawScenes.reduce((acc, s) => acc + Math.max(0, s.seconds), 0);
  const totalFrames = computeTotalFrames(totalSec, fps);

  if (rawScenes.length === 0 || totalFrames === 0) {
    return { totalFrames: 0, scenes: [] };
  }

  // Detect whether scene.start/end are already video-relative or slightly offset.
  // In N3, ScenePlan.start/end are already on the video timeline (0..totalSec).
  const firstStart = rawScenes[0].start;
  const lastEnd = rawScenes[rawScenes.length - 1].end;
  const span = Math.max(0.001, lastEnd - firstStart);
  const baseStart = firstStart >= 0 && firstStart < 0.05 ? 0 : firstStart;
  const scaleToTotal = totalSec > 0 ? totalSec / span : 1;
  const needsRescale = Math.abs(span - totalSec) > 0.15;

  const boundaries: number[] = [0];
  let cursor = 0;

  for (let i = 0; i < rawScenes.length; i += 1) {
    const isLast = i === rawScenes.length - 1;
    if (isLast) {
      boundaries.push(totalFrames);
      break;
    }
    const sc = rawScenes[i];
    const relEnd = needsRescale
      ? (sc.end - baseStart) * scaleToTotal
      : Math.max(0, sc.end - baseStart);
    const remainingScenes = rawScenes.length - (i + 1);
    const maxAllowed = Math.max(cursor + 1, totalFrames - remainingScenes);
    const roundedEnd = Math.round(relEnd * fps);
    const clampedEnd = Math.max(cursor + 1, Math.min(maxAllowed, roundedEnd));
    boundaries.push(clampedEnd);
    cursor = clampedEnd;
  }

  const scenes: SceneFrameRange[] = rawScenes.map((sc, idx) => {
    const startFrame = boundaries[idx];
    const endFrame = boundaries[idx + 1];
    return {
      sceneIndex: idx,
      sceneId: sc.sceneId,
      startSec: startFrame / fps,
      endSec: endFrame / fps,
      startFrame,
      endFrame,
      frameCount: endFrame - startFrame,
    };
  });

  return { totalFrames, scenes };
}

/** Verifies frame ranges cover `[0, totalFrames)` cleanly with zero gaps or overlaps. */
export function areFrameRangesContiguous(
  scenes: ReadonlyArray<SceneFrameRange>,
  totalFrames: number
): boolean {
  if (totalFrames === 0) return scenes.length === 0;
  if (scenes.length === 0) return false;
  if (scenes[0].startFrame !== 0) return false;
  for (let i = 0; i < scenes.length; i += 1) {
    const s = scenes[i];
    if (s.endFrame <= s.startFrame) return false;
    if (s.frameCount !== s.endFrame - s.startFrame) return false;
    if (i > 0 && s.startFrame !== scenes[i - 1].endFrame) return false;
  }
  return scenes[scenes.length - 1].endFrame === totalFrames;
}
