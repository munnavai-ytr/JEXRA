import {
  decryptSecretWithKey,
  encryptSecretWithKey,
  extractLast4,
  generateMasterKey,
  isKeyVaultSupported,
  KeyVaultUnavailableError,
} from '@/lib/ai/keyVault';
import type { ConnectionProviderId } from '../registry';

const DB_NAME = 'jexra-connections-vault-v1';
const DB_VERSION = 1;
const MASTER_STORE = 'master';
const SECRETS_STORE = 'secrets';
const MASTER_KEY_ID = 'master-connections-v1';

interface EncryptedSecretRow {
  id: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: number;
}

function secretIdFor(providerId: ConnectionProviderId): string {
  return `connections:${providerId}`;
}

export const DEFAULT_VAULT_TIMEOUT_MS = 8_000;

function withVaultTimeout<T>(
  work: Promise<T>,
  timeoutMs = DEFAULT_VAULT_TIMEOUT_MS
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new KeyVaultUnavailableError());
    }, timeoutMs);
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function openVaultDb(timeoutMs = DEFAULT_VAULT_TIMEOUT_MS): Promise<IDBDatabase> {
  if (!isKeyVaultSupported()) {
    return Promise.reject(new KeyVaultUnavailableError());
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
    const fail = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        globalThis.clearTimeout(timer);
        timer = null;
      }
      reject(new KeyVaultUnavailableError());
    };

    timer = globalThis.setTimeout(fail, timeoutMs);

    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MASTER_STORE)) {
          db.createObjectStore(MASTER_STORE);
        }
        if (!db.objectStoreNames.contains(SECRETS_STORE)) {
          db.createObjectStore(SECRETS_STORE, { keyPath: 'id' });
        }
      };
      req.onblocked = () => {
        fail();
      };
      req.onsuccess = () => {
        if (settled) {
          try {
            req.result.close();
          } catch {
            // ignore close errors on late open
          }
          return;
        }
        settled = true;
        if (timer !== null) {
          globalThis.clearTimeout(timer);
          timer = null;
        }
        resolve(req.result);
      };
      req.onerror = () => fail();
    } catch {
      fail();
    }
  });
}

function idbReq<T>(req: IDBRequest<T>, timeoutMs = DEFAULT_VAULT_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new KeyVaultUnavailableError());
    }, timeoutMs);
    req.onsuccess = () => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      reject(req.error ?? new Error('IndexedDB request failed'));
    };
  });
}

async function getOrCreateMasterKey(timeoutMs = DEFAULT_VAULT_TIMEOUT_MS): Promise<CryptoKey> {
  const db = await openVaultDb(timeoutMs);
  try {
    const readTx = db.transaction(MASTER_STORE, 'readonly');
    const existing = await idbReq<CryptoKey | undefined>(
      readTx.objectStore(MASTER_STORE).get(MASTER_KEY_ID),
      timeoutMs
    );
    if (existing) {
      return existing;
    }

    const created = await withVaultTimeout(generateMasterKey(crypto.subtle), timeoutMs);
    const writeTx = db.transaction(MASTER_STORE, 'readwrite');
    await idbReq(writeTx.objectStore(MASTER_STORE).put(created, MASTER_KEY_ID), timeoutMs);
    return created;
  } finally {
    db.close();
  }
}

export { isKeyVaultSupported, KeyVaultUnavailableError, extractLast4 };

export async function saveConnectionSecret(
  providerId: ConnectionProviderId,
  plaintext: string,
  timeoutMs = DEFAULT_VAULT_TIMEOUT_MS
): Promise<{ last4: string }> {
  const cleaned = plaintext.trim();
  if (!cleaned) {
    throw new Error('Secret cannot be empty.');
  }
  return withVaultTimeout(
    (async () => {
      const masterKey = await getOrCreateMasterKey(timeoutMs);
      const encrypted = await encryptSecretWithKey(crypto.subtle, masterKey, cleaned);
      const id = secretIdFor(providerId);

      const db = await openVaultDb(timeoutMs);
      try {
        const tx = db.transaction(SECRETS_STORE, 'readwrite');
        const row: EncryptedSecretRow = {
          id,
          iv: encrypted.iv,
          ciphertext: encrypted.ciphertext,
          updatedAt: Date.now(),
        };
        await idbReq(tx.objectStore(SECRETS_STORE).put(row), timeoutMs);
      } finally {
        db.close();
      }

      return { last4: extractLast4(cleaned) };
    })(),
    timeoutMs
  );
}

export async function readConnectionSecret(
  providerId: ConnectionProviderId,
  timeoutMs = DEFAULT_VAULT_TIMEOUT_MS
): Promise<string | null> {
  if (!isKeyVaultSupported()) return null;
  try {
    return await withVaultTimeout(
      (async () => {
        const db = await openVaultDb(timeoutMs);
        try {
          const id = secretIdFor(providerId);
          const tx = db.transaction([MASTER_STORE, SECRETS_STORE], 'readonly');
          const row = await idbReq<EncryptedSecretRow | undefined>(
            tx.objectStore(SECRETS_STORE).get(id),
            timeoutMs
          );
          if (!row) return null;

          const masterKey = await idbReq<CryptoKey | undefined>(
            tx.objectStore(MASTER_STORE).get(MASTER_KEY_ID),
            timeoutMs
          );
          if (!masterKey) return null;

          return await decryptSecretWithKey(crypto.subtle, masterKey, {
            ciphertext: row.ciphertext,
            iv: row.iv,
          });
        } finally {
          db.close();
        }
      })(),
      timeoutMs
    );
  } catch {
    return null;
  }
}

export async function deleteConnectionSecret(
  providerId: ConnectionProviderId,
  timeoutMs = DEFAULT_VAULT_TIMEOUT_MS
): Promise<void> {
  if (!isKeyVaultSupported()) return;
  await withVaultTimeout(
    (async () => {
      const db = await openVaultDb(timeoutMs);
      try {
        const tx = db.transaction(SECRETS_STORE, 'readwrite');
        await idbReq(tx.objectStore(SECRETS_STORE).delete(secretIdFor(providerId)), timeoutMs);
      } finally {
        db.close();
      }
    })(),
    timeoutMs
  );
}
