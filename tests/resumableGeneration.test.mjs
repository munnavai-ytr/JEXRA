import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHECKPOINT_VERSION,
  classifyRetryableError,
  computeInputFingerprint,
  computeMonotonicPercent,
  createInitialCheckpoint,
  createMemoryCheckpointStore,
  findFirstIncompleteStage,
  sanitizeCheckpointForPersistence,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';
import { LlmAuthError, LlmOverloadedError, LlmTimeoutError } from '../lib/llm/provider.ts';
import { parseSkillTextSync } from '../lib/skillChunker.ts';

const VALID_MOTION_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0b1020');
  grad.addColorStop(1, '#1a2340');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  api.drawGlowOrb(ctx, w * 0.25, h * 0.3, S * 0.42, '#38bdf8', 0.28);

  const st1 = api.sceneTiming(state.t, 0, state.duration * 0.5, 0.5, 0.4);
  if (st1.active) {
    ctx.save();
    ctx.globalAlpha = st1.opacity;
    api.drawTextBox(ctx, state.title || 'Solar Progress', {
      x: w * 0.08,
      y: h * 0.48,
      maxWidth: w * 0.84,
      maxHeight: h * 0.25,
      fontSize: Math.round(S * 0.068),
      fontWeight: 700,
      color: '#f8fafc',
      align: 'center',
      language: state.language,
      fontFamily: 'Inter',
    });
    ctx.restore();
  }

  const st2 = api.sceneTiming(state.t, state.duration * 0.45, state.duration, 0.4, 0.3);
  if (st2.active) {
    ctx.save();
    ctx.globalAlpha = st2.opacity;
    api.drawTextBox(ctx, 'Measurable clean energy growth', {
      x: w * 0.08,
      y: h * 0.62,
      maxWidth: w * 0.84,
      maxHeight: h * 0.18,
      fontSize: Math.round(S * 0.052),
      color: '#e2e8f0',
      align: 'center',
      language: state.language,
    });
    ctx.restore();
  }
}
`;

const BROKEN_PLACEHOLDER_CODE = `
function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, state.width, state.height);
  window.alert('unsafe');
}
`;

const PLAN_JSON = JSON.stringify({
  title: 'Solar Growth',
  language: 'en',
  totalDuration: 30,
  palette: ['#0b1020', '#1a2340', '#f5c451', '#38bdf8', '#f8fafc', '#94a3b8'],
  fontFamily: 'Inter',
  visualStyle: 'Geometric glowing orb & kinetic typography',
  scenes: [
    {
      id: 's1',
      label: 'Opening Hook',
      start: 0,
      end: 15,
      visualConcept: 'Glowing orb & hero title',
      primaryText: 'Solar Progress',
      secondaryText: 'Clean energy rises',
      motif: 'glow-orb',
      transition: 'crossfade',
    },
    {
      id: 's2',
      label: 'Growth Beat',
      start: 15,
      end: 30,
      visualConcept: 'Clean data headline',
      primaryText: 'Measurable clean energy growth',
      secondaryText: '+60% adoption',
      motif: 'kinetic-type',
      transition: 'fade',
    },
  ],
});

function mockResponse(text) {
  return {
    text,
    modelUsed: 'gemini-2.5-flash',
    finishReason: 'STOP',
    promptTokens: 20,
    outputTokens: 30,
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

function makeSkillFixture(id = 'sk-resumable', text = '# Visual Style\nUse clean cyan glows.') {
  const parsed = parseSkillTextSync(id, [{ name: 'style.md', text }]);
  return {
    skill: {
      id,
      name: 'Clean Cyan Style',
      fileNames: parsed.fileNames,
      totalBytes: parsed.totalBytes,
      totalChars: parsed.totalChars,
      sectionCount: parsed.sections.length,
      outline: parsed.outline,
      keywordIndex: parsed.keywordIndex,
      contentHash: parsed.contentHash,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    loadSections: async () => parsed.sections,
  };
}

// ============================================================================
// TEST A — Fail in Stage 1 (understand) -> Retry recovers & completes
// ============================================================================
test('TEST A: Fail in Stage 1 (understand) -> Retry recovers cleanly and completes', async () => {
  const store = createMemoryCheckpointStore();
  let skillFailsLeft = 1;
  const calls = [];

  const baseInput = {
    title: 'Solar Growth',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain why clean solar microgrids transform rural schools.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    skill: makeSkillFixture(),
    checkpointStore: store,
    projectId: 'proj-test-a',
  };

  // NOTE: Skill director gracefully falls back if director call fails unless we fail Stage 1 directly
  // via checkpoint precondition / input validation or inspect Stage 1 retry. Simulate Stage 1 failed checkpoint:
  const seedCp = createInitialCheckpoint({
    projectId: 'proj-test-a',
    fingerprintInput: {
      title: baseInput.title,
      inputMode: 'describe',
      activeRawText: baseInput.promptText,
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      fps: 30,
      qualityMode: 'fast',
      skillId: baseInput.skill.skill.id,
      skillContentHash: baseInput.skill.skill.contentHash,
      uploadedImageId: null,
    },
  });
  seedCp.status = 'FAILED';
  seedCp.currentStage = 'understand';
  seedCp.stages.understand = {
    status: 'FAILED',
    attempts: 1,
    error: classifyRetryableError(new LlmTimeoutError('Stage 1 stalled'), { stage: 'understand' }),
  };
  await store.save(seedCp);

  const res = await runCodeToVideoEngine({
    ...baseInput,
    transport: async (prompt) => {
      const kind = classifyPromptCall(prompt);
      calls.push(kind);
      if (kind === 'skill') {
        if (skillFailsLeft > 0) {
          skillFailsLeft -= 1;
        }
        return mockResponse(
          JSON.stringify({
            polishedText: baseInput.promptText,
            direction: {
              tone: 'Inspiring',
              structure: 'Two beats',
              pacing: 'Crisp',
              visualNotes: 'Use glowing orb',
              lookHint: 'midnight',
            },
            appliedSections: ['s0'],
            howApplied: 'Applied tone.',
            fit: 'high',
            warnings: [],
          })
        );
      }
      if (kind === 'plan') return mockResponse(PLAN_JSON);
      if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Unexpected call: ${kind}`);
    },
  });

  assert.equal(res.checkpoint?.jobId, seedCp.jobId);
  assert.equal(res.checkpoint?.status, 'COMPLETED');
  assert.equal(res.checkpoint?.stages.understand.status, 'COMPLETED');
  assert.equal(res.checkpoint?.stages.plan.status, 'COMPLETED');
  assert.equal(res.checkpoint?.stages.build.status, 'COMPLETED');
  assert.deepEqual(calls, ['skill', 'plan', 'write']);
  assert.equal(res.videoCode.scenesSummary.length, 2);
});

// ============================================================================
// TEST B — Complete Stage 1 & 2, fail in Stage 3 (build) -> Retry skips 1 & 2
// ============================================================================
test('TEST B: Fail in Stage 3 (build) -> Retry skips completed understand & plan stages', async () => {
  const store = createMemoryCheckpointStore();
  const run1Calls = [];
  const run2Calls = [];

  const commonInput = {
    title: 'Solar Growth',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain solar microgrids transforming rural classrooms.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    checkpointStore: store,
    projectId: 'proj-test-b',
  };

  await assert.rejects(
    () =>
      runCodeToVideoEngine({
        ...commonInput,
        transport: async (prompt) => {
          const kind = classifyPromptCall(prompt);
          run1Calls.push(kind);
          if (kind === 'plan') return mockResponse(PLAN_JSON);
          if (kind === 'write') {
            throw new LlmOverloadedError('Model overloaded in code write', {
              model: 'gemini-2.5-flash',
            });
          }
          throw new Error(`Unexpected: ${kind}`);
        },
      }),
    /overloaded/i
  );

  assert.deepEqual(run1Calls, ['plan', 'write']);

  const savedAfterFail = await store.loadLatest();
  assert.ok(savedAfterFail);
  assert.equal(savedAfterFail.status, 'FAILED');
  assert.equal(savedAfterFail.stages.understand.status, 'COMPLETED');
  assert.equal(savedAfterFail.stages.plan.status, 'COMPLETED');
  assert.equal(savedAfterFail.stages.build.status, 'FAILED');
  assert.equal(savedAfterFail.lastPercent, 24);
  assert.equal(findFirstIncompleteStage(savedAfterFail), 'build');

  // Retry: Stage 1 and Stage 2 MUST NOT run again
  const retryRes = await runCodeToVideoEngine({
    ...commonInput,
    transport: async (prompt) => {
      const kind = classifyPromptCall(prompt);
      run2Calls.push(kind);
      if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Stage should have been skipped on Retry: ${kind}`);
    },
  });

  assert.deepEqual(run2Calls, ['write']);
  assert.equal(retryRes.checkpoint?.jobId, savedAfterFail.jobId);
  assert.equal(retryRes.checkpoint?.status, 'COMPLETED');
  assert.equal(retryRes.checkpoint?.lastPercent, 100);
  assert.equal(retryRes.videoCode.scenesSummary.length, 2);
});

// ============================================================================
// TEST C — Partial build sub-stage checkpoint (write succeeds, repair fails -> skips write!)
// ============================================================================
test('TEST C: Partial build sub-checkpoint preserves raw code & skips code-video-write on Retry', async () => {
  const store = createMemoryCheckpointStore();
  const run1Calls = [];
  const run2Calls = [];

  const commonInput = {
    title: 'Solar Growth',
    mode: 'script',
    inputMode: 'script',
    promptText: '',
    scriptText: 'Solar microgrids bring clean power to every rural school.',
    aspect: '16:9',
    duration: '30s',
    resolution: '720p',
    checkpointStore: store,
    projectId: 'proj-test-c',
  };

  await assert.rejects(
    () =>
      runCodeToVideoEngine({
        ...commonInput,
        transport: async (prompt) => {
          const kind = classifyPromptCall(prompt);
          run1Calls.push(kind);
          if (kind === 'plan') return mockResponse(PLAN_JSON);
          if (kind === 'write') return mockResponse(BROKEN_PLACEHOLDER_CODE);
          if (kind === 'repair') {
            throw new LlmTimeoutError('Repair call timed out', { model: 'gemini-2.5-flash' });
          }
          throw new Error(`Unexpected: ${kind}`);
        },
      }),
    /timed out/i
  );

  assert.deepEqual(run1Calls, ['plan', 'write', 'repair']);
  const midCp = await store.loadLatest();
  assert.ok(midCp);
  assert.equal(midCp.stages.build.status, 'FAILED');
  assert.ok(midCp.stages.build.output?.workingRawCode?.includes('window.alert'));
  assert.equal(midCp.stages.build.output?.repairAttemptsDone, 0);
  assert.equal(midCp.lastPercent, 87);

  // Retry: skips understand, skips plan, AND skips code-video-write — runs ONLY repair!
  const retryRes = await runCodeToVideoEngine({
    ...commonInput,
    transport: async (prompt) => {
      const kind = classifyPromptCall(prompt);
      run2Calls.push(kind);
      if (kind === 'repair') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Unexpected LLM call on Retry (expected only repair): ${kind}`);
    },
  });

  assert.deepEqual(run2Calls, ['repair']);
  assert.equal(retryRes.checkpoint?.status, 'COMPLETED');
  assert.equal(retryRes.checkpoint?.stages.build.status, 'COMPLETED');
});

// ============================================================================
// TEST D — Complete Stages 1-3, fail in Stage 4 (polish in best mode) -> Retry runs ONLY polish
// ============================================================================
test('TEST D: Fail in Stage 4 (polish) -> Retry skips Stages 1-3 and runs ONLY polish', async () => {
  const store = createMemoryCheckpointStore();
  const run1Calls = [];
  const run2Calls = [];

  const commonInput = {
    title: 'Solar Growth',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Clean energy empowers rural communities everywhere.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    checkpointStore: store,
    projectId: 'proj-test-d',
  };

  await assert.rejects(
    () =>
      runCodeToVideoEngine(
        {
          ...commonInput,
          transport: async (prompt) => {
            const kind = classifyPromptCall(prompt);
            run1Calls.push(kind);
            if (kind === 'plan') return mockResponse(PLAN_JSON);
            if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
            if (kind === 'polish') {
              throw new LlmAuthError('Invalid API key during polish', { model: 'gemini-2.5-flash' });
            }
            throw new Error(`Unexpected: ${kind}`);
          },
        },
        { qualityMode: 'best' }
      ),
    /Invalid API key/i
  );

  assert.deepEqual(run1Calls, ['plan', 'write', 'polish']);

  const cpAfterPolishFail = await store.loadLatest();
  assert.ok(cpAfterPolishFail);
  assert.equal(cpAfterPolishFail.stages.understand.status, 'COMPLETED');
  assert.equal(cpAfterPolishFail.stages.plan.status, 'COMPLETED');
  assert.equal(cpAfterPolishFail.stages.build.status, 'COMPLETED');
  assert.ok(cpAfterPolishFail.stages.build.output?.verifiedCode);
  assert.equal(cpAfterPolishFail.stages.polish.status, 'FAILED');
  assert.equal(cpAfterPolishFail.lastPercent, 92);

  // Retry in best mode MUST call ONLY polish!
  const retryRes = await runCodeToVideoEngine(
    {
      ...commonInput,
      transport: async (prompt) => {
        const kind = classifyPromptCall(prompt);
        run2Calls.push(kind);
        if (kind === 'polish') {
          return mockResponse(VALID_MOTION_CODE.replace('#38bdf8', '#22c55e'));
        }
        throw new Error(`Should skip Stages 1-3 on Stage 4 Retry, got: ${kind}`);
      },
    },
    { qualityMode: 'best' }
  );

  assert.deepEqual(run2Calls, ['polish']);
  assert.equal(retryRes.checkpoint?.status, 'COMPLETED');
  assert.equal(retryRes.checkpoint?.stages.polish.status, 'COMPLETED');
  assert.match(retryRes.videoCode.code, /#22c55e/);
});

// ============================================================================
// TEST E — Completed output & Export reuse (zero AI calls + no API key stored)
// ============================================================================
test('TEST E: Completed videoCode persists cleanly for Export reuse without API keys or AI re-calls', async () => {
  const backing = new Map();
  const store = createMemoryCheckpointStore(backing);
  let llmCallCount = 0;

  const input = {
    title: 'Solar Growth',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Clean energy story for school assemblies.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    checkpointStore: store,
    projectId: 'proj-test-e',
    transport: async (prompt) => {
      llmCallCount += 1;
      const kind = classifyPromptCall(prompt);
      if (kind === 'plan') return mockResponse(PLAN_JSON);
      if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Unexpected: ${kind}`);
    },
  };

  const out = await runCodeToVideoEngine(input, { qualityMode: 'fast' });
  assert.equal(llmCallCount, 2);
  assert.ok(out.checkpoint?.resultVideoCode);
  assert.equal(out.checkpoint?.status, 'COMPLETED');

  // Verify no API key is ever persisted in serialized storage
  const rawStored = backing.get(out.checkpoint.jobId) || '';
  assert.equal(/AIza|apiKey|geminiApiKey/i.test(rawStored), false);

  const sanitized = sanitizeCheckpointForPersistence({
    ...out.checkpoint,
    apiKey: 'SECRET_SHOULD_BE_STRIPPED',
    geminiApiKey: 'SECRET_SHOULD_BE_STRIPPED',
  });
  assert.equal('apiKey' in sanitized, false);
  assert.equal('geminiApiKey' in sanitized, false);

  // Verify completed videoCode survives reload and passes allowCompleted compatibility
  const reloadedStore = createMemoryCheckpointStore(backing);
  const reloadedCp = await reloadedStore.load(out.checkpoint.jobId);
  assert.ok(reloadedCp);
  const compatCompleted = validateCheckpointCompatibility(
    reloadedCp,
    {
      title: input.title,
      inputMode: 'describe',
      activeRawText: input.promptText,
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      fps: 30,
      qualityMode: 'fast',
      skillId: null,
      skillContentHash: null,
      uploadedImageId: null,
      projectId: 'proj-test-e',
    },
    { allowCompleted: true }
  );
  assert.equal(compatCompleted.compatible, true);
  assert.equal(compatCompleted.checkpoint?.resultVideoCode?.code, out.videoCode.code);
});

// ============================================================================
// TEST F — Browser Refresh / Reload Recovery (fresh store instance reads persisted state)
// ============================================================================
test('TEST F: Page refresh / reload restores checkpoint state & Retry resumes without losing progress', async () => {
  const backingStorage = new Map();
  const preRefreshStore = createMemoryCheckpointStore(backingStorage);
  const preRefreshCalls = [];
  const postRefreshCalls = [];

  const inputSpec = {
    title: 'Solar Growth',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Clean energy narrative.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    projectId: 'proj-test-f',
  };

  await assert.rejects(() =>
    runCodeToVideoEngine({
      ...inputSpec,
      checkpointStore: preRefreshStore,
      transport: async (prompt) => {
        const kind = classifyPromptCall(prompt);
        preRefreshCalls.push(kind);
        if (kind === 'plan') return mockResponse(PLAN_JSON);
        if (kind === 'write') throw new LlmTimeoutError('Connection dropped mid-write');
        throw new Error(`Unexpected: ${kind}`);
      },
    })
  );

  // Simulate full browser reload: brand new memory adapter reading same serialized backingStorage
  const postRefreshStore = createMemoryCheckpointStore(backingStorage);
  const recovered = await postRefreshStore.loadLatest();
  assert.ok(recovered);
  assert.equal(recovered.status, 'FAILED');
  assert.equal(recovered.lastPercent, 24);
  assert.equal(recovered.stages.understand.status, 'COMPLETED');
  assert.equal(recovered.stages.plan.status, 'COMPLETED');

  const res = await runCodeToVideoEngine({
    ...inputSpec,
    checkpointStore: postRefreshStore,
    resumeCheckpoint: recovered,
    transport: async (prompt) => {
      const kind = classifyPromptCall(prompt);
      postRefreshCalls.push(kind);
      if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Unexpected re-execution after refresh: ${kind}`);
    },
  });

  assert.deepEqual(preRefreshCalls, ['plan', 'write']);
  assert.deepEqual(postRefreshCalls, ['write']);
  assert.equal(res.checkpoint?.jobId, recovered.jobId);
  assert.equal(res.checkpoint?.status, 'COMPLETED');
});

// ============================================================================
// TEST G — Input / Skill / Format Change & Corrupted Checkpoint Invalidation
// ============================================================================
test('TEST G: Changing script, Skill, or format invalidates stale checkpoint cleanly and starts fresh', async () => {
  const store = createMemoryCheckpointStore();
  const baseInput = {
    title: 'Solar Growth',
    mode: 'script',
    inputMode: 'script',
    promptText: '',
    scriptText: 'Original script sentence one. Original script sentence two.',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    checkpointStore: store,
    projectId: 'proj-test-g',
  };

  await assert.rejects(() =>
    runCodeToVideoEngine({
      ...baseInput,
      transport: async (prompt) => {
        const kind = classifyPromptCall(prompt);
        if (kind === 'plan') return mockResponse(PLAN_JSON);
        throw new LlmTimeoutError('Write failed');
      },
    })
  );

  const failedCp = await store.loadLatest();
  assert.ok(failedCp);

  // 1. Format change check
  const formatCompat = validateCheckpointCompatibility(failedCp, {
    title: baseInput.title,
    inputMode: 'script',
    activeRawText: baseInput.scriptText,
    aspect: '16:9',
    duration: '30s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
    projectId: 'proj-test-g',
  });
  assert.equal(formatCompat.compatible, false);
  assert.match(formatCompat.reason || '', /format|aspect/i);

  // 2. Skill change check
  const skillCompat = validateCheckpointCompatibility(failedCp, {
    title: baseInput.title,
    inputMode: 'script',
    activeRawText: baseInput.scriptText,
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
    skillId: 'sk-new',
    skillContentHash: 'hash123',
    uploadedImageId: null,
    projectId: 'proj-test-g',
  });
  assert.equal(skillCompat.compatible, false);
  assert.match(skillCompat.reason || '', /skill/i);

  // 3. Corrupted output check
  const corrupted = JSON.parse(JSON.stringify(failedCp));
  corrupted.stages.plan.output = { creativePlan: { title: 'Broken', language: 'en', totalDuration: 10, palette: ['#000'], fontFamily: 'Inter', visualStyle: '', scenes: [] }, modelUsed: 'x' };
  const corruptCompat = validateCheckpointCompatibility(corrupted, {
    title: baseInput.title,
    inputMode: 'script',
    activeRawText: baseInput.scriptText,
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
    projectId: 'proj-test-g',
  });
  assert.equal(corruptCompat.compatible, false);

  // 4. Edited script triggers onCheckpointInvalidated and starts fresh from Stage 1 (plan + write)
  let invalidatedReason = '';
  const freshCalls = [];
  const freshRes = await runCodeToVideoEngine({
    ...baseInput,
    scriptText: 'Completely rewritten script about ocean tides.',
    onCheckpointInvalidated: (reason) => {
      invalidatedReason = reason;
    },
    transport: async (prompt) => {
      const kind = classifyPromptCall(prompt);
      freshCalls.push(kind);
      if (kind === 'plan') return mockResponse(PLAN_JSON);
      if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Unexpected: ${kind}`);
    },
  });

  assert.match(invalidatedReason, /script changed/i);
  assert.deepEqual(freshCalls, ['plan', 'write']);
  assert.notEqual(freshRes.checkpoint?.jobId, failedCp.jobId);
  assert.equal(freshRes.checkpoint?.status, 'COMPLETED');
});

// ============================================================================
// TEST H — Repeated Retries Preserve jobId/projectId, No Duplicates, Monotonic %
// ============================================================================
test('TEST H: Repeated retries preserve jobId & projectId, avoid duplicates, and keep progress monotonic', async () => {
  const store = createMemoryCheckpointStore();
  const observedPercents = [];

  const input = {
    title: 'Solar Growth',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain microgrids clearly.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    projectId: 'proj-test-h',
    checkpointStore: store,
    onProgress: (p) => {
      if (p.stage !== 'error') observedPercents.push(p.percent);
    },
  };

  // Fail 1 (build)
  await assert.rejects(() =>
    runCodeToVideoEngine({
      ...input,
      transport: async (prompt) => {
        if (classifyPromptCall(prompt) === 'plan') return mockResponse(PLAN_JSON);
        throw new LlmTimeoutError('First write timeout');
      },
    })
  );
  const cp1 = await store.loadLatest();
  const firstJobId = cp1.jobId;

  // Fail 2 (build retry fails again)
  await assert.rejects(() =>
    runCodeToVideoEngine({
      ...input,
      transport: async () => {
        throw new LlmTimeoutError('Second write timeout');
      },
    })
  );
  const cp2 = await store.loadLatest();
  assert.equal(cp2.jobId, firstJobId);
  assert.equal(cp2.projectId, 'proj-test-h');
  assert.equal(cp2.retryCount, 1);

  // Retry 3 succeeds
  const finalRes = await runCodeToVideoEngine({
    ...input,
    transport: async (prompt) => {
      const kind = classifyPromptCall(prompt);
      if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
      throw new Error(`Unexpected call: ${kind}`);
    },
  });

  assert.equal(finalRes.checkpoint?.jobId, firstJobId);
  assert.equal(finalRes.checkpoint?.projectId, 'proj-test-h');
  assert.equal(finalRes.checkpoint?.retryCount, 2);
  assert.equal(finalRes.videoCode.scenesSummary.length, 2);

  // Verify monotonic progress (never decreased)
  for (let i = 1; i < observedPercents.length; i++) {
    assert.ok(
      observedPercents[i] >= observedPercents[i - 1],
      `Progress went backwards: ${observedPercents[i - 1]} -> ${observedPercents[i]}`
    );
  }
  assert.equal(observedPercents[observedPercents.length - 1], 100);
});

// ============================================================================
// TEST I — Cancel Mid-Generation Leaves Checkpoint Clean & Non-Corrupted
// ============================================================================
test('TEST I: Cancel mid-stage aborts cleanly, marks CANCELLED, and keeps completed Stage 1 intact', async () => {
  const store = createMemoryCheckpointStore();
  const controller = new AbortController();

  await assert.rejects(
    () =>
      runCodeToVideoEngine({
        title: 'Cancel Test',
        mode: 'idea',
        inputMode: 'describe',
        promptText: 'Topic about forest ecosystems.',
        scriptText: '',
        aspect: '9:16',
        duration: '30s',
        resolution: '720p',
        checkpointStore: store,
        signal: controller.signal,
        transport: async (prompt) => {
          const kind = classifyPromptCall(prompt);
          if (kind === 'plan') {
            controller.abort();
            throw new DOMException('Aborted by user', 'AbortError');
          }
          throw new Error(`Unexpected: ${kind}`);
        },
      }),
    (err) => err instanceof DOMException && err.name === 'AbortError'
  );

  const cp = await store.loadLatest();
  assert.ok(cp);
  assert.equal(cp.status, 'CANCELLED');
  assert.equal(cp.stages.understand.status, 'COMPLETED');
  assert.ok(cp.stages.understand.output?.analysis);
  assert.equal(cp.stages.plan.status, 'PENDING');
  assert.notEqual(cp.status, 'COMPLETED');
  assert.equal(cp.lastPercent < 100, true);
});

// ============================================================================
// TEST J — Clean End-to-End Generation in Both Fast and Best Modes
// ============================================================================
test('TEST J: Clean end-to-end generation succeeds normally in Fast and Best modes', async () => {
  const storeFast = createMemoryCheckpointStore();
  const outFast = await runCodeToVideoEngine(
    {
      title: 'Clean Fast Run',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Explain photosynthesis cleanly.',
      scriptText: '',
      aspect: '1:1',
      duration: '30s',
      resolution: '720p',
      checkpointStore: storeFast,
      transport: async (prompt) => {
        const kind = classifyPromptCall(prompt);
        if (kind === 'plan') return mockResponse(PLAN_JSON);
        if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
        throw new Error(`Unexpected call in fast mode: ${kind}`);
      },
    },
    { qualityMode: 'fast' }
  );

  assert.equal(outFast.checkpoint?.version, CHECKPOINT_VERSION);
  assert.equal(outFast.checkpoint?.status, 'COMPLETED');
  assert.equal(outFast.checkpoint?.stages.polish.status, 'SKIPPED');
  assert.equal(outFast.checkpoint?.lastPercent, 100);

  const storeBest = createMemoryCheckpointStore();
  const outBest = await runCodeToVideoEngine(
    {
      title: 'Clean Best Run',
      mode: 'script',
      inputMode: 'script',
      promptText: '',
      scriptText: 'Sunlight fuels every leaf on earth through chlorophyll.',
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      checkpointStore: storeBest,
      transport: async (prompt) => {
        const kind = classifyPromptCall(prompt);
        if (kind === 'plan') return mockResponse(PLAN_JSON);
        if (kind === 'write') return mockResponse(VALID_MOTION_CODE);
        if (kind === 'polish') return mockResponse(VALID_MOTION_CODE);
        throw new Error(`Unexpected: ${kind}`);
      },
    },
    { qualityMode: 'best' }
  );

  assert.equal(outBest.checkpoint?.status, 'COMPLETED');
  assert.equal(outBest.checkpoint?.stages.polish.status, 'COMPLETED');
  assert.equal(outBest.checkpoint?.lastPercent, 100);

  // Verify auth error classification never marks fix-key errors as silently retryable without action
  const authInfo = classifyRetryableError(new LlmAuthError('API_KEY_INVALID'), { stage: 'plan' });
  assert.equal(authInfo.isRetryable, false);
  assert.equal(authInfo.actionRequired, 'fix_key');
  assert.equal(computeMonotonicPercent(40, 10), 40);
  assert.equal(computeInputFingerprint({
    title: 'A',
    inputMode: 'describe',
    activeRawText: 'hello',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
  }).length, 16);
});
