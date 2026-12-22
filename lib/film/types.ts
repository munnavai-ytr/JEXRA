// Shared data contract for JEXRA Script + Voice -> Video flow (N1–N4).
import type { WordCue } from '../shortkit/engine/types.ts';
import type { WorldDef } from '../shortkit/library/worlds/types.ts';
import type { ShortSpec } from '../shortkit/spec/schema.ts';

export type Lang = 'en' | 'bn';
export type FilmStep = 'voice' | 'characters' | 'plan' | 'create' | 'done';

export interface VoiceInfo {
  fileName: string;
  mime: string;
  sizeBytes: number;
  durationSec: number;
  sampleRate: number;
  channels: number;
  assetKey: string; // key of the Blob in IndexedDB (never a URL/base64 in state)
}

export interface Pause {
  start: number;
  end: number;
} // seconds, silence segments

export interface WordTime {
  text: string;
  start: number;
  end: number;
}

export interface SentenceTime {
  id: string; // 's1','s2',...
  text: string;
  start: number;
  end: number; // seconds in the voice track
  words: WordTime[]; // estimated inside the sentence
  confidence: number; // 0..1
  snapped: boolean; // boundary snapped to a real pause
}

export interface VoiceAnalysis {
  durationSec: number;
  speechStart: number;
  speechEnd: number; // trimmed speech window
  pauses: Pause[]; // interior pauses >= 0.25 s
  peaks: number[]; // 0..1, <= 300 values for the waveform
  noiseFloorDb: number;
  speechDb: number;
}

export interface TimingResult {
  sentences: SentenceTime[];
  quality: 'good' | 'fair' | 'rough';
  qualityNote: string; // short human sentence
  analysisVersion: 1;
}

// ── N2: AI script analysis & Characters contract ──────────────────────────

export type CharRole = 'main' | 'supporting';
export type AgeHint = 'child' | 'adult' | 'elder';
export type BuiltinFilmSetId = 'pirate-deck' | 'town-street' | 'canyon-railway';
export type FilmSetId = BuiltinFilmSetId | (string & {});
export type FilmHour = 'afternoon' | 'night' | 'dawn';

export interface FilmCharacter {
  id: string; // stable slug 'c1', 'c2', ... or 'u1' for user-added
  name: string; // as it appears in the script (original language)
  role: CharRole; // main (recurs through video) | supporting
  summary: string; // 1 short line (<= 90 chars)
  ageHint: AgeHint;
  lookId: string; // cast id from catalog ('captain' | 'deckhand' | ...)
  lookLocked: boolean; // true if the user picked the look manually
  mentions: number; // recomputed deterministically from script
  sceneIds: string[]; // scenes where this character appears
  origin: 'ai' | 'user';
  inScript: boolean; // false if user added a name not found in script
}

export interface FilmSceneExtra {
  label: string; // e.g. 'Shoppers', 'Sailors'
  count: number; // 1..6 (background people only; capped for engine)
  hint?: string;
}

export interface FilmScene {
  id: string; // 'sc1', 'sc2', ...
  title: string; // 3–6 words
  start: number;
  end: number; // aligned to sentence/voice boundaries
  sentenceIds: string[]; // contiguous slice of TimingResult.sentences
  setId: FilmSetId;
  hour: FilmHour;
  characterIds: string[]; // <= 3 characters shown (engine limit)
  extras: FilmSceneExtra[]; // background crowd suggestions (0..3 items)
  mood?: string; // short tone word, e.g. 'tense', 'warm'
}

export interface SentenceTag {
  sentenceId: string;
  speakerId?: string; // if clearly spoken by a character
  characterIds: string[]; // characters present/mentioned in this sentence
}

export interface ScriptAnalysis {
  v: 1;
  analyzedAt: number;
  scriptHash: string; // detects script/voice changes -> prompt re-analysis
  modelId: string; // 'fallback' when offline basic analysis was used
  logline: string; // 1 sentence summary of the whole script
  characters: FilmCharacter[];
  scenes: FilmScene[];
  sentenceTags: SentenceTag[];
  autoAi: boolean; // default true: AI picks/updates looks automatically
  source: 'ai' | 'fallback';
  edited?: boolean; // true once user edits characters, looks, or scenes
  analyzedBounds?: Array<[number, number]>; // 0.1s rounded sentence bounds at analysis time
  droppedCount?: number; // characters dropped by the 7-look engine cap
  notes?: string[]; // gentle UI notes (e.g., max 3 per scene)
}

// ── N3: Plan contract (code owns timing & subtitles; LLM owns direction) ────

export interface PlannedShot {
  i: number;
  start: number;
  end: number; // seconds on the VIDEO timeline (= voice time - timeline.offsetSec)
  seconds: number; // multiple of 0.1, 1.5..4.0
  kind: 'narration' | 'dialogue';
  speakerId?: string; // FilmCharacter.id when dialogue
  sentenceIds: string[];
  text: string; // words spoken in this shot (display only)
}

export type PlanStatus = 'pending' | 'ready' | 'basic' | 'error';

export interface CastSlot {
  localId: string;
  characterId: string | null;
  castId: string;
  extra?: boolean;
}

export interface ScenePlan {
  sceneId: string;
  start: number;
  end: number;
  seconds: number; // video timeline; multiple of 0.1
  status: PlanStatus;
  directedBy: 'llm' | 'basic';
  model?: string;
  providerId?: string; // ids only
  note?: string; // optional user direction for re-plan (<= 160 chars)
  skeleton: PlannedShot[];
  cast: CastSlot[]; // <= 3
  spec?: ShortSpec; // present when status is ready/basic
  words: WordCue[]; // scene-relative frames (30 fps)
  warnings: number;
  issues?: string[]; // short human strings
  edited: boolean; // user tweaked shots
  planHash: string;
  sourceHash?: string; // hash of the underlying analysis scene(s) incl. merged/split IDs
  sourceSceneIds?: string[]; // original analysis scene IDs mapped to this plan scene
}

export interface FilmPlan {
  version: 1;
  createdAt: number;
  timeline: { offsetSec: number; totalSec: number };
  scenes: ScenePlan[];
  worlds?: WorldDef[];
  basedOn: string; // analysis.scriptHash + scene/character signature
  edited: boolean;
}

export const FILM_PLAN_LIMITS = {
  maxScenes: 8,
  maxShotsPerScene: 14,
  minSceneSec: 4.5,
  maxSceneSec: 30,
  minShotSec: 1.5,
  maxShotSec: 4.0,
  maxTotalSec: 61,
  maxCastPerScene: 3,
  maxExtrasPerScene: 2,
  maxNoteChars: 160,
  maxPlanBytes: 120 * 1024,
} as const;

export interface FilmDraft {
  // persisted draft (IndexedDB `jexra-film`, store `projects`)
  v: 1;
  id: string;
  createdAt: number;
  updatedAt: number;
  step: FilmStep;
  scriptText: string;
  language: Lang;
  languageAuto: boolean;
  voice?: VoiceInfo;
  voiceAnalysis?: VoiceAnalysis;
  timing?: TimingResult;
  timingNudged?: boolean;
  // N2 fields
  analysis?: ScriptAnalysis;
  characterStepConfirmed?: boolean;
  scriptHash?: string;
  // N3 fields
  plan?: FilmPlan;
  planConfirmed?: boolean;
  // N4 fields (MP4 blob lives in videoStore; draft stores metadata + videoId only)
  export?: FilmExportState;
  [extra: string]: unknown;
}

export type FilmExportStatus = 'idle' | 'running' | 'done' | 'error';

export interface FilmExportState {
  status: FilmExportStatus;
  resolution: '360p' | '540p' | '720p' | '1080p';
  finishedAt?: number;
  videoId?: string;
  errorKind?: 'unsupported' | 'cancelled' | 'memory' | 'encoder' | 'audio' | 'contextLost' | 'storage';
  hasAudio?: boolean;
  audioCodec?: 'aac' | 'opus' | null;
}

export interface FilmSentence {
  id: string;
  text: string;
}

export const FILM_LIMITS = {
  minVoiceSec: 5,
  maxVoiceSec: 60,
  voiceDurationToleranceSec: 0.4,
  maxVoiceBytes: 16 * 1024 * 1024, // 16 MB
  minScriptChars: 20,
  maxScriptChars: 1200,
  maxStoredScriptChars: 6000,
  maxSentences: 40,
  maxPauses: 200,
  maxPeaks: 300,
  minSentenceSec: 0.6,
  minWordSec: 0.12,
  minPauseSec: 0.18,
  snapPauseMinSec: 0.2,
  minSpeechBurstSec: 0.12,
  minSurroundingSpeechSec: 0.25,
  mismatchWarnRatio: 0.45,
} as const;

export const FILM_ANALYSIS_LIMITS = {
  maxMainCharacters: 4,
  maxSupportingCharacters: 3,
  maxTotalCharacters: 7,
  maxCharsPerScene: 3,
  maxScenes: 8,
  minSceneSec: 10,
  maxSceneSec: 30,
  maxExtraGroups: 3,
  minExtraCount: 1,
  maxExtraCount: 6,
  maxSummaryChars: 90,
  maxLoglineChars: 180,
  maxNameChars: 40,
  maxSceneTitleChars: 60,
} as const;

export const FILM_STEPS_ORDER: readonly FilmStep[] = [
  'voice',
  'characters',
  'plan',
  'create',
  'done',
] as const;

export type VoiceErrorKind =
  | 'unsupported'
  | 'too_short'
  | 'too_long'
  | 'too_big'
  | 'decode_failed'
  | 'silent'
  | 'aborted';

export class VoiceError extends Error {
  readonly kind: VoiceErrorKind;
  constructor(kind: VoiceErrorKind, message: string) {
    super(message);
    this.name = 'VoiceError';
    this.kind = kind;
  }
}

export function formatMmSs(totalSec: number): string {
  const safe = Number.isFinite(totalSec) && totalSec >= 0 ? Math.round(totalSec) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTimestamp(sec: number): string {
  const safe = Number.isFinite(sec) && sec >= 0 ? sec : 0;
  const rounded = Math.round(safe * 10) / 10;
  const whole = Math.floor(rounded);
  const tenths = Math.round((rounded - whole) * 10);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}.${tenths}`;
}
