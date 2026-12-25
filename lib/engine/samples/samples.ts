import type { VideoSpec } from '../spec/types';

/**
 * Sample 1: "Orbit cube" — validates with zero fixes.
 */
export const SAMPLE_ORBIT_CUBE: VideoSpec = {
  v: 1,
  meta: {
    id: 'sample_orbit_cube',
    title: 'Orbit Cube',
    aspect: '9:16',
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 6,
    seed: 101,
  },
  palette: {
    bg: '#0f172a',
    colors: ['#f59e0b', '#38bdf8', '#f8fafc'],
  },
  scenes: [
    {
      id: 's1',
      start: 0,
      dur: 6,
      background: { kind: 'color', a: '$bg' },
      camera: {
        fovDeg: 40,
        pos: [0, 1.8, 4.2],
        target: [0, 0.7, 0],
        behaviors: [
          {
            type: 'orbit',
            center: [0, 1.4, 0],
            radius: 4.2,
            heightAmp: 0.3,
            rps: 0.16,
          },
        ],
      },
      nodes: [
        {
          id: 'key_light',
          module: 'light',
          props: { kind: 'dir', color: '#ffffff', intensity: 2.2, castShadow: true },
          transform: { pos: [3, 5, 4] },
        },
        {
          id: 'fill_light',
          module: 'light',
          props: { kind: 'ambient', color: '$2', intensity: 0.6 },
        },
        {
          id: 'floor',
          module: 'ground',
          props: { color: '#1e293b', size: [12, 12], grid: true },
        },
        {
          id: 'hero_cube',
          module: 'prim',
          props: {
            shape: 'box',
            size: [1.1, 1.1, 1.1],
            color: '$0',
            rough: 0.35,
            metal: 0.25,
          },
          transform: { pos: [0, 0.75, 0] },
          behaviors: [{ type: 'spin', axis: 'y', rps: 0.25 }],
        },
      ],
    },
  ],
  captions: { mode: 'none' },
  audio: {},
};

/**
 * Sample 2: "Three-scene demo" — validates with zero fixes.
 */
export const SAMPLE_THREE_SCENE: VideoSpec = {
  v: 1,
  meta: {
    id: 'sample_three_scene',
    title: 'Three-Scene Demo',
    aspect: '9:16',
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 12,
    seed: 202,
  },
  palette: {
    bg: '#111827',
    colors: ['#f59e0b', '#22d3ee', '#a78bfa', '#f8fafc'],
  },
  scenes: [
    {
      id: 's1',
      beatId: 'b1',
      start: 0,
      dur: 4,
      background: { kind: 'gradient', a: '$bg', b: '#1e293b', angleDeg: 180 },
      camera: {
        fovDeg: 42,
        pos: {
          keys: [
            { t: 0, v: [0, 1.2, 5.2], ease: 'outCubic' },
            { t: 4, v: [0.8, 1.1, 3.2], ease: 'inOut' },
          ],
        },
        target: [0, 0.9, 0],
      },
      nodes: [
        {
          id: 'l1',
          module: 'light',
          props: { kind: 'dir', color: '#ffffff', intensity: 2, castShadow: true },
          transform: { pos: [2, 4, 3] },
        },
        {
          id: 'floor1',
          module: 'ground',
          props: { color: '#0f172a', size: [10, 10], grid: true },
        },
        {
          id: 'orb1',
          module: 'prim',
          props: { shape: 'sphere', size: [1, 1, 1], color: '$0', rough: 0.25, metal: 0.4, segments: 18 },
          transform: { pos: [0, 1, 0] },
          behaviors: [{ type: 'bob', axis: 'y', amp: 0.22, hz: 0.7 }],
        },
      ],
      effects: [{ module: 'fx.vignette', props: { amount: 0.35 } }],
    },
    {
      id: 's2',
      beatId: 'b2',
      start: 4,
      dur: 4,
      transitionIn: { type: 'fade', dur: 0.6 },
      background: { kind: 'gradient', a: '#0f172a', b: '#172554', angleDeg: 145 },
      camera: {
        fovDeg: 38,
        pos: {
          keys: [
            { t: 0, v: [-2.6, 1.4, 3.6], ease: 'outBack' },
            { t: 4, v: [2.2, 1.2, 3.4], ease: 'inOutCubic' },
          ],
        },
        target: [0, 0.8, 0],
      },
      nodes: [
        {
          id: 'l2',
          module: 'light',
          props: { kind: 'point', color: '$1', intensity: 3 },
          transform: { pos: [-1.5, 2.5, 2] },
        },
        {
          id: 'pillar',
          module: 'prim',
          props: { shape: 'cylinder', size: [0.7, 1.6, 0.7], color: '$1', rough: 0.4, segments: 16 },
          transform: { pos: [0, 0.8, 0] },
          behaviors: [{ type: 'pulse', amp: 0.08, hz: 1.1 }],
        },
      ],
      effects: [{ module: 'fx.vignette', props: { amount: 0.4 } }],
    },
    {
      id: 's3',
      beatId: 'b3',
      start: 8,
      dur: 4,
      transitionIn: { type: 'slide', dur: 0.5, dir: 'l' },
      background: { kind: 'gradient', a: '#1e1b4b', b: '#0f172a', angleDeg: 160 },
      camera: {
        fovDeg: 36,
        pos: {
          keys: [
            { t: 0, v: [0, 1.3, 4.4], ease: 'outCubic' },
            { t: 4, v: [0, 1.0, 2.8], ease: 'linear' },
          ],
        },
        target: [0, 0.9, 0],
      },
      nodes: [
        {
          id: 'l3',
          module: 'light',
          props: { kind: 'dir', color: '#ffffff', intensity: 2.2 },
          transform: { pos: [1, 3.5, 3] },
        },
        {
          id: 'ring',
          module: 'prim',
          props: { shape: 'torus', size: [1.1, 1.1, 0.3], color: '$2', rough: 0.2, metal: 0.6, segments: 16 },
          transform: { pos: [0, 0.95, 0] },
          behaviors: [{ type: 'spin', axis: 'y', rps: 0.35 }],
        },
      ],
      effects: [{ module: 'fx.vignette', props: { amount: 0.3 } }],
    },
  ],
  captions: {
    mode: 'words',
    words: [
      { t0: 0.4, t1: 1.1, text: 'Watch' },
      { t0: 1.15, t1: 1.9, text: 'motion' },
      { t0: 4.5, t1: 5.4, text: 'shift' },
      { t0: 8.4, t1: 9.2, text: 'smoothly' },
    ],
  },
  audio: {},
};

/**
 * Sample 3: "Budget stress" — intentionally invalid/over-budget to exercise repairs.
 */
export const SAMPLE_BUDGET_STRESS: Record<string, unknown> = {
  v: 1,
  extraRootKey: true,
  meta: {
    id: 'sample_budget_stress',
    title: 'This intentionally overly long title exceeds the sixty character cap for repair testing',
    aspect: '16:9',
    width: 1920,
    height: 1080,
    fps: 60,
    durationSec: 99,
    seed: 303,
  },
  palette: {
    bg: '#10141e',
    colors: ['#f59e0b', '#ef4444'],
  },
  scenes: [
    {
      id: 'stress_1',
      start: 5,
      dur: 6,
      background: { kind: 'color', a: '$7' },
      camera: {
        fovDeg: 140,
        pos: {
          keys: Array.from({ length: 70 }, (_, i) => ({
            t: i * 0.12,
            v: [Math.sin(i * 0.2) * 3, 1.5, 4],
            ease: 'linear',
          })),
        },
        target: [0, 0.5, 0],
        behaviors: [{ type: 'follow', nodeId: 'does_not_exist', offset: [0, 1, 3] }],
      },
      nodes: [
        {
          id: 'dup',
          module: 'light',
          props: { kind: 'dir', color: '#ffffff', intensity: 2 },
        },
        {
          id: 'dup',
          module: 'mystery.widget',
          props: { magic: true },
        },
        {
          id: 'bad_img',
          module: 'image',
          props: { assetId: 'missing_asset', size: [1, 1] },
        },
        ...Array.from({ length: 158 }, (_, i) => ({
          id: `box_${i}`,
          module: 'prim',
          props: {
            shape: 'box',
            size: [0.3, 0.3, 0.3],
            color: i % 5 === 0 ? '$6' : '$0',
          },
          transform: {
            pos: [(i % 12) * 0.5 - 2.75, 0.3, Math.floor(i / 12) * 0.5 - 3],
          },
        })),
      ],
      effects: [{ module: 'fx.nonexistent', props: { amount: 1 } }],
    },
  ],
  captions: { mode: 'none' },
  audio: {
    music: { track: 'should_be_stripped' },
  },
};

export interface EngineSampleEntry {
  id: 'orbit_cube' | 'three_scene' | 'budget_stress';
  label: string;
  description: string;
  spec: unknown;
}

export const ENGINE_SAMPLES: readonly EngineSampleEntry[] = [
  {
    id: 'orbit_cube',
    label: 'Orbit cube',
    description: 'Single 6s scene with spinning cube and orbiting camera (0 fixes).',
    spec: SAMPLE_ORBIT_CUBE,
  },
  {
    id: 'three_scene',
    label: 'Three-scene demo',
    description: '3 scenes, transitions, gradients, keyframes, easings, vignette (0 fixes).',
    spec: SAMPLE_THREE_SCENE,
  },
  {
    id: 'budget_stress',
    label: 'Budget stress',
    description: 'Over-budget nodes/keys, bad refs, unknown module, extra keys (repaired).',
    spec: SAMPLE_BUDGET_STRESS,
  },
];
