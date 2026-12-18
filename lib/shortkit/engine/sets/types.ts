import type * as THREE from 'three';
import type { SiteLight } from '../../kit/character/paint';
import type { CamFrame, LayerFlags, ShadowRes, V3 } from '../types';

export type SetHour = 'afternoon' | 'night' | 'dawn';

export interface SetAnchor {
  id: string;
  label: string;
  pos: V3; // metres in stage space
  face?: number; // default facing rad
  ground?: number; // surface y (m), default pos[1]
}

export interface SetStillCam {
  id: string;
  label: string;
  cam: CamFrame;
}

export interface SetCharacterLight {
  keyDir: V3;
  shadow: string;
  shadowStrength: number;
  shadowLength: number;
  site: SiteLight;
}

export interface SetLivingNode {
  id: string;
  update: (t: number, night: number) => void;
}

export interface SetInstance {
  id: string;
  root: THREE.Group;
  stage: THREE.Group;
  chars: THREE.Group;
  dScale: number;
  anchors: Record<string, SetAnchor>;
  livingCount: number;
  load: () => Promise<{ skyOk: boolean }>;
  /** Advances stage transforms for frame F BEFORE camera is positioned in stage space. */
  prepare?: (F: number) => void;
  update: (F: number, cam: THREE.PerspectiveCamera, hour: SetHour) => SetCharacterLight;
  siteLight: (chars: THREE.Object3D, info: SetCharacterLight) => void;
  setLayers?: (layers: Partial<LayerFlags>) => void;
  setShadow?: (res: ShadowRes) => void;
  dispose?: () => void;
}

export interface SetDef {
  id: string;
  name: string;
  hours: SetHour[];
  dScale: number;
  anchors: Record<string, SetAnchor>;
  stillCams: SetStillCam[];
  defaultCam: (F: number) => CamFrame;
  mount: (
    scene: THREE.Scene,
    gl: THREE.WebGLRenderer,
    opts?: { shadow?: ShadowRes }
  ) => SetInstance;
}
