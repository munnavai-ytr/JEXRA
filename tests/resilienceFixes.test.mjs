import test from 'node:test';
import assert from 'node:assert/strict';

import {
  callGeminiStream,
  classifyFatalGenerationError,
  getModelHealthState,
  markModelFailure,
  nextPacificMidnightMs,
  resetModelHealth,
  selectHealthyModelQueue,
} from '../services/gemini.ts';
import {
  CODE_VIDEO_STAGE_BUDGET_MS,
  GlobalDeadline,
} from '../services/engine/reliableGemini.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';
import { createMemoryCheckpointStore } from '../lib/codeVideo/checkpoint.ts';
import {
  LlmAuthError,
  LlmNetworkError,
  LlmOverloadedError,
  LlmRateLimitError,
  LlmTimeoutError,
} from '../lib/llm/provider.ts';

function makeModels(...ids) {
  return ids.map((id) => ({
    id,
    name: `models/${id}`,
    displayName: id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
  }));
}

function makeJsonResponse(status, body, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
  });
}

function makeSseResponse(text, finishReason = 'STOP') {
  const payload = JSON.stringify({
    candidates: [
      {
        finishReason,
        content: { parts: [{ text }] },
      },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
  });
  return new Response(`data: ${payload}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function mockLlmResponse(text) {
  return {
    text,
    modelUsed: 'gemini-2.5-flash',
    finishReason: 'STOP',
    promptTokens: 100,
    outputTokens: 100,
    thoughtTokens: 0,
    attempts: 1,
    waitedMs: 0,
    modelChain: ['gemini-2.5-flash'],
  };
}

function classifyPromptCall(prompt) {
  if (prompt.includes('Return ONLY the validated Skill Brief JSON')) return 'skill';
  if (prompt.includes('Review & polish this')) return 'polish';
  if (prompt.includes('Errors to fix:')) return 'repair';
  if (prompt.includes('Creative Plan JSON:')) return 'write';
  return 'plan';
}

const VALID_VIDEO_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, w, h);
  api.drawGlowOrb(ctx, w * 0.3, h * 0.3, S * 0.35, '#38bdf8', 0.3);
  const st1 = api.sceneTiming(state.t, 0, state.duration * 0.5, 0.4, 0.3);
  if (st1.active) {
    ctx.save();
    ctx.globalAlpha = st1.opacity;
    api.drawTextBox(ctx, 'Solar Progress', {
      x: w * 0.08,
      y: h * 0.45,
      maxWidth: w * 0.84,
      maxHeight: h * 0.25,
      fontSize: Math.round(S * 0.068),
      fontWeight: 700,
      color: '#f8fafc',
      align: 'center',
      language: state.language,
    });
    ctx.restore();
  }
  const st2 = api.sceneTiming(state.t, state.duration * 0.45, state.duration, 0.4, 0.3);
  if (st2.active) {
    ctx.save();
    ctx.globalAlpha = st2.opacity;
    api.drawTextBox(ctx, 'Clean Grid Future', {
      x: w * 0.08,
      y: h * 0.6,
      maxWidth: w * 0.84,
      maxHeight: h * 0.2,
      fontSize: Math.round(S * 0.055),
      color: '#e2e8f0',
      align: 'center',
      language: state.language,
    });
    ctx.restore();
  }
}
`;

const SAMPLE_PLAN_JSON = JSON.stringify({
  title: 'Solar Progress',
  language: 'en',
  totalDuration: 20,
  palette: ['#0b1020', '#1a2340', '#f5c451', '#38bdf8', '#f8fafc', '#94a3b8'],
  fontFamily: 'Inter',
  visualStyle: 'Geometric glowing orb & kinetic typography',
  scenes: [
    {
      id: 's1',
      label: 'Opening',
      start: 0,
      end: 10,
      visualConcept: 'Glowing sun orb',
      primaryText: 'Solar Progress',
      secondaryText: 'Clean energy rises',
      motif: 'glow-orb',
      transition: 'crossfade',
    },
    {
      id: 's2',
      label: 'Payoff',
      start: 10,
      end: 20,
      visualConcept: 'Grid horizon',
      primaryText: 'Clean Grid Future',
      secondaryText: 'Powering every town',
      motif: 'pulse-ring',
      transition: 'wipe-left',
    },
  ],
});

test('Fix 1: nextPacificMidnightMs computes midnight America/Los_Angeles across PST, PDT, UTC day boundary, and DST transitions', () => {
  // 1. Standard time (PST, UTC-8): 2026-01-15 10:00 PST (18:00 UTC) -> 2026-01-16 08:00 UTC
  const janNow = Date.UTC(2026, 0, 15, 18, 0, 0);
  assert.equal(nextPacificMidnightMs(janNow), Date.UTC(2026, 0, 16, 8, 0, 0));

  // 2. Daylight saving time (PDT, UTC-7) when UTC has already crossed midnight into June 15:
  //    2026-06-15 02:00 UTC is still 2026-06-14 19:00 PDT -> resets at 2026-06-15 07:00 UTC (5h later, not 29h)
  const junEveningPdt = Date.UTC(2026, 5, 15, 2, 0, 0);
  assert.equal(nextPacificMidnightMs(junEveningPdt), Date.UTC(2026, 5, 15, 7, 0, 0));

  // 3. DST spring-forward day (2026-03-08 in US): 01:00 PST (09:00 UTC) -> next midnight is 2026-03-09 00:00 PDT (07:00 UTC)
  const springForwardNow = Date.UTC(2026, 2, 8, 9, 0, 0);
  assert.equal(nextPacificMidnightMs(springForwardNow), Date.UTC(2026, 2, 9, 7, 0, 0));

  // 4. DST fall-back day (2026-11-01 in US): 03:00 PST (11:00 UTC) -> next midnight is 2026-11-02 00:00 PST (08:00 UTC)
  const fallBackNow = Date.UTC(2026, 10, 1, 11, 0, 0);
  assert.equal(nextPacificMidnightMs(fallBackNow), Date.UTC(2026, 10, 2, 8, 0, 0));

  // 5. markModelFailure with isDailyQuota uses nextPacificMidnightMs
  resetModelHealth();
  markModelFailure('gemini-2.5-flash', { isRateLimit: true, isDailyQuota: true }, junEveningPdt);
  const st = getModelHealthState('gemini-2.5-flash', junEveningPdt + 1000);
  assert.equal(st.healthy, false);
  assert.equal(st.entry?.reason, 'rate_limit_daily');
  assert.equal(st.entry?.unhealthyUntilMs, Date.UTC(2026, 5, 15, 7, 0, 0));
  resetModelHealth();
});

test('Fix 2: stage budgets scaled up by ~40% and GlobalDeadline retry-wait cap raised to 300s', () => {
  assert.deepEqual(CODE_VIDEO_STAGE_BUDGET_MS, {
    skillDirector: 63_000,
    plan: 70_000,
    codeWriteShort: 140_000,
    codeWriteLong: 168_000,
    repairAllowance: 63_000,
    polish: 112_000,
  });

  const deadline = new GlobalDeadline(100_000, 1_000_000);
  assert.equal(deadline.grantRetryWait(200_000), 200_000);
  assert.equal(deadline.grantRetryWait(150_000), 100_000);
  assert.equal(deadline.retryWaitExtensionMs, 300_000);
  assert.equal(deadline.effectiveBudgetMs(), 400_000);
});

test('Fix 3: classifyFatalGenerationError stops only on genuine fatal conditions and keeps transient errors recoverable', () => {
  resetModelHealth();
  const now = Date.UTC(2026, 5, 15, 2, 0, 0);

  // 1. Auth errors are fatal
  const authRes = classifyFatalGenerationError(
    new LlmAuthError('API_KEY_INVALID', { model: 'gemini-2.5-flash', status: 401 }),
    { configuredModels: ['gemini-2.5-flash'], now }
  );
  assert.equal(authRes.fatal, true);
  assert.match(authRes.userMessage, /API key/i);

  // 2. Network errors are fatal
  const netRes = classifyFatalGenerationError(
    new LlmNetworkError('Failed to fetch', { model: 'gemini-2.5-flash' }),
    { configuredModels: ['gemini-2.5-flash'], now }
  );
  assert.equal(netRes.fatal, true);
  assert.match(netRes.userMessage, /internet connection|offline/i);

  // 3. Transient per-minute 429 / 503 / timeout when backups exist -> NOT fatal
  const transient503 = classifyFatalGenerationError(
    new LlmOverloadedError('Model busy', { model: 'gemini-2.5-flash' }),
    { configuredModels: ['gemini-2.5-flash', 'gemini-2.5-pro'], now }
  );
  assert.equal(transient503.fatal, false);

  const transient429 = classifyFatalGenerationError(
    new LlmRateLimitError('Rate limit reached', { model: 'gemini-2.5-flash', retryAfterSec: 12 }),
    { configuredModels: ['gemini-2.5-flash', 'gemini-2.5-pro'], now }
  );
  assert.equal(transient429.fatal, false);

  // 4. Daily quota on primary ONLY while backup is still healthy -> NOT fatal
  markModelFailure('gemini-2.5-flash', { isRateLimit: true, isDailyQuota: true }, now);
  const partialDaily = classifyFatalGenerationError(
    new LlmRateLimitError('Daily quota', { model: 'gemini-2.5-flash', isDailyQuota: true }),
    { configuredModels: ['gemini-2.5-flash', 'gemini-2.5-pro'], now }
  );
  assert.equal(partialDaily.fatal, false);

  // 5. Daily quota on ALL configured models -> FATAL with Pacific Time message
  markModelFailure('gemini-2.5-pro', { isRateLimit: true, isDailyQuota: true }, now);
  const allDaily = classifyFatalGenerationError(
    new LlmRateLimitError('Daily quota', { model: 'gemini-2.5-pro', isDailyQuota: true }),
    { configuredModels: ['gemini-2.5-flash', 'gemini-2.5-pro'], now }
  );
  assert.equal(allDaily.fatal, true);
  assert.match(allDaily.userMessage, /midnight Pacific Time/i);

  // 6. noBackupModelsSelected + single configured model unhealthy -> FATAL guiding to Settings -> Models
  resetModelHealth();
  markModelFailure('gemini-2.5-flash', { isOverloaded: true }, now);
  markModelFailure('gemini-2.5-flash', { isOverloaded: true }, now);
  const singleUnhealthyErr = Object.assign(
    new LlmOverloadedError('Model overloaded', { model: 'gemini-2.5-flash' }),
    { noBackupModelsSelected: true }
  );
  const singleFatal = classifyFatalGenerationError(singleUnhealthyErr, {
    configuredModels: ['gemini-2.5-flash'],
    now,
  });
  assert.equal(singleFatal.fatal, true);
  assert.match(singleFatal.userMessage, /Settings -> Models/i);
  resetModelHealth();
});

test('Fix 3: transient error during optional Stage 4 polish skips polish and delivers verified Stage 3 video', async () => {
  const store = createMemoryCheckpointStore();
  const res = await runCodeToVideoEngine(
    {
      title: 'Solar Progress',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Clean energy empowers rural communities everywhere.',
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      checkpointStore: store,
      projectId: 'proj-polish-skip-transient',
      transport: async (prompt) => {
        const kind = classifyPromptCall(prompt);
        if (kind === 'polish') {
          throw new LlmTimeoutError('Polish timed out', { model: 'gemini-2.5-flash' });
        }
        if (kind === 'plan') {
          return mockLlmResponse(SAMPLE_PLAN_JSON);
        }
        if (kind === 'write') {
          return mockLlmResponse(VALID_VIDEO_CODE);
        }
        throw new Error(`Unexpected call kind: ${kind}`);
      },
    },
    { qualityMode: 'best' }
  );

  assert.equal(res.checkpoint?.status, 'COMPLETED');
  assert.equal(res.checkpoint?.stages.polish.status, 'SKIPPED');
  assert.ok(res.videoCode.code.includes('Solar Progress'));
  assert.match(res.report.reviewSkippedReason ?? '', /kept verified video code/i);
});

test('Fix 4: live progress and status events carry reassuring copy and never expose raw HTTP codes or Google error reasons', async () => {
  resetModelHealth();
  const statusMessages = [];
  const sseText = JSON.stringify({ title: 'Ok' });

  let callNo = 0;
  const result = await callGeminiStream('Plan video', {
    apiKey: 'test-key',
    model: 'gemini-2.5-flash',
    availableModels: makeModels('gemini-2.5-flash'),
    backupEnabled: false,
    _sleep: async () => {},
    _fetch: async () => {
      callNo += 1;
      if (callNo === 1) {
        return makeJsonResponse(429, {
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded for quota metric GenerateRequestsPerMinute, retry in 12s.',
            details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' }],
          },
        });
      }
      return makeSseResponse(sseText);
    },
    onStatus: (ev) => {
      statusMessages.push(ev.message);
    },
  });

  assert.equal(result.text, sseText);
  assert.ok(statusMessages.some((m) => /Free-tier breather on gemini-2\.5-flash, retrying in 12 s/i.test(m)));
  assert.ok(statusMessages.some((m) => /Connected to gemini-2\.5-flash/i.test(m)));
  for (const msg of statusMessages) {
    assert.doesNotMatch(msg, /\b(?:429|503|404|HTTP\s*\d{3}|RESOURCE_EXHAUSTED)\b/i);
  }

  // Verify pipeline progress forwarding also prefixes stage label and strips raw codes
  const progressMessages = [];
  selectHealthyModelQueue({
    primaryModel: 'gemini-2.5-flash',
    backupEnabled: true,
    fallbackOrder: ['gemini-2.5-pro'],
  });
  await runCodeToVideoEngine(
    {
      title: 'Solar Progress',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Clean energy empowers rural communities everywhere.',
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      onProgress: (p) => {
        if (p.message) progressMessages.push(p.message);
      },
      transport: async (prompt, opts) => {
        const kind = classifyPromptCall(prompt);
        if (kind === 'plan') {
          opts?.onStatus?.({
            phase: 'busy_wait',
            model: 'gemini-2.5-flash',
            waitSec: 5,
            message: 'Free-tier breather on gemini-2.5-flash, retrying in 5 s... (HTTP 429 RESOURCE_EXHAUSTED)',
          });
          return mockLlmResponse(SAMPLE_PLAN_JSON);
        }
        opts?.onStatus?.({
          phase: 'headers_received',
          model: 'gemini-2.5-flash',
          message: 'Connected to gemini-2.5-flash, waiting for response... (HTTP 200)',
        });
        return mockLlmResponse(VALID_VIDEO_CODE);
      },
    },
    { qualityMode: 'fast' }
  );

  assert.ok(progressMessages.some((m) => /^Planning video: Free-tier breather/i.test(m)));
  assert.ok(progressMessages.some((m) => /^Writing video code: Connected to/i.test(m)));
  for (const msg of progressMessages) {
    assert.doesNotMatch(msg, /\b(?:429|503|404|HTTP\s*\d{3}|RESOURCE_EXHAUSTED)\b/i);
  }
  resetModelHealth();
});
