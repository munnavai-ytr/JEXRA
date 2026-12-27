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

function openVaultDb(): Promise<IDBDatabase> {
  if (!isKeyVaultSupported()) {
    return Promise.reject(new KeyVaultUnavailableError());
  }
  return new Promise((resolve, reject) => {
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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new KeyVaultUnavailableError());
    } catch {
      reject(new KeyVaultUnavailableError());
    }
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

async function getOrCreateMasterKey(): Promise<CryptoKey> {
  const db = await openVaultDb();
  try {
    const readTx = db.transaction(MASTER_STORE, 'readonly');
    const existing = await idbReq<CryptoKey | undefined>(
      readTx.objectStore(MASTER_STORE).get(MASTER_KEY_ID)
    );
    if (existing) {
      return existing;
    }

    const created = await generateMasterKey(crypto.subtle);
    const writeTx = db.transaction(MASTER_STORE, 'readwrite');
    await idbReq(writeTx.objectStore(MASTER_STORE).put(created, MASTER_KEY_ID));
    return created;
  } finally {
    db.close();
  }
}

export { isKeyVaultSupported, KeyVaultUnavailableError, extractLast4 };

export async function saveConnectionSecret(
  providerId: ConnectionProviderId,
  plaintext: string
): Promise<{ last4: string }> {
  const cleaned = plaintext.trim();
  if (!cleaned) {
    throw new Error('Secret cannot be empty.');
  }
  const masterKey = await getOrCreateMasterKey();
  const encrypted = await encryptSecretWithKey(crypto.subtle, masterKey, cleaned);
  const id = secretIdFor(providerId);

  const db = await openVaultDb();
  try {
    const tx = db.transaction(SECRETS_STORE, 'readwrite');
    const row: EncryptedSecretRow = {
      id,
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
      updatedAt: Date.now(),
    };
    await idbReq(tx.objectStore(SECRETS_STORE).put(row));
  } finally {
    db.close();
  }

  return { last4: extractLast4(cleaned) };
}

export async function readConnectionSecret(
  providerId: ConnectionProviderId
): Promise<string | null> {
  if (!isKeyVaultSupported()) return null;
  const db = await openVaultDb();
  try {
    const id = secretIdFor(providerId);
    const tx = db.transaction([MASTER_STORE, SECRETS_STORE], 'readonly');
    const row = await idbReq<EncryptedSecretRow | undefined>(
      tx.objectStore(SECRETS_STORE).get(id)
    );
    if (!row) return null;

    const masterKey = await idbReq<CryptoKey | undefined>(
      tx.objectStore(MASTER_STORE).get(MASTER_KEY_ID)
    );
    if (!masterKey) return null;

    return await decryptSecretWithKey(crypto.subtle, masterKey, {
      ciphertext: row.ciphertext,
      iv: row.iv,
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteConnectionSecret(
  providerId: ConnectionProviderId
): Promise<void> {
  if (!isKeyVaultSupported()) return;
  const db = await openVaultDb();
  try {
    const tx = db.transaction(SECRETS_STORE, 'readwrite');
    await idbReq(tx.objectStore(SECRETS_STORE).delete(secretIdFor(providerId)));
  } finally {
    db.close();
  }
}
