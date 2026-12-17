import * as THREE from 'three';
import { buildCharacter, disposeCharacter, type Env } from '../../kit/character/build';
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
import type { CamFrame, RenderOpts, ShortScene, WordCue } from '../types';

const SORTED_WORDS: WordCue[] = [...CAPTAIN_WORDS, ...DECKHAND_WORDS].sort(
  (a, b) => a.f0 - b.f0
);

/** scale 0.5 = 540x960 (tests), 1 = 1080x1920 */
export async function createPirateScene(scale = 0.5): Promise<ShortScene> {
  const w = Math.round(WIDTH * scale);
  const h = Math.round(HEIGHT * scale);
  const canvas = document.createElement('canvas');
  const gl = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  gl.setPixelRatio(1);
  gl.setSize(w, h, false);
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cfe3f2'); // fallback if the sky file is missing
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.05, 2500);
  const W = mountWorld(scene, gl);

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

  const renderFrame = (F: number, opts?: RenderOpts) => {
    const hour = opts?.hour ?? 'afternoon';
    W.float(F); // 1) the ship rides the waves
    const s = opts?.cam ?? shipCam(F); // 2) the camera lives in deck space
    const M = W.ship.deck.matrixWorld;
    const cp = new THREE.Vector3(...s.pos).applyMatrix4(M);
    const tp = new THREE.Vector3(...s.target).applyMatrix4(M);
    const fwd = tp.clone().sub(cp).normalize();
    const up = new THREE.Vector3(0, 1, 0).applyAxisAngle(
      fwd,
      THREE.MathUtils.degToRad(s.roll ?? 0)
    );
    camera.position.copy(cp);
    camera.up.copy(up);
    camera.lookAt(tp);
    camera.fov = s.fov;
    camera.near = 0.05;
    camera.far = 2500;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const e = W.update(F, camera, { a: hour }); // 3) light, sea, sails, lanterns
    // 4) characters: camera and key light in the group's space (D), one build per frame (pure function of the frame)
    const camD = W.chars.worldToLocal(camera.position.clone());
    const qInv = W.chars.getWorldQuaternion(new THREE.Quaternion()).invert();
    const keyD = new THREE.Vector3(...e.character.key.dir).applyQuaternion(qInv);
    const env: Env = {
      cam: [camD.x, camD.y, camD.z],
      light: [keyD.x, keyD.y, keyD.z],
      shadow: e.character.shadow,
      shadowStrength: e.character.shadowStrength,
      shadowLength: e.character.shadowLength,
    };

    current.forEach((g) => {
      W.chars.remove(g);
      disposeCharacter(g);
    });
    current = POSES.map((c) => buildCharacter(c.pose(F), c.style, env));
    current.forEach((g) => W.chars.add(g));
    W.siteLight(W.chars, e);
    gl.render(scene, camera);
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
    stats: () => ({
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
    }),
    dispose: () => {
      current.forEach((g) => {
        W.chars.remove(g);
        disposeCharacter(g);
      });
      current = [];
      gl.dispose();
      gl.forceContextLoss();
    },
  };
}
