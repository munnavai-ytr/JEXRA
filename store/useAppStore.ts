'use client';

import { create } from 'zustand';
import type { User } from '@supabase/supabase-js';
import {
  AppSettings,
  Profile,
  ProjectRecord,
  RecentAccount,
  SaveErrorInfo,
  ToastItem,
} from '@/lib/types';
import {
  DEFAULT_APP_SETTINGS,
  parseAndMigrateSettingsJson,
} from '@/lib/settingsMigration';

const SETTINGS_STORAGE_KEY = 'jexra_app_settings_v1';
const RECENT_ACCOUNTS_KEY = 'jexra_recent_accounts_v1';

export function detectLowEndDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const lowCores = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4;
  return lowMemory || lowCores;
}

const DEFAULT_SETTINGS: AppSettings = DEFAULT_APP_SETTINGS;

interface AppState {
  // Hydration & Auth
  hydrated: boolean;
  authChecked: boolean;
  user: User | null;
  profile: Profile | null;
  recentAccounts: RecentAccount[];
  isAdminSessionActive: boolean;

  // Projects
  projects: ProjectRecord[];
  projectsLoading: boolean;
  lastSaveError: SaveErrorInfo | null;

  // Settings
  settings: AppSettings;

  // Toasts
  toasts: ToastItem[];

  // Actions
  hydrateFromDevice: () => Promise<void>;
  setAuthSession: (user: User | null, profile: Profile | null) => void;
  setAdminSessionActive: (active: boolean) => void;
  setProfile: (profile: Profile | null) => void;
  setProjects: (projects: ProjectRecord[]) => void;
  setProjectsLoading: (loading: boolean) => void;
  setLastSaveError: (err: SaveErrorInfo | null) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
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
  isAdminSessionActive: false,

  projects: [],
  projectsLoading: false,
  lastSaveError: null,

  settings: DEFAULT_SETTINGS,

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
        const parsed: unknown = JSON.parse(rawRecent);
        recent = Array.isArray(parsed) ? (parsed as RecentAccount[]) : [];
      }
    } catch {
      recent = [];
    }

    set({
      settings: loadedSettings,
      recentAccounts: recent,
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

  setProjects: (projects) => set({ projects }),
  setProjectsLoading: (projectsLoading) => set({ projectsLoading }),
  setLastSaveError: (lastSaveError) => set({ lastSaveError }),

  updateSettings: (partial) => {
    set((state) => {
      const merged = { ...state.settings, ...partial };
      persistSettings(merged);
      return { settings: merged };
    });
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
    set((state) => {
      const base = item.groupKey
        ? state.toasts.filter((t) => t.groupKey !== item.groupKey)
        : state.toasts;
      return { toasts: [...base.slice(-3), item] };
    });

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
    // No cached model state remains; keep action for Settings storage clear compatibility
  },
}));
