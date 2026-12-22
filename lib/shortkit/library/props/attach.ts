import * as THREE from 'three';
import type { V3 } from '../../kit/character/skeleton';
import type { PropGrip } from './types';

export interface JointsLike {
  handR: { x: number; y: number; z: number };
  handL: { x: number; y: number; z: number };
  elbowR: { x: number; y: number; z: number };
  elbowL: { x: number; y: number; z: number };
  turn: number;
  toCam?: { x: number; y: number; z: number };
}

export interface PropAttachTransform {
  pos: THREE.Vector3;
  quaternion: THREE.Quaternion;
  basis: THREE.Matrix4;
  gripOffset: THREE.Vector3;
  gripWorldPos: THREE.Vector3;
  upAxis: THREE.Vector3;
}

const toVec = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);

/**
 * Pure deterministic hand-attach transform for a prop in character D-unit space.
 * - `mode === 'one'`: aligns prop +Y to the forearm (elbow → hand), rotated by `grip.rot`,
 *   and places the prop origin so `grip.pos` (default `[0, height * 0.35, 0]`) coincides with the hand centre.
 * - `mode === 'two'`: places prop origin at the midpoint of the two hands plus `grip.pos` in body space,
 *   oriented by body `turn` then `grip.rot`.
 */
export function propAttachTransform(
  joints: JointsLike,
  hand: 'R' | 'L' | 'both',
  grip: PropGrip | undefined,
  height: number,
  scale = 1
): PropAttachTransform {
  const mode = hand === 'both' ? 'two' : (grip?.mode ?? 'one');
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;

  if (mode === 'two') {
    const hR = toVec(joints.handR);
    const hL = toVec(joints.handL);
    const mid = hR.clone().add(hL).multiplyScalar(0.5);
    const qTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), joints.turn);
    const localOffset = grip?.pos
      ? new THREE.Vector3(grip.pos[0], grip.pos[1], grip.pos[2])
      : new THREE.Vector3(0, -height * 0.35, 0);
    const scaledOffset = localOffset.clone().multiplyScalar(s);
    const worldOffset = scaledOffset.clone().applyQuaternion(qTurn);
    const pos = mid.clone().add(worldOffset);
    const qRot = grip?.rot
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(grip.rot[0], grip.rot[1], grip.rot[2], 'YXZ'))
      : new THREE.Quaternion();
    const quaternion = qTurn.clone().multiply(qRot);
    const basis = new THREE.Matrix4().makeRotationFromQuaternion(quaternion);
    const upAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).normalize();
    return {
      pos,
      quaternion,
      basis,
      gripOffset: scaledOffset,
      gripWorldPos: mid,
      upAxis,
    };
  }

  const side: 'R' | 'L' = hand === 'L' ? 'L' : 'R';
  const handPt = toVec(side === 'L' ? joints.handL : joints.handR);
  const elbowPt = toVec(side === 'L' ? joints.elbowL : joints.elbowR);
  const ey = handPt.clone().sub(elbowPt);
  if (ey.lengthSq() < 1e-6) ey.set(0, 1, 0);
  else ey.normalize();

  const refZ = joints.toCam ? toVec(joints.toCam) : new THREE.Vector3(0, 0, 1);
  const ez = refZ.clone().addScaledVector(ey, -refZ.dot(ey));
  if (ez.lengthSq() < 1e-6) {
    ez.set(1, 0, 0).addScaledVector(ey, -ey.x);
  }
  ez.normalize();
  const ex = new THREE.Vector3().crossVectors(ey, ez).normalize();

  const baseQ = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(ex, ey, ez)
  );
  const qRot = grip?.rot
    ? new THREE.Quaternion().setFromEuler(new THREE.Euler(grip.rot[0], grip.rot[1], grip.rot[2], 'YXZ'))
    : new THREE.Quaternion();
  const quaternion = baseQ.clone().multiply(qRot);

  const gripLocal: V3 = grip?.pos ?? [0, height * 0.35, 0];
  const gripOffset = new THREE.Vector3(gripLocal[0], gripLocal[1], gripLocal[2]).multiplyScalar(s);
  const worldGrip = gripOffset.clone().applyQuaternion(quaternion);
  const pos = handPt.clone().sub(worldGrip);
  const basis = new THREE.Matrix4().makeRotationFromQuaternion(quaternion);
  const upAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).normalize();

  return {
    pos,
    quaternion,
    basis,
    gripOffset,
    gripWorldPos: pos.clone().add(worldGrip),
    upAxis,
  };
}
