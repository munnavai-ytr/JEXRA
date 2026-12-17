import * as THREE from 'three';
import { Builder } from '../../kit/builder';
import { inkOutline, INK } from '../../kit/ink';
import { paintedMetal, paintedStone, paintedWood, flatPaint } from '../../kit/painted_wood';
import { applySiteLight } from '../../kit/character/paint';
import { mountSetLights, type SetSkyPreset } from './setLights';
import type { CamFrame, LayerFlags } from '../types';
import type { SetAnchor, SetDef, SetLivingNode, SetStillCam } from './types';

export const CANYON_D_SCALE = 0.5;

export const CANYON_ANCHORS: Record<string, SetAnchor> = {
  platform: {
    id: 'platform',
    label: 'Station platform',
    pos: [-3.1, 0, 1.85],
    face: 1.3,
    ground: 0,
  },
  tracksLeft: {
    id: 'tracksLeft',
    label: 'Tracks west',
    pos: [-4.2, 0.08, 0.0],
    face: 1.5,
    ground: 0.08,
  },
  tracksCenter: {
    id: 'tracksCenter',
    label: 'Tracks center',
    pos: [0.0, 0.08, 0.0],
    face: 0.2,
    ground: 0.08,
  },
  tracksRight: {
    id: 'tracksRight',
    label: 'Tracks east',
    pos: [4.0, 0.08, 0.0],
    face: -1.4,
    ground: 0.08,
  },
  waterTower: {
    id: 'waterTower',
    label: 'Water tower',
    pos: [-1.4, 0, -2.1],
    face: 0.15,
    ground: 0,
  },
  signalPost: {
    id: 'signalPost',
    label: 'Signal post',
    pos: [2.4, 0, -1.85],
    face: -0.25,
    ground: 0,
  },
  crateStack: {
    id: 'crateStack',
    label: 'Cargo stack',
    pos: [1.45, 0, 1.8],
    face: -2.4,
    ground: 0,
  },
};

export const CANYON_STILL_CAMS: SetStillCam[] = [
  {
    id: 'wide',
    label: 'Canyon wide',
    cam: { pos: [-5.9, 2.4, 3.6], target: [1.1, 1.2, -1.1], fov: 50, roll: 0 },
  },
  {
    id: 'mid',
    label: 'Rails mid',
    cam: { pos: [3.6, 1.65, 3.1], target: [-0.4, 1.0, -0.35], fov: 46, roll: 0 },
  },
  {
    id: 'close',
    label: 'Trestle close',
    cam: { pos: [2.1, 1.15, 2.05], target: [-0.2, 0.9, -0.6], fov: 42, roll: 0 },
  },
];

const CANYON_PRESETS: Partial<Record<'afternoon' | 'dawn', SetSkyPreset>> = {
  afternoon: {
    hdr: 'sky/kloppenheim_06_puresky_2k.hdr',
    sun: [0.54, 0.72, -0.43],
    sunStrength: 3.6,
    sunColor: '#fff1d2',
    sunSoft: 1.5,
    skyFill: 1.35,
    skyCol: '#cbe0ff',
    groundCol: '#f2caa8',
    env: 0.28,
    bg: 1.0,
    skyTint: '#ffffff',
    fog: [36, 260],
    fogColor: '#e5dccc',
    paintedTop: '#2e84de',
    paintedHor: '#ffd9b0',
    paintedHalo: 0.85,
    charShadow: '#352e5c',
    charShadowStrength: 0.52,
    charShadowLength: 1.2,
    charLitColor: '#fff3e2',
    charAmbient: '#c4b8da',
    inkColor: '#29150c',
  },
  dawn: {
    hdr: 'sky/spruit_sunrise_2k.hdr',
    sun: [-0.36, 0.31, 0.88],
    sunStrength: 3.5,
    sunColor: '#ffe0c0',
    sunSoft: 1.8,
    skyFill: 1.3,
    skyCol: '#d6def8',
    groundCol: '#f5d2be',
    env: 0.25,
    bg: 1.0,
    skyTint: '#ffffff',
    fog: [28, 220],
    fogColor: '#ecdcd6',
    paintedTop: '#4c94e4',
    paintedHor: '#ffd0c0',
    paintedHalo: 0.9,
    charShadow: '#302b58',
    charShadowStrength: 0.52,
    charShadowLength: 2.0,
    charLitColor: '#ffeedc',
    charAmbient: '#b4badc',
    inkColor: '#251412',
  },
};

export const canyonRailwaySet: SetDef = {
  id: 'canyon-railway',
  name: 'Canyon Railway',
  hours: ['afternoon', 'dawn'],
  dScale: CANYON_D_SCALE,
  anchors: CANYON_ANCHORS,
  stillCams: CANYON_STILL_CAMS,
  defaultCam: (F: number): CamFrame => {
    const k = Math.min(1, Math.max(0, F / 299));
    return {
      pos: [3.9 - 1.3 * k, 1.72 - 0.15 * k, 3.35 - 0.4 * Math.sin(Math.PI * k)],
      target: [-0.2 + 0.5 * k, 1.0, -0.35],
      fov: 48 - 4 * k,
      roll: 0,
    };
  },
  mount(scene, gl, opts) {
    const lights = mountSetLights(
      scene,
      gl,
      CANYON_PRESETS,
      'afternoon',
      opts?.shadow ?? 2048
    );

    const root = new THREE.Group();
    const worldGroup = new THREE.Group();
    const horizonGroup = new THREE.Group();
    const livingGroup = new THREE.Group();
    const chars = new THREE.Group();
    chars.scale.setScalar(CANYON_D_SCALE);

    root.add(worldGroup, horizonGroup, livingGroup, chars);
    scene.add(root);

    const mDesertSand = paintedStone({ base: '#d4945f', metres: 5, cracks: 8, seed: 3, rough: 0.92 });
    const mCanyonRock = paintedStone({ base: '#b95838', metres: 7, cracks: 14, seed: 17, rough: 0.9 });
    const mMesaCap = paintedStone({ base: '#963f2a', metres: 6, cracks: 10, seed: 29, rough: 0.88 });
    const mTieWood = paintedWood({ base: '#6f4729', metres: 1.8, width: 0.18, len: 0, nails: false, grain: 0.7, seed: 9 });
    const mTankWood = paintedWood({ base: '#9f6b3e', metres: 1.8, width: 0.16, len: 0, nails: false, grain: 0.8, seed: 14 });
    const mCrate = paintedWood({ base: '#cb9452', metres: 1.4, width: 0.14, len: 0, nails: false, grain: 0.7, seed: 22 });
    const mSteel = paintedMetal('#5b6472', { rough: 0.38, metal: 0.45 });
    const mIronDark = paintedMetal('#353842', { rough: 0.45, metal: 0.35 });
    const mCactus = flatPaint('#4c7f46', 0.8);
    const mRedSignal = flatPaint('#d63e2d', 0.7);
    const mCream = flatPaint('#f1e4cb', 0.78);

    const B = new Builder();

    // Canyon floor + gravel ballast berm under rails
    B.box(44, 0.4, 24, mDesertSand, 0, -0.2, 0, 0.02);
    B.box(40, 0.14, 1.9, mCanyonRock, 0, 0.01, 0, 0.03);

    // Steel rails (gauge 1.1 m) + wooden sleepers every 0.75 m
    B.box(40, 0.09, 0.075, mSteel, 0, 0.125, -0.55, 0.01);
    B.box(40, 0.09, 0.075, mSteel, 0, 0.125, 0.55, 0.01);
    for (let x = -14; x <= 14; x += 0.75) {
      B.box(0.22, 0.08, 1.65, mTieWood, x, 0.04, 0, 0.01);
    }

    // Wooden depot platform / cargo area (left/foreground)
    B.box(3.4, 0.24, 2.2, mTankWood, -3.2, 0.12, 2.55, 0.02);
    B.box(0.75, 0.75, 0.75, mCrate, 2.1, 0.37, 2.3, 0.02, [0, 0.28, 0]);
    B.box(0.55, 0.55, 0.55, mCrate, 2.7, 0.28, 2.5, 0.02, [0, -0.4, 0]);
    B.box(0.42, 0.42, 0.42, mCrate, 2.15, 0.94, 2.32, 0.02, [0, 0.5, 0]);

    // Water tower on north side (x = -1.8, z = -3.6)
    const wtX = -1.8;
    const wtZ = -3.6;
    for (const dx of [-0.65, 0.65]) {
      for (const dz of [-0.65, 0.65]) {
        B.cyl(0.1, 2.7, mTieWood, wtX + dx, 1.35, wtZ + dz, [0, 0, 0], 8);
      }
    }
    B.box(1.9, 0.16, 1.9, mTieWood, wtX, 2.7, wtZ, 0.02);
    B.cyl(0.95, 1.65, mTankWood, wtX, 3.6, wtZ, [0, 0, 0], 14);
    B.cyl(1.0, 0.08, mIronDark, wtX, 3.05, wtZ, [0, 0, 0], 14);
    B.cyl(1.0, 0.08, mIronDark, wtX, 3.6, wtZ, [0, 0, 0], 14);
    B.cyl(1.0, 0.08, mIronDark, wtX, 4.15, wtZ, [0, 0, 0], 14);
    B.cyl(0.12, 0.85, mTankWood, wtX, 4.82, wtZ, [0, 0, 0], 12, 1.15);

    // Railway signal mast & station windmill tower (north side)
    B.cyl(0.08, 3.8, mIronDark, 2.5, 1.9, -2.55, [0, 0, 0], 10, 0.06);
    B.box(0.45, 0.25, 0.45, mCanyonRock, 2.5, 0.12, -2.55, 0.02);

    // Small wooden windmill derrick beside tracks (x = 5.4, z = -3.9)
    B.cyl(0.09, 4.0, mTieWood, 5.4, 2.0, -3.9, [0, 0, 0], 8, 0.06);
    B.box(0.45, 0.24, 0.45, mIronDark, 5.4, 3.9, -3.9, 0.02);

    // Stepped painted canyon cliffs behind tracks (z = -7..-11)
    const rockBlocks = [
      { x: -7.5, y: 2.6, z: -8.2, w: 6.2, h: 5.2, d: 4.5 },
      { x: -2.0, y: 3.4, z: -9.5, w: 5.8, h: 6.8, d: 4.2 },
      { x: 4.2, y: 2.9, z: -8.6, w: 6.0, h: 5.8, d: 4.4 },
      { x: 9.8, y: 3.8, z: -9.2, w: 5.8, h: 7.6, d: 4.6 },
    ];
    for (const r of rockBlocks) {
      B.box(r.w, r.h, r.d, mCanyonRock, r.x, r.y, r.z, 0.18);
      B.box(r.w * 0.86, 0.7, r.d * 0.86, mMesaCap, r.x, r.y + r.h / 2 + 0.3, r.z, 0.14);
    }

    // Saguaro cacti along desert floor
    for (const [cx, cz, h] of [
      [-5.6, -3.1, 2.1],
      [0.6, -3.3, 1.8],
      [6.4, -2.9, 2.3],
      [-5.2, 3.4, 1.9],
    ]) {
      B.cyl(0.16, h, mCactus, cx, h / 2, cz, [0, 0, 0], 10);
      B.cyl(0.11, 0.7, mCactus, cx + 0.28, h * 0.65, cz, [0, 0, 0], 8);
      B.box(0.32, 0.18, 0.18, mCactus, cx + 0.16, h * 0.5, cz, 0.05);
    }

    // Distant viaduct piers bridging mid-canyon
    for (let px = -12; px <= 12; px += 4) {
      B.box(0.9, 4.5, 1.2, mCanyonRock, px, 2.25, -14.5, 0.08);
    }
    B.box(32, 0.65, 1.5, mMesaCap, 0, 4.7, -14.5, 0.04);

    const staticWorld = B.done(true);
    worldGroup.add(staticWorld);
    inkOutline(worldGroup, { width: 0.02, min: 1.4, max: 4.5 });

    // Far painted desert mesas backdrop
    const BH = new Builder();
    const mFarMesa = flatPaint('#b97b68', 0.92);
    BH.box(16, 12, 5, mFarMesa, -16, 6, -34, 0.4);
    BH.box(22, 9.5, 5, mFarMesa, 2, 4.75, -38, 0.4);
    BH.box(18, 14, 5, mFarMesa, 20, 7, -33, 0.4);
    horizonGroup.add(BH.done(false));

    // ---------- LIVING THINGS (>= 15 pure-F animated items) ----------
    const living: SetLivingNode[] = [];

    // 1: Distant painted locomotive + cars cruising smoothly across viaduct (z = -14.5, y = 5.05)
    const trainGroup = new THREE.Group();
    const tBody = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.15, 0.95), mIronDark);
    tBody.position.set(0, 0.65, 0);
    const tCab = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.5, 0.95), mRedSignal);
    tCab.position.set(-0.9, 0.85, 0);
    const tStack = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.12, 0.7, 8), mSteel);
    tStack.position.set(0.95, 1.35, 0);
    const tCar = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.95, 0.9), mTankWood);
    tCar.position.set(-3.1, 0.55, 0);
    trainGroup.add(tBody, tCab, tStack, tCar);
    livingGroup.add(trainGroup);
    living.push({
      id: 'viaduct-train',
      update: (t) => {
        const x = -11 + (((t * 1.9) % 24 + 24) % 24);
        trainGroup.position.set(x, 5.05 + 0.015 * Math.sin(t * 9), -14.5);
      },
    });

    // 2–3: Two railway semaphore arms + lamps rocking with telegraph beats
    const armGeo = new THREE.BoxGeometry(1.1, 0.2, 0.05);
    [0, 1].forEach((i) => {
      const pivot = new THREE.Group();
      pivot.position.set(2.5, 3.35 - i * 0.55, -2.47);
      const blade = new THREE.Mesh(armGeo, i === 0 ? mRedSignal : mCream);
      blade.position.x = -0.45;
      blade.castShadow = true;
      pivot.add(blade);
      livingGroup.add(pivot);
      living.push({
        id: `semaphore-${i}`,
        update: (t) => {
          const wave = 0.5 - 0.5 * Math.cos(t * 0.9 + i * 1.7);
          pivot.rotation.z = -0.15 - 0.55 * wave;
        },
      });
    });

    // 4–7: Four windmill rotor blades spinning smoothly on derrick
    const rotorGroup = new THREE.Group();
    rotorGroup.position.set(5.4, 3.9, -3.62);
    livingGroup.add(rotorGroup);
    const bladeGeo = new THREE.BoxGeometry(0.24, 1.05, 0.04);
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI) / 2;
      const fin = new THREE.Mesh(bladeGeo, mCream);
      fin.position.y = 0.58;
      fin.rotation.y = 0.35;
      fin.castShadow = true;
      arm.add(fin);
      rotorGroup.add(arm);
      living.push({
        id: `windmill-blade-${i}`,
        update: (t) => {
          arm.rotation.z = (i * Math.PI) / 2 + t * 1.65;
        },
      });
    }

    // 8: Water tower canvas spout chain swaying gently
    const spoutPivot = new THREE.Group();
    spoutPivot.position.set(wtX + 0.9, 2.75, wtZ + 0.45);
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 1.15, 8), mSteel);
    spout.position.set(0.35, -0.35, 0);
    spout.rotation.z = 0.72;
    spoutPivot.add(spout);
    livingGroup.add(spoutPivot);
    living.push({
      id: 'water-spout',
      update: (t) => {
        spoutPivot.rotation.z = 0.04 * Math.sin(t * 1.4);
      },
    });

    // 9–12: Four rolling desert tumbleweeds outside the tracks
    const tumbleGeo = new THREE.DodecahedronGeometry(0.28, 0);
    const tumbleMat = flatPaint('#8c6b3f', 0.95);
    [0, 1, 2, 3].forEach((i) => {
      const mesh = new THREE.Mesh(tumbleGeo, tumbleMat);
      mesh.castShadow = true;
      livingGroup.add(mesh);
      living.push({
        id: `tumbleweed-${i}`,
        update: (t) => {
          const span = 16;
          const x = -8 + (((t * (0.65 + i * 0.12) + i * 4.1) % span + span) % span);
          const bounce = Math.abs(Math.sin(t * 3.1 + i * 1.7)) * 0.14;
          mesh.position.set(x, 0.26 + bounce, i % 2 === 0 ? -1.45 - i * 0.2 : 2.95 + i * 0.25);
          mesh.rotation.z = -x * 2.8;
        },
      });
    });

    // 13–16: Four desert scrub / sage bushes nodding in the canyon wind
    const scrubGeo = new THREE.IcosahedronGeometry(0.32, 0);
    const scrubMat = flatPaint('#7b8a52', 0.9);
    const scrubSpots: [number, number][] = [
      [-4.1, -1.7],
      [-0.4, -1.85],
      [3.9, -1.9],
      [-0.8, 2.75],
    ];
    scrubSpots.forEach(([sx, sz], i) => {
      const pivot = new THREE.Group();
      pivot.position.set(sx, 0.05, sz);
      const bush = new THREE.Mesh(scrubGeo, scrubMat);
      bush.scale.set(1.2, 0.75, 1.1);
      bush.position.y = 0.2;
      bush.castShadow = true;
      pivot.add(bush);
      livingGroup.add(pivot);
      living.push({
        id: `desert-scrub-${i}`,
        update: (t) => {
          pivot.rotation.z = 0.08 * Math.sin(t * 2.3 + i * 1.4);
          pivot.rotation.x = 0.05 * Math.cos(t * 1.9 + i);
        },
      });
    });

    // 17–19: Three circling canyon hawks above the mesa rim
    const wingGeo = new THREE.BoxGeometry(0.85, 0.04, 0.22);
    const hawkMat = flatPaint('#2d2224', 0.85);
    [0, 1, 2].forEach((i) => {
      const hawk = new THREE.Mesh(wingGeo, hawkMat);
      livingGroup.add(hawk);
      living.push({
        id: `canyon-hawk-${i}`,
        update: (t) => {
          const ang = t * 0.45 + i * 2.1;
          const r = 6.5 + i * 1.5;
          hawk.position.set(
            Math.cos(ang) * r,
            7.8 + 0.45 * Math.sin(t * 1.3 + i),
            -11 + Math.sin(ang) * r * 0.6
          );
          hawk.rotation.y = -ang;
          hawk.rotation.z = 0.24 * Math.sin(t * 2.2 + i);
        },
      });
    });

    // 20–21: Two depot pennant banners on the platform posts
    const bannerGeo = new THREE.BoxGeometry(0.55, 0.22, 0.04);
    [-4.3, -2.0].forEach((bx, i) => {
      const pivot = new THREE.Group();
      pivot.position.set(bx, 1.9, 2.5);
      const bMesh = new THREE.Mesh(bannerGeo, i === 0 ? mRedSignal : mCrate);
      bMesh.position.x = 0.28;
      pivot.add(bMesh);
      livingGroup.add(pivot);
      living.push({
        id: `station-pennant-${i}`,
        update: (t) => {
          pivot.rotation.y = 0.28 * Math.sin(t * 3.1 + i * 1.8);
          pivot.rotation.z = 0.07 * Math.cos(t * 2.4 + i);
        },
      });
    });

    const layers: LayerFlags = {
      sky: true,
      sea: true,
      ship: true,
      chars: true,
      ink: true,
    };

    const applyVisibility = () => {
      lights.setSkyVisible(layers.sky);
      worldGroup.visible = layers.ship;
      horizonGroup.visible = layers.ship;
      livingGroup.visible = layers.ship;
      chars.visible = layers.chars;

      if (layers.ship) {
        worldGroup.traverse((o) => {
          if (o.userData?.isInk === true) o.visible = layers.ink;
        });
      }
      if (layers.chars) {
        chars.traverse((o) => {
          if (o.userData?.isInk === true) o.visible = layers.ink;
        });
      }
    };

    return {
      id: 'canyon-railway',
      root,
      stage: root,
      chars,
      dScale: CANYON_D_SCALE,
      anchors: CANYON_ANCHORS,
      livingCount: living.length,
      load: () => lights.load(),
      update: (F, cam, hour) => {
        const useHour = hour === 'dawn' ? 'dawn' : 'afternoon';
        const info = lights.update(cam, useHour);
        const t = F / 30;
        INK.color.set(info.inkColor);

        for (const item of living) {
          item.update(t, info.night);
        }
        applyVisibility();

        return {
          keyDir: [info.sunDir.x, info.sunDir.y, info.sunDir.z],
          shadow: info.shadow,
          shadowStrength: info.shadowStrength,
          shadowLength: info.shadowLength,
          site: {
            color: info.charColor,
            ambient: info.charAmbient,
            lamps: [],
          },
        };
      },
      siteLight: (charsGroup, info) => {
        applySiteLight(charsGroup, info.site);
      },
      setLayers: (next) => {
        Object.assign(layers, next);
        applyVisibility();
      },
      setShadow: (res) => {
        lights.setShadow(res);
      },
      dispose: () => {
        lights.dispose();
      },
    };
  },
};
