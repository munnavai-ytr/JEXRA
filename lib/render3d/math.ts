import * as THREE from 'three';
import { clamp, ease, type FrameState } from '@/lib/engine';

export const ASPECT_9_16 = 9 / 16;
export const DEG2RAD = Math.PI / 180;

// Module-scope scratch math objects to prevent per-frame allocations
const _forward = new THREE.Vector3();
const _rollQuat = new THREE.Quaternion();

/**
 * Applies FrameState.camera onto a Three.js PerspectiveCamera:
 * vertical FOV, aspect ratio, position, lookAt(target), then roll about view axis (degrees).
 */
export function applyFrameCamera(
  camera: THREE.PerspectiveCamera,
  frameCamera: FrameState['camera'],
  aspect: number = ASPECT_9_16
): void {
  if (camera.fov !== frameCamera.fovDeg || camera.aspect !== aspect) {
    camera.fov = frameCamera.fovDeg;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  camera.position.set(frameCamera.pos[0], frameCamera.pos[1], frameCamera.pos[2]);
  camera.up.set(0, 1, 0);
  camera.lookAt(frameCamera.target[0], frameCamera.target[1], frameCamera.target[2]);

  if (frameCamera.roll !== 0) {
    _forward
      .set(
        frameCamera.target[0] - frameCamera.pos[0],
        frameCamera.target[1] - frameCamera.pos[1],
        frameCamera.target[2] - frameCamera.pos[2]
      );
    if (_forward.lengthSq() > 1e-8) {
      _forward.normalize();
      _rollQuat.setFromAxisAngle(_forward, frameCamera.roll * DEG2RAD);
      camera.quaternion.premultiply(_rollQuat);
    }
  }

  camera.updateMatrixWorld(true);
}

export type TransitionType = 'cut' | 'fade' | 'slide' | 'zoom' | 'wipe';
export type TransitionDir = 'l' | 'r' | 'u' | 'd';

export interface TransitionParams {
  type: TransitionType;
  mode: 0 | 1 | 2 | 3 | 4; // 0=cut, 1=fade, 2=slide, 3=zoom, 4=wipe
  rawProgress: number;
  eased: number;
  dir: TransitionDir;
  /** UV offset subtracted when sampling outgoing texture (positive shifts content toward dir). */
  outOffset: [number, number];
  /** UV offset subtracted when sampling incoming texture. */
  inOffset: [number, number];
  outScale: number;
  inScale: number;
  outAlpha: number;
  inAlpha: number;
  /** Axis vector for wipe progress projection in [0,1] UV space. */
  wipeAxis: [number, number];
  /** +1 = sweep forward along axis, -1 = sweep reverse along axis. */
  wipeSign: 1 | -1;
  wipeEdge: number;
}

/**
 * Pure reference maths for scene transitions. Outputs feed shader uniforms directly.
 * `dir` is the direction the content moves (default `'l'`).
 */
export function transitionParams(
  type: TransitionType,
  rawProgress: number,
  dir: TransitionDir = 'l'
): TransitionParams {
  const p = clamp(rawProgress, 0, 1);
  const eased = ease('inOutCubic', p);

  let outOffset: [number, number] = [0, 0];
  let inOffset: [number, number] = [0, 0];
  let outScale = 1;
  let inScale = 1;
  let outAlpha = 1 - eased;
  let inAlpha = eased;
  let wipeAxis: [number, number] = [1, 0];
  let wipeSign: 1 | -1 = 1;
  let wipeEdge = 0.04;
  let mode: 0 | 1 | 2 | 3 | 4 = 1;

  switch (type) {
    case 'cut':
      mode = 0;
      outAlpha = 0;
      inAlpha = 1;
      wipeEdge = 0;
      break;
    case 'fade':
      mode = 1;
      outAlpha = 1 - eased;
      inAlpha = eased;
      break;
    case 'slide':
      mode = 2;
      outAlpha = 1;
      inAlpha = 1;
      switch (dir) {
        case 'l':
          outOffset = [-eased, 0];
          inOffset = [1 - eased, 0];
          break;
        case 'r':
          outOffset = [eased, 0];
          inOffset = [eased - 1, 0];
          break;
        case 'u':
          outOffset = [0, eased];
          inOffset = [0, eased - 1];
          break;
        case 'd':
          outOffset = [0, -eased];
          inOffset = [0, 1 - eased];
          break;
      }
      break;
    case 'zoom':
      mode = 3;
      outScale = 1 + 0.6 * eased;
      inScale = 1 + 0.15 * (1 - eased);
      outAlpha = 1 - eased;
      inAlpha = eased;
      break;
    case 'wipe':
      mode = 4;
      outAlpha = 1;
      inAlpha = 1;
      wipeEdge = 0.04;
      switch (dir) {
        case 'l':
          wipeAxis = [1, 0];
          wipeSign = -1;
          break;
        case 'r':
          wipeAxis = [1, 0];
          wipeSign = 1;
          break;
        case 'u':
          wipeAxis = [0, 1];
          wipeSign = 1;
          break;
        case 'd':
          wipeAxis = [0, 1];
          wipeSign = -1;
          break;
      }
      break;
  }

  return {
    type,
    mode,
    rawProgress: p,
    eased,
    dir,
    outOffset: [outOffset[0] || 0, outOffset[1] || 0],
    inOffset: [inOffset[0] || 0, inOffset[1] || 0],
    outScale,
    inScale,
    outAlpha,
    inAlpha,
    wipeAxis,
    wipeSign,
    wipeEdge,
  };
}
