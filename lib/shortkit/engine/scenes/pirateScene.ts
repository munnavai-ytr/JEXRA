import * as THREE from 'three';
import { buildCharacter, disposeCharacter, type Env } from '../../kit/character/build';
import { shadowRes } from '../../examples/pirate_ship/lights';
import { mountWorld } from '../../examples/pirate_ship/world';
import { POSES } from '../../examples/pirate_ship/acting';
import {
  CAPTAIN_WORDS,
  DECKHAND_WORDS,
  FPS,
  FRAMES,
  HEIGHT,
  WIDTH,
  shipCam,
} from '../../examples/pirate_ship/layout';
import { applyCharacterLight } from '../lightFix';
import { registerWebGLContext, unregisterWebGLContext } from '../contextRegistry';
import { disposeSceneResources } from '../dispose';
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

const SORTED_WORDS: WordCue[] = [...CAPTAIN_WORDS, ...DECKHAND_WORDS].sort(
  (a, b) => a.f0 - b.f0
);

export interface PirateSceneOpts {
  antialias?: boolean;
  shadow?: ShadowRes;
  dpr?: number;
}

/** scale 0.5 = 540x960 (tests), 1 = 1080x1920 */
export async function createPirateScene(
  scale = 0.5,
  sceneOpts?: PirateSceneOpts
): Promise<ShortScene> {
  const w = Math.round(WIDTH * scale);
  const h = Math.round(HEIGHT * scale);
  const initialShadow: ShadowRes =
    sceneOpts?.shadow ?? (scale <= 0.5 ? 2048 : 4096);
  shadowRes.v = initialShadow;

  const ctxId = registerWebGLContext(`pirateScene@${w}x${h}`);
  let disposed = false;

  const canvas = document.createElement('canvas');
  let gl: THREE.WebGLRenderer;
  try {
    gl = new THREE.WebGLRenderer({
      canvas,
      antialias: sceneOpts?.antialias ?? true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch (err) {
    unregisterWebGLContext(ctxId);
    canvas.width = 0;
    canvas.height = 0;
    throw err;
  }
  gl.setPixelRatio(sceneOpts?.dpr ?? 1);
  gl.setSize(w, h, false);
  gl.shadowMap.enabled = initialShadow > 0;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cfe3f2'); // fallback if the sky file is missing
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.05, 2500);
  let W: ReturnType<typeof mountWorld>;
  try {
    W = mountWorld(scene, gl);
  } catch (err) {
    disposeSceneResources(scene, gl, canvas);
    unregisterWebGLContext(ctxId);
    throw err;
  }
  W.L.light.sun.castShadow = initialShadow > 0;

  // Locate paintedSky mesh (renderOrder -9) added during mountLights
  const paintedSkyMesh = scene.children.find(
    (c) => c.renderOrder === -9 && (c as THREE.Mesh).isMesh
  ) as THREE.Mesh | undefined;

  let loadPromise: Promise<{ skyOk: boolean }> | null = null;
  const load = () => {
    if (!loadPromise) {
      loadPromise = W.load()
        .then(() => ({ skyOk: true }))
        .catch((e) => {
          console.error('[shortkit] sky/texture load failed, using flat sky', e);
          return { skyOk: false };
        });
    }
    return loadPromise;
  };

  let current: THREE.Group[] = [];
  let timingOn = false;
  let lastTiming: FrameTimings | null = null;
  const syncPixel = new Uint8Array(4);

  const layers: LayerFlags = {
    sky: true,
    sea: true,
    ship: true,
    chars: true,
    ink: true,
  };

  // Reused math temporaries to avoid per-frame allocations
  const _cp = new THREE.Vector3();
  const _tp = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _camD = new THREE.Vector3();
  const _qInv = new THREE.Quaternion();
  const _keyD = new THREE.Vector3();

  const applyVisibility = () => {
    if (W.L.sky?.dome) {
      W.L.sky.dome.visible = layers.sky;
    }
    if (paintedSkyMesh) {
      const pm = paintedSkyMesh.material as THREE.ShaderMaterial | undefined;
      const paintVal = (pm?.uniforms?.uPaint?.value as number | undefined) ?? 1;
      paintedSkyMesh.visible = layers.sky && paintVal > 0.01;
    }
    if (!layers.sky) {
      W.L.halo.visible = false;
    }

    W.sea.mesh.visible = layers.sea;
    W.chars.visible = layers.chars;

    // W.chars is a child of W.ship.deck, which is a child of W.ship.g.
    // Keep W.ship.g & W.ship.deck visible so hiding `ship` does not hide `chars`.
    W.ship.g.visible = true;
    W.ship.deck.visible = true;
    for (const child of W.ship.g.children) {
      if (child === W.ship.deck) continue;
      child.visible = layers.ship;
    }
    for (const deckChild of W.ship.deck.children) {
      if (deckChild === W.chars) continue;
      deckChild.visible = layers.ship;
    }

    if (layers.ship) {
      W.ship.g.traverse((obj) => {
        if (obj === W.chars) return;
        if (obj.userData?.isInk === true) {
          obj.visible = layers.ink;
        }
      });
    }
    if (layers.chars) {
      W.chars.traverse((obj) => {
        if (obj.userData?.isInk === true) {
          obj.visible = layers.ink;
        }
      });
    }
  };

  const setLayers = (next: Partial<LayerFlags>) => {
    Object.assign(layers, next);
    applyVisibility();
  };

  const setQuality = (opts: QualityOpts) => {
    if (typeof opts.dpr === 'number' && opts.dpr > 0) {
      gl.setPixelRatio(opts.dpr);
      gl.setSize(w, h, false);
    }
    if (opts.shadow !== undefined) {
      shadowRes.v = opts.shadow;
      const sun = W.L.light.sun;
      if (opts.shadow === 0) {
        gl.shadowMap.enabled = false;
        sun.castShadow = false;
      } else {
        gl.shadowMap.enabled = true;
        sun.castShadow = true;
        if (
          sun.shadow.mapSize.x !== opts.shadow ||
          sun.shadow.mapSize.y !== opts.shadow
        ) {
          sun.shadow.mapSize.set(opts.shadow, opts.shadow);
          if (sun.shadow.map) {
            sun.shadow.map.dispose();
            sun.shadow.map = null;
          }
        }
        gl.shadowMap.needsUpdate = true;
      }
    }
  };

  const setTiming = (on: boolean) => {
    timingOn = on;
  };

  const renderFrame = (F: number, opts?: RenderOpts) => {
    const hour = opts?.hour ?? 'afternoon';

    const tUpd0 = performance.now();
    W.float(F); // 1) the ship rides the waves
    const s = opts?.cam ?? shipCam(F); // 2) the camera lives in deck space
    const M = W.ship.deck.matrixWorld;
    _cp.set(s.pos[0], s.pos[1], s.pos[2]).applyMatrix4(M);
    _tp.set(s.target[0], s.target[1], s.target[2]).applyMatrix4(M);
    _fwd.copy(_tp).sub(_cp).normalize();
    _up.set(0, 1, 0).applyAxisAngle(_fwd, THREE.MathUtils.degToRad(s.roll ?? 0));

    camera.position.copy(_cp);
    camera.up.copy(_up);
    camera.lookAt(_tp);
    camera.fov = s.fov;
    camera.near = 0.05;
    camera.far = 2500;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // Set camera BEFORE W.update so halo positioning inside L.blend reads the current camera (never stale previous frame).
    scene.userData.camera = camera;
    const e = W.update(F, camera, { a: hour }); // 3) light, sea, sails, lanterns
    const tUpd1 = performance.now();

    // 4) characters: camera and key light in the group's space (D), one build per frame (pure function of the frame)
    const tChars0 = tUpd1;
    _camD.copy(camera.position);
    W.chars.worldToLocal(_camD);
    W.chars.getWorldQuaternion(_qInv).invert();
    _keyD
      .set(e.character.key.dir[0], e.character.key.dir[1], e.character.key.dir[2])
      .applyQuaternion(_qInv);
    const env: Env = {
      cam: [_camD.x, _camD.y, _camD.z],
      light: [_keyD.x, _keyD.y, _keyD.z],
      shadow: e.character.shadow,
      shadowStrength: e.character.shadowStrength,
      shadowLength: e.character.shadowLength,
    };

    for (const g of current) {
      W.chars.remove(g);
      disposeCharacter(g);
    }
    W.chars.clear();
    current = POSES.map((c) => buildCharacter(c.pose(F), c.style, env));
    for (const g of current) {
      W.chars.add(g);
    }
    W.siteLight(W.chars, e);
    applyCharacterLight(W.chars, env);
    applyVisibility();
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
    id: 'pirate-ship',
    fps: FPS,
    frames: FRAMES,
    width: WIDTH,
    height: HEIGHT,
    words: SORTED_WORDS,
    defaultCam: (F: number) => shipCam(F) as CamFrame,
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
    }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      current.forEach((g) => {
        W.chars.remove(g);
        disposeCharacter(g);
      });
      W.chars.clear();
      current = [];
      W.L.light.sun.shadow.map?.dispose();
      disposeSceneResources(scene, gl, canvas);
      unregisterWebGLContext(ctxId);
    },
  };
}
