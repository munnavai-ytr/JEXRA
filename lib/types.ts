import type { SceneDocument } from './sceneSchema';
import type { VideoPace, VideoStyleId } from './styles';

export type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5';
export type DurationPreset = 'auto' | '15s' | '30s' | '60s' | 'custom';
export type ProjectMode = 'idea' | 'script' | 'upload';
export type ProjectStatus = 'draft' | 'queued' | 'processing' | 'ready' | 'failed';
export type KeyType = 'free' | 'paid';
export type VideoResolution = '480p' | '720p' | '1080p';
export type VideoFps = 24 | 30;
export type ThemePreference = 'dark' | 'light' | 'system';

export interface Profile {
  id: string;
  name: string | null;
  avatar_url: string | null;
}

export interface ProjectSceneData {
  prompt?: string;
  script?: string;
  uploadedFileName?: string;
  uploadedFileType?: 'text' | 'image';
  uploadedImageId?: string;
  uploadedTextPreview?: string;
  uploadedImagePreview?: string;
  customDurationSeconds?: number;
  resolution?: VideoResolution;
  fps?: VideoFps;
  templateId?: string;
  style?: VideoStyleId;
  paletteId?: string;
  pace?: VideoPace;
  generatedScene?: SceneDocument;
  generatedModelUsed?: string;
}

export interface ProjectRecord {
  id: string;
  user_id: string;
  title: string;
  mode: ProjectMode;
  aspect: AspectRatio;
  duration: string;
  model: string | null;
  scene: ProjectSceneData | string | null;
  status: ProjectStatus;
  created_at: string;
  unsynced?: boolean;
  syncError?: string;
}

export interface SaveErrorInfo {
  code?: string;
  message: string;
  timestamp: string;
}

export type ExportPhase = 'configure' | 'encode' | 'flush' | 'finalize' | 'transfer';

export interface ExportErrorInfo {
  phase: ExportPhase;
  frameIndex: number;
  errorName: string;
  errorMessage: string;
  attempt?: number;
  attemptLabel?: string;
  codec?: string;
  timestamp: string;
}

export interface GenerationReport {
  calls: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  stageTimesMs: Record<string, number>;
  shotsPerKit: Record<string, number>;
  customShotsCount: number;
  qualityFixes: number;
  look: string;
  modelUsed: string;
  createdAt: string;
}

export interface ExportedVideoRecord {
  id: string;
  projectId: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  fps: number;
  duration: number;
  engine: 'webcodecs' | 'mediarecorder';
  createdAt: string;
}

export interface GeminiModel {
  id: string;
  name: string;
  displayName: string;
  description: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods: string[];
}

export interface RecentAccount {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  lastUsedAt: string;
}

export interface VideoTemplate {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  aspect: AspectRatio;
  duration: DurationPreset;
  mode: ProjectMode;
  starterContent: string;
  gradientClass: string;
  accentHex: string;
}

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message?: string;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

export interface AppSettings {
  keyType: KeyType;
  selectedModel: string;
  backupEnabled: boolean;
  retryCount: 1 | 2 | 3;
  fallbackOrder: string[];
  defaultResolution: VideoResolution;
  defaultFps: VideoFps;
  lowEndMode: boolean;
  lowEndAutoDetected: boolean;
  theme: ThemePreference;
}

export interface NewProjectDraft {
  id?: string;
  title: string;
  mode: ProjectMode;
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds: number;
  promptText: string;
  scriptText: string;
  uploadedFileName: string;
  uploadedFileType: 'text' | 'image' | null;
  uploadedImageId: string;
  uploadedTextContent: string;
  uploadedImageDataUrl: string;
  templateId?: string;
  style?: VideoStyleId;
  paletteId?: string;
  pace?: VideoPace;
  generatedScene: SceneDocument | null;
  generatedModelUsed: string | null;
}
