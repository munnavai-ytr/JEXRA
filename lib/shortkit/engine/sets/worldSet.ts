import * as THREE from 'three';
import { applySiteLight, type Lamp } from '../../kit/character/paint';
import { INK } from '../../kit/ink';
import {
  buildWorldGroup,
  checkWorld,
  expandWorld,
  type WorldDef,
  type WorldHour,
} from '../../library/worlds';
import type { CamFrame, LayerFlags, V3 } from '../types';
import { mountSetLights, type SetSkyPreset } from './setLights';
import type { SetAnchor, SetDef, SetHour, SetStillCam } from './types';

export const WORLD_D_SCALE = 0.5;

export interface WorldCameraBox {
  min: V3;
  max: V3;
}

const WORLD_HOUR_PRESETS: Record<WorldHour, SetSkyPreset> = {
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

export function clampPosToBox(p: V3, box: WorldCameraBox): V3 {
  return [
    Math.max(box.min[0], Math.min(box.max[0], p[0])),
    Math.max(box.min[1], Math.min(box.max[1], p[1])),
    Math.max(box.min[2], Math.min(box.max[2], p[2])),
  ];
}

export function worldCameraBox(def: WorldDef): WorldCameraBox {
  const expanded = expandWorld(def);
  let tallestSolid = 0;
  for (const s of expanded.solids) {
    if (Number.isFinite(s.max[1]) && s.max[1] > tallestSolid) {
      tallestSolid = s.max[1];
    }
  }
  return {
    min: [def.bounds.x[0] - 1.5, 0.9, def.bounds.z[0] - 1.5],
    max: [def.bounds.x[1] + 1.5, Math.max(3, tallestSolid + 1), def.bounds.z[1] + 1.5],
  };
}

function buildAutoStillCams(def: WorldDef, box: WorldCameraBox): SetStillCam[] {
  const anchors = def.anchors;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const a of anchors) {
    cx += a.pos[0];
    cy += a.pos[1];
    cz += a.pos[2];
  }
  const n = Math.max(1, anchors.length);
  cx /= n;
  cy /= n;
  cz /= n;

  const spanX = def.bounds.x[1] - def.bounds.x[0];
  const spanZ = def.bounds.z[1] - def.bounds.z[0];
  const span = Math.max(spanX, spanZ);
  const a0 = anchors[0]?.pos ?? [0, 0, 0];
  const a1 = anchors[1]?.pos ?? a0;

  const widePos = clampPosToBox(
    [cx + spanX * 0.34, Math.min(box.max[1] - 0.3, Math.max(2.2, span * 0.25)), def.bounds.z[1] - 0.4],
    box
  );
  const midPos = clampPosToBox([a0[0] + 2.2, a0[1] + 1.55, a0[2] + 2.8], box);
  const heroPos = clampPosToBox([a1[0] - 1.8, Math.max(0.95, a1[1] + 0.95), a1[2] + 2.3], box);

  return [
    {
      id: 'wide',
      label: 'Stage wide',
      cam: { pos: widePos, target: [cx, cy + 0.95, cz], fov: 50, roll: 0 },
    },
    {
      id: 'mid',
      label: 'Anchor mid',
      cam: { pos: midPos, target: [a0[0], a0[1] + 0.9, a0[2]], fov: 46, roll: 0 },
    },
    {
      id: 'hero',
      label: 'Low hero',
      cam: { pos: heroPos, target: [a1[0], a1[1] + 1.15, a1[2]], fov: 43, roll: 0 },
    },
  ];
}

export function worldToSetDef(def: WorldDef): SetDef {
  const checked = checkWorld(def);
  const cleanDef = checked.world ?? def;
  const camBox = worldCameraBox(cleanDef);

  const anchors: Record<string, SetAnchor> = {};
  for (const a of cleanDef.anchors) {
    anchors[a.id] = {
      id: a.id,
      label: a.label,
      pos: [...a.pos],
      face: a.face,
      ground: a.pos[1],
    };
  }

  const stillCams: SetStillCam[] =
    cleanDef.stillCams && cleanDef.stillCams.length > 0
      ? cleanDef.stillCams.map((sc) => ({
          id: sc.id,
          label: sc.label,
          cam: {
            pos: clampPosToBox(sc.pos, camBox),
            target: [...sc.target],
            fov: sc.fov,
            roll: 0,
          },
        }))
      : buildAutoStillCams(cleanDef, camBox);

  const firstCam = stillCams[0]!.cam;
  const defaultCam = (F: number): CamFrame => {
    const k = Math.min(1, Math.max(0, F / 299));
    return {
      pos: [
        firstCam.pos[0] + 0.65 * Math.sin(Math.PI * k) - 0.3 * k,
        firstCam.pos[1] - 0.1 * k,
        firstCam.pos[2] - 0.35 * Math.sin(Math.PI * k),
      ],
      target: [...firstCam.target],
      fov: Math.max(24, firstCam.fov - 3 * k),
      roll: 0,
    };
  };

  const hours: SetHour[] = [...cleanDef.hours];
  const presets: Partial<Record<SetHour, SetSkyPreset>> = {};
  for (const h of hours) {
    presets[h] = WORLD_HOUR_PRESETS[h];
  }
  const baseMode = cleanDef.lighting?.base;
  const defaultHour: SetHour =
    baseMode === 'night' && hours.includes('night')
      ? 'night'
      : baseMode === 'dawn' && hours.includes('dawn')
        ? 'dawn'
        : hours[0];
  const isIndoor = baseMode === 'indoor';

  return {
    id: cleanDef.id,
    name: cleanDef.name,
    hours,
    dScale: WORLD_D_SCALE,
    anchors,
    stillCams,
    defaultCam,
    mount(scene, gl, opts) {
      const lights = mountSetLights(
        scene,
        gl,
        presets,
        defaultHour,
        opts?.shadow ?? 2048
      );
      if (isIndoor) {
        lights.setSkyVisible(false);
      }

      const root = new THREE.Group();
      const chars = new THREE.Group();
      chars.scale.setScalar(WORLD_D_SCALE);

      const expanded = expandWorld(cleanDef);
      const built = buildWorldGroup(expanded, cleanDef, defaultHour);
      root.add(built.group, chars);
      scene.add(root);

      const layers: LayerFlags = {
        sky: !isIndoor,
        sea: true,
        ship: true,
        chars: true,
        ink: true,
      };

      const applyVisibility = () => {
        lights.setSkyVisible(!isIndoor && layers.sky);
        built.group.visible = layers.ship;
        chars.visible = layers.chars;
        for (const im of built.inkMeshes) {
          im.visible = layers.ship && layers.ink;
        }
        if (layers.chars) {
          chars.traverse((o) => {
            if (o.userData?.isInk === true) o.visible = layers.ink;
          });
        }
      };

      const tmpLampPos = new THREE.Vector3();

      return {
        id: cleanDef.id,
        root,
        stage: root,
        chars,
        dScale: WORLD_D_SCALE,
        anchors,
        livingCount: 0,
        load: isIndoor ? async () => ({ skyOk: true }) : () => lights.load(),
        update: (_F, cam, hour) => {
          const useHour: SetHour = hours.includes(hour) ? hour : hours[0];
          const info = lights.update(cam, useHour);
          INK.color.set(info.inkColor);

          if (isIndoor) {
            lights.setSkyVisible(false);
            const f = scene.fog as THREE.Fog | null;
            if (f) {
              f.near = 10000;
              f.far = 20000;
            }
            scene.background = new THREE.Color(useHour === 'night' ? '#191b24' : '#d2cbc2');
          }

          built.updateHour(info.night);
          applyVisibility();

          const lamps: Lamp[] = [];
          for (const lp of expanded.lights) {
            if (!lp.active) continue;
            if (lp.nightOnly && info.night <= 0.05) continue;
            tmpLampPos.set(lp.pos[0], lp.pos[1], lp.pos[2]);
            chars.worldToLocal(tmpLampPos);
            lamps.push({
              pos: [tmpLampPos.x, tmpLampPos.y, tmpLampPos.z],
              color: lp.color,
              strength: lp.intensity * (lp.nightOnly ? info.night : 1) * 0.65,
              reach: lp.reach / WORLD_D_SCALE,
            });
          }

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
          if (isIndoor) layers.sky = false;
          applyVisibility();
        },
        setShadow: (res) => {
          lights.setShadow(res);
        },
        dispose: () => {
          built.dispose();
          lights.dispose();
        },
      };
    },
  };
}
