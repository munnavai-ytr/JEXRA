import { z } from 'zod';
import { assignCast } from './analysis/cast.ts';
import { clampVoiceFileName } from './audio/decode.ts';
import { isCastLookId } from './castLooks.ts';
import { ShortSpecSchema } from '../shortkit/spec/schema.ts';
import {
  FILM_LIMITS,
  FILM_PLAN_LIMITS,
  FILM_STEPS_ORDER,
  type CastSlot,
  type FilmDraft,
  type FilmExportState,
  type FilmPlan,
  type FilmStep,
  type Lang,
  type Pause,
  type PlannedShot,
  type ScenePlan,
  type ScriptAnalysis,
  type SentenceTime,
  type TimingResult,
  type VoiceAnalysis,
  type VoiceInfo,
  type WordTime,
} from './types.ts';

export const FILM_DB_NAME = 'jexra-film';
export const FILM_DB_VERSION = 1;
export const PROJECTS_STORE = 'projects';
export const ASSETS_STORE = 'assets';

export const MAX_DRAFTS = 5;
export const MAX_ASSETS_BYTES = 150 * 1024 * 1024; // 150 MB
export const MAX_DRAFT_AGE_MS = 21 * 24 * 60 * 60 * 1000; // 21 days

export interface AssetRecord {
  key: string;
  blob: Blob;
  mime: string;
  createdAt: number;
}

export interface FilmStoreAdapter {
  readonly isPersistent: boolean;
  putProject(draft: FilmDraft): Promise<void>;
  getAllProjects(): Promise<unknown[]>;
  deleteProject(id: string): Promise<void>;
  putAsset(record: AssetRecord): Promise<void>;
  getAsset(key: string): Promise<AssetRecord | null>;
  getAllAssetsMeta(): Promise<Array<{ key: string; sizeBytes: number; createdAt: number }>>;
  deleteAsset(key: string): Promise<void>;
}

const pauseSchema = z.object({
  start: z.number().finite().min(0).max(3600),
  end: z.number().finite().min(0).max(3600),
});

const wordTimeSchema = z.object({
  text: z.string().max(120),
  start: z.number().finite().min(0).max(3600),
  end: z.number().finite().min(0).max(3600),
});

const sentenceTimeSchema = z.object({
  id: z.string().min(1).max(32),
  text: z.string().max(600),
  start: z.number().finite().min(0).max(3600),
  end: z.number().finite().min(0).max(3600),
  words: z.array(wordTimeSchema).max(200).catch([]),
  confidence: z.number().finite().min(0).max(1).catch(0.5),
  snapped: z.boolean().catch(false),
});

const voiceInfoSchema = z.object({
  fileName: z.string().max(120),
  mime: z.string().max(120),
  sizeBytes: z.number().finite().min(0).max(100 * 1024 * 1024),
  durationSec: z.number().finite().min(0).max(3600),
  sampleRate: z.number().finite().min(1000).max(192_000),
  channels: z.number().int().min(1).max(16),
  assetKey: z.string().min(1).max(200),
});

const voiceAnalysisSchema = z.object({
  durationSec: z.number().finite().min(0).max(3600),
  speechStart: z.number().finite().min(0).max(3600),
  speechEnd: z.number().finite().min(0).max(3600),
  pauses: z.array(pauseSchema).max(FILM_LIMITS.maxPauses).catch([]),
  peaks: z.array(z.number().finite().min(0).max(1)).max(FILM_LIMITS.maxPeaks).catch([]),
  noiseFloorDb: z.number().finite().min(-120).max(0).catch(-60),
  speechDb: z.number().finite().min(-120).max(0).catch(-20),
});

const timingResultSchema = z.object({
  sentences: z.array(sentenceTimeSchema).max(FILM_LIMITS.maxSentences).catch([]),
  quality: z.enum(['good', 'fair', 'rough']).catch('rough'),
  qualityNote: z.string().max(300).catch(''),
  analysisVersion: z.literal(1).catch(1),
});

const filmCharacterSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(60),
  role: z.enum(['main', 'supporting']).catch('supporting'),
  summary: z.string().max(160).catch(''),
  ageHint: z.enum(['child', 'adult', 'elder']).catch('adult'),
  lookId: z.string().min(1).max(40),
  lookLocked: z.boolean().catch(false),
  mentions: z.number().int().min(0).max(500).catch(0),
  sceneIds: z.array(z.string().max(32)).max(20).catch([]),
  origin: z.enum(['ai', 'user']).catch('ai'),
  inScript: z.boolean().catch(true),
});

const filmSceneExtraSchema = z.object({
  label: z.string().min(1).max(40),
  count: z.number().int().min(1).max(6).catch(2),
  hint: z.string().max(80).optional(),
});

const filmSceneSchema = z.object({
  id: z.string().min(1).max(32),
  title: z.string().max(80).catch('Scene'),
  start: z.number().finite().min(0).max(3600),
  end: z.number().finite().min(0).max(3600),
  sentenceIds: z.array(z.string().max(32)).max(FILM_LIMITS.maxSentences).catch([]),
  setId: z.enum(['pirate-deck', 'town-street', 'canyon-railway']).catch('town-street'),
  hour: z.enum(['afternoon', 'night', 'dawn']).catch('afternoon'),
  characterIds: z.array(z.string().max(40)).max(3).catch([]),
  extras: z.array(filmSceneExtraSchema).max(3).catch([]),
  mood: z.string().max(32).optional(),
});

const sentenceTagSchema = z.object({
  sentenceId: z.string().min(1).max(32),
  speakerId: z.string().max(40).optional(),
  characterIds: z.array(z.string().max(40)).max(3).catch([]),
});

const scriptAnalysisSchema = z.object({
  v: z.literal(1).catch(1),
  analyzedAt: z.number().finite().min(0),
  scriptHash: z.string().max(120).catch(''),
  modelId: z.string().max(160).catch('fallback'),
  logline: z.string().max(240).catch(''),
  characters: z.array(filmCharacterSchema).min(1).max(7),
  scenes: z.array(filmSceneSchema).max(8).catch([]),
  sentenceTags: z.array(sentenceTagSchema).max(FILM_LIMITS.maxSentences).catch([]),
  autoAi: z.boolean().catch(true),
  source: z.enum(['ai', 'fallback']).catch('ai'),
  edited: z.boolean().optional(),
  analyzedBounds: z
    .array(z.tuple([z.number().finite().min(0).max(3600), z.number().finite().min(0).max(3600)]))
    .max(FILM_LIMITS.maxSentences)
    .optional(),
  droppedCount: z.number().int().min(0).max(50).optional(),
  notes: z.array(z.string().max(200)).max(8).optional(),
});

function parseScriptAnalysis(raw: unknown): ScriptAnalysis | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const res = scriptAnalysisSchema.safeParse(raw);
  if (!res.success) return undefined;
  const data = res.data;

  // Repair unknown or duplicate character lookIds deterministically
  const used = new Set<string>();
  let needsRepair = false;
  for (const c of data.characters) {
    if (!isCastLookId(c.lookId) || used.has(c.lookId)) {
      needsRepair = true;
      break;
    }
    used.add(c.lookId);
  }
  if (!needsRepair) return data;

  const normalizedChars = data.characters.map((c) =>
    isCastLookId(c.lookId) ? c : { ...c, lookId: 'captain', lookLocked: false }
  );
  const assigned = assignCast(normalizedChars);
  return {
    ...data,
    characters: assigned.characters,
  };
}

const wordCueSchema = z.object({
  t: z.string().max(120),
  f0: z.number().int().min(0).max(3600 * 30),
  f1: z.number().int().min(0).max(3600 * 30),
});

const plannedShotSchema = z.object({
  i: z.number().int().min(0).max(FILM_PLAN_LIMITS.maxShotsPerScene - 1),
  start: z.number().finite().min(0).max(3600),
  end: z.number().finite().min(0).max(3600),
  seconds: z.number().finite().min(0.1).max(30),
  kind: z.enum(['narration', 'dialogue']).catch('narration'),
  speakerId: z.string().max(40).optional(),
  sentenceIds: z.array(z.string().max(32)).max(FILM_LIMITS.maxSentences).catch([]),
  text: z.string().max(200).catch(''),
});

const castSlotSchema = z.object({
  localId: z.string().regex(/^[a-z][a-z0-9_]{0,15}$/),
  characterId: z.string().max(40).nullable(),
  castId: z.string().min(1).max(40),
  extra: z.boolean().optional(),
});

const scenePlanMetaSchema = z.object({
  sceneId: z.string().min(1).max(40),
  start: z.number().finite().min(0).max(3600),
  end: z.number().finite().min(0).max(3600),
  seconds: z.number().finite().min(0.1).max(31),
  status: z.enum(['pending', 'ready', 'basic', 'error']).catch('pending'),
  directedBy: z.enum(['llm', 'basic']).catch('basic'),
  model: z.string().max(160).optional(),
  providerId: z.string().max(80).optional(),
  note: z.string().max(FILM_PLAN_LIMITS.maxNoteChars).optional(),
  skeleton: z.array(plannedShotSchema).max(FILM_PLAN_LIMITS.maxShotsPerScene).catch([]),
  cast: z.array(castSlotSchema).max(FILM_PLAN_LIMITS.maxCastPerScene).catch([]),
  words: z.array(wordCueSchema).max(400).catch([]),
  warnings: z.number().int().min(0).max(200).catch(0),
  issues: z.array(z.string().max(200)).max(12).optional(),
  edited: z.boolean().catch(false),
  planHash: z.string().max(160).catch(''),
  sourceHash: z.string().max(160).optional(),
  sourceSceneIds: z.array(z.string().max(40)).max(FILM_PLAN_LIMITS.maxScenes).optional(),
});

function parseScenePlan(raw: unknown): ScenePlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const safeSkeleton = Array.isArray(obj.skeleton)
    ? obj.skeleton.slice(0, FILM_PLAN_LIMITS.maxShotsPerScene).map((s) =>
        s && typeof s === 'object' && typeof (s as { text?: unknown }).text === 'string'
          ? {
              ...(s as Record<string, unknown>),
              text: ((s as { text: string }).text).slice(0, 200),
            }
          : s
      )
    : [];
  const safeIssues = Array.isArray(obj.issues)
    ? obj.issues
        .filter((x): x is string => typeof x === 'string')
        .slice(0, 12)
        .map((x) => x.slice(0, 200))
    : undefined;
  const safeNote =
    typeof obj.note === 'string' ? obj.note.slice(0, FILM_PLAN_LIMITS.maxNoteChars) : undefined;
  const safeWords = Array.isArray(obj.words)
    ? obj.words.slice(0, 400).map((w) =>
        w && typeof w === 'object' && typeof (w as { t?: unknown }).t === 'string'
          ? {
              ...(w as Record<string, unknown>),
              t: (w as { t: string }).t.slice(0, 120),
            }
          : w
      )
    : [];
  const safeSourceSceneIds = Array.isArray(obj.sourceSceneIds)
    ? obj.sourceSceneIds
        .filter((x): x is string => typeof x === 'string')
        .slice(0, FILM_PLAN_LIMITS.maxScenes)
        .map((x) => x.slice(0, 40))
    : undefined;

  const base = scenePlanMetaSchema.safeParse({
    ...obj,
    skeleton: safeSkeleton,
    cast: Array.isArray(obj.cast) ? obj.cast.slice(0, FILM_PLAN_LIMITS.maxCastPerScene) : [],
    words: safeWords,
    issues: safeIssues,
    note: safeNote,
    sourceSceneIds: safeSourceSceneIds,
  });
  if (!base.success) return null;

  const skeleton: PlannedShot[] = base.data.skeleton.map((sh) => ({
    ...sh,
    end: Math.max(sh.start, sh.end),
  }));
  const cast: CastSlot[] = base.data.cast;

  let spec: ScenePlan['spec'];
  let status = base.data.status;
  if (obj.spec !== undefined) {
    const parsedSpec = ShortSpecSchema.safeParse(obj.spec);
    if (parsedSpec.success) {
      spec = parsedSpec.data;
    } else if (status === 'ready' || status === 'basic') {
      // Tolerant: keep scene metadata, reset invalid spec to pending
      status = 'pending';
    }
  }

  return {
    ...base.data,
    status,
    skeleton,
    cast,
    ...(spec ? { spec } : {}),
  };
}

function parseFilmPlan(raw: unknown): FilmPlan | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const timelineRaw = obj.timeline;
  if (!timelineRaw || typeof timelineRaw !== 'object') return undefined;
  const tl = timelineRaw as Record<string, unknown>;
  const offsetSec =
    typeof tl.offsetSec === 'number' && Number.isFinite(tl.offsetSec) && tl.offsetSec >= 0
      ? Math.min(3600, tl.offsetSec)
      : -1;
  const totalSec =
    typeof tl.totalSec === 'number' && Number.isFinite(tl.totalSec) && tl.totalSec >= 0
      ? Math.min(3600, tl.totalSec)
      : -1;
  if (offsetSec < 0 || totalSec < 0) return undefined;

  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes.slice(0, FILM_PLAN_LIMITS.maxScenes) : [];
  const scenes: ScenePlan[] = [];
  for (const sc of rawScenes) {
    const parsed = parseScenePlan(sc);
    if (parsed) scenes.push(parsed);
  }

  const plan: FilmPlan = {
    version: 1,
    createdAt: safeTimestamp(obj.createdAt, Date.now()),
    timeline: { offsetSec, totalSec },
    scenes,
    basedOn: clampString(obj.basedOn, 200, ''),
    edited: typeof obj.edited === 'boolean' ? obj.edited : false,
  };

  try {
    const bytes = JSON.stringify(plan).length;
    if (bytes > FILM_PLAN_LIMITS.maxPlanBytes) {
      // Drop verbose per-scene issues first if over budget
      const trimmed: FilmPlan = {
        ...plan,
        scenes: plan.scenes.map((s) => ({ ...s, issues: undefined })),
      };
      if (JSON.stringify(trimmed).length > FILM_PLAN_LIMITS.maxPlanBytes) {
        return undefined;
      }
      return trimmed;
    }
  } catch {
    return undefined;
  }

  return plan;
}

const filmExportSchema = z.object({
  status: z.enum(['idle', 'running', 'done', 'error']),
  resolution: z.enum(['360p', '540p', '720p', '1080p']).catch('360p'),
  finishedAt: z.number().finite().min(0).optional(),
  videoId: z.string().min(1).max(160).optional(),
  errorKind: z
    .enum(['unsupported', 'cancelled', 'memory', 'encoder', 'audio', 'contextLost', 'storage'])
    .optional(),
  hasAudio: z.boolean().optional(),
  audioCodec: z.enum(['aac', 'opus']).nullable().optional(),
});

function parseFilmExportState(raw: unknown): FilmExportState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const res = filmExportSchema.safeParse(raw);
  if (!res.success) return undefined;
  return res.data;
}

const KNOWN_KEYS = new Set([
  'v',
  'id',
  'createdAt',
  'updatedAt',
  'step',
  'scriptText',
  'language',
  'languageAuto',
  'voice',
  'voiceAnalysis',
  'timing',
  'timingNudged',
  'analysis',
  'characterStepConfirmed',
  'scriptHash',
  'plan',
  'planConfirmed',
  'export',
]);

function clampString(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.length > maxLen ? raw.slice(0, maxLen) : raw;
}

function safeTimestamp(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

function isFilmStep(v: unknown): v is FilmStep {
  return typeof v === 'string' && (FILM_STEPS_ORDER as readonly string[]).includes(v);
}

function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'bn';
}

function parseVoiceInfo(raw: unknown): VoiceInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const clampedName =
    typeof obj.fileName === 'string' ? clampVoiceFileName(obj.fileName, 120) : obj.fileName;
  const res = voiceInfoSchema.safeParse({
    ...obj,
    fileName: clampedName,
  });
  if (!res.success) return undefined;
  return res.data;
}

function parseVoiceAnalysis(raw: unknown): VoiceAnalysis | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const base = voiceAnalysisSchema.safeParse({
    ...obj,
    pauses: Array.isArray(obj.pauses) ? obj.pauses.slice(0, FILM_LIMITS.maxPauses) : [],
    peaks: Array.isArray(obj.peaks) ? obj.peaks.slice(0, FILM_LIMITS.maxPeaks) : [],
  });
  if (!base.success) return undefined;
  const pauses: Pause[] = base.data.pauses.filter((p) => p.end > p.start);
  return {
    ...base.data,
    pauses,
    speechEnd: Math.max(base.data.speechStart, base.data.speechEnd),
  };
}

function parseTimingResult(raw: unknown): TimingResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const safeSentencesRaw = Array.isArray(obj.sentences)
    ? obj.sentences.slice(0, FILM_LIMITS.maxSentences)
    : [];

  const parsedSentences: SentenceTime[] = [];
  for (const item of safeSentencesRaw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const wordsRaw = Array.isArray(rec.words) ? rec.words.slice(0, 200) : [];
    const safeWords: WordTime[] = [];
    for (const w of wordsRaw) {
      const pw = wordTimeSchema.safeParse(w);
      if (pw.success) safeWords.push(pw.data);
    }
    const ps = sentenceTimeSchema.safeParse({ ...rec, words: safeWords });
    if (ps.success) {
      parsedSentences.push({
        ...ps.data,
        end: Math.max(ps.data.start, ps.data.end),
      });
    }
  }

  const res = timingResultSchema.safeParse({
    ...obj,
    sentences: parsedSentences,
  });
  if (!res.success) return undefined;
  return res.data;
}

/**
 * Tolerant Zod-backed parser for FilmDraft.
 * - Rejects non-objects or drafts missing a valid id
 * - Preserves unknown extension fields added by N2–N4
 * - Drops malformed optional sections rather than failing the whole draft
 * - Clamps scriptText to 6,000 chars and caps arrays
 */
export function parseFilmDraft(raw: unknown): FilmDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 120) : '';
  if (!id) return null;

  const now = Date.now();
  const createdAt = safeTimestamp(obj.createdAt, now);
  const updatedAt = safeTimestamp(obj.updatedAt, createdAt);
  const step: FilmStep = isFilmStep(obj.step) ? obj.step : 'voice';
  const scriptText = clampString(obj.scriptText, FILM_LIMITS.maxStoredScriptChars, '');
  const language: Lang = isLang(obj.language) ? obj.language : 'en';
  const languageAuto = typeof obj.languageAuto === 'boolean' ? obj.languageAuto : true;

  const voice = parseVoiceInfo(obj.voice);
  const voiceAnalysis = voice ? parseVoiceAnalysis(obj.voiceAnalysis) : undefined;
  const timing = voiceAnalysis ? parseTimingResult(obj.timing) : undefined;
  const timingNudged = typeof obj.timingNudged === 'boolean' ? obj.timingNudged : undefined;
  const analysis = parseScriptAnalysis(obj.analysis);
  const characterStepConfirmed =
    typeof obj.characterStepConfirmed === 'boolean' ? obj.characterStepConfirmed : undefined;
  const scriptHash =
    typeof obj.scriptHash === 'string' && obj.scriptHash.length <= 120
      ? obj.scriptHash
      : undefined;
  const plan = parseFilmPlan(obj.plan);
  const planConfirmed =
    typeof obj.planConfirmed === 'boolean' ? obj.planConfirmed : undefined;
  const exportState = parseFilmExportState(obj.export);

  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!KNOWN_KEYS.has(key)) {
      extras[key] = value;
    }
  }

  const draft: FilmDraft = {
    ...extras,
    v: 1,
    id,
    createdAt,
    updatedAt,
    step,
    scriptText,
    language,
    languageAuto,
  };
  if (voice) draft.voice = voice;
  if (voiceAnalysis) draft.voiceAnalysis = voiceAnalysis;
  if (timing) draft.timing = timing;
  if (timingNudged !== undefined) draft.timingNudged = timingNudged;
  if (analysis) draft.analysis = analysis;
  if (characterStepConfirmed !== undefined) {
    draft.characterStepConfirmed = characterStepConfirmed;
  }
  if (scriptHash) draft.scriptHash = scriptHash;
  if (plan) draft.plan = plan;
  if (planConfirmed !== undefined) draft.planConfirmed = planConfirmed;
  if (exportState) draft.export = exportState;

  return draft;
}

export function createMemoryFilmAdapter(): FilmStoreAdapter {
  const projects = new Map<string, FilmDraft>();
  const assets = new Map<string, AssetRecord>();

  return {
    isPersistent: false,
    async putProject(draft) {
      projects.set(draft.id, draft);
    },
    async getAllProjects() {
      return Array.from(projects.values());
    },
    async deleteProject(id) {
      projects.delete(id);
    },
    async putAsset(record) {
      assets.set(record.key, record);
    },
    async getAsset(key) {
      return assets.get(key) ?? null;
    },
    async getAllAssetsMeta() {
      return Array.from(assets.values()).map((a) => ({
        key: a.key,
        sizeBytes: a.blob.size,
        createdAt: a.createdAt,
      }));
    },
    async deleteAsset(key) {
      assets.delete(key);
    },
  };
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function openFilmDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(FILM_DB_NAME, FILM_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(ASSETS_STORE)) {
        db.createObjectStore(ASSETS_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function createIndexedDbAdapter(): FilmStoreAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const fallback = createMemoryFilmAdapter();
  let fellBack = false;

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (fellBack || typeof indexedDB === 'undefined') {
      fellBack = true;
      return null;
    }
    if (!dbPromise) {
      dbPromise = openFilmDb().catch(() => {
        fellBack = true;
        return null as unknown as IDBDatabase;
      });
    }
    const db = await dbPromise;
    return fellBack || !db ? null : db;
  };

  return {
    get isPersistent() {
      return !fellBack && typeof indexedDB !== 'undefined';
    },
    async putProject(draft) {
      const db = await getDb();
      if (!db) return fallback.putProject(draft);
      const tx = db.transaction(PROJECTS_STORE, 'readwrite');
      await idbReq(tx.objectStore(PROJECTS_STORE).put(draft));
    },
    async getAllProjects() {
      const db = await getDb();
      if (!db) return fallback.getAllProjects();
      const tx = db.transaction(PROJECTS_STORE, 'readonly');
      return idbReq<unknown[]>(tx.objectStore(PROJECTS_STORE).getAll());
    },
    async deleteProject(id) {
      const db = await getDb();
      if (!db) return fallback.deleteProject(id);
      const tx = db.transaction(PROJECTS_STORE, 'readwrite');
      await idbReq(tx.objectStore(PROJECTS_STORE).delete(id));
    },
    async putAsset(record) {
      const db = await getDb();
      if (!db) return fallback.putAsset(record);
      const tx = db.transaction(ASSETS_STORE, 'readwrite');
      await idbReq(tx.objectStore(ASSETS_STORE).put(record));
    },
    async getAsset(key) {
      const db = await getDb();
      if (!db) return fallback.getAsset(key);
      const tx = db.transaction(ASSETS_STORE, 'readonly');
      const res = await idbReq<AssetRecord | undefined>(tx.objectStore(ASSETS_STORE).get(key));
      return res ?? null;
    },
    async getAllAssetsMeta() {
      const db = await getDb();
      if (!db) return fallback.getAllAssetsMeta();
      const tx = db.transaction(ASSETS_STORE, 'readonly');
      const all = await idbReq<AssetRecord[]>(tx.objectStore(ASSETS_STORE).getAll());
      return all.map((a) => ({
        key: a.key,
        sizeBytes: a.blob?.size ?? 0,
        createdAt: a.createdAt ?? 0,
      }));
    },
    async deleteAsset(key) {
      const db = await getDb();
      if (!db) return fallback.deleteAsset(key);
      const tx = db.transaction(ASSETS_STORE, 'readwrite');
      await idbReq(tx.objectStore(ASSETS_STORE).delete(key));
    },
  };
}

export interface PruneReport {
  deletedDrafts: number;
  deletedAssets: number;
}

export interface SaveDraftResult {
  saved: boolean;
  droppedSections: boolean;
}

export interface FilmStore {
  readonly isPersistent: boolean;
  saveDraft(draft: FilmDraft): Promise<SaveDraftResult>;
  loadLatestDraft(): Promise<FilmDraft | null>;
  deleteDraft(id: string): Promise<void>;
  putAsset(key: string, blob: Blob, mime?: string): Promise<void>;
  getAsset(key: string): Promise<AssetRecord | null>;
  deleteAsset(key: string): Promise<void>;
  pruneFilmStorage(options?: { currentDraftId?: string; now?: number }): Promise<PruneReport>;
}

export function createFilmStore(adapter: FilmStoreAdapter): FilmStore {
  return {
    get isPersistent() {
      return adapter.isPersistent;
    },

    async saveDraft(draft) {
      const parsed = parseFilmDraft(draft);
      if (!parsed) return { saved: false, droppedSections: true };
      const droppedSections =
        (draft.voice !== undefined && parsed.voice === undefined) ||
        (draft.voiceAnalysis !== undefined && parsed.voiceAnalysis === undefined) ||
        (draft.timing !== undefined && parsed.timing === undefined) ||
        (draft.analysis !== undefined && parsed.analysis === undefined) ||
        (draft.plan !== undefined && parsed.plan === undefined);
      await adapter.putProject({
        ...parsed,
        scriptText: parsed.scriptText.slice(0, FILM_LIMITS.maxStoredScriptChars),
      });
      return { saved: true, droppedSections };
    },

    async loadLatestDraft() {
      const raw = await adapter.getAllProjects();
      const drafts: FilmDraft[] = [];
      for (const item of raw) {
        const parsed = parseFilmDraft(item);
        if (parsed) drafts.push(parsed);
      }
      if (drafts.length === 0) return null;
      drafts.sort((a, b) => b.updatedAt - a.updatedAt);
      return drafts[0];
    },

    async deleteDraft(id) {
      const raw = await adapter.getAllProjects();
      const target = raw.map(parseFilmDraft).find((d) => d?.id === id);
      await adapter.deleteProject(id);
      if (target?.voice?.assetKey) {
        await adapter.deleteAsset(target.voice.assetKey);
      }
    },

    async putAsset(key, blob, mime) {
      await adapter.putAsset({
        key,
        blob,
        mime: mime || blob.type || 'application/octet-stream',
        createdAt: Date.now(),
      });
    },

    async getAsset(key) {
      return adapter.getAsset(key);
    },

    async deleteAsset(key) {
      await adapter.deleteAsset(key);
    },

    async pruneFilmStorage(options) {
      const now = options?.now ?? Date.now();
      const protectedId = options?.currentDraftId;

      const rawProjects = await adapter.getAllProjects();
      const valid: FilmDraft[] = [];
      const corruptIds: string[] = [];

      for (const item of rawProjects) {
        const parsed = parseFilmDraft(item);
        if (parsed) {
          valid.push(parsed);
        } else if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
          corruptIds.push((item as { id: string }).id);
        }
      }

      let deletedDrafts = 0;
      let deletedAssets = 0;

      for (const cid of corruptIds) {
        if (cid !== protectedId) {
          await adapter.deleteProject(cid);
          deletedDrafts += 1;
        }
      }

      // Sort newest first
      valid.sort((a, b) => b.updatedAt - a.updatedAt);

      const protectedExists = Boolean(protectedId && valid.some((d) => d.id === protectedId));
      const maxUnprotected = protectedExists ? Math.max(0, MAX_DRAFTS - 1) : MAX_DRAFTS;
      let keptUnprotected = 0;

      const keepDrafts: FilmDraft[] = [];
      for (const d of valid) {
        const isProtected = d.id === protectedId;
        const tooOld = now - d.updatedAt > MAX_DRAFT_AGE_MS;
        if (isProtected) {
          keepDrafts.push(d);
        } else if (tooOld || keptUnprotected >= maxUnprotected) {
          await adapter.deleteProject(d.id);
          deletedDrafts += 1;
        } else {
          keptUnprotected += 1;
          keepDrafts.push(d);
        }
      }

      // Track referenced asset keys from kept drafts
      const referencedKeys = new Set<string>();
      for (const d of keepDrafts) {
        if (d.voice?.assetKey) {
          referencedKeys.add(d.voice.assetKey);
        }
      }
      const protectedAssetKeys = new Set<string>();
      if (protectedId) {
        const cur = keepDrafts.find((d) => d.id === protectedId);
        if (cur?.voice?.assetKey) protectedAssetKeys.add(cur.voice.assetKey);
      }

      // Delete orphan assets first
      const assetsMeta = await adapter.getAllAssetsMeta();
      const keptAssets: Array<{ key: string; sizeBytes: number; createdAt: number }> = [];
      for (const a of assetsMeta) {
        if (!referencedKeys.has(a.key) && !protectedAssetKeys.has(a.key)) {
          await adapter.deleteAsset(a.key);
          deletedAssets += 1;
        } else {
          keptAssets.push(a);
        }
      }

      // Enforce 150 MB asset budget (drop oldest non-protected assets and their drafts)
      let totalBytes = keptAssets.reduce((sum, a) => sum + a.sizeBytes, 0);
      if (totalBytes > MAX_ASSETS_BYTES) {
        const oldestFirst = keptAssets.slice().sort((a, b) => a.createdAt - b.createdAt);
        for (const a of oldestFirst) {
          if (totalBytes <= MAX_ASSETS_BYTES) break;
          if (protectedAssetKeys.has(a.key)) continue;
          await adapter.deleteAsset(a.key);
          totalBytes -= a.sizeBytes;
          deletedAssets += 1;
          for (const d of keepDrafts) {
            if (d.id !== protectedId && d.voice?.assetKey === a.key) {
              await adapter.deleteProject(d.id);
              deletedDrafts += 1;
            }
          }
        }
      }

      return { deletedDrafts, deletedAssets };
    },
  };
}

let defaultStore: FilmStore | null = null;

function getDefaultStore(): FilmStore {
  if (!defaultStore) {
    defaultStore = createFilmStore(createIndexedDbAdapter());
  }
  return defaultStore;
}

export const saveDraft: FilmStore['saveDraft'] = (draft) => getDefaultStore().saveDraft(draft);
export const loadLatestDraft: FilmStore['loadLatestDraft'] = () => getDefaultStore().loadLatestDraft();
export const deleteDraft: FilmStore['deleteDraft'] = (id) => getDefaultStore().deleteDraft(id);
export const putAsset: FilmStore['putAsset'] = (key, blob, mime) =>
  getDefaultStore().putAsset(key, blob, mime);
export const getAsset: FilmStore['getAsset'] = (key) => getDefaultStore().getAsset(key);
export const deleteAsset: FilmStore['deleteAsset'] = (key) => getDefaultStore().deleteAsset(key);
export const pruneFilmStorage: FilmStore['pruneFilmStorage'] = (options) =>
  getDefaultStore().pruneFilmStorage(options);
export const isFilmStoragePersistent = (): boolean => getDefaultStore().isPersistent;

export function createEmptyDraft(now = Date.now()): FilmDraft {
  const rand = Math.random().toString(36).slice(2, 8);
  return {
    v: 1,
    id: `film-${now}-${rand}`,
    createdAt: now,
    updatedAt: now,
    step: 'voice',
    scriptText: '',
    language: 'en',
    languageAuto: true,
  };
}

export function isDraftMeaningful(draft: FilmDraft | null): boolean {
  if (!draft) return false;
  return draft.scriptText.trim().length > 0 || Boolean(draft.voice);
}
