// Types & error definitions for the N4 film MP4 exporter.
import type { Heat } from '../../shortkit/engine/safety.ts';
import type { ExportResolutionId } from '../../shortkit/engine/export/mp4Helpers.ts';
import type { FilmDraft, FilmPlan } from '../types.ts';

export type FilmAudioCodec = 'aac' | 'opus';

export type FilmExportErrorKind =
  | 'unsupported'
  | 'cancelled'
  | 'memory'
  | 'encoder'
  | 'audio'
  | 'contextLost'
  | 'storage';

export type FilmExportPhase =
  | 'preparing'
  | 'audio'
  | 'scene'
  | 'muxing'
  | 'saving';

export class FilmExportError extends Error {
  readonly kind: FilmExportErrorKind;
  readonly recoverable: boolean;
  constructor(kind: FilmExportErrorKind, message: string, recoverable = true) {
    super(message);
    this.name = 'FilmExportError';
    this.kind = kind;
    this.recoverable = recoverable;
  }
}

export interface FilmExportProgress {
  phase: FilmExportPhase;
  frame: number;
  totalFrames: number;
  percent: number; // 0..100
  sceneIndex: number; // 0-based active scene
  totalScenes: number;
  etaSec: number | null;
  msPerFrame: number;
  estimatedSizeMb: number;
  hasAudio: boolean;
  audioCodec: FilmAudioCodec | null;
}

export interface FilmExportOptions {
  draft: FilmDraft;
  voiceBlob: Blob | null;
  plan: FilmPlan;
  resolution: ExportResolutionId;
  gentle: boolean;
  /** Skip audio even if a voiceBlob exists (user chose "export without voice"). */
  videoOnly?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: FilmExportProgress) => void;
  onPhase?: (phase: FilmExportPhase, detail?: string) => void;
  onWarning?: (message: string) => void;
  onCooling?: (secondsLeft: number, heat: Heat) => void;
  onHotPause?: (heat: Heat) => Promise<'resume' | 'cancel'>;
  onSceneSaved?: (doneCount: number, totalScenes: number, jobId: string) => void;
}

export interface FilmExportResult {
  blob: Blob;
  durationSec: number;
  totalFrames: number;
  hasAudio: boolean;
  audioCodec: FilmAudioCodec | null;
  resolution: ExportResolutionId;
  width: number;
  height: number;
  elapsedMs: number;
  resumed: boolean;
  warnings: string[];
}

export interface FilmExportEstimate {
  resolution: ExportResolutionId;
  totalFrames: number;
  estimatedSec: number;
  estimatedSizeMb: number;
  label: string;
  usedHistory: boolean;
}

export interface SceneFrameRange {
  sceneIndex: number;
  sceneId: string;
  startSec: number; // video timeline seconds (relative to offsetSec)
  endSec: number;
  startFrame: number; // inclusive global frame at 30 fps
  endFrame: number; // exclusive global frame at 30 fps
  frameCount: number; // endFrame - startFrame
}
