import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCapabilityFailure,
  inspectModelsPayload,
  shouldMarkOAuthUnsupported,
} from '../lib/connections/elevenlabs/oauth/capability.ts';
import { verifyElevenCapabilities } from '../lib/connections/elevenlabs/oauth/browser/capabilityCheck.ts';

function createManualTimers() {
  let nextId = 1;
  const tasks = new Map();
  return {
    setTimeoutFn(fn) {
      const id = nextId++;
      tasks.set(id, fn);
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    flushAll() {
      const fns = Array.from(tasks.values());
      tasks.clear();
      for (const fn of fns) fn();
    },
  };
}

test('classifyCapabilityFailure maps 401, 403 missing scope vs generic, and flags unsupported policy', () => {
  const f401 = classifyCapabilityFailure(401, '{"detail":"unauthorized"}', true);
  assert.equal(f401.reason, 'rest_rejected_token');
  assert.equal(shouldMarkOAuthUnsupported(f401.reason), true);

  const f403Scope = classifyCapabilityFailure(403, 'missing_permissions: voices_read', true);
  assert.equal(f403Scope.reason, 'missing_scope');
  assert.equal(shouldMarkOAuthUnsupported(f403Scope.reason), true);

  const f403Gen = classifyCapabilityFailure(403, 'forbidden', true);
  assert.equal(f403Gen.reason, 'rest_rejected_token');
  assert.equal(shouldMarkOAuthUnsupported(f403Gen.reason), true);

  assert.equal(shouldMarkOAuthUnsupported('no_tts_model'), true);
  assert.equal(shouldMarkOAuthUnsupported('network'), false);
  assert.equal(shouldMarkOAuthUnsupported('cors'), false);
});

test('inspectModelsPayload detects whether TTS-capable model is present', () => {
  assert.deepEqual(
    inspectModelsPayload([{ model_id: 'eleven_v3', can_do_text_to_speech: true }]),
    { count: 1, hasTtsModel: true }
  );
  assert.deepEqual(
    inspectModelsPayload([{ model_id: 'stt_only', can_do_text_to_speech: false }]),
    { count: 1, hasTtsModel: false }
  );
});

test('verifyElevenCapabilities classifies 200 without TTS model, TypeError as cors, and timeout as network', async () => {
  const creds = { method: 'oauth', accessToken: 'FAKE_cap_tok_1234', expiresAt: null };
  const logs = [];

  const noTts = await verifyElevenCapabilities(creds, {
    onLog: (l) => logs.push(l),
    fetchFn: async () =>
      new Response(JSON.stringify([{ model_id: 'scribe_v1', can_do_text_to_speech: false }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(noTts.ok, false);
  if (!noTts.ok) assert.equal(noTts.reason, 'no_tts_model');

  const cors = await verifyElevenCapabilities(creds, {
    onLog: (l) => logs.push(l),
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(cors.ok, false);
  if (!cors.ok) assert.equal(cors.reason, 'cors');

  const timers = createManualTimers();
  const timeoutPromise = verifyElevenCapabilities(creds, {
    onLog: (l) => logs.push(l),
    timeoutMs: 12_000,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    fetchFn: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        );
      }),
  });
  timers.flushAll();
  const timedOut = await timeoutPromise;
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) {
    assert.equal(timedOut.reason, 'network');
    assert.equal(shouldMarkOAuthUnsupported(timedOut.reason), false);
  }

  // Ensure token never appears in capability logs
  for (const line of logs) {
    assert.equal(line.includes('FAKE_cap_tok_1234'), false);
  }
});
