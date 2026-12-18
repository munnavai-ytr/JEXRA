import * as THREE from 'three';
import { mountWorld } from '../../examples/pirate_ship/world';
import { shadowRes } from '../../examples/pirate_ship/lights';
import {
  BARREL,
  CAPTAIN_AT,
  DECKHAND_FROM,
  DECKHAND_TO,
  D_SCALE,
  MAST_AT,
  barrelLid,
  shipCam,
} from '../../examples/pirate_ship/layout';
import type { CamFrame, LayerFlags } from '../types';
import type { SetAnchor, SetCharacterLight, SetDef, SetStillCam } from './types';

interface PirateCharacterLight extends SetCharacterLight {
  _raw: ReturnType<ReturnType<typeof mountWorld>['update']>;
}

export const PIRATE_ANCHORS: Record<string, SetAnchor> = {
  captain: {
    id: 'captain',
    label: 'Captain spot',
    pos: [CAPTAIN_AT[0], 0, CAPTAIN_AT[1]],
    face: 0.25,
    ground: 0,
  },
  deckhandFrom: {
    id: 'deckhandFrom',
    label: 'Deckhand aft',
    pos: [DECKHAND_FROM[0], 0, DECKHAND_FROM[1]],
    face: 1.2,
    ground: 0,
  },
  deckhandTo: {
    id: 'deckhandTo',
    label: 'Deckhand mark',
    pos: [DECKHAND_TO[0], 0, DECKHAND_TO[1]],
    face: 0.6,
    ground: 0,
  },
  barrel: {
    id: 'barrel',
    label: 'Deck barrel',
    pos: [BARREL.at[0], 0, BARREL.at[1]],
    ground: 0,
  },
  barrelLid: {
    id: 'barrelLid',
    label: 'Barrel lid',
    pos: [BARREL.at[0], barrelLid(), BARREL.at[1]],
    ground: barrelLid(),
  },
  mast: {
    id: 'mast',
    label: 'Main mast',
    pos: [MAST_AT[0], 0, MAST_AT[1]],
    ground: 0,
  },
  bow: {
    id: 'bow',
    label: 'Bow deck',
    pos: [4.2, 0, 0],
    face: -1.5,
    ground: 0,
  },
  stern: {
    id: 'stern',
    label: 'Stern quarter',
    pos: [-3.8, 0, -0.4],
    face: 1.5,
    ground: 0,
  },
};

export const PIRATE_STILL_CAMS: SetStillCam[] = [
  {
    id: 'wide',
    label: 'Bow quarter',
    cam: shipCam(0) as CamFrame,
  },
  {
    id: 'mid',
    label: 'Mid deck',
    cam: { pos: [3.6, 1.55, 2.25], target: [0.6, 0.85, -0.45], fov: 48, roll: 0 },
  },
  {
    id: 'close',
    label: 'Barrel close',
    cam: { pos: [3.4, 1.35, 0.75], target: [1.55, 0.95, -0.75], fov: 44, roll: 0 },
  },
];

export const pirateDeckSet: SetDef = {
  id: 'pirate-deck',
  name: 'Pirate Deck',
  hours: ['afternoon', 'night', 'dawn'],
  dScale: D_SCALE,
  anchors: PIRATE_ANCHORS,
  stillCams: PIRATE_STILL_CAMS,
  defaultCam: (F: number) => shipCam(F) as CamFrame,
  mount(scene, gl, opts) {
    shadowRes.v = opts?.shadow ?? 2048;
    const W = mountWorld(scene, gl);
    W.L.light.sun.castShadow = shadowRes.v > 0;
    const paintedSkyMesh = scene.children.find(
      (c) => c.renderOrder === -9 && (c as THREE.Mesh).isMesh
    ) as THREE.Mesh | undefined;

    const origShipUpdate = W.ship.update;
    const layers: LayerFlags = {
      sky: true,
      sea: true,
      ship: true,
      chars: true,
      ink: true,
      hull: true,
      sails: true,
      rigging: true,
      lanterns: true,
      deckProps: true,
      skipShipUpdate: false,
    };

    W.ship.update = (t, sun, sunCol, cam) => {
      if (!layers.skipShipUpdate) {
        origShipUpdate(t, sun, sunCol, cam);
      }
    };

    // Classify direct children of W.ship.g and W.ship.deck into ship sub-layers
    type ShipPartKind = 'hull' | 'sails' | 'rigging' | 'lanterns' | 'deckProps';
    const sailSet = new Set<THREE.Object3D>(W.ship.sails);
    const lanternSet = new Set<THREE.Object3D>(W.ship.lanterns);
    const shipPartNodes: Array<{ node: THREE.Object3D; kind: ShipPartKind }> = [];

    const gChildren = W.ship.g.children;
    for (let i = 0; i < gChildren.length; i++) {
      const child = gChildren[i];
      if (child === W.ship.deck) continue;
      if (sailSet.has(child)) {
        shipPartNodes.push({ node: child, kind: 'sails' });
      } else if (lanternSet.has(child)) {
        shipPartNodes.push({ node: child, kind: 'lanterns' });
        // Each lantern in ship.ts is immediately followed by 3 davit meshes (post, arm, hookM)
        for (let k = 1; k <= 3 && i + k < gChildren.length; k++) {
          const sib = gChildren[i + k];
          if ((sib as THREE.Mesh).isMesh && !sailSet.has(sib) && !lanternSet.has(sib)) {
            shipPartNodes.push({ node: sib, kind: 'lanterns' });
            i++;
          } else {
            break;
          }
        }
      } else if (child.userData?.noInk === true) {
        shipPartNodes.push({ node: child, kind: 'rigging' });
      } else {
        shipPartNodes.push({ node: child, kind: 'hull' });
      }
    }

    for (const deckChild of W.ship.deck.children) {
      if (deckChild === W.chars) continue;
      if (deckChild.userData?.noInk === true) {
        shipPartNodes.push({ node: deckChild, kind: 'rigging' });
      } else {
        shipPartNodes.push({ node: deckChild, kind: 'deckProps' });
      }
    }

    const applyVisibility = () => {
      if (W.L.sky?.dome) W.L.sky.dome.visible = layers.sky;
      if (paintedSkyMesh) {
        const pm = paintedSkyMesh.material as THREE.ShaderMaterial | undefined;
        const paintVal = (pm?.uniforms?.uPaint?.value as number | undefined) ?? 1;
        paintedSkyMesh.visible = layers.sky && paintVal > 0.01;
      }
      if (!layers.sky) W.L.halo.visible = false;
      W.sea.mesh.visible = layers.sea;
      W.chars.visible = layers.chars;
      W.ship.g.visible = true;
      W.ship.deck.visible = true;

      for (const { node, kind } of shipPartNodes) {
        const partOn = layers[kind] !== false;
        node.visible = layers.ship && partOn;
      }

      if (layers.ship) {
        W.ship.g.traverse((o) => {
          if (o !== W.chars && o.userData?.isInk === true) {
            o.visible = layers.ink;
          }
        });
      }
      if (layers.chars) {
        W.chars.traverse((o) => {
          if (o.userData?.isInk === true) o.visible = layers.ink;
        });
      }
    };

    return {
      id: 'pirate-deck',
      root: W.root,
      stage: W.ship.deck,
      chars: W.chars,
      dScale: D_SCALE,
      anchors: PIRATE_ANCHORS,
      livingCount: 4, // waves + 3 sails/flag
      load: async () => {
        try {
          await W.load();
          return { skyOk: true };
        } catch (err) {
          console.error('[pirate-deck] asset load error', err);
          return { skyOk: false };
        }
      },
      prepare: (F: number) => {
        W.float(F);
      },
      update: (F, cam, hour): PirateCharacterLight => {
        W.float(F);
        scene.userData.camera = cam;
        const e = W.update(F, cam, { a: hour });
        applyVisibility();
        return {
          keyDir: e.character.key.dir,
          shadow: e.character.shadow,
          shadowStrength: e.character.shadowStrength,
          shadowLength: e.character.shadowLength,
          site: {
            color: e.character.color,
            ambient: e.character.ambient,
            lamps: [],
          },
          _raw: e,
        };
      },
      siteLight: (chars, info) => {
        const raw = (info as PirateCharacterLight)._raw;
        if (raw) {
          W.siteLight(chars, raw);
        }
      },
      setLayers: (next) => {
        Object.assign(layers, next);
        applyVisibility();
      },
      setShadow: (res) => {
        shadowRes.v = res;
        const sun = W.L.light.sun;
        if (res === 0) {
          gl.shadowMap.enabled = false;
          sun.castShadow = false;
        } else {
          gl.shadowMap.enabled = true;
          sun.castShadow = true;
          if (sun.shadow.mapSize.x !== res || sun.shadow.mapSize.y !== res) {
            sun.shadow.mapSize.set(res, res);
            if (sun.shadow.map) {
              sun.shadow.map.dispose();
              sun.shadow.map = null;
            }
          }
          gl.shadowMap.needsUpdate = true;
        }
      },
      dispose: () => {
        W.L.light.sun.shadow.map?.dispose();
      },
    };
  },
};
