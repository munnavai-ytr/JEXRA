'use client';

import { create } from 'zustand';
import type { ElevenLabsModelInfo } from './elevenlabs/models';
import type { ElevenLabsVoiceSummary } from './elevenlabs/browser/api';

const STORAGE_KEY = 'jexra-connections-meta-v1';

export type ConnectionStatus = 'disconnected' | 'connected' | 'problem';

export interface SavedVoicePref {
  voiceId: string;
  voiceName: string;
  previewUrl?: string;
}

export interface ElevenLabsConnectionMeta {
  status: ConnectionStatus;
  last4: string | null;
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
  last4: null,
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
    last4: typeof obj.last4 === 'string' ? obj.last4.slice(0, 8) : null,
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
    const raw = window.localStorage.getItem(STORAGE_KEY);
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
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage limits
  }
}

interface ConnectionsStoreState {
  hydrated: boolean;
  elevenlabs: ElevenLabsConnectionMeta;
  hydrate: () => void;
  setElevenLabsConnected: (input: {
    last4: string;
    models: ElevenLabsModelInfo[];
    voices: ElevenLabsVoiceSummary[];
  }) => void;
  setElevenLabsProblem: (input: {
    message: string;
    details?: string | null;
    last4?: string | null;
  }) => void;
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

  setElevenLabsConnected: ({ last4, models, voices }) => {
    const now = new Date().toISOString();
    const prev = get().elevenlabs;
    const next: ElevenLabsConnectionMeta = {
      ...prev,
      status: 'connected',
      last4: last4.slice(-4),
      lastVerifiedAt: now,
      lastError: null,
      lastErrorDetails: null,
      modelsCache: models,
      modelsFetchedAt: now,
      voicesCache: voices,
      voicesFetchedAt: now,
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
