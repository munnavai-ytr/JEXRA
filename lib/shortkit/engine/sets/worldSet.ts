import * as THREE from 'three';
import { applySiteLight, type Lamp } from '../../kit/character/paint';
import { INK } from '../../kit/ink';
import {
  buildWorldGroup,
  checkWorld,
  expandWorld,
  type WorldDef,
  type WorldWeather,
} from '../../library/worlds';
import { resolveLighting } from '../../library/worlds/lighting';
import type { CamFrame, LayerFlags, V3 } from '../types';
import { mountSetLights, type SetSkyPreset } from './setLights';
import type { SetAnchor, SetDef, SetHour, SetStillCam } from './types';

export const WORLD_D_SCALE = 0.5;

export interface WorldCameraBox {
  min: V3;
  max: V3;
}

export function clampPosToBox(p: V3, box: WorldCameraBox): V3 {
  return [
    Math.max(box.min[0], Math.min(box.max[0], p[0])),
    Math.max(box.min[1], Math.min(box.max[1], p[1])),
    Math.max(box.min[2], Math.min(box.max[2], p[2])),
  ];
}

function isIndoorWorld(def: WorldDef): boolean {
  return def.lighting?.base === 'indoor' || def.camera?.inside === true;
}

function validCameraBoxOverride(def: WorldDef): WorldCameraBox | null {
  const b = def.camera?.box;
  if (!b) return null;
  if (b.x[0] >= b.x[1] || b.y[0] >= b.y[1] || b.z[0] >= b.z[1]) return null;
  const pad = 10;
  if (b.x[0] < def.bounds.x[0] - pad || b.x[1] > def.bounds.x[1] + pad) return null;
  if (b.z[0] < def.bounds.z[0] - pad || b.z[1] > def.bounds.z[1] + pad) return null;
  if (b.y[0] < -0.3 || b.y[1] > 40) return null;
  return {
    min: [b.x[0], b.y[0], b.z[0]],
    max: [b.x[1], b.y[1], b.z[1]],
  };
}

export function worldCameraBox(def: WorldDef): WorldCameraBox {
  const override = validCameraBoxOverride(def);
  if (override) return override;

  const expanded = expandWorld(def);
  let tallestSolid = 0;
  let tallestWall = 0;
  for (const s of expanded.solids) {
    if (Number.isFinite(s.max[1]) && s.max[1] > tallestSolid) {
      tallestSolid = s.max[1];
    }
    if (
      Number.isFinite(s.max[1]) &&
      Number.isFinite(s.min[1]) &&
      s.max[1] - s.min[1] >= 1.8 &&
      s.max[1] > tallestWall
    ) {
      tallestWall = s.max[1];
    }
  }

  if (isIndoorWorld(def)) {
    const cx = (def.bounds.x[0] + def.bounds.x[1]) * 0.5;
    const cz = (def.bounds.z[0] + def.bounds.z[1]) * 0.5;
    let minX = def.bounds.x[0] + 0.3;
    let maxX = def.bounds.x[1] - 0.3;
    let minZ = def.bounds.z[0] + 0.3;
    let maxZ = def.bounds.z[1] - 0.3;
    if (minX >= maxX) {
      minX = cx - 0.1;
      maxX = cx + 0.1;
    }
    if (minZ >= maxZ) {
      minZ = cz - 0.1;
      maxZ = cz + 0.1;
    }
    const wallHeight = tallestWall > 0 ? tallestWall : tallestSolid > 0 ? tallestSolid : 3.0;
    const maxY = Math.max(2.0, wallHeight - 0.25);
    return {
      min: [minX, 1.0, minZ],
      max: [maxX, maxY, maxZ],
    };
  }

  return {
    min: [def.bounds.x[0] - 1.5, 0.9, def.bounds.z[0] - 1.5],
    max: [def.bounds.x[1] + 1.5, Math.max(3, tallestSolid + 1), def.bounds.z[1] + 1.5],
  };
}

export function worldCameraLimitsFromDef(def: WorldDef): {
  x: readonly [number, number];
  y: readonly [number, number];
  z: readonly [number, number];
  minDist: number;
  maxDist: number;
} {
  const box = worldCameraBox(def);
  const indoor = isIndoorWorld(def);
  const spanX = def.bounds.x[1] - def.bounds.x[0];
  const spanZ = def.bounds.z[1] - def.bounds.z[0];
  const diag = Math.hypot(spanX, spanZ);
  return {
    x: [box.min[0], box.max[0]],
    y: [box.min[1], box.max[1]],
    z: [box.min[2], box.max[2]],
    minDist: indoor ? 1.2 : 2.0,
    maxDist: indoor ? Math.min(7.5, 0.9 * diag) : 7.5,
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
  const buildPresetsForWeather = (weather?: WorldWeather): Partial<Record<SetHour, SetSkyPreset>> => {
    const map: Partial<Record<SetHour, SetSkyPreset>> = {};
    for (const h of hours) {
      map[h] = resolveLighting(cleanDef, h, weather);
    }
    return map;
  };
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
      let activeWeather: WorldWeather | undefined = cleanDef.lighting?.weather;
      const presets = buildPresetsForWeather(activeWeather);
      const lights = mountSetLights(
        scene,
        gl,
        presets,
        defaultHour,
        opts?.shadow ?? 2048
      );
      if (isIndoor) {
        lights.setHdrVisible?.(false);
      }

      const root = new THREE.Group();
      root.userData.setWeather = (next: WorldWeather | null) => {
        activeWeather = next ?? cleanDef.lighting?.weather;
        lights.setPresets?.(buildPresetsForWeather(activeWeather));
      };
      const chars = new THREE.Group();
      chars.scale.setScalar(WORLD_D_SCALE);

      const expanded = expandWorld(cleanDef);
      const built = buildWorldGroup(expanded, cleanDef, defaultHour);
      root.add(built.group, chars);
      scene.add(root);

      const layers: LayerFlags = {
        sky: true,
        sea: true,
        ship: true,
        chars: true,
        ink: true,
      };

      const applyVisibility = () => {
        lights.setSkyVisible(layers.sky);
        lights.setHdrVisible?.(!isIndoor && layers.sky);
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
        update: (F, cam, hour) => {
          const useHour: SetHour = hours.includes(hour) ? hour : hours[0];
          const info = lights.update(cam, useHour);
          INK.color.set(info.inkColor);

          if (isIndoor) {
            lights.setHdrVisible?.(false);
          }

          built.updateHour(info.night);
          built.updateTime(F / 30);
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
