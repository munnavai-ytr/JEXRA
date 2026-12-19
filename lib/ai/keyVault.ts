import { clearCachedModels } from './models.ts';
import { getProvider } from './providers.ts';
import type { Protocol, SavedKey } from './types.ts';

const DB_NAME = 'jexra-ai-keys';
const DB_VERSION = 1;
const STORE_CRYPTO = 'crypto';
const STORE_KEYS = 'keys';
const MASTER_KEY_ID = 'master';
const SESSION_SECRET_PREFIX = 'jexra.ai.session.';
const ACTIVE_STORAGE_KEY = 'jexra.ai.active.v1';
const MIGRATED_FLAG_KEY = 'jexra.ai.migrated.v1';

// Legacy OpenRouter storage keys (read-only during silent migration; never deleted)
const LEGACY_OR_KEY = 'jexra.openrouter.key';
const LEGACY_OR_REMEMBER = 'jexra.openrouter.remember';
const LEGACY_OR_MODEL = 'jexra.openrouter.model';

export interface SaveKeyInput {
  providerId: string;
  label: string;
  baseUrl?: string;
  protocol?: Protocol;
  secret: string;
  remember: boolean;
  lastModelId?: string;
  manualModelId?: string;
  status?: SavedKey['status'];
  lastTestAt?: number;
  lastError?: string;
  modelCount?: number;
}

export interface KeyMetaPatch {
  label?: string;
  baseUrl?: string;
  protocol?: Protocol;
  lastModelId?: string;
  manualModelId?: string;
  status?: SavedKey['status'];
  lastTestAt?: number;
  lastError?: string;
  modelCount?: number;
  lastUsedAt?: number;
}

export interface KeyBackend {
  list(): Promise<SavedKey[]>;
  getSecret(id: string): Promise<string | null>;
  hasSecret(id: string): Promise<boolean>;
  save(input: SaveKeyInput): Promise<SavedKey>;
  updateMeta(id: string, patch: KeyMetaPatch): Promise<SavedKey | null>;
  replaceSecret(id: string, rawSecret: string, remember?: boolean): Promise<SavedKey | null>;
  remove(id: string): Promise<void>;
  removeAll(): Promise<void>;
  markTest(
    id: string,
    result: { ok: boolean; modelCount?: number; error?: string; testedAt?: number }
  ): Promise<SavedKey | null>;
  touchUsed(id: string, modelId?: string): Promise<SavedKey | null>;
  isSessionOnlyFallback(): boolean;
}

export interface EncryptedKeyRecord extends SavedKey {
  iv?: Uint8Array;
  ct?: ArrayBuffer;
}

export interface VaultStorageAdapter {
  getMasterKey(): Promise<CryptoKey | null>;
  setMasterKey(key: CryptoKey): Promise<void>;
  deleteMasterKey(): Promise<void>;
  getAllRecords(): Promise<EncryptedKeyRecord[]>;
  getRecord(id: string): Promise<EncryptedKeyRecord | null>;
  putRecord(rec: EncryptedKeyRecord): Promise<void>;
  deleteRecord(id: string): Promise<void>;
  clearRecords(): Promise<void>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface LocalVaultDeps {
  adapter?: VaultStorageAdapter;
  subtle?: SubtleCrypto | null;
  getRandomValues?: <T extends ArrayBufferView>(arr: T) => T;
  sessionStorage?: StorageLike | null;
  localStorage?: StorageLike | null;
  now?: () => number;
  generateId?: () => string;
}

export function cleanKeyInput(raw: string): string {
  return (raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r?\n/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim();
}

export function maskKeyLast4(cleaned: string): string {
  const k = cleanKeyInput(cleaned);
  if (!k) return '';
  return k.length <= 4 ? k : k.slice(-4);
}

/**
 * Returns a soft, non-blocking warning if the pasted key does not match
 * the provider's typical prefix. Returns null when valid or unchecked.
 */
export function checkKeyPrefix(providerId: string, rawKey: string): string | null {
  const cleaned = cleanKeyInput(rawKey);
  if (!cleaned) return null;
  const provider = getProvider(providerId);
  if (!provider.keyPrefixes || provider.keyPrefixes.length === 0) return null;
  const matched = provider.keyPrefixes.some((p) => cleaned.startsWith(p));
  if (matched) return null;
  const expected = provider.keyPrefixes.join(' or ');
  return `${provider.name} keys usually start with ${expected}. You can still test this key.`;
}

function defaultId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `key_${crypto.randomUUID()}`;
  }
  return `key_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function stripCryptoFields(rec: EncryptedKeyRecord): SavedKey {
  const { iv: _iv, ct: _ct, ...meta } = rec;
  void _iv;
  void _ct;
  return meta;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CRYPTO)) {
        db.createObjectStore(STORE_CRYPTO);
      }
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

function createIdbAdapter(): VaultStorageAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openIdb().catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  };

  const runTx = async <T>(
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> => {
    const db = await getDb();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
  };

  return {
    async getMasterKey() {
      const k = await runTx<unknown>(STORE_CRYPTO, 'readonly', (s) => s.get(MASTER_KEY_ID));
      return (k as CryptoKey | undefined) ?? null;
    },
    async setMasterKey(key) {
      await runTx(STORE_CRYPTO, 'readwrite', (s) => s.put(key, MASTER_KEY_ID));
    },
    async deleteMasterKey() {
      await runTx(STORE_CRYPTO, 'readwrite', (s) => s.delete(MASTER_KEY_ID));
    },
    async getAllRecords() {
      const res = await runTx<EncryptedKeyRecord[]>(STORE_KEYS, 'readonly', (s) => s.getAll());
      return Array.isArray(res) ? res : [];
    },
    async getRecord(id) {
      const res = await runTx<EncryptedKeyRecord | undefined>(STORE_KEYS, 'readonly', (s) =>
        s.get(id)
      );
      return res ?? null;
    },
    async putRecord(rec) {
      await runTx(STORE_KEYS, 'readwrite', (s) => s.put(rec));
    },
    async deleteRecord(id) {
      await runTx(STORE_KEYS, 'readwrite', (s) => s.delete(id));
    },
    async clearRecords() {
      await runTx(STORE_KEYS, 'readwrite', (s) => s.clear());
    },
  };
}

function getSafeStorage(kind: 'session' | 'local'): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function createLocalKeyBackend(deps: LocalVaultDeps = {}): KeyBackend {
  const memSecrets = new Map<string, string>();
  const memRecords = new Map<string, EncryptedKeyRecord>();
  let fallbackActive = false;

  const adapter = deps.adapter ?? createIdbAdapter();
  const getSubtle = (): SubtleCrypto | null => {
    if (deps.subtle !== undefined) return deps.subtle;
    try {
      return typeof crypto !== 'undefined' && crypto.subtle ? crypto.subtle : null;
    } catch {
      return null;
    }
  };
  const getRand = <T extends ArrayBufferView>(arr: T): T => {
    if (deps.getRandomValues) return deps.getRandomValues(arr);
    return crypto.getRandomValues(arr);
  };
  const getSession = () =>
    deps.sessionStorage !== undefined ? deps.sessionStorage : getSafeStorage('session');
  const getLocal = () =>
    deps.localStorage !== undefined ? deps.localStorage : getSafeStorage('local');
  const now = () => (deps.now ? deps.now() : Date.now());
  const genId = () => (deps.generateId ? deps.generateId() : defaultId());

  const setSessionSecret = (id: string, secret: string) => {
    memSecrets.set(id, secret);
    try {
      getSession()?.setItem(`${SESSION_SECRET_PREFIX}${id}`, secret);
    } catch {
      // ignore storage errors
    }
  };

  const getSessionSecret = (id: string): string | null => {
    const mem = memSecrets.get(id);
    if (mem) return mem;
    try {
      const s = getSession()?.getItem(`${SESSION_SECRET_PREFIX}${id}`);
      if (s && s.length > 0) {
        memSecrets.set(id, s);
        return s;
      }
    } catch {
      // ignore
    }
    return null;
  };

  const removeSessionSecret = (id: string) => {
    memSecrets.delete(id);
    try {
      getSession()?.removeItem(`${SESSION_SECRET_PREFIX}${id}`);
    } catch {
      // ignore
    }
  };

  const clearAllSessionSecrets = () => {
    memSecrets.clear();
    const sess = getSession();
    if (!sess) return;
    try {
      const keys: string[] = [];
      for (let i = 0; i < sess.length; i++) {
        const k = sess.key(i);
        if (k && k.startsWith(SESSION_SECRET_PREFIX)) keys.push(k);
      }
      for (const k of keys) sess.removeItem(k);
    } catch {
      // ignore
    }
  };

  const getOrCreateMasterKey = async (subtle: SubtleCrypto): Promise<CryptoKey> => {
    const existing = await adapter.getMasterKey();
    if (existing) return existing;
    const generated = await subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable
      ['encrypt', 'decrypt']
    );
    await adapter.setMasterKey(generated);
    return generated;
  };

  const encryptSecret = async (
    secret: string
  ): Promise<{ iv: Uint8Array; ct: ArrayBuffer } | null> => {
    const subtle = getSubtle();
    if (!subtle) {
      fallbackActive = true;
      return null;
    }
    try {
      const master = await getOrCreateMasterKey(subtle);
      const iv = getRand(new Uint8Array(12));
      const encoded = new TextEncoder().encode(secret);
      const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, master, encoded);
      return { iv, ct };
    } catch {
      fallbackActive = true;
      return null;
    }
  };

  const decryptSecret = async (iv: Uint8Array, ct: ArrayBuffer): Promise<string | null> => {
    const subtle = getSubtle();
    if (!subtle) return null;
    try {
      const master = await adapter.getMasterKey();
      if (!master) return null;
      const ivCopy = new Uint8Array(iv);
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: ivCopy }, master, ct);
      return new TextDecoder().decode(plain);
    } catch {
      return null;
    }
  };

  const safeListRecords = async (): Promise<EncryptedKeyRecord[]> => {
    try {
      const recs = await adapter.getAllRecords();
      return recs.sort((a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt));
    } catch {
      fallbackActive = true;
      return Array.from(memRecords.values()).sort(
        (a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt)
      );
    }
  };

  const safeGetRecord = async (id: string): Promise<EncryptedKeyRecord | null> => {
    try {
      return await adapter.getRecord(id);
    } catch {
      fallbackActive = true;
      return memRecords.get(id) ?? null;
    }
  };

  const safePutRecord = async (rec: EncryptedKeyRecord): Promise<void> => {
    memRecords.set(rec.id, rec);
    try {
      await adapter.putRecord(rec);
    } catch {
      fallbackActive = true;
    }
  };

  return {
    async list() {
      const recs = await safeListRecords();
      return recs.map(stripCryptoFields);
    },

    async getSecret(id) {
      const sess = getSessionSecret(id);
      if (sess) return sess;
      const rec = await safeGetRecord(id);
      if (!rec || !rec.iv || !rec.ct) return null;
      const plain = await decryptSecret(rec.iv, rec.ct);
      if (plain) memSecrets.set(id, plain);
      return plain;
    },

    async hasSecret(id) {
      if (getSessionSecret(id)) return true;
      const rec = await safeGetRecord(id);
      return Boolean(rec && rec.iv && rec.ct);
    },

    async save(input) {
      const cleaned = cleanKeyInput(input.secret);
      const provider = getProvider(input.providerId);
      const id = genId();
      const createdAt = now();
      const baseMeta: SavedKey = {
        id,
        providerId: input.providerId,
        label: input.label.trim() || provider.name,
        baseUrl: (input.baseUrl ?? provider.baseUrl).trim(),
        protocol: input.protocol ?? provider.protocol,
        last4: maskKeyLast4(cleaned),
        remember: input.remember,
        createdAt,
        status: input.status ?? 'untested',
        ...(input.lastTestAt !== undefined ? { lastTestAt: input.lastTestAt } : {}),
        ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
        ...(input.lastModelId ? { lastModelId: input.lastModelId } : {}),
        ...(input.manualModelId ? { manualModelId: input.manualModelId } : {}),
        ...(input.modelCount !== undefined ? { modelCount: input.modelCount } : {}),
      };

      const record: EncryptedKeyRecord = { ...baseMeta };

      if (input.remember && cleaned) {
        const encrypted = await encryptSecret(cleaned);
        if (encrypted) {
          record.iv = encrypted.iv;
          record.ct = encrypted.ct;
          memSecrets.set(id, cleaned);
        } else {
          // Graceful degradation when WebCrypto/IDB unavailable
          record.remember = false;
          setSessionSecret(id, cleaned);
        }
      } else if (cleaned) {
        setSessionSecret(id, cleaned);
      }

      await safePutRecord(record);
      return stripCryptoFields(record);
    },

    async updateMeta(id, patch) {
      const rec = await safeGetRecord(id);
      if (!rec) return null;
      const updated: EncryptedKeyRecord = { ...rec };
      if (patch.label !== undefined) updated.label = patch.label.trim() || rec.label;
      if (patch.baseUrl !== undefined) updated.baseUrl = patch.baseUrl.trim();
      if (patch.protocol !== undefined) updated.protocol = patch.protocol;
      if (patch.lastModelId !== undefined) updated.lastModelId = patch.lastModelId;
      if (patch.manualModelId !== undefined) updated.manualModelId = patch.manualModelId;
      if (patch.status !== undefined) updated.status = patch.status;
      if (patch.lastTestAt !== undefined) updated.lastTestAt = patch.lastTestAt;
      if (patch.lastError !== undefined) {
        if (patch.lastError) updated.lastError = patch.lastError;
        else delete updated.lastError;
      }
      if (patch.modelCount !== undefined) updated.modelCount = patch.modelCount;
      if (patch.lastUsedAt !== undefined) updated.lastUsedAt = patch.lastUsedAt;
      await safePutRecord(updated);
      return stripCryptoFields(updated);
    },

    async replaceSecret(id, rawSecret, rememberOverride) {
      const rec = await safeGetRecord(id);
      if (!rec) return null;
      const cleaned = cleanKeyInput(rawSecret);
      const remember = rememberOverride !== undefined ? rememberOverride : rec.remember;
      const updated: EncryptedKeyRecord = {
        ...rec,
        last4: maskKeyLast4(cleaned),
        remember,
        status: 'untested',
      };
      delete updated.iv;
      delete updated.ct;
      delete updated.lastError;
      removeSessionSecret(id);

      if (remember && cleaned) {
        const encrypted = await encryptSecret(cleaned);
        if (encrypted) {
          updated.iv = encrypted.iv;
          updated.ct = encrypted.ct;
          memSecrets.set(id, cleaned);
        } else {
          updated.remember = false;
          setSessionSecret(id, cleaned);
        }
      } else if (cleaned) {
        setSessionSecret(id, cleaned);
      }

      await safePutRecord(updated);
      return stripCryptoFields(updated);
    },

    async remove(id) {
      memRecords.delete(id);
      removeSessionSecret(id);
      clearCachedModels(id);
      try {
        await adapter.deleteRecord(id);
      } catch {
        // ignore
      }
    },

    async removeAll() {
      memRecords.clear();
      clearAllSessionSecrets();
      clearCachedModels();
      try {
        await adapter.clearRecords();
      } catch {
        // ignore
      }
      try {
        await adapter.deleteMasterKey();
      } catch {
        // ignore
      }
      try {
        getLocal()?.removeItem(ACTIVE_STORAGE_KEY);
      } catch {
        // ignore
      }
    },

    async markTest(id, result) {
      return this.updateMeta(id, {
        status: result.ok ? 'ok' : 'bad',
        lastTestAt: result.testedAt ?? now(),
        lastError: result.ok ? '' : result.error ?? 'Test failed',
        ...(result.modelCount !== undefined ? { modelCount: result.modelCount } : {}),
      });
    },

    async touchUsed(id, modelId) {
      return this.updateMeta(id, {
        lastUsedAt: now(),
        ...(modelId ? { lastModelId: modelId } : {}),
      });
    },

    isSessionOnlyFallback() {
      return fallbackActive;
    },
  };
}

/**
 * Silent one-time migration from legacy OpenRouter keyStore (read-only: never deletes old keys
 * so /studio-test and /studio-test/script continue to work untouched).
 */
export async function migrateFromLegacyOpenRouter(
  backend: KeyBackend,
  opts?: { localStorage?: StorageLike | null; sessionStorage?: StorageLike | null }
): Promise<{ migrated: boolean; key?: SavedKey; modelId?: string }> {
  const local =
    opts?.localStorage !== undefined ? opts.localStorage : getSafeStorage('local');
  const session =
    opts?.sessionStorage !== undefined ? opts.sessionStorage : getSafeStorage('session');

  try {
    if (local?.getItem(MIGRATED_FLAG_KEY) === '1') {
      return { migrated: false };
    }
  } catch {
    return { migrated: false };
  }

  let legacyKey = '';
  let remember = false;
  let legacyModel = '';
  try {
    const sessKey = session?.getItem(LEGACY_OR_KEY)?.trim() ?? '';
    const locKey = local?.getItem(LEGACY_OR_KEY)?.trim() ?? '';
    legacyKey = sessKey || locKey;
    remember =
      local?.getItem(LEGACY_OR_REMEMBER) === '1' || Boolean(locKey && !sessKey);
    legacyModel = local?.getItem(LEGACY_OR_MODEL)?.trim() ?? '';
  } catch {
    return { migrated: false };
  }

  if (!legacyKey) {
    return { migrated: false };
  }

  const existing = await backend.list();
  if (existing.some((k) => k.providerId === 'openrouter')) {
    try {
      local?.setItem(MIGRATED_FLAG_KEY, '1');
    } catch {
      // ignore
    }
    return { migrated: false };
  }

  const saved = await backend.save({
    providerId: 'openrouter',
    label: 'OpenRouter (migrated)',
    secret: legacyKey,
    remember,
    lastModelId: legacyModel || undefined,
    status: 'untested',
  });

  try {
    local?.setItem(MIGRATED_FLAG_KEY, '1');
  } catch {
    // ignore
  }

  return { migrated: true, key: saved, modelId: legacyModel || undefined };
}

export const keyVault: KeyBackend = createLocalKeyBackend();
export { ACTIVE_STORAGE_KEY, MIGRATED_FLAG_KEY };
