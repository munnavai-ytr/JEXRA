import { shipCam } from '../../examples/pirate_ship/layout';
import type { CamFrame } from '../types';
import type { CameraTrack } from './moves';

const base0 = shipCam(0);

export const pirateDemoTrack: CameraTrack = {
  base: {
    pos: [...base0.pos],
    target: [...base0.target],
    fov: base0.fov,
    roll: base0.roll,
  } satisfies CamFrame,
  moves: [
    { type: 'hold', f0: 0, f1: 3 },
    { type: 'push', f0: 3, f1: 48, to: 0.75 },
    { type: 'arc', f0: 36, f1: 93, deg: 22 },
    { type: 'whip', f0: 90, f1: 98, deg: 35 },
    { type: 'arc', f0: 95, f1: 155, deg: -24 },
    {
      type: 'cut',
      f0: 150,
      cam: {
        pos: [2.95, 1.45, 0.25],
        target: [1.15, 0.85, -0.25],
        fov: 50,
        roll: 0,
      },
    },
    { type: 'arc', f0: 150, f1: 255, deg: 65 },
    { type: 'pull', f0: 225, f1: 306, to: 1.5 },
  ],
};
