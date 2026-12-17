import * as THREE from 'three';
import { Builder } from '../../kit/builder';
import { inkOutline, INK } from '../../kit/ink';
import { paintedMetal, paintedStone, paintedWood, flatPaint } from '../../kit/painted_wood';
import { applySiteLight, type Lamp } from '../../kit/character/paint';
import { mountSetLights, type SetSkyPreset } from './setLights';
import type { CamFrame, LayerFlags } from '../types';
import type { SetAnchor, SetDef, SetLivingNode, SetStillCam } from './types';

export const TOWN_D_SCALE = 0.5;

export const TOWN_ANCHORS: Record<string, SetAnchor> = {
  alleyStart: {
    id: 'alleyStart',
    label: 'Alley entrance',
    pos: [-4.4, 0, -0.5],
    face: 1.35,
    ground: 0,
  },
  shopLeft: {
    id: 'shopLeft',
    label: 'Bakery stoop',
    pos: [-1.7, 0, -1.75],
    face: 0.25,
    ground: 0,
  },
  center: {
    id: 'center',
    label: 'Cobble center',
    pos: [0.15, 0, 0.2],
    face: 0.2,
    ground: 0,
  },
  cafeTable: {
    id: 'cafeTable',
    label: 'Awning corner',
    pos: [-0.15, 0, -1.5],
    face: 0.1,
    ground: 0,
  },
  bench: {
    id: 'bench',
    label: 'Lantern bench',
    pos: [2.25, 0, -1.55],
    face: -0.4,
    ground: 0,
  },
  crate: {
    id: 'crate',
    label: 'Market crates',
    pos: [1.35, 0, 1.55],
    face: -2.4,
    ground: 0,
  },
  crosswalk: {
    id: 'crosswalk',
    label: 'Down street',
    pos: [4.3, 0, 0.3],
    face: -1.3,
    ground: 0,
  },
};

export const TOWN_STILL_CAMS: SetStillCam[] = [
  {
    id: 'wide',
    label: 'Street wide',
    cam: { pos: [-5.8, 2.35, 3.3], target: [1.2, 1.15, -0.8], fov: 50, roll: 0 },
  },
  {
    id: 'mid',
    label: 'Market mid',
    cam: { pos: [3.2, 1.7, 3.45], target: [-0.4, 1.0, -0.5], fov: 46, roll: 0 },
  },
  {
    id: 'close',
    label: 'Lantern close',
    cam: { pos: [1.8, 1.25, 2.15], target: [0.0, 0.95, -0.7], fov: 42, roll: 0 },
  },
];

const TOWN_PRESETS: Partial<Record<'afternoon' | 'night', SetSkyPreset>> = {
  afternoon: {
    hdr: 'sky/kloppenheim_06_puresky_2k.hdr',
    sun: [0.58, 0.68, -0.44],
    sunStrength: 3.4,
    sunColor: '#fff0d4',
    sunSoft: 1.5,
    skyFill: 1.4,
    skyCol: '#d6e5ff',
    groundCol: '#f2d9be',
    env: 0.28,
    bg: 1.0,
    skyTint: '#ffffff',
    fog: [32, 220],
    fogColor: '#d9e7f3',
    paintedTop: '#3c8be2',
    paintedHor: '#ffe5c6',
    paintedHalo: 0.85,
    charShadow: '#2c386e',
    charShadowStrength: 0.5,
    charShadowLength: 1.35,
    charLitColor: '#fff1e2',
    charAmbient: '#b6c4e4',
    inkColor: '#2a1812',
  },
  night: {
    hdr: 'sky/rogland_moonlit_night_2k.hdr',
    sun: [-0.62, 0.48, -0.62],
    sunStrength: 1.1,
    sunColor: '#8ea8ff',
    sunSoft: 2.2,
    skyFill: 0.95,
    skyCol: '#4268d8',
    groundCol: '#243476',
    env: 0.24,
    bg: 0.55,
    skyTint: '#cad8ff',
    fog: [24, 160],
    fogColor: '#274082',
    paintedTop: '#16276d',
    paintedHor: '#446cc4',
    paintedHalo: 0,
    charShadow: '#0a1024',
    charShadowStrength: 0.55,
    charShadowLength: 1.1,
    charLitColor: '#c4d2fa',
    charAmbient: '#6e80bc',
    inkColor: '#090e22',
  },
};

export const townStreetSet: SetDef = {
  id: 'town-street',
  name: 'Town Street',
  hours: ['afternoon', 'night'],
  dScale: TOWN_D_SCALE,
  anchors: TOWN_ANCHORS,
  stillCams: TOWN_STILL_CAMS,
  defaultCam: (F: number): CamFrame => {
    const k = Math.min(1, Math.max(0, F / 299));
    return {
      pos: [3.6 - 1.2 * k, 1.75 - 0.2 * k, 3.6 - 0.45 * Math.sin(Math.PI * k)],
      target: [-0.2 + 0.4 * k, 1.0, -0.5],
      fov: 48 - 4 * k,
      roll: 0,
    };
  },
  mount(scene, gl, opts) {
    const lights = mountSetLights(
      scene,
      gl,
      TOWN_PRESETS,
      'afternoon',
      opts?.shadow ?? 2048
    );

    const root = new THREE.Group();
    const worldGroup = new THREE.Group();
    const horizonGroup = new THREE.Group();
    const livingGroup = new THREE.Group();
    const chars = new THREE.Group();
    chars.scale.setScalar(TOWN_D_SCALE);

    root.add(worldGroup, horizonGroup, livingGroup, chars);
    scene.add(root);

    // Materials (small crisp palette keeps draw calls minimal)
    const mCobble = paintedStone({ base: '#9b9694', metres: 3.5, cracks: 10, seed: 11, rough: 0.92 });
    const mCurb = paintedStone({ base: '#c7bcaa', metres: 4, cracks: 6, seed: 19, rough: 0.85 });
    const mCreamWall = flatPaint('#f4e6cf', 0.78);
    const mOchreWall = flatPaint('#e7be7b', 0.78);
    const mTerracottaWall = flatPaint('#db8262', 0.78);
    const mSageWall = flatPaint('#8fb49a', 0.78);
    const mRoofTile = paintedWood({ base: '#b94c38', metres: 2.2, width: 0.24, len: 0.9, nails: false, grain: 0.4, seed: 5 });
    const mSlateRoof = paintedWood({ base: '#465770', metres: 2.2, width: 0.24, len: 0.9, nails: false, grain: 0.4, seed: 8 });
    const mTimber = paintedWood({ base: '#784b2a', metres: 2, width: 0.2, len: 0, nails: false, grain: 0.7, seed: 13 });
    const mCrateWood = paintedWood({ base: '#c58f4e', metres: 1.4, width: 0.14, len: 0, nails: false, grain: 0.8, seed: 21 });
    const mIron = paintedMetal('#373d48', { rough: 0.45, metal: 0.35 });
    const mPlanterGreen = flatPaint('#4e8b48', 0.78);
    const mWindowWarm = new THREE.MeshStandardMaterial({
      color: '#ffdf9a',
      emissive: new THREE.Color('#ff9d3b'),
      emissiveIntensity: 0.05,
      roughness: 0.5,
    });

    const B = new Builder();

    // Street roadbed + raised sidewalks along both sides
    B.box(34, 0.2, 6.2, mCobble, 0, -0.1, 0.2, 0.01);
    B.box(34, 0.16, 3.6, mCurb, 0, -0.02, -4.5, 0.03);
    B.box(34, 0.16, 3.4, mCurb, 0, -0.02, 4.6, 0.03);

    // Cobble accent stepping stones along the center lane
    for (let i = -8; i <= 8; i += 2) {
      B.box(0.85, 0.025, 0.55, mCurb, i * 1.15, 0.004, ((i % 3) - 1) * 0.45, 0.008);
    }

    // North-side cottages & shopfronts (z = -4.2..-7.6, facing +z toward the camera)
    const buildings = [
      { x: -6.8, w: 4.4, h: 4.6, d: 3.6, wall: mOchreWall, roof: mRoofTile, z: -5.4 },
      { x: -2.1, w: 4.6, h: 5.2, d: 3.8, wall: mCreamWall, roof: mSlateRoof, z: -5.5 },
      { x: 2.6, w: 4.4, h: 4.8, d: 3.6, wall: mTerracottaWall, roof: mRoofTile, z: -5.3 },
      { x: 7.4, w: 4.8, h: 5.0, d: 3.8, wall: mSageWall, roof: mSlateRoof, z: -5.5 },
    ];

    for (let idx = 0; idx < buildings.length; idx++) {
      const b = buildings[idx];
      // Main volume
      B.box(b.w, b.h, b.d, b.wall, b.x, b.h / 2 + 0.05, b.z, 0.04);
      // Timber beams
      B.box(b.w + 0.14, 0.16, b.d + 0.14, mTimber, b.x, b.h * 0.52, b.z, 0.02);
      B.box(b.w + 0.12, 0.18, b.d + 0.12, mTimber, b.x, 0.16, b.z, 0.02);
      for (const sx of [-b.w / 2 + 0.14, 0, b.w / 2 - 0.14]) {
        B.box(0.14, b.h, 0.12, mTimber, b.x + sx, b.h / 2 + 0.05, b.z + b.d / 2 + 0.02, 0.01);
      }
      // Gable pitched roof (two angled slabs) + ridge
      B.box(b.w + 0.5, 0.22, b.d * 0.72, b.roof, b.x, b.h + 0.72, b.z - b.d * 0.24, 0.03, [0.48, 0, 0]);
      B.box(b.w + 0.5, 0.22, b.d * 0.72, b.roof, b.x, b.h + 0.72, b.z + b.d * 0.24, 0.03, [-0.48, 0, 0]);
      B.box(b.w + 0.55, 0.2, 0.24, mTimber, b.x, b.h + 1.32, b.z, 0.02);
      // Brick chimney
      B.box(0.55, 1.4, 0.55, mTerracottaWall, b.x + b.w * 0.22, b.h + 1.3, b.z - 0.3, 0.03);
      // Doors + warm lit upper windows
      const frontZ = b.z + b.d / 2 + 0.04;
      B.box(1.05, 2.05, 0.12, mTimber, b.x - b.w * 0.2, 1.08, frontZ, 0.02);
      B.box(1.2, 0.95, 0.12, mWindowWarm, b.x + b.w * 0.2, 1.35, frontZ, 0.01);
      B.box(0.9, 0.95, 0.12, mWindowWarm, b.x - b.w * 0.22, b.h * 0.74, frontZ, 0.01);
      B.box(0.9, 0.95, 0.12, mWindowWarm, b.x + b.w * 0.22, b.h * 0.74, frontZ, 0.01);
      // Side awning support poles
      B.cyl(0.045, 2.4, mTimber, b.x - b.w * 0.34, 1.2, frontZ + 0.95, [0, 0, 0], 8);
      B.cyl(0.045, 2.4, mTimber, b.x + b.w * 0.34, 1.2, frontZ + 0.95, [0, 0, 0], 8);
      // Window sill flower boxes
      B.box(1.15, 0.22, 0.28, mCrateWood, b.x + b.w * 0.2, 0.78, frontZ + 0.14, 0.02);
    }

    // South-side low garden walls & market stall corner (keeps camera sightlines open)
    for (const wx of [-5.5, 0.5, 5.8]) {
      B.box(3.8, 0.95, 0.4, mCreamWall, wx, 0.5, 5.2, 0.03);
      B.box(4.0, 0.14, 0.52, mCurb, wx, 1.02, 5.2, 0.02);
    }

    // Foreground cafe bench + wooden market crates & planters (for depth & framing)
    B.box(1.6, 0.1, 0.48, mCrateWood, 2.25, 0.46, -2.55, 0.02);
    B.box(1.6, 0.36, 0.08, mTimber, 2.25, 0.76, -2.76, 0.02);
    B.box(0.12, 0.46, 0.42, mIron, 1.6, 0.23, -2.55, 0.01);
    B.box(0.12, 0.46, 0.42, mIron, 2.9, 0.23, -2.55, 0.01);

    // Crates at foreground-right anchor `crate`
    B.box(0.68, 0.68, 0.68, mCrateWood, 2.1, 0.34, 2.5, 0.025, [0, 0.22, 0]);
    B.box(0.54, 0.54, 0.54, mCrateWood, 2.75, 0.27, 2.65, 0.025, [0, -0.35, 0]);
    B.box(0.44, 0.44, 0.44, mCrateWood, 2.22, 0.9, 2.48, 0.02, [0, 0.55, 0]);

    // Fixed iron lantern posts (4 along street)
    const lampPosts: [number, number][] = [
      [-4.6, -2.85],
      [-0.2, -2.85],
      [3.9, -2.85],
      [1.2, 3.1],
    ];
    for (const [lx, lz] of lampPosts) {
      B.cyl(0.06, 3.0, mIron, lx, 1.5, lz, [0, 0, 0], 10, 0.045);
      B.box(0.48, 0.06, 0.06, mIron, lx, 2.95, lz + (lz < 0 ? 0.2 : -0.2), 0.01);
    }

    // Planter pots (3 along street)
    const shrubSpots: [number, number][] = [
      [-3.7, -2.9],
      [1.05, -2.9],
      [-2.8, 3.0],
    ];
    for (const [px, pz] of shrubSpots) {
      B.cyl(0.28, 0.42, mTerracottaWall, px, 0.22, pz, [0, 0, 0], 10, 0.33);
    }

    const staticWorld = B.done(true);
    worldGroup.add(staticWorld);
    inkOutline(worldGroup, { width: 0.018, min: 1.4, max: 4.5 });

    // Horizon backdrop (distant stylized rooftops & hills closing the street)
    const BH = new Builder();
    const mHill = flatPaint('#6f93b0', 0.95);
    const mFarRoof = flatPaint('#556b88', 0.9);
    BH.box(68, 9, 4, mHill, 0, 4.2, -26, 0.2);
    for (let i = -5; i <= 5; i++) {
      BH.box(4.8, 4.5 + ((i * 7) & 3) * 1.1, 3.2, mFarRoof, i * 5.2, 2.2, -19, 0.1);
    }
    const farBuilt = BH.done(false);
    horizonGroup.add(farBuilt);

    // ---------- LIVING THINGS (>= 15 pure-F animated items) ----------
    const living: SetLivingNode[] = [];

    // 1–4: Swinging hanging lanterns with night flame + PointLights on the 2 central ones
    const lanternGlassMats: THREE.MeshStandardMaterial[] = [];
    const lanternLights: THREE.PointLight[] = [];
    const lanternCoords: [number, number, number][] = [];
    const lanternGeoCap = new THREE.ConeGeometry(0.14, 0.12, 6);
    const lanternGeoBody = new THREE.CylinderGeometry(0.09, 0.075, 0.22, 6);

    lampPosts.forEach(([lx, lz], i) => {
      const zOff = lz < 0 ? 0.38 : -0.38;
      const pivot = new THREE.Group();
      pivot.position.set(lx, 2.92, lz + zOff);
      const cap = new THREE.Mesh(lanternGeoCap, mIron);
      cap.position.y = -0.09;
      const glassMat = new THREE.MeshStandardMaterial({
        color: '#ffe29c',
        emissive: new THREE.Color('#ff9d2e'),
        emissiveIntensity: 0.15,
        roughness: 0.4,
      });
      lanternGlassMats.push(glassMat);
      const glass = new THREE.Mesh(lanternGeoBody, glassMat);
      glass.position.y = -0.24;
      pivot.add(cap, glass);

      if (i === 1 || i === 2) {
        const pl = new THREE.PointLight('#ffb156', 0, 7, 1.8);
        pl.position.y = -0.26;
        pivot.add(pl);
        lanternLights.push(pl);
        lanternCoords.push([lx, 2.66, lz + zOff]);
      }

      livingGroup.add(pivot);
      living.push({
        id: `lantern-${i}`,
        update: (t, night) => {
          pivot.rotation.z = 0.07 * Math.sin(t * 1.45 + i * 1.3);
          pivot.rotation.x = 0.03 * Math.cos(t * 1.1 + i * 0.9);
          glassMat.emissiveIntensity = 0.1 + 2.4 * night;
        },
      });
    });

    // 5–8: Four striped fabric shop awnings breathing in the breeze
    const awningColors = ['#d84339', '#2b7a78', '#d99326', '#3d5a99'];
    const awningGeo = new THREE.BoxGeometry(2.6, 0.08, 1.15);
    buildings.forEach((b, i) => {
      const mat = flatPaint(awningColors[i], 0.85);
      const mesh = new THREE.Mesh(awningGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(b.x, 2.42, b.z + b.d / 2 + 0.56);
      mesh.rotation.x = 0.34;
      livingGroup.add(mesh);
      living.push({
        id: `awning-${i}`,
        update: (t) => {
          mesh.rotation.x = 0.34 + 0.035 * Math.sin(t * 2.1 + i * 1.1);
        },
      });
    });

    // 9–13: Five overhead street pennant flags fluttering along a wire across z
    const flagCols = ['#e64538', '#f2bd34', '#2e7fc9', '#49a66d', '#e86f34'];
    const flagGeo = new THREE.ConeGeometry(0.16, 0.38, 4);
    flagGeo.rotateX(Math.PI);
    for (let i = 0; i < 5; i++) {
      const fx = -3.4 + i * 1.7;
      const pivot = new THREE.Group();
      pivot.position.set(fx, 4.05 - 0.14 * Math.sin((i / 4) * Math.PI), 0.1);
      const mesh = new THREE.Mesh(flagGeo, flatPaint(flagCols[i], 0.8));
      mesh.position.y = -0.19;
      mesh.castShadow = true;
      pivot.add(mesh);
      livingGroup.add(pivot);
      living.push({
        id: `pennant-${i}`,
        update: (t) => {
          pivot.rotation.x = 0.22 * Math.sin(t * 3.4 - i * 0.7) + 0.12;
          pivot.rotation.z = 0.1 * Math.cos(t * 2.7 + i * 0.9);
        },
      });
    }

    // 14–15: Two hanging wooden shop signs gently rocking
    const signGeo = new THREE.BoxGeometry(0.7, 0.45, 0.06);
    const signColors = ['#f6d465', '#e46a4b'];
    [-2.4, 2.3].forEach((sx, i) => {
      const pivot = new THREE.Group();
      pivot.position.set(sx, 2.95, -3.15);
      const sign = new THREE.Mesh(signGeo, flatPaint(signColors[i], 0.72));
      sign.position.y = -0.25;
      sign.castShadow = true;
      pivot.add(sign);
      livingGroup.add(pivot);
      living.push({
        id: `sign-${i}`,
        update: (t) => {
          pivot.rotation.z = 0.08 * Math.sin(t * 1.7 + i * 2.1);
        },
      });
    });

    // 16–18: Three potted street shrubs swaying in wind
    const leafGeo = new THREE.DodecahedronGeometry(0.36, 0);
    shrubSpots.forEach(([px, pz], i) => {
      const pivot = new THREE.Group();
      pivot.position.set(px, 0.44, pz);
      const bush = new THREE.Mesh(leafGeo, mPlanterGreen);
      bush.position.y = 0.22;
      bush.scale.set(1.05, 1.25, 1.05);
      bush.castShadow = true;
      bush.receiveShadow = true;
      pivot.add(bush);
      livingGroup.add(pivot);
      living.push({
        id: `shrub-${i}`,
        update: (t) => {
          pivot.rotation.z = 0.06 * Math.sin(t * 2.1 + i * 1.5);
          pivot.rotation.x = 0.04 * Math.cos(t * 1.6 + i);
        },
      });
    });

    // 19–21: Three stylized rising chimney smoke puffs (cyclical pure function of t)
    const puffGeo = new THREE.SphereGeometry(0.24, 10, 8);
    const puffMat = flatPaint('#f4f2ee', 0.95);
    [0, 1, 2].forEach((i) => {
      const puff = new THREE.Mesh(puffGeo, puffMat);
      livingGroup.add(puff);
      living.push({
        id: `chimney-puff-${i}`,
        update: (t) => {
          const cycle = ((t * 0.22 + i / 3) % 1 + 1) % 1;
          puff.position.set(
            -1.1 + cycle * 0.9 + 0.12 * Math.sin(cycle * 6),
            6.55 + cycle * 2.4,
            -5.8 - cycle * 0.4
          );
          const sc = 0.45 + 0.9 * Math.sin(Math.PI * cycle);
          puff.scale.setScalar(Math.max(0.05, sc));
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

    const tmpLampPos = new THREE.Vector3();

    return {
      id: 'town-street',
      root,
      stage: root,
      chars,
      dScale: TOWN_D_SCALE,
      anchors: TOWN_ANCHORS,
      livingCount: living.length,
      load: () => lights.load(),
      update: (F, cam, hour) => {
        const useHour = hour === 'night' ? 'night' : 'afternoon';
        const info = lights.update(cam, useHour);
        const t = F / 30;
        INK.color.set(info.inkColor);

        mWindowWarm.emissiveIntensity = 0.08 + 1.65 * info.night;
        for (const pl of lanternLights) {
          pl.intensity = 1.45 * info.night;
        }
        for (const item of living) {
          item.update(t, info.night);
        }
        applyVisibility();

        const lamps: Lamp[] =
          info.night > 0.05
            ? lanternCoords.map(([lx, ly, lz]) => {
                tmpLampPos.set(lx, ly, lz);
                chars.worldToLocal(tmpLampPos);
                return {
                  pos: [tmpLampPos.x, tmpLampPos.y, tmpLampPos.z],
                  color: '#ffb156',
                  strength: 1.2 * info.night,
                  reach: 5.5 / TOWN_D_SCALE,
                };
              })
            : [];

        return {
          keyDir: [info.sunDir.x, info.sunDir.y, info.sunDir.z],
          shadow: info.shadow,
          shadowStrength: info.shadowStrength,
          shadowLength: info.shadowLength,
          site: {
            color: info.charColor,
            ambient: info.charAmbient,
            lamps,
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
