import * as THREE from 'three';
import {
  registerWebGLContext,
  unregisterWebGLContext,
} from '../shortkit/engine/contextRegistry';
import { buildCharacter, disposeCharacter, clearCharacterCaches } from '../shortkit/kit/character/build';
import { clearHatCaches } from '../shortkit/kit/character/hats';
import type { Face, Pose3, V3 } from '../shortkit/kit/character/skeleton';
import type { CharacterDef } from '../shortkit/library/character';
import type { AnimPropHint } from '../shortkit/library/animations/clip';
import {
  buildProp,
  clearLibraryPropCaches,
  disposeProp,
} from '../shortkit/library/props/build';
import type { PropDef } from '../shortkit/library/props/types';

export type LabCameraPreset = 'front' | 'threeQuarter' | 'side' | 'close';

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

export interface RenderPoseOptions {
  poseOverride?: Pose3;
  cameraPreset?: LabCameraPreset;
  cameraYaw?: number;
  propHint?: AnimPropHint | null;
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
    pitch?: number,
    opts?: RenderPoseOptions
  ) => void;
  renderPropFrame: (
    def: PropDef,
    yaw: number,
    pitch?: number,
    opts?: {
      character?: CharacterDef;
      pose?: Pose3;
      held?: boolean;
      hand?: 'R' | 'L' | 'both';
    }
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
  let currentProp: THREE.Object3D | null = null;
  let currentPropShadow: THREE.Object3D | null = null;

  const disposeObject = (obj: THREE.Object3D) => {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    });
  };

  const createPropContactShadow = (rx: number, rz: number): THREE.Group => {
    const group = new THREE.Group();
    const layers: Array<{ scale: number; opacity: number; y: number }> = [
      { scale: 1.18, opacity: 0.08, y: 0.002 },
      { scale: 0.88, opacity: 0.14, y: 0.0024 },
      { scale: 0.56, opacity: 0.28, y: 0.0028 },
    ];
    for (const layer of layers) {
      const geo = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: '#3A312A',
        transparent: true,
        opacity: layer.opacity,
        depthWrite: false,
      });
      const disc = new THREE.Mesh(geo, mat);
      disc.scale.set(rx * layer.scale, 1, rz * layer.scale);
      disc.position.y = layer.y;
      disc.renderOrder = -5;
      group.add(disc);
    }
    return group;
  };

  const clearCurrentChar = () => {
    if (currentChar) {
      scene.remove(currentChar);
      disposeCharacter(currentChar);
      currentChar = null;
    }
    if (currentProp) {
      scene.remove(currentProp);
      if (currentProp.userData?.isLibraryProp) {
        disposeProp(currentProp);
      } else {
        disposeObject(currentProp);
      }
      currentProp = null;
    }
    if (currentPropShadow) {
      scene.remove(currentPropShadow);
      disposeObject(currentPropShadow);
      currentPropShadow = null;
    }
  };

  const buildPlaceholderProp = (hint: AnimPropHint, pose: Pose3): THREE.Object3D => {
    const mid: V3 = [
      (pose.handR[0] + pose.handL[0]) * 0.5,
      (pose.handR[1] + pose.handL[1]) * 0.5,
      (pose.handR[2] + pose.handL[2]) * 0.5,
    ];
    const mat = (hex: string) => new THREE.MeshBasicMaterial({ color: hex });
    const g = new THREE.Group();

    if (hint === 'box' || hint === 'bag') {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, hint === 'box' ? 0.44 : 0.52, 0.42),
        mat(hint === 'box' ? '#B98756' : '#C84B31')
      );
      g.position.set(mid[0], mid[1], mid[2] + 0.08);
      g.add(mesh);
    } else if (hint === 'ball') {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), mat('#E76F51'));
      g.position.set(pose.handR[0], pose.handR[1] + 0.04, pose.handR[2]);
      g.add(mesh);
    } else if (hint === 'hammer') {
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.72, 10), mat('#7C5A3B'));
      handle.position.y = 0.28;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.14), mat('#64748B'));
      head.position.y = 0.62;
      g.add(handle, head);
      g.position.set(pose.handR[0], pose.handR[1], pose.handR[2]);
      g.rotation.x = 0.35;
    } else if (hint === 'pot' || hint === 'bucket') {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.22, 0.36, 16),
        mat(hint === 'pot' ? '#475569' : '#3B82F6')
      );
      g.position.set(mid[0], mid[1] - 0.06, mid[2] + 0.06);
      g.add(cyl);
    } else if (hint === 'phone') {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.28, 0.04), mat('#1E293B'));
      g.position.set(mid[0], mid[1] + 0.04, mid[2]);
      g.rotation.x = -0.5;
      g.add(mesh);
    } else if (hint === 'binoculars') {
      const tubeL = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.24, 12).rotateX(Math.PI / 2), mat('#334155'));
      tubeL.position.x = -0.09;
      const tubeR = tubeL.clone();
      tubeR.position.x = 0.09;
      g.add(tubeL, tubeR);
      g.position.set(mid[0], mid[1], mid[2] + 0.08);
    } else if (hint === 'ladder') {
      const railL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 3.8, 0.07), mat('#9A6B3F'));
      railL.position.set(-0.38, 1.9, 0.78);
      const railR = railL.clone();
      railR.position.x = 0.38;
      g.add(railL, railR);
      for (let i = 0; i < 6; i++) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.06, 0.06), mat('#B58352'));
        rung.position.set(0, 0.45 + i * 0.6, 0.78);
        g.add(rung);
      }
    } else if (hint === 'steeringWheel') {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.04, 10, 20), mat('#334155'));
      g.position.set(mid[0], mid[1], mid[2] + 0.08);
      g.add(wheel);
    } else if (hint === 'chair') {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.85), mat('#9A6B3F'));
      seat.position.set(0, 0.88, -0.05);
      g.add(seat);
    }

    return g;
  };

  return {
    canvas,
    renderer,
    scene,
    camera,
    ctxId,
    renderCharacterFrame(def, face, turn, sway = 0, pitch = 0.08, opts) {
      clearCurrentChar();
      const sizeScale = def.style.size ?? 1;
      const preset = opts?.cameraPreset;
      let targetY = 1.76 * sizeScale;
      let dist = 6.55 * Math.max(0.86, Math.min(1.22, sizeScale));
      let camYaw = opts?.cameraYaw ?? 0;

      if (preset === 'front') {
        camYaw = 0;
        targetY = 1.74 * sizeScale;
        dist = 6.7 * Math.max(0.86, Math.min(1.22, sizeScale));
      } else if (preset === 'threeQuarter') {
        camYaw = 0.68;
        targetY = 1.74 * sizeScale;
        dist = 6.85 * Math.max(0.86, Math.min(1.22, sizeScale));
      } else if (preset === 'side') {
        camYaw = Math.PI / 2;
        targetY = 1.74 * sizeScale;
        dist = 6.85 * Math.max(0.86, Math.min(1.22, sizeScale));
      } else if (preset === 'close') {
        camYaw = opts?.cameraYaw ?? 0.25;
        targetY = 2.02 * sizeScale;
        dist = 4.65 * Math.max(0.88, Math.min(1.2, sizeScale));
      }

      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      camera.position.set(
        dist * cp * Math.sin(camYaw),
        targetY + dist * sp,
        dist * cp * Math.cos(camYaw)
      );
      camera.lookAt(0, targetY, 0);

      const pose = opts?.poseOverride ?? buildIdlePose(face, turn, sway);
      const charGroup = buildCharacter(pose, def.style, {
        cam: [camera.position.x, camera.position.y, camera.position.z],
        light: LAB_STUDIO_LIGHT,
        ground: 0,
        shadow: '#5D4F45',
        shadowStrength: 0.28,
      });
      scene.add(charGroup);
      currentChar = charGroup;

      if (opts?.propHint) {
        const propObj = buildPlaceholderProp(opts.propHint, pose);
        scene.add(propObj);
        currentProp = propObj;
      }

      renderer.render(scene, camera);
    },
    renderPropFrame(def, yaw, pitch = 0.32, opts) {
      clearCurrentChar();
      if (opts?.character) {
        const sizeScale = opts.character.style.size ?? 1;
        const dist = 6.7 * Math.max(0.86, Math.min(1.22, sizeScale));
        const targetY = 1.68 * sizeScale;
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        camera.position.set(
          dist * cp * Math.sin(yaw),
          targetY + dist * sp,
          dist * cp * Math.cos(yaw)
        );
        camera.lookAt(0, targetY, 0);

        const basePose = opts.pose ?? buildIdlePose(opts.character.face, 0.24, 0);
        const hand = opts.hand ?? (def.grip?.mode === 'two' ? 'both' : 'R');
        const heldPose: Pose3 =
          opts.held === false
            ? basePose
            : {
                ...basePose,
                held: [{ prop: def.id, hand, scale: 1 }],
              };

        const charGroup = buildCharacter(heldPose, opts.character.style, {
          cam: [camera.position.x, camera.position.y, camera.position.z],
          light: LAB_STUDIO_LIGHT,
          ground: 0,
          shadow: '#5D4F45',
          shadowStrength: 0.28,
        });
        scene.add(charGroup);
        currentChar = charGroup;
      } else {
        const propObj = buildProp(def, LAB_STUDIO_LIGHT);
        propObj.userData.isLibraryProp = true;
        scene.add(propObj);
        currentProp = propObj;

        propObj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(propObj);
        const size = new THREE.Vector3();
        box.getSize(size);
        const shadowRx = Math.max(0.14, size.x * 0.62);
        const shadowRz = Math.max(0.14, size.z * 0.62);
        const shadow = createPropContactShadow(shadowRx, shadowRz);
        scene.add(shadow);
        currentPropShadow = shadow;

        const targetY = Math.max(0.18, def.height * 0.48);
        const dist = Math.max(1.9, Math.min(8.5, def.height * 2.55));
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        camera.position.set(
          dist * cp * Math.sin(yaw),
          targetY + dist * sp,
          dist * cp * Math.cos(yaw)
        );
        camera.lookAt(0, targetY, 0);
      }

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
      clearLibraryPropCaches();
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
