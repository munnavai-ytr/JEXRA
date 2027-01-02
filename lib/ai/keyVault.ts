import type { CustomProviderConfig } from './providers';

export interface KeyMeta {
  id: string;
  providerId: string;
  label: string;
  baseUrl?: string;
  custom?: CustomProviderConfig;
  last4: string;
  createdAt: number;
  lastUsedAt?: number;
  lastTestOk?: boolean;
}

export interface EncryptedKeyRecord {
  id: string;
  ciphertext: ArrayBuffer;
  iv: Uint8Array;
}

export class KeyVaultUnavailableError extends Error {
  constructor(message = "This browser can't store keys securely.") {
    super(message);
    this.name = 'KeyVaultUnavailableError';
  }
}

export const KEY_VAULT_DB_NAME = 'jexra-keys-v1';
export const KEY_VAULT_DB_VERSION = 1;
const MASTER_STORE = 'master';
const KEYS_STORE = 'keys';
const MASTER_KEY_RECORD_ID = 'master-aes-gcm';

export function extractLast4(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length === 0) return '';
  return trimmed.slice(-4);
}

export function isKeyVaultSupported(): boolean {
  return (
    typeof indexedDB !== 'undefined' &&
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  );
}

export async function generateMasterKey(subtle: SubtleCrypto): Promise<CryptoKey> {
  return subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecretWithKey(
  subtle: SubtleCrypto,
  masterKey: CryptoKey,
  plaintext: string,
  randomBytes: (size: number) => Uint8Array = (size) => crypto.getRandomValues(new Uint8Array(size))
): Promise<{ ciphertext: ArrayBuffer; iv: Uint8Array }> {
  const trimmed = plaintext.trim();
  if (!trimmed) {
    throw new Error('API key cannot be empty.');
  }
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(trimmed);
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    masterKey,
    encoded
  );
  return { ciphertext, iv };
}

export async function decryptSecretWithKey(
  subtle: SubtleCrypto,
  masterKey: CryptoKey,
  record: Pick<EncryptedKeyRecord, 'ciphertext' | 'iv'>
): Promise<string> {
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: record.iv as BufferSource },
    masterKey,
    record.ciphertext
  );
  return new TextDecoder('utf-8').decode(plainBuf);
}

function openVaultDb(): Promise<IDBDatabase> {
  if (!isKeyVaultSupported()) {
    return Promise.reject(new KeyVaultUnavailableError());
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(KEY_VAULT_DB_NAME, KEY_VAULT_DB_VERSION);
    } catch {
      reject(new KeyVaultUnavailableError());
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MASTER_STORE)) {
        db.createObjectStore(MASTER_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(KEYS_STORE)) {
        db.createObjectStore(KEYS_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new KeyVaultUnavailableError());
    request.onblocked = () => reject(new KeyVaultUnavailableError('Key storage is blocked by another tab.'));
  });
}

function getFromStore<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new KeyVaultUnavailableError('Failed to read from key storage.'));
  });
}

function putInStore<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new KeyVaultUnavailableError('Failed to save to key storage.'));
  });
}

function deleteFromStore(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new KeyVaultUnavailableError('Failed to delete from key storage.'));
  });
}

function clearStore(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new KeyVaultUnavailableError('Failed to clear key storage.'));
  });
}

async function getOrCreateMasterKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await getFromStore<{ id: string; key: CryptoKey }>(
    db,
    MASTER_STORE,
    MASTER_KEY_RECORD_ID
  );
  if (existing?.key) {
    return existing.key;
  }

  const created = await generateMasterKey(crypto.subtle);
  await putInStore(db, MASTER_STORE, { id: MASTER_KEY_RECORD_ID, key: created });
  return created;
}

export async function saveKey(meta: KeyMeta, plaintext: string): Promise<void> {
  if (!isKeyVaultSupported()) {
    throw new KeyVaultUnavailableError();
  }
  const db = await openVaultDb();
  try {
    const masterKey = await getOrCreateMasterKey(db);
    const { ciphertext, iv } = await encryptSecretWithKey(crypto.subtle, masterKey, plaintext);
    const record: EncryptedKeyRecord = {
      id: meta.id,
      ciphertext,
      iv,
    };
    await putInStore(db, KEYS_STORE, record);
  } catch (err) {
    if (err instanceof KeyVaultUnavailableError) throw err;
    throw new KeyVaultUnavailableError("This browser can't store keys securely.");
  } finally {
    db.close();
  }
}

export async function readKey(id: string): Promise<string | null> {
  if (!isKeyVaultSupported()) {
    return null;
  }
  const db = await openVaultDb();
  try {
    const record = await getFromStore<EncryptedKeyRecord>(db, KEYS_STORE, id);
    if (!record) return null;
    const masterKey = await getFromStore<{ id: string; key: CryptoKey }>(
      db,
      MASTER_STORE,
      MASTER_KEY_RECORD_ID
    );
    if (!masterKey?.key) return null;
    return await decryptSecretWithKey(crypto.subtle, masterKey.key, record);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteKey(id: string): Promise<void> {
  if (!isKeyVaultSupported()) return;
  const db = await openVaultDb();
  try {
    await deleteFromStore(db, KEYS_STORE, id);
  } finally {
    db.close();
  }
}

export async function clearAllKeys(): Promise<void> {
  if (!isKeyVaultSupported()) return;
  const db = await openVaultDb();
  try {
    await clearStore(db, KEYS_STORE);
  } finally {
    db.close();
  }
}
