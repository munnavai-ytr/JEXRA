import type { GeneratedVideoCode } from './codeVideo/types';
import type { SceneDocument } from './sceneSchema';
import type { VoiceTimeline } from './sync/voiceTimeline';
import type { CaptionSettings } from './captions/types';
import type {
  LyricLineTiming,
  LyricTimingSource,
  MusicLengthSetting,
  MusicLyricLanguage,
  MusicLyricsData,
  MusicRatio,
  MusicSceneVisualSummary,
  MusicTrackData,
  MusicVideoPlan,
  UploadedPictureData,
} from './music/types';

export type ProjectKind = 'video' | 'music';
export type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5';
export type DurationPreset = 'auto' | '15s' | '30s' | '60s' | 'custom';
export type ContentInputMode = 'describe' | 'script';
export type ProjectMode = 'idea' | 'script' | 'upload';
export type ProjectStatus = 'draft' | 'queued' | 'processing' | 'ready' | 'failed';
export type KeyType = 'free' | 'paid';
export type VideoResolution = '480p' | '720p' | '1080p';
export type VideoFps = 24 | 30;
export type ThemePreference = 'dark' | 'light' | 'system';
export type LookPreference = 'auto' | '3d' | '2d';

export function toContentInputMode(mode: ProjectMode | ContentInputMode): ContentInputMode {
  return mode === 'script' ? 'script' : 'describe';
}

export function toProjectMode(inputMode: ContentInputMode): ProjectMode {
  return inputMode === 'script' ? 'script' : 'idea';
}

export interface Profile {
  id: string;
  name: string | null;
  avatar_url: string | null;
}

export type SkillFit = 'high' | 'medium' | 'low';

export interface SkillOutlineItem {
  id: string;
  index: number;
  title: string;
  firstLine: string;
  charCount: number;
  byteCount: number;
  fileName: string;
}

export interface SkillSectionRecord {
  key: string;
  skillId: string;
  sectionId: string;
  index: number;
  title: string;
  firstLine: string;
  text: string;
  charCount: number;
  byteCount: number;
  fileName: string;
  keywords: string[];
}

export interface SkillRecord {
  id: string;
  name: string;
  fileNames: string[];
  totalBytes: number;
  totalChars: number;
  sectionCount: number;
  outline: SkillOutlineItem[];
  keywordIndex: Record<string, string[]>;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  /** Optional tombstone marker kept only for safe cleanup during IDB v5 migration */
  deleted?: boolean;
}

export interface SkillDirection {
  tone: string;
  structure: string;
  pacing: string;
  visualNotes: string;
  lookHint: string | null;
}

export interface SkillBrief {
  polishedText: string;
  direction: SkillDirection;
  appliedSections: string[];
  howApplied: string;
  fit: SkillFit;
  warnings: string[];
}

export interface ProjectSkillBriefSummary {
  appliedSections: string[];
  howApplied: string;
  fit: SkillFit;
  warnings: string[];
  direction: SkillDirection;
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
  skillId?: string | null;
  selectedStyleId?: string | null;
  skillNameSnapshot?: string;
  skillContentHash?: string;
  skillBrief?: ProjectSkillBriefSummary;
  /** Legacy field kept only so old saved projects open without errors */
  skillPromptSnapshot?: string;
  originalInputText?: string;
  polishedInputText?: string;
  /** Legacy ignored fields kept for reading old saved projects */
  style?: string;
  paletteId?: string;
  pace?: string;
  generatedScene?: SceneDocument;
  generatedVideoCode?: GeneratedVideoCode;
  generatedModelUsed?: string;
  generatedNarrations?: string[];
  timeline?: VoiceTimeline;
  captions?: CaptionSettings;
  lookSetting?: LookPreference;
  renderMode?: '2d' | '3d';
  directorNotes?: DirectorNotes;
  /** Music-first project fields (TASK M1+) */
  kind?: ProjectKind;
  music?: MusicTrackData;
  lyrics?: MusicLyricsData;
  direction?: string;
  ratio?: MusicRatio;
  length?: MusicLengthSetting;
  pictures?: UploadedPictureData[];
  musicPlan?: MusicVideoPlan | null;
  musicSceneVisuals?: MusicSceneVisualSummary[];
}

export interface DirectorTreatment {
  concept: string;
  visualMetaphor: string;
  look: string;
  renderMode: '2d' | '3d';
  pacing: string;
  transitionStyle: string;
  motionStyle: string;
  soundStyle: string;
  whyThisMode: string;
}

export interface DirectorStageSummaries {
  understand?: string;
  direct?: string;
  storyboard?: string;
  build?: string;
  polish?: string;
}

export interface DirectorNotes {
  treatment?: DirectorTreatment;
  stageSummaries?: DirectorStageSummaries;
  renderMode?: '2d' | '3d';
  renderModeReason?: string;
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

export interface ModelChainAttemptInfo {
  model: string;
  elapsedMs: number;
  status: 'ok' | 'switched' | 'failed';
  switchReason?: string;
  configuredWindowMs?: number;
  actualWindowMs?: number;
  endReason?: string;
  thinkingAdjusted?: boolean;
  attemptCount?: number;
}

export interface EngineCallLogItem {
  id: string;
  label: string;
  stage?: string;
  startMs: number;
  durationMs: number;
  model: string;
  attempts?: number;
  waitedMs?: number;
  modelChain?: string[];
  modelTimings?: ModelChainAttemptInfo[];
  switchReasons?: string[];
  usedFallback?: boolean;
  thinkingAdjusted?: boolean;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  maxOutputTokens?: number;
  finishReason: string;
  jsonErrorPosition?: number;
  responseFailureKind?: 'truncated' | 'invalid_json' | 'safety_blocked' | 'empty';
  status: 'ok' | 'salvaged' | 'error' | 'timeout' | 'aborted';
  timeoutPhase?: 'ttft' | 'stream_idle' | 'per_call_cap' | 'global_deadline';
  sawOverload?: boolean;
  requestSent?: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  parseStatus?:
    | 'ok'
    | 'salvaged'
    | 'truncated'
    | 'invalid_json'
    | 'safety_blocked'
    | 'empty'
    | 'not_applicable';
  retries?: number;
  switches?: number;
  error?: string;
}

export type QualityMode = 'fast' | 'best';

export interface ContentGuardCounts {
  emptyFixed: number;
  placeholderFixed: number;
  languageFixed: number;
  rewrittenShots: number;
  dropped: number;
}

export interface SceneTelemetryEntry {
  sceneId: string;
  layout: string;
  camera: string;
  transitionIn: string;
  transitionOut: string;
  motion: string;
  apiHelpersUsed: string[];
}

export interface EngineGenerationReport {
  calls: number;
  attemptsPerCall?: number[];
  waitedMs?: number;
  retryWaitExtensionMs?: number;
  modelChain?: string[];
  switchReasons?: string[];
  usedFallback?: boolean;
  factsCoveredPct?: number;
  beatCount?: number;
  segmentCount?: number;
  coveredBeatCount?: number;
  uncoveredBeatIds?: string[];
  beatCoveragePct?: number;
  coverageRepairUsed?: boolean;
  visualNeedsSummary?: Record<string, number>;
  contentKind?: string;
  directionSummary?: string;
  skillUsed?: boolean;
  skillConflicts?: string[];
  diversityScoreBefore?: number;
  diversityScore?: number;
  diversityDetail?: {
    distinctMotifs: number;
    distinctMediums: number;
    distinctLayouts: number;
    maxConsecutiveRepeat: number;
    sceneCount: number;
  };
  validatorFindings?: string[];
  localFixesApplied?: string[];
  directorGuardChanges?: string[];
  targetedCorrectionUsed?: boolean;
  planPromptTokens?: number;
  planOutputTokens?: number;
  planMaxOutputTokens?: number;
  planTokensPerScene?: number;
  planTimeMs?: number;
  sceneTelemetry?: SceneTelemetryEntry[];
  layoutConsecutiveRepeats?: number;
  layoutMaxRepeatStreak?: number;
  opacityOnlyScenesCount?: number;
  apiHelpersCalled?: string[];
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  finishReason: string;
  lastOutputTokens?: number;
  lastMaxOutputTokens?: number;
  jsonErrorPosition?: number;
  responseFailureKind?: 'truncated' | 'invalid_json' | 'safety_blocked' | 'empty';
  stageTimesMs: Record<string, number>;
  modelUsed: string;
  look: string;
  shotsPerKind: Record<string, number>;
  componentsUsed: Record<string, number>;
  qualityFixes: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
  lastError?: string;
  errorClass?: string;
  timeoutStage?: string;
  timeoutCallLabel?: string;
  timeoutPhase?: 'ttft' | 'stream_idle' | 'per_call_cap' | 'global_deadline';
  sawOverload?: boolean;
  qualityMode?: QualityMode;
  freeShotsCount?: number;
  contentGuardCounts?: ContentGuardCounts;
  reviewTokens?: number;
  reviewDurationMs?: number;
  reviewSkippedReason?: string;
  staticFixes?: number;
  requestedDurationSec?: number;
  actualDurationSec?: number;
  shotsPlannedCount?: number;
  shotsKeptCount?: number;
  wordBudgetTrims?: number;
  lengthDropsCount?: number;
  warnings?: string[];
  textOnlyBeforePercent?: number;
  textOnlyAfterPercent?: number;
  writerCodeChars?: number;
  codeTruncationCount?: number;
  deadlineMs?: number;
  totalDurationMs?: number;
  verdict?: string;
  verdictCategory?: string;
  renderMode?: '2d' | '3d';
  renderModeReason?: string;
  threeRepairAttempts?: number;
  threeFallbackUsed?: boolean;
  threeFallbackReason?: string;
  directorNotes?: DirectorNotes;
  callTimeline: EngineCallLogItem[];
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
  selectedModel: string;
  backupEnabled: boolean;
  retryCount: 1 | 2 | 3;
  fallbackOrder: string[];
  defaultResolution: VideoResolution;
  defaultFps: VideoFps;
  lowEndMode: boolean;
  lowEndAutoDetected: boolean;
  quality: QualityMode;
  /** Legacy field kept for reading/migrating saved settings */
  reviewWithAi?: boolean;
  theme: ThemePreference;
  autoVoiceOnCreate: boolean;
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
  selectedSkillId?: string | null;
  selectedStyleId?: string | null;
  skillId?: string | null;
  skillNameSnapshot?: string;
  skillContentHash?: string;
  skillBrief?: ProjectSkillBriefSummary;
  /** Legacy field kept only for viewing old projects */
  skillPromptSnapshot?: string;
  originalInputText?: string;
  polishedInputText?: string;
  generatedScene: SceneDocument | null;
  generatedVideoCode: GeneratedVideoCode | null;
  generatedModelUsed: string | null;
  generatedNarrations?: string[];
  timeline?: VoiceTimeline;
  captions?: CaptionSettings;
  lookSetting?: LookPreference;
  directorNotes?: DirectorNotes;
  /** Music-first draft fields */
  kind?: ProjectKind;
  musicTrack?: MusicTrackData | null;
  musicDirection?: string;
  musicLyrics?: string[];
  musicLyricsLanguage?: MusicLyricLanguage;
  musicLyricsTiming?: LyricLineTiming[];
  musicLyricsSource?: LyricTimingSource;
  musicSplitConfirmed?: boolean;
  musicReady?: boolean;
  musicRatio?: MusicRatio;
  musicLengthMode?: 'auto' | 'custom';
  musicCustomSeconds?: number;
  musicPictures?: UploadedPictureData[];
  musicPlan?: MusicVideoPlan | null;
  musicSceneVisuals?: MusicSceneVisualSummary[];
}
