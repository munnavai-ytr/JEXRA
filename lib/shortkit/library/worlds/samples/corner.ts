import type { WorldDef } from '../types';

export const sampleCorner: WorldDef = {
  version: 1,
  id: 'sample_corner',
  name: 'Brick Street Corner',
  blurb: '24x24 m street corner with L-shaped brick shop, hip roof, crosswalk, bus stop, and lamps.',
  tags: ['outdoor', 'urban', 'street', 'sample'],
  hours: ['afternoon', 'night'],
  bounds: {
    x: [-11, 11],
    z: [-11, 11],
  },
  lighting: { base: 'day' },
  materials: {
    asphalt: { color: '#4c525e', color2: '#3a3f4a', pattern: 'noise', scale: 3, rough: 0.92, seed: 3 },
    sidewalkStone: { color: '#c4baa8', pattern: 'tiles', scale: 2.2, rough: 0.86, seed: 8 },
    brickWall: { color: '#b55b43', color2: '#6b473a', pattern: 'bricks', scale: 1.8, rough: 0.84, seed: 12 },
    slateRoof: { color: '#44556b', pattern: 'planks', scale: 1.5, rough: 0.78, seed: 17 },
    trimPaint: { color: '#efe2ce', pattern: 'none', rough: 0.72 },
    ironDark: { color: '#2f3540', pattern: 'metal', rough: 0.42 },
    crosswalk: { color: '#f2ede2', color2: '#4c525e', pattern: 'stripes', scale: 1.2, rough: 0.88, seed: 2 },
    glassWarm: {
      color: '#ffe4a3',
      pattern: 'none',
      rough: 0.35,
      emissive: { color: '#ffaa44', intensity: 0.12, night: 1.8 },
    },
    woodFence: { color: '#8d5b34', pattern: 'planks', scale: 1.2, rough: 0.78, seed: 29 },
    shelterCanopy: { color: '#2d7a76', pattern: 'none', rough: 0.65 },
  },
  nodes: [
    { t: 'prim', id: 'roadBase', shape: 'plane', size: [24, 1, 24], pos: [0, 0, 0], mat: 'asphalt', cast: false, receive: true, ink: false },

    {
      t: 'sweep',
      id: 'mainRoad',
      path: [
        [-11, 0.02, 3.8],
        [0, 0.02, 3.8],
        [11, 0.02, 3.8],
      ],
      profile: 'rect',
      size: [6.4, 0.04],
      mat: 'asphalt',
    },
    {
      t: 'sweep',
      id: 'cornerSidewalk',
      path: [
        [-10, 0.08, -1.5],
        [-2.5, 0.08, -1.5],
        [3.5, 0.08, -1.5],
        [10, 0.08, -1.5],
      ],
      profile: 'rect',
      size: [5.4, 0.16],
      mat: 'sidewalkStone',
    },

    { t: 'prim', id: 'crosswalkPad', shape: 'plane', size: [2.6, 1, 5.2], pos: [4.2, 0.03, 3.8], mat: 'crosswalk', cast: false, receive: true, ink: false },

    {
      t: 'extrude',
      id: 'cornerShop',
      pos: [0, 0.15, 0],
      outline: [
        [-7.5, -8.5],
        [1.5, -8.5],
        [1.5, -5.2],
        [-2.8, -5.2],
        [-2.8, -3.2],
        [-7.5, -3.2],
      ],
      height: 4.8,
      mat: 'brickWall',
      capMat: 'slateRoof',
    },
    {
      t: 'roof',
      id: 'shopRoof',
      kind: 'hip',
      rect: { center: [-3.0, -6.85], size: [9.0, 3.3] },
      baseY: 4.95,
      rise: 1.85,
      overhang: 0.35,
      mat: 'slateRoof',
      ridgeMat: 'trimPaint',
    },

    {
      t: 'wall',
      id: 'shopFacade',
      pos: [0, 0.16, 0],
      from: [-7.5, -3.15],
      to: [-2.8, -3.15],
      height: 3.1,
      thickness: 0.2,
      mat: 'trimPaint',
      trimMat: 'woodFence',
      openings: [
        { kind: 'door', at: 0.32, width: 1.05, height: 2.15 },
        { kind: 'window', at: 0.72, width: 1.35, height: 1.15, sill: 0.85 },
      ],
    },
    { t: 'prim', shape: 'box', size: [1.3, 1.1, 0.05], pos: [-4.12, 1.58, -3.2], mat: 'glassWarm', cast: false, ink: false, solid: false },

    {
      t: 'array',
      id: 'lampPosts',
      kind: 'linear',
      count: 3,
      step: [5.5, 0, 0],
      pos: [-6.5, 0.16, 0.55],
      child: {
        t: 'group',
        children: [
          { t: 'prim', shape: 'cyl', size: [0.08, 3.1, 0.06], pos: [0, 1.55, 0], mat: 'ironDark' },
          { t: 'prim', shape: 'rbox', size: [0.12, 0.1, 0.55], pos: [0, 3.05, 0.22], mat: 'ironDark', solid: false },
          { t: 'prim', shape: 'ball', size: [0.16, 0.18, 0.16], pos: [0, 2.88, 0.45], mat: 'glassWarm', solid: false, ink: false },
        ],
      },
    },
    { t: 'light', id: 'lamp1', kind: 'point', color: '#ffca7a', intensity: 1.7, reach: 10, nightOnly: true, pos: [-6.5, 3.0, 1.0] },
    { t: 'light', id: 'lamp2', kind: 'point', color: '#ffca7a', intensity: 1.7, reach: 10, nightOnly: true, pos: [-1.0, 3.0, 1.0] },
    { t: 'light', id: 'lamp3', kind: 'point', color: '#ffca7a', intensity: 1.7, reach: 10, nightOnly: true, pos: [4.5, 3.0, 1.0] },

    {
      t: 'array',
      id: 'fencePosts',
      kind: 'linear',
      count: 5,
      step: [1.3, 0, 0],
      pos: [3.6, 0.16, -4.1],
      child: {
        t: 'group',
        children: [
          { t: 'prim', shape: 'rbox', size: [0.14, 1.05, 0.14], pos: [0, 0.52, 0], mat: 'woodFence', solid: false },
          { t: 'prim', shape: 'box', size: [1.3, 0.1, 0.06], pos: [0.65, 0.78, 0], mat: 'woodFence', solid: false },
        ],
      },
    },

    {
      t: 'group',
      id: 'busStop',
      pos: [1.8, 0.16, -1.9],
      children: [
        { t: 'prim', shape: 'cyl', size: [0.055, 2.25, 0.055], pos: [-0.95, 1.12, -0.45], mat: 'ironDark', solid: false },
        { t: 'prim', shape: 'cyl', size: [0.055, 2.25, 0.055], pos: [0.95, 1.12, -0.45], mat: 'ironDark', solid: false },
        { t: 'prim', shape: 'rbox', size: [2.2, 0.14, 1.25], pos: [0, 2.25, 0], rot: [0.08, 0, 0], mat: 'shelterCanopy', solid: false },
        { t: 'prim', shape: 'rbox', size: [1.55, 0.09, 0.45], pos: [0, 0.46, -0.22], mat: 'woodFence' },
      ],
    },
    {
      t: 'backdrop',
      id: 'citySkyline',
      kind: 'city',
      radius: 26,
      height: 12,
      color: '#52627b',
      seed: 19,
    },
  ],
  anchors: [
    { id: 'corner', label: 'Street Corner', pos: [-2.0, 0.16, -0.4], face: 0.4 },
    { id: 'shopDoor', label: 'Bakery Door', pos: [-6.0, 0.16, -2.1], face: 0.15 },
    { id: 'busStop', label: 'Bus Stop', pos: [1.8, 0.16, -0.8], face: 0.0 },
    { id: 'crosswalk', label: 'Crosswalk Curb', pos: [4.2, 0.16, 0.2], face: 3.14 },
    { id: 'roadMid', label: 'Street Lane', pos: [-0.5, 0.02, 3.6], face: -2.8 },
  ],
  stillCams: [
    { id: 'wide', label: 'Corner Wide', pos: [6.8, 3.1, 6.2], target: [-2.0, 1.4, -2.5], fov: 50 },
    { id: 'bus', label: 'Bus Stop Mid', pos: [-2.4, 1.75, 2.6], target: [1.8, 1.1, -1.6], fov: 46 },
    { id: 'shop', label: 'Shop Hero', pos: [-3.4, 1.2, 0.8], target: [-5.6, 1.3, -2.8], fov: 44 },
  ],
  source: 'builtin',
};
