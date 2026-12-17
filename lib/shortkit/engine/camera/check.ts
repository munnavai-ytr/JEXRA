import { checkCamera, type CamFrame as CheckerCamFrame } from '../../checkers/camera_check';
import type { CamFrame } from '../types';
import { evalTrack, trackCuts, trackSweeps, type CameraTrack } from './moves';

export function checkShot(
  shot: (F: number) => CamFrame,
  frames: number,
  height: number
): { lines: string[]; pass: boolean } {
  return checkCamera({
    frames,
    height,
    shot: (F) => shot(F) as CheckerCamFrame,
    cuts: [],
    sweeps: [],
  });
}

export function checkTrack(
  track: CameraTrack,
  frames: number,
  height: number
): { lines: string[]; pass: boolean } {
  const result = checkCamera({
    frames,
    height,
    shot: (F) => evalTrack(track, F) as CheckerCamFrame,
    cuts: trackCuts(track),
    sweeps: trackSweeps(track),
  });

  const whipViolations: string[] = [];
  for (const m of track.moves) {
    if (m.type === 'whip') {
      const dur = m.f1 - m.f0;
      if (dur < 3 || dur > 17) {
        whipViolations.push(
          `WHIP: f${m.f0}-f${m.f1} duration ${dur} f (must be 3–17) → FAIL`
        );
      }
    }
  }

  if (whipViolations.length > 0) {
    return {
      lines: [...result.lines, ...whipViolations],
      pass: false,
    };
  }

  return result;
}
