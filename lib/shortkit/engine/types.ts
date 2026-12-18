export interface WordCue {
  t: string;
  f0: number;
  f1: number;
} // frames at 30 fps

export type V3 = [number, number, number];

export interface CamFrame {
  pos: V3;
  target: V3;
  fov: number;
  roll?: number;
} // same shape as the kit's checker

export interface RenderOpts {
  hour?: 'afternoon' | 'night' | 'dawn';
  cam?: CamFrame; // overrides the scene's own camera, in the scene's camera space
}

export type ShadowRes = 0 | 1024 | 2048 | 4096;

export interface LayerFlags {
  sky: boolean;
  sea: boolean;
  ship: boolean;
  chars: boolean;
  ink: boolean;
  hull?: boolean;
  sails?: boolean;
  rigging?: boolean;
  lanterns?: boolean;
  deckProps?: boolean;
  skipShipUpdate?: boolean;
}

export interface QualityOpts {
  shadow?: ShadowRes;
  antialias?: boolean;
  dpr?: number;
}

export interface FrameTimings {
  update: number;
  chars: number;
  render: number;
  gpu?: number;
}

export interface SceneStats {
  geometries: number;
  textures: number;
  calls?: number;
  triangles?: number;
  buildMs?: number;
}

export interface ShortScene {
  id: string;
  fps: number;
  frames: number;
  width: number;
  height: number; // full-size output, e.g. 1080x1920
  words: WordCue[]; // subtitle clock, sorted by f0
  defaultCam: (F: number) => CamFrame; // the scene's own camera, pure function of the frame
  canvas: HTMLCanvasElement; // WebGL canvas, size = width*scale x height*scale
  load: () => Promise<{ skyOk: boolean }>;
  /** Draws frame F into `canvas`. MUST be a pure function of (F, opts): the same F always gives the same picture, in any call order. */
  renderFrame: (F: number, opts?: RenderOpts) => void;
  setLayers?: (layers: Partial<LayerFlags>) => void;
  setQuality?: (opts: QualityOpts) => void;
  setTiming?: (on: boolean) => void;
  lastTimings?: () => FrameTimings | null;
  stats: () => SceneStats;
  dispose: () => void;
}
