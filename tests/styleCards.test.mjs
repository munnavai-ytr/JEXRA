import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatStyleCardDirectionBlock,
  parseAndValidateStyleCardJson,
  STYLE_CARD_MAX_TOTAL_CHARS,
} from '../lib/styles.ts';
import {
  buildInputSnapshot,
  CHECKPOINT_VERSION,
  computeInputFingerprint,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import {
  buildCodeWriterPrompts,
  buildDirectorPlanPrompts,
  buildRepairPrompt,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';
import {
  appendStyleDirectionNotes,
  runCodeToVideoStudioEngine,
} from '../services/engine/index.ts';

const SAMPLE_VALID_CARD = {
  schemaVersion: 1,
  id: 'editorial-ink-v1',
  name: 'Editorial Ink',
  description: 'High-contrast ink outlines over warm paper',
  look: 'Crisp dark slate ink, warm cream background, bold vermilion accents',
  structure: 'Tight 3-second visual beats with strong opening hook',
  camera: 'Slow linear push-in with subtle layered parallax',
  variety: 'Alternate split layouts and centered focal diagrams every scene',
  captions: 'Uppercase kicker plus clean bottom two-line subtitle',
  audio: 'Crisp paper brush transitions and low woodblock ticks',
  avoid: 'Neon glows, floating confetti, and blurry gradients',
};

const VALID_PLAN_JSON = JSON.stringify({
  title: 'Solar Test',
  language: 'en',
  totalDuration: 12,
  palette: ['#0b1020', '#171f36', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
  fontFamily: 'Inter',
  visualStyle: 'Crisp vector explainer',
  creativeDirection: {
    contentKind: 'tech',
    artDirection: 'Clean technical contrast',
    paletteRoles: {
      background: '#0b1020',
      backgroundAlt: '#171f36',
      surface: '#1e293b',
      accent: '#38bdf8',
      accent2: '#f59e0b',
      text: '#f8fafc',
      muted: '#94a3b8',
    },
    typeSystem: {
      headlineFloorRatio: 0.072,
      bodyFloorRatio: 0.042,
      captionFloorRatio: 0.034,
      numberTreatment: 'tabular-bold',
      keywordEmphasis: 'accent-highlight',
    },
    motionLanguage: {
      feel: 'crisp-editorial',
      easingFamily: 'ease-out',
      staggerSec: 0.08,
    },
    transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left'],
  },
  scenes: [
    {
      id: 'scene_1',
      label: 'Hook',
      start: 0,
      end: 4,
      narration: 'Sunlight hits the panel.',
      visualConcept: 'Sunbeam strikes solar cell',
      primaryText: 'Solar Capture',
      secondaryText: '24% peak cell efficiency',
      motif: 'ring',
      transition: 'crossfade',
      transitionIn: 'crossfade',
      transitionOut: 'accent-wipe',
      mainSubject: 'solar panel',
      visualNeed: 'literal_subject',
      visualMedium: 'literal_illustration',
      composition: { layout: 'hero-center' },
    },
    {
      id: 'scene_2',
      label: 'Storage',
      start: 4,
      end: 8,
      narration: 'Energy flows into cells.',
      visualConcept: 'Animated energy meter bar',
      primaryText: 'Smart Storage',
      secondaryText: '12 kWh daily reserve',
      motif: 'bars',
      transition: 'accent-wipe',
      transitionIn: 'accent-wipe',
      transitionOut: 'slide-left',
      mainSubject: 'battery',
      visualNeed: 'chart',
      visualMedium: 'chart',
      composition: { layout: 'split-left' },
    },
    {
      id: 'scene_3',
      label: 'Power',
      start: 8,
      end: 12,
      narration: 'Homes run all night.',
      visualConcept: 'Glowing home grid circuit',
      primaryText: 'Clean Night Power',
      secondaryText: 'Zero grid interruptions',
      motif: 'cards',
      transition: 'slide-left',
      transitionIn: 'slide-left',
      transitionOut: 'crossfade',
      mainSubject: 'house',
      visualNeed: 'diagram',
      visualMedium: 'diagram',
      composition: { layout: 'top-bottom' },
    },
  ],
});

const VALID_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, w, h);
  api.drawGlowOrb(ctx, w * 0.5, h * 0.35, S * 0.34, '#38bdf8', 0.25);
  api.drawTextBox(ctx, state.title || 'Solar Test', {
    x: w * 0.08,
    y: h * 0.45,
    maxWidth: w * 0.84,
    maxHeight: h * 0.25,
    fontSize: Math.round(S * 0.068),
    fontWeight: 700,
    color: '#f8fafc',
    align: 'center',
    language: state.language,
    fontFamily: 'Inter',
  });
}
`;

function makeModel(id = 'gemini-2.5-flash') {
  return {
    id,
    name: `models/${id}`,
    displayName: id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
    outputTokenLimit: 65536,
  };
}

// ---------------------------------------------------------------------------
// 1. Style Card JSON Validation
// ---------------------------------------------------------------------------

test('parseAndValidateStyleCardJson accepts valid full and minimal v1 cards', () => {
  const fullRes = parseAndValidateStyleCardJson(JSON.stringify(SAMPLE_VALID_CARD));
  assert.equal(fullRes.ok, true);
  if (fullRes.ok) {
    assert.equal(fullRes.style.id, 'editorial-ink-v1');
    assert.equal(fullRes.style.name, 'Editorial Ink');
    assert.equal(fullRes.style.avoid, 'Neon glows, floating confetti, and blurry gradients');
  }

  const minimalRes = parseAndValidateStyleCardJson(
    JSON.stringify({
      schemaVersion: 1,
      id: 'minimal-clean',
      name: 'Minimal Clean',
      description: 'Clean crisp layout',
      look: 'White paper background with slate typography',
      camera: '   ',
    })
  );
  assert.equal(minimalRes.ok, true);
  if (minimalRes.ok) {
    assert.equal(minimalRes.style.camera, undefined);
  }
});

test('parseAndValidateStyleCardJson rejects bad JSON, missing fields, wrong types, oversized >2800, bad id, and HTML with Bengali errors', () => {
  // Invalid JSON / corrupted string never crashes
  const badJson = parseAndValidateStyleCardJson('{broken json');
  assert.equal(badJson.ok, false);
  if (!badJson.ok) assert.ok(badJson.errors.length >= 1);

  // Missing required fields
  const missingReq = parseAndValidateStyleCardJson(
    JSON.stringify({ schemaVersion: 1, id: 'valid-id', name: 'Valid' })
  );
  assert.equal(missingReq.ok, false);
  if (!missingReq.ok) {
    assert.ok(missingReq.errors.some((e) => e.includes('description')));
    assert.ok(missingReq.errors.some((e) => e.includes('look')));
  }

  // Wrong types (schemaVersion string, name number, avoid array)
  const wrongType = parseAndValidateStyleCardJson(
    JSON.stringify({
      schemaVersion: '1',
      id: 'valid-id',
      name: 123,
      description: 'Desc',
      look: 'Clean look',
      avoid: ['confetti'],
    })
  );
  assert.equal(wrongType.ok, false);
  if (!wrongType.ok) {
    assert.ok(wrongType.errors.some((e) => e.includes('schemaVersion')));
    assert.ok(wrongType.errors.some((e) => e.includes('name')));
    assert.ok(wrongType.errors.some((e) => e.includes('avoid')));
  }

  // Bad id formats (uppercase/spaces, snake_case, reserved "auto")
  for (const badId of ['Editorial Ink', 'bad_id', '--dash', 'auto']) {
    const idCheck = parseAndValidateStyleCardJson(
      JSON.stringify({
        schemaVersion: 1,
        id: badId,
        name: 'Test',
        description: 'Desc',
        look: 'Look',
      })
    );
    assert.equal(idCheck.ok, false, `Expected id "${badId}" to be rejected`);
  }

  // Reject HTML tags
  const htmlCheck = parseAndValidateStyleCardJson(
    JSON.stringify({
      schemaVersion: 1,
      id: 'safe-id',
      name: 'Safe <script>alert(1)</script>',
      description: 'Desc <b>bold</b>',
      look: 'Dark matte style',
    })
  );
  assert.equal(htmlCheck.ok, false);
  if (!htmlCheck.ok) {
    assert.ok(htmlCheck.errors.some((e) => e.includes('HTML')));
  }

  // Exact 2800 boundary passes; 2801 fails
  const baseFields = {
    schemaVersion: 1,
    id: 'size-check',
    name: 'Size Check',
    description: 'Boundary check',
  };
  const usedChars =
    baseFields.id.length + baseFields.name.length + baseFields.description.length;
  const exact2800 = parseAndValidateStyleCardJson(
    JSON.stringify({
      ...baseFields,
      look: 'x'.repeat(STYLE_CARD_MAX_TOTAL_CHARS - usedChars),
    })
  );
  assert.equal(exact2800.ok, true);

  const over2800 = parseAndValidateStyleCardJson(
    JSON.stringify({
      ...baseFields,
      look: 'x'.repeat(STYLE_CARD_MAX_TOTAL_CHARS - usedChars + 1),
    })
  );
  assert.equal(over2800.ok, false);
  if (!over2800.ok) {
    assert.ok(over2800.errors.some((e) => e.includes('২৮০০') || e.includes('2800')));
  }
});

// ---------------------------------------------------------------------------
// 2. Auto Mode = Byte-for-Byte Identical Prompts & Zero Extra AI Requests
// ---------------------------------------------------------------------------

test('Auto mode produces byte-for-byte identical notes and prompts as before', async () => {
  assert.equal(appendStyleDirectionNotes('', null), '');
  assert.equal(appendStyleDirectionNotes('', undefined), '');
  assert.equal(appendStyleDirectionNotes('Existing skill notes', null), 'Existing skill notes');

  const analysis = analyzeEngineInput({
    title: 'Solar Test',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain solar battery energy storage in three crisp scenes.',
    scriptText: '',
    duration: '15s',
  });

  const baselinePlanPrompt = buildDirectorPlanPrompts({
    title: 'Solar Test',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
    skillDirectionNotes: undefined,
  });
  const autoPlanPrompt = buildDirectorPlanPrompts({
    title: 'Solar Test',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
    skillDirectionNotes: appendStyleDirectionNotes('', null) || undefined,
  });
  assert.deepEqual(autoPlanPrompt, baselinePlanPrompt);

  const parsedPlan = JSON.parse(VALID_PLAN_JSON);
  const baselineWritePrompt = buildCodeWriterPrompts({
    plan: parsedPlan,
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 24,
    hasUploadedImage: false,
    skillDirectionNotes: undefined,
  });
  const autoWritePrompt = buildCodeWriterPrompts({
    plan: parsedPlan,
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 24,
    hasUploadedImage: false,
    skillDirectionNotes: appendStyleDirectionNotes('', undefined) || undefined,
  });
  assert.deepEqual(autoWritePrompt, baselineWritePrompt);

  const baselineRepairPrompt = buildRepairPrompt({
    brokenCode: 'function renderFrame() {}',
    errors: ['Syntax issue'],
    plan: parsedPlan,
    width: 720,
    height: 1280,
    skillDirectionNotes: undefined,
  });
  const autoRepairPrompt = buildRepairPrompt({
    brokenCode: 'function renderFrame() {}',
    errors: ['Syntax issue'],
    plan: parsedPlan,
    width: 720,
    height: 1280,
    skillDirectionNotes: appendStyleDirectionNotes('', null) || undefined,
  });
  assert.deepEqual(autoRepairPrompt, baselineRepairPrompt);

  // Full engine comparison: omitted styleCard vs styleCard: null
  const captureCalls = async (styleCardArg) => {
    const prompts = [];
    const mockProvider = {
      name: 'mock',
      capabilities: {
        streaming: true,
        vision: false,
        systemInstruction: true,
        jsonMode: true,
        thinkingControl: true,
      },
      async resolveModel(m) {
        return m || 'gemini-2.5-flash';
      },
      async generate() {
        throw new Error('unused');
      },
      async stream(req) {
        prompts.push({
          sys: req.systemInstruction,
          prompt: req.prompt,
          mime: req.responseMimeType,
        });
        return {
          text: req.responseMimeType === 'application/json' ? VALID_PLAN_JSON : VALID_CODE,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 500, output: 600, thoughts: 0, total: 1100 },
          raw: null,
        };
      },
    };

    await runCodeToVideoEngine(
      {
        title: 'Solar Test',
        mode: 'idea',
        promptText: 'Explain solar battery energy storage in three crisp scenes.',
        aspect: '9:16',
        duration: '15s',
        resolution: '720p',
        model: 'gemini-2.5-flash',
        backupEnabled: false,
        provider: mockProvider,
        forceRestart: true,
        ...(styleCardArg !== undefined ? { styleCard: styleCardArg } : {}),
      },
      { qualityMode: 'fast', fps: 24, availableModels: [makeModel()] }
    );
    return prompts;
  };

  const baselineEnginePrompts = await captureCalls(undefined);
  const autoNullEnginePrompts = await captureCalls(null);
  assert.equal(baselineEnginePrompts.length, 2);
  assert.deepEqual(autoNullEnginePrompts, baselineEnginePrompts);
});

// ---------------------------------------------------------------------------
// 3. Selecting a Style Injects Its Block Once + Boundary Rule Covers Style Cards
// ---------------------------------------------------------------------------

test('selected style injects Style Card block once into plan, code-write, and repair prompts with Boundary Rule and zero extra AI calls', async () => {
  const validStyle = parseAndValidateStyleCardJson(JSON.stringify(SAMPLE_VALID_CARD));
  assert.equal(validStyle.ok, true);
  const styleCard = validStyle.ok ? validStyle.style : SAMPLE_VALID_CARD;

  const styleBlock = formatStyleCardDirectionBlock(styleCard);
  assert.ok(styleBlock.startsWith('Style Card (Editorial Ink)'));
  assert.ok(styleBlock.includes('- Look: Crisp dark slate ink'));
  assert.ok(styleBlock.includes('- Avoid: Neon glows'));

  const streamCalls = [];
  let writeAttempts = 0;

  const mockProvider = {
    name: 'mock',
    capabilities: {
      streaming: true,
      vision: false,
      systemInstruction: true,
      jsonMode: true,
      thinkingControl: true,
    },
    async resolveModel(m) {
      return m || 'gemini-2.5-flash';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream(req) {
      streamCalls.push({
        mime: req.responseMimeType,
        systemInstruction: req.systemInstruction || '',
        prompt: req.prompt,
      });
      if (req.responseMimeType === 'application/json') {
        return {
          text: VALID_PLAN_JSON,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 700, output: 900, thoughts: 0, total: 1600 },
          raw: null,
        };
      }
      writeAttempts += 1;
      // First write returns intentionally invalid code to verify repair prompt also receives Style Card once
      if (writeAttempts === 1) {
        return {
          text: 'function brokenCode() { return 1; }',
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 800, output: 100, thoughts: 0, total: 900 },
          raw: null,
        };
      }
      return {
        text: VALID_CODE,
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 800, output: 600, thoughts: 0, total: 1400 },
        raw: null,
      };
    },
  };

  await runCodeToVideoStudioEngine({
    title: 'Solar Test',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain solar battery energy storage in three crisp scenes.',
    scriptText: '',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    model: 'gemini-2.5-flash',
    backupEnabled: false,
    provider: mockProvider,
    availableModels: [makeModel()],
    styleCard,
    forceRestart: true,
  });

  // 1 plan + 1 write + 1 repair (0 extra AI requests for Style itself)
  assert.equal(streamCalls.length, 3);

  const countOccurrences = (haystack, needle) =>
    haystack.split(needle).length - 1;

  // Plan prompt has Style Card once + Skill Boundary Rule in systemInstruction covering style cards
  assert.equal(countOccurrences(streamCalls[0].prompt, 'Style Card (Editorial Ink)'), 1);
  assert.ok(streamCalls[0].systemInstruction.includes('7. Skill Boundary Rule:'));
  assert.ok(streamCalls[0].systemInstruction.includes('Style cards are covered too'));

  // Code-write prompt has Style Card once
  assert.equal(countOccurrences(streamCalls[1].prompt, 'Style Card (Editorial Ink)'), 1);

  // Repair prompt also receives Style Card once via skillDirectionNotes plumbing
  assert.equal(countOccurrences(streamCalls[2].prompt, 'Style Card (Editorial Ink)'), 1);
});

// ---------------------------------------------------------------------------
// 4. Checkpoint Input Fingerprint Changes When Style Changes
// ---------------------------------------------------------------------------

test('checkpoint input fingerprint and compatibility reject stale runs when selected style changes', () => {
  const baseParams = {
    title: 'Solar Explainer',
    inputMode: 'describe',
    activeRawText: 'Explain solar battery energy storage.',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    fps: 24,
    qualityMode: 'fast',
  };

  const fpOmitted = computeInputFingerprint(baseParams);
  const fpNull = computeInputFingerprint({ ...baseParams, styleId: null });
  const fpAuto = computeInputFingerprint({ ...baseParams, styleId: 'auto' });
  const fpStyleA = computeInputFingerprint({ ...baseParams, styleId: 'editorial-ink-v1' });
  const fpStyleB = computeInputFingerprint({ ...baseParams, styleId: 'blueprint-mono' });

  assert.equal(fpOmitted, fpAuto);
  assert.equal(fpNull, fpAuto);
  assert.notEqual(fpStyleA, fpAuto);
  assert.notEqual(fpStyleA, fpStyleB);

  assert.equal(buildInputSnapshot({ ...baseParams, styleId: null }).styleId, 'auto');
  assert.equal(buildInputSnapshot({ ...baseParams, styleId: 'editorial-ink-v1' }).styleId, 'editorial-ink-v1');

  const fakeFailedCp = {
    version: CHECKPOINT_VERSION,
    jobId: 'job_style_test',
    engine: 'canvas2d-code-v1',
    inputFingerprint: fpStyleA,
    inputSnapshot: buildInputSnapshot({ ...baseParams, styleId: 'editorial-ink-v1' }),
    status: 'FAILED',
    currentStage: 'build',
    lastPercent: 24,
    retryCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:01:00.000Z',
    stages: {
      understand: {
        status: 'COMPLETED',
        attempts: 1,
        output: {
          workingPrompt: baseParams.activeRawText,
          workingScript: '',
          workingUpload: '',
          skillDirectionNotes: 'Style Card (Editorial Ink)',
          analysis: analyzeEngineInput({
            title: baseParams.title,
            mode: 'idea',
            inputMode: 'describe',
            promptText: baseParams.activeRawText,
            scriptText: '',
            duration: '30s',
          }),
        },
      },
      plan: { status: 'PENDING', attempts: 0 },
      build: { status: 'FAILED', attempts: 1 },
      polish: { status: 'PENDING', attempts: 0 },
    },
  };

  // Same style -> compatible
  const sameCompat = validateCheckpointCompatibility(fakeFailedCp, {
    ...baseParams,
    styleId: 'editorial-ink-v1',
  });
  assert.equal(sameCompat.compatible, true);

  // Switched to another style -> incompatible
  const diffStyleCompat = validateCheckpointCompatibility(fakeFailedCp, {
    ...baseParams,
    styleId: 'blueprint-mono',
  });
  assert.equal(diffStyleCompat.compatible, false);

  // Switched back to Auto -> incompatible
  const autoCompat = validateCheckpointCompatibility(fakeFailedCp, {
    ...baseParams,
    styleId: null,
  });
  assert.equal(autoCompat.compatible, false);
});
