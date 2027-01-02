import * as THREE from 'three';
import {
  BASIC_TRANSITION_TYPES,
  JEXRA_TRANSITION_TYPES,
  TRENDING_TRANSITION_TYPES,
  clamp,
  ease,
  type FrameState,
  type FrameView,
  type TransitionTypeId,
} from '@/lib/engine';

export const ASPECT_9_16 = 9 / 16;
export const VIEW_FRAME_W = 1080;
export const VIEW_FRAME_H = 1920;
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

export interface ViewOffsetRect {
  fullW: number;
  fullH: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes a clamped sub-window inside `fullW × fullH` for a keyframe zoom/pan view.
 * Always keeps `[x, x + width]` inside `[0, fullW]` and `[y, y + height]` inside `[0, fullH]`
 * so black edges can never appear. Returns `null` when effectively unzoomed (`zoom <= 1`).
 */
export function computeViewOffsetRect(
  view: FrameView | undefined,
  fullW: number = VIEW_FRAME_W,
  fullH: number = VIEW_FRAME_H
): ViewOffsetRect | null {
  if (!view || !Number.isFinite(view.zoom)) return null;
  const zoom = clamp(view.zoom, 1, 3);
  if (zoom <= 1.0001) return null;

  const width = fullW / zoom;
  const height = fullH / zoom;
  const maxX = Math.max(0, fullW - width);
  const maxY = Math.max(0, fullH - height);
  const halfMaxX = maxX / 2;
  const halfMaxY = maxY / 2;

  const panX = Number.isFinite(view.x) ? clamp(view.x / 0.5, -1, 1) : 0;
  const panY = Number.isFinite(view.y) ? clamp(view.y / 0.5, -1, 1) : 0;

  // Positive x pans window right; positive y pans window up (screen Y grows downward).
  const x = clamp(halfMaxX + panX * halfMaxX, 0, maxX);
  const y = clamp(halfMaxY - panY * halfMaxY, 0, maxY);

  return { fullW, fullH, x, y, width, height };
}

/**
 * Applies a keyframe view offset via `camera.setViewOffset` on a 1080×1920 frame,
 * or clears it with `camera.clearViewOffset()`. Always calls `camera.updateProjectionMatrix()`
 * whenever the view offset changes.
 */
export function applyCameraViewOffset(
  camera: THREE.PerspectiveCamera,
  view: FrameView | undefined,
  fullW: number = VIEW_FRAME_W,
  fullH: number = VIEW_FRAME_H
): void {
  const rect = computeViewOffsetRect(view, fullW, fullH);
  if (rect) {
    camera.setViewOffset(rect.fullW, rect.fullH, rect.x, rect.y, rect.width, rect.height);
    camera.updateProjectionMatrix();
    return;
  }
  if (camera.view?.enabled) {
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
}

export type TransitionType = TransitionTypeId;
export type TransitionDir = 'l' | 'r' | 'u' | 'd';
export type TransitionGroupId = 'trending' | 'jexra' | 'basic';

export const TRANSITION_MODE_BY_TYPE: Record<TransitionType, number> = {
  cut: 0,
  fade: 1,
  slide: 2,
  zoom: 3,
  wipe: 4,
  dip_black: 5,
  white_flash: 6,
  blur: 7,
  zoom_swipe: 8,
  pull_out: 9,
  flash_zoom: 10,
  bounce_drop: 11,
  shake: 12,
  glitch: 13,
  liquid: 14,
  light_sweep: 15,
  spin: 16,
  heat_flash: 17,
  flip: 18,
  echo: 19,
  stretch: 20,
  voxel_build: 21,
  portal_ring: 22,
  ink_spread: 23,
  paper_tear: 24,
  shutter: 25,
  amber_sweep: 26,
};

export const TRANSITION_LABELS: Record<TransitionType, string> = {
  cut: 'Cut',
  fade: 'Fade',
  slide: 'Slide',
  zoom: 'Zoom',
  wipe: 'Wipe',
  dip_black: 'Black Fade',
  white_flash: 'White Flash',
  blur: 'Blur',
  zoom_swipe: 'Zoom Swipe',
  pull_out: 'Pull Out',
  flash_zoom: 'Flash Zoom',
  bounce_drop: 'Bounce Drop',
  shake: 'Quake',
  glitch: 'Glitch',
  liquid: 'Liquid Warp',
  light_sweep: 'Light Sweep',
  spin: 'Spin',
  heat_flash: 'Heat Flash',
  flip: 'Swipe Flip',
  echo: 'Echo Shift',
  stretch: 'Velocity Stretch',
  voxel_build: 'Voxel Build',
  portal_ring: 'Portal Ring',
  ink_spread: 'Ink Spread',
  paper_tear: 'Paper Tear',
  shutter: 'Shutter',
  amber_sweep: 'Amber Sweep',
};

export const TRANSITION_GROUPS: ReadonlyArray<{
  id: TransitionGroupId;
  label: string;
  ids: readonly TransitionType[];
}> = [
  { id: 'trending', label: 'Trending', ids: TRENDING_TRANSITION_TYPES },
  { id: 'jexra', label: 'JEXRA', ids: JEXRA_TRANSITION_TYPES },
  { id: 'basic', label: 'Basic', ids: BASIC_TRANSITION_TYPES },
] as const;

export interface TransitionParams {
  type: TransitionType;
  mode: number;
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
  let mode = TRANSITION_MODE_BY_TYPE[type] ?? 1;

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
    case 'dip_black':
      outAlpha = p < 0.5 ? 1 - p * 2 : 0;
      inAlpha = p >= 0.5 ? (p - 0.5) * 2 : 0;
      break;
    case 'white_flash':
    case 'heat_flash':
      outAlpha = p < 0.5 ? 1 : 0;
      inAlpha = p >= 0.5 ? 1 : 0;
      break;
    case 'zoom_swipe': {
      const h = p < 0.5 ? p * 2 : (p - 0.5) * 2;
      const eh = ease('inOutCubic', h);
      outScale = p < 0.5 ? 1 + eh * 0.9 : 1.9;
      inScale = p >= 0.5 ? 1.65 - eh * 0.65 : 1.65;
      outAlpha = p < 0.5 ? 1 : 0;
      inAlpha = p >= 0.5 ? 1 : 0;
      break;
    }
    case 'pull_out':
      outScale = 1 - 0.65 * eased;
      inScale = 1.06 - 0.06 * eased;
      outAlpha = 1 - clamp((p - 0.65) / 0.35, 0, 1);
      inAlpha = 1;
      break;
    case 'flash_zoom': {
      const h = p < 0.5 ? p * 2 : (p - 0.5) * 2;
      outScale = p < 0.5 ? 1 + h * h * 0.55 : 1.55;
      inScale = p >= 0.5 ? 1 + (1 - h) * (1 - h) * 0.45 : 1.45;
      outAlpha = p < 0.5 ? 1 : 0;
      inAlpha = p >= 0.5 ? 1 : 0;
      break;
    }
    case 'bounce_drop': {
      let y = 0;
      if (p < 0.55) {
        const t = p / 0.55;
        y = 1 - t * t;
      } else if (p < 0.8) {
        const t = (p - 0.55) / 0.25;
        y = Math.sin(t * Math.PI) * 0.14;
      } else if (p < 1) {
        const t = (p - 0.8) / 0.2;
        y = Math.sin(t * Math.PI) * 0.035;
      }
      inOffset = [0, y];
      outScale = 1 - 0.05 * eased;
      outAlpha = 1;
      inAlpha = 1;
      break;
    }
    case 'shake': {
      const env = Math.sin(p * Math.PI) * (1 - 0.35 * p);
      outOffset = [Math.sin(p * 62) * 0.055 * env, Math.cos(p * 53) * 0.04 * env];
      inOffset = outOffset;
      outAlpha = p < 0.5 ? 1 : 0;
      inAlpha = p >= 0.5 ? 1 : 0;
      break;
    }
    case 'spin': {
      const h = p < 0.5 ? p * 2 : (p - 0.5) * 2;
      const eh = ease('inOutCubic', h);
      outScale = p < 0.5 ? 1 + eh * 0.85 : 1.85;
      inScale = p >= 0.5 ? 1.85 - eh * 0.85 : 1.85;
      outAlpha = p < 0.5 ? 1 : 0;
      inAlpha = p >= 0.5 ? 1 : 0;
      break;
    }
    case 'blur':
    case 'glitch':
    case 'liquid':
    case 'light_sweep':
    case 'flip':
    case 'echo':
    case 'stretch':
    case 'voxel_build':
    case 'portal_ring':
    case 'ink_spread':
    case 'paper_tear':
    case 'shutter':
    case 'amber_sweep':
      outAlpha = 1 - eased;
      inAlpha = eased;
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
