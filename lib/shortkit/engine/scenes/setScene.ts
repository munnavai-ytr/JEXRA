import * as THREE from 'three';
import {
  buildCharacter,
  disposeCharacter,
  type Env,
  type Style3,
} from '../../kit/character/build';
import type { Pose3 } from '../../kit/character/skeleton';
import { buildProp, disposeProp, type PropDef } from '../../library/props';
import { POSES } from '../../examples/pirate_ship/acting';
import {
  CAPTAIN_WORDS,
  DECKHAND_WORDS,
  FPS,
  FRAMES,
  HEIGHT,
  WIDTH,
} from '../../examples/pirate_ship/layout';
import { applyCharacterLight, quantizeLight } from '../lightFix';
import { registerWebGLContext, unregisterWebGLContext } from '../contextRegistry';
import { disposeSceneResources } from '../dispose';
import { releaseAllCharacterCaches } from '../kitCaches';
import { diagLog } from '../diag';
import { getSet } from '../sets/registry';
import type { SetDef, SetHour } from '../sets/types';
import type {
  CamFrame,
  FrameTimings,
  LayerFlags,
  QualityOpts,
  RenderOpts,
  ShadowRes,
  ShortScene,
  WordCue,
} from '../types';

const DEFAULT_PIRATE_WORDS: WordCue[] = [
  ...CAPTAIN_WORDS,
  ...DECKHAND_WORDS,
].sort((a, b) => a.f0 - b.f0);

export interface SetSceneActor {
  id: string;
  style: Style3;
  pose: (F: number) => Pose3;
  /** Surface ground y in character D units (default 0). */
  ground?: (F: number) => number;
}

export interface SetSceneProp {
  id: string;
  def: PropDef;
  state: (F: number) => {
    visible: boolean;
    pos: [number, number, number];
    yaw: number;
    tilt?: number;
    scale?: number;
  };
}

export interface CreateSetSceneOpts {
  setId: string;
  setDef?: SetDef;
  scale?: number;
  antialias?: boolean;
  shadow?: ShadowRes;
  dpr?: number;
  frames?: number;
  words?: WordCue[];
  defaultCam?: (F: number) => CamFrame;
  actors?: SetSceneActor[];
  props?: SetSceneProp[];
  includeDefaultActors?: boolean;
  onContextLost?: () => void;
}

export async function createSetScene(
  opts: CreateSetSceneOpts
): Promise<ShortScene> {
  const setDef = opts.setDef ?? getSet(opts.setId);
  const scale = opts.scale ?? 0.5;
  const w = Math.round(WIDTH * scale);
  const h = Math.round(HEIGHT * scale);
  const initialShadow: ShadowRes =
    opts.shadow ?? (scale <= 0.5 ? 2048 : 4096);

  const ctxId = registerWebGLContext(`setScene:${setDef.id}@${w}x${h}`);
  let disposed = false;

  const canvas = document.createElement('canvas');
  const handleContextLost = (e: Event) => {
    e.preventDefault();
    diagLog('context-lost', 'GPU WebGL context lost on setScene canvas', {
      setId: setDef.id,
      w,
      h,
    });
    opts.onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost);

  let gl: THREE.WebGLRenderer;
  try {
    gl = new THREE.WebGLRenderer({
      canvas,
      antialias: opts.antialias ?? true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch (err) {
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    unregisterWebGLContext(ctxId);
    canvas.width = 0;
    canvas.height = 0;
    throw err;
  }

  gl.setPixelRatio(opts.dpr ?? 1);
  gl.setSize(w, h, false);
  gl.shadowMap.enabled = initialShadow > 0;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cfe3f2');
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.05, 2500);

  let mounted: ReturnType<typeof setDef.mount>;
  const tBuild0 = performance.now();
  try {
    mounted = setDef.mount(scene, gl, { shadow: initialShadow });
  } catch (err) {
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    disposeSceneResources(scene, gl, canvas);
    unregisterWebGLContext(ctxId);
    throw err;
  }
  const buildMs = performance.now() - tBuild0;
  diagLog('scene', 'Built set scene', {
    setId: setDef.id,
    w,
    h,
    shadow: initialShadow,
    buildMs: Math.round(buildMs),
    textures: gl.info.memory.textures,
    geometries: gl.info.memory.geometries,
  });

  const activeActors: SetSceneActor[] =
    opts.actors !== undefined
      ? opts.actors
      : setDef.id === 'pirate-deck' && opts.includeDefaultActors !== false
        ? POSES
        : [];

  const activeWords: WordCue[] =
    opts.words !== undefined
      ? [...opts.words].sort((a, b) => a.f0 - b.f0)
      : setDef.id === 'pirate-deck' && opts.includeDefaultActors !== false
        ? DEFAULT_PIRATE_WORDS
        : [];

  const activeDefaultCam = opts.defaultCam ?? setDef.defaultCam;

  let loadPromise: Promise<{ skyOk: boolean }> | null = null;
  const load = () => {
    if (!loadPromise) {
      loadPromise = mounted.load().catch((err) => {
        console.error(`[shortkit/${setDef.id}] load failed`, err);
        return { skyOk: false };
      });
    }
    return loadPromise;
  };

  const activeProps: SetSceneProp[] = opts.props ? opts.props.slice(0, 4) : [];

  let currentChars: THREE.Group[] = [];
  let currentProps: THREE.Object3D[] = [];
  let timingOn = false;
  let lastTiming: FrameTimings | null = null;
  const syncPixel = new Uint8Array(4);

  const _cp = new THREE.Vector3();
  const _tp = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _camD = new THREE.Vector3();
  const _qInv = new THREE.Quaternion();
  const _keyD = new THREE.Vector3();

  const resolveHour = (requested?: SetHour): SetHour => {
    if (requested && setDef.hours.includes(requested)) return requested;
    return setDef.hours[0];
  };

  const setLayers = (next: Partial<LayerFlags>) => {
    mounted.setLayers?.(next);
  };

  const setQuality = (q: QualityOpts) => {
    if (typeof q.dpr === 'number' && q.dpr > 0) {
      gl.setPixelRatio(q.dpr);
      gl.setSize(w, h, false);
    }
    if (q.shadow !== undefined) {
      mounted.setShadow?.(q.shadow);
    }
  };

  const setTiming = (on: boolean) => {
    timingOn = on;
  };

  const clearChars = () => {
    for (const g of currentChars) {
      mounted.chars.remove(g);
      disposeCharacter(g);
    }
    for (const p of currentProps) {
      mounted.chars.remove(p);
      disposeProp(p);
    }
    mounted.chars.clear();
    currentChars = [];
    currentProps = [];
  };

  const renderFrame = (F: number, renderOpts?: RenderOpts) => {
    const hour = resolveHour(renderOpts?.hour);
    const tUpd0 = performance.now();

    // Advance stage transform (e.g. wave float) BEFORE reading stage.matrixWorld for camera
    mounted.prepare?.(F);

    const s = renderOpts?.cam ?? activeDefaultCam(F);
    mounted.stage.updateMatrixWorld(true);
    const M = mounted.stage.matrixWorld;
    _cp.set(s.pos[0], s.pos[1], s.pos[2]).applyMatrix4(M);
    _tp.set(s.target[0], s.target[1], s.target[2]).applyMatrix4(M);
    _fwd.copy(_tp).sub(_cp).normalize();
    _up
      .set(0, 1, 0)
      .applyAxisAngle(_fwd, THREE.MathUtils.degToRad(s.roll ?? 0));

    camera.position.copy(_cp);
    camera.up.copy(_up);
    camera.lookAt(_tp);
    camera.fov = s.fov;
    camera.near = 0.05;
    camera.far = 2500;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    scene.userData.camera = camera;
    const lightInfo = mounted.update(F, camera, hour);

    // Re-sync camera into world stage after set.update in case stage floated (pirate-deck)
    mounted.stage.updateMatrixWorld(true);
    const M2 = mounted.stage.matrixWorld;
    _cp.set(s.pos[0], s.pos[1], s.pos[2]).applyMatrix4(M2);
    _tp.set(s.target[0], s.target[1], s.target[2]).applyMatrix4(M2);
    _fwd.copy(_tp).sub(_cp).normalize();
    _up
      .set(0, 1, 0)
      .applyAxisAngle(_fwd, THREE.MathUtils.degToRad(s.roll ?? 0));
    camera.position.copy(_cp);
    camera.up.copy(_up);
    camera.lookAt(_tp);
    camera.updateMatrixWorld();
    scene.userData.camera = camera;

    const tUpd1 = performance.now();
    const tChars0 = tUpd1;

    clearChars();
    if (activeActors.length > 0) {
      mounted.chars.updateMatrixWorld(true);
      _camD.copy(camera.position);
      mounted.chars.worldToLocal(_camD);
      mounted.chars.getWorldQuaternion(_qInv).invert();
      _keyD
        .set(lightInfo.keyDir[0], lightInfo.keyDir[1], lightInfo.keyDir[2])
        .applyQuaternion(_qInv);

      const buildEnv: Env = {
        cam: [_camD.x, _camD.y, _camD.z],
        light: quantizeLight(_keyD),
        shadow: lightInfo.shadow,
        shadowStrength: lightInfo.shadowStrength,
        shadowLength: lightInfo.shadowLength,
      };
      const exactLightEnv = { light: [_keyD.x, _keyD.y, _keyD.z] as const };

      currentChars = activeActors.map((actor) => {
        const env: Env = actor.ground
          ? { ...buildEnv, ground: actor.ground(F) }
          : buildEnv;
        return buildCharacter(actor.pose(F), actor.style, env);
      });
      for (const g of currentChars) {
        mounted.chars.add(g);
      }
      if (activeProps.length > 0) {
        for (const sp of activeProps) {
          const st = sp.state(F);
          if (!st.visible) continue;
          const obj = buildProp(sp.def, buildEnv.light);
          obj.position.set(st.pos[0], st.pos[1], st.pos[2]);
          obj.rotation.set(st.tilt ?? 0, st.yaw, 0, 'YXZ');
          if (st.scale && st.scale !== 1) obj.scale.setScalar(st.scale);
          mounted.chars.add(obj);
          currentProps.push(obj);
        }
      }
      mounted.siteLight(mounted.chars, lightInfo);
      applyCharacterLight(mounted.chars, exactLightEnv);
      mounted.setLayers?.({});
    } else if (activeProps.length > 0) {
      mounted.chars.updateMatrixWorld(true);
      mounted.chars.getWorldQuaternion(_qInv).invert();
      _keyD
        .set(lightInfo.keyDir[0], lightInfo.keyDir[1], lightInfo.keyDir[2])
        .applyQuaternion(_qInv);
      const qLight = quantizeLight(_keyD);
      for (const sp of activeProps) {
        const st = sp.state(F);
        if (!st.visible) continue;
        const obj = buildProp(sp.def, qLight);
        obj.position.set(st.pos[0], st.pos[1], st.pos[2]);
        obj.rotation.set(st.tilt ?? 0, st.yaw, 0, 'YXZ');
        if (st.scale && st.scale !== 1) obj.scale.setScalar(st.scale);
        mounted.chars.add(obj);
        currentProps.push(obj);
      }
      mounted.siteLight(mounted.chars, lightInfo);
      applyCharacterLight(mounted.chars, { light: [_keyD.x, _keyD.y, _keyD.z] as const });
    }

    const tChars1 = performance.now();
    const tRnd0 = tChars1;
    gl.render(scene, camera);
    const tRnd1 = performance.now();

    const rawGl = gl.getContext();
    let gpuMs: number | undefined;
    if (timingOn) {
      rawGl.finish();
      rawGl.readPixels(0, 0, 1, 1, rawGl.RGBA, rawGl.UNSIGNED_BYTE, syncPixel);
      gpuMs = performance.now() - tRnd0;
    } else {
      rawGl.flush();
    }

    lastTiming = {
      update: tUpd1 - tUpd0,
      chars: tChars1 - tChars0,
      render: tRnd1 - tRnd0,
      gpu: gpuMs,
    };
  };

  return {
    id: setDef.id,
    fps: FPS,
    frames: opts.frames ?? FRAMES,
    width: WIDTH,
    height: HEIGHT,
    words: activeWords,
    defaultCam: activeDefaultCam,
    canvas,
    load,
    renderFrame,
    setLayers,
    setQuality,
    setTiming,
    lastTimings: () => lastTiming,
    stats: () => ({
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
      calls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
      buildMs,
    }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      clearChars();
      mounted.dispose?.();
      disposeSceneResources(scene, gl, canvas);
      const releasedCaches = releaseAllCharacterCaches();
      unregisterWebGLContext(ctxId);
      diagLog('scene', 'Disposed set scene', {
        setId: setDef.id,
        w,
        h,
        releasedCaches: releasedCaches.total,
      });
    },
  };
}
