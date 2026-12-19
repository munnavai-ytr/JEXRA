import { evalTrack, trackCuts, type CameraTrack } from '../engine/camera/moves';

export interface CameraEnergy {
  viewDegPerFrame: number; // mean angular change of the view direction between consecutive frames
  dollyPctPerFrame: number; // mean |Δ(distance camera→target)| / distance * 100
  posCmPerFrame: number; // mean camera position displacement in centimetres
  movingFrac: number; // fraction of frames with posCm > 0.8 OR viewDeg > 0.12
}

export function cameraEnergy(track: CameraTrack, totalFrames: number): CameraEnergy {
  if (!Number.isFinite(totalFrames) || totalFrames < 2) {
    return {
      viewDegPerFrame: 0,
      dollyPctPerFrame: 0,
      posCmPerFrame: 0,
      movingFrac: 0,
    };
  }

  const skipFrames = new Set<number>();
  for (const cutF of trackCuts(track)) {
    skipFrames.add(cutF - 1);
    skipFrames.add(cutF);
    skipFrames.add(cutF + 1);
  }

  let viewDegSum = 0;
  let dollyPctSum = 0;
  let posCmSum = 0;
  let movingCount = 0;
  let pairCount = 0;

  for (let f = 1; f < totalFrames; f++) {
    // Skip the frame pair crossing a cut and ±1 frame around it
    if (skipFrames.has(f) || skipFrames.has(f - 1)) continue;

    const a = evalTrack(track, f - 1);
    const b = evalTrack(track, f);

    const ax = a.target[0] - a.pos[0];
    const ay = a.target[1] - a.pos[1];
    const az = a.target[2] - a.pos[2];
    const al = Math.hypot(ax, ay, az);

    const bx = b.target[0] - b.pos[0];
    const by = b.target[1] - b.pos[1];
    const bz = b.target[2] - b.pos[2];
    const bl = Math.hypot(bx, by, bz);

    let viewDeg = 0;
    if (al > 1e-6 && bl > 1e-6) {
      const dot = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (al * bl)));
      viewDeg = (Math.acos(dot) * 180) / Math.PI;
    }

    const posCm = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]) * 100;
    const dollyPct = al > 1e-6 ? (Math.abs(bl - al) / al) * 100 : 0;

    viewDegSum += viewDeg;
    dollyPctSum += dollyPct;
    posCmSum += posCm;
    if (posCm > 0.8 || viewDeg > 0.12) {
      movingCount++;
    }
    pairCount++;
  }

  if (pairCount === 0) {
    return {
      viewDegPerFrame: 0,
      dollyPctPerFrame: 0,
      posCmPerFrame: 0,
      movingFrac: 0,
    };
  }

  return {
    viewDegPerFrame: viewDegSum / pairCount,
    dollyPctPerFrame: dollyPctSum / pairCount,
    posCmPerFrame: posCmSum / pairCount,
    movingFrac: movingCount / pairCount,
  };
}
