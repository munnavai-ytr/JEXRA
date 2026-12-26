import type { Beat, VideoPlan } from '../plan/types';
import type { Scene, SpecNode } from '../spec/types';
import { hashString, roundNum, type Vec3 } from '../util/rng';

const HERO_SHAPES = ['sphere', 'box', 'torus', 'cylinder', 'capsule'] as const;
const SAT_SHAPES = ['box', 'sphere', 'cone', 'cylinder', 'torus'] as const;

function pickPaletteRef(colorCount: number, idx: number, fallback = '$0'): string {
  if (colorCount <= 0) return fallback;
  return `$${idx % colorCount}`;
}

function getHeroSize(shape: (typeof HERO_SHAPES)[number]): Vec3 {
  switch (shape) {
    case 'sphere':
      return [1.3, 1.3, 1.3];
    case 'box':
      return [1.2, 1.2, 1.2];
    case 'torus':
      return [1.35, 1.35, 0.4];
    case 'cylinder':
      return [1.0, 1.6, 1.0];
    case 'capsule':
      return [0.95, 1.7, 0.95];
  }
}

/**
 * Generates a deterministic, clean, self-contained fallback Scene for a beat.
 * Guaranteed to validate with 0 fixes and pass composition lint with 0 errors.
 */
export function fallbackScene(
  beat: Beat,
  index: number,
  plan: VideoPlan,
  seed: number
): Scene {
  const h = hashString(`${beat.id}:${index}:${seed}`);
  const paletteColorsCount = Math.max(1, Math.min(8, plan.style.palette.length - 1));
  const dur = Math.max(0.5, Math.min(60, roundNum(beat.seconds, 2)));

  const heroShape = HERO_SHAPES[h % HERO_SHAPES.length];
  const heroColor = pickPaletteRef(paletteColorsCount, index);
  const accentColor = pickPaletteRef(paletteColorsCount, index + 1);
  const altColor = pickPaletteRef(paletteColorsCount, index + 2);

  const satCount = 3 + ((h >>> 4) % 2); // 3 or 4 satellites
  const baseAngle = ((h >>> 8) % 360) * (Math.PI / 180);

  const satellites: SpecNode[] = [];
  for (let i = 0; i < satCount; i += 1) {
    const angle = baseAngle + (i * Math.PI * 2) / satCount;
    const radius = 1.45 + ((h >>> (i * 3)) % 3) * 0.15;
    const height = 0.7 + ((i % 2) * 0.55);
    const satShape = SAT_SHAPES[(h + i * 7) % SAT_SHAPES.length];
    const satColor = i % 2 === 0 ? accentColor : altColor;
    const phase = roundNum((i / satCount) * Math.PI * 2, 3);

    satellites.push({
      id: `sat_${i + 1}`,
      module: 'prim',
      props: {
        shape: satShape,
        size: satShape === 'torus' ? [0.45, 0.45, 0.15] : [0.32, 0.32, 0.32],
        color: satColor,
        rough: 0.45,
        metal: 0.15,
      },
      transform: {
        pos: [
          roundNum(Math.cos(angle) * radius, 3),
          roundNum(height, 3),
          roundNum(Math.sin(angle) * radius, 3),
        ],
      },
      behaviors: [
        {
          type: 'orbit',
          center: [0, roundNum(height, 3), 0],
          radius: roundNum(radius, 3),
          rps: i % 2 === 0 ? 0.12 : -0.09,
          heightAmp: 0.12,
          phase,
        },
        {
          type: 'spin',
          axis: 'y',
          rps: i % 2 === 0 ? 0.25 : -0.2,
        },
      ],
    });
  }

  const camSide = (h & 1) === 0 ? -0.45 : 0.45;
  const angleDeg = 135 + ((h >>> 12) % 90);

  return {
    id: `s${index + 1}`,
    beatId: beat.id,
    start: 0,
    dur,
    background: {
      kind: 'gradient',
      a: '$bg',
      b: accentColor,
      angleDeg,
    },
    camera: {
      fovDeg: 40,
      pos: {
        keys: [
          { t: 0, v: [camSide, 1.85, 5.2] },
          { t: dur, v: [-camSide * 0.5, 1.55, 4.5], ease: 'inOutCubic' },
        ],
      },
      target: [0, 1.0, 0],
    },
    nodes: [
      {
        id: 'amb_light',
        module: 'light',
        props: {
          kind: 'ambient',
          color: '#ffffff',
          intensity: 0.9,
          castShadow: false,
        },
      },
      {
        id: 'key_light',
        module: 'light',
        props: {
          kind: 'dir',
          color: '#fff8ec',
          intensity: 2.2,
          castShadow: true,
        },
        transform: {
          pos: [4, 7, 5],
        },
      },
      {
        id: 'floor',
        module: 'ground',
        props: {
          color: '$bg',
          size: [14, 14],
          grid: true,
        },
        transform: {
          pos: [0, 0, 0],
        },
      },
      {
        id: 'hero',
        module: 'prim',
        props: {
          shape: heroShape,
          size: getHeroSize(heroShape),
          color: heroColor,
          rough: 0.35,
          metal: 0.25,
          outline: true,
        },
        transform: {
          pos: [0, 1.15, 0],
          rot: [10, (h >>> 6) % 360, 0],
        },
        behaviors: [
          { type: 'bob', axis: 'y', amp: 0.14, hz: 0.45 },
          { type: 'spin', axis: 'y', rps: 0.14 },
        ],
      },
      ...satellites,
    ],
    effects: [
      {
        module: 'fx.vignette',
        props: { amount: 0.3 },
      },
    ],
  };
}
