'use client';

import { create } from 'zustand';
import type { User } from '@supabase/supabase-js';
import {
  AppSettings,
  EngineGenerationReport,
  ExportErrorInfo,
  GeminiModel,
  NewProjectDraft,
  Profile,
  ProjectRecord,
  RecentAccount,
  SaveErrorInfo,
  SkillRecord,
  ToastItem,
  VideoTemplate,
} from '@/lib/types';
import { GeneratedVideoCodeSchema } from '@/lib/codeVideo/types';
import { SceneDocumentSchema } from '@/lib/sceneSchema';
import { VoiceTimelineSchema } from '@/lib/sync/voiceTimeline';
import { LEGACY_GENERATOR_ENABLED } from '@/lib/config/featureFlags';
import {
  MusicLengthSettingSchema,
  MusicLyricsDataSchema,
  MusicSceneVisualSummarySchema,
  MusicTrackDataSchema,
  MusicVideoPlanSchema,
  UploadedPictureDataSchema,
  type MusicSceneVisualSummary,
  type MusicTrackData,
  type MusicVideoPlan,
  type UploadedPictureData,
} from '@/lib/music/types';
import {
  type CaptionSettings,
  CaptionSettingsSchema,
  DEFAULT_CAPTION_SETTINGS,
  normalizeCaptionSettings,
} from '@/lib/captions/types';
import {
  deleteSkillAndSections,
  loadCachedValue,
  loadEncryptedApiKey,
  loadLocalSkills,
  renameLocalSkill,
  saveCachedValue,
} from '@/lib/cryptoVault';
import { validateSkillName } from '@/lib/skills';
import {
  filterAvailableModelsForKey,
  getApiKeyFingerprint,
  getUnavailableModelsForKey,
  normalizeModelId,
  reconcileFallbackOrderWithRemoved,
} from '@/services/gemini';
import {
  DEFAULT_APP_SETTINGS,
  parseAndMigrateSettingsJson,
} from '@/lib/settingsMigration';

import { clearActiveCheckpointRef } from '@/lib/codeVideo/checkpoint';
import {
  redactSensitiveText,
  saveGenerationReportToHistory,
} from '@/lib/engine/generationInspector';
import { clearDraftAudioSettings } from '@/lib/audio/audioStore';
import type { StyleCard } from '@/lib/styles';
import {
  deleteLocalStyle,
  loadLocalStyles,
  saveLocalStyle,
  sortStylesNewestFirst,
} from '@/lib/styleStore';

const SETTINGS_STORAGE_KEY = 'jexra_app_settings_v1';
const RECENT_ACCOUNTS_KEY = 'jexra_recent_accounts_v1';
const NEW_PROJECT_DRAFT_KEY = 'jexra_new_project_draft_v1';
const CACHED_MODELS_ID = 'gemini_models_cache_v1';
const notifiedUnavailableForKey = new Set<string>();

let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;

interface PersistedDraftFields {
  id?: string;
  title: string;
  mode: NewProjectDraft['mode'];
  aspect: NewProjectDraft['aspect'];
  duration: NewProjectDraft['duration'];
  customDurationSeconds: number;
  promptText: string;
  scriptText: string;
  uploadedFileName?: string;
  uploadedFileType?: 'text' | 'image' | null;
  uploadedImageId?: string;
  selectedSkillId?: string | null;
  selectedStyleId?: string | null;
  lookSetting?: NewProjectDraft['lookSetting'];
  templateId?: string;
  captions?: CaptionSettings;
  kind?: NewProjectDraft['kind'];
  musicTrack?: MusicTrackData | null;
  musicDirection?: string;
  musicLyrics?: string[];
  musicLyricsLanguage?: NewProjectDraft['musicLyricsLanguage'];
  musicLyricsTiming?: NewProjectDraft['musicLyricsTiming'];
  musicLyricsSource?: NewProjectDraft['musicLyricsSource'];
  musicSplitConfirmed?: boolean;
  musicRatio?: NewProjectDraft['musicRatio'];
  musicLengthMode?: NewProjectDraft['musicLengthMode'];
  musicCustomSeconds?: number;
  musicPictures?: UploadedPictureData[];
  musicPlan?: MusicVideoPlan | null;
  musicSceneVisuals?: MusicSceneVisualSummary[];
}

function schedulePersistDraft(draft: NewProjectDraft) {
  if (typeof window === 'undefined') return;
  if (draftSaveTimer) clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    try {
      const payload: PersistedDraftFields = {
        ...(draft.id ? { id: draft.id } : {}),
        title: draft.title,
        mode: draft.mode,
        aspect: draft.aspect,
        duration: draft.duration,
        customDurationSeconds: draft.customDurationSeconds,
        promptText: draft.promptText,
        scriptText: draft.scriptText,
        ...(draft.uploadedFileName ? { uploadedFileName: draft.uploadedFileName } : {}),
        ...(draft.uploadedFileType ? { uploadedFileType: draft.uploadedFileType } : {}),
        ...(draft.uploadedImageId ? { uploadedImageId: draft.uploadedImageId } : {}),
        selectedSkillId: draft.selectedSkillId ?? null,
        selectedStyleId: draft.selectedStyleId ?? null,
        lookSetting: draft.lookSetting ?? 'auto',
        templateId: draft.templateId,
        captions: normalizeCaptionSettings(draft.captions),
        ...(draft.kind ? { kind: draft.kind } : {}),
        ...(draft.musicTrack ? { musicTrack: draft.musicTrack } : {}),
        ...(draft.musicDirection ? { musicDirection: draft.musicDirection } : {}),
        ...(draft.musicLyrics && draft.musicLyrics.length > 0 ? { musicLyrics: draft.musicLyrics } : {}),
        ...(draft.musicLyricsLanguage ? { musicLyricsLanguage: draft.musicLyricsLanguage } : {}),
        ...(draft.musicLyricsTiming && draft.musicLyricsTiming.length > 0
          ? { musicLyricsTiming: draft.musicLyricsTiming }
          : {}),
        ...(draft.musicLyricsSource ? { musicLyricsSource: draft.musicLyricsSource } : {}),
        ...(draft.musicSplitConfirmed ? { musicSplitConfirmed: true } : {}),
        ...(draft.musicRatio ? { musicRatio: draft.musicRatio } : {}),
        ...(draft.musicLengthMode ? { musicLengthMode: draft.musicLengthMode } : {}),
        ...(typeof draft.musicCustomSeconds === 'number'
          ? { musicCustomSeconds: draft.musicCustomSeconds }
          : {}),
        ...(draft.musicPictures && draft.musicPictures.length > 0
          ? { musicPictures: draft.musicPictures }
          : {}),
        ...(draft.musicPlan ? { musicPlan: draft.musicPlan } : {}),
        ...(draft.musicSceneVisuals && draft.musicSceneVisuals.length > 0
          ? { musicSceneVisuals: draft.musicSceneVisuals }
          : {}),
      };
      window.localStorage.setItem(NEW_PROJECT_DRAFT_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, 350);
}

function clearPersistedDraft() {
  if (typeof window === 'undefined') return;
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
  }
  try {
    window.localStorage.removeItem(NEW_PROJECT_DRAFT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function detectLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const lowCores = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4;
  return lowMemory || lowCores;
}

const DEFAULT_SETTINGS: AppSettings = DEFAULT_APP_SETTINGS;

const DEFAULT_DRAFT: NewProjectDraft = {
  title: '',
  mode: 'idea',
  aspect: '9:16',
  duration: '30s',
  customDurationSeconds: 45,
  promptText: '',
  scriptText: '',
  uploadedFileName: '',
  uploadedFileType: null,
  uploadedImageId: '',
  uploadedTextContent: '',
  uploadedImageDataUrl: '',
  selectedSkillId: null,
  selectedStyleId: null,
  lookSetting: 'auto',
  generatedScene: null,
  generatedVideoCode: null,
  generatedModelUsed: null,
  generatedNarrations: undefined,
  timeline: undefined,
  captions: { ...DEFAULT_CAPTION_SETTINGS },
  directorNotes: undefined,
  kind: LEGACY_GENERATOR_ENABLED ? 'video' : 'music',
  musicTrack: null,
  musicDirection: '',
  musicLyrics: [],
  musicLyricsLanguage: 'unknown',
  musicLyricsTiming: [],
  musicLyricsSource: 'auto',
  musicSplitConfirmed: false,
  musicReady: false,
  musicRatio: '9:16',
  musicLengthMode: 'auto',
  musicCustomSeconds: 60,
  musicPictures: [],
  musicPlan: null,
  musicSceneVisuals: [],
};

interface AppState {
  // Hydration & Auth
  hydrated: boolean;
  authChecked: boolean;
  user: User | null;
  profile: Profile | null;
  recentAccounts: RecentAccount[];
  isAdminSessionActive: boolean;

  // BYOK & Models
  hasApiKey: boolean;
  apiKeyUpdatedAt: string | null;
  models: GeminiModel[];
  modelsLoading: boolean;
  unavailableModels: string[];
  unavailableKeyFingerprint: string | null;
  removedStaleBackupModels: string[];
  dismissStaleBackupNotice: () => void;

  // Projects
  projects: ProjectRecord[];
  projectsLoading: boolean;
  lastSaveError: SaveErrorInfo | null;
  lastExportError: ExportErrorInfo | null;
  lastGenerationReport: EngineGenerationReport | null;

  // Skills (device-only)
  skills: SkillRecord[];
  skillsLoading: boolean;

  // Styles (device-only, separate DB)
  styles: StyleCard[];
  stylesLoading: boolean;

  // Settings & Draft
  settings: AppSettings;
  draft: NewProjectDraft;

  // Toasts
  toasts: ToastItem[];

  // Actions
  hydrateFromDevice: () => Promise<void>;
  setAuthSession: (user: User | null, profile: Profile | null) => void;
  setAdminSessionActive: (active: boolean) => void;
  setProfile: (profile: Profile | null) => void;
  setHasApiKey: (exists: boolean, updatedAt?: string | null) => void;
  setModels: (models: GeminiModel[]) => Promise<void>;
  setModelsLoading: (loading: boolean) => void;
  syncUnavailableModelsForKey: (apiKey: string) => void;
  reconcileUnavailableModel: (unavailableModelId: string, apiKey: string) => void;
  setProjects: (projects: ProjectRecord[]) => void;
  setProjectsLoading: (loading: boolean) => void;
  setLastSaveError: (err: SaveErrorInfo | null) => void;
  setLastExportError: (err: ExportErrorInfo | null) => void;
  setLastGenerationReport: (report: EngineGenerationReport | null) => void;
  loadSkillsFromDevice: () => Promise<void>;
  upsertSkillInStore: (record: SkillRecord) => void;
  renameSkill: (
    id: string,
    newName: string
  ) => Promise<{ ok: boolean; skill?: SkillRecord; error?: string }>;
  deleteSkill: (id: string) => Promise<void>;
  loadStylesFromDevice: () => Promise<void>;
  importStyleCard: (style: StyleCard) => Promise<StyleCard>;
  deleteStyle: (id: string) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => void;
  setDraft: (partial: Partial<NewProjectDraft>) => void;
  prefillFromTemplate: (template: VideoTemplate) => void;
  prefillFromProject: (project: ProjectRecord) => void;
  resetDraft: () => void;
  removeRecentAccount: (email: string) => void;
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  clearLocalCaches: () => void;
}

function persistSettings(settings: AppSettings) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors
  }
}

function persistRecentAccounts(accounts: RecentAccount[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    // Ignore quota errors
  }
}

function sortActiveSkills(skills: SkillRecord[]): SkillRecord[] {
  return [...skills]
    .filter((s) => !s.deleted)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export const useAppStore = create<AppState>((set, get) => ({
  hydrated: false,
  authChecked: false,
  user: null,
  profile: null,
  recentAccounts: [],
  isAdminSessionActive: false,

  hasApiKey: false,
  apiKeyUpdatedAt: null,
  models: [],
  modelsLoading: false,
  unavailableModels: [],
  unavailableKeyFingerprint: null,
  removedStaleBackupModels: [],
  dismissStaleBackupNotice: () => set({ removedStaleBackupModels: [] }),

  projects: [],
  projectsLoading: false,
  lastSaveError: null,
  lastExportError: null,
  lastGenerationReport: null,

  skills: [],
  skillsLoading: false,

  styles: [],
  stylesLoading: false,

  settings: DEFAULT_SETTINGS,
  draft: DEFAULT_DRAFT,

  toasts: [],

  hydrateFromDevice: async () => {
    if (typeof window === 'undefined') return;

    let loadedSettings: AppSettings = { ...DEFAULT_SETTINGS };
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const migrated = parseAndMigrateSettingsJson(raw);
        loadedSettings = migrated.settings;
        if (migrated.hadLegacyFields) {
          persistSettings(loadedSettings);
        }
      } else {
        const autoLowEnd = detectLowEndDevice();
        loadedSettings.lowEndMode = autoLowEnd;
        loadedSettings.lowEndAutoDetected = autoLowEnd;
        persistSettings(loadedSettings);
      }
    } catch {
      // Keep defaults
    }

    let recent: RecentAccount[] = [];
    try {
      const rawRecent = window.localStorage.getItem(RECENT_ACCOUNTS_KEY);
      if (rawRecent) {
        recent = JSON.parse(rawRecent) as RecentAccount[];
      }
    } catch {
      recent = [];
    }

    let restoredDraft: NewProjectDraft | null = null;
    try {
      const cur = get().draft;
      const isCleanDraft =
        !cur.id &&
        !cur.generatedScene &&
        !cur.generatedVideoCode &&
        !cur.promptText &&
        !cur.scriptText &&
        !cur.title &&
        !cur.templateId;
      if (isCleanDraft) {
        const rawDraft = window.localStorage.getItem(NEW_PROJECT_DRAFT_KEY);
        if (rawDraft) {
          const parsedDraft = JSON.parse(rawDraft) as Partial<PersistedDraftFields>;
          restoredDraft = {
            ...DEFAULT_DRAFT,
            id: typeof parsedDraft.id === 'string' && parsedDraft.id ? parsedDraft.id : undefined,
            title: typeof parsedDraft.title === 'string' ? parsedDraft.title : '',
            mode:
              parsedDraft.mode === 'script'
                ? 'script'
                : parsedDraft.mode === 'upload' &&
                    typeof parsedDraft.scriptText === 'string' &&
                    parsedDraft.scriptText.trim()
                  ? 'script'
                  : 'idea',
            aspect:
              parsedDraft.aspect === '9:16' ||
              parsedDraft.aspect === '16:9' ||
              parsedDraft.aspect === '1:1' ||
              parsedDraft.aspect === '4:5'
                ? parsedDraft.aspect
                : '9:16',
            duration:
              parsedDraft.duration === 'auto' ||
              parsedDraft.duration === '15s' ||
              parsedDraft.duration === '30s' ||
              parsedDraft.duration === '60s' ||
              parsedDraft.duration === 'custom'
                ? parsedDraft.duration
                : '30s',
            customDurationSeconds:
              typeof parsedDraft.customDurationSeconds === 'number'
                ? parsedDraft.customDurationSeconds
                : 45,
            promptText: typeof parsedDraft.promptText === 'string' ? parsedDraft.promptText : '',
            scriptText: typeof parsedDraft.scriptText === 'string' ? parsedDraft.scriptText : '',
            uploadedFileName:
              typeof parsedDraft.uploadedFileName === 'string' ? parsedDraft.uploadedFileName : '',
            uploadedFileType:
              parsedDraft.uploadedFileType === 'text' || parsedDraft.uploadedFileType === 'image'
                ? parsedDraft.uploadedFileType
                : null,
            uploadedImageId:
              typeof parsedDraft.uploadedImageId === 'string' ? parsedDraft.uploadedImageId : '',
            selectedSkillId:
              typeof parsedDraft.selectedSkillId === 'string' ? parsedDraft.selectedSkillId : null,
            selectedStyleId:
              typeof parsedDraft.selectedStyleId === 'string' && parsedDraft.selectedStyleId.trim()
                ? parsedDraft.selectedStyleId
                : null,
            lookSetting:
              parsedDraft.lookSetting === '3d' || parsedDraft.lookSetting === '2d'
                ? parsedDraft.lookSetting
                : 'auto',
            templateId: typeof parsedDraft.templateId === 'string' ? parsedDraft.templateId : undefined,
            captions: parsedDraft.captions
              ? normalizeCaptionSettings(parsedDraft.captions)
              : { ...DEFAULT_CAPTION_SETTINGS },
            kind:
              parsedDraft.kind === 'music' || parsedDraft.kind === 'video'
                ? parsedDraft.kind
                : LEGACY_GENERATOR_ENABLED
                  ? 'video'
                  : 'music',
            musicTrack: parsedDraft.musicTrack
              ? MusicTrackDataSchema.safeParse(parsedDraft.musicTrack).data ?? null
              : null,
            musicDirection:
              typeof parsedDraft.musicDirection === 'string' ? parsedDraft.musicDirection : '',
            musicLyrics: Array.isArray(parsedDraft.musicLyrics)
              ? parsedDraft.musicLyrics.filter((l): l is string => typeof l === 'string')
              : [],
            musicLyricsLanguage: parsedDraft.musicLyricsLanguage ?? 'unknown',
            musicLyricsTiming: Array.isArray(parsedDraft.musicLyricsTiming)
              ? parsedDraft.musicLyricsTiming
              : [],
            musicLyricsSource: parsedDraft.musicLyricsSource ?? 'auto',
            musicSplitConfirmed: Boolean(parsedDraft.musicSplitConfirmed),
            musicReady: false,
            musicRatio: parsedDraft.musicRatio === '16:9' ? '16:9' : '9:16',
            musicLengthMode: parsedDraft.musicLengthMode === 'custom' ? 'custom' : 'auto',
            musicCustomSeconds:
              typeof parsedDraft.musicCustomSeconds === 'number'
                ? parsedDraft.musicCustomSeconds
                : 60,
            musicPictures: Array.isArray(parsedDraft.musicPictures)
              ? parsedDraft.musicPictures
                  .map((p) => UploadedPictureDataSchema.safeParse(p).data)
                  .filter((p): p is UploadedPictureData => Boolean(p))
              : [],
            musicPlan: parsedDraft.musicPlan
              ? MusicVideoPlanSchema.safeParse(parsedDraft.musicPlan).data ?? null
              : null,
            musicSceneVisuals: Array.isArray(parsedDraft.musicSceneVisuals)
              ? parsedDraft.musicSceneVisuals
                  .map((v) => MusicSceneVisualSummarySchema.safeParse(v).data)
                  .filter((v): v is MusicSceneVisualSummary => Boolean(v))
              : [],
          };
        }
      }
    } catch {
      restoredDraft = null;
    }

    const cachedModels = (await loadCachedValue<GeminiModel[]>(CACHED_MODELS_ID)) ?? [];
    let removedStale: string[] = [];
    if (cachedModels.length > 0) {
      const reconciled = reconcileFallbackOrderWithRemoved(
        loadedSettings.fallbackOrder,
        cachedModels
      );
      removedStale = reconciled.removed;
      if (JSON.stringify(reconciled.kept) !== JSON.stringify(loadedSettings.fallbackOrder)) {
        loadedSettings = { ...loadedSettings, fallbackOrder: reconciled.kept };
        persistSettings(loadedSettings);
      }
    }

    set((state) => ({
      settings: loadedSettings,
      recentAccounts: recent,
      models: cachedModels,
      removedStaleBackupModels: removedStale,
      draft: restoredDraft ?? state.draft,
      hydrated: true,
    }));

    loadEncryptedApiKey()
      .then((key) => {
        if (key) {
          get().syncUnavailableModelsForKey(key);
        }
      })
      .catch(() => undefined);
  },

  setAuthSession: (user, profile) => {
    set((state) => {
      let updatedRecent = state.recentAccounts;
      if (user?.email) {
        const entry: RecentAccount = {
          id: user.id,
          email: user.email,
          name: profile?.name || user.email.split('@')[0],
          avatar_url: profile?.avatar_url ?? null,
          lastUsedAt: new Date().toISOString(),
        };
        updatedRecent = [
          entry,
          ...state.recentAccounts.filter((a) => a.email.toLowerCase() !== user.email!.toLowerCase()),
        ].slice(0, 5);
        persistRecentAccounts(updatedRecent);
      }
      return {
        user,
        profile,
        authChecked: true,
        recentAccounts: updatedRecent,
        isAdminSessionActive: user ? state.isAdminSessionActive : false,
      };
    });
  },

  setAdminSessionActive: (active) => set({ isAdminSessionActive: active }),

  setProfile: (profile) => {
    set((state) => {
      if (!state.user?.email || !profile) return { profile };
      const updatedRecent = state.recentAccounts.map((acc) =>
        acc.email.toLowerCase() === state.user!.email!.toLowerCase()
          ? { ...acc, name: profile.name || acc.name, avatar_url: profile.avatar_url }
          : acc
      );
      persistRecentAccounts(updatedRecent);
      return { profile, recentAccounts: updatedRecent };
    });
  },

  setHasApiKey: (exists, updatedAt = null) =>
    set({ hasApiKey: exists, apiKeyUpdatedAt: updatedAt }),

  setModels: async (models) => {
    set((state) => {
      const ids = models.map((m) => m.id);
      const { kept: newFallbacks, removed } = reconcileFallbackOrderWithRemoved(
        state.settings.fallbackOrder,
        models
      );
      const nextSelected =
        state.settings.selectedModel && ids.includes(state.settings.selectedModel)
          ? state.settings.selectedModel
          : ids[0] || '';

      const nextSettings: AppSettings = {
        ...state.settings,
        selectedModel: nextSelected,
        fallbackOrder: newFallbacks.filter((id) => id !== nextSelected),
      };
      persistSettings(nextSettings);
      return {
        models,
        settings: nextSettings,
        removedStaleBackupModels:
          removed.length > 0 ? removed : state.removedStaleBackupModels,
      };
    });
    await saveCachedValue(CACHED_MODELS_ID, models);
  },

  setModelsLoading: (modelsLoading) => set({ modelsLoading }),

  syncUnavailableModelsForKey: (apiKey) => {
    const clean = apiKey.trim();
    if (!clean) {
      set({ unavailableModels: [], unavailableKeyFingerprint: null });
      return;
    }
    const fp = getApiKeyFingerprint(clean);
    const hidden = getUnavailableModelsForKey(clean);
    set({ unavailableModels: hidden, unavailableKeyFingerprint: fp });
  },

  reconcileUnavailableModel: (unavailableModelId, apiKey) => {
    const clean = apiKey.trim();
    const normUnavailable = normalizeModelId(unavailableModelId);
    if (!clean || !normUnavailable) return;

    const fp = getApiKeyFingerprint(clean);
    const activeHidden = getUnavailableModelsForKey(clean);
    const state = get();
    const { available } = filterAvailableModelsForKey(state.models, activeHidden);
    const availableIds = new Set(available.map((m) => normalizeModelId(m.id)));

    const curSelectedNorm = normalizeModelId(state.settings.selectedModel);
    const curFallbacks = state.settings.fallbackOrder || [];
    const nextFallbacks = curFallbacks.filter(
      (id) => !activeHidden.includes(normalizeModelId(id))
    );

    let nextSelected = state.settings.selectedModel;
    let primaryReplacedWith: string | null = null;
    const removedBackup = curFallbacks.some((id) => normalizeModelId(id) === normUnavailable);

    if (curSelectedNorm === normUnavailable) {
      const replacement =
        nextFallbacks.find((id) => availableIds.has(normalizeModelId(id))) ||
        available[0]?.id ||
        '';
      if (replacement && normalizeModelId(replacement) !== normUnavailable) {
        nextSelected = replacement;
        primaryReplacedWith = replacement;
      }
    }

    const cleanedFallbacks = nextFallbacks.filter(
      (id) => normalizeModelId(id) !== normalizeModelId(nextSelected)
    );

    const changed =
      nextSelected !== state.settings.selectedModel ||
      JSON.stringify(cleanedFallbacks) !== JSON.stringify(state.settings.fallbackOrder);

    if (changed) {
      const nextSettings: AppSettings = {
        ...state.settings,
        selectedModel: nextSelected,
        fallbackOrder: cleanedFallbacks,
      };
      persistSettings(nextSettings);
      set({
        settings: nextSettings,
        unavailableModels: activeHidden,
        unavailableKeyFingerprint: fp,
      });
    } else {
      set({
        unavailableModels: activeHidden,
        unavailableKeyFingerprint: fp,
      });
    }

    const dedupeKey = `${fp}:${normUnavailable}`;
    if (!notifiedUnavailableForKey.has(dedupeKey) && (primaryReplacedWith || removedBackup)) {
      notifiedUnavailableForKey.add(dedupeKey);
      get().addToast({
        type: 'warning',
        title: `${normUnavailable} is unavailable for your key`,
        message: primaryReplacedWith
          ? `Switched primary model to ${primaryReplacedWith} and hid ${normUnavailable} for 24h.`
          : `Removed ${normUnavailable} from backups and hid it for 24h.`,
      });
    }
  },

  setProjects: (projects) => set({ projects }),
  setProjectsLoading: (projectsLoading) => set({ projectsLoading }),
  setLastSaveError: (lastSaveError) => set({ lastSaveError }),
  setLastExportError: (lastExportError) => set({ lastExportError }),
  setLastGenerationReport: (lastGenerationReport) => {
    if (!lastGenerationReport) {
      set({ lastGenerationReport: null });
      return;
    }
    const draft = get().draft;
    const sensitiveTexts = [
      draft.promptText,
      draft.scriptText,
      draft.uploadedTextContent,
      draft.originalInputText,
      draft.polishedInputText,
    ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    const savedRecord = saveGenerationReportToHistory(lastGenerationReport, {
      sensitiveTexts,
    });
    const sanitizedReport: EngineGenerationReport = {
      ...lastGenerationReport,
      createdAt: savedRecord.createdAt,
      verdict: savedRecord.verdict,
      verdictCategory: savedRecord.verdictCategory,
      ...(savedRecord.lastError ? { lastError: savedRecord.lastError } : {}),
      switchReasons: savedRecord.switchReasons,
      callTimeline: lastGenerationReport.callTimeline?.map((item, idx) => {
        const sanitizedItem = savedRecord.callTimeline[idx];
        return {
          ...item,
          ...(sanitizedItem
            ? {
                requestSent: sanitizedItem.requestSent,
                parseStatus: sanitizedItem.parseStatus,
                retries: sanitizedItem.retries,
                switches: sanitizedItem.switches,
                ...(sanitizedItem.error
                  ? { error: sanitizedItem.error }
                  : item.error
                    ? { error: redactSensitiveText(item.error, { sensitiveTexts }) }
                    : {}),
              }
            : {}),
        };
      }),
    };
    set({ lastGenerationReport: sanitizedReport });
  },

  loadSkillsFromDevice: async () => {
    if (typeof window === 'undefined') return;
    set({ skillsLoading: true });
    try {
      const localSkills = await loadLocalSkills();
      set({
        skills: sortActiveSkills(localSkills),
        skillsLoading: false,
      });
    } catch {
      set({ skillsLoading: false });
    }
  },

  upsertSkillInStore: (record) => {
    set((prev) => ({
      skills: sortActiveSkills([record, ...prev.skills.filter((s) => s.id !== record.id)]),
    }));
  },

  renameSkill: async (id, newName) => {
    const check = validateSkillName(newName);
    if (!check.valid) {
      return { ok: false, error: check.error || 'Skill name is required.' };
    }
    try {
      const updated = await renameLocalSkill(id, check.name);
      if (!updated) {
        return { ok: false, error: 'Skill not found on this device.' };
      }
      set((prev) => ({
        skills: sortActiveSkills([updated, ...prev.skills.filter((s) => s.id !== updated.id)]),
      }));
      return { ok: true, skill: updated };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not rename Skill.',
      };
    }
  },

  deleteSkill: async (id) => {
    const state = get();
    const shouldClearDraftSkill = state.draft.selectedSkillId === id;

    set((prev) => {
      const nextDraft = shouldClearDraftSkill
        ? { ...prev.draft, selectedSkillId: null }
        : prev.draft;
      if (shouldClearDraftSkill) {
        schedulePersistDraft(nextDraft);
      }
      return {
        skills: prev.skills.filter((s) => s.id !== id),
        draft: nextDraft,
      };
    });

    await deleteSkillAndSections(id).catch(() => undefined);
  },

  loadStylesFromDevice: async () => {
    if (typeof window === 'undefined') return;
    set({ stylesLoading: true });
    try {
      const localStyles = await loadLocalStyles();
      const sorted = sortStylesNewestFirst(localStyles);
      set((prev) => {
        const curStyleId = prev.draft.selectedStyleId;
        const missingStoredStyle =
          Boolean(curStyleId) && !sorted.some((st) => st.id === curStyleId);
        const nextDraft = missingStoredStyle
          ? { ...prev.draft, selectedStyleId: null }
          : prev.draft;
        if (missingStoredStyle) {
          schedulePersistDraft(nextDraft);
        }
        return {
          styles: sorted,
          stylesLoading: false,
          draft: nextDraft,
        };
      });
    } catch {
      set({ stylesLoading: false });
    }
  },

  importStyleCard: async (style) => {
    const existing = get().styles.find((s) => s.id === style.id);
    const saved = await saveLocalStyle({
      ...style,
      importedAt: existing?.importedAt || style.importedAt,
    });
    set((prev) => ({
      styles: sortStylesNewestFirst([saved, ...prev.styles.filter((s) => s.id !== saved.id)]),
    }));
    return saved;
  },

  deleteStyle: async (id) => {
    const state = get();
    const shouldClearDraftStyle = state.draft.selectedStyleId === id;

    set((prev) => {
      const nextDraft = shouldClearDraftStyle
        ? { ...prev.draft, selectedStyleId: null }
        : prev.draft;
      if (shouldClearDraftStyle) {
        schedulePersistDraft(nextDraft);
      }
      return {
        styles: prev.styles.filter((s) => s.id !== id),
        draft: nextDraft,
      };
    });

    await deleteLocalStyle(id).catch(() => undefined);
  },

  updateSettings: (partial) => {
    set((state) => {
      const merged = { ...state.settings, ...partial };
      if (partial.selectedModel && merged.fallbackOrder.includes(partial.selectedModel)) {
        merged.fallbackOrder = merged.fallbackOrder.filter((id) => id !== partial.selectedModel);
      }
      if (partial.quality !== undefined) {
        merged.reviewWithAi = partial.quality === 'best';
      } else if (partial.reviewWithAi !== undefined && partial.quality === undefined) {
        merged.quality = partial.reviewWithAi ? 'best' : 'fast';
      }
      persistSettings(merged);
      return { settings: merged };
    });
  },

  setDraft: (partial) => {
    let shouldClearCheckpoint = false;
    set((state) => {
      const prev = state.draft;
      const isArtifactCommit =
        'generatedVideoCode' in partial ||
        'generatedScene' in partial ||
        'timeline' in partial ||
        'generatedNarrations' in partial;

      const coreTopicChanged =
        (partial.promptText !== undefined && partial.promptText !== prev.promptText) ||
        (partial.scriptText !== undefined && partial.scriptText !== prev.scriptText) ||
        (partial.mode !== undefined && partial.mode !== prev.mode) ||
        (partial.uploadedImageId !== undefined && partial.uploadedImageId !== prev.uploadedImageId) ||
        (partial.uploadedTextContent !== undefined && partial.uploadedTextContent !== prev.uploadedTextContent) ||
        (partial.selectedSkillId !== undefined && partial.selectedSkillId !== prev.selectedSkillId) ||
        (partial.selectedStyleId !== undefined && partial.selectedStyleId !== prev.selectedStyleId) ||
        (partial.lookSetting !== undefined && partial.lookSetting !== (prev.lookSetting ?? 'auto'));

      const formatOrLengthChanged =
        !isArtifactCommit &&
        ((partial.aspect !== undefined && partial.aspect !== prev.aspect) ||
          (partial.duration !== undefined && partial.duration !== prev.duration) ||
          (partial.customDurationSeconds !== undefined &&
            partial.customDurationSeconds !== prev.customDurationSeconds));

      const shouldInvalidateOutputs = !isArtifactCommit && (coreTopicChanged || formatOrLengthChanged);
      if (coreTopicChanged || formatOrLengthChanged) {
        shouldClearCheckpoint = true;
      }

      const nextDraft: NewProjectDraft = shouldInvalidateOutputs
        ? {
            ...prev,
            ...partial,
            generatedScene: null,
            generatedVideoCode: null,
            generatedModelUsed: null,
            generatedNarrations: undefined,
            timeline: undefined,
            skillBrief: coreTopicChanged ? undefined : prev.skillBrief,
            directorNotes: undefined,
          }
        : { ...prev, ...partial };

      schedulePersistDraft(nextDraft);
      return { draft: nextDraft };
    });
    if (shouldClearCheckpoint) {
      clearActiveCheckpointRef();
    }
  },

  prefillFromTemplate: (template) => {
    clearActiveCheckpointRef();
    const nextDraft: NewProjectDraft = {
      ...DEFAULT_DRAFT,
      title: template.title,
      mode: template.mode,
      aspect: template.aspect,
      duration: template.duration,
      promptText: template.mode === 'idea' ? template.starterContent : '',
      scriptText: template.mode === 'script' ? template.starterContent : '',
      templateId: template.id,
      selectedSkillId: null,
      selectedStyleId: null,
    };
    schedulePersistDraft(nextDraft);
    set({ draft: nextDraft });
  },

  prefillFromProject: (project) => {
    clearActiveCheckpointRef();
    let sceneObj: Record<string, unknown> = {};
    if (typeof project.scene === 'string') {
      try {
        sceneObj = JSON.parse(project.scene) as Record<string, unknown>;
      } catch {
        sceneObj = { prompt: project.scene };
      }
    } else if (project.scene && typeof project.scene === 'object') {
      sceneObj = project.scene as Record<string, unknown>;
    }

    const durationIsPreset =
      project.duration === 'auto' ||
      project.duration === '15s' ||
      project.duration === '30s' ||
      project.duration === '60s';

    const parsedGenerated = sceneObj.generatedScene
      ? SceneDocumentSchema.safeParse(sceneObj.generatedScene)
      : null;

    const parsedVideoCode = sceneObj.generatedVideoCode
      ? GeneratedVideoCodeSchema.safeParse(sceneObj.generatedVideoCode)
      : null;

    const rawTimeline = sceneObj.timeline ?? (parsedVideoCode?.success ? parsedVideoCode.data.meta.timeline : undefined);
    const parsedTimeline = rawTimeline ? VoiceTimelineSchema.safeParse(rawTimeline) : null;
    const parsedCaptions = sceneObj.captions
      ? CaptionSettingsSchema.safeParse(sceneObj.captions)
      : null;

    const restoredSkillId =
      typeof sceneObj.skillId === 'string' && sceneObj.skillId ? sceneObj.skillId : null;

    const rawPrompt = typeof sceneObj.prompt === 'string' ? sceneObj.prompt : '';
    const rawScript = typeof sceneObj.script === 'string' ? sceneObj.script : '';
    const rawUploadedText =
      typeof sceneObj.uploadedTextPreview === 'string' ? sceneObj.uploadedTextPreview : '';

    const normalizedMode: NewProjectDraft['mode'] =
      project.mode === 'script'
        ? 'script'
        : project.mode === 'upload' && !rawPrompt.trim() && (rawScript.trim() || rawUploadedText.trim())
          ? 'script'
          : project.mode === 'upload'
            ? 'idea'
            : 'idea';

    const hydratedScriptText =
      rawScript || (normalizedMode === 'script' && !rawScript ? rawUploadedText : '');
    const hydratedPromptText =
      rawPrompt || (normalizedMode === 'idea' && !rawPrompt && project.mode === 'upload' ? rawUploadedText : '');

    const parsedMusic = sceneObj.music
      ? MusicTrackDataSchema.safeParse(sceneObj.music)
      : null;
    const parsedMusicLyrics = sceneObj.lyrics
      ? MusicLyricsDataSchema.safeParse(sceneObj.lyrics)
      : null;
    const parsedMusicLength = sceneObj.length
      ? MusicLengthSettingSchema.safeParse(sceneObj.length)
      : null;
    const isMusicProject = sceneObj.kind === 'music';

    set({
      draft: {
        id: project.id,
        title: project.title,
        mode: normalizedMode,
        aspect: project.aspect || '9:16',
        duration: durationIsPreset ? (project.duration as NewProjectDraft['duration']) : 'custom',
        customDurationSeconds:
          typeof sceneObj.customDurationSeconds === 'number'
            ? sceneObj.customDurationSeconds
            : parseInt(project.duration, 10) || 45,
        promptText: hydratedPromptText,
        scriptText: hydratedScriptText,
        uploadedFileName:
          typeof sceneObj.uploadedFileName === 'string' ? sceneObj.uploadedFileName : '',
        uploadedFileType:
          sceneObj.uploadedFileType === 'text' || sceneObj.uploadedFileType === 'image'
            ? sceneObj.uploadedFileType
            : null,
        uploadedImageId:
          typeof sceneObj.uploadedImageId === 'string' ? sceneObj.uploadedImageId : '',
        uploadedTextContent: rawUploadedText,
        uploadedImageDataUrl:
          typeof sceneObj.uploadedImagePreview === 'string' ? sceneObj.uploadedImagePreview : '',
        selectedSkillId: restoredSkillId,
        selectedStyleId:
          typeof sceneObj.selectedStyleId === 'string' && sceneObj.selectedStyleId.trim()
            ? sceneObj.selectedStyleId
            : null,
        lookSetting:
          sceneObj.lookSetting === '3d' || sceneObj.lookSetting === '2d'
            ? sceneObj.lookSetting
            : 'auto',
        skillId: restoredSkillId,
        skillNameSnapshot:
          typeof sceneObj.skillNameSnapshot === 'string' ? sceneObj.skillNameSnapshot : undefined,
        skillContentHash:
          typeof sceneObj.skillContentHash === 'string' ? sceneObj.skillContentHash : undefined,
        skillBrief:
          sceneObj.skillBrief && typeof sceneObj.skillBrief === 'object'
            ? (sceneObj.skillBrief as NewProjectDraft['skillBrief'])
            : undefined,
        skillPromptSnapshot:
          typeof sceneObj.skillPromptSnapshot === 'string'
            ? sceneObj.skillPromptSnapshot
            : undefined,
        originalInputText:
          typeof sceneObj.originalInputText === 'string' ? sceneObj.originalInputText : undefined,
        polishedInputText:
          typeof sceneObj.polishedInputText === 'string' ? sceneObj.polishedInputText : undefined,
        generatedScene: parsedGenerated?.success ? parsedGenerated.data : null,
        generatedVideoCode: parsedVideoCode?.success ? parsedVideoCode.data : null,
        generatedModelUsed:
          typeof sceneObj.generatedModelUsed === 'string'
            ? sceneObj.generatedModelUsed
            : project.model,
        generatedNarrations: Array.isArray(sceneObj.generatedNarrations)
          ? sceneObj.generatedNarrations.filter((v): v is string => typeof v === 'string')
          : undefined,
        timeline: parsedTimeline?.success ? parsedTimeline.data : undefined,
        captions: parsedCaptions?.success ? parsedCaptions.data : { ...DEFAULT_CAPTION_SETTINGS },
        directorNotes:
          sceneObj.directorNotes && typeof sceneObj.directorNotes === 'object'
            ? (sceneObj.directorNotes as NewProjectDraft['directorNotes'])
            : undefined,
        kind: isMusicProject ? 'music' : 'video',
        musicTrack: parsedMusic?.success ? parsedMusic.data : null,
        musicDirection:
          typeof sceneObj.direction === 'string' ? sceneObj.direction : '',
        musicLyrics: parsedMusicLyrics?.success ? parsedMusicLyrics.data.lines : [],
        musicLyricsLanguage: parsedMusicLyrics?.success
          ? parsedMusicLyrics.data.language
          : 'unknown',
        musicLyricsTiming: parsedMusicLyrics?.success ? parsedMusicLyrics.data.timing : [],
        musicLyricsSource: parsedMusicLyrics?.success ? parsedMusicLyrics.data.source : 'auto',
        musicSplitConfirmed: Boolean(isMusicProject && (parsedMusicLyrics?.success || sceneObj.direction)),
        musicReady: Boolean(
          isMusicProject &&
            parsedMusic?.success &&
            parsedMusic.data.analysis &&
            project.status === 'ready'
        ),
        musicRatio:
          sceneObj.ratio === '16:9' || project.aspect === '16:9' ? '16:9' : '9:16',
        musicLengthMode: parsedMusicLength?.success ? parsedMusicLength.data.mode : 'auto',
        musicCustomSeconds: parsedMusicLength?.success
          ? parsedMusicLength.data.seconds
          : parsedMusic?.success
            ? Math.round(parsedMusic.data.duration)
            : 60,
        musicPictures: Array.isArray(sceneObj.pictures)
          ? sceneObj.pictures
              .map((p) => UploadedPictureDataSchema.safeParse(p).data)
              .filter((p): p is UploadedPictureData => Boolean(p))
          : [],
        musicPlan: sceneObj.musicPlan
          ? MusicVideoPlanSchema.safeParse(sceneObj.musicPlan).data ?? null
          : null,
        musicSceneVisuals: Array.isArray(sceneObj.musicSceneVisuals)
          ? sceneObj.musicSceneVisuals
              .map((v) => MusicSceneVisualSummarySchema.safeParse(v).data)
              .filter((v): v is MusicSceneVisualSummary => Boolean(v))
          : [],
      },
    });
  },

  resetDraft: () => {
    clearPersistedDraft();
    clearActiveCheckpointRef();
    void clearDraftAudioSettings().catch(() => undefined);
    set({ draft: DEFAULT_DRAFT });
  },

  removeRecentAccount: (email) => {
    set((state) => {
      const next = state.recentAccounts.filter(
        (a) => a.email.toLowerCase() !== email.toLowerCase()
      );
      persistRecentAccounts(next);
      return { recentAccounts: next };
    });
  },

  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const item: ToastItem = { id, durationMs: 4500, ...toast };
    set((state) => ({ toasts: [...state.toasts.slice(-3), item] }));

    if (typeof window !== 'undefined' && item.durationMs !== 0) {
      setTimeout(() => {
        get().dismissToast(id);
      }, item.durationMs);
    }
  },

  dismissToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },

  clearLocalCaches: () => {
    set({ models: [], unavailableModels: [], unavailableKeyFingerprint: null });
  },
}));

