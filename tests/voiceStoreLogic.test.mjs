import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVoiceAssetId,
  validateVoiceFileMeta,
  VOICE_LIMITS,
} from '../lib/engine/index.ts';

test('computeVoiceAssetId is deterministic and prefixed with voice-', () => {
  const pcm = new Float32Array([0, 0.1, -0.2, 0.5, 0.25, -0.1]);
  const a = computeVoiceAssetId(4096, 12.34, pcm);
  const b = computeVoiceAssetId(4096, 12.34, pcm);
  assert.equal(a, b);
  assert.match(a, /^voice-[0-9a-f]{8}$/);

  const c = computeVoiceAssetId(4097, 12.34, pcm);
  assert.notEqual(a, c);
});

test('validateVoiceFileMeta enforces 25 MB size and 1–60 s duration limits', () => {
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1024 }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: VOICE_LIMITS.maxBytes }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: VOICE_LIMITS.maxBytes + 1 }), {
    ok: false,
    reason: 'too_big',
  });

  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 0.5 }), {
    ok: false,
    reason: 'too_short',
  });
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 1.0 }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 60.0 }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 60.1 }), {
    ok: false,
    reason: 'too_long',
  });
  assert.deepEqual(validateVoiceFileMeta({ bytes: -1 }), {
    ok: false,
    reason: 'unsupported',
  });
});
