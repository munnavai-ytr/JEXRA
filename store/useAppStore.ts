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
  SkillInput,
  SkillRecord,
  SkillSyncStatus,
  ToastItem,
  VideoTemplate,
} from '@/lib/types';
import { SceneDocumentSchema } from '@/lib/sceneSchema';
import {
  loadCachedValue,
  loadLocalSkillsRaw,
  saveCachedValue,
} from '@/lib/cryptoVault';
import {
  createSkillRecord,
  SKILL_LIMITS,
  validateSkillInput,
} from '@/lib/skills';
import { markSkillTombstone } from '@/lib/skillsSync';
import {
  hasSupabaseEnv,
  saveSkillWithLocalMirror,
  syncUserSkillsWithLocalMirror,
} from '@/services/supabase';

const SETTINGS_STORAGE_KEY = 'jexra_app_settings_v1';
const RECENT_ACCOUNTS_KEY = 'jexra_recent_accounts_v1';
const NEW_PROJECT_DRAFT_KEY = 'jexra_new_project_draft_v1';
const CACHED_MODELS_ID = 'gemini_models_cache_v1';

let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;

interface PersistedDraftFields {
  title: string;
  mode: NewProjectDraft['mode'];
  aspect: NewProjectDraft['aspect'];
  duration: NewProjectDraft['duration'];
  customDurationSeconds: number;
  promptText: string;
  scriptText: string;
  selectedSkillId?: string | null;
  templateId?: string;
}

function schedulePersistDraft(draft: NewProjectDraft) {
  if (typeof window === 'undefined') return;
  if (draftSaveTimer) clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    try {
      const payload: PersistedDraftFields = {
        title: draft.title,
        mode: draft.mode,
        aspect: draft.aspect,
        duration: draft.duration,
        customDurationSeconds: draft.customDurationSeconds,
        promptText: draft.promptText,
        scriptText: draft.scriptText,
        selectedSkillId: draft.selectedSkillId ?? null,
        templateId: draft.templateId,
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
  selectedSkillId: null,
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

  // Skills
  skills: SkillRecord[];
  skillsLoading: boolean;
  skillsSyncStatus: SkillSyncStatus;
  skillsSyncError: string | null;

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
  loadSkillsFromDevice: () => Promise<void>;
  syncSkills: () => Promise<void>;
  createOrUpdateSkill: (
    input: SkillInput,
    existingId?: string | null
  ) => Promise<{
    ok: boolean;
    skill?: SkillRecord;
    error?: string;
    fieldErrors?: Record<string, string>;
  }>;
  duplicateSkill: (
    id: string
  ) => Promise<{ ok: boolean; skill?: SkillRecord; error?: string }>;
  deleteSkill: (id: string) => Promise<void>;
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

  hasApiKey: false,
  apiKeyUpdatedAt: null,
  models: [],
  modelsLoading: false,

  projects: [],
  projectsLoading: false,
  lastSaveError: null,
  lastExportError: null,
  lastGenerationReport: null,

  skills: [],
  skillsLoading: false,
  skillsSyncStatus: 'local',
  skillsSyncError: null,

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

    let restoredDraft: NewProjectDraft | null = null;
    try {
      const cur = get().draft;
      const isCleanDraft =
        !cur.id &&
        !cur.generatedScene &&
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
            title: typeof parsedDraft.title === 'string' ? parsedDraft.title : '',
            mode:
              parsedDraft.mode === 'idea' ||
              parsedDraft.mode === 'script' ||
              parsedDraft.mode === 'upload'
                ? parsedDraft.mode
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
            selectedSkillId:
              typeof parsedDraft.selectedSkillId === 'string' ? parsedDraft.selectedSkillId : null,
            templateId: typeof parsedDraft.templateId === 'string' ? parsedDraft.templateId : undefined,
          };
        }
      }
    } catch {
      restoredDraft = null;
    }

    const cachedModels = (await loadCachedValue<GeminiModel[]>(CACHED_MODELS_ID)) ?? [];

    set((state) => ({
      settings: loadedSettings,
      recentAccounts: recent,
      models: cachedModels,
      draft: restoredDraft ?? state.draft,
      hydrated: true,
    }));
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

  loadSkillsFromDevice: async () => {
    if (typeof window === 'undefined') return;
    set({ skillsLoading: true });
    try {
      const userId = get().user?.id;
      const raw = await loadLocalSkillsRaw(userId);
      const active = sortActiveSkills(raw);
      const allSynced = active.length > 0 && active.every((s) => s.synced);
      const hasSyncErr = active.some((s) => Boolean(s.syncError));
      set({
        skills: active,
        skillsLoading: false,
        skillsSyncStatus: hasSyncErr ? 'error' : allSynced && userId ? 'synced' : 'local',
      });
    } catch {
      set({ skillsLoading: false });
    }
  },

  syncSkills: async () => {
    const userId = get().user?.id;
    if (!userId || !hasSupabaseEnv()) {
      await get().loadSkillsFromDevice();
      set({ skillsSyncStatus: 'local', skillsSyncError: null });
      return;
    }

    set({ skillsSyncStatus: 'syncing', skillsSyncError: null });
    const res = await syncUserSkillsWithLocalMirror(userId);
    set({
      skills: sortActiveSkills(res.activeSkills),
      skillsSyncStatus: res.syncStatus,
      skillsSyncError: res.error?.message || null,
    });
  },

  createOrUpdateSkill: async (input, existingId) => {
    const state = get();
    const validation = validateSkillInput(input, state.skills, existingId);
    if (!validation.valid || !validation.normalized) {
      const firstErr =
        validation.errors.limit ||
        validation.errors.name ||
        validation.errors.description ||
        validation.errors.category ||
        validation.errors.targetPlatform ||
        validation.errors.polishingPrompt ||
        'Please check Skill details.';
      return {
        ok: false,
        error: firstErr,
        fieldErrors: validation.errors as Record<string, string>,
      };
    }

    const userId = state.user?.id ?? null;
    const nowIso = new Date().toISOString();
    const existing = existingId ? state.skills.find((s) => s.id === existingId) : undefined;

    const candidate: SkillRecord = existing
      ? {
          ...existing,
          ...validation.normalized,
          userId: userId ?? existing.userId ?? 'guest',
          updatedAt: nowIso,
          deleted: false,
          synced: false,
          syncError: undefined,
        }
      : createSkillRecord(validation.normalized, { userId, nowIso });

    // Optimistic local state update first so UI reacts cleanly
    set((prev) => {
      const filtered = prev.skills.filter((s) => s.id !== candidate.id);
      return {
        skills: sortActiveSkills([candidate, ...filtered]),
        skillsSyncStatus: userId && hasSupabaseEnv() ? 'syncing' : 'local',
        skillsSyncError: null,
      };
    });

    const res = await saveSkillWithLocalMirror(userId, candidate);
    set((prev) => {
      const without = prev.skills.filter((s) => s.id !== candidate.id && s.id !== res.record.id);
      return {
        skills: sortActiveSkills([res.record, ...without]),
        skillsSyncStatus: res.syncStatus,
        skillsSyncError: res.error?.message || null,
      };
    });

    return { ok: true, skill: res.record };
  },

  duplicateSkill: async (id) => {
    const state = get();
    const source = state.skills.find((s) => s.id === id && !s.deleted);
    if (!source) {
      return { ok: false, error: 'Skill not found.' };
    }
    const activeCount = state.skills.filter((s) => !s.deleted).length;
    if (activeCount >= SKILL_LIMITS.maxSkills) {
      return {
        ok: false,
        error: `You can save up to ${SKILL_LIMITS.maxSkills} Skills. Delete one to add another.`,
      };
    }

    const copyName = `${source.name.slice(0, SKILL_LIMITS.nameMax - 7)} (Copy)`.trim();
    const res = await get().createOrUpdateSkill({
      name: copyName,
      description: source.description,
      category: source.category,
      targetPlatform: source.targetPlatform,
      polishingPrompt: source.polishingPrompt,
    });
    return res.ok && res.skill
      ? { ok: true, skill: res.skill }
      : { ok: false, error: res.error || 'Could not duplicate Skill.' };
  },

  deleteSkill: async (id) => {
    const state = get();
    const target = state.skills.find((s) => s.id === id);
    if (!target) return;

    const tombstone = markSkillTombstone(target);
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
        skillsSyncStatus: state.user?.id && hasSupabaseEnv() ? 'syncing' : 'local',
        skillsSyncError: null,
      };
    });

    const res = await saveSkillWithLocalMirror(state.user?.id ?? null, tombstone);
    set({
      skillsSyncStatus: res.syncStatus,
      skillsSyncError: res.error?.message || null,
    });
  },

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
    set((state) => {
      const nextDraft = { ...state.draft, ...partial };
      schedulePersistDraft(nextDraft);
      return { draft: nextDraft };
    });
  },

  prefillFromTemplate: (template) => {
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
    };
    schedulePersistDraft(nextDraft);
    set({ draft: nextDraft });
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

    const restoredSkillId =
      typeof sceneObj.skillId === 'string' && sceneObj.skillId ? sceneObj.skillId : null;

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
        selectedSkillId: restoredSkillId,
        skillId: restoredSkillId,
        skillNameSnapshot:
          typeof sceneObj.skillNameSnapshot === 'string' ? sceneObj.skillNameSnapshot : undefined,
        skillPromptSnapshot:
          typeof sceneObj.skillPromptSnapshot === 'string'
            ? sceneObj.skillPromptSnapshot
            : undefined,
        originalInputText:
          typeof sceneObj.originalInputText === 'string' ? sceneObj.originalInputText : undefined,
        polishedInputText:
          typeof sceneObj.polishedInputText === 'string' ? sceneObj.polishedInputText : undefined,
        generatedScene: parsedGenerated?.success ? parsedGenerated.data : null,
        generatedModelUsed:
          typeof sceneObj.generatedModelUsed === 'string'
            ? sceneObj.generatedModelUsed
            : project.model,
      },
    });
  },

  resetDraft: () => {
    clearPersistedDraft();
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
    set({ models: [] });
  },
}));

