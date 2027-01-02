import type * as THREE from 'three';
import type { FrameNode, FrameState, ModuleRegistry, VideoSpec } from '@/lib/engine';
import type { PickResult } from './picking';

export type RenderQuality = 'low' | 'medium' | 'high';
export type RenderLook = 'standard' | 'toon';

export interface AssetResolver {
  getImage(assetId: string): CanvasImageSource | null;
}

export interface RenderInfo {
  calls: number;
  triangles: number;
  scenePassCalls: number;
  scenePassTriangles: number;
  sceneBuilds: number;
  width: number;
  height: number;
  quality: RenderQuality;
}

export interface QualityTierSpec {
  width: number;
  height: number;
  shadows: boolean;
  shadowMapSize: number;
  msaaSamples: number;
  bloom: boolean;
}

export const QUALITY_TIERS: Record<RenderQuality, QualityTierSpec> = {
  low: {
    width: 540,
    height: 960,
    shadows: false,
    shadowMapSize: 0,
    msaaSamples: 0,
    bloom: false,
  },
  medium: {
    width: 720,
    height: 1280,
    shadows: true,
    shadowMapSize: 1024,
    msaaSamples: 0,
    bloom: true,
  },
  high: {
    width: 1080,
    height: 1920,
    shadows: true,
    shadowMapSize: 2048,
    msaaSamples: 4,
    bloom: true,
  },
};

/**
 * Named intensity multipliers for Three.js r169 physical lighting units.
 */
export const LIGHT_INTENSITY_SCALE = {
  ambient: 1.0,
  dir: 1.0,
  point: 4.0,
  spot: 4.0,
} as const;

export interface VideoRenderer {
  setSpec(spec: VideoSpec): void;
  renderAt(t: number, overrideSpec?: VideoSpec): FrameState;
  syncGpu(): void;
  getContext(): WebGL2RenderingContext | null;
  resize(cssW: number, cssH: number, dpr?: number): void;
  setQuality(q: RenderQuality): void;
  setLook(l: RenderLook): void;
  invalidateAssets(): void;
  pickAt?(nx: number, ny: number): PickResult | null;
  readonly info: RenderInfo;
  readonly diagnostics: string[];
  readonly contextLost: boolean;
  dispose(): void;
}

export interface CreateVideoRendererOptions {
  canvas: HTMLCanvasElement;
  registry: ModuleRegistry;
  quality?: RenderQuality;
  look?: RenderLook;
  assets?: AssetResolver;
}

export class RendererInitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RendererInitError';
  }
}

export interface RendererContext {
  look: RenderLook;
  quality: RenderQuality;
  assets: AssetResolver;
  camera: THREE.PerspectiveCamera;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  allowShadowCaster(): boolean;
  addDiagnostic(msg: string): void;
  assetVersion: number;
  getGeometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry;
  getToonGradient(): THREE.DataTexture;
  getOutlineMaterial(scale: readonly [number, number, number]): THREE.ShaderMaterial;
}

export interface NodeRendererDef {
  create(node: FrameNode, ctx: RendererContext): THREE.Object3D;
  update(obj: THREE.Object3D, node: FrameNode, ctx: RendererContext): void;
  dispose(obj: THREE.Object3D): void;
}
