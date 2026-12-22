import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import {
  WORLD_LIMITS,
  WORLD_PATTERNS,
  buildWorldGroup,
  drawPattern,
  expandWorld,
  sampleCorner,
  sampleForest,
  sampleRoom,
} from '../lib/shortkit/library/worlds';
import { clampPosToBox, worldCameraBox, worldToSetDef } from '../lib/shortkit/engine/sets/worldSet';

function countDrawMeshes(group) {
  let count = 0;
  group.traverse((obj) => {
    if (obj.isMesh && obj.userData?.isInk !== true) {
      count += 1;
    }
  });
  return count;
}

describe('worldBuild', () => {
  test('builds all 3 sample worlds cleanly into merged Three.js groups within maxDraws', () => {
    for (const sample of [sampleRoom, sampleForest, sampleCorner]) {
      const ex = expandWorld(sample);
      const built = buildWorldGroup(ex, sample, sample.hours[0], { noTextures: true });

      const meshDraws = countDrawMeshes(built.group);
      expect(meshDraws).toBeGreaterThan(0);
      expect(meshDraws).toBeLessThanOrEqual(WORLD_LIMITS.maxDraws);

      // Single ink pass only on non-noInk meshes
      expect(built.inkMeshes.length).toBeGreaterThan(0);
      built.updateHour(1);
      built.updateHour(0);
      built.dispose();
    }
  });

  test('drawPattern renders all 11 patterns strictly inside [0, size] x [0, size]', () => {
    const size = 256;
    for (const pattern of WORLD_PATTERNS) {
      const calls = [];
      const mockCtx = {
        fillStyle: '#000000',
        strokeStyle: '#000000',
        lineWidth: 1,
        fillRect(x, y, w, h) {
          calls.push(['fillRect', x, y, w, h]);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x + w).toBeLessThanOrEqual(size + 1e-6);
          expect(y + h).toBeLessThanOrEqual(size + 1e-6);
        },
        beginPath() {},
        moveTo(x, y) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(size + 1e-6);
          expect(y).toBeLessThanOrEqual(size + 1e-6);
        },
        lineTo(x, y) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(size + 1e-6);
          expect(y).toBeLessThanOrEqual(size + 1e-6);
        },
        arc(x, y, r) {
          expect(x - r).toBeGreaterThanOrEqual(-1e-6);
          expect(y - r).toBeGreaterThanOrEqual(-1e-6);
          expect(x + r).toBeLessThanOrEqual(size + 1e-6);
          expect(y + r).toBeLessThanOrEqual(size + 1e-6);
        },
        stroke() {},
        fill() {},
      };

      drawPattern(mockCtx, { color: '#77aa55', color2: '#335522', pattern, seed: 42 }, size);
      expect(calls.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('worldToSetDef produces valid SetDef with finite defaultCam, clamped stillCams, and indoor handling', () => {
    const camBox = worldCameraBox(sampleRoom);
    expect(camBox.min[1]).toBe(1.0);
    expect(camBox.max[1]).toBeGreaterThanOrEqual(2.0);
    const outdoorBox = worldCameraBox(sampleForest);
    expect(outdoorBox.min[1]).toBe(0.9);
    expect(outdoorBox.max[1]).toBeGreaterThanOrEqual(3);

    const setDef = worldToSetDef(sampleRoom);
    expect(setDef.id).toBe(sampleRoom.id);
    expect(setDef.stillCams.length).toBe(3);

    for (const sc of setDef.stillCams) {
      const c = clampPosToBox(sc.cam.pos, camBox);
      expect(sc.cam.pos).toEqual(c);
    }
    for (const F of [0, 150, 299]) {
      const cf = setDef.defaultCam(F);
      for (const n of [...cf.pos, ...cf.target, cf.fov, cf.roll]) {
        expect(Number.isFinite(n)).toBe(true);
      }
    }

    // Also test headless SetDef mount lifecycle for indoor room (no sky/no null fog)
    const scene = new THREE.Scene();
    const fakeGl = {
      toneMapping: THREE.ACESFilmicToneMapping,
      toneMappingExposure: 1,
      shadowMap: { enabled: false, type: THREE.PCFSoftShadowMap },
    };
    const mounted = setDef.mount(scene, fakeGl, { shadow: 512 });
    const cam = new THREE.PerspectiveCamera(46, 9 / 16, 0.1, 200);
    cam.position.set(0, 1.5, 2);
    cam.lookAt(0, 1, 0);
    const info = mounted.update(0, cam, 'night');
    expect(scene.fog).toBeTruthy();
    expect(scene.fog.near).toBe(200);
    expect(scene.fog.far).toBe(900);
    expect(info.site.lamps.length).toBeGreaterThan(0);
    mounted.dispose();
  });

  test('builds water, backdrop (<= maxBackdropTris), and sway with deterministic updateTime and clean dispose', () => {
    for (const sample of [sampleForest, sampleCorner]) {
      const ex = expandWorld(sample);
      const built = buildWorldGroup(ex, sample, sample.hours[0], { noTextures: true });

      let backdropTris = 0;
      let waterCount = 0;
      built.group.traverse((obj) => {
        if (!obj.isMesh) return;
        if (obj.userData?.isWater) {
          waterCount += 1;
          expect(obj.castShadow).toBe(false);
          expect(obj.userData.noInk).toBe(true);
        }
        if (obj.userData?.isBackdrop) {
          expect(obj.castShadow).toBe(false);
          expect(obj.userData.noInk).toBe(true);
          const idx = obj.geometry.getIndex();
          backdropTris += idx ? idx.count / 3 : obj.geometry.getAttribute('position').count / 3;
        }
      });

      expect(backdropTris).toBeLessThanOrEqual(WORLD_LIMITS.maxBackdropTris);
      if (sample.id === sampleForest.id) {
        expect(waterCount).toBeGreaterThanOrEqual(1);
      }

      built.updateTime(0);
      built.updateTime(15 / 30);
      built.updateTime(60 / 30);
      built.dispose();
    }
  });
});
