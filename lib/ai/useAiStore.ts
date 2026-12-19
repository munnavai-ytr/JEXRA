'use client';

import { create } from 'zustand';
import {
  ACTIVE_STORAGE_KEY,
  type KeyMetaPatch,
  type SaveKeyInput,
  keyVault,
  migrateFromLegacyOpenRouter,
} from './keyVault.ts';
import type { SavedKey } from './types.ts';

interface PersistedActiveState {
  activeKeyId: string | null;
  lastModelId: string | null;
}

function readPersistedActive(): PersistedActiveState {
  if (typeof window === 'undefined') {
    return { activeKeyId: null, lastModelId: null };
  }
  try {
    const raw = window.localStorage.getItem(ACTIVE_STORAGE_KEY);
    if (!raw) return { activeKeyId: null, lastModelId: null };
    const parsed = JSON.parse(raw) as Partial<PersistedActiveState>;
    return {
      activeKeyId: typeof parsed.activeKeyId === 'string' ? parsed.activeKeyId : null,
      lastModelId: typeof parsed.lastModelId === 'string' ? parsed.lastModelId : null,
    };
  } catch {
    return { activeKeyId: null, lastModelId: null };
  }
}

function writePersistedActive(state: PersistedActiveState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACTIVE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export interface AiStoreState {
  keys: SavedKey[];
  /** True when a saved key currently lacks its secret (e.g. session-only after reopening app). */
  missingSecrets: Record<string, boolean>;
  activeKeyId: string | null;
  lastModelId: string | null;
  hydrated: boolean;
  hydrating: boolean;
  sessionOnlyFallback: boolean;
  hydrate: () => Promise<void>;
  refreshKeys: () => Promise<void>;
  setActiveKey: (keyId: string | null, modelId?: string | null) => void;
  setActiveModel: (modelId: string) => void;
  addKey: (input: SaveKeyInput, makeActive?: boolean) => Promise<SavedKey>;
  replaceKeySecret: (id: string, rawSecret: string, remember?: boolean) => Promise<SavedKey | null>;
  updateKeyMeta: (id: string, patch: KeyMetaPatch) => Promise<SavedKey | null>;
  deleteKey: (id: string) => Promise<void>;
  removeAllKeys: () => Promise<void>;
  recordTest: (
    id: string,
    result: { ok: boolean; modelCount?: number; error?: string }
  ) => Promise<SavedKey | null>;
  touchKeyUsed: (id: string, modelId?: string) => Promise<SavedKey | null>;
}

async function loadKeysAndSecretFlags(): Promise<{
  keys: SavedKey[];
  missingSecrets: Record<string, boolean>;
}> {
  const keys = await keyVault.list();
  const missingSecrets: Record<string, boolean> = {};
  await Promise.all(
    keys.map(async (k) => {
      const present = await keyVault.hasSecret(k.id);
      if (!present) missingSecrets[k.id] = true;
    })
  );
  return { keys, missingSecrets };
}

export const useAiStore = create<AiStoreState>((set, get) => ({
  keys: [],
  missingSecrets: {},
  activeKeyId: null,
  lastModelId: null,
  hydrated: false,
  hydrating: false,
  sessionOnlyFallback: false,

  async hydrate() {
    if (get().hydrating) return;
    set({ hydrating: true });
    try {
      const persisted = readPersistedActive();
      const migration = await migrateFromLegacyOpenRouter(keyVault);
      const { keys, missingSecrets } = await loadKeysAndSecretFlags();

      let activeKeyId = persisted.activeKeyId;
      let lastModelId = persisted.lastModelId;

      if (migration.migrated && migration.key && !activeKeyId) {
        activeKeyId = migration.key.id;
        lastModelId = migration.modelId ?? migration.key.lastModelId ?? null;
      }

      if (activeKeyId && !keys.some((k) => k.id === activeKeyId)) {
        activeKeyId = null;
        lastModelId = null;
      }
      if (!activeKeyId && keys.length > 0) {
        const firstReady = keys.find((k) => !missingSecrets[k.id]) ?? keys[0];
        activeKeyId = firstReady.id;
        lastModelId = firstReady.lastModelId ?? lastModelId;
      }

      writePersistedActive({ activeKeyId, lastModelId });
      set({
        keys,
        missingSecrets,
        activeKeyId,
        lastModelId,
        hydrated: true,
        hydrating: false,
        sessionOnlyFallback: keyVault.isSessionOnlyFallback(),
      });
    } catch {
      set({
        hydrated: true,
        hydrating: false,
        sessionOnlyFallback: keyVault.isSessionOnlyFallback(),
      });
    }
  },

  async refreshKeys() {
    const { keys, missingSecrets } = await loadKeysAndSecretFlags();
    let { activeKeyId, lastModelId } = get();
    if (activeKeyId && !keys.some((k) => k.id === activeKeyId)) {
      activeKeyId = keys[0]?.id ?? null;
      lastModelId = keys[0]?.lastModelId ?? null;
      writePersistedActive({ activeKeyId, lastModelId });
    }
    set({
      keys,
      missingSecrets,
      activeKeyId,
      lastModelId,
      sessionOnlyFallback: keyVault.isSessionOnlyFallback(),
    });
  },

  setActiveKey(keyId, modelId) {
    const keys = get().keys;
    const found = keyId ? keys.find((k) => k.id === keyId) : undefined;
    const nextModel =
      modelId !== undefined
        ? modelId
        : found?.lastModelId ?? found?.manualModelId ?? null;
    const next: PersistedActiveState = {
      activeKeyId: found ? found.id : null,
      lastModelId: found ? nextModel : null,
    };
    writePersistedActive(next);
    set(next);
  },

  setActiveModel(modelId) {
    const trimmed = modelId.trim();
    const activeKeyId = get().activeKeyId;
    writePersistedActive({ activeKeyId, lastModelId: trimmed || null });
    set({ lastModelId: trimmed || null });
    if (activeKeyId && trimmed) {
      void keyVault.updateMeta(activeKeyId, { lastModelId: trimmed }).then((updated) => {
        if (!updated) return;
        set((s) => ({
          keys: s.keys.map((k) => (k.id === updated.id ? updated : k)),
        }));
      });
    }
  },

  async addKey(input, makeActive = true) {
    const saved = await keyVault.save(input);
    const { keys, missingSecrets } = await loadKeysAndSecretFlags();
    const current = get();
    const shouldActivate = makeActive || !current.activeKeyId;
    const activeKeyId = shouldActivate ? saved.id : current.activeKeyId;
    const lastModelId = shouldActivate
      ? saved.lastModelId ?? saved.manualModelId ?? null
      : current.lastModelId;
    writePersistedActive({ activeKeyId, lastModelId });
    set({
      keys,
      missingSecrets,
      activeKeyId,
      lastModelId,
      sessionOnlyFallback: keyVault.isSessionOnlyFallback(),
    });
    return saved;
  },

  async replaceKeySecret(id, rawSecret, remember) {
    const updated = await keyVault.replaceSecret(id, rawSecret, remember);
    if (!updated) return null;
    const { keys, missingSecrets } = await loadKeysAndSecretFlags();
    set({
      keys,
      missingSecrets,
      sessionOnlyFallback: keyVault.isSessionOnlyFallback(),
    });
    return updated;
  },

  async updateKeyMeta(id, patch) {
    const updated = await keyVault.updateMeta(id, patch);
    if (!updated) return null;
    set((s) => ({
      keys: s.keys.map((k) => (k.id === updated.id ? updated : k)),
    }));
    return updated;
  },

  async deleteKey(id) {
    await keyVault.remove(id);
    const { keys, missingSecrets } = await loadKeysAndSecretFlags();
    let { activeKeyId, lastModelId } = get();
    if (activeKeyId === id) {
      const next = keys.find((k) => !missingSecrets[k.id]) ?? keys[0] ?? null;
      activeKeyId = next ? next.id : null;
      lastModelId = next ? next.lastModelId ?? next.manualModelId ?? null : null;
      writePersistedActive({ activeKeyId, lastModelId });
    }
    set({ keys, missingSecrets, activeKeyId, lastModelId });
  },

  async removeAllKeys() {
    await keyVault.removeAll();
    writePersistedActive({ activeKeyId: null, lastModelId: null });
    set({
      keys: [],
      missingSecrets: {},
      activeKeyId: null,
      lastModelId: null,
    });
  },

  async recordTest(id, result) {
    const updated = await keyVault.markTest(id, result);
    if (!updated) return null;
    set((s) => ({
      keys: s.keys.map((k) => (k.id === updated.id ? updated : k)),
    }));
    return updated;
  },

  async touchKeyUsed(id, modelId) {
    const updated = await keyVault.touchUsed(id, modelId);
    if (!updated) return null;
    set((s) => ({
      keys: s.keys.map((k) => (k.id === updated.id ? updated : k)),
      ...(s.activeKeyId === id && modelId ? { lastModelId: modelId } : {}),
    }));
    if (get().activeKeyId === id && modelId) {
      writePersistedActive({ activeKeyId: id, lastModelId: modelId });
    }
    return updated;
  },
}));
