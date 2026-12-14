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

/**
 * Pure deterministic pose choreographer mapping scene mood, energy, section, and time
 * to natural full-body poses (never static T-pose).
 */
export function selectCharacterPoseForScene(params: {
  scene: Pick<MusicVideoPlanScene, 'id' | 'mood' | 'energy' | 'sectionLabel'>;
  sceneIndex: number;
  t: number;
  sceneProgress: number;
  beatPulse: number;
}): CharacterPoseDecision {
  const { scene, sceneIndex, t, sceneProgress, beatPulse } = params;
  const mood: MusicMood = scene.mood;
  const energy = clampNum(scene.energy, 0, 1);
  const u = clampNum(sceneProgress, 0, 1);
  const pulseLift = Math.max(0, (beatPulse - 1) * 18);
  const side: 'left' | 'right' = sceneIndex % 2 === 0 ? 'right' : 'left';
  const baseFacingSign = sceneIndex % 2 === 0 ? 1 : -1;
  const bodyYaw = baseFacingSign * (0.16 + 0.14 * Math.sin(u * Math.PI + sceneIndex * 0.7));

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
      phase: (t * walkRate) % 1,
      amplitude: 1.0 + energy * 0.35,
      stride: 0.42 + energy * 0.34,
      armSwing: 0.44 + energy * 0.34,
      sitAmount: 0,
      overlay: waveWindow ? 'wave' : 'point',
      overlayPhase: clampNum(u * 1.15, 0, 1),
      overlaySide: side,
      pointDirection: mood === 'joyful' ? 'up' : 'front',
      headYaw: Math.sin(t * 1.1 + sceneIndex) * 0.18,
      headPitch: 0.04 + pulseLift * 0.14,
      bodyYaw,
    };
  }

  if (mood === 'intense' || mood === 'epic') {
    const isStrideShot = sceneIndex % 2 === 0;
    return {
      basePose: isStrideShot ? 'walk' : 'idle',
      phase: isStrideShot ? (t * (1.05 + energy * 0.45)) % 1 : t,
      amplitude: 1.2 + energy * 0.3,
      stride: 0.52 + energy * 0.25,
      armSwing: 0.5,
      sitAmount: 0,
      overlay: isStrideShot ? 'none' : 'point',
      overlayPhase: clampNum(u, 0, 1),
      overlaySide: side,
      pointDirection: sceneIndex % 4 === 1 ? 'up' : 'front',
      headYaw: Math.sin(t * 0.8 + sceneIndex) * 0.24,
      headPitch: 0.06 + pulseLift * 0.16,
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
        phase: t,
        amplitude: 0.75,
        stride: 0,
        armSwing: 0,
        sitAmount: 0.86 + 0.08 * Math.sin(t * 0.65),
        overlay: 'none',
        overlayPhase: 0,
        overlaySide: side,
        pointDirection: 'front',
        headYaw: Math.sin(t * 0.45 + sceneIndex) * 0.28,
        headPitch: -0.12 - Math.abs(Math.sin(t * 0.35)) * 0.06,
        bodyYaw: bodyYaw * 0.8,
      };
    }
    return {
      basePose: 'idle',
      phase: t * 0.85,
      amplitude: 0.78,
      stride: 0,
      armSwing: 0,
      sitAmount: 0,
      overlay: 'none',
      overlayPhase: 0,
      overlaySide: side,
      pointDirection: 'front',
      headYaw: Math.sin(t * 0.5 + sceneIndex) * 0.25,
      headPitch: -0.07 + pulseLift * 0.08,
      bodyYaw,
    };
  }

  if (mood === 'romantic' || mood === 'hopeful') {
    const stroll = energy >= 0.45 || scene.sectionLabel === 'verse';
    return {
      basePose: stroll ? 'walk' : 'idle',
      phase: stroll ? (t * (0.8 + energy * 0.35)) % 1 : t,
      amplitude: 0.95,
      stride: 0.32 + energy * 0.16,
      armSwing: 0.32,
      sitAmount: 0,
      overlay: mood === 'hopeful' && u > 0.15 && u < 0.85 ? 'wave' : 'none',
      overlayPhase: clampNum((u - 0.15) / 0.7, 0, 1),
      overlaySide: 'left',
      pointDirection: 'front',
      headYaw: Math.sin(t * 0.7 + sceneIndex) * 0.22,
      headPitch: 0.02 + pulseLift * 0.1,
      bodyYaw,
    };
  }

  return {
    basePose: 'idle',
    phase: t,
    amplitude: 0.85 + energy * 0.25,
    stride: 0,
    armSwing: 0,
    sitAmount: 0,
    overlay: 'none',
    overlayPhase: 0,
    overlaySide: side,
    pointDirection: 'front',
    headYaw: Math.sin(t * 0.58 + sceneIndex * 1.1) * 0.3,
    headPitch: Math.cos(t * 0.48) * 0.06 + pulseLift * 0.1,
    bodyYaw,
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

  const updateCameraForState = (state: MusicRenderFrameState, pose: CharacterPoseDecision) => {
    if (!camera) return;
    const { scene: sc, sceneProgress: u, sceneIndex, beatPulse, width, height } = state;
    const aspect = width / Math.max(1, height);
    const isPortrait = aspect < 1;

    const baseDist = isPortrait ? 3.85 : 3.25;
    const baseFov = isPortrait ? 40 : 37;
    const amt = clampNum(sc.camera.amount, 0.15, 1.0);
    const move = sc.camera.move;
    const smoothU = u * u * (3 - 2 * u);

    let dist = baseDist;
    let azimuth = (sceneIndex % 2 === 0 ? 1 : -1) * 0.22;
    let elevation = 0.09;
    let targetY = pose.basePose === 'sit' ? 0.62 : 0.82;
    let fov = baseFov;

    if (move === 'push-in') {
      dist = baseDist * (1.12 - 0.26 * amt * smoothU);
      fov = baseFov - 2.5 * amt * smoothU;
    } else if (move === 'pull-out') {
      dist = baseDist * (0.9 + 0.28 * amt * smoothU);
      fov = baseFov + 2.5 * amt * smoothU;
    } else if (move === 'orbit-slow') {
      azimuth += (sceneIndex % 2 === 0 ? 1 : -1) * (smoothU - 0.5) * 0.85 * amt;
    } else if (move === 'drift-left') {
      azimuth -= (smoothU - 0.5) * 0.52 * amt;
    } else if (move === 'drift-right') {
      azimuth += (smoothU - 0.5) * 0.52 * amt;
    } else if (move === 'tilt-up') {
      elevation = -0.04 + 0.28 * amt * smoothU;
      targetY -= 0.12 - 0.18 * smoothU;
    } else if (move === 'tilt-down') {
      elevation = 0.26 * amt - 0.22 * amt * smoothU;
      targetY += 0.12 - 0.16 * smoothU;
    } else if (move === 'handheld') {
      azimuth += Math.sin(state.t * 1.4) * 0.14 * amt;
      elevation += Math.cos(state.t * 1.1) * 0.06 * amt;
    } else if (move === 'whip') {
      azimuth += (smoothU - 0.5) * 1.15 * amt;
    }

    const beatNudge = Math.max(0, (beatPulse - 1) * 2.2);
    dist = clampNum(dist / (1 + beatNudge * 0.4), 2.2, 5.2);

    const cosEl = Math.cos(elevation);
    const camX = Math.sin(azimuth) * cosEl * dist;
    const camY = targetY + Math.sin(elevation) * dist;
    const camZ = Math.cos(azimuth) * cosEl * dist;

    camera.position.set(camX, camY, camZ);
    camTarget.set(0, targetY, 0);
    camera.lookAt(camTarget);

    if (Math.abs(camera.aspect - aspect) > 1e-4 || Math.abs(camera.fov - fov) > 0.05) {
      camera.aspect = aspect;
      camera.fov = fov;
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

    const pose = selectCharacterPoseForScene({
      scene: state.scene,
      sceneIndex: state.sceneIndex,
      t: state.t,
      sceneProgress: state.sceneProgress,
      beatPulse: state.beatPulse,
    });
    applyCharacterPoseDecision(toolkit.facade.humanoid, figure, pose);

    if (groundShadowMesh && groundShadowMat) {
      groundShadowMat.opacity = pose.basePose === 'sit' ? 0.3 : 0.24;
      groundShadowMesh.position.y = 0.008;
    }

    updateCameraForState(state, pose);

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
