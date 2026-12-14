import type {
  BeatMultiplier,
  LyricLineTiming,
  MusicAnalysis,
  MusicLyricLanguage,
  MusicVideoPlan,
  MusicVideoPlanScene,
} from '@/lib/music/types';
import type { ResolvedSceneVisual } from '@/services/images/imageProvider';
import type { CharacterLayerSession } from './characterLayer';

export type MusicLayerKind = 'image' | 'particles' | 'depth-image' | 'character' | 'vrm';

export interface MusicLayerDescriptor {
  id: string;
  kind: MusicLayerKind;
  zIndex: number;
  config?: Record<string, unknown>;
}

export interface CameraTransformState {
  scale: number;
  txPx: number;
  tyPx: number;
  rotRad: number;
  beatPulse: number;
}

export interface MusicRenderFrameState {
  t: number;
  duration: number;
  width: number;
  height: number;
  scene: MusicVideoPlanScene;
  prevScene?: MusicVideoPlanScene;
  sceneIndex: number;
  sceneProgress: number;
  elapsedInScene?: number;
  characterPhaseOffset?: number;
  beatPulse: number;
  camera: CameraTransformState;
  lowEndMode: boolean;
  palette: [string, string, string, string, string];
  visual?: ResolvedSceneVisual;
  characterNotes?: string;
  characterPalette?: [string, string, string, string, string];
  characterSession?: CharacterLayerSession;
}

export interface MusicLayerRenderer {
  readonly kind: MusicLayerKind;
  draw(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    state: MusicRenderFrameState
  ): void;
}

export interface MusicRendererConfig {
  plan: MusicVideoPlan;
  analysis: MusicAnalysis;
  beatMultiplier?: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLanguage: MusicLyricLanguage;
  width: number;
  height: number;
  visualsMap: Map<string, ResolvedSceneVisual>;
  lowEndMode?: boolean;
  durationOverrideSec?: number;
}

export interface MusicRendererMetrics {
  framesRendered: number;
  avgFrameMs: number;
  maxFrameMs: number;
  lastFrameMs: number;
}

export interface MusicRendererInstance {
  renderFrame(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    t: number
  ): void;
  getDuration(): number;
  getMetrics(): MusicRendererMetrics;
  updatePlan(nextPlan: MusicVideoPlan): void;
  updateSceneVisual(sceneId: string, visual: ResolvedSceneVisual): void;
  dispose(): void;
}
