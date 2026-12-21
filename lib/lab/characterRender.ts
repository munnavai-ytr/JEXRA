import * as THREE from 'three';
import {
  registerWebGLContext,
  unregisterWebGLContext,
} from '../shortkit/engine/contextRegistry';
import { buildCharacter, disposeCharacter, clearCharacterCaches } from '../shortkit/kit/character/build';
import { clearHatCaches } from '../shortkit/kit/character/hats';
import type { Face, Pose3, V3 } from '../shortkit/kit/character/skeleton';
import type { CharacterDef } from '../shortkit/library/character';

export const LAB_STUDIO_BG = '#E9E5DF';
export const LAB_STUDIO_LIGHT: V3 = [0.65, 0.85, 0.72];

/** Builds a clean relaxed standing idle pose matching the character kit's resting proportions (unit D). */
export function buildIdlePose(face: Face, turn = 0.28, sway = 0): Pose3 {
  const ct = Math.cos(turn);
  const st = Math.sin(turn);
  const rotXZ = (x: number, z: number): [number, number] => [x * ct + z * st, -x * st + z * ct];

  const [hrx, hrz] = rotXZ(-0.56, 0.08 + sway * 0.06);
  const [hlx, hlz] = rotXZ(0.56, -0.04 - sway * 0.06);
  const [frx, frz] = rotXZ(-0.2, 0.04);
  const [flx, flz] = rotXZ(0.2, -0.02);

  return {
    hips: [0, 1.24 + Math.abs(sway) * 0.025, 0],
    turn,
    lean: [sway * 0.03, 0],
    head: { turn, swing: sway * 0.14 },
    footR: { p: [frx, 0.034, frz], heading: turn - 0.18 },
    footL: { p: [flx, 0.034, flz], heading: turn + 0.18 },
    handR: [hrx, 1.44 + sway * 0.05, hrz],
    handL: [hlx, 1.44 - sway * 0.05, hlz],
    elbowPoleR: [hrx * 1.4, 1.65, -0.5],
    elbowPoleL: [hlx * 1.4, 1.65, -0.5],
    face,
  };
}

export function detectWebGLAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    const ok = Boolean(gl);
    if (gl && 'getExtension' in gl) {
      (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    }
    canvas.width = 0;
    canvas.height = 0;
    return ok;
  } catch {
    return false;
  }
}

export interface StudioStageHandle {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  ctxId: string;
  renderCharacterFrame: (
    def: CharacterDef,
    face: Face,
    turn: number,
    sway?: number,
    pitch?: number
  ) => void;
  dispose: () => void;
}

/**
 * Creates ONE lightweight Three.js WebGL context for Lab thumbnails or the Character Viewer.
 * Always call `dispose()` before creating another WebGL context.
 */
export function createLabStudioStage(opts: {
  width: number;
  height: number;
  canvas?: HTMLCanvasElement;
  onContextLost?: () => void;
  label: string;
}): StudioStageHandle {
  const canvas = opts.canvas ?? document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;

  const ctxId = registerWebGLContext(opts.label);
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
  } catch (err) {
    unregisterWebGLContext(ctxId);
    throw err;
  }

  renderer.setPixelRatio(1);
  renderer.setSize(opts.width, opts.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(LAB_STUDIO_BG);

  const camera = new THREE.PerspectiveCamera(34, opts.width / opts.height, 0.2, 40);
  camera.position.set(0, 1.95, 6.2);
  camera.lookAt(0, 1.65, 0);

  // Subtle floor disc to ground contact shadow
  const floorGeo = new THREE.CircleGeometry(2.4, 36).rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshBasicMaterial({ color: '#DDD7CE' });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.y = 0;
  floor.renderOrder = -10;
  scene.add(floor);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    opts.onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost, false);

  let currentChar: THREE.Object3D | null = null;

  const clearCurrentChar = () => {
    if (currentChar) {
      scene.remove(currentChar);
      disposeCharacter(currentChar);
      currentChar = null;
    }
  };

  return {
    canvas,
    renderer,
    scene,
    camera,
    ctxId,
    renderCharacterFrame(def, face, turn, sway = 0, pitch = 0.08) {
      clearCurrentChar();
      const sizeScale = def.style.size ?? 1;
      const targetY = 1.62 * sizeScale;
      const dist = 5.65 * Math.max(0.86, Math.min(1.18, sizeScale));
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      camera.position.set(0, targetY + dist * sp, dist * cp);
      camera.lookAt(0, targetY, 0);

      const pose = buildIdlePose(face, turn, sway);
      const charGroup = buildCharacter(pose, def.style, {
        cam: [camera.position.x, camera.position.y, camera.position.z],
        light: LAB_STUDIO_LIGHT,
        ground: 0,
        shadow: '#5D4F45',
        shadowStrength: 0.28,
      });
      scene.add(charGroup);
      currentChar = charGroup;
      renderer.render(scene, camera);
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', handleContextLost, false);
      clearCurrentChar();
      floorGeo.dispose();
      floorMat.dispose();
      scene.clear();
      clearCharacterCaches();
      clearHatCaches();
      try {
        renderer.renderLists?.dispose?.();
        renderer.dispose();
        renderer.forceContextLoss();
      } catch {
        // ignore if already lost
      }
      unregisterWebGLContext(ctxId);
    },
  };
}
