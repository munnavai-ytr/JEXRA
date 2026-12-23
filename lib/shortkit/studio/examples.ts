import type { PropDef } from '../library/props/types';
import type { Palette } from '../library/worlds/types';
import type { StudioWorldRecipe } from './recipe';

export interface StudioWorldExample {
  id: string;
  description: string;
  placeKey: string;
  recipe: StudioWorldRecipe;
}

/**
 * 4 worked description -> recipe examples using real templates, generators, and palettes.
 * Also drives the offline Demo mode in the Lab AI Studio panel.
 */
export const STUDIO_WORLD_EXAMPLES: readonly StudioWorldExample[] = [
  {
    id: 'bakery_morning',
    description: 'Cozy neighborhood bakery shop interior in warm morning light with bread crates and potted herb.',
    placeKey: 'bakery_morning',
    recipe: {
      mode: 'customise',
      base: 'shop_inside',
      name: 'Morning Bakery',
      blurb: 'Sunlit corner bakery shop interior with pastel walls, wooden floor, display counter, bread crates, and morning glow.',
      tags: ['indoor', 'shop', 'market', 'day'],
      hours: ['dawn', 'afternoon', 'night'],
      palette: 'pastelHome',
      lighting: { base: 'indoor', weather: 'clear' },
      patch: [
        {
          op: 'setLighting',
          lighting: { base: 'indoor', weather: 'clear' },
        },
        {
          op: 'addNode',
          node: { t: 'prop', id: 'bread_crate', prop: 'crate', pos: [2.4, 0, -1.6], rot: [0, -0.35, 0], scale: 0.85 },
        },
        {
          op: 'addNode',
          node: { t: 'prop', id: 'bakery_pot', prop: 'pot', pos: [-2.8, 0, 2.2], scale: 0.9 },
        },
        {
          op: 'addNode',
          node: { t: 'prop', id: 'bakery_cup', prop: 'cup', pos: [0.35, 0.94, -0.15], scale: 0.9 },
        },
      ],
    },
  },
  {
    id: 'rainy_alley_night',
    description: 'Rainy neon back alley at night with wet road, shuttered shops, fences, crates, and glowing street lamps.',
    placeKey: 'rainy_alley_night',
    recipe: {
      mode: 'compose',
      name: 'Rainy Night Alley',
      blurb: 'Moody rain-slicked urban alley at night framed by shuttered shopfronts, glowing street lamps, crates, and fences.',
      tags: ['outdoor', 'street', 'night'],
      hours: ['night', 'dawn'],
      bounds: { x: [-9.5, 9.5], z: [-7.5, 7.5] },
      palette: 'nightNeon',
      lighting: { base: 'night', weather: 'storm' },
      materials: {
        alleyGround: { color: '#2B3142', color2: '#1F2433', pattern: 'stone', scale: 3.5, rough: 0.55 },
      },
      nodes: [
        { t: 'prim', id: 'alley_floor', shape: 'plane', size: [30, 0.05, 24], pos: [0, -0.025, 0], mat: 'alleyGround', solid: false, cast: false, ink: false },
        { t: 'ref', id: 'alley_road', generator: 'road', params: { length: 18, width: 4.8, sidewalks: true, crosswalk: false, kind: 'asphalt' }, seed: 4101, pos: [0, 0, 1.4] },
        { t: 'ref', id: 'shop_left', generator: 'shopFront', params: { width: 5.2, depth: 3.6, floors: 2, awning: true }, seed: 4102, pos: [-3.4, 0, -4.4] },
        { t: 'ref', id: 'shop_right', generator: 'shopFront', params: { width: 5.0, depth: 3.6, floors: 2, awning: true }, seed: 4103, pos: [3.4, 0, -4.4] },
        { t: 'ref', id: 'alley_fence', generator: 'fence', params: { length: 7, style: 'stoneWall', posts: true }, seed: 4104, pos: [0, 0, 5.8] },
        { t: 'ref', id: 'lamp_w', generator: 'lampPost', params: { height: 3.6, style: 'modern', lit: true }, seed: 4105, pos: [-5.8, 0, 4.2] },
        { t: 'ref', id: 'lamp_e', generator: 'lampPost', params: { height: 3.6, style: 'modern', lit: true }, seed: 4106, pos: [5.6, 0, -1.2] },
        { t: 'ref', id: 'side_tree', generator: 'tree', params: { kind: 'round', height: 4.4, spread: 0.9, sway: true }, seed: 4107, pos: [-7.6, 0, -4.2] },
        { t: 'prop', id: 'crate_a', prop: 'crate', pos: [-6.4, 0, -1.8], rot: [0, 0.25, 0], scale: 0.9 },
        { t: 'prop', id: 'barrel_a', prop: 'barrel', pos: [6.8, 0, -2.0], scale: 0.95 },
        { t: 'prop', id: 'bucket_a', prop: 'bucket', pos: [6.1, 0, -1.4], scale: 0.85 },
      ],
      anchors: [
        { id: 'center', label: 'Wet Road', pos: [0, 0.05, 1.4], face: 0 },
        { id: 'westWalk', label: 'West Lamp', pos: [-5.2, 0.14, 2.2], face: 0.5 },
        { id: 'eastWalk', label: 'East Shop', pos: [3.2, 0.14, -1.2], face: Math.PI },
        { id: 'southWall', label: 'By Wall', pos: [0.4, 0.05, 4.2], face: Math.PI },
        { id: 'westShop', label: 'West Awning', pos: [-3.2, 0.14, -1.4], face: Math.PI },
        { id: 'farEast', label: 'East End', pos: [7.4, 0.05, 1.6], face: -Math.PI * 0.5 },
      ],
      stillCams: [
        { id: 'wide', label: 'Wide Alley', pos: [7.2, 2.8, 5.2], target: [-1.0, 1.4, -1.8], fov: 50 },
        { id: 'medium', label: 'Neon Shops', pos: [-5.8, 1.8, 4.6], target: [1.4, 1.3, -2.2], fov: 46 },
        { id: 'low', label: 'Low Puddle', pos: [5.4, 0.95, 4.2], target: [-1.6, 1.3, -1.6], fov: 48 },
      ],
    },
  },
  {
    id: 'fishing_pier_dawn',
    description: 'Quiet old fishing village pier in foggy dawn mist with lantern post and moored boat.',
    placeKey: 'fishing_pier_dawn',
    recipe: {
      mode: 'customise',
      base: 'harbor_dock',
      name: 'Foggy Village Pier',
      blurb: 'Weathered timber fishing pier emerging from soft foggy dawn mist with warm lantern glow and crates.',
      tags: ['outdoor', 'harbor', 'village', 'day', 'night'],
      hours: ['dawn', 'night', 'afternoon'],
      palette: 'oldVillage',
      lighting: { base: 'dawn', weather: 'foggy' },
      patch: [
        { op: 'setLighting', lighting: { base: 'dawn', weather: 'foggy' } },
        { op: 'addNode', node: { t: 'prop', id: 'pier_barrel', prop: 'barrel', pos: [1.2, 0.58, 3.6], scale: 0.9 } },
        { op: 'addNode', node: { t: 'prop', id: 'pier_sack', prop: 'sack', pos: [-1.1, 0.58, 1.1], rot: [0, 0.4, 0], scale: 0.9 } },
        { op: 'addNode', node: { t: 'prop', id: 'pier_bucket', prop: 'bucket', pos: [1.0, 0.58, -0.4], scale: 0.85 } },
      ],
    },
  },
  {
    id: 'hilltop_camp_stars',
    description: 'Quiet hilltop campsite under the stars with rolling hills, glowing campfire, tent, rocks, and pine trees.',
    placeKey: 'hilltop_camp_stars',
    recipe: {
      mode: 'compose',
      name: 'Hilltop Star Camp',
      blurb: 'Peaceful hilltop campsite overlooking rolling night hills with a warm glowing campfire, tent, boulders, and pines.',
      tags: ['outdoor', 'forest', 'night'],
      hours: ['night', 'dawn'],
      bounds: { x: [-10, 10], z: [-8.5, 8.5] },
      palette: 'deepForest',
      lighting: { base: 'night', weather: 'clear' },
      materials: {
        hillGrass: { color: '#3E5E36', color2: '#2D4529', pattern: 'grass', scale: 4.5, rough: 0.92 },
      },
      nodes: [
        { t: 'prim', id: 'hill_base', shape: 'plane', size: [34, 0.05, 30], pos: [0, -0.025, 0], mat: 'hillGrass', solid: false, cast: false, ink: false },
        { t: 'ref', id: 'camp_main', generator: 'campsite', params: { radius: 5.5, tentStyle: 'dome', logs: true, trees: true }, seed: 5201, pos: [0, 0, 0.5] },
        { t: 'ref', id: 'hill_rocks_l', generator: 'rockCluster', params: { size: 1.2, count: 5, moss: true }, seed: 5202, pos: [-6.4, 0, -3.2] },
        { t: 'ref', id: 'hill_rocks_r', generator: 'rockCluster', params: { size: 1.0, count: 4, moss: true }, seed: 5203, pos: [6.8, 0, 3.6] },
        { t: 'ref', id: 'pine_nw', generator: 'tree', params: { kind: 'pine', height: 5.6, spread: 1.0, sway: true }, seed: 5204, pos: [-7.4, 0, 3.8] },
        { t: 'ref', id: 'pine_ne', generator: 'tree', params: { kind: 'pine', height: 6.0, spread: 1.1, sway: true }, seed: 5205, pos: [6.6, 0, -4.4] },
        { t: 'ref', id: 'camp_lamp', generator: 'lampPost', params: { height: 2.9, style: 'classic', lit: true }, seed: 5206, pos: [4.2, 0, 1.8] },
        { t: 'backdrop', id: 'night_hills', kind: 'hills', radius: 38, height: 11, color: '#263447', seed: 5207 },
        { t: 'prop', id: 'camp_pot', prop: 'pot', pos: [0.8, 0, 1.6], scale: 0.9 },
        { t: 'prop', id: 'camp_crate', prop: 'crate', pos: [-3.4, 0, 2.2], rot: [0, 0.5, 0], scale: 0.85 },
        { t: 'prop', id: 'camp_bottle', prop: 'bottle', pos: [-2.8, 0, 1.9], scale: 0.85 },
      ],
      anchors: [
        { id: 'campfire', label: 'By Campfire', pos: [0, 0, 2.8], face: Math.PI },
        { id: 'westLog', label: 'West Side', pos: [-3.8, 0, 0.4], face: Math.PI * 0.5 },
        { id: 'eastLog', label: 'East Side', pos: [3.2, 0, 0.2], face: -Math.PI * 0.5 },
        { id: 'southLookout', label: 'South Ridge', pos: [-0.8, 0, 5.8], face: Math.PI },
        { id: 'northPines', label: 'North Pines', pos: [0.6, 0, -5.4], face: 0 },
        { id: 'byRocks', label: 'By Boulders', pos: [-5.8, 0, 1.4], face: 0.7 },
      ],
      stillCams: [
        { id: 'wide', label: 'Wide Hilltop', pos: [0.8, 3.6, 7.6], target: [0, 1.1, -0.4], fov: 50 },
        { id: 'medium', label: 'Firelight View', pos: [5.6, 1.9, 5.4], target: [-0.4, 0.9, 0.2], fov: 45 },
        { id: 'low', label: 'Low Ridge', pos: [-4.8, 1.0, 5.8], target: [0.4, 1.0, 0.2], fov: 48 },
      ],
    },
  },
];

export const STUDIO_PROP_EXAMPLES: readonly PropDef[] = [
  {
    version: 1,
    id: 'teapot',
    name: 'Ceramic Teapot',
    blurb: 'Chunky round ceramic teapot with arched handle, curved spout, lid knob, and glazed rim.',
    category: 'food',
    tags: ['tea', 'kitchen', 'ceramic'],
    height: 0.58,
    grip: { mode: 'one', pos: [0.22, 0.28, 0] },
    storyReady: false,
    source: 'ai',
    parts: [
      {
        shape: 'lathe',
        size: [1, 1, 1],
        pos: [0, 0, 0],
        color: '#D67B5A',
        shade2: '#EBC2A8',
        sheen: 0.38,
        ink: true,
        tone: 'soft',
        profile: [
          [0.09, 0],
          [0.14, 0.03],
          [0.2, 0.14],
          [0.19, 0.25],
          [0.12, 0.34],
          [0.1, 0.37],
        ],
      },
      { shape: 'cyl', size: [0.11, 0.04, 0.1], pos: [0, 0.37, 0], color: '#F2E5D5', bevel: 0.01, ink: true },
      { shape: 'ball', size: [0.045, 0.04, 0.045], pos: [0, 0.42, 0], color: '#D67B5A', ink: true },
      { shape: 'torus', size: [0.11, 0.025, 0.11], pos: [0.18, 0.2, 0], rot: [0, 0, 0], color: '#C46847', ink: true },
      { shape: 'cyl', size: [0.04, 0.19, 0.026], pos: [-0.21, 0.24, 0], rot: [0, 0, 0.68], color: '#E8B899', ink: true },
      { shape: 'rbox', size: [0.26, 0.035, 0.26], pos: [0, 0.018, 0], color: '#8E4F39', round: 0.015, ink: true },
    ],
  },
  {
    version: 1,
    id: 'lantern',
    name: 'Brass Lantern',
    blurb: 'Handheld brass oil lantern with glowing glass chamber, domed cap, base foot, and wire bail.',
    category: 'tool',
    tags: ['light', 'night', 'brass'],
    height: 0.72,
    grip: { mode: 'one', pos: [0, 0.62, 0] },
    storyReady: false,
    source: 'ai',
    parts: [
      { shape: 'cyl', size: [0.14, 0.08, 0.12], pos: [0, 0.04, 0], color: '#8E6B3A', bevel: 0.01, ink: true },
      { shape: 'cyl', size: [0.1, 0.26, 0.11], pos: [0, 0.21, 0], color: '#FFD97A', shade2: '#FFF1BD', sheen: 0.6, tone: 'flat', ink: false },
      { shape: 'box', size: [0.02, 0.28, 0.02], pos: [0.11, 0.21, 0], color: '#5A4326', ink: true },
      { shape: 'box', size: [0.02, 0.28, 0.02], pos: [-0.11, 0.21, 0], color: '#5A4326', ink: true },
      { shape: 'cone', size: [0.16, 0.14, 0.16], pos: [0, 0.42, 0], color: '#9C743E', ink: true },
      { shape: 'torus', size: [0.11, 0.016, 0.11], pos: [0, 0.56, 0], color: '#4A3A28', ink: true },
    ],
  },
];

export const STUDIO_PALETTE_EXAMPLE: Palette = {
  id: 'monsoonDusk',
  name: 'Monsoon Dusk',
  base: '#C4B5A5',
  base2: '#968778',
  trim: '#EAE2D6',
  roof: '#4C5E6B',
  accent: '#C96A42',
  accent2: '#4A8C8C',
  ground: '#7C8778',
  ground2: '#5B645A',
  foliage: '#466E54',
  foliage2: '#31523E',
  wood: '#75533A',
  metal: '#445059',
  glass: '#7EB5C2',
  glow: '#FFD27A',
  sky: '#6E8CA6',
};
