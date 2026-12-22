import * as THREE from 'three';
import {
  palette,
  mountLight,
  paintedSky,
  skyBlend,
  type SkyBlend,
} from '../../kit/light';
import { skyRes } from '../../examples/pirate_ship/world';
import { shadowRes } from '../../examples/pirate_ship/lights';
import type { ShadowRes, V3 } from '../types';
import type { SetHour } from './types';

export interface SetSkyPreset {
  hdr: string;
  sun: V3;
  sunStrength: number;
  sunColor: string;
  sunSoft: number;
  skyFill: number;
  skyCol: string;
  groundCol: string;
  env: number;
  bg: number;
  skyTint: string;
  fog: [number, number];
  fogColor: string;
  paintedTop: string;
  paintedHor: string;
  paintedHalo: number;
  charShadow: string;
  charShadowStrength: number;
  charShadowLength: number;
  charLitColor: string;
  charAmbient: string;
  inkColor: string;
}

const staticSky = (p: string) =>
  '/' + (skyRes.v === '1k' ? p.replace('_2k.hdr', '_1k.hdr') : p);

export interface MountedSetLights {
  update: (
    cam: THREE.PerspectiveCamera,
    hour: SetHour
  ) => {
    sunDir: THREE.Vector3;
    shadow: string;
    shadowStrength: number;
    shadowLength: number;
    charColor: string;
    charAmbient: string;
    inkColor: string;
    night: number;
  };
  load: () => Promise<{ skyOk: boolean }>;
  setSkyVisible: (visible: boolean) => void;
  setHdrVisible?: (visible: boolean) => void;
  setPresets?: (next: Partial<Record<SetHour, SetSkyPreset>>) => void;
  setShadow: (res: ShadowRes) => void;
  dispose: () => void;
}

export function mountSetLights(
  scene: THREE.Scene,
  gl: THREE.WebGLRenderer,
  presets: Partial<Record<SetHour, SetSkyPreset>>,
  defaultHour: SetHour,
  shadowOpt: ShadowRes = 2048
): MountedSetLights {
  const availableHours = Object.keys(presets) as SetHour[];
  const A0 = presets[defaultHour] ?? presets[availableHours[0]]!;
  const pal = palette('#f3f6fa', '#56657a', '#c62828');
  pal.skyTop = new THREE.Color(A0.paintedTop);
  pal.horizon = new THREE.Color(A0.paintedHor);

  shadowRes.v = shadowOpt;
  const light = mountLight(scene, gl, pal, {
    sun: A0.sun,
    strength: A0.sunStrength,
    fill: A0.skyFill,
    map: shadowOpt || 1024,
    warm: A0.sunColor,
    soft: A0.sunSoft,
    skyCol: A0.skyCol,
    groundCol: A0.groundCol,
  });
  if (shadowOpt === 0) {
    gl.shadowMap.enabled = false;
    light.sun.castShadow = false;
  }

  scene.fog = new THREE.Fog(new THREE.Color(A0.fogColor), A0.fog[0], A0.fog[1]);

  const paintMesh = paintedSky(scene, pal, light.sunDir, { halo: A0.paintedHalo });
  paintMesh.renderOrder = -9;
  const pm = paintMesh.material as THREE.ShaderMaterial;
  pm.transparent = true;
  pm.fragmentShader = pm.fragmentShader
    .replace('gl_FragColor = vec4(c, 1.0); }', 'gl_FragColor = vec4(c, uPaint); }')
    .replace('uniform float uK;', 'uniform float uK; uniform float uPaint;');
  pm.uniforms.uPaint = { value: 0.72 };
  pm.needsUpdate = true;

  let sky: SkyBlend | null = null;
  let skyVisible = true;
  let hdrVisible = true;
  let currentPresets: Partial<Record<SetHour, SetSkyPreset>> = { ...presets };
  const sunVec = new THREE.Vector3();

  const load = async () => {
    try {
      const urls = availableHours.map((h) => staticSky(currentPresets[h]!.hdr));
      sky = await skyBlend(scene, gl, urls, { envCap: 3 });
      sky.dome.visible = skyVisible && hdrVisible;
      return { skyOk: true };
    } catch (err) {
      console.error('[shortkit/setLights] HDRI load failed, using painted sky:', err);
      return { skyOk: false };
    }
  };

  const setSkyVisible = (visible: boolean) => {
    skyVisible = visible;
    if (sky?.dome) sky.dome.visible = visible && hdrVisible;
    paintMesh.visible = visible;
  };

  const setHdrVisible = (visible: boolean) => {
    hdrVisible = visible;
    if (sky?.dome) sky.dome.visible = skyVisible && hdrVisible;
  };

  const setPresets = (next: Partial<Record<SetHour, SetSkyPreset>>) => {
    currentPresets = { ...next };
  };

  const setShadow = (res: ShadowRes) => {
    shadowRes.v = res;
    if (res === 0) {
      gl.shadowMap.enabled = false;
      light.sun.castShadow = false;
    } else {
      gl.shadowMap.enabled = true;
      light.sun.castShadow = true;
      if (light.sun.shadow.mapSize.x !== res || light.sun.shadow.mapSize.y !== res) {
        light.sun.shadow.mapSize.set(res, res);
        if (light.sun.shadow.map) {
          light.sun.shadow.map.dispose();
          light.sun.shadow.map = null;
        }
      }
      gl.shadowMap.needsUpdate = true;
    }
  };

  const update = (cam: THREE.PerspectiveCamera, hour: SetHour) => {
    const p = currentPresets[hour] ?? A0;
    sunVec.set(p.sun[0], p.sun[1], p.sun[2]).normalize();
    light.move(sunVec);
    light.sun.color.set(p.sunColor);
    light.sun.intensity = p.sunStrength;
    light.sky.color.set(p.skyCol);
    light.sky.groundColor.set(p.groundCol);
    light.sky.intensity = p.skyFill;

    scene.environmentIntensity = p.env;
    const f = scene.fog as THREE.Fog;
    f.color.set(p.fogColor);
    f.near = p.fog[0];
    f.far = p.fog[1];

    pal.skyTop.set(p.paintedTop);
    pal.horizon.set(p.paintedHor);
    pm.uniforms.uK.value = p.paintedHalo;
    pm.uniforms.uPaint.value = hour === 'night' ? 0.85 : 0.65;
    paintMesh.visible = skyVisible;

    if (sky) {
      const side = {
        url: staticSky(p.hdr),
        sunDir: sunVec,
        bg: p.bg,
        tint: new THREE.Color(p.skyTint),
      };
      sky.set(side, side, 0);
      sky.dome.visible = skyVisible && hdrVisible;
    }

    scene.userData.camera = cam;
    light.fit(cam, 38, 16);

    return {
      sunDir: sunVec,
      shadow: p.charShadow,
      shadowStrength: p.charShadowStrength,
      shadowLength: p.charShadowLength,
      charColor: p.charLitColor,
      charAmbient: p.charAmbient,
      inkColor: p.inkColor,
      night: hour === 'night' ? 1 : 0,
    };
  };

  const dispose = () => {
    light.sun.shadow.map?.dispose();
    if (sky?.env) sky.env.dispose();
  };

  return { update, load, setSkyVisible, setHdrVisible, setPresets, setShadow, dispose };
}
