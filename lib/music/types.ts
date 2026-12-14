import { z } from 'zod';

export type MusicSectionLabel = 'intro' | 'verse' | 'chorus' | 'bridge' | 'outro';
export type MusicLyricLanguage = 'bn' | 'hi' | 'en' | 'mixed' | 'unknown';
export type LyricConfidence = 'high' | 'medium' | 'low';
export type LyricTimingSource = 'auto' | 'tap' | 'manual';
export type MusicRatio = '9:16' | '16:9';
export type BeatMultiplier = 0.5 | 1 | 2;

export const MUSIC_MOODS = [
  'calm',
  'romantic',
  'sad',
  'nostalgic',
  'hopeful',
  'joyful',
  'energetic',
  'intense',
  'dark',
  'epic',
  'dreamy',
] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

export const MUSIC_CAMERA_MOVES = [
  'push-in',
  'pull-out',
  'drift-left',
  'drift-right',
  'tilt-up',
  'tilt-down',
  'orbit-slow',
  'handheld',
  'whip',
] as const;
export type MusicCameraMove = (typeof MUSIC_CAMERA_MOVES)[number];

export const MUSIC_TRANSITIONS = [
  'crossfade',
  'blur-dissolve',
  'dip-to-black',
  'flash',
  'whip-blur',
  'zoom-through',
  'push',
  'glitch',
  'luma-wipe',
  'iris',
  'light-leak',
] as const;
export type MusicTransitionType = (typeof MUSIC_TRANSITIONS)[number];

export const PROCEDURAL_ART_STYLES = [
  'aurora-ribbons',
  'rain-glass',
  'paper-lanterns',
  'ocean-horizon',
  'mountain-dawn',
  'desert-dunes',
  'forest-fireflies',
  'geometric-mandala',
  'ink-watercolor',
  'dust-light-shafts',
  'neon-grid',
  'falling-petals',
  'paper-cut-hills',
  'smoke-embers',
  'city-bokeh',
  'cloud-sea',
  'starry-night',
  'flow-field',
  'bokeh-sky',
  'sunset-mountains',
  'night-city',
  'geometric-prism',
] as const;
export type ProceduralArtStyle = (typeof PROCEDURAL_ART_STYLES)[number];

export const MUSIC_EFFECTS = [
  'dust',
  'petals',
  'snow',
  'rain',
  'embers',
  'sparkles',
  'stars',
  'lens-flare',
  'light-sweep',
  'chromatic',
  'shake',
] as const;
export type MusicEffectType = (typeof MUSIC_EFFECTS)[number];

export const MUSIC_LOOK_GRADES = ['warm', 'cool', 'neutral', 'bleach', 'vivid'] as const;
export type MusicLookGrade = (typeof MUSIC_LOOK_GRADES)[number];

export const MUSIC_TYPOGRAPHY_STYLES = [
  'karaoke-sweep',
  'word-pop',
  'line-fade',
  'big-impact',
  'neon-glow',
  'handwritten-reveal',
  'stacked-kinetic',
] as const;
export type MusicTypographyStyle = (typeof MUSIC_TYPOGRAPHY_STYLES)[number];

export interface MusicSection {
  index: number;
  label: MusicSectionLabel;
  start: number;
  end: number;
  energy: number;
  confidence: number;
}

export interface MusicVocalPhrase {
  start: number;
  end: number;
  confidence: number;
}

export interface MusicTempoEstimate {
  bpm: number;
  confidence: number;
}

export interface MusicAnalysis {
  schemaVersion: 1;
  duration: number;
  sampleRate: number;
  energyCurve: number[];
  onsets: number[];
  tempo: MusicTempoEstimate;
  beats: number[];
  beatsConfidence: number;
  downbeats: number[];
  downbeatsConfidence: number;
  sections: MusicSection[];
  vocalPhrases: MusicVocalPhrase[];
  degraded: boolean;
}

export interface DescribeSplitResult {
  direction: string;
  lyrics: string[];
  language: MusicLyricLanguage;
  hasLyrics: boolean;
  hasDirection: boolean;
}

export interface LyricWordTiming {
  text: string;
  start: number;
  end: number;
  approximate: true;
}

export interface LyricLineTiming {
  index: number;
  text: string;
  start: number;
  end: number;
  confidence: LyricConfidence;
  words?: LyricWordTiming[];
}

export interface MusicLyricsData {
  lines: string[];
  language: MusicLyricLanguage;
  timing: LyricLineTiming[];
  source: LyricTimingSource;
}

export interface MusicTrackData {
  blobId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  duration: number;
  contentHash: string;
  waveformPeaks?: number[];
  beatMultiplier?: BeatMultiplier;
  analysis: MusicAnalysis | null;
}

export interface MusicLengthSetting {
  mode: 'auto' | 'custom';
  seconds: number;
}

export interface UploadedPictureData {
  id: string;
  name: string;
  width: number;
  height: number;
  mimeType: string;
  sizeBytes: number;
  order: number;
  thumbDataUrl?: string;
}

export interface MusicVideoLook {
  grain: number;
  vignette: number;
  grade: MusicLookGrade;
  letterbox: boolean;
}

export interface MusicVideoTypography {
  style: MusicTypographyStyle;
  accent: string;
}

export interface MusicVideoSceneCamera {
  move: MusicCameraMove;
  amount: number;
}

export interface MusicVideoPlanScene {
  id: string;
  start: number;
  end: number;
  sectionLabel: MusicSectionLabel;
  lyricLineIndexes: number[];
  mood: MusicMood;
  energy: number;
  imagePrompt: string;
  imageSource: string; // "upload:<id>" | "ai"
  proceduralStyle?: ProceduralArtStyle;
  palette?: [string, string, string, string, string];
  sceneSeed?: string;
  camera: MusicVideoSceneCamera;
  transitionIn: MusicTransitionType;
  effects: MusicEffectType[];
}

export interface MusicVideoPlan {
  schemaVersion: 1;
  concept: string;
  moodArc: string;
  palette: [string, string, string, string, string];
  paletteSeed?: string;
  lookSeed?: string;
  look: MusicVideoLook;
  typography: MusicVideoTypography;
  characterNotes: string;
  scenes: MusicVideoPlanScene[];
}

export interface MusicSceneVisualSummary {
  sceneId: string;
  sourceKind: 'upload' | 'ai' | 'procedural';
  cacheKey?: string;
  modelUsed?: string;
  thumbDataUrl?: string;
}

export interface AiImagesUnavailableNotice {
  code: 'ai_images_unavailable';
  reason: string;
  scenesAffected: number;
}

export interface MusicExportSource {
  title: string;
  track: MusicTrackData;
  analysis: MusicAnalysis;
  plan: MusicVideoPlan;
  beatMultiplier: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLanguage: MusicLyricLanguage;
  ratio: MusicRatio;
  durationSec: number;
  sceneVisualSummaries?: MusicSceneVisualSummary[];
  preferProceduralOnly?: boolean;
  aiImagesNotice?: AiImagesUnavailableNotice | null;
}

export interface MusicExportWorkerPayload {
  plan: MusicVideoPlan;
  analysis: MusicAnalysis;
  beatMultiplier: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLanguage: MusicLyricLanguage;
  durationSec: number;
  lowEndMode: boolean;
  sceneVisualSummaries?: MusicSceneVisualSummary[];
}

export const MusicSectionSchema = z.object({
  index: z.number().int().min(0),
  label: z.enum(['intro', 'verse', 'chorus', 'bridge', 'outro']),
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  energy: z.number().finite().min(0).max(1),
  confidence: z.number().finite().min(0).max(1),
});

export const MusicVocalPhraseSchema = z.object({
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  confidence: z.number().finite().min(0).max(1),
});

export const MusicAnalysisSchema = z.object({
  schemaVersion: z.literal(1),
  duration: z.number().finite().positive(),
  sampleRate: z.number().finite().positive(),
  energyCurve: z.array(z.number().finite().min(0).max(1)),
  onsets: z.array(z.number().finite().min(0)),
  tempo: z.object({
    bpm: z.number().finite().positive(),
    confidence: z.number().finite().min(0).max(1),
  }),
  beats: z.array(z.number().finite().min(0)),
  beatsConfidence: z.number().finite().min(0).max(1),
  downbeats: z.array(z.number().finite().min(0)),
  downbeatsConfidence: z.number().finite().min(0).max(1),
  sections: z.array(MusicSectionSchema),
  vocalPhrases: z.array(MusicVocalPhraseSchema),
  degraded: z.boolean(),
});

export const LyricWordTimingSchema = z.object({
  text: z.string(),
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  approximate: z.literal(true),
});

export const LyricLineTimingSchema = z.object({
  index: z.number().int().min(0),
  text: z.string(),
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  confidence: z.enum(['high', 'medium', 'low']),
  words: z.array(LyricWordTimingSchema).optional(),
});

export const MusicLyricsDataSchema = z.object({
  lines: z.array(z.string()),
  language: z.enum(['bn', 'hi', 'en', 'mixed', 'unknown']),
  timing: z.array(LyricLineTimingSchema),
  source: z.enum(['auto', 'tap', 'manual']),
});

export const BeatMultiplierSchema = z.union([
  z.literal(0.5),
  z.literal(1),
  z.literal(2),
]);

export const MusicTrackDataSchema = z.object({
  blobId: z.string().min(1),
  fileName: z.string().min(1),
  mimeType: z.string(),
  sizeBytes: z.number().finite().nonnegative(),
  duration: z.number().finite().positive(),
  contentHash: z.string().min(1),
  waveformPeaks: z.array(z.number().finite().min(0).max(1)).optional(),
  beatMultiplier: BeatMultiplierSchema.optional(),
  analysis: MusicAnalysisSchema.nullable(),
});

export const MusicLengthSettingSchema = z.object({
  mode: z.enum(['auto', 'custom']),
  seconds: z.number().finite().positive(),
});

export const UploadedPictureDataSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  mimeType: z.string(),
  sizeBytes: z.number().finite().nonnegative(),
  order: z.number().int().min(0),
  thumbDataUrl: z.string().optional(),
});

export const MusicVideoPlanSceneSchema = z.object({
  id: z.string().min(1),
  start: z.number().finite().min(0),
  end: z.number().finite().min(0),
  sectionLabel: z.enum(['intro', 'verse', 'chorus', 'bridge', 'outro']),
  lyricLineIndexes: z.array(z.number().int().min(0)),
  mood: z.enum(MUSIC_MOODS),
  energy: z.number().finite().min(0).max(1),
  imagePrompt: z.string(),
  imageSource: z.string().min(1),
  proceduralStyle: z.enum(PROCEDURAL_ART_STYLES).optional(),
  palette: z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]).optional(),
  sceneSeed: z.string().optional(),
  camera: z.object({
    move: z.enum(MUSIC_CAMERA_MOVES),
    amount: z.number().finite().min(0).max(1),
  }),
  transitionIn: z.enum(MUSIC_TRANSITIONS),
  effects: z.array(z.enum(MUSIC_EFFECTS)),
});

export const MusicVideoPlanSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  concept: z.string(),
  moodArc: z.string(),
  palette: z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]),
  paletteSeed: z.string().optional(),
  lookSeed: z.string().optional(),
  look: z.object({
    grain: z.number().finite().min(0).max(1),
    vignette: z.number().finite().min(0).max(1),
    grade: z.enum(MUSIC_LOOK_GRADES),
    letterbox: z.boolean(),
  }),
  typography: z.object({
    style: z.enum(MUSIC_TYPOGRAPHY_STYLES),
    accent: z.string(),
  }),
  characterNotes: z.string(),
  scenes: z.array(MusicVideoPlanSceneSchema).min(1),
});

export const MusicSceneVisualSummarySchema = z.object({
  sceneId: z.string().min(1),
  sourceKind: z.enum(['upload', 'ai', 'procedural']),
  cacheKey: z.string().optional(),
  modelUsed: z.string().optional(),
  thumbDataUrl: z.string().optional(),
});

export function normalizeBeatMultiplier(val: unknown): BeatMultiplier {
  if (val === 0.5 || val === 2) return val;
  return 1;
}

export function getAdjustedBeatGrid(
  analysis: Pick<MusicAnalysis, 'duration' | 'tempo' | 'beats' | 'downbeats'>,
  beatMultiplier: BeatMultiplier = 1
): {
  bpm: number;
  beats: number[];
  downbeats: number[];
  multiplier: BeatMultiplier;
} {
  const mult = normalizeBeatMultiplier(beatMultiplier);
  const rawBeats = Array.isArray(analysis.beats) ? analysis.beats : [];
  const rawDownbeats = Array.isArray(analysis.downbeats) ? analysis.downbeats : [];

  if (mult === 1 || rawBeats.length === 0) {
    return {
      bpm: Number(analysis.tempo.bpm.toFixed(1)),
      beats: [...rawBeats],
      downbeats: [...rawDownbeats],
      multiplier: 1,
    };
  }

  if (mult === 0.5) {
    const beats = rawBeats.filter((_, i) => i % 2 === 0);
    const downbeats = beats.filter((_, i) => i % 4 === 0);
    return {
      bpm: Number((analysis.tempo.bpm * 0.5).toFixed(1)),
      beats,
      downbeats: downbeats.length > 0 ? downbeats : beats.slice(0, 1),
      multiplier: 0.5,
    };
  }

  // Double speed (2x): subdivide every beat interval in half
  const beats: number[] = [];
  for (let i = 0; i < rawBeats.length; i++) {
    const b = rawBeats[i];
    beats.push(Number(b.toFixed(3)));
    const next = rawBeats[i + 1];
    if (typeof next === 'number' && next > b + 0.06) {
      beats.push(Number(((b + next) * 0.5).toFixed(3)));
    } else if (i === rawBeats.length - 1 && i > 0) {
      const prevStep = rawBeats[i] - rawBeats[i - 1];
      const extra = b + prevStep * 0.5;
      if (extra < analysis.duration - 0.05) {
        beats.push(Number(extra.toFixed(3)));
      }
    }
  }
  const downbeats = rawDownbeats.length > 0 ? [...rawDownbeats] : beats.filter((_, i) => i % 8 === 0);
  return {
    bpm: Number((analysis.tempo.bpm * 2).toFixed(1)),
    beats,
    downbeats,
    multiplier: 2,
  };
}

export function formatMusicTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatMusicTimestampDecimal(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10 + 1e-6);
  return `${mins}:${whole.toString().padStart(2, '0')}.${tenths}`;
}
