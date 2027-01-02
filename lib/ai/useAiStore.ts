import { create } from 'zustand';
import { sanitizeCustomConfig } from './adapters';
import { createChatClient } from './client';
import {
  deleteKey as defaultDeleteKey,
  extractLast4,
  KeyMeta,
  readKey as defaultReadKey,
  saveKey as defaultSaveKey,
} from './keyVault';
import {
  CUSTOM_PROVIDER_ID,
  CustomProviderConfig,
  getProviderById,
  normalizeBaseUrl,
  ResolvedProvider,
} from './providers';
import type { ChatClient, ModelInfo } from './types';
import { createTrackedClient } from './usageLedger';

export type { KeyMeta } from './keyVault';

export const AI_STORE_STORAGE_KEY = 'jexra_ai_v1';
export const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_CACHED_MODELS_PER_KEY = 500;

export interface CachedModelList {
  at: number;
  models: ModelInfo[];
}

export interface PersistedAiState {
  keys: KeyMeta[];
  activeKeyId: string | null;
  modelByKey: Record<string, string>;
  favoriteModels: string[];
  modelCache: Record<string, CachedModelList>;
}

export interface AddKeyInput {
  id?: string;
  providerId: string;
  label?: string;
  baseUrl?: string;
  custom?: CustomProviderConfig;
  plaintext: string;
  model?: string;
  lastTestOk?: boolean;
}

export interface AiStoreState extends PersistedAiState {
  hydrated: boolean;
  hydrate: () => void;
  addKey: (input: AddKeyInput) => Promise<KeyMeta>;
  updateKeyMeta: (
    id: string,
    partial: Partial<Pick<KeyMeta, 'label' | 'lastTestOk' | 'lastUsedAt' | 'baseUrl' | 'custom'>>
  ) => void;
  removeKey: (id: string) => Promise<void>;
  setActiveKey: (id: string | null) => void;
  setModel: (keyId: string, modelId: string) => void;
  toggleFavorite: (modelId: string) => void;
  setCachedModels: (keyId: string, models: ModelInfo[], at?: number) => void;
  getCachedModels: (keyId: string, now?: number) => ModelInfo[] | null;
  refreshModels: (keyId: string, signal?: AbortSignal) => Promise<ModelInfo[]>;
  getActiveClient: () => Promise<{ client: ChatClient; model: string; keyId: string } | null>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface AiStoreDeps {
  vault?: {
    saveKey: (meta: KeyMeta, plaintext: string) => Promise<void>;
    readKey: (id: string) => Promise<string | null>;
    deleteKey: (id: string) => Promise<void>;
  };
  storage?: StorageLike | null;
  now?: () => number;
  fetchImpl?: typeof fetch;
  makeId?: () => string;
}

const EMPTY_PERSISTED: PersistedAiState = {
  keys: [],
  activeKeyId: null,
  modelByKey: {},
  favoriteModels: [],
  modelCache: {},
};

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function defaultMakeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `key_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readPersisted(storage: StorageLike | null): PersistedAiState {
  if (!storage) return { ...EMPTY_PERSISTED, keys: [], modelByKey: {}, favoriteModels: [], modelCache: {} };
  try {
    const raw = storage.getItem(AI_STORE_STORAGE_KEY);
    if (!raw) return { ...EMPTY_PERSISTED, keys: [], modelByKey: {}, favoriteModels: [], modelCache: {} };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...EMPTY_PERSISTED, keys: [], modelByKey: {}, favoriteModels: [], modelCache: {} };
    }
    const obj = parsed as Record<string, unknown>;

    const keys: KeyMeta[] = [];
    if (Array.isArray(obj.keys)) {
      for (const k of obj.keys) {
        if (!k || typeof k !== 'object') continue;
        const m = k as Record<string, unknown>;
        if (
          typeof m.id !== 'string' ||
          typeof m.providerId !== 'string' ||
          typeof m.label !== 'string' ||
          typeof m.last4 !== 'string' ||
          typeof m.createdAt !== 'number'
        ) {
          continue;
        }
        const cleanCustom = sanitizeCustomConfig(m.custom);
        const meta: KeyMeta = {
          id: m.id,
          providerId: m.providerId,
          label: m.label,
          last4: m.last4,
          createdAt: m.createdAt,
        };
        if (typeof m.baseUrl === 'string' && m.baseUrl.trim()) {
          meta.baseUrl = m.baseUrl;
        }
        if (cleanCustom) {
          meta.custom = cleanCustom;
        }
        if (typeof m.lastUsedAt === 'number') {
          meta.lastUsedAt = m.lastUsedAt;
        }
        if (typeof m.lastTestOk === 'boolean') {
          meta.lastTestOk = m.lastTestOk;
        }
        keys.push(meta);
      }
    }

    const validIds = new Set(keys.map((k) => k.id));
    const activeKeyId =
      typeof obj.activeKeyId === 'string' && validIds.has(obj.activeKeyId)
        ? obj.activeKeyId
        : keys[0]?.id ?? null;

    const modelByKey: Record<string, string> = {};
    if (obj.modelByKey && typeof obj.modelByKey === 'object') {
      for (const [k, v] of Object.entries(obj.modelByKey as Record<string, unknown>)) {
        if (validIds.has(k) && typeof v === 'string' && v.trim()) {
          modelByKey[k] = v.trim();
        }
      }
    }

    const favoriteModels = Array.isArray(obj.favoriteModels)
      ? obj.favoriteModels.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
      : [];

    const modelCache: Record<string, CachedModelList> = {};
    if (obj.modelCache && typeof obj.modelCache === 'object') {
      for (const [k, v] of Object.entries(obj.modelCache as Record<string, unknown>)) {
        if (!validIds.has(k) || !v || typeof v !== 'object') continue;
        const entry = v as Record<string, unknown>;
        if (typeof entry.at === 'number' && Array.isArray(entry.models)) {
          modelCache[k] = {
            at: entry.at,
            models: (entry.models as ModelInfo[]).slice(0, MAX_CACHED_MODELS_PER_KEY),
          };
        }
      }
    }

    return { keys, activeKeyId, modelByKey, favoriteModels, modelCache };
  } catch {
    return { ...EMPTY_PERSISTED, keys: [], modelByKey: {}, favoriteModels: [], modelCache: {} };
  }
}

function writePersisted(storage: StorageLike | null, state: PersistedAiState): void {
  if (!storage) return;
  try {
    const safePayload: PersistedAiState = {
      keys: state.keys.map((k) => {
        const cleanCustom = sanitizeCustomConfig(k.custom);
        return {
          id: k.id,
          providerId: k.providerId,
          label: k.label,
          baseUrl: k.baseUrl,
          ...(cleanCustom ? { custom: cleanCustom } : {}),
          last4: k.last4,
          createdAt: k.createdAt,
          lastUsedAt: k.lastUsedAt,
          lastTestOk: k.lastTestOk,
        };
      }),
      activeKeyId: state.activeKeyId,
      modelByKey: state.modelByKey,
      favoriteModels: state.favoriteModels,
      modelCache: state.modelCache,
    };
    storage.setItem(AI_STORE_STORAGE_KEY, JSON.stringify(safePayload));
  } catch {
    // Ignore quota or blocked-storage errors
  }
}

function resolveProviderConfig(meta: KeyMeta): ResolvedProvider {
  const known = getProviderById(meta.providerId);
  if (known && meta.providerId !== CUSTOM_PROVIDER_ID) {
    return known;
  }
  const cleanCustom = sanitizeCustomConfig(meta.custom);
  return {
    id: meta.providerId,
    baseUrl: normalizeBaseUrl(meta.baseUrl || '', cleanCustom?.apiFormat),
    ...(cleanCustom ? { custom: cleanCustom } : {}),
  };
}

export function createAiStore(deps: AiStoreDeps = {}) {
  const vault = deps.vault ?? {
    saveKey: defaultSaveKey,
    readKey: defaultReadKey,
    deleteKey: defaultDeleteKey,
  };
  const nowFn = deps.now ?? (() => Date.now());
  const makeId = deps.makeId ?? defaultMakeId;
  const resolveStorage = () => (deps.storage !== undefined ? deps.storage : defaultStorage());

  const persistFrom = (state: AiStoreState) => {
    writePersisted(resolveStorage(), state);
  };

  return create<AiStoreState>((set, get) => ({
    ...EMPTY_PERSISTED,
    hydrated: false,

    hydrate: () => {
      const loaded = readPersisted(resolveStorage());
      set({
        ...loaded,
        hydrated: true,
      });
    },

    addKey: async (input: AddKeyInput) => {
      const trimmedSecret = input.plaintext.trim();
      const providerDef = getProviderById(input.providerId);
      const defaultLabel = providerDef ? providerDef.name : 'Custom';
      const cleanCustom = sanitizeCustomConfig(input.custom);
      const defaultModel = input.model?.trim() || cleanCustom?.modelId?.trim();
      const meta: KeyMeta = {
        id: input.id || makeId(),
        providerId: input.providerId,
        label: (input.label || '').trim() || defaultLabel,
        baseUrl: input.baseUrl
          ? normalizeBaseUrl(input.baseUrl, cleanCustom?.apiFormat)
          : undefined,
        ...(cleanCustom ? { custom: cleanCustom } : {}),
        last4: extractLast4(trimmedSecret),
        createdAt: nowFn(),
        lastTestOk: input.lastTestOk,
      };

      await vault.saveKey(meta, trimmedSecret);

      set((state) => {
        const nextKeys = [...state.keys, meta];
        const nextActive = state.activeKeyId ?? meta.id;
        const nextModelByKey = { ...state.modelByKey };
        if (defaultModel) {
          nextModelByKey[meta.id] = defaultModel;
        }
        const nextState: AiStoreState = {
          ...state,
          keys: nextKeys,
          activeKeyId: nextActive,
          modelByKey: nextModelByKey,
        };
        persistFrom(nextState);
        return {
          keys: nextKeys,
          activeKeyId: nextActive,
          modelByKey: nextModelByKey,
        };
      });

      return meta;
    },

    updateKeyMeta: (id, partial) => {
      set((state) => {
        const nextKeys = state.keys.map((k) => {
          if (k.id !== id) return k;
          const nextCustom =
            partial.custom !== undefined ? sanitizeCustomConfig(partial.custom) : k.custom;
          return {
            ...k,
            ...partial,
            custom: nextCustom,
            baseUrl:
              partial.baseUrl !== undefined
                ? partial.baseUrl
                  ? normalizeBaseUrl(partial.baseUrl, nextCustom?.apiFormat)
                  : undefined
                : k.baseUrl,
          };
        });
        const nextState: AiStoreState = { ...state, keys: nextKeys };
        persistFrom(nextState);
        return { keys: nextKeys };
      });
    },

    removeKey: async (id) => {
      await vault.deleteKey(id);
      set((state) => {
        const nextKeys = state.keys.filter((k) => k.id !== id);
        const nextActive =
          state.activeKeyId === id ? nextKeys[0]?.id ?? null : state.activeKeyId;
        const nextModelByKey = { ...state.modelByKey };
        delete nextModelByKey[id];
        const nextCache = { ...state.modelCache };
        delete nextCache[id];

        const nextState: AiStoreState = {
          ...state,
          keys: nextKeys,
          activeKeyId: nextActive,
          modelByKey: nextModelByKey,
          modelCache: nextCache,
        };
        persistFrom(nextState);
        return {
          keys: nextKeys,
          activeKeyId: nextActive,
          modelByKey: nextModelByKey,
          modelCache: nextCache,
        };
      });
    },

    setActiveKey: (id) => {
      set((state) => {
        if (id !== null && !state.keys.some((k) => k.id === id)) {
          return state;
        }
        const nextState: AiStoreState = { ...state, activeKeyId: id };
        persistFrom(nextState);
        return { activeKeyId: id };
      });
    },

    setModel: (keyId, modelId) => {
      const clean = modelId.trim();
      if (!clean) return;
      set((state) => {
        const nextModelByKey = { ...state.modelByKey, [keyId]: clean };
        const nextState: AiStoreState = { ...state, modelByKey: nextModelByKey };
        persistFrom(nextState);
        return { modelByKey: nextModelByKey };
      });
    },

    toggleFavorite: (modelId) => {
      const clean = modelId.trim();
      if (!clean) return;
      set((state) => {
        const exists = state.favoriteModels.includes(clean);
        const nextFavs = exists
          ? state.favoriteModels.filter((m) => m !== clean)
          : [clean, ...state.favoriteModels];
        const nextState: AiStoreState = { ...state, favoriteModels: nextFavs };
        persistFrom(nextState);
        return { favoriteModels: nextFavs };
      });
    },

    setCachedModels: (keyId, models, at = nowFn()) => {
      const capped = models.slice(0, MAX_CACHED_MODELS_PER_KEY);
      set((state) => {
        const nextCache = {
          ...state.modelCache,
          [keyId]: { at, models: capped },
        };
        const nextState: AiStoreState = { ...state, modelCache: nextCache };
        persistFrom(nextState);
        return { modelCache: nextCache };
      });
    },

    getCachedModels: (keyId, now = nowFn()) => {
      const entry = get().modelCache[keyId];
      if (!entry) return null;
      if (now - entry.at > MODEL_CACHE_TTL_MS) return null;
      return entry.models;
    },

    refreshModels: async (keyId, signal) => {
      const meta = get().keys.find((k) => k.id === keyId);
      if (!meta) return [];
      const plaintext = await vault.readKey(keyId);
      if (!plaintext) {
        throw new Error('Could not decrypt this key on this device.');
      }

      const client = createChatClient({
        provider: resolveProviderConfig(meta),
        apiKey: plaintext,
        fetchImpl: deps.fetchImpl,
        now: nowFn,
      });

      const models = await client.listModels(signal);
      get().setCachedModels(keyId, models, nowFn());
      get().updateKeyMeta(keyId, { lastTestOk: true });

      if (!get().modelByKey[keyId] && models.length > 0) {
        get().setModel(keyId, models[0].id);
      }

      return models;
    },

    getActiveClient: async () => {
      const state = get();
      const activeId = state.activeKeyId;
      if (!activeId) return null;
      const meta = state.keys.find((k) => k.id === activeId);
      if (!meta) return null;

      const plaintext = await vault.readKey(meta.id);
      if (!plaintext) return null;

      const rawClient = createChatClient({
        provider: resolveProviderConfig(meta),
        apiKey: plaintext,
        keyLabel: meta.label.slice(0, 4),
        fetchImpl: deps.fetchImpl,
        now: nowFn,
      });

      const client = createTrackedClient(rawClient, { keyId: meta.id, now: nowFn });
      const cachedModels = state.getCachedModels(meta.id);
      const model =
        state.modelByKey[meta.id] ||
        cachedModels?.[0]?.id ||
        meta.custom?.modelId ||
        '';

      state.updateKeyMeta(meta.id, { lastUsedAt: nowFn() });

      return {
        client,
        model,
        keyId: meta.id,
      };
    },
  }));
}

export const useAiStore = createAiStore();

export function getActiveClient(): Promise<{
  client: ChatClient;
  model: string;
  keyId: string;
} | null> {
  return useAiStore.getState().getActiveClient();
}
