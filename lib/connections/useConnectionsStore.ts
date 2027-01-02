'use client';

import { create } from 'zustand';
import type { ElevenLabsModelInfo } from './elevenlabs/models';
import type { ElevenLabsVoiceSummary } from './elevenlabs/browser/api';

export const CONNECTIONS_META_STORAGE_KEY = 'jexra-connections-meta-v1';

export type ConnectionStatus = 'disconnected' | 'connected' | 'problem';
export type ElevenConnectionMethod = 'apikey' | 'oauth' | null;

export interface SavedVoicePref {
  voiceId: string;
  voiceName: string;
  previewUrl?: string;
}

export interface ElevenLabsConnectionMeta {
  status: ConnectionStatus;
  method: ElevenConnectionMethod;
  last4: string | null;
  connectedAt: string | null;
  scope: string[];
  tokenExpiresAt: number | null;
  needsReconnect: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
  lastErrorDetails: string | null;
  modelsCache: ElevenLabsModelInfo[];
  modelsFetchedAt: string | null;
  voicesCache: ElevenLabsVoiceSummary[];
  voicesFetchedAt: string | null;
  voiceByLanguage: Record<string, SavedVoicePref>;
}

interface PersistedConnectionsPayload {
  v: 1;
  elevenlabs: ElevenLabsConnectionMeta;
}

const DEFAULT_ELEVENLABS_META: ElevenLabsConnectionMeta = {
  status: 'disconnected',
  method: null,
  last4: null,
  connectedAt: null,
  scope: [],
  tokenExpiresAt: null,
  needsReconnect: false,
  lastVerifiedAt: null,
  lastError: null,
  lastErrorDetails: null,
  modelsCache: [],
  modelsFetchedAt: null,
  voicesCache: [],
  voicesFetchedAt: null,
  voiceByLanguage: {},
};

function sanitizePersistedMeta(raw: unknown): ElevenLabsConnectionMeta {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ELEVENLABS_META };
  const obj = raw as Record<string, unknown>;

  const status: ConnectionStatus =
    obj.status === 'connected' || obj.status === 'problem' ? obj.status : 'disconnected';
  const last4 = typeof obj.last4 === 'string' ? obj.last4.slice(0, 8) : null;
  const method: ElevenConnectionMethod =
    obj.method === 'oauth' || obj.method === 'apikey'
      ? obj.method
      : status === 'connected' && last4
        ? 'apikey'
        : null;

  const voiceByLanguage: Record<string, SavedVoicePref> = {};
  if (obj.voiceByLanguage && typeof obj.voiceByLanguage === 'object') {
    for (const [lang, val] of Object.entries(obj.voiceByLanguage as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const v = val as Record<string, unknown>;
      if (typeof v.voiceId === 'string' && typeof v.voiceName === 'string') {
        voiceByLanguage[lang] = {
          voiceId: v.voiceId,
          voiceName: v.voiceName,
          ...(typeof v.previewUrl === 'string' ? { previewUrl: v.previewUrl } : {}),
        };
      }
    }
  }

  return {
    status,
    method,
    last4,
    connectedAt: typeof obj.connectedAt === 'string' ? obj.connectedAt : null,
    scope: Array.isArray(obj.scope)
      ? obj.scope.filter((s): s is string => typeof s === 'string')
      : [],
    tokenExpiresAt:
      typeof obj.tokenExpiresAt === 'number' && Number.isFinite(obj.tokenExpiresAt)
        ? obj.tokenExpiresAt
        : null,
    needsReconnect: Boolean(obj.needsReconnect),
    lastVerifiedAt: typeof obj.lastVerifiedAt === 'string' ? obj.lastVerifiedAt : null,
    lastError: typeof obj.lastError === 'string' ? obj.lastError : null,
    lastErrorDetails:
      typeof obj.lastErrorDetails === 'string' ? obj.lastErrorDetails : null,
    modelsCache: Array.isArray(obj.modelsCache)
      ? (obj.modelsCache as ElevenLabsModelInfo[])
      : [],
    modelsFetchedAt: typeof obj.modelsFetchedAt === 'string' ? obj.modelsFetchedAt : null,
    voicesCache: Array.isArray(obj.voicesCache)
      ? (obj.voicesCache as ElevenLabsVoiceSummary[])
      : [],
    voicesFetchedAt: typeof obj.voicesFetchedAt === 'string' ? obj.voicesFetchedAt : null,
    voiceByLanguage,
  };
}

function readFromStorage(): ElevenLabsConnectionMeta {
  if (typeof window === 'undefined') return { ...DEFAULT_ELEVENLABS_META };
  try {
    const raw = window.localStorage.getItem(CONNECTIONS_META_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ELEVENLABS_META };
    const parsed = JSON.parse(raw) as Partial<PersistedConnectionsPayload>;
    if (!parsed || parsed.v !== 1) return { ...DEFAULT_ELEVENLABS_META };
    return sanitizePersistedMeta(parsed.elevenlabs);
  } catch {
    return { ...DEFAULT_ELEVENLABS_META };
  }
}

function writeToStorage(meta: ElevenLabsConnectionMeta): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: PersistedConnectionsPayload = { v: 1, elevenlabs: meta };
    window.localStorage.setItem(CONNECTIONS_META_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage limits
  }
}

export function isElevenMetaConnected(meta: ElevenLabsConnectionMeta): boolean {
  if (meta.status !== 'connected' || meta.needsReconnect) return false;
  if (meta.method === 'oauth') return true;
  return Boolean(meta.last4);
}

interface ConnectionsStoreState {
  hydrated: boolean;
  elevenlabs: ElevenLabsConnectionMeta;
  hydrate: () => void;
  syncFromStorage: () => void;
  setElevenLabsConnected: (input: {
    method?: 'apikey' | 'oauth';
    last4?: string | null;
    connectedAt?: string;
    scope?: string[];
    tokenExpiresAt?: number | null;
    models?: ElevenLabsModelInfo[];
    voices?: ElevenLabsVoiceSummary[];
  }) => void;
  setElevenLabsProblem: (input: {
    message: string;
    details?: string | null;
    last4?: string | null;
  }) => void;
  setElevenLabsNeedsReconnect: (message?: string) => void;
  setElevenLabsTokenExpiry: (expiresAt: number | null) => void;
  setElevenLabsCatalog: (input: {
    models?: ElevenLabsModelInfo[];
    voices?: ElevenLabsVoiceSummary[];
  }) => void;
  setPreferredVoiceForLanguage: (languageCode: string, voice: SavedVoicePref) => void;
  clearElevenLabs: () => void;
}

export const useConnectionsStore = create<ConnectionsStoreState>((set, get) => ({
  hydrated: false,
  elevenlabs: { ...DEFAULT_ELEVENLABS_META },

  hydrate: () => {
    const meta = readFromStorage();
    set({ hydrated: true, elevenlabs: meta });
  },

  syncFromStorage: () => {
    const meta = readFromStorage();
    set({ hydrated: true, elevenlabs: meta });
  },

  setElevenLabsConnected: ({
    method = 'apikey',
    last4 = null,
    connectedAt,
    scope,
    tokenExpiresAt,
    models,
    voices,
  }) => {
    const now = new Date().toISOString();
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      status: 'connected',
      method,
      last4: method === 'oauth' ? null : last4 ? last4.slice(-4) : prev.last4,
      connectedAt: connectedAt ?? now,
      scope: method === 'oauth' ? (scope ?? prev.scope) : [],
      tokenExpiresAt: method === 'oauth' ? (tokenExpiresAt ?? null) : null,
      needsReconnect: false,
      lastVerifiedAt: now,
      lastError: null,
      lastErrorDetails: null,
      ...(models ? { modelsCache: models, modelsFetchedAt: now } : {}),
      ...(voices ? { voicesCache: voices, voicesFetchedAt: now } : {}),
    };
    writeToStorage(next);
    set({ hydrated: true, elevenlabs: next });
  },

  setElevenLabsProblem: ({ message, details = null, last4 }) => {
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      status: 'problem',
      last4: last4 !== undefined ? last4 : prev.last4,
      lastError: message,
      lastErrorDetails: details,
    };
    writeToStorage(next);
    set({ hydrated: true, elevenlabs: next });
  },

  setElevenLabsNeedsReconnect: (
    message = 'Your ElevenLabs sign-in expired — sign in again.'
  ) => {
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      status: 'problem',
      method: prev.method ?? 'oauth',
      tokenExpiresAt: null,
      needsReconnect: true,
      lastError: message,
      lastErrorDetails: null,
    };
    writeToStorage(next);
    set({ hydrated: true, elevenlabs: next });
  },

  setElevenLabsTokenExpiry: (expiresAt) => {
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      tokenExpiresAt: expiresAt,
      needsReconnect: false,
    };
    writeToStorage(next);
    set({ elevenlabs: next });
  },

  setElevenLabsCatalog: ({ models, voices }) => {
    const now = new Date().toISOString();
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      ...(models ? { modelsCache: models, modelsFetchedAt: now } : {}),
      ...(voices ? { voicesCache: voices, voicesFetchedAt: now } : {}),
    };
    writeToStorage(next);
    set({ elevenlabs: next });
  },

  setPreferredVoiceForLanguage: (languageCode, voice) => {
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      voiceByLanguage: {
        ...prev.voiceByLanguage,
        [languageCode.toLowerCase()]: voice,
      },
    };
    writeToStorage(next);
    set({ elevenlabs: next });
  },

  clearElevenLabs: () => {
    const fresh: ElevenLabsConnectionMeta = { ...DEFAULT_ELEVENLABS_META };
    writeToStorage(fresh);
    set({ hydrated: true, elevenlabs: fresh });
  },
}));

/**
 * Listens for cross-window `storage` events, tab visibility, and window focus
 * so a window that started OAuth updates automatically once the callback finishes.
 */
export function installConnectionsWindowSync(): () => void {
  if (typeof window === 'undefined') return () => {};
  const sync = () => useConnectionsStore.getState().syncFromStorage();
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === CONNECTIONS_META_STORAGE_KEY) {
      sync();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') sync();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', sync);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', sync);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
