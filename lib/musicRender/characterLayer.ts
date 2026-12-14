import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { MusicMood, MusicVideoPlanScene } from '@/lib/music/types';
import { SANDBOX_THREE_TOOLKIT_SOURCE } from '@/lib/three/toolkitSource';
import type { MusicLayerRenderer, MusicRenderFrameState } from './types';

type ToolkitHumanoidHandle = {
  create: (opts?: Record<string, unknown>) => THREE.Group;
  poseIdle: (figure: THREE.Group, t: number, opts?: { amplitude?: number }) => THREE.Group;
  poseWalk: (
    figure: THREE.Group,
    cyclePhase: number,
    opts?: { stride?: number; armSwing?: number }
  ) => THREE.Group;
  poseWave: (
    figure: THREE.Group,
    phase: number,
    opts?: { side?: 'left' | 'right' }
  ) => THREE.Group;
  poseSit: (
    figure: THREE.Group,
    amount: number,
    opts?: { linear?: boolean }
  ) => THREE.Group;
  poseTurnHead: (
    figure: THREE.Group,
    yaw: number,
    pitch: number,
    opts?: Record<string, unknown>
  ) => THREE.Group;
  posePoint: (
    figure: THREE.Group,
    direction: string | number[],
    phase: number,
    opts?: { side?: 'left' | 'right' }
  ) => THREE.Group;
  poseNod: (
    figure: THREE.Group,
    phase: number,
    opts?: { count?: number; amplitude?: number }
  ) => THREE.Group;
  lookAt: (figure: THREE.Group, targetPosition: number[]) => THREE.Group;
};

type ToolkitInstance = {
  facade: {
    humanoid: ToolkitHumanoidHandle;
  };
  dispose: () => void;
};

export interface CharacterAppearanceSpec {
  proportions: 'adult' | 'child';
  height: number;
  skinColor: string;
  clothingColor: string;
  pantsColor: string;
  shoeColor: string;
  eyeColor: string;
}

export interface CharacterPoseDecision {
  basePose: 'idle' | 'walk' | 'sit';
  phase: number;
  amplitude: number;
  stride: number;
  armSwing: number;
  sitAmount: number;
  overlay: 'none' | 'wave' | 'point';
  overlayPhase: number;
  overlaySide: 'left' | 'right';
  pointDirection: 'front' | 'up' | 'left' | 'right';
  headYaw: number;
  headPitch: number;
  bodyYaw: number;
}

export interface CharacterLayerSession {
  draw(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    state: MusicRenderFrameState
  ): void;
  dispose(): void;
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function smoothstepNum(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  const t = Math.abs(span) < 1e-6 ? 0 : clampNum((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function positiveMod1(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

function createToolkitApiShim() {
  const clamp = clampNum;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const smoothstep = (edge0: number, edge1: number, x: number) => {
    const span = edge1 - edge0;
    const t = Math.abs(span) < 1e-6 ? 0 : clamp((x - edge0) / span, 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeIn = (t: number) => {
    const x = clamp(t, 0, 1);
    return x * x * x;
  };
  const easeOutCubic = (t: number) => {
    const x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 3);
  };
  const easeInOutCubic = (t: number) => {
    const x = clamp(t, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
  const easeOutQuart = (t: number) => {
    const x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 4);
  };
  const createRng = (seed: unknown) => {
    let a =
      typeof seed === 'number'
        ? Math.floor(seed * 2654435761) >>> 0
        : hashString(String(seed || 'jexra'));
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const randScalar = (idx: number) => {
    const a = (idx * 2654435761 + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const noise1D = (x: number) => {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return lerp(randScalar(i), randScalar(i + 1), u);
  };

  return {
    clamp,
    smoothstep,
    easeIn,
    easeOutCubic,
    easeInOutCubic,
    easeOutQuart,
    createRng,
    noise1D,
    light: {},
  };
}

function instantiateToolkit(scene: THREE.Scene, camera: THREE.PerspectiveCamera): ToolkitInstance {
  const internalThree = Object.assign({}, THREE, { RoundedBoxGeometry });
  const apiShim = createToolkitApiShim();
  const factory = new Function(
    'InternalThree',
    'publicThree',
    'api',
    'env',
    `${SANDBOX_THREE_TOOLKIT_SOURCE}\nreturn createThreeToolkit(InternalThree, publicThree, api, env);`
  ) as (
    internal: typeof internalThree,
    pub: typeof THREE,
    api: ReturnType<typeof createToolkitApiShim>,
    env: { scene: THREE.Scene; camera: THREE.PerspectiveCamera }
  ) => ToolkitInstance;

  return factory(internalThree, THREE, apiShim, { scene, camera });
}

const SKIN_TONES = [
  '#f1c29b',
  '#e3ae85',
  '#c98e63',
  '#a56b43',
  '#7b4b2c',
  '#f5cfb3',
] as const;

const CLOTHING_KEYWORDS: Array<{ re: RegExp; hex: string }> = [
  { re: /\b(red|crimson|scarlet|cherry)\b/i, hex: '#e11d48' },
  { re: /\b(blue|cobalt|sapphire|denim|navy)\b/i, hex: '#3b82f6' },
  { re: /\b(teal|cyan|turquoise|aqua)\b/i, hex: '#14b8a6' },
  { re: /\b(green|emerald|forest|olive|sage)\b/i, hex: '#10b981' },
  { re: /\b(yellow|gold|amber|mustard)\b/i, hex: '#f59e0b' },
  { re: /\b(orange|rust|coral|tangerine)\b/i, hex: '#f97316' },
  { re: /\b(purple|violet|lavender|plum)\b/i, hex: '#8b5cf6' },
  { re: /\b(pink|rose|magenta)\b/i, hex: '#ec4899' },
  { re: /\b(white|cream|ivory|silver)\b/i, hex: '#e2e8f0' },
  { re: /\b(black|noir|charcoal|leather|dark)\b/i, hex: '#27272a' },
];

const PANTS_OPTIONS = ['#1e293b', '#18181b', '#312e81', '#292524', '#334155'] as const;
const SHOE_OPTIONS = ['#0f172a', '#e2e8f0', '#27272a', '#7c2d12'] as const;
const DEFAULT_CLOTHING_PALETTE = [
  '#e11d48',
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#f97316',
] as const;

function ensureContrastingOutfitHex(hex: string): string {
  const c = new THREE.Color();
  try {
    c.set(hex);
  } catch {
    return '#3b82f6';
  }
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.l < 0.34) {
    c.setHSL(hsl.h, Math.max(0.45, hsl.s), 0.56);
    return `#${c.getHexString()}`;
  }
  if (hsl.l > 0.88) {
    c.setHSL(hsl.h, hsl.s, 0.78);
    return `#${c.getHexString()}`;
  }
  return `#${c.getHexString()}`;
}

/**
 * Pure deterministic helper deriving consistent protagonist proportions & colors
 * from `plan.characterNotes` and `plan.palette`.
 */
export function deriveCharacterAppearance(
  characterNotes: string,
  palette: [string, string, string, string, string]
): CharacterAppearanceSpec {
  const notes = (characterNotes || '').trim();
  const seed = hashString(`${notes}::${palette[0] || ''}::${palette[2] || ''}`);
  const isChild = /\b(child|kid|boy|girl|toddler|youngster)\b/i.test(notes);

  let skinColor: string = SKIN_TONES[seed % SKIN_TONES.length];
  if (/\b(pale|fair|porcelain)\b/i.test(notes)) skinColor = SKIN_TONES[5];
  else if (/\b(tan|olive|sunlit)\b/i.test(notes)) skinColor = SKIN_TONES[2];
  else if (/\b(deep|dark skin|ebony)\b/i.test(notes)) skinColor = SKIN_TONES[4];

  let clothingColor = '';
  for (const entry of CLOTHING_KEYWORDS) {
    if (entry.re.test(notes)) {
      clothingColor = entry.hex;
      break;
    }
  }
  if (!clothingColor) {
    const candidate =
      palette[4] ||
      palette[2] ||
      DEFAULT_CLOTHING_PALETTE[(seed >>> 3) % DEFAULT_CLOTHING_PALETTE.length];
    clothingColor = ensureContrastingOutfitHex(candidate);
  }

  let pantsColor: string = PANTS_OPTIONS[(seed >>> 6) % PANTS_OPTIONS.length];
  if (/\b(white pants|white trousers|cream)\b/i.test(notes)) {
    pantsColor = '#cbd5e1';
  } else if (/\b(blue jeans|denim)\b/i.test(notes)) {
    pantsColor = '#1d4ed8';
  }

  let shoeColor: string = SHOE_OPTIONS[(seed >>> 9) % SHOE_OPTIONS.length];
  if (/\b(white sneakers|white shoes)\b/i.test(notes)) {
    shoeColor = '#f1f5f9';
  }

  return {
    proportions: isChild ? 'child' : 'adult',
    height: isChild ? 0.94 : 1.0,
    skinColor,
    clothingColor,
    pantsColor,
    shoeColor,
    eyeColor: '#0f172a',
  };
}

function getSceneCharacterMotionMeta(
  scene: Pick<MusicVideoPlanScene, 'mood' | 'energy' | 'sectionLabel'>,
  sceneIndex: number
): {
  isWalk: boolean;
  walkRate: number;
} {
  const mood = scene.mood;
  const energy = clampNum(scene.energy, 0, 1);
  if (
    mood === 'energetic' ||
    mood === 'joyful' ||
    (scene.sectionLabel === 'chorus' && energy >= 0.56)
  ) {
    return { isWalk: true, walkRate: 1.1 + energy * 0.65 };
  }
  if (mood === 'intense' || mood === 'epic') {
    return { isWalk: sceneIndex % 2 === 0, walkRate: 1.05 + energy * 0.45 };
  }
  if ((mood === 'romantic' || mood === 'hopeful') && (energy >= 0.45 || scene.sectionLabel === 'verse')) {
    return { isWalk: true, walkRate: 0.8 + energy * 0.35 };
  }
  return { isWalk: false, walkRate: 0 };
}

/**
 * Precomputes per-scene starting walk cycle phase offsets [0, 1) so consecutive walk scenes
 * maintain exact stride continuity across cuts and A/B transition windows.
 */
export function computeSceneCharacterPhaseOffsets(
  scenes: ReadonlyArray<Pick<MusicVideoPlanScene, 'start' | 'end' | 'mood' | 'energy' | 'sectionLabel'>>
): number[] {
  const offsets: number[] = new Array(scenes.length).fill(0);
  for (let i = 1; i < scenes.length; i++) {
    const prev = scenes[i - 1];
    const curr = scenes[i];
    const prevMeta = getSceneCharacterMotionMeta(prev, i - 1);
    const currMeta = getSceneCharacterMotionMeta(curr, i);
    if (prevMeta.isWalk && currMeta.isWalk) {
      const prevSpan = Math.max(0, prev.end - prev.start);
      offsets[i] = positiveMod1(offsets[i - 1] + prevSpan * prevMeta.walkRate);
    } else {
      offsets[i] = 0;
    }
  }
  return offsets;
}

/**
 * Pure deterministic pose choreographer mapping scene mood, energy, section, and scene-relative time
 * to natural full-body poses (never static T-pose) with continuous facing direction across cuts.
 */
export function selectCharacterPoseForScene(params: {
  scene: Pick<MusicVideoPlanScene, 'id' | 'mood' | 'energy' | 'sectionLabel'> & { start?: number };
  sceneIndex: number;
  t: number;
  sceneProgress: number;
  beatPulse: number;
  elapsedInScene?: number;
  phaseOffset?: number;
}): CharacterPoseDecision {
  const { scene, sceneIndex, t, sceneProgress, beatPulse } = params;
  const mood: MusicMood = scene.mood;
  const energy = clampNum(scene.energy, 0, 1);
  const u = clampNum(sceneProgress, 0, 1);
  const elapsedInScene = Math.max(
    0,
    Number.isFinite(params.elapsedInScene)
      ? (params.elapsedInScene as number)
      : t - (typeof scene.start === 'number' ? scene.start : 0)
  );
  const phaseOffset = Number.isFinite(params.phaseOffset) ? (params.phaseOffset as number) : 0;

  // Keep beat nudge very gentle so heads never jerk on downbeats
  const pulseLift = clampNum((beatPulse - 1) * 1.4, 0, 0.035);
  // Continuous slow facing drift and gaze in global time so cuts never flip sign
  const bodyYaw = Math.sin(t * 0.15) * 0.2;
  const headYaw = Math.sin(t * 0.48) * 0.18;
  const side: 'left' | 'right' = sceneIndex % 2 === 0 ? 'right' : 'left';

  if (
    mood === 'energetic' ||
    mood === 'joyful' ||
    (scene.sectionLabel === 'chorus' && energy >= 0.56)
  ) {
    const walkRate = 1.1 + energy * 0.65;
    const waveWindow =
      mood === 'joyful' || (scene.sectionLabel === 'chorus' && sceneIndex % 2 === 0);
    return {
      basePose: 'walk',
      phase: positiveMod1(phaseOffset + elapsedInScene * walkRate),
      amplitude: 1.0 + energy * 0.35,
      stride: 0.42 + energy * 0.34,
      armSwing: 0.44 + energy * 0.34,
      sitAmount: 0,
      overlay: waveWindow ? 'wave' : 'point',
      overlayPhase: u,
      overlaySide: side,
      pointDirection: mood === 'joyful' ? 'up' : 'front',
      headYaw,
      headPitch: 0.03 + Math.sin(t * 0.65) * 0.035 + pulseLift,
      bodyYaw,
    };
  }

  if (mood === 'intense' || mood === 'epic') {
    const walkRate = 1.05 + energy * 0.45;
    const isStrideShot = sceneIndex % 2 === 0;
    return {
      basePose: isStrideShot ? 'walk' : 'idle',
      phase: isStrideShot
        ? positiveMod1(phaseOffset + elapsedInScene * walkRate)
        : elapsedInScene,
      amplitude: 1.15 + energy * 0.25,
      stride: 0.52 + energy * 0.25,
      armSwing: 0.5,
      sitAmount: 0,
      overlay: isStrideShot ? 'none' : 'point',
      overlayPhase: u,
      overlaySide: side,
      pointDirection: sceneIndex % 4 === 1 ? 'up' : 'front',
      headYaw: Math.sin(t * 0.42) * 0.2,
      headPitch: 0.04 + Math.sin(t * 0.6) * 0.03 + pulseLift,
      bodyYaw,
    };
  }

  if (mood === 'sad' || mood === 'nostalgic') {
    const isSeated =
      scene.sectionLabel === 'intro' ||
      scene.sectionLabel === 'bridge' ||
      sceneIndex % 3 === 1;
    if (isSeated) {
      return {
        basePose: 'sit',
        phase: elapsedInScene,
        amplitude: 0.75,
        stride: 0,
        armSwing: 0,
        sitAmount: 0.88 + 0.06 * Math.sin(t * 0.55),
        overlay: 'none',
        overlayPhase: 0,
        overlaySide: side,
        pointDirection: 'front',
        headYaw: Math.sin(t * 0.35) * 0.2,
        headPitch: -0.09 - Math.abs(Math.sin(t * 0.3)) * 0.04,
        bodyYaw: bodyYaw * 0.85,
      };
    }
    return {
      basePose: 'idle',
      phase: elapsedInScene * 0.85,
      amplitude: 0.78,
      stride: 0,
      armSwing: 0,
      sitAmount: 0,
      overlay: 'none',
      overlayPhase: 0,
      overlaySide: side,
      pointDirection: 'front',
      headYaw: Math.sin(t * 0.38) * 0.18,
      headPitch: -0.05 + Math.sin(t * 0.45) * 0.03 + pulseLift * 0.5,
      bodyYaw,
    };
  }

  if (mood === 'romantic' || mood === 'hopeful') {
    const walkRate = 0.8 + energy * 0.35;
    const stroll = energy >= 0.45 || scene.sectionLabel === 'verse';
    return {
      basePose: stroll ? 'walk' : 'idle',
      phase: stroll ? positiveMod1(phaseOffset + elapsedInScene * walkRate) : elapsedInScene,
      amplitude: 0.95,
      stride: 0.32 + energy * 0.16,
      armSwing: 0.32,
      sitAmount: 0,
      overlay: mood === 'hopeful' && u > 0.15 && u < 0.85 ? 'wave' : 'none',
      overlayPhase: clampNum((u - 0.15) / 0.7, 0, 1),
      overlaySide: 'left',
      pointDirection: 'front',
      headYaw: Math.sin(t * 0.45) * 0.18,
      headPitch: 0.02 + Math.sin(t * 0.52) * 0.03 + pulseLift,
      bodyYaw,
    };
  }

  return {
    basePose: 'idle',
    phase: elapsedInScene,
    amplitude: 0.85 + energy * 0.25,
    stride: 0,
    armSwing: 0,
    sitAmount: 0,
    overlay: 'none',
    overlayPhase: 0,
    overlaySide: side,
    pointDirection: 'front',
    headYaw: Math.sin(t * 0.42) * 0.2,
    headPitch: Math.sin(t * 0.48) * 0.04 + pulseLift,
    bodyYaw,
  };
}

const POSE_BLEND_WINDOW_SEC = 0.38;
const CAMERA_BLEND_WINDOW_SEC = 0.5;

const JOINT_KEYS = [
  'hips',
  'spine',
  'neck',
  'head',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'leftHip',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightHip',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;

// 18 joints * 3 rotation axes + hips.position.y + figure.rotation.y = 56 floats
const SNAPSHOT_FLOAT_COUNT = JOINT_KEYS.length * 3 + 2;

function captureFigureJointSnapshot(figure: THREE.Group, out: Float32Array): void {
  const joints = (figure.userData?.joints ?? null) as Record<string, THREE.Object3D | undefined> | null;
  let idx = 0;
  for (let i = 0; i < JOINT_KEYS.length; i++) {
    const j = joints?.[JOINT_KEYS[i]];
    out[idx++] = j?.rotation?.x ?? 0;
    out[idx++] = j?.rotation?.y ?? 0;
    out[idx++] = j?.rotation?.z ?? 0;
  }
  out[idx++] = joints?.hips?.position?.y ?? 0;
  out[idx] = figure.rotation?.y ?? 0;
}

function blendFigureFromSnapshot(
  figure: THREE.Group,
  from: Float32Array,
  alpha: number
): void {
  const joints = (figure.userData?.joints ?? null) as Record<string, THREE.Object3D | undefined> | null;
  const a = clampNum(alpha, 0, 1);
  let idx = 0;
  for (let i = 0; i < JOINT_KEYS.length; i++) {
    const j = joints?.[JOINT_KEYS[i]];
    const fx = from[idx++];
    const fy = from[idx++];
    const fz = from[idx++];
    if (j?.rotation) {
      j.rotation.x = lerpNum(fx, j.rotation.x, a);
      j.rotation.y = lerpNum(fy, j.rotation.y, a);
      j.rotation.z = lerpNum(fz, j.rotation.z, a);
    }
  }
  const fromHipY = from[idx++];
  if (joints?.hips?.position) {
    joints.hips.position.y = lerpNum(fromHipY, joints.hips.position.y, a);
  }
  const fromRootYaw = from[idx];
  figure.rotation.y = lerpNum(fromRootYaw, figure.rotation.y, a);
}

function lerpSameBasePoseDecision(
  from: CharacterPoseDecision,
  to: CharacterPoseDecision,
  alpha: number
): CharacterPoseDecision {
  const a = clampNum(alpha, 0, 1);
  return {
    basePose: to.basePose,
    phase: to.phase,
    amplitude: lerpNum(from.amplitude, to.amplitude, a),
    stride: lerpNum(from.stride, to.stride, a),
    armSwing: lerpNum(from.armSwing, to.armSwing, a),
    sitAmount: lerpNum(from.sitAmount, to.sitAmount, a),
    overlay: to.overlay,
    overlayPhase: to.overlayPhase,
    overlaySide: to.overlaySide,
    pointDirection: to.pointDirection,
    headYaw: lerpNum(from.headYaw, to.headYaw, a),
    headPitch: lerpNum(from.headPitch, to.headPitch, a),
    bodyYaw: lerpNum(from.bodyYaw, to.bodyYaw, a),
  };
}

function applyCharacterPoseDecision(
  humanoid: ToolkitHumanoidHandle,
  figure: THREE.Group,
  pose: CharacterPoseDecision
): void {
  if (pose.basePose === 'walk') {
    humanoid.poseWalk(figure, pose.phase, {
      stride: pose.stride,
      armSwing: pose.armSwing,
    });
  } else if (pose.basePose === 'sit') {
    humanoid.poseSit(figure, pose.sitAmount);
  } else {
    humanoid.poseIdle(figure, pose.phase, { amplitude: pose.amplitude });
  }

  humanoid.poseTurnHead(figure, pose.headYaw, pose.headPitch);

  if (pose.overlay === 'wave') {
    humanoid.poseWave(figure, pose.overlayPhase, { side: pose.overlaySide });
  } else if (pose.overlay === 'point') {
    humanoid.posePoint(figure, pose.pointDirection, pose.overlayPhase, {
      side: pose.overlaySide,
    });
  }

  figure.rotation.y = pose.bodyYaw;
}

function detectSoftwareWebGL(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return false;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return /swiftshader|llvmpipe|software|mesa/i.test(renderer);
  } catch {
    return false;
  }
}

function createWebGLSurface(
  width: number,
  height: number
): { canvas: HTMLCanvasElement | OffscreenCanvas; isSoftwareGl: boolean; glRenderer: THREE.WebGLRenderer } | null {
  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    canvas = c;
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(width, height);
  }

  if (!canvas) return null;

  let probeGl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    probeGl =
      (canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true }) as
        | WebGL2RenderingContext
        | null) ||
      (canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true }) as
        | WebGLRenderingContext
        | null);
  } catch {
    probeGl = null;
  }

  if (!probeGl) return null;

  const isSoftwareGl = detectSoftwareWebGL(probeGl);
  try {
    const glRenderer = new THREE.WebGLRenderer({
      canvas: canvas as HTMLCanvasElement,
      context: probeGl,
      alpha: true,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    glRenderer.setPixelRatio(1);
    glRenderer.setSize(width, height, false);
    glRenderer.outputColorSpace = THREE.SRGBColorSpace;
    glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    glRenderer.toneMappingExposure = 1.06;
    glRenderer.setClearColor(0x000000, 0);
    return { canvas, isSoftwareGl, glRenderer };
  } catch {
    return null;
  }
}

export function createCharacterLayerSession(): CharacterLayerSession {
  let initialized = false;
  let unavailable = false;
  let glCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  let glRenderer: THREE.WebGLRenderer | null = null;
  let isSoftwareGl = false;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let toolkit: ToolkitInstance | null = null;
  let figure: THREE.Group | null = null;
  let groundShadowMesh: THREE.Mesh | null = null;
  let groundShadowGeo: THREE.BufferGeometry | null = null;
  let groundShadowMat: THREE.MeshBasicMaterial | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let keyLight: THREE.DirectionalLight | null = null;
  let rimLight: THREE.DirectionalLight | null = null;
  let fillLight: THREE.DirectionalLight | null = null;

  let currentRenderW = 0;
  let currentRenderH = 0;
  let currentCharacterKey = '';
  let disposed = false;

  const camTarget = new THREE.Vector3(0, 0.82, 0);
  const rimColorScratch = new THREE.Color('#38bdf8');
  const skyColorScratch = new THREE.Color('#dbeafe');
  const prevPoseJointBuffer = new Float32Array(SNAPSHOT_FLOAT_COUNT);

  const computeRenderDims = (w: number, h: number, lowEndMode: boolean) => {
    const safeW = Math.max(64, Math.round(w));
    const safeH = Math.max(64, Math.round(h));
    const maxEdge = lowEndMode || isSoftwareGl ? 480 : 720;
    const longest = Math.max(safeW, safeH);
    if (longest <= maxEdge) {
      return { rw: safeW, rh: safeH };
    }
    const scale = maxEdge / longest;
    return {
      rw: Math.max(64, Math.round(safeW * scale)),
      rh: Math.max(64, Math.round(safeH * scale)),
    };
  };

  const ensureInitialized = (width: number, height: number, lowEndMode: boolean): boolean => {
    if (disposed || unavailable) return false;
    if (initialized) return true;
    initialized = true;

    const dims = computeRenderDims(width, height, lowEndMode);
    const created = createWebGLSurface(dims.rw, dims.rh);
    if (!created) {
      unavailable = true;
      return false;
    }

    glCanvas = created.canvas;
    isSoftwareGl = created.isSoftwareGl;
    glRenderer = created.glRenderer;
    currentRenderW = dims.rw;
    currentRenderH = dims.rh;

    const tuned = computeRenderDims(width, height, lowEndMode);
    if (tuned.rw !== currentRenderW || tuned.rh !== currentRenderH) {
      currentRenderW = tuned.rw;
      currentRenderH = tuned.rh;
      glRenderer.setSize(tuned.rw, tuned.rh, false);
    }

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, width / Math.max(1, height), 0.1, 40);
    camera.position.set(0, 1.15, 3.6);
    camera.lookAt(camTarget);

    hemiLight = new THREE.HemisphereLight('#dbeafe', '#1e293b', 0.78);
    scene.add(hemiLight);

    keyLight = new THREE.DirectionalLight('#fff5e6', 2.05);
    keyLight.position.set(3.4, 5.2, 4.2);
    scene.add(keyLight);

    rimLight = new THREE.DirectionalLight('#38bdf8', 1.45);
    rimLight.position.set(-3.2, 2.8, -3.4);
    scene.add(rimLight);

    fillLight = new THREE.DirectionalLight('#cbd5e1', 0.65);
    fillLight.position.set(-2.8, 1.6, 2.8);
    scene.add(fillLight);

    groundShadowGeo = new THREE.CircleGeometry(0.56, 24);
    groundShadowMat = new THREE.MeshBasicMaterial({
      color: 0x05060a,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    groundShadowMesh = new THREE.Mesh(groundShadowGeo, groundShadowMat);
    groundShadowMesh.rotation.x = -Math.PI * 0.5;
    groundShadowMesh.position.set(0, 0.008, 0);
    scene.add(groundShadowMesh);

    toolkit = instantiateToolkit(scene, camera);
    return true;
  };

  const evaluateSceneCameraParams = (
    sc: MusicVideoPlanScene,
    u: number,
    t: number,
    aspect: number,
    targetY: number
  ) => {
    const isPortrait = aspect < 1;
    const baseDist = isPortrait ? 3.85 : 3.25;
    const baseFov = isPortrait ? 40 : 37;
    const amt = clampNum(sc.camera.amount, 0.15, 1.0);
    const move = sc.camera.move;
    const smoothU = u * u * (3 - 2 * u);

    let dist = baseDist;
    // Continuous base drift across cuts (zero sceneIndex sign flips)
    let azimuth = Math.sin(t * 0.22) * 0.18;
    let elevation = 0.09;
    let fov = baseFov;
    let outTargetY = targetY;

    if (move === 'push-in') {
      dist = baseDist * (1.06 - 0.18 * amt * smoothU);
      fov = baseFov - 2.0 * amt * smoothU;
    } else if (move === 'pull-out') {
      dist = baseDist * (0.94 + 0.2 * amt * smoothU);
      fov = baseFov + 2.0 * amt * smoothU;
    } else if (move === 'orbit-slow') {
      azimuth += (smoothU - 0.5) * 0.44 * amt;
    } else if (move === 'drift-left') {
      azimuth -= (smoothU - 0.5) * 0.34 * amt;
    } else if (move === 'drift-right') {
      azimuth += (smoothU - 0.5) * 0.34 * amt;
    } else if (move === 'tilt-up') {
      elevation = 0.02 + 0.16 * amt * smoothU;
      outTargetY -= 0.06 - 0.1 * smoothU;
    } else if (move === 'tilt-down') {
      elevation = 0.18 * amt - 0.14 * amt * smoothU;
      outTargetY += 0.06 - 0.1 * smoothU;
    } else if (move === 'handheld') {
      azimuth += Math.sin(t * 1.1) * 0.07 * amt;
      elevation += Math.cos(t * 0.85) * 0.03 * amt;
    } else if (move === 'whip') {
      azimuth += (smoothU - 0.5) * 0.55 * amt;
    }

    return { dist, azimuth, elevation, targetY: outTargetY, fov };
  };

  const updateCameraForState = (
    state: MusicRenderFrameState,
    pose: CharacterPoseDecision,
    prevPose: CharacterPoseDecision | null,
    elapsedInScene: number
  ) => {
    if (!camera) return;
    const { scene: sc, prevScene, sceneProgress: u, beatPulse, width, height } = state;
    const aspect = width / Math.max(1, height);

    const currTargetY = pose.basePose === 'sit' ? 0.62 : 0.82;
    let camParams = evaluateSceneCameraParams(sc, u, state.t, aspect, currTargetY);

    if (prevScene && elapsedInScene < CAMERA_BLEND_WINDOW_SEC) {
      const prevTargetY = prevPose?.basePose === 'sit' ? 0.62 : currTargetY;
      const prevCam = evaluateSceneCameraParams(prevScene, 1, state.t, aspect, prevTargetY);
      const camAlpha = smoothstepNum(0, CAMERA_BLEND_WINDOW_SEC, elapsedInScene);
      camParams = {
        dist: lerpNum(prevCam.dist, camParams.dist, camAlpha),
        azimuth: lerpNum(prevCam.azimuth, camParams.azimuth, camAlpha),
        elevation: lerpNum(prevCam.elevation, camParams.elevation, camAlpha),
        targetY: lerpNum(prevCam.targetY, camParams.targetY, camAlpha),
        fov: lerpNum(prevCam.fov, camParams.fov, camAlpha),
      };
    }

    const beatNudge = clampNum((beatPulse - 1) * 1.2, 0, 0.035);
    const dist = clampNum(camParams.dist / (1 + beatNudge), 2.3, 5.0);

    const cosEl = Math.cos(camParams.elevation);
    const camX = Math.sin(camParams.azimuth) * cosEl * dist;
    const camY = camParams.targetY + Math.sin(camParams.elevation) * dist;
    const camZ = Math.cos(camParams.azimuth) * cosEl * dist;

    camera.position.set(camX, camY, camZ);
    camTarget.set(0, camParams.targetY, 0);
    camera.lookAt(camTarget);

    if (Math.abs(camera.aspect - aspect) > 1e-4 || Math.abs(camera.fov - camParams.fov) > 0.05) {
      camera.aspect = aspect;
      camera.fov = camParams.fov;
      camera.updateProjectionMatrix();
    }
  };

  const draw = (
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    state: MusicRenderFrameState
  ) => {
    if (disposed || !ensureInitialized(state.width, state.height, state.lowEndMode)) {
      return;
    }
    if (!glRenderer || !glCanvas || !scene || !camera || !toolkit) return;

    const targetDims = computeRenderDims(state.width, state.height, state.lowEndMode);
    if (targetDims.rw !== currentRenderW || targetDims.rh !== currentRenderH) {
      currentRenderW = targetDims.rw;
      currentRenderH = targetDims.rh;
      glRenderer.setSize(targetDims.rw, targetDims.rh, false);
    }

    const notes = state.characterNotes || state.scene.imagePrompt || '';
    const charPalette = state.characterPalette ?? state.palette;
    const charKey = `${notes}::${charPalette.join(',')}`;

    if (!figure || charKey !== currentCharacterKey) {
      if (figure) {
        scene.remove(figure);
      }
      const appearance = deriveCharacterAppearance(notes, charPalette);
      figure = toolkit.facade.humanoid.create({
        name: 'music_protagonist',
        proportions: appearance.proportions,
        height: appearance.height,
        skinColor: appearance.skinColor,
        clothingColor: appearance.clothingColor,
        pantsColor: appearance.pantsColor,
        shoeColor: appearance.shoeColor,
        eyeColor: appearance.eyeColor,
      });
      scene.add(figure);
      currentCharacterKey = charKey;
    }

    if (rimLight && state.palette[4]) {
      try {
        rimColorScratch.set(state.palette[4]);
        rimLight.color.copy(rimColorScratch);
        rimLight.intensity = 1.15 + state.scene.energy * 0.75;
      } catch {
        // Keep existing color
      }
    }
    if (hemiLight && state.palette[3]) {
      try {
        skyColorScratch.set(state.palette[3]);
        hemiLight.color.copy(skyColorScratch);
      } catch {
        // Keep existing color
      }
    }

    const elapsedInScene = Math.max(
      0,
      Number.isFinite(state.elapsedInScene)
        ? (state.elapsedInScene as number)
        : state.t - state.scene.start
    );

    const pose = selectCharacterPoseForScene({
      scene: state.scene,
      sceneIndex: state.sceneIndex,
      t: state.t,
      sceneProgress: state.sceneProgress,
      beatPulse: state.beatPulse,
      elapsedInScene,
      phaseOffset: state.characterPhaseOffset ?? 0,
    });

    let prevPose: CharacterPoseDecision | null = null;
    const needsBlend =
      Boolean(state.prevScene) && elapsedInScene < Math.max(POSE_BLEND_WINDOW_SEC, CAMERA_BLEND_WINDOW_SEC);

    if (needsBlend && state.prevScene) {
      const prevSpan = Math.max(0, state.prevScene.end - state.prevScene.start);
      // Compute prevScene's matching phaseOffset so walk strides align seamlessly
      const prevIdx = Math.max(0, state.sceneIndex - 1);
      const prevMeta = getSceneCharacterMotionMeta(state.prevScene, prevIdx);
      const currMeta = getSceneCharacterMotionMeta(state.scene, state.sceneIndex);
      const prevPhaseOffset =
        prevMeta.isWalk && currMeta.isWalk
          ? positiveMod1((state.characterPhaseOffset ?? 0) - prevSpan * prevMeta.walkRate)
          : 0;
      prevPose = selectCharacterPoseForScene({
        scene: state.prevScene,
        sceneIndex: Math.max(0, state.sceneIndex - 1),
        t: state.t,
        sceneProgress: 1,
        beatPulse: state.beatPulse,
        elapsedInScene: Math.max(0, state.t - state.prevScene.start),
        phaseOffset: prevPhaseOffset,
      });
    }

    if (prevPose && elapsedInScene < POSE_BLEND_WINDOW_SEC) {
      const poseAlpha = smoothstepNum(0, POSE_BLEND_WINDOW_SEC, elapsedInScene);
      if (prevPose.basePose === pose.basePose && pose.basePose === 'walk') {
        const blendedPose = lerpSameBasePoseDecision(prevPose, pose, poseAlpha);
        applyCharacterPoseDecision(toolkit.facade.humanoid, figure, blendedPose);
      } else {
        applyCharacterPoseDecision(toolkit.facade.humanoid, figure, prevPose);
        captureFigureJointSnapshot(figure, prevPoseJointBuffer);
        applyCharacterPoseDecision(toolkit.facade.humanoid, figure, pose);
        blendFigureFromSnapshot(figure, prevPoseJointBuffer, poseAlpha);
      }
    } else {
      applyCharacterPoseDecision(toolkit.facade.humanoid, figure, pose);
    }

    if (groundShadowMesh && groundShadowMat) {
      groundShadowMat.opacity = pose.basePose === 'sit' ? 0.3 : 0.24;
      groundShadowMesh.position.y = 0.008;
    }

    updateCameraForState(state, pose, prevPose, elapsedInScene);

    glRenderer.render(scene, camera);
    ctx.drawImage(glCanvas, 0, 0, state.width, state.height);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (scene && figure) {
      scene.remove(figure);
    }
    if (scene && groundShadowMesh) {
      scene.remove(groundShadowMesh);
    }
    groundShadowGeo?.dispose();
    groundShadowMat?.dispose();
    toolkit?.dispose();
    if (glRenderer) {
      try {
        const gl = glRenderer.getContext();
        glRenderer.dispose();
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore cleanup failures
      }
    }
    figure = null;
    toolkit = null;
    scene = null;
    camera = null;
    glRenderer = null;
    glCanvas = null;
  };

  return { draw, dispose };
}

let fallbackSession: CharacterLayerSession | null = null;

export const characterLayerRenderer: MusicLayerRenderer = {
  kind: 'character',
  draw(ctx, state) {
    if (state.characterSession) {
      state.characterSession.draw(ctx, state);
      return;
    }
    if (!fallbackSession) {
      fallbackSession = createCharacterLayerSession();
    }
    fallbackSession.draw(ctx, state);
  },
};
