import test from 'node:test';
import assert from 'node:assert/strict';

import {
  decryptSecretWithKey,
  encryptSecretWithKey,
  extractLast4,
  generateMasterKey,
  KeyVaultUnavailableError,
} from '../lib/ai/keyVault.ts';

test('pure keyVault AES-GCM-256 helpers encrypt, decrypt, and use unique IVs', async () => {
  const subtle = globalThis.crypto.subtle;
  const masterKey = await generateMasterKey(subtle);
  assert.equal(masterKey.extractable, false);

  const FAKE_SECRET = 'FAKE_VAULT_SECRET_VALUE_9876';
  const enc1 = await encryptSecretWithKey(subtle, masterKey, FAKE_SECRET);
  const enc2 = await encryptSecretWithKey(subtle, masterKey, FAKE_SECRET);

  assert.equal(enc1.iv.byteLength, 12);
  assert.equal(enc2.iv.byteLength, 12);
  assert.notDeepEqual(Array.from(enc1.iv), Array.from(enc2.iv));

  // Ciphertext must not contain plaintext bytes
  const rawCipherText = new TextDecoder('utf-8', { fatal: false }).decode(enc1.ciphertext);
  assert.equal(rawCipherText.includes(FAKE_SECRET), false);

  const decrypted = await decryptSecretWithKey(subtle, masterKey, enc1);
  assert.equal(decrypted, FAKE_SECRET);
  assert.equal(extractLast4(`  ${FAKE_SECRET}  `), '9876');
});

test('decryptSecretWithKey rejects tampered ciphertext', async () => {
  const subtle = globalThis.crypto.subtle;
  const masterKey = await generateMasterKey(subtle);
  const enc = await encryptSecretWithKey(subtle, masterKey, 'FAKE_TAMPER_SECRET_1234');

  const tamperedBytes = new Uint8Array(enc.ciphertext.slice(0));
  tamperedBytes[0] ^= 0xff;

  await assert.rejects(() =>
    decryptSecretWithKey(subtle, masterKey, { ciphertext: tamperedBytes.buffer, iv: enc.iv })
  );
});

test('KeyVaultUnavailableError is independent of Error message leaks', () => {
  const err = new KeyVaultUnavailableError();
  assert.equal(err.name, 'KeyVaultUnavailableError');
  assert.match(err.message, /store keys securely/i);
});
