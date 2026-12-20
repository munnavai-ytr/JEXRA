// Pure preview playback clock helpers mapping master voice time to scene index & scene-relative frame.
import { FILM_FPS } from './frames.ts';
import type { SceneFrameRange } from './types.ts';

/** Returns the 0-based scene index active at video-timeline `timeSec`. Clamps to valid bounds. */
export function sceneIndexAtTime(
  scenes: ReadonlyArray<SceneFrameRange>,
  timeSec: number,
  fps = FILM_FPS
): number {
  if (scenes.length === 0) return -1;
  if (!Number.isFinite(timeSec) || timeSec <= 0) return 0;
  const frame = Math.floor(timeSec * fps + 1e-6);
  for (let i = 0; i < scenes.length; i += 1) {
    if (frame < scenes[i].endFrame) return i;
  }
  return scenes.length - 1;
}

/** Maps a video-timeline `timeSec` into `{ sceneIndex, sceneFrame, localTimeSec, globalFrame }`. */
export function filmTimeToSceneFrame(
  scenes: ReadonlyArray<SceneFrameRange>,
  timeSec: number,
  fps = FILM_FPS
): {
  sceneIndex: number;
  sceneFrame: number;
  localTimeSec: number;
  globalFrame: number;
} {
  if (scenes.length === 0) {
    return { sceneIndex: -1, sceneFrame: 0, localTimeSec: 0, globalFrame: 0 };
  }
  const totalFrames = scenes[scenes.length - 1].endFrame;
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  const globalFrame = Math.max(0, Math.min(totalFrames - 1, Math.floor(safeTime * fps + 1e-6)));
  const sceneIndex = sceneIndexAtTime(scenes, globalFrame / fps, fps);
  const sc = scenes[sceneIndex];
  const sceneFrame = Math.max(0, Math.min(sc.frameCount - 1, globalFrame - sc.startFrame));
  return {
    sceneIndex,
    sceneFrame,
    localTimeSec: sceneFrame / fps,
    globalFrame,
  };
}

/**
 * Decides whether preview should warm up scene metadata for the next scene.
 * Low-tier devices never pre-build to preserve RAM & WebGL stability.
 */
export function shouldPrebuildNextScene(
  scenes: ReadonlyArray<SceneFrameRange>,
  timeSec: number,
  deviceTier: 'low' | 'mid' | 'high',
  thresholdSec = 1.5,
  fps = FILM_FPS
): boolean {
  if (deviceTier === 'low' || scenes.length < 2) return false;
  const idx = sceneIndexAtTime(scenes, timeSec, fps);
  if (idx < 0 || idx >= scenes.length - 1) return false;
  const remaining = scenes[idx].endSec - timeSec;
  return remaining >= 0 && remaining <= thresholdSec;
}
