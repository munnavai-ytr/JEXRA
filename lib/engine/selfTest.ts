import { AspectRatio } from '@/lib/types';
import {
  LlmAuthError,
  LlmBadResponseError,
  LlmNetworkError,
  LlmProvider,
  LlmRateLimitError,
  LlmTimeoutError,
} from '@/lib/llm/provider';
import { classifyLlmError } from '@/lib/llm/geminiProvider';
import { useAppStore } from '@/store/useAppStore';
import { analyzeEngineInput } from './analysis';
import { BRAIN_CORE } from './brain/core';
import { buildBrain, describeComponentsForPrompt } from './brain/modules';
import { guardAndRepairBlueprint, inspectShotContent } from './contentGuard';
import {
  computeTextOnlyPercent,
  countDistinctMotionTypes,
  getEarliestForegroundChange,
} from './editor';
import { buildSmartFallbackDocument } from './fallback';
import { resolveLook } from './looks';
import { inspectSceneQuality, measureLongestStaticRun, runQualityPass, SceneQualityCheck } from './quality';
import { salvageBlueprintEnvelope, salvagePlanEnvelope } from './salvage';
import { SAMPLE_YOUTUBE_BLUEPRINT } from './sampleBlueprint';
import { FlatShotSlots, slotsToTree } from './slots';
import { px, TOKENS } from './tokens';
import { BlueprintDocument, BlueprintShot, SCENE_KINDS, SceneKind } from './types';
import { compileAndPolishBlueprint, runStudioEngine } from '@/services/engine';
import { enforceFreeShotCap, sanitizeFreeTree } from '@/services/engine/blueprint';
import { GeminiStreamTransport, ReportAccumulator } from '@/services/engine/reliableGemini';
import { buildContactSheets, packContactSheetLayout, reviewRenderedVideoWithAi } from '@/services/engine/reviewer';
import { callGeminiStream, GeminiApiError } from '@/services/gemini';

export interface AspectSelfTestResult {
  aspect: AspectRatio;
  passed: boolean;
  sceneCount: number;
  qualityFixes: number;
  durationSec: number;
  failures: string[];
  timeMs: number;
}

export interface V2SelfTestSuiteResult {
  name: string;
  passed: boolean;
  detail: string;
  timeMs: number;
}

export interface EngineSelfTestReport {
  allPassed: boolean;
  totalTimeMs: number;
  aspects: AspectSelfTestResult[];
  v2Suites: V2SelfTestSuiteResult[];
}

function formatQualityFlags(q: SceneQualityCheck): string {
  return [
    q.clipped ? 'clipped' : '',
    q.overlapping ? 'overlap' : '',
    q.tinyFont ? 'tinyFont' : '',
    q.lowContrast ? 'lowContrast' : '',
    q.blankFrame ? 'blankFrame' : '',
    q.tooShort ? 'tooShort' : '',
    q.inkOutOfRange ? `ink=${q.inkCoverage}` : '',
    q.heroMissingOrSmall ? 'heroSmall' : '',
    q.weakMotion ? 'weakMotion' : '',
    q.longStaticHold ? `static=${q.longestStaticRunSec}s` : '',
    q.textOnly ? 'textOnly' : '',
  ]
    .filter(Boolean)
    .join(',');
}

const ALL_ASPECTS: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5'];

function makeSlotsForKind(kind: SceneKind): { say: string; slots: FlatShotSlots } {
  switch (kind) {
    case 'hook':
      return {
        say: 'Stop losing viewers in the first three seconds.',
        slots: { h: 'Stop **Losing** Viewers Early', sub: 'Hook them visually right away' },
      };
    case 'title':
      return {
        say: 'Here is how clean visual pacing transforms retention.',
        slots: { h: 'Clean Visual **Pacing**', sub: 'Three practical steps' },
      };
    case 'statement':
      return {
        say: 'Every shot needs one clear focal element on screen.',
        slots: { h: 'One Clear **Focal** Element', sub: 'Avoid cluttered multi-paragraph slides' },
      };
    case 'steps':
      return {
        say: 'Write the hook, pair strong visuals, and tighten transitions.',
        slots: {
          h: 'Three **Build** Steps',
          items: [
            { t: 'Open Strong', d: 'Start with conflict or outcome' },
            { t: 'Show Proof', d: 'Pair real numbers with visuals' },
            { t: 'End Crisp', d: 'Leave one clear takeaway' },
          ],
        },
      };
    case 'compare':
      return {
        say: 'Focused frames consistently outperform crowded slides.',
        slots: {
          a: { t: 'Crowded', items: ['Tiny text', 'Too many ideas'] },
          b: { t: 'Focused', items: ['Large type', 'One core point'] },
        },
      };
    case 'stat':
      return {
        say: 'Focused thumbnails can triple your click rate.',
        slots: { v: 3, suf: 'x', label: 'Higher Click Rate', h: 'BENCHMARK' },
      };
    case 'chart':
      return {
        say: 'Watch time rises steadily once clutter is removed.',
        slots: { h: 'Retention Curve', pts: [22, 41, 68, 89], end: '89%' },
      };
    case 'timeline':
      return {
        say: 'Plan the hook, draft beats, then refine timing.',
        slots: {
          h: 'Production Timeline',
          items: [
            { l: 'Min 1', t: 'Draft Hook' },
            { l: 'Min 5', t: 'Build Visuals' },
            { l: 'Min 9', t: 'Final Polish' },
          ],
        },
      };
    case 'flow':
      return {
        say: 'Idea flows into structured beats and rendered frames.',
        slots: { h: 'Studio Pipeline', nodes: ['Idea', 'Beats', 'Layouts', 'Video'] },
      };
    case 'checklist':
      return {
        say: 'Check contrast, safe margins, and reading speed before exporting.',
        slots: { h: 'Pre-Export Check', items: ['High Contrast', '8% Safe Margin', '3s+ Read Time'] },
      };
    case 'quote':
      return {
        say: 'Clarity beats cleverness every single time.',
        slots: { h: 'Clarity beats cleverness every time.', by: 'Editorial Rule' },
      };
    case 'split':
      return {
        say: 'Pairing an icon card with short bullets boosts scan speed.',
        slots: { h: 'Faster **Scanning**', items: ['Anchor visual left', 'Short copy right'] },
      };
    case 'gallery':
      return {
        say: 'Mix charts, comparisons, UI mockups, and quotes naturally.',
        slots: { h: 'Shot Variety', items: ['Data Cards', 'Process Flows', 'UI Demos', 'Clean Quotes'] },
      };
    case 'ui-demo':
      return {
        say: 'Type your channel name and click Create.',
        slots: {
          frame: 'browser',
          url: 'studio.app/new',
          blocks: [
            { c: 'input', id: 'name_in', l: 'Channel Name', sub: 'Daily Science' },
            { c: 'button', id: 'create_btn', l: 'Create Channel' },
          ],
          fx: [
            { t: 0.4, to: 'name_in', act: 'type', text: 'Daily Science' },
            { t: 1.4, to: 'create_btn', act: 'click' },
            { t: 1.3, focus: 'create_btn', zoom: 1.5 },
          ],
        },
      };
    case 'cta':
      return {
        say: 'Apply this checklist to your next project today.',
        slots: { h: 'Build Your Next **Video**', sub: 'Start Now' },
      };
  }
}

async function runSalvageSuite(): Promise<V2SelfTestSuiteResult> {
  const t0 = performance.now();
  const failures: string[] = [];

  // 1. Truncated shots mid-object
  const s1 = salvageBlueprintEnvelope(
    '{"t":"Growth","lang":"en","look":"ocean","shots":[{"k":"hook","say":"First shot","h":"One"},{"k":"stat","say":"Second shot","v":42},{"k":"steps","say":"Cut off...'
  );
  if (s1.shots.length !== 2 || s1.completeParse) failures.push(`s1 expected 2 salvaged shots, got ${s1.shots.length}`);

  // 2. Markdown fences + trailing comma
  const s2 = salvageBlueprintEnvelope(
    '```json\n{"t":"Clean","lang":"en","look":"fresh","shots":[{"k":"hook","say":"A","h":"A"},{"k":"cta","say":"B","h":"B"},]}\n```'
  );
  if (s2.shots.length !== 2) failures.push(`s2 expected 2 shots with trailing comma, got ${s2.shots.length}`);

  // 3. Escaped quotes + braces inside strings before truncation
  const s3 = salvageBlueprintEnvelope(
    '{"t":"Quotes","shots":[{"k":"quote","say":"He said \\"{hello}\\" cleanly","h":"Test"},{"k":"statement","say":"Broken'
  );
  if (s3.shots.length !== 1) failures.push(`s3 expected 1 shot with braces in string, got ${s3.shots.length}`);

  // 4. Truncated plan envelope
  const s4 = salvagePlanEnvelope(
    '{"t":"Plan","lang":"bn","look":"midnight","beats":[{"k":"hook","idea":"B1"},{"k":"steps","idea":"B2"},{"k":"stat","idea":"B3"},{"k":"cta","idea":"Cut'
  );
  if (s4.beats.length !== 3 || s4.lang !== 'bn') failures.push(`s4 expected 3 beats & lang=bn, got ${s4.beats.length}`);

  // 5. Bare array truncated
  const s5 = salvageBlueprintEnvelope('[{"k":"hook","say":"X"},{"k":"cta","say":"Y"},{"k":"split"');
  if (s5.shots.length !== 2) failures.push(`s5 expected 2 bare-array shots, got ${s5.shots.length}`);

  return {
    name: 'Salvage JSON (5 broken samples)',
    passed: failures.length === 0,
    detail: failures.length === 0 ? '5/5 samples salvaged accurately' : failures.join('; '),
    timeMs: Math.round(performance.now() - t0),
  };
}

async function runSlotsAllKindsSuite(): Promise<V2SelfTestSuiteResult> {
  const t0 = performance.now();
  const failures: string[] = [];
  const look = resolveLook('midnight');

  const doc: BlueprintDocument = {
    t: 'All 15 Kinds Showcase',
    lang: 'en',
    look: 'midnight',
    shots: SCENE_KINDS.map((k) => {
      const { say, slots } = makeSlotsForKind(k);
      return {
        k,
        say,
        tree: slotsToTree(k, slots, look, 'en', say),
        fx: slots.fx,
      };
    }),
  };

  for (const aspect of ALL_ASPECTS) {
    const compiled = await compileAndPolishBlueprint({
      blueprint: doc,
      aspect,
      resolution: '720p',
      targetSeconds: 60,
    });
    const textOnlyPct = computeTextOnlyPercent(compiled.sceneDoc.scenes);
    if (textOnlyPct > 0) {
      failures.push(`${aspect}: ${textOnlyPct}% text-only shots (expected 0%)`);
    }
    let prevTransition: string | undefined;
    for (let i = 0; i < compiled.sceneDoc.scenes.length; i++) {
      const sc = compiled.sceneDoc.scenes[i];
      const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
      if (!q.passed) {
        failures.push(`${aspect} #${i + 1}(${sc.kind}): ${formatQualityFlags(q)}`);
      }
      if (i < compiled.sceneDoc.scenes.length - 1 && prevTransition && sc.transitionOut.type === prevTransition) {
        failures.push(`${aspect} #${i + 1}: repeated transition ${prevTransition}`);
      }
      prevTransition = sc.transitionOut.type;
    }
  }

  return {
    name: `Flat Slots (${SCENE_KINDS.length} kinds x 4 aspects)`,
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? `${SCENE_KINDS.length * 4} rendered scenes passed, 0% text-only`
        : failures.slice(0, 3).join(' | '),
    timeMs: Math.round(performance.now() - t0),
  };
}

async function runSmartFallbackSuite(): Promise<V2SelfTestSuiteResult> {
  const t0 = performance.now();
  const failures: string[] = [];

  // 1-sentence short topic (should NOT stretch or repeat words)
  const a1 = analyzeEngineInput({
    title: '',
    mode: 'idea',
    promptText: 'How to save money every month.',
    duration: 'auto',
  });
  const doc1 = await buildSmartFallbackDocument({
    analysis: a1,
    aspect: '9:16',
    resolution: '720p',
  });
  if (doc1.scenes.length < 3 || doc1.scenes.length > 5) {
    failures.push(`1-sentence expected 3-5 shots, got ${doc1.scenes.length}`);
  }
  if (doc1.meta.totalDuration > 20) {
    failures.push(`1-sentence expected <=20s, got ${doc1.meta.totalDuration}s`);
  }
  const narrs1 = doc1.scenes.map((s) => (s.narration || '').toLowerCase());
  if (new Set(narrs1).size !== narrs1.length) {
    failures.push('1-sentence fallback repeated narrations');
  }

  // 3-sentence input
  const a3 = analyzeEngineInput({
    title: 'Better Morning Routine',
    mode: 'script',
    scriptText:
      'Start your morning with ten minutes of sunlight. Drink a full glass of water before checking any messages. Write down your single top priority before opening email.',
    duration: 'auto',
  });
  const doc3 = await buildSmartFallbackDocument({
    title: 'Better Morning Routine',
    analysis: a3,
    aspect: '16:9',
    resolution: '720p',
  });
  if (doc3.scenes.length < 3) {
    failures.push(`3-sentence expected >=3 shots, got ${doc3.scenes.length}`);
  }
  for (const sc of doc3.scenes) {
    for (const l of sc.layers) {
      if (l.type === 'text' && l.id.startsWith('title_') && (l.fontSize ?? 0) < px(TOKENS.floors.headline)) {
        failures.push(`3-sentence headline below 7% floor: ${l.fontSize}px < ${px(TOKENS.floors.headline)}px`);
      }
      if (l.type === 'text' && l.id.startsWith('text_') && (l.fontSize ?? 0) < px(TOKENS.floors.body)) {
        failures.push(`3-sentence body below 4% floor: ${l.fontSize}px < ${px(TOKENS.floors.body)}px`);
      }
    }
    const q = inspectSceneQuality(doc3.meta, sc);
    if (!q.passed) failures.push(`3-sentence quality failed on ${sc.kind}`);
  }

  // 20-sentence script
  const twentySentences = Array.from(
    { length: 20 },
    (_, i) => `Lesson ${i + 1} teaches why consistent habits compound over time.`
  ).join(' ');
  const a20 = analyzeEngineInput({
    title: '20 Habit Rules',
    mode: 'script',
    scriptText: twentySentences,
    duration: 'custom',
    customDurationSeconds: 90,
  });
  const doc20 = await buildSmartFallbackDocument({
    title: '20 Habit Rules',
    analysis: a20,
    aspect: '1:1',
    resolution: '720p',
  });
  if (doc20.scenes.length < 6 || doc20.scenes.length > 24) {
    failures.push(`20-sentence expected 6-24 shots, got ${doc20.scenes.length}`);
  }
  const narrs20 = doc20.scenes.map((s) => (s.narration || '').toLowerCase());
  if (new Set(narrs20).size !== narrs20.length) {
    failures.push('20-sentence fallback had duplicate segments');
  }

  return {
    name: 'Smart Fallback (1, 3, 20 sentences)',
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? `1s=${doc1.scenes.length}shots(${doc1.meta.totalDuration}s), 3s=${doc3.scenes.length}shots, 20s=${doc20.scenes.length}shots`
        : failures.slice(0, 3).join(' | '),
    timeMs: Math.round(performance.now() - t0),
  };
}

async function runMockTransportAndPercentSuite(): Promise<V2SelfTestSuiteResult[]> {
  const tStart = performance.now();
  const failures: string[] = [];
  const livenessFailures: string[] = [];
  const emittedPercents: number[] = [];

  // Test A: Real callGeminiStream 429 retry + backup model switch (max 2 attempts) & idle timeout via mocked fetch
  const origFetch = globalThis.fetch;
  try {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return new Response(JSON.stringify({ error: { message: '429 Resource Exhausted' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const encoder = new TextEncoder();
      const ssePayload = `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      })}\n\n`;
      const stream = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(encoder.encode(ssePayload));
          ctrl.close();
        },
      });
      return new Response(stream, { status: 200 });
    }) as typeof fetch;

    const streamRes = await callGeminiStream('ping', {
      apiKey: 'test-key',
      keyType: 'paid',
      model: 'gemini-2.5-flash',
      availableModels: [
        {
          id: 'gemini-2.5-flash',
          name: 'models/gemini-2.5-flash',
          displayName: 'Flash',
          description: '',
          supportedGenerationMethods: ['generateContent'],
        },
        {
          id: 'gemini-2.5-flash-lite',
          name: 'models/gemini-2.5-flash-lite',
          displayName: 'Lite',
          description: '',
          supportedGenerationMethods: ['generateContent'],
        },
      ],
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash-lite'],
      maxAttempts: 2,
      suppressToast: true,
      timeoutMs: 8000,
    });
    if (streamRes.attempts !== 2 || !streamRes.usedFallback) {
      failures.push(`429 backup expected 2 attempts & usedFallback=true, got attempts=${streamRes.attempts}`);
    }

    // Test real idle timeout (550ms) aborting a stalled stream cleanly
    globalThis.fetch = (async (_url, init) => {
      const stream = new ReadableStream({
        start(ctrl) {
          init?.signal?.addEventListener('abort', () => {
            try {
              ctrl.error(new DOMException('Aborted', 'AbortError'));
            } catch {
              // ignore
            }
          });
        },
      });
      return new Response(stream, { status: 200 });
    }) as typeof fetch;

    let gotIdleTimeout = false;
    try {
      await callGeminiStream('stall', {
        apiKey: 'test-key',
        keyType: 'paid',
        model: 'gemini-2.5-flash',
        availableModels: [
          {
            id: 'gemini-2.5-flash',
            name: 'models/gemini-2.5-flash',
            displayName: 'Flash',
            description: '',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
        backupEnabled: false,
        maxAttempts: 1,
        idleTimeoutMs: 500,
        timeoutMs: 5000,
        suppressToast: true,
      });
    } catch (err) {
      if (err instanceof GeminiApiError && err.isIdleTimeout) {
        gotIdleTimeout = true;
      } else {
        failures.push(`Expected GeminiApiError(isIdleTimeout), got ${String(err)}`);
      }
    }
    if (!gotIdleTimeout) {
      failures.push('Idle timeout did not trigger on stalled stream');
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  // Test B: Truncated MAX_TOKENS salvage + continuation for ONLY missing shots + percent liveness
  let truncCallIdx = 0;
  const truncTransport: GeminiStreamTransport = async (_prompt, opts) => {
    truncCallIdx += 1;
    if (truncCallIdx === 1) {
      const partial =
        '{"t":"Speed Workflow","lang":"en","look":"fresh","shots":[{"k":"hook","say":"Write scripts in half the time.","h":"Write **Faster**"},{"k":"stat","say":"Cut drafting time by 50 percent.","v":50,"suf":"%","label":"Time Saved"},{"k":"steps","say":"Broken...';
      opts.onChunk?.(partial.slice(0, 90));
      await new Promise((r) => setTimeout(r, 15));
      opts.onChunk?.(partial);
      return {
        text: partial,
        modelUsed: 'mock-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'MAX_TOKENS',
        usage: { prompt: 120, output: 95, thoughts: 0, total: 215 },
        raw: null,
      };
    }
    const rest =
      '{"shots":[{"k":"steps","say":"Outline three beats first.","h":"First Step","items":[{"t":"Outline","d":"Three key beats"}]},{"k":"compare","say":"Outlines beat blank pages.","a":{"t":"Blank","items":["Slow"]},"b":{"t":"Outline","items":["Fast"]}},{"k":"cta","say":"Try outlining today.","h":"Start **Today**","sub":"Now"}]}';
    opts.onChunk?.(rest);
    return {
      text: rest,
      modelUsed: 'mock-flash',
      usedFallback: false,
      attempts: 1,
      finishReason: 'STOP',
      usage: { prompt: 90, output: 85, thoughts: 0, total: 175 },
      raw: null,
    };
  };

  const truncRes = await runStudioEngine({
    title: 'Speed Workflow',
    mode: 'idea',
    promptText: 'How to write video scripts faster',
    scriptText: '',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    transport: truncTransport,
    onProgress: (p) => emittedPercents.push(p.percent),
  });
  if (truncRes.sceneDoc.scenes.length < 4 || truncCallIdx !== 2) {
    failures.push(`Truncation continuation expected >=4 scenes in 2 calls, got scenes=${truncRes.sceneDoc.scenes.length} calls=${truncCallIdx}`);
  }

  // Check monotonic percent liveness
  if (emittedPercents.length < 4 || emittedPercents[emittedPercents.length - 1] !== 100) {
    livenessFailures.push(`Expected >=4 progress ticks ending at 100, got [${emittedPercents.join(',')}]`);
  }
  for (let i = 1; i < emittedPercents.length; i++) {
    if (emittedPercents[i] < emittedPercents[i - 1]) {
      livenessFailures.push(`Percent went backward: ${emittedPercents[i - 1]} -> ${emittedPercents[i]}`);
    }
  }

  // Test C: Multi-section deadline cutoff keeps completed Gemini section + falls back ONLY missing beats
  let secCallNum = 0;
  const deadlineTransport: GeminiStreamTransport = async () => {
    secCallNum += 1;
    if (secCallNum === 1) {
      // Plan returning 12 beats (2 sections of 6)
      const beats = Array.from({ length: 12 }, (_, idx) => ({
        k: idx === 0 ? 'hook' : idx === 11 ? 'cta' : 'statement',
        idea: `Section beat ${idx + 1} unique point`,
      }));
      return {
        text: JSON.stringify({ t: 'Long Deadline Test', lang: 'en', look: 'ocean', beats }),
        modelUsed: 'mock-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 100, output: 140, thoughts: 0, total: 240 },
        raw: null,
      };
    }
    if (secCallNum === 2) {
      // First section succeeds fast
      const shots = Array.from({ length: 6 }, (_, idx) => ({
        k: idx === 0 ? 'hook' : 'statement',
        say: `Gemini generated beat ${idx + 1} cleanly.`,
        h: `Gemini Point ${idx + 1}`,
      }));
      return {
        text: JSON.stringify({ shots }),
        modelUsed: 'mock-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 140, output: 200, thoughts: 0, total: 340 },
        raw: null,
      };
    }
    // Second section fails after deadline expires
    await new Promise((r) => setTimeout(r, 1300));
    throw new GeminiApiError('Section 2 timed out', { isTransient: false, isCallTimeout: true });
  };

  let partialToastSeen = false;
  const deadlineRes = await runStudioEngine({
    title: 'Long Deadline Test',
    mode: 'idea',
    promptText: 'Deep guide to building reliable creative software systems step by step',
    scriptText: '',
    aspect: '16:9',
    duration: 'custom',
    customDurationSeconds: 48,
    resolution: '720p',
    deadlineOverrideMs: 2400,
    transport: deadlineTransport,
    onToast: (t) => {
      if (t.type === 'warning' && t.title.includes('simple layout')) {
        partialToastSeen = true;
      }
    },
  });
  if (deadlineRes.sceneDoc.scenes.length !== 12) {
    failures.push(`Deadline partial retention expected 12 scenes (6 Gemini + 6 smart fallback), got ${deadlineRes.sceneDoc.scenes.length}`);
  }
  if (!partialToastSeen) {
    failures.push('Expected partial-fallback warning toast on section fallback');
  }

  // Test D: Total failure (0 Gemini shots) MUST throw loudly instead of silent junk fallback
  const failingTransport: GeminiStreamTransport = async () => {
    throw new GeminiApiError('403 API_KEY_INVALID', { status: 403, isTransient: false });
  };
  let threwTotalError = false;
  try {
    await runStudioEngine({
      title: 'Total Failure Test',
      mode: 'idea',
      promptText: 'Test honest error surfacing',
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      transport: failingTransport,
    });
  } catch {
    threwTotalError = true;
  }
  if (!threwTotalError) {
    failures.push('Total failure silently swallowed error instead of throwing');
  }

  const totalTimeMs = Math.round(performance.now() - tStart);
  return [
    {
      name: 'Mock Transport (stream, 429, idle, trunc, deadline, fail)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `All 6 transport & error scenarios passed (${deadlineRes.sceneDoc.scenes.length} mixed scenes retained)`
          : failures.slice(0, 3).join(' | '),
      timeMs: totalTimeMs,
    },
    {
      name: 'Percent Liveness',
      passed: livenessFailures.length === 0,
      detail:
        livenessFailures.length === 0
          ? `Monotonic ticks: [${emittedPercents.join(' -> ')}]`
          : livenessFailures.join(' | '),
      timeMs: totalTimeMs,
    },
  ];
}

async function runBrain2OfflineSuites(): Promise<V2SelfTestSuiteResult[]> {
  const results: V2SelfTestSuiteResult[] = [];

  // 1) Provider & error taxonomy + ReportAccumulator partial usage / model retention
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const authErr = classifyLlmError(
      new GeminiApiError('403 API_KEY_INVALID', { status: 403 }),
      'gemini-2.5-flash'
    );
    const rateErr = classifyLlmError(
      new GeminiApiError('429 Resource Exhausted', { status: 429 }),
      'gemini-2.5-flash'
    );
    const timeoutErr = classifyLlmError(
      new GeminiApiError('Stream timed out', {
        isIdleTimeout: true,
        usage: { prompt: 310, output: 45, thoughts: 0, total: 355 },
      }),
      'gemini-2.5-pro'
    );
    const badErr = classifyLlmError(new SyntaxError('Unexpected token JSON'), 'gemini-2.5-flash');
    const netErr = classifyLlmError(new TypeError('Failed to fetch network'), 'gemini-2.5-flash');

    if (!(authErr instanceof LlmAuthError)) failures.push('403 not classified as LlmAuthError');
    if (!(rateErr instanceof LlmRateLimitError)) failures.push('429 not classified as LlmRateLimitError');
    if (!(timeoutErr instanceof LlmTimeoutError)) failures.push('idle timeout not classified as LlmTimeoutError');
    if (!(badErr instanceof LlmBadResponseError)) failures.push('JSON SyntaxError not classified as LlmBadResponseError');
    if (!(netErr instanceof LlmNetworkError)) failures.push('TypeError fetch not classified as LlmNetworkError');

    const acc = new ReportAccumulator();
    acc.setRequestedModel('gemini-2.5-pro');
    acc.recordCallFailure('blueprint', 'unknown', Date.now() - 150, timeoutErr);
    const rep = acc.toReport();
    if (rep.modelUsed === 'unknown' || rep.modelUsed !== 'gemini-2.5-pro') {
      failures.push(`Expected modelUsed=gemini-2.5-pro, got ${rep.modelUsed}`);
    }
    if (rep.promptTokens !== 310 || rep.outputTokens !== 45 || rep.totalTokens !== 355) {
      failures.push(`Expected partial usage retained (355), got ${rep.totalTokens}`);
    }
    if (rep.errorClass !== 'LlmTimeoutError') {
      failures.push(`Expected errorClass=LlmTimeoutError, got ${rep.errorClass}`);
    }

    results.push({
      name: 'Provider Taxonomy & Report Retention',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `5 error classes verified; partial tokens=${rep.totalTokens}, model=${rep.modelUsed}`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 2) Content Guard on 6 intentionally broken Bengali shots
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const brokenDoc: BlueprintDocument = {
      t: 'YouTube চ্যানেল শুরু করুন',
      lang: 'bn',
      look: 'midnight',
      shots: [
        // 1: empty title -> local fix from say
        {
          k: 'hook',
          say: 'প্রথম তিন সেকেন্ডেই দর্শকের দৃষ্টি আটকে রাখুন।',
          tree: {
            n: 'stack',
            c: [
              { n: 'icon', p: { name: 'play', role: 'hero' } },
              { n: 'title', p: { text: '', size: 'lg' } },
            ],
          },
        },
        // 2: "Key Point" placeholder -> local fix from say
        {
          k: 'statement',
          say: 'ভিডিওর মূল বার্তা পরিষ্কার রাখুন।',
          tree: {
            n: 'stack',
            c: [
              { n: 'icon', p: { name: 'bulb', role: 'hero' } },
              { n: 'title', p: { text: 'Key Point', size: 'lg' } },
            ],
          },
        },
        // 3: English structural labels inside BN -> local fix
        {
          k: 'compare',
          say: 'নতুন পদ্ধতি পুরনো পদ্ধতির চেয়ে অনেক দ্রুত।',
          tree: {
            n: 'compare',
            p: {
              a: { title: 'Before', items: ['Manual approach'] },
              b: { title: 'After', items: ['Guided workflow'] },
            },
          },
        },
        // 4: untranslated English phrase -> mocked batched rewrite
        {
          k: 'statement',
          say: 'Always use high contrast colors in thumbnails.',
          tree: {
            n: 'stack',
            c: [
              { n: 'icon', p: { name: 'sparkles', role: 'hero' } },
              { n: 'title', p: { text: 'High contrast matters', size: 'lg' } },
            ],
          },
        },
        // 5: allowed brand YouTube Studio inside BN -> preserved intact
        {
          k: 'statement',
          say: 'YouTube Studio খুলে নতুন ভিডিও আপলোড করুন।',
          tree: {
            n: 'stack',
            c: [
              { n: 'icon', p: { name: 'play', role: 'hero' } },
              { n: 'title', p: { text: 'YouTube Studio খুলুন', size: 'lg' } },
            ],
          },
        },
        // 6: unfixable English shot even after rewrite -> dropped
        {
          k: 'statement',
          say: 'Completely untranslated stubborn sentence.',
          tree: {
            n: 'stack',
            c: [
              { n: 'icon', p: { name: 'warning', role: 'hero' } },
              { n: 'title', p: { text: 'Stubborn English Title', size: 'lg' } },
            ],
          },
        },
      ],
    };

    const bnAnalysis = analyzeEngineInput({
      title: 'YouTube চ্যানেল শুরু করুন',
      mode: 'idea',
      promptText: 'কিভাবে YouTube Studio দিয়ে সফল চ্যানেল শুরু করবেন',
      duration: '30s',
    });

    let rewriteCalls = 0;
    const mockGuardProvider: LlmProvider = {
      name: 'mock-guard',
      capabilities: {
        streaming: true,
        vision: false,
        systemInstruction: true,
        jsonMode: true,
        thinkingControl: false,
      },
      resolveModel: async () => 'mock-guard-flash',
      generate: async () => ({
        text: '{}',
        modelUsed: 'mock-guard-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 10, output: 10, thoughts: 0, total: 20 },
        raw: null,
      }),
      stream: async () => {
        rewriteCalls += 1;
        // Fix index 3 cleanly in Bengali, leave index 5 deliberately broken so Pass 3 drops it
        return {
          text: JSON.stringify({
            shots: [
              {
                index: 3,
                k: 'statement',
                say: 'থাম্বনেইলে সবসময় স্পষ্ট রঙ ব্যবহার করুন।',
                h: 'স্পষ্ট রঙের থাম্বনেইল',
                icon: 'sparkles',
              },
              {
                index: 5,
                k: 'statement',
                say: 'Still broken English text here.',
                h: 'Broken Remaining Label',
              },
            ],
          }),
          modelUsed: 'mock-guard-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 180, output: 110, thoughts: 0, total: 290 },
          raw: null,
        };
      },
    };

    const guardAcc = new ReportAccumulator();
    const guarded = await guardAndRepairBlueprint({
      blueprint: brokenDoc,
      analysis: bnAnalysis,
      provider: mockGuardProvider,
      report: guardAcc,
    });

    if (rewriteCalls !== 1) failures.push(`Expected 1 batched rewrite call, got ${rewriteCalls}`);
    if (guarded.blueprint.shots.length !== 5) {
      failures.push(`Expected 5 kept shots after dropping #6, got ${guarded.blueprint.shots.length}`);
    }
    if (guarded.counts.dropped !== 1) failures.push(`Expected dropped=1, got ${guarded.counts.dropped}`);
    if (guarded.counts.emptyFixed < 1 || guarded.counts.placeholderFixed < 1 || guarded.counts.languageFixed < 1) {
      failures.push(`Expected empty/placeholder/language local fixes >=1, got ${JSON.stringify(guarded.counts)}`);
    }
    const ytKept = guarded.blueprint.shots.some((s) => s.say.includes('YouTube Studio'));
    if (!ytKept) failures.push('Allowed brand "YouTube Studio" shot was wrongly stripped');
    for (let i = 0; i < guarded.blueprint.shots.length; i++) {
      const check = inspectShotContent(guarded.blueprint.shots[i], 'bn', bnAnalysis.sourceText);
      if (check.empty || check.placeholder || check.languageMismatch) {
        failures.push(`Kept shot ${i + 1} still has defect: ${check.reasons.join(', ')}`);
      }
    }

    results.push({
      name: 'Content Guard (6 broken BN shots)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `kept=${guarded.blueprint.shots.length}/6, local(e=${guarded.counts.emptyFixed},p=${guarded.counts.placeholderFixed},l=${guarded.counts.languageFixed}), rewritten=${guarded.counts.rewrittenShots}, dropped=${guarded.counts.dropped}`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 3) Free Tree Sanitizer + <=35% Cap
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const warnings: string[] = [];

    const badTree = {
      n: 'stack',
      c: [
        { n: 'banana', p: { text: 'bad' } },
        {
          n: 'card',
          c: [
            {
              n: 'stack',
              c: [
                {
                  n: 'card',
                  c: [{ n: 'title', p: { text: 'Depth 5 clipped' } }],
                },
              ],
            },
          ],
        },
        { n: 'title', p: { text: 'Valid Headline' } },
      ],
    };
    const sanitized = sanitizeFreeTree(badTree, warnings, 1);
    if (!sanitized || JSON.stringify(sanitized).includes('banana')) {
      failures.push('sanitizeFreeTree did not drop unknown node "banana"');
    }
    if (warnings.length === 0) failures.push('Expected warning for dropped/clamped free nodes');

    const tenShots: BlueprintShot[] = Array.from({ length: 10 }, (_, idx) => ({
      k: 'statement',
      say: `Shot number ${idx + 1} has crisp content.`,
      isFree: idx < 6,
      tree: {
        n: 'stack',
        c: [
          { n: 'icon', p: { name: 'sparkles', role: 'hero', hero: true } },
          { n: 'title', p: { text: `Point ${idx + 1}` } },
        ],
      },
    }));
    const capped = enforceFreeShotCap(tenShots, warnings, 'en');
    if (capped.freeCount > 3) {
      failures.push(`Expected <= 3 free shots out of 10 (35%), got ${capped.freeCount}`);
    }

    results.push({
      name: 'Free Tree Sanitizer & 35% Cap',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `Dropped unknown/deep nodes cleanly; capped 6/10 free shots -> ${capped.freeCount}/10`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 4) Static-Run Detector & 4-Step Auto-Fix Ladder on 10s compare shot
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const look = resolveLook('midnight');
    const compareShot: BlueprintShot = {
      k: 'compare',
      say: 'Compare messy slides against clean structured frames.',
      tree: slotsToTree(
        'compare',
        {
          a: { t: 'Messy', items: ['Tiny copy', 'Low contrast'] },
          b: { t: 'Clean', items: ['Clear focus', 'Balanced grid'] },
        },
        look,
        'en'
      ),
    };
    // Build a raw 10s scene WITHOUT idle continuous motion (no float/pulse, no camera/bg drift)
    const rawDoc = await compileAndPolishBlueprint({
      blueprint: { t: 'Static Test', lang: 'en', look: 'midnight', shots: [compareShot] },
      aspect: '9:16',
      resolution: '720p',
      targetSeconds: 10,
    });
    const frozenScene = {
      ...rawDoc.sceneDoc.scenes[0],
      duration: 10,
      layers: rawDoc.sceneDoc.scenes[0].layers.map((l) => ({
        ...l,
        end: 10,
        animations: (l.animations ?? []).filter(
          (a) => a.preset !== 'float' && a.preset !== 'pulse' && a.preset !== 'spin'
        ),
      })),
    };
    const beforeStatic = measureLongestStaticRun(rawDoc.sceneDoc.meta, frozenScene);
    if (beforeStatic <= 2.0) {
      failures.push(`Expected 10s frozen compare shot staticRun > 2.0s, got ${beforeStatic}s`);
    }

    const fixed = await runQualityPass({
      shots: [compareShot],
      scenes: [frozenScene],
      meta: { ...rawDoc.sceneDoc.meta, totalDuration: 10 },
      look,
      aspect: '9:16',
      width: rawDoc.sceneDoc.meta.width,
      height: rawDoc.sceneDoc.meta.height,
      language: 'en',
      usedComponents: {},
    });
    const afterStatic = Math.max(
      ...fixed.scenes.map((s) => measureLongestStaticRun(rawDoc.sceneDoc.meta, s))
    );
    if (fixed.staticFixes < 1 || afterStatic > 2.0) {
      failures.push(
        `4-step static ladder failed: staticFixes=${fixed.staticFixes}, afterStatic=${afterStatic}s`
      );
    }

    results.push({
      name: 'Static-Run Detector & 4-Step Ladder',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `10s frozen compare: ${beforeStatic}s -> ${afterStatic}s (staticFixes=${fixed.staticFixes})`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 5) Contact Sheet Layout & JPEG Packing (5, 12, 20 shots)
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const l5 = packContactSheetLayout(5);
    const l12 = packContactSheetLayout(12);
    const l20 = packContactSheetLayout(20);
    if (l5.length !== 1 || l5[0].cols !== 4 || l5[0].rows !== 2 || l5[0].shotIndices.length !== 5) {
      failures.push(`5 shots expected 1x(4x2) sheet, got ${JSON.stringify(l5)}`);
    }
    if (l12.length !== 1 || l12[0].cols !== 4 || l12[0].rows !== 3 || l12[0].shotIndices.length !== 12) {
      failures.push(`12 shots expected 1x(4x3) sheet, got ${JSON.stringify(l12)}`);
    }
    if (
      l20.length !== 2 ||
      l20[0].shotIndices.length !== 12 ||
      l20[1].shotIndices.length !== 8 ||
      l20[0].cols !== 4
    ) {
      failures.push(`20 shots expected 2 sheets (12+8, 4 cols), got ${JSON.stringify(l20)}`);
    }

    // Verify rendered sheet JPEG export when canvas is available
    const compiled = await compileAndPolishBlueprint({
      blueprint: {
        ...SAMPLE_YOUTUBE_BLUEPRINT,
        shots: SAMPLE_YOUTUBE_BLUEPRINT.shots.slice(0, 5),
      },
      aspect: '9:16',
      resolution: '480p',
      targetSeconds: 18,
    });
    const sheets = await buildContactSheets(compiled.sceneDoc);
    if (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined') {
      if (sheets.length !== 1 || !sheets[0].base64) {
        failures.push(`Expected 1 rendered JPEG sheet, got count=${sheets.length}`);
      }
    }

    results.push({
      name: 'Contact Sheet Packing (5, 12, 20 shots)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `5->1 sheet(4x2), 12->1 sheet(4x3), 20->2 sheets(12+8); jpegCount=${sheets.length}`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 6) Best Quality Review Loop (Mock Vision Critique + Single Batched Rewrite <=4 shots)
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const look = resolveLook('midnight');
    const shots3: BlueprintShot[] = SAMPLE_YOUTUBE_BLUEPRINT.shots.slice(0, 3);
    const compiled = await compileAndPolishBlueprint({
      blueprint: { t: 'Best Loop Test', lang: 'en', look: 'midnight', shots: shots3 },
      aspect: '9:16',
      resolution: '480p',
      targetSeconds: 12,
    });

    // Non-vision provider must record skippedReason cleanly
    const noVisionProvider: LlmProvider = {
      name: 'no-vision-mock',
      capabilities: {
        streaming: true,
        vision: false,
        systemInstruction: true,
        jsonMode: true,
        thinkingControl: false,
      },
      resolveModel: async () => 'mock-text-only',
      generate: async () => ({
        text: '[]',
        modelUsed: 'mock-text-only',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 0, output: 0, thoughts: 0, total: 0 },
        raw: null,
      }),
      stream: async () => ({
        text: '[]',
        modelUsed: 'mock-text-only',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 0, output: 0, thoughts: 0, total: 0 },
        raw: null,
      }),
    };
    const skipReport = new ReportAccumulator();
    await reviewRenderedVideoWithAi({
      sceneDoc: compiled.sceneDoc,
      shots: compiled.editedShots,
      look,
      provider: noVisionProvider,
      report: skipReport,
    });
    if (!skipReport.reviewSkippedReason) {
      failures.push('Expected reviewSkippedReason when provider.capabilities.vision === false');
    }

    // Vision provider test (when canvas can generate JPEG sheet; otherwise verify sheet call skipped gracefully)
    let reviewCalls = 0;
    const visionProvider: LlmProvider = {
      name: 'vision-mock',
      capabilities: {
        streaming: true,
        vision: true,
        systemInstruction: true,
        jsonMode: true,
        thinkingControl: false,
      },
      resolveModel: async () => 'mock-vision',
      generate: async (req) => {
        reviewCalls += 1;
        if (reviewCalls === 1 && req.parts) {
          return {
            text: JSON.stringify([
              { n: 1, ok: true },
              { n: 2, ok: false, issue: 'weak hierarchy', note: 'make stat sharper' },
              { n: 3, ok: true },
            ]),
            modelUsed: 'mock-vision',
            usedFallback: false,
            attempts: 1,
            finishReason: 'STOP',
            usage: { prompt: 420, output: 60, thoughts: 0, total: 480 },
            raw: null,
          };
        }
        return {
          text: JSON.stringify({
            shots: [
              {
                index: 1,
                k: 'stat',
                say: 'Strong visuals triple viewer retention.',
                v: 3,
                suf: 'x',
                label: 'Viewer Retention',
                h: 'PROOF',
              },
            ],
          }),
          modelUsed: 'mock-vision',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 300, output: 95, thoughts: 0, total: 395 },
          raw: null,
        };
      },
      stream: async () => ({
        text: '{}',
        modelUsed: 'mock-vision',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 0, output: 0, thoughts: 0, total: 0 },
        raw: null,
      }),
    };

    const revReport = new ReportAccumulator();
    const reviewedDoc = await reviewRenderedVideoWithAi({
      sceneDoc: compiled.sceneDoc,
      shots: compiled.editedShots,
      look,
      provider: visionProvider,
      report: revReport,
    });
    if (!revReport.reviewSkippedReason) {
      if (reviewCalls !== 2) {
        failures.push(`Expected 1 critique + 1 rewrite call (2 total), got ${reviewCalls}`);
      }
      if (revReport.reviewTokens !== 875) {
        failures.push(`Expected reviewTokens=875, got ${revReport.reviewTokens}`);
      }
      if (!reviewedDoc.scenes[1]?.narration?.includes('triple viewer retention')) {
        failures.push('Flagged shot #2 was not recompiled with rewritten content');
      }
    }

    results.push({
      name: 'Best Quality Review Loop',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `Non-vision skip logged; vision calls=${reviewCalls}, reviewTokens=${revReport.reviewTokens}`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 7) Settings Migration (reviewWithAi: true -> quality: 'best', default 'fast')
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const store = useAppStore.getState();
    const origQuality = store.settings.quality;
    const origReview = store.settings.reviewWithAi;

    try {
      store.updateSettings({ reviewWithAi: true, quality: undefined });
      const afterEnable = useAppStore.getState().settings;
      if (afterEnable.quality !== 'best') {
        failures.push(`Expected reviewWithAi:true -> quality='best', got ${afterEnable.quality}`);
      }
      store.updateSettings({ quality: 'fast' });
      const afterFast = useAppStore.getState().settings;
      if (afterFast.quality !== 'fast' || afterFast.reviewWithAi !== false) {
        failures.push(`Expected quality='fast' to sync reviewWithAi=false`);
      }
    } finally {
      store.updateSettings({ quality: origQuality ?? 'fast', reviewWithAi: Boolean(origReview) });
    }

    results.push({
      name: 'Settings Migration (reviewWithAi -> quality)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'Default quality=fast; reviewWithAi=true migrates cleanly to quality=best'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 8) Brain Core Prefix Ordering & Component Catalog Budget
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const sampleAnalysis = analyzeEngineInput({
      title: 'Sleep Facts',
      mode: 'idea',
      promptText: 'How 8 hours of sleep boosts focus 40%',
      duration: '30s',
    });
    const planBrain = buildBrain(sampleAnalysis, { mode: 'plan' });
    const shotsBrain = buildBrain(sampleAnalysis, { mode: 'shots' });
    const catalogStr = describeComponentsForPrompt();
    const estCatalogTokens = Math.round(catalogStr.length / 4);

    if (!planBrain.systemInstruction.startsWith(BRAIN_CORE)) {
      failures.push('Plan systemInstruction does not start with verbatim BRAIN_CORE');
    }
    if (!shotsBrain.systemInstruction.startsWith(BRAIN_CORE)) {
      failures.push('Shots systemInstruction does not start with verbatim BRAIN_CORE');
    }
    if (!shotsBrain.activeModules.includes('DATA_AND_UI')) {
      failures.push('DATA_AND_UI module failed to activate on number+howto input');
    }
    if (estCatalogTokens > 900) {
      failures.push(`Component catalog too heavy: ~${estCatalogTokens} est. tokens`);
    }

    results.push({
      name: 'Brain Prefix Caching & Catalog Budget',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `Verbatim BRAIN_CORE prefix verified; modules=[${shotsBrain.activeModules.join(',')}]; catalog~${estCatalogTokens}t`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  return results;
}

export async function runEngineSelfTest(): Promise<EngineSelfTestReport> {
  const tStart = performance.now();
  const aspects: AspectSelfTestResult[] = [];

  for (const aspect of ALL_ASPECTS) {
    const t0 = performance.now();
    const failures: string[] = [];
    let sceneCount = 0;
    let qualityFixes = 0;
    let durationSec = 0;

    try {
      const compiled = await compileAndPolishBlueprint({
        blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
        aspect,
        resolution: '720p',
        targetSeconds: 56,
      });
      sceneCount = compiled.sceneDoc.scenes.length;
      qualityFixes = compiled.qualityFixes;
      durationSec = compiled.sceneDoc.meta.totalDuration;

      const textOnlyPct = computeTextOnlyPercent(compiled.sceneDoc.scenes);
      if (textOnlyPct > 0) {
        failures.push(`textOnly=${textOnlyPct}% (expected 0%)`);
      }

      let inkSum = 0;
      let prevTransition: string | undefined;
      for (let i = 0; i < compiled.sceneDoc.scenes.length; i++) {
        const sc = compiled.sceneDoc.scenes[i];
        const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
        inkSum += q.inkCoverage;
        if (!q.passed) {
          failures.push(`Scene ${i + 1} (${sc.kind || 'unknown'}): ${formatQualityFlags(q)}`);
        }
        if (sc.duration > 2.2 && q.longestStaticRunSec > 2.0) {
          failures.push(
            `Scene ${i + 1} (${sc.kind || 'unknown'}): longestStaticRun=${q.longestStaticRunSec}s (>2.0s)`
          );
        }
        const motCount = countDistinctMotionTypes(sc);
        const firstChg = getEarliestForegroundChange(sc);
        if (motCount < 3) {
          failures.push(`Scene ${i + 1} (${sc.kind || 'unknown'}): motionTypes=${motCount} (<3)`);
        }
        if (firstChg > 0.3) {
          failures.push(`Scene ${i + 1} (${sc.kind || 'unknown'}): firstChange=${firstChg.toFixed(2)}s (>0.3s)`);
        }
        if (i < compiled.sceneDoc.scenes.length - 1 && prevTransition && sc.transitionOut.type === prevTransition) {
          failures.push(`Scene ${i + 1}: repeated transition ${prevTransition}`);
        }
        prevTransition = sc.transitionOut.type;
      }

      const avgInk = inkSum / Math.max(1, compiled.sceneDoc.scenes.length);
      if (avgInk < 0.18 || avgInk > 0.55) {
        failures.push(`avgInk=${avgInk.toFixed(3)} outside [0.18, 0.55]`);
      }
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    }

    aspects.push({
      aspect,
      passed: failures.length === 0 && sceneCount >= 12,
      sceneCount,
      qualityFixes,
      durationSec,
      failures,
      timeMs: Math.round(performance.now() - t0),
    });
  }

  const v2Suites: V2SelfTestSuiteResult[] = [];
  v2Suites.push(await runSalvageSuite());
  v2Suites.push(await runSlotsAllKindsSuite());
  v2Suites.push(await runSmartFallbackSuite());
  v2Suites.push(...(await runMockTransportAndPercentSuite()));
  v2Suites.push(...(await runBrain2OfflineSuites()));

  return {
    allPassed: aspects.every((a) => a.passed) && v2Suites.every((s) => s.passed),
    totalTimeMs: Math.round(performance.now() - tStart),
    aspects,
    v2Suites,
  };
}
