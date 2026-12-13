import type { SfxStyle } from './sfx';

const AUDIO_DB_NAME = 'jexra-audio-db';
const AUDIO_DB_VERSION = 3;
const STORE_PROJECT_AUDIO = 'project_audio';
const STORE_TTS_CACHE = 'tts_cache';
const STORE_VOICE_PREVIEW_CACHE = 'voice_preview_cache';
const STORE_MUSIC_BLOBS = 'music_blobs';

export const ACTIVE_DRAFT_AUDIO_KEY = '__active_draft__';

export type VoiceFailureReason =
  | 'missing_key'
  | 'no_tts_model'
  | 'quota'
  | 'network'
  | 'unknown';

export interface PreviewVoiceChipState {
  status: 'ready' | 'off' | 'failed';
  label: string;
  reason?: VoiceFailureReason;
  errorMessage?: string;
}

const VALID_VOICE_FAILURE_REASONS = new Set<VoiceFailureReason>([
  'missing_key',
  'no_tts_model',
  'quota',
  'network',
  'unknown',
]);

export interface ProjectAudioSettings {
  projectId: string;
  sfxEnabled: boolean;
  sfxStyle: SfxStyle;
  sfxGain: number;
  aiVoiceEnabled?: boolean;
  voiceSource: 'ai' | 'upload' | null;
  voiceGain: number;
  voiceText?: string;
  voiceModel?: string;
  voiceName?: string;
  voiceStyle?: string;
  voiceFileName?: string;
  voiceMimeType?: string;
  voiceDurationSec?: number;
  voiceBytes?: ArrayBuffer;
  lastVoiceError?: string;
  lastVoiceErrorReason?: VoiceFailureReason;
  updatedAt: string;
}

export interface TtsCacheEntry {
  cacheKey: string;
  textHash: string;
  voiceName: string;
  modelId: string;
  style: string;
  mimeType: string;
  wavBytes: ArrayBuffer;
  durationSec?: number;
  createdAt: string;
}

export interface VoicePreviewCacheEntry {
  cacheKey: string;
  voiceName: string;
  modelId: string;
  mimeType: string;
  wavBytes: ArrayBuffer;
  createdAt: string;
}

/**
 * Resolves effective project-level AI Voice state with backward compatibility:
 * - Uses project-level `aiVoiceEnabled` when explicitly set.
 * - Legacy project rows that already contain AI voice bytes default to enabled (`true`).
 * - Brand-new projects without an explicit override inherit `globalAutoVoiceOnCreate`.
 */
export function resolveAiVoiceEnabled(
  settings: Pick<ProjectAudioSettings, 'aiVoiceEnabled' | 'voiceSource' | 'voiceBytes'>,
  globalAutoVoiceOnCreate = true
): boolean {
  if (typeof settings.aiVoiceEnabled === 'boolean') {
    return settings.aiVoiceEnabled;
  }
  if (
    settings.voiceSource === 'ai' &&
    Boolean(settings.voiceBytes && settings.voiceBytes.byteLength > 0)
  ) {
    return true;
  }
  return globalAutoVoiceOnCreate !== false;
}

/**
 * Returns true if the project has a voice track that should play in Preview and MP4 Export.
 * - Uploaded voice (`voiceSource === 'upload'`) always plays independently of AI Voice ON/OFF.
 * - AI voice (`voiceSource === 'ai'` or legacy) plays only when AI Voice is ON.
 */
export function hasPlayableProjectVoice(
  settings: Pick<ProjectAudioSettings, 'aiVoiceEnabled' | 'voiceSource' | 'voiceBytes'>,
  globalAutoVoiceOnCreate = true
): boolean {
  const hasBytes = Boolean(settings.voiceBytes && settings.voiceBytes.byteLength > 0);
  if (!hasBytes) return false;
  if (settings.voiceSource === 'upload') return true;
  return resolveAiVoiceEnabled(settings, globalAutoVoiceOnCreate);
}

/**
 * Derives a clear, honest Preview voice chip state from stored ProjectAudioSettings
 * and whether AI voice was expected ON.
 */
export function derivePreviewVoiceChipState(
  settings: Pick<
    ProjectAudioSettings,
    | 'aiVoiceEnabled'
    | 'voiceSource'
    | 'voiceBytes'
    | 'lastVoiceError'
    | 'lastVoiceErrorReason'
  >,
  globalAutoVoiceOnCreate = true
): PreviewVoiceChipState {
  if (hasPlayableProjectVoice(settings, globalAutoVoiceOnCreate)) {
    return {
      status: 'ready',
      label: 'Voice ready',
    };
  }
  const aiEnabled = resolveAiVoiceEnabled(settings, globalAutoVoiceOnCreate);
  if (!aiEnabled && settings.voiceSource !== 'upload') {
    return {
      status: 'off',
      label: 'Voice off',
    };
  }
  if (
    (typeof settings.lastVoiceError === 'string' && settings.lastVoiceError.trim().length > 0) ||
    settings.lastVoiceErrorReason
  ) {
    return {
      status: 'failed',
      label: 'Voice failed - Retry',
      reason: settings.lastVoiceErrorReason ?? 'unknown',
      errorMessage: settings.lastVoiceError,
    };
  }
  return {
    status: 'off',
    label: 'Voice off',
  };
}

const audioChangeListeners = new Set<(projectId: string) => void>();

export function subscribeProjectAudioChanges(
  listener: (projectId: string) => void
): () => void {
  audioChangeListeners.add(listener);
  return () => {
    audioChangeListeners.delete(listener);
  };
}

export function notifyProjectAudioChange(projectId: string): void {
  for (const listener of audioChangeListeners) {
    try {
      listener(projectId);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getAudioKeyForProject(projectId?: string | null): string {
  const clean = typeof projectId === 'string' ? projectId.trim() : '';
  return clean || ACTIVE_DRAFT_AUDIO_KEY;
}

export function createDefaultProjectAudioSettings(
  projectId?: string | null
): ProjectAudioSettings {
  return {
    projectId: getAudioKeyForProject(projectId),
    sfxEnabled: true,
    sfxStyle: 'subtle',
    sfxGain: 0.6,
    voiceSource: null,
    voiceGain: 1.0,
    voiceName: 'Zephyr',
    voiceStyle: '',
    updatedAt: new Date().toISOString(),
  };
}

function openAudioDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUDIO_DB_NAME, AUDIO_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECT_AUDIO)) {
          db.createObjectStore(STORE_PROJECT_AUDIO, { keyPath: 'projectId' });
        }
        if (!db.objectStoreNames.contains(STORE_TTS_CACHE)) {
          db.createObjectStore(STORE_TTS_CACHE, { keyPath: 'cacheKey' });
        }
        if (!db.objectStoreNames.contains(STORE_VOICE_PREVIEW_CACHE)) {
          db.createObjectStore(STORE_VOICE_PREVIEW_CACHE, { keyPath: 'cacheKey' });
        }
        if (!db.objectStoreNames.contains(STORE_MUSIC_BLOBS)) {
          db.createObjectStore(STORE_MUSIC_BLOBS, { keyPath: 'blobId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadProjectAudioSettings(
  projectId?: string | null
): Promise<ProjectAudioSettings> {
  const key = getAudioKeyForProject(projectId);
  const defaults = createDefaultProjectAudioSettings(key);
  const db = await openAudioDb();
  if (!db) return defaults;

  return new Promise<ProjectAudioSettings>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT_AUDIO, 'readonly');
      const store = tx.objectStore(STORE_PROJECT_AUDIO);
      const req = store.get(key);
      req.onsuccess = () => {
        const row = req.result as Partial<ProjectAudioSettings> | undefined;
        if (!row) {
          resolve(defaults);
          return;
        }
        resolve({
          ...defaults,
          ...row,
          projectId: key,
          aiVoiceEnabled:
            typeof row.aiVoiceEnabled === 'boolean' ? row.aiVoiceEnabled : undefined,
          sfxStyle:
            row.sfxStyle === 'off' || row.sfxStyle === 'subtle' || row.sfxStyle === 'punchy'
              ? row.sfxStyle
              : defaults.sfxStyle,
          sfxGain:
            typeof row.sfxGain === 'number' && Number.isFinite(row.sfxGain)
              ? Math.max(0, Math.min(1.5, row.sfxGain))
              : defaults.sfxGain,
          voiceGain:
            typeof row.voiceGain === 'number' && Number.isFinite(row.voiceGain)
              ? Math.max(0, Math.min(1.5, row.voiceGain))
              : defaults.voiceGain,
          lastVoiceError:
            typeof row.lastVoiceError === 'string' && row.lastVoiceError.trim().length > 0
              ? row.lastVoiceError
              : undefined,
          lastVoiceErrorReason:
            row.lastVoiceErrorReason && VALID_VOICE_FAILURE_REASONS.has(row.lastVoiceErrorReason)
              ? row.lastVoiceErrorReason
              : undefined,
        });
      };
      req.onerror = () => resolve(defaults);
    } catch {
      resolve(defaults);
    }
  });
}

export async function saveProjectAudioSettings(
  settings: ProjectAudioSettings
): Promise<void> {
  const key = getAudioKeyForProject(settings.projectId);
  const record: ProjectAudioSettings = {
    ...settings,
    projectId: key,
    updatedAt: new Date().toISOString(),
  };

  const db = await openAudioDb();
  if (!db) {
    notifyProjectAudioChange(key);
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT_AUDIO, 'readwrite');
      const store = tx.objectStore(STORE_PROJECT_AUDIO);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  notifyProjectAudioChange(key);
}

async function loadRawProjectAudioRow(
  db: IDBDatabase,
  key: string
): Promise<Partial<ProjectAudioSettings> | null> {
  return new Promise<Partial<ProjectAudioSettings> | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT_AUDIO, 'readonly');
      const req = tx.objectStore(STORE_PROJECT_AUDIO).get(key);
      req.onsuccess = () =>
        resolve((req.result as Partial<ProjectAudioSettings> | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function migrateDraftAudioToProject(newProjectId: string): Promise<void> {
  const targetKey = newProjectId.trim();
  if (!targetKey || targetKey === ACTIVE_DRAFT_AUDIO_KEY) return;
  const db = await openAudioDb();
  if (!db) return;

  const existingTargetRow = await loadRawProjectAudioRow(db, targetKey);
  if (
    existingTargetRow &&
    (Boolean(existingTargetRow.voiceBytes) || existingTargetRow.voiceSource === 'upload')
  ) {
    return;
  }

  const draftRow = await loadRawProjectAudioRow(db, ACTIVE_DRAFT_AUDIO_KEY);
  if (!draftRow) return;

  const defaults = createDefaultProjectAudioSettings(targetKey);
  await saveProjectAudioSettings({
    ...defaults,
    ...(existingTargetRow ?? {}),
    ...draftRow,
    projectId: targetKey,
  });
}

export async function clearDraftAudioSettings(): Promise<void> {
  const db = await openAudioDb();
  if (!db) {
    notifyProjectAudioChange(ACTIVE_DRAFT_AUDIO_KEY);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT_AUDIO, 'readwrite');
      tx.objectStore(STORE_PROJECT_AUDIO).delete(ACTIVE_DRAFT_AUDIO_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyProjectAudioChange(ACTIVE_DRAFT_AUDIO_KEY);
}

export async function loadTtsCacheEntry(cacheKey: string): Promise<TtsCacheEntry | null> {
  const db = await openAudioDb();
  if (!db) return null;
  return new Promise<TtsCacheEntry | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_TTS_CACHE, 'readonly');
      const req = tx.objectStore(STORE_TTS_CACHE).get(cacheKey);
      req.onsuccess = () => resolve((req.result as TtsCacheEntry | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveTtsCacheEntry(entry: TtsCacheEntry): Promise<void> {
  const db = await openAudioDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_TTS_CACHE, 'readwrite');
      tx.objectStore(STORE_TTS_CACHE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadVoicePreviewCacheEntry(
  cacheKey: string
): Promise<VoicePreviewCacheEntry | null> {
  const db = await openAudioDb();
  if (!db) return null;
  return new Promise<VoicePreviewCacheEntry | null>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_VOICE_PREVIEW_CACHE)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(STORE_VOICE_PREVIEW_CACHE, 'readonly');
      const req = tx.objectStore(STORE_VOICE_PREVIEW_CACHE).get(cacheKey);
      req.onsuccess = () =>
        resolve((req.result as VoicePreviewCacheEntry | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveVoicePreviewCacheEntry(
  entry: VoicePreviewCacheEntry
): Promise<void> {
  const db = await openAudioDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_VOICE_PREVIEW_CACHE)) {
        resolve();
        return;
      }
      const tx = db.transaction(STORE_VOICE_PREVIEW_CACHE, 'readwrite');
      tx.objectStore(STORE_VOICE_PREVIEW_CACHE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface StoredMusicBlobRecord {
  blobId: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  duration: number;
  contentHash: string;
  updatedAt: string;
}

export async function saveMusicBlob(record: StoredMusicBlobRecord): Promise<boolean> {
  const db = await openAudioDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_MUSIC_BLOBS)) {
        resolve(false);
        return;
      }
      const tx = db.transaction(STORE_MUSIC_BLOBS, 'readwrite');
      tx.objectStore(STORE_MUSIC_BLOBS).put({
        ...record,
        updatedAt: record.updatedAt || new Date().toISOString(),
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function loadMusicBlob(blobId: string): Promise<StoredMusicBlobRecord | null> {
  const cleanId = blobId.trim();
  if (!cleanId) return null;
  const db = await openAudioDb();
  if (!db) return null;
  return new Promise<StoredMusicBlobRecord | null>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_MUSIC_BLOBS)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(STORE_MUSIC_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_MUSIC_BLOBS).get(cleanId);
      req.onsuccess = () =>
        resolve((req.result as StoredMusicBlobRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteMusicBlob(blobId: string): Promise<void> {
  const cleanId = blobId.trim();
  if (!cleanId) return;
  const db = await openAudioDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_MUSIC_BLOBS)) {
        resolve();
        return;
      }
      const tx = db.transaction(STORE_MUSIC_BLOBS, 'readwrite');
      tx.objectStore(STORE_MUSIC_BLOBS).delete(cleanId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
