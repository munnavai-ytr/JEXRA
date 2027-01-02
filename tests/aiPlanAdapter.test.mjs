import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearLastWorkingModel,
  getLastWorkingModel,
  recordLastWorkingModel,
} from '../lib/ai/lastWorking.ts';
import { LlmError } from '../lib/ai/types.ts';
import {
  createPlanLlmFromClient,
  mapLlmErrorToUiError,
} from '../lib/planLlmAdapter.ts';

test('truncated reply triggers ONE bigger re-request before returning truncated: true', async () => {
  clearLastWorkingModel();
  const requests = [];
  const notices = [];

  const llm = createPlanLlmFromClient({
    keyId: 'k1',
    model: 'gemini-4-helium',
    onNotice: (m) => notices.push(m),
    sleep: async () => {},
    client: {
      async chat(req) {
        requests.push(req);
        return { text: '{"partial":', finishReason: 'length', model: req.model };
      },
      async listModels() {
        return [];
      },
    },
  });

  const res = await llm.complete({
    system: 'sys',
    user: 'usr',
    maxTokens: 4500,
    json: true,
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].maxTokens, 4500);
  assert.equal(requests[1].maxTokens, 9000);
  assert.equal(res.truncated, true);
  assert.equal(notices.some((n) => n && /provider busy/i.test(n)), false);
  assert.equal(notices[notices.length - 1], null);
});

test('transient 503 succeeds silently on 1st retry and never says Provider busy', async () => {
  clearLastWorkingModel();
  const notices = [];
  let calls = 0;

  const llm = createPlanLlmFromClient({
    keyId: 'k2',
    model: 'gemini-3.5-flash-lite',
    onNotice: (m) => notices.push(m),
    random: () => 0.5,
    sleep: async () => {},
    client: {
      async chat(req) {
        calls += 1;
        if (calls === 1) {
          throw new LlmError('overloaded', { status: 503 });
        }
        return { text: '{"ok":true}', finishReason: 'stop', model: req.model };
      },
      async listModels() {
        return [];
      },
    },
  });

  const res = await llm.complete({
    system: 'sys',
    user: 'usr',
    maxTokens: 2000,
    json: true,
  });

  assert.equal(calls, 2);
  assert.equal(res.truncated, false);
  assert.equal(getLastWorkingModel('k2'), 'gemini-3.5-flash-lite');
  // 1st retry stays silent; only final null clear was emitted
  assert.equal(notices.filter(Boolean).length, 0);
});

test('rate wait emits calm countdown without Provider busy or (n/m) and mapLlmErrorToUiError offers lastWorkingModel', async () => {
  clearLastWorkingModel();
  recordLastWorkingModel('k3', 'gemini-3.5-flash-lite');
  const notices = [];
  let calls = 0;

  const llm = createPlanLlmFromClient({
    keyId: 'k3',
    model: 'gemini-4-helium',
    onNotice: (m) => notices.push(m),
    sleep: async () => {},
    client: {
      async chat(req) {
        calls += 1;
        if (calls === 1) {
          throw new LlmError('rate', { status: 429, retryAfterMs: 5000 });
        }
        return { text: '{"ok":true}', finishReason: 'stop', model: req.model };
      },
      async listModels() {
        return [];
      },
    },
  });

  await llm.complete({ system: 'sys', user: 'usr', maxTokens: 2000, json: true });
  const visible = notices.filter(Boolean);
  assert.ok(visible.length >= 1);
  assert.match(visible[0], /continuing in 5s/i);
  assert.equal(/provider busy|\(\d+\/\d+\)/i.test(visible[0]), false);

  // Switch back to failing model check: lastWorkingModel offered only when different
  recordLastWorkingModel('k3', 'gemini-3.5-flash-lite');
  const uiErr = mapLlmErrorToUiError(
    new LlmError('overloaded', { status: 503, model: 'gemini-4-helium', providerCode: 'UNAVAILABLE' }),
    { keyId: 'k3', currentModel: 'gemini-4-helium' }
  );
  assert.equal(uiErr.lastWorkingModel, 'gemini-3.5-flash-lite');
  assert.ok(uiErr.details?.includes('HTTP 503'));
  assert.ok(uiErr.details?.includes('UNAVAILABLE'));
  clearLastWorkingModel();
});

test('planLlmAdapter forwards onActivity/wantReasoning and emits real error-kind wait notices after 8s', async () => {
  clearLastWorkingModel();
  const notices = [];
  const activities = [];
  const seenRequests = [];
  let now = 1000;
  let calls = 0;

  const llm = createPlanLlmFromClient({
    keyId: 'k4',
    model: 'gemini-2.5-flash',
    retries: 2,
    wantReasoning: true,
    onNotice: (m) => notices.push(m),
    onActivity: (ev) => activities.push(ev),
    now: () => now,
    random: () => 0.5,
    sleep: async (ms) => {
      now += ms + 9000;
    },
    client: {
      async chat(req) {
        seenRequests.push(req);
        calls += 1;
        if (calls === 1) {
          throw new LlmError('server', { status: 500 });
        }
        if (calls === 2) {
          now += 9000;
          throw new LlmError('overloaded', { status: 503 });
        }
        return { text: '{"ok":true}', finishReason: 'stop', model: req.model };
      },
      async listModels() {
        return [];
      },
    },
  });

  await llm.complete({ system: 'sys', user: 'usr', maxTokens: 1000, json: true });

  assert.equal(seenRequests.length, 3);
  assert.equal(seenRequests[0].wantReasoning, true);
  assert.equal(typeof seenRequests[0].onActivity, 'function');

  const retryEvents = activities.filter((e) => e.kind === 'retry');
  assert.equal(retryEvents.length, 2);
  assert.equal(retryEvents[0].reason, 'server');
  assert.equal(retryEvents[1].reason, 'overloaded');

  const visibleNotices = notices.filter(Boolean);
  assert.ok(visibleNotices.some((n) => /overloaded/i.test(n) && /trying again/i.test(n)));
  assert.equal(visibleNotices.some((n) => /service is busy/i.test(n)), false);
  clearLastWorkingModel();
});
