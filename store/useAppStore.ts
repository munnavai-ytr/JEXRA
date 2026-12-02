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
  ToastItem,
  VideoTemplate,
} from '@/lib/types';
import { SceneDocumentSchema } from '@/lib/sceneSchema';
import { loadCachedValue, saveCachedValue } from '@/lib/cryptoVault';

const SETTINGS_STORAGE_KEY = 'jexra_app_settings_v1';
const RECENT_ACCOUNTS_KEY = 'jexra_recent_accounts_v1';
const CACHED_MODELS_ID = 'gemini_models_cache_v1';

export function detectLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const lowCores = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4;
  return lowMemory || lowCores;
}

const DEFAULT_SETTINGS: AppSettings = {
  keyType: 'free',
  selectedModel: '',
  backupEnabled: true,
  retryCount: 2,
  fallbackOrder: [],
  defaultResolution: '720p',
  defaultFps: 24,
  lowEndMode: false,
  lowEndAutoDetected: false,
  quality: 'fast',
  reviewWithAi: false,
  theme: 'dark',
};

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
  generatedScene: null,
  generatedModelUsed: null,
};

interface AppState {
  // Hydration & Auth
  hydrated: boolean;
  authChecked: boolean;
  user: User | null;
  profile: Profile | null;
  recentAccounts: RecentAccount[];

  // BYOK & Models
  hasApiKey: boolean;
  apiKeyUpdatedAt: string | null;
  models: GeminiModel[];
  modelsLoading: boolean;

  // Projects
  projects: ProjectRecord[];
  projectsLoading: boolean;
  lastSaveError: SaveErrorInfo | null;
  lastExportError: ExportErrorInfo | null;
  lastGenerationReport: EngineGenerationReport | null;

  // Settings & Draft
  settings: AppSettings;
  draft: NewProjectDraft;

  // Toasts
  toasts: ToastItem[];

  // Actions
  hydrateFromDevice: () => Promise<void>;
  setAuthSession: (user: User | null, profile: Profile | null) => void;
  setProfile: (profile: Profile | null) => void;
  setHasApiKey: (exists: boolean, updatedAt?: string | null) => void;
  setModels: (models: GeminiModel[]) => Promise<void>;
  setModelsLoading: (loading: boolean) => void;
  setProjects: (projects: ProjectRecord[]) => void;
  setProjectsLoading: (loading: boolean) => void;
  setLastSaveError: (err: SaveErrorInfo | null) => void;
  setLastExportError: (err: ExportErrorInfo | null) => void;
  setLastGenerationReport: (report: EngineGenerationReport | null) => void;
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

export const useAppStore = create<AppState>((set, get) => ({
  hydrated: false,
  authChecked: false,
  user: null,
  profile: null,
  recentAccounts: [],

  hasApiKey: false,
  apiKeyUpdatedAt: null,
  models: [],
  modelsLoading: false,

  projects: [],
  projectsLoading: false,
  lastSaveError: null,
  lastExportError: null,
  lastGenerationReport: null,

  settings: DEFAULT_SETTINGS,
  draft: DEFAULT_DRAFT,

  toasts: [],

  hydrateFromDevice: async () => {
    if (typeof window === 'undefined') return;

    let loadedSettings: AppSettings = { ...DEFAULT_SETTINGS };
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppSettings>;
        const migratedQuality =
          parsed.quality === 'best' || parsed.quality === 'fast'
            ? parsed.quality
            : parsed.reviewWithAi === true
              ? 'best'
              : 'fast';
        loadedSettings = {
          ...DEFAULT_SETTINGS,
          ...parsed,
          quality: migratedQuality,
          reviewWithAi: migratedQuality === 'best',
        };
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

    const cachedModels = (await loadCachedValue<GeminiModel[]>(CACHED_MODELS_ID)) ?? [];

    set({
      settings: loadedSettings,
      recentAccounts: recent,
      models: cachedModels,
      hydrated: true,
    });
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
      };
    });
  },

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
      const existingOrder = state.settings.fallbackOrder.filter((id) => ids.includes(id));
      const newFallbacks = [
        ...existingOrder,
        ...ids.filter((id) => !existingOrder.includes(id)),
      ];
      const nextSelected =
        state.settings.selectedModel && ids.includes(state.settings.selectedModel)
          ? state.settings.selectedModel
          : ids[0] || '';

      const nextSettings: AppSettings = {
        ...state.settings,
        selectedModel: nextSelected,
        fallbackOrder: newFallbacks,
      };
      persistSettings(nextSettings);
      return { models, settings: nextSettings };
    });
    await saveCachedValue(CACHED_MODELS_ID, models);
  },

  setModelsLoading: (modelsLoading) => set({ modelsLoading }),

  setProjects: (projects) => set({ projects }),
  setProjectsLoading: (projectsLoading) => set({ projectsLoading }),
  setLastSaveError: (lastSaveError) => set({ lastSaveError }),
  setLastExportError: (lastExportError) => set({ lastExportError }),
  setLastGenerationReport: (lastGenerationReport) => set({ lastGenerationReport }),

  updateSettings: (partial) => {
    set((state) => {
      const merged = { ...state.settings, ...partial };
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
    set((state) => ({
      draft: { ...state.draft, ...partial },
    }));
  },

  prefillFromTemplate: (template) => {
    set({
      draft: {
        ...DEFAULT_DRAFT,
        title: template.title,
        mode: template.mode,
        aspect: template.aspect,
        duration: template.duration,
        promptText: template.mode === 'idea' ? template.starterContent : '',
        scriptText: template.mode === 'script' ? template.starterContent : '',
        templateId: template.id,
      },
    });
  },

  prefillFromProject: (project) => {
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

    set({
      draft: {
        id: project.id,
        title: project.title,
        mode: project.mode || 'idea',
        aspect: project.aspect || '9:16',
        duration: durationIsPreset ? (project.duration as NewProjectDraft['duration']) : 'custom',
        customDurationSeconds:
          typeof sceneObj.customDurationSeconds === 'number'
            ? sceneObj.customDurationSeconds
            : parseInt(project.duration, 10) || 45,
        promptText: typeof sceneObj.prompt === 'string' ? sceneObj.prompt : '',
        scriptText: typeof sceneObj.script === 'string' ? sceneObj.script : '',
        uploadedFileName:
          typeof sceneObj.uploadedFileName === 'string' ? sceneObj.uploadedFileName : '',
        uploadedFileType:
          sceneObj.uploadedFileType === 'text' || sceneObj.uploadedFileType === 'image'
            ? sceneObj.uploadedFileType
            : null,
        uploadedImageId:
          typeof sceneObj.uploadedImageId === 'string' ? sceneObj.uploadedImageId : '',
        uploadedTextContent:
          typeof sceneObj.uploadedTextPreview === 'string' ? sceneObj.uploadedTextPreview : '',
        uploadedImageDataUrl:
          typeof sceneObj.uploadedImagePreview === 'string' ? sceneObj.uploadedImagePreview : '',
        generatedScene: parsedGenerated?.success ? parsedGenerated.data : null,
        generatedModelUsed:
          typeof sceneObj.generatedModelUsed === 'string'
            ? sceneObj.generatedModelUsed
            : project.model,
      },
    });
  },

  resetDraft: () => set({ draft: DEFAULT_DRAFT }),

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
    set({ models: [] });
  },
}));
