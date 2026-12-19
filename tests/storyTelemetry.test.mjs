import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeErrorDetail } from '../lib/logging/errorLogger.ts';
import {
  createTelemetryTracker,
  DUPLICATE_WINDOW_MS,
  sanitizeTelemetryDetail,
  sanitizeTelemetryString,
  SESSION_EVENT_CAP,
} from '../lib/story/telemetry.ts';

test('sanitizeTelemetryDetail enforces whitelist and clamps strings to 200 chars', () => {
  const longModel = 'x'.repeat(260);
  const cleaned = sanitizeTelemetryDetail({
    model: longModel,
    status: 429,
    kind: 'rate',
    attempts: 2,
    ms: 1400,
    setId: 'town-street',
    frames: 600,
    resId: '540p',
    tier: 'mid',
    heat: 'warm',
    textures: 12,
    geometries: 40,
    segment: 3,
    retryAfterSec: 15,
    // forbidden fields must be dropped:
    idea: 'secret user idea',
    lines: ['private dialogue'],
    spec: { title: 'private' },
    key: 'sk-or-v1-TESTKEY1234567890',
    apiKey: 'sk-or-v1-TESTKEY1234567890',
  });

  assert.equal(cleaned.model.length, 200);
  assert.equal(cleaned.status, 429);
  assert.equal(cleaned.retryAfterSec, 15);
  assert.equal('idea' in cleaned, false);
  assert.equal('lines' in cleaned, false);
  assert.equal('spec' in cleaned, false);
  assert.equal('key' in cleaned, false);
  assert.equal('apiKey' in cleaned, false);
});

test('telemetry tracker caps session events at 20 and suppresses 60s duplicates with summary', () => {
  const tracker = createTelemetryTracker({
    sessionCap: SESSION_EVENT_CAP,
    duplicateWindowMs: DUPLICATE_WINDOW_MS,
  });

  const t0 = 1_000_000;
  // First event sent
  const e1 = tracker.record({
    source: 'story_llm',
    code: 'LLM_FAILED',
    level: 'error',
    detail: { kind: 'rate' },
    nowMs: t0,
    online: true,
  });
  assert.equal(e1.length, 1);

  // Two duplicates within 60s are suppressed
  assert.equal(
    tracker.record({
      source: 'story_llm',
      code: 'LLM_FAILED',
      level: 'error',
      nowMs: t0 + 10_000,
      online: true,
    }).length,
    0
  );
  assert.equal(
    tracker.record({
      source: 'story_llm',
      code: 'LLM_FAILED',
      level: 'error',
      nowMs: t0 + 25_000,
      online: true,
    }).length,
    0
  );

  // After 60s, emits 1 info summary + the new event
  const after = tracker.record({
    source: 'story_llm',
    code: 'LLM_FAILED',
    level: 'error',
    nowMs: t0 + DUPLICATE_WINDOW_MS + 1000,
    online: true,
  });
  assert.equal(after.length, 2);
  assert.equal(after[0].level, 'info');
  assert.match(after[0].message, /suppressed 2 duplicates/);
  assert.equal(after[1].code, 'LLM_FAILED');

  // Offline emits nothing
  const offline = tracker.record({
    source: 'story_export',
    code: 'EXPORT_FAILED',
    level: 'error',
    nowMs: t0 + 200_000,
    online: false,
  });
  assert.equal(offline.length, 0);

  // Hit session cap of 20
  let totalEmitted = e1.length + after.length;
  for (let i = 0; i < 40; i++) {
    const res = tracker.record({
      source: 'story_engine',
      code: 'ENGINE_WATCHDOG',
      level: 'error',
      nowMs: t0 + (i + 5) * (DUPLICATE_WINDOW_MS + 1000),
      online: true,
    });
    totalEmitted += res.length;
  }
  assert.equal(totalEmitted, SESSION_EVENT_CAP);
  assert.equal(tracker.getSentCount(), SESSION_EVENT_CAP);
});

test('redaction strips OpenRouter, generic sk-, Bearer, and Gemini keys in telemetry and errorLogger', () => {
  const dirty =
    'err sk-or-v1-TESTKEY1234567890 sk-1234567890abcdefghij Bearer abcdef123456 AIzaSyDummySecretValue1234567890';

  const tele = sanitizeTelemetryString(dirty, 300);
  assert.ok(!tele.includes('TESTKEY1234567890'));
  assert.ok(!tele.includes('1234567890abcdefghij'));
  assert.ok(!tele.includes('abcdef123456'));
  assert.ok(!tele.includes('AIzaSyDummySecretValue1234567890'));
  assert.ok(tele.includes('[REDACTED_KEY]'));

  const detail = sanitizeErrorDetail({
    note: dirty,
    nested: {
      orKey: 'sk-or-v1-ANOTHERFAKE9999999',
      authHeader: 'Bearer xyz9876543210',
    },
  });
  assert.ok(detail && typeof detail.note === 'string');
  assert.ok(!detail.note.includes('TESTKEY1234567890'));
  assert.ok(!detail.note.includes('1234567890abcdefghij'));
  assert.ok(!detail.note.includes('abcdef123456'));
  assert.ok(!detail.note.includes('AIzaSyDummySecretValue1234567890'));
  assert.equal(detail.nested.orKey, '[REDACTED_KEY]');
  assert.equal(detail.nested.authHeader, '[REDACTED_KEY]');
});

test('telemetry whitelists provider and redacts all multi-provider key prefixes', () => {
  const cleaned = sanitizeTelemetryDetail({
    provider: 'groq',
    model: 'llama-3.3-70b',
    label: 'My private nickname',
    baseUrl: 'https://private.example.com/v1',
  });
  assert.equal(cleaned.provider, 'groq');
  assert.equal('label' in cleaned, false);
  assert.equal('baseUrl' in cleaned, false);

  const sample =
    'gsk_TESTKEY000000 xai-TESTKEY000000 sk-ant-TESTKEY0000 pplx-TESTKEY000000 hf_TESTKEY000000 csk-TESTKEY000000 fw_TESTKEY000000 nvapi-TESTKEY000000';
  const tele = sanitizeTelemetryString(sample, 400);
  const log = sanitizeErrorDetail({ msg: sample });

  for (const fake of [
    'gsk_TESTKEY000000',
    'xai-TESTKEY000000',
    'sk-ant-TESTKEY0000',
    'pplx-TESTKEY000000',
    'hf_TESTKEY000000',
    'csk-TESTKEY000000',
    'fw_TESTKEY000000',
    'nvapi-TESTKEY000000',
  ]) {
    assert.ok(!tele.includes(fake), `telemetry leaked ${fake}`);
    assert.ok(!String(log?.msg ?? '').includes(fake), `errorLogger leaked ${fake}`);
  }
});
