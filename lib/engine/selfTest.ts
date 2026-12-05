import { AspectRatio } from '@/lib/types';
import {
  LlmAuthError,
  LlmBadResponseError,
  LlmNetworkError,
  LlmOverloadedError,
  LlmProvider,
  LlmRateLimitError,
  LlmTimeoutError,
} from '@/lib/llm/provider';
import { classifyLlmError } from '@/lib/llm/geminiProvider';
import { useAppStore } from '@/store/useAppStore';
import { analyzeEngineInput, stripScriptTimestamps } from './analysis';
import { BRAIN_CORE } from './brain/core';
import { buildBrain, describeComponentsForPrompt } from './brain/modules';
import { parseHighlightRuns, shortenTextForLevel } from './components/helpers';
import { dedupeShotListsAndConvertSparse, guardAndRepairBlueprint, inspectShotContent } from './contentGuard';
import {
  computeTextOnlyPercent,
  countDistinctMotionTypes,
  editBlueprintShots,
  getEarliestForegroundChange,
} from './editor';
import {
  evaluateFactCoverage,
  extractSourceFacts,
  normalizeDigitsToLatin,
} from './factCoverage';
import { buildSmartFallbackDocument } from './fallback';
import { pickIcon } from './iconPicker';
import { getLabels } from './labels';
import {
  ENGINE_LOOKS,
  LOOK_IDS,
  measureMinLookSurfaceContrast,
  pickNonRepeatingLook,
  rememberLookUsed,
  resolveLook,
} from './looks';
import { inspectSceneQuality, measureLongestStaticRun, runQualityPass, SceneQualityCheck } from './quality';
import { salvageBlueprintEnvelope, salvagePlanEnvelope } from './salvage';
import { SAMPLE_YOUTUBE_BLUEPRINT } from './sampleBlueprint';
import { CARD_ALLOWED_KINDS, isCardFreeFamily } from './sceneKinds';
import { FlatShotSlots, slotsToTree } from './slots';
import { px, REFERENCE_S, TOKENS } from './tokens';
import { BlueprintDocument, BlueprintShot, LAYOUT_FAMILIES, SCENE_KINDS, SceneKind } from './types';
import {
  countPrimaryWords,
  countTextWords,
  enforceWordBudget,
  truncateWordsCleanly,
} from './wordBudget';
import { getDimensionsForAspect, SceneDocument } from '@/lib/sceneSchema';
import {
  createRendererCache,
  FrameInfoReport,
  getSceneStartTimes,
  renderFrame,
  StyledPillReport,
  TextBoxReport,
} from '@/src/lib/renderer';
import { compileAndPolishBlueprint, runStudioEngine } from '@/services/engine';
import { enforceFreeShotCap, sanitizeFreeTree } from '@/services/engine/blueprint';
import { GeminiStreamTransport, ReportAccumulator } from '@/services/engine/reliableGemini';
import { buildContactSheets, packContactSheetLayout, reviewRenderedVideoWithAi } from '@/services/engine/reviewer';
import {
  callGeminiStream,
  GeminiApiError,
  isModelHealthy,
  markModelFailure,
  parseGoogleErrorDetails,
  resetModelHealth,
  selectHealthyModelQueue,
} from '@/services/gemini';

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
    customDurationSeconds: 50,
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

interface MockDrawRecord {
  kind: 'fillRect' | 'fillText' | 'fillPath';
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  fillStyle?: string;
}

function parseHexToRgba(hex: string): [number, number, number, number] {
  const clean = (hex || '').trim().replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 18,
      parseInt(clean[1] + clean[1], 16) || 22,
      parseInt(clean[2] + clean[2], 16) || 32,
      255,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 18,
      parseInt(clean.slice(2, 4), 16) || 22,
      parseInt(clean.slice(4, 6), 16) || 32,
      255,
    ];
  }
  return [40, 120, 220, 255];
}

function parseFontPxFromCss(fontCss: string): number {
  const m = (fontCss || '').match(/(\d+(?:\.\d+)?)px/);
  return m ? Math.max(6, Number(m[1])) : 24;
}

function measureProportionalKerningText(text: string, fontCss: string): number {
  const fontSize = parseFontPxFromCss(fontCss);
  const isBold = /\b(?:700|800|900|bold)\b/i.test(fontCss);
  const weightScale = isBold ? 1.04 : 1.0;
  let total = 0;
  const chars = Array.from(text || '');
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const code = ch.charCodeAt(0);
    let adv = 0.56;
    if (ch === ' ') adv = 0.3;
    else if (',.;:!|\'"'.includes(ch)) adv = 0.28;
    else if (code >= 0x0980 && code <= 0x09ff) {
      // Bengali consonants/vowels vs combining marks/virama
      if (code === 0x09cd || (code >= 0x09be && code <= 0x09cc) || code === 0x0982 || code === 0x0981) {
        adv = 0.34;
      } else {
        adv = 0.64;
      }
    } else if ('mwMW@#%&'.includes(ch)) {
      adv = 0.82;
    } else if ('ilIjtf1'.includes(ch)) {
      adv = 0.36;
    }
    // Simulate realistic deterministic non-linear kerning pair deltas (so measure(a+b) !== measure(a)+measure(b))
    if (i > 0) {
      const prevCode = chars[i - 1].charCodeAt(0);
      if (code === 0x09cd || prevCode === 0x09cd) {
        adv -= 0.08;
      } else if ((prevCode ^ code) % 7 === 0 && ch !== ' ' && chars[i - 1] !== ' ') {
        adv -= 0.03;
      }
    }
    total += Math.max(0.18, adv) * fontSize * weightScale;
  }
  return total;
}

function createMockNodeCanvasContext(
  w: number,
  h: number,
  options?: { drawLog?: MockDrawRecord[] }
): CanvasRenderingContext2D {
  const buf = new Uint8ClampedArray(w * h * 4);
  const stateStack: Array<{
    fillStyle: unknown;
    strokeStyle: unknown;
    globalAlpha: number;
    font: string;
    lineWidth: number;
    textAlign: CanvasTextAlign;
    textBaseline: CanvasTextBaseline;
    tx: number;
    ty: number;
    sx: number;
    sy: number;
  }> = [];

  let fillStyle: unknown = '#FFFFFF';
  let strokeStyle: unknown = '#FFFFFF';
  let globalAlpha = 1;
  let font = '600 24px Inter, sans-serif';
  let lineWidth = 2;
  let textAlign: CanvasTextAlign = 'left';
  let textBaseline: CanvasTextBaseline = 'top';
  let tx = 0;
  let ty = 0;
  let sx = 1;
  let sy = 1;

  let pathMinX = Infinity;
  let pathMinY = Infinity;
  let pathMaxX = -Infinity;
  let pathMaxY = -Infinity;

  const paintRectPx = (rx: number, ry: number, rw: number, rh: number, style: unknown) => {
    const x0 = Math.max(0, Math.floor(tx + rx * sx));
    const y0 = Math.max(0, Math.floor(ty + ry * sy));
    const x1 = Math.min(w, Math.ceil(tx + (rx + rw) * sx));
    const y1 = Math.min(h, Math.ceil(ty + (ry + rh) * sy));
    if (x1 <= x0 || y1 <= y0) return;

    const rgba =
      typeof style === 'string'
        ? parseHexToRgba(style)
        : style && typeof style === 'object' && '__firstColor' in style
          ? parseHexToRgba(String((style as { __firstColor: string }).__firstColor))
          : ([120, 140, 210, 255] as [number, number, number, number]);

    const a = Math.max(0, Math.min(1, globalAlpha));
    if (a <= 0.01) return;

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * w + x) * 4;
        if (a >= 0.99) {
          buf[idx] = rgba[0];
          buf[idx + 1] = rgba[1];
          buf[idx + 2] = rgba[2];
          buf[idx + 3] = 255;
        } else {
          buf[idx] = Math.round(buf[idx] * (1 - a) + rgba[0] * a);
          buf[idx + 1] = Math.round(buf[idx + 1] * (1 - a) + rgba[1] * a);
          buf[idx + 2] = Math.round(buf[idx + 2] * (1 - a) + rgba[2] * a);
          buf[idx + 3] = 255;
        }
      }
    }
  };

  const trackPt = (x: number, y: number) => {
    if (x < pathMinX) pathMinX = x;
    if (x > pathMaxX) pathMaxX = x;
    if (y < pathMinY) pathMinY = y;
    if (y > pathMaxY) pathMaxY = y;
  };

  const mockGrad = () => {
    const g = {
      __firstColor: '#111827',
      addColorStop(_off: number, color: string) {
        if (g.__firstColor === '#111827') g.__firstColor = color;
      },
    };
    return g;
  };

  const ctx = {
    canvas: { width: w, height: h },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: unknown) {
      fillStyle = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v: unknown) {
      strokeStyle = v;
    },
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(v: number) {
      globalAlpha = v;
    },
    get font() {
      return font;
    },
    set font(v: string) {
      font = v;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(v: number) {
      lineWidth = v;
    },
    get textAlign() {
      return textAlign;
    },
    set textAlign(v: CanvasTextAlign) {
      textAlign = v;
    },
    get textBaseline() {
      return textBaseline;
    },
    set textBaseline(v: CanvasTextBaseline) {
      textBaseline = v;
    },
    save() {
      stateStack.push({
        fillStyle,
        strokeStyle,
        globalAlpha,
        font,
        lineWidth,
        textAlign,
        textBaseline,
        tx,
        ty,
        sx,
        sy,
      });
    },
    restore() {
      const prev = stateStack.pop();
      if (!prev) return;
      fillStyle = prev.fillStyle;
      strokeStyle = prev.strokeStyle;
      globalAlpha = prev.globalAlpha;
      font = prev.font;
      lineWidth = prev.lineWidth;
      textAlign = prev.textAlign;
      textBaseline = prev.textBaseline;
      tx = prev.tx;
      ty = prev.ty;
      sx = prev.sx;
      sy = prev.sy;
    },
    translate(dx: number, dy: number) {
      tx += dx * sx;
      ty += dy * sy;
    },
    scale(fx: number, fy: number) {
      sx *= fx;
      sy *= fy;
    },
    rotate() {},
    setTransform() {},
    setLineDash() {},
    createLinearGradient: mockGrad,
    createRadialGradient: mockGrad,
    beginPath() {
      pathMinX = Infinity;
      pathMinY = Infinity;
      pathMaxX = -Infinity;
      pathMaxY = -Infinity;
    },
    closePath() {},
    moveTo(x: number, y: number) {
      trackPt(x, y);
    },
    lineTo(x: number, y: number) {
      trackPt(x, y);
    },
    quadraticCurveTo(_cpx: number, _cpy: number, x: number, y: number) {
      trackPt(x, y);
    },
    bezierCurveTo(_c1x: number, _c1y: number, _c2x: number, _c2y: number, x: number, y: number) {
      trackPt(x, y);
    },
    arc(cx: number, cy: number, r: number) {
      trackPt(cx - r, cy - r);
      trackPt(cx + r, cy + r);
    },
    rect(x: number, y: number, rw: number, rh: number) {
      trackPt(x, y);
      trackPt(x + rw, y + rh);
    },
    roundRect(x: number, y: number, rw: number, rh: number) {
      trackPt(x, y);
      trackPt(x + rw, y + rh);
    },
    clip() {},
    clearRect(x: number, y: number, rw: number, rh: number) {
      paintRectPx(x, y, rw, rh, '#000000');
    },
    fillRect(x: number, y: number, rw: number, rh: number) {
      options?.drawLog?.push({
        kind: 'fillRect',
        x: tx + x * sx,
        y: ty + y * sy,
        w: rw * sx,
        h: rh * sy,
        fillStyle: typeof fillStyle === 'string' ? fillStyle : undefined,
      });
      paintRectPx(x, y, rw, rh, fillStyle);
    },
    strokeRect(x: number, y: number, rw: number, rh: number) {
      paintRectPx(x, y, rw, lineWidth, strokeStyle);
      paintRectPx(x, y + rh - lineWidth, rw, lineWidth, strokeStyle);
    },
    fill() {
      if (Number.isFinite(pathMinX) && pathMaxX > pathMinX && pathMaxY > pathMinY) {
        const pw = pathMaxX - pathMinX;
        const ph = pathMaxY - pathMinY;
        options?.drawLog?.push({
          kind: 'fillPath',
          x: tx + pathMinX * sx,
          y: ty + pathMinY * sy,
          w: pw * sx,
          h: ph * sy,
          fillStyle: typeof fillStyle === 'string' ? fillStyle : undefined,
        });
        paintRectPx(pathMinX, pathMinY, pw, ph, fillStyle);
      }
    },
    stroke() {
      if (Number.isFinite(pathMinX) && pathMaxX >= pathMinX && pathMaxY >= pathMinY) {
        paintRectPx(
          pathMinX,
          pathMinY,
          Math.max(2, pathMaxX - pathMinX),
          Math.max(2, pathMaxY - pathMinY),
          strokeStyle
        );
      }
    },
    measureText(text: string) {
      return { width: measureProportionalKerningText(text, font) } as TextMetrics;
    },
    fillText(text: string, x: number, y: number) {
      const fPx = parseFontPxFromCss(font);
      const tw = measureProportionalKerningText(text, font);
      const left = textAlign === 'center' ? x - tw / 2 : textAlign === 'right' ? x - tw : x;
      options?.drawLog?.push({
        kind: 'fillText',
        x: tx + left * sx,
        y: ty + y * sy,
        w: tw * sx,
        h: fPx * sy,
        text,
        fillStyle: typeof fillStyle === 'string' ? fillStyle : undefined,
      });
      paintRectPx(left, y, tw, fPx * 0.85, fillStyle);
    },
    strokeText() {},
    drawImage() {},
    getImageData() {
      return { data: buf, width: w, height: h } as ImageData;
    },
  };

  return ctx as unknown as CanvasRenderingContext2D;
}

function createTestCanvas2DContext(
  w: number,
  h: number
): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: w, height: h })
        : null;
  const realCtx = canvas?.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
    | undefined;
  if (realCtx) return realCtx;
  return createMockNodeCanvasContext(w, h);
}

function measureCanvasForegroundInk(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  bgData?: Uint8ClampedArray | null
): number {
  const img = ctx.getImageData(0, 0, width, height).data;
  let nonBg = 0;
  let total = 0;
  if (bgData && bgData.length === img.length) {
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const idx = (y * width + x) * 4;
        const dist =
          Math.abs(img[idx] - bgData[idx]) +
          Math.abs(img[idx + 1] - bgData[idx + 1]) +
          Math.abs(img[idx + 2] - bgData[idx + 2]);
        if (dist > 18) nonBg += 1;
        total += 1;
      }
    }
    return total > 0 ? nonBg / total : 0;
  }

  // Fallback: estimate background color from outer corners
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    (height * width - 1) * 4,
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const off of corners) {
    bgR += img[off];
    bgG += img[off + 1];
    bgB += img[off + 2];
  }
  bgR /= 4;
  bgG /= 4;
  bgB /= 4;

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const idx = (y * width + x) * 4;
      const dist =
        Math.abs(img[idx] - bgR) +
        Math.abs(img[idx + 1] - bgG) +
        Math.abs(img[idx + 2] - bgB);
      if (dist > 18) nonBg += 1;
      total += 1;
    }
  }
  return total > 0 ? nonBg / total : 0;
}

async function runFix3aOfflineSuites(): Promise<V2SelfTestSuiteResult[]> {
  const results: V2SelfTestSuiteResult[] = [];

  // 1) Transition continuity at 24fps across 3 boundaries via onFrameInfo
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const compiled = await compileAndPolishBlueprint({
      blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
      aspect: '9:16',
      resolution: '480p',
      targetSeconds: 56,
    });
    const doc = compiled.sceneDoc;
    const starts = getSceneStartTimes(doc);
    const w = 180;
    const h = 320;
    const ctx = createTestCanvas2DContext(w, h);

    if (!ctx) {
      failures.push('Canvas context unavailable for transition continuity test');
    } else {
      const cache = createRendererCache();
      const testBoundaries = [1, 3, 6].filter((idx) => idx < doc.scenes.length);
      for (const bIdx of testBoundaries) {
        const bTime = starts[bIdx];
        const bScene = doc.scenes[bIdx];
        // Render background-only reference for incoming scene (camera-invariant)
        renderFrame(
          ctx,
          {
            meta: { ...doc.meta, width: w, height: h, totalDuration: bScene.duration },
            scenes: [
              {
                ...bScene,
                layers: [],
                camera: undefined,
                transitionOut: { type: 'none', duration: 0 },
              },
            ],
          },
          0.5,
          w,
          h,
          { cache: createRendererCache(), lowEndMode: true }
        );
        const bgRef = new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data);

        let prevIncomingLocal = -1;
        let bestPostTransInk = 0;

        for (let t = Math.max(0, bTime - 0.25); t <= bTime + 1.0 + 1e-6; t += 1 / 24) {
          let frameInfo: FrameInfoReport | undefined;
          renderFrame(ctx, doc, t, w, h, {
            cache,
            onFrameInfo: (info) => {
              frameInfo = info;
            },
          });
          if (!frameInfo) {
            failures.push(`Boundary ${bIdx} t=${t.toFixed(3)}: onFrameInfo did not fire`);
            break;
          }

          if (frameInfo.activeIdx === bIdx) {
            if (frameInfo.localTime + 1e-6 < prevIncomingLocal) {
              failures.push(
                `Boundary ${bIdx}: incoming localTime went backward (${prevIncomingLocal.toFixed(3)} -> ${frameInfo.localTime.toFixed(3)})`
              );
            }
            prevIncomingLocal = frameInfo.localTime;

            if (!frameInfo.inTransition) {
              const ink = measureCanvasForegroundInk(ctx, w, h, bgRef);
              if (ink <= 0.01) {
                failures.push(
                  `Boundary ${bIdx} t=${t.toFixed(3)}: blank post-transition frame (ink=${ink.toFixed(3)})`
                );
              }
              if (ink > bestPostTransInk) {
                bestPostTransInk = ink;
              } else if (bestPostTransInk > 0.03 && ink < bestPostTransInk * 0.6) {
                failures.push(
                  `Boundary ${bIdx} t=${t.toFixed(3)}: ink collapsed to ${(ink * 100).toFixed(1)}% (<60% of best ${(bestPostTransInk * 100).toFixed(1)}%)`
                );
              }
            }
          }
        }
        if (prevIncomingLocal < 0) {
          failures.push(`Boundary ${bIdx}: never entered incoming scene`);
        }
      }
    }

    results.push({
      name: 'Transition Continuity (24fps, 3 boundaries)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'Monotonic incoming localTime and >=60% post-transition ink across 3 boundaries'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 2) Length contract on dense mock blueprints across T=15, 30, 60 x all 4 aspects
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const makeDenseBlueprint = (targetSec: number): BlueprintDocument => {
      const count = Math.max(4, Math.round(targetSec / 4.2));
      const shots: BlueprintShot[] = [];
      for (let i = 0; i < count; i++) {
        if (i === 0) {
          shots.push({
            k: 'hook',
            say: 'Opening narration here has fifty extra spoken words that must never inflate duration budgets across this entire shot or change timing limits.',
            tree: {
              n: 'stack',
              c: [
                { n: 'icon', p: { name: 'bolt', role: 'hero', hero: true } },
                {
                  n: 'title',
                  p: {
                    text: 'Master **deep focus habits** today without losing your daily mental energy or creativity and thrive',
                    size: 'xl',
                  },
                },
                {
                  n: 'text',
                  p: {
                    text: 'A ridiculously dense subheadline packed with many extra descriptive words that must be trimmed cleanly',
                  },
                },
              ],
            },
          });
        } else if (i === count - 1) {
          shots.push({
            k: 'cta',
            say: 'Closing narration has forty words that should never extend final duration past limit.',
            tree: {
              n: 'stack',
              c: [
                { n: 'icon', p: { name: 'rocket', role: 'hero', hero: true } },
                {
                  n: 'title',
                  p: {
                    text: 'Start your focused routine right now for remarkable measurable daily productivity gains',
                    size: 'lg',
                  },
                },
                { n: 'badge', p: { text: 'BEGIN YOUR JOURNEY TODAY' } },
              ],
            },
          });
        } else if (i % 3 === 1) {
          shots.push({
            k: 'steps',
            say: 'Follow four verbose steps.',
            tree: {
              n: 'stack',
              c: [
                { n: 'title', p: { text: 'Complete Four Step Deep Work Execution Blueprint', size: 'md' } },
                {
                  n: 'steps',
                  p: {
                    items: [
                      { title: 'Eliminate Phone Notifications Completely', desc: 'Place every noisy mobile device inside another distant room' },
                      { title: 'Define One Concrete Measurable Deliverable', desc: 'Write down the single outcome required before starting' },
                      { title: 'Protect Ninety Uninterrupted Minutes Daily', desc: 'Close chat tabs and email clients during peak hours' },
                      { title: 'Review Daily Outcomes Before Evening Rest', desc: 'Log completed work cleanly to prepare tomorrow morning' },
                    ],
                  },
                },
              ],
            },
          });
        } else if (i % 3 === 2) {
          shots.push({
            k: 'compare',
            say: 'Compare scattered attention versus structured deep blocks.',
            tree: {
              n: 'compare',
              p: {
                left: {
                  title: 'Constant Context Switching',
                  text: 'Frequent notifications break concentration · Takes twenty minutes to refocus · Exhausts mental clarity rapidly · Produces shallow fragmented output',
                },
                right: {
                  title: 'Protected Focus Blocks',
                  text: 'Unbroken deep concentration flow · Twice as much real progress · Calm sustainable daily pace · Clear measurable results every evening',
                },
              },
            },
          });
        } else {
          shots.push({
            k: 'checklist',
            say: 'Check every essential habit.',
            tree: {
              n: 'stack',
              c: [
                { n: 'title', p: { text: 'Essential Focus Habits Checklist', size: 'md' } },
                {
                  n: 'checklist',
                  p: {
                    items: [
                      'Silence all non-urgent alerts before opening work',
                      'Use one dedicated timer for deep work blocks',
                      'Keep drinking water visible on your desk',
                      'Batch email replies into two scheduled windows',
                      'Step outside briefly for daylight recovery',
                    ],
                  },
                },
              ],
            },
          });
        }
      }
      return { t: `Dense ${targetSec}s Test`, lang: 'en', look: 'midnight', shots };
    };

    for (const T of [15, 30, 60] as const) {
      const bp = makeDenseBlueprint(T);
      const minExpected = T >= 20 ? 0.92 * T : Math.max(2, T - 1);
      const maxExpected = T >= 20 ? 1.03 * T : Math.min(T + 1, 1.03 * T);

      for (const aspect of ALL_ASPECTS) {
        const compiled = await compileAndPolishBlueprint({
          blueprint: bp,
          aspect,
          resolution: '720p',
          targetSeconds: T,
        });
        const actual = compiled.sceneDoc.meta.totalDuration;
        if (actual > maxExpected + 0.02 || actual < minExpected - 0.02) {
          failures.push(
            `T=${T}s ${aspect}: actual=${actual.toFixed(2)}s outside [${minExpected.toFixed(2)}, ${maxExpected.toFixed(2)}]`
          );
        }
        const tooLongScene = compiled.sceneDoc.scenes.find((s) => s.duration > 7.05);
        if (tooLongScene) {
          failures.push(`T=${T}s ${aspect}: scene ${tooLongScene.id} duration=${tooLongScene.duration}s (>7.0s)`);
        }
      }
    }

    results.push({
      name: 'Length Contract (Dense T=15/30/60 x 4 Aspects)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'All 12 aspect x duration builds landed cleanly within [min, 1.03*T] & <=7s/scene'
          : failures.slice(0, 4).join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 3) enforceWordBudget & clean word-boundary truncation
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const trimmedSample = truncateWordsCleanly(
      'Build **deep daily focus habits** and protect your peaceful mind with discipline',
      5
    );
    if (countTextWords(trimmedSample) > 5) {
      failures.push(`truncateWordsCleanly exceeded maxWords=5: "${trimmedSample}"`);
    }
    if ((trimmedSample.match(/\*\*/g) ?? []).length % 2 !== 0) {
      failures.push(`Unbalanced highlight markers in "${trimmedSample}"`);
    }
    if (/\b(?:and|or|with|for|of|in|on|to)\*\*?$/i.test(trimmedSample)) {
      failures.push(`Ended on dangling conjunction/preposition: "${trimmedSample}"`);
    }

    const bnTrimmed = truncateWordsCleanly(
      'প্রতিদিন **মনোযোগ ধরে রাখার সহজ অভ্যাস** এবং কাজের গতি বাড়ান',
      5
    );
    if (/এবং\*\*?$/.test(bnTrimmed)) {
      failures.push(`Bengali trim ended on dangling conjunction: "${bnTrimmed}"`);
    }

    const compareShot: BlueprintShot = {
      k: 'compare',
      say: 'Compare A vs B.',
      tree: {
        n: 'compare',
        p: {
          left: { title: 'Old Way', text: 'Slow manual work · High error rate · Missed deadlines · Burnout risk' },
          right: { title: 'New Way', text: 'Fast automated flow · Accurate checks · Clear pacing · Zero stress' },
        },
      },
    };
    const cmpEnforced = enforceWordBudget(compareShot, 12);
    if (countPrimaryWords(cmpEnforced.shot) > 12) {
      failures.push(`compare enforceWordBudget(12) left ${countPrimaryWords(cmpEnforced.shot)} words`);
    }
    const cmpNodeP = cmpEnforced.shot.tree.p as Record<string, unknown>;
    const leftTxt = String((cmpNodeP.left as Record<string, unknown>)?.text || '');
    if (leftTxt.split('·').length > 2) {
      failures.push(`compare left kept >2 points at budget=12: "${leftTxt}"`);
    }

    const stepsShot: BlueprintShot = {
      k: 'steps',
      say: 'Four steps.',
      tree: {
        n: 'stack',
        c: [
          { n: 'title', p: { text: 'Daily Execution Plan' } },
          {
            n: 'steps',
            p: {
              items: [
                { title: 'Plan top goal first', desc: 'Pick only one priority' },
                { title: 'Block deep time', desc: 'Silence noisy chat apps' },
                { title: 'Ship draft early', desc: 'Get feedback fast' },
                { title: 'Review evening log', desc: 'Prepare next morning' },
              ],
            },
          },
        ],
      },
    };
    const stepsEnforced = enforceWordBudget(stepsShot, 12);
    const stepsNode = stepsEnforced.shot.tree.c?.[1];
    const keptItems = Array.isArray(stepsNode?.p?.items) ? stepsNode.p.items : [];
    if (keptItems.length > 3) {
      failures.push(`steps kept ${keptItems.length} items (>3 max)`);
    }
    if (countPrimaryWords(stepsEnforced.shot) > 12) {
      failures.push(`steps enforceWordBudget(12) left ${countPrimaryWords(stepsEnforced.shot)} words`);
    }

    results.push({
      name: 'Word Budget & Clean Truncation',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'Preserves word boundaries, balanced **highlights**, no dangling words, item caps enforced'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 4) Dropping rule: never drop hook (first) or CTA (last) & logs every drop
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const { width, height } = getDimensionsForAspect('9:16', '720p');
    const overloadedShots: BlueprintShot[] = [
      {
        k: 'hook',
        say: 'Hook must stay.',
        tree: {
          n: 'stack',
          c: [
            { n: 'icon', p: { name: 'bolt', role: 'hero', hero: true } },
            { n: 'title', p: { text: 'UNIQUE HOOK KEEP' } },
          ],
        },
      },
      ...Array.from({ length: 7 }, (_, i) => ({
        k: 'statement' as SceneKind,
        say: `Middle point ${i + 1}`,
        tree: {
          n: 'stack',
          c: [
            { n: 'icon', p: { name: 'bulb', role: 'hero', hero: true } },
            { n: 'title', p: { text: `Verbose Middle Beat Number ${i + 1} With Many Words To Fit Tight Cap` } },
          ],
        },
      })),
      {
        k: 'cta',
        say: 'CTA must stay.',
        tree: {
          n: 'stack',
          c: [
            { n: 'icon', p: { name: 'rocket', role: 'hero', hero: true } },
            { n: 'title', p: { text: 'UNIQUE CTA KEEP' } },
          ],
        },
      },
    ];

    const edited = editBlueprintShots({
      shots: overloadedShots,
      targetSeconds: 12,
      look: resolveLook('midnight'),
      aspect: '9:16',
      width,
      height,
      language: 'en',
      usedComponents: {},
    });

    const finalTotal = edited.scenes.reduce((a, s) => a + s.duration, 0);
    if (finalTotal > 12 * 1.03 + 0.02) {
      failures.push(`Total ${finalTotal.toFixed(2)}s exceeded 1.03 * 12s (${(12 * 1.03).toFixed(2)}s)`);
    }
    if (edited.lengthDropsCount <= 0) {
      failures.push('Expected middle-shot drops for 9 overloaded shots inside 12s budget');
    }
    if (edited.lengthWarnings.filter((w) => w.includes('Dropped middle shot')).length !== edited.lengthDropsCount) {
      failures.push('Drop count did not match logged warnings');
    }
    const firstJson = JSON.stringify(edited.shots[0]?.tree || {});
    const lastJson = JSON.stringify(edited.shots[edited.shots.length - 1]?.tree || {});
    if (edited.shots[0]?.k !== 'hook' || !firstJson.includes('UNIQUE HOOK KEEP')) {
      failures.push('Hook (first shot) was dropped or altered');
    }
    if (edited.shots[edited.shots.length - 1]?.k !== 'cta' || !lastJson.includes('UNIQUE CTA KEEP')) {
      failures.push('CTA (last shot) was dropped or altered');
    }

    results.push({
      name: 'Dropping Rule (Preserve Hook & CTA)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `Dropped ${edited.lengthDropsCount} middle shots to fit ${finalTotal.toFixed(2)}s <= 12.36s; hook & CTA intact`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  return results;
}

async function runArt3bOfflineSuites(): Promise<V2SelfTestSuiteResult[]> {
  const results: V2SelfTestSuiteResult[] = [];

  const checkFamilyDiversity = (
    label: string,
    scenes: Array<{
      kind?: string;
      layoutFamily?: string;
      cardFree?: boolean;
      layers: Array<{ id: string }>;
    }>,
    failures: string[],
    opts?: { minCardFreeCount?: number }
  ) => {
    const families = scenes.map((s) => s.layoutFamily || 'poster');
    for (let i = 1; i < families.length; i++) {
      if (families[i] === families[i - 1]) {
        failures.push(`${label}: consecutive same layoutFamily "${families[i]}" at shots ${i} & ${i + 1}`);
      }
    }
    if (scenes.length >= 8) {
      for (let i = 0; i <= scenes.length - 8; i++) {
        const distinct = new Set(families.slice(i, i + 8)).size;
        if (distinct < 3) {
          failures.push(`${label}: 8-shot window [${i + 1}..${i + 8}] has only ${distinct} families (<3)`);
        }
      }
    } else if (scenes.length >= 3) {
      const distinct = new Set(families).size;
      if (distinct < 2) {
        failures.push(`${label}: short sequence (${scenes.length} shots) has only ${distinct} family (<2)`);
      }
    }

    if (scenes.length >= 3) {
      for (let i = 0; i <= scenes.length - 3; i++) {
        const windowScenes = scenes.slice(i, i + 3);
        const hasCardFree = windowScenes.some((s) => s.cardFree ?? isCardFreeFamily(s.layoutFamily));
        if (!hasCardFree) {
          failures.push(`${label}: 3-shot window [${i + 1}..${i + 3}] has 0 card-free shots`);
        }
      }
    }

    for (let i = 0; i < scenes.length; i++) {
      const s = scenes[i];
      if (s.layoutFamily === 'card' && s.kind && !CARD_ALLOWED_KINDS.has(s.kind as SceneKind)) {
        failures.push(`${label}: shot ${i + 1} kind "${s.kind}" used card family (only allowed on ui-demo/chart/flow)`);
      }
    }

    if (opts?.minCardFreeCount) {
      const cfCount = scenes.filter((s) => s.cardFree ?? isCardFreeFamily(s.layoutFamily)).length;
      if (cfCount < opts.minCardFreeCount) {
        failures.push(`${label}: cardFree count=${cfCount} (<${opts.minCardFreeCount})`);
      }
    }
  };

  // 1) Sample + Dense + Sparse blueprints across all 4 aspects: layout diversity & card-free share
  {
    const t0 = performance.now();
    const failures: string[] = [];

    // Sample video (12 shots) across all 4 aspects
    for (const aspect of ALL_ASPECTS) {
      const compiled = await compileAndPolishBlueprint({
        blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
        aspect,
        resolution: '720p',
        targetSeconds: 56,
      });
      checkFamilyDiversity(`sample ${aspect}`, compiled.sceneDoc.scenes, failures, {
        minCardFreeCount: 4,
      });
    }

    // Dense blueprint (13 shots with consecutive repeated kinds & charts)
    const denseKinds: SceneKind[] = [
      'hook',
      'statement',
      'statement',
      'ui-demo',
      'chart',
      'ui-demo',
      'chart',
      'steps',
      'checklist',
      'compare',
      'stat',
      'quote',
      'cta',
    ];
    const denseBlueprint: BlueprintDocument = {
      t: 'Dense Diversity Stress Test',
      lang: 'en',
      look: 'indigo-pop',
      shots: denseKinds.map((k, idx) => {
        const { say, slots } = makeSlotsForKind(k);
        return {
          k,
          say: `${say} Beat ${idx + 1}.`,
          tree: slotsToTree(k, slots, resolveLook('indigo-pop'), 'en'),
        };
      }),
    };
    for (const aspect of ALL_ASPECTS) {
      const compiled = await compileAndPolishBlueprint({
        blueprint: denseBlueprint,
        aspect,
        resolution: '720p',
        targetSeconds: 48,
      });
      checkFamilyDiversity(`dense ${aspect}`, compiled.sceneDoc.scenes, failures, {
        minCardFreeCount: 6,
      });
      for (let i = 0; i < compiled.sceneDoc.scenes.length; i++) {
        const sc = compiled.sceneDoc.scenes[i];
        const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
        if (!q.passed) {
          failures.push(`dense ${aspect} shot ${i + 1} (${sc.kind}/${sc.layoutFamily}): ${formatQualityFlags(q)}`);
        }
      }
    }

    // Sparse blueprint (3 shots) across all 4 aspects
    const sparseBlueprint: BlueprintDocument = {
      t: 'Quick Focus Boost',
      lang: 'en',
      look: 'paper-pop',
      shots: (['hook', 'stat', 'cta'] as SceneKind[]).map((k) => {
        const { say, slots } = makeSlotsForKind(k);
        return { k, say, tree: slotsToTree(k, slots, resolveLook('paper-pop'), 'en') };
      }),
    };
    for (const aspect of ALL_ASPECTS) {
      const compiled = await compileAndPolishBlueprint({
        blueprint: sparseBlueprint,
        aspect,
        resolution: '720p',
        targetSeconds: 12,
      });
      checkFamilyDiversity(`sparse ${aspect}`, compiled.sceneDoc.scenes, failures, {
        minCardFreeCount: 2,
      });
      for (let i = 0; i < compiled.sceneDoc.scenes.length; i++) {
        const sc = compiled.sceneDoc.scenes[i];
        const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
        if (!q.passed) {
          failures.push(`sparse ${aspect} shot ${i + 1}: ${formatQualityFlags(q)}`);
        }
      }
    }

    results.push({
      name: 'ART 3B: Layout Diversity & Card-Free Share (4 Aspects)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? '0 consecutive family repeats, >=3 families/8 shots, >=1 card-free/3 shots, >=4/12 sample card-free across all 4 aspects'
          : failures.slice(0, 4).join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 2) ART 3B Typography floors (poster >=0.09S, stat >=0.20S), highlights (pill/underline), UI >=70% width & stagger budget
  {
    const t0 = performance.now();
    const failures: string[] = [];
    let checkedPosterHeadlines = 0;
    let checkedStatNumerals = 0;
    let checkedUiShells = 0;
    let highlightRunsCount = 0;

    for (const aspect of ALL_ASPECTS) {
      const compiled = await compileAndPolishBlueprint({
        blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
        aspect,
        resolution: '720p',
        targetSeconds: 56,
      });

      for (const sc of compiled.sceneDoc.scenes) {
        if (sc.layoutFamily === 'poster') {
          for (const l of sc.layers) {
            if (l.type === 'text' && /^title_poster(_|$)/.test(l.id) && l.fontSize) {
              checkedPosterHeadlines += 1;
              const ratio = l.fontSize / REFERENCE_S;
              if (ratio < 0.09 - 0.002) {
                failures.push(`${aspect} ${sc.id} poster headline ratio=${ratio.toFixed(3)} (<0.09)`);
              }
            }
          }
        }
        if (sc.layoutFamily === 'stat-poster') {
          for (const l of sc.layers) {
            if (l.type === 'text' && /^stat_num(_|$)/.test(l.id) && l.fontSize) {
              checkedStatNumerals += 1;
              const ratio = l.fontSize / REFERENCE_S;
              if (ratio < 0.2 - 0.002) {
                failures.push(`${aspect} ${sc.id} stat numeral ratio=${ratio.toFixed(3)} (<0.20)`);
              }
            }
          }
        }
        if (sc.kind === 'ui-demo') {
          const shell = sc.layers.find(
            (l) => l.type === 'shape' && /^(phone|browser|window)_shell/.test(l.id)
          );
          if (shell && shell.w) {
            checkedUiShells += 1;
            if (shell.w < TOKENS.hero.uiFrameMinW - 0.02) {
              failures.push(`${aspect} ${sc.id} UI shell w=${shell.w} (<${TOKENS.hero.uiFrameMinW})`);
            }
          }
        }

        // Highlights (**phrase**) produce runs with bg pill or underline sweep
        for (const l of sc.layers) {
          if (l.type === 'text' && l.runs?.some((r) => Boolean(r.bg) || Boolean(r.underline))) {
            highlightRunsCount += 1;
          }
        }

        // Stagger budget: <=3 simultaneous foreground starts in any 0.05s bucket
        const bucketMap = new Map<number, number>();
        for (const l of sc.layers) {
          if (l.id.startsWith('motif_')) continue;
          const b = Math.round((l.start ?? 0) * 20);
          bucketMap.set(b, (bucketMap.get(b) ?? 0) + 1);
        }
        for (const [b, cnt] of bucketMap.entries()) {
          if (cnt > 3 && sc.duration >= 2.6) {
            failures.push(`${aspect} ${sc.id} stagger bucket ${(b / 20).toFixed(2)}s has ${cnt} layers (>3)`);
          }
        }
      }
    }

    if (checkedPosterHeadlines === 0) failures.push('No poster headlines tested');
    if (checkedStatNumerals === 0) failures.push('No stat-poster numerals tested');
    if (checkedUiShells === 0) failures.push('No UI shells tested');
    if (highlightRunsCount === 0) failures.push('No **highlight** pill/underline runs emitted');

    results.push({
      name: 'ART 3B: Type Floors, Highlights, UI Framing & Stagger Budget',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `${checkedPosterHeadlines} posters >=0.09S, ${checkedStatNumerals} stats >=0.20S, ${checkedUiShells} UI shells >=70%w, ${highlightRunsCount} highlight runs, stagger <=3/bucket`
          : failures.slice(0, 4).join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 3) All 10 Looks: 3-stop gradients, 3 surface tones, moods, WCAG >=4.5, non-repetition, & all card-free families passing
  {
    const t0 = performance.now();
    const failures: string[] = [];

    if (LOOK_IDS.length !== 10) {
      failures.push(`Expected 10 looks, found ${LOOK_IDS.length}`);
    }
    for (const req of ['paper-pop', 'indigo-pop', 'mono-bold', 'mint-fresh'] as const) {
      if (!ENGINE_LOOKS[req]) failures.push(`Missing look ${req}`);
    }

    for (const id of LOOK_IDS) {
      const look = ENGINE_LOOKS[id];
      if (!look.mood || look.mood.trim().length < 15) {
        failures.push(`Look ${id}: missing mood description`);
      }
      if (look.bg.length !== 3) {
        failures.push(`Look ${id}: expected 3-stop bg, got ${look.bg.length}`);
      }
      if (!look.surface || !look.surfaceAlt || !look.surface3) {
        failures.push(`Look ${id}: missing 3 surface tones`);
      }
      const minC = measureMinLookSurfaceContrast(look);
      if (minC < 4.5) {
        failures.push(`Look ${id}: min surface contrast ${minC} (<4.5)`);
      }

      // Verify non-repeating picker avoids repeating same look on ambiguous prompt
      const picked = pickNonRepeatingLook(id, 'general learning tips for creators', id);
      if (picked === id) {
        failures.push(`pickNonRepeatingLook repeated ${id} without strong mood anchor`);
      }
    }

    // Verify rememberLookUsed is safe in both Node/browser
    rememberLookUsed('indigo-pop');

    // Compile all 5 card-free families across ALL 10 looks
    const showcaseShots: Array<{ k: SceneKind; slots: FlatShotSlots; say: string }> = [
      { k: 'hook', ...makeSlotsForKind('hook') },
      { k: 'checklist', ...makeSlotsForKind('checklist') },
      { k: 'compare', ...makeSlotsForKind('compare') },
      { k: 'stat', ...makeSlotsForKind('stat') },
      { k: 'split', ...makeSlotsForKind('split') },
    ];
    for (const id of LOOK_IDS) {
      const look = resolveLook(id);
      const bp: BlueprintDocument = {
        t: `Look ${id} Showcase`,
        lang: 'en',
        look: id,
        shots: showcaseShots.map((s) => ({
          k: s.k,
          say: s.say,
          tree: slotsToTree(s.k, s.slots, look, 'en'),
        })),
      };
      const compiled = await compileAndPolishBlueprint({
        blueprint: bp,
        aspect: '9:16',
        resolution: '720p',
        targetSeconds: 20,
      });
      for (let i = 0; i < compiled.sceneDoc.scenes.length; i++) {
        const sc = compiled.sceneDoc.scenes[i];
        const q = inspectSceneQuality(compiled.sceneDoc.meta, sc);
        if (!q.passed) {
          failures.push(`Look ${id} shot ${i + 1} (${sc.kind}/${sc.layoutFamily}): ${formatQualityFlags(q)}`);
        }
      }
    }

    // Verify LAYOUT_FAMILIES exported cleanly
    if (LAYOUT_FAMILIES.length < 6) {
      failures.push(`Expected 6 layout families, got ${LAYOUT_FAMILIES.length}`);
    }

    results.push({
      name: 'ART 3B: All 10 Looks, Moods, Contrast & Card-Free Families',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'All 10 looks have 3-stop bg, 3 surfaces, mood, >=4.5:1 contrast, non-repeating selection & 100% quality pass across card-free families'
          : failures.slice(0, 4).join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 4) Background Depth (3-stop gradient, blob speed, grain, motif) & Transitions ('accent-wipe' & 'scale-through') 24fps Continuity
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const compiled = await compileAndPolishBlueprint({
      blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
      aspect: '9:16',
      resolution: '480p',
      targetSeconds: 56,
    });
    const doc = compiled.sceneDoc;

    let accentWipeIdx = -1;
    let scaleThroughIdx = -1;

    for (let i = 0; i < doc.scenes.length; i++) {
      const sc = doc.scenes[i];
      if (sc.background.colors.length < 3) {
        failures.push(`Scene ${i + 1}: background has ${sc.background.colors.length} stops (<3)`);
      }
      if (!sc.background.grain) {
        failures.push(`Scene ${i + 1}: background.grain is not enabled`);
      }
      if (!sc.background.motif || (sc.background.motif.kind !== 'rings' && sc.background.motif.kind !== 'dots')) {
        failures.push(`Scene ${i + 1}: missing background.motif (rings/dots)`);
      }
      if (!sc.background.blobs?.every((b) => typeof b.speed === 'number' && b.speed > 0)) {
        failures.push(`Scene ${i + 1}: blob parallax speed missing`);
      }

      if (i < doc.scenes.length - 1) {
        const tr = sc.transitionOut;
        if (tr.duration < 0.35 || tr.duration > 0.5) {
          failures.push(`Scene ${i + 1}: transitionOut duration=${tr.duration}s outside [0.35, 0.50]`);
        }
        if (tr.type === doc.scenes[i + 1].transitionOut.type && i + 1 < doc.scenes.length - 1) {
          failures.push(`Scenes ${i + 1}/${i + 2}: repeated transition "${tr.type}"`);
        }
        if (tr.type === 'accent-wipe' && accentWipeIdx === -1) accentWipeIdx = i + 1;
        if (tr.type === 'scale-through' && scaleThroughIdx === -1) scaleThroughIdx = i + 1;
      }
    }

    if (accentWipeIdx === -1) failures.push('No accent-wipe transition generated in 12-scene sample');
    if (scaleThroughIdx === -1) failures.push('No scale-through transition generated in 12-scene sample');

    const w = 180;
    const h = 320;
    const ctx = createTestCanvas2DContext(w, h);

    if (!ctx) {
      failures.push('Canvas context unavailable for transition test');
    } else {
      const starts = getSceneStartTimes(doc);
      const cache = createRendererCache();
      for (const bIdx of [accentWipeIdx, scaleThroughIdx].filter((x) => x > 0)) {
        const bTime = starts[bIdx];
        const trName = doc.scenes[bIdx - 1].transitionOut.type;
        let sawTransition = false;
        let prevLocal = -1;
        for (let t = Math.max(0, bTime - 0.15); t <= bTime + 0.9; t += 1 / 24) {
          let info: FrameInfoReport | undefined;
          renderFrame(ctx, doc, t, w, h, {
            cache,
            onFrameInfo: (fi) => {
              info = fi;
            },
          });
          if (!info) {
            failures.push(`${trName} bIdx=${bIdx}: onFrameInfo missing`);
            break;
          }
          if (info.activeIdx === bIdx) {
            if (info.inTransition) sawTransition = true;
            if (info.localTime + 1e-6 < prevLocal) {
              failures.push(`${trName} bIdx=${bIdx}: localTime reversed (${prevLocal} -> ${info.localTime})`);
            }
            prevLocal = info.localTime;
          }
        }
        if (!sawTransition) {
          failures.push(`${trName} bIdx=${bIdx}: inTransition never fired`);
        }
      }
    }

    results.push({
      name: 'ART 3B: Background Depth & Accent-Wipe / Scale-Through Transitions',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `3-stop gradients, grain, blob speed, motif & 24fps accent-wipe (idx ${accentWipeIdx}) + scale-through (idx ${scaleThroughIdx}) verified`
          : failures.slice(0, 4).join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  return results;
}

async function runFix4OfflineSuites(): Promise<V2SelfTestSuiteResult[]> {
  const results: V2SelfTestSuiteResult[] = [];

  // 1) Error classification table (503, 500, 429 retryDelay vs daily quota, 403/401, genuine network)
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const err503 = parseGoogleErrorDetails(
      { error: { message: 'This model is currently experiencing high demand. Spikes in demand are usual.' } },
      'Model failed (503)',
      503
    );
    const classified503 = classifyLlmError(
      new GeminiApiError(err503.message, {
        status: 503,
        isOverloaded: err503.isOverloaded,
        isTransient: true,
      }),
      'gemini-2.5-flash'
    );
    if (!(classified503 instanceof LlmOverloadedError)) {
      failures.push(`503 mapped to ${classified503.name} instead of LlmOverloadedError`);
    }

    const err500 = parseGoogleErrorDetails(
      { error: { message: 'Internal error encountered.' } },
      'Internal server error',
      500
    );
    const classified500 = classifyLlmError(
      new GeminiApiError(err500.message, {
        status: 500,
        isOverloaded: err500.isOverloaded,
        isTransient: true,
      }),
      'gemini-2.5-flash'
    );
    if (!(classified500 instanceof LlmOverloadedError)) {
      failures.push(`500 mapped to ${classified500.name} instead of LlmOverloadedError`);
    }

    const err429Minute = parseGoogleErrorDetails(
      {
        error: {
          message: 'Resource has been exhausted (429).',
          details: [
            { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' },
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_requests_per_minute' }],
            },
          ],
        },
      },
      '429',
      429
    );
    const classified429Min = classifyLlmError(
      new GeminiApiError(err429Minute.message, {
        status: 429,
        isRateLimit: true,
        isDailyQuota: err429Minute.isDailyQuota,
        retryAfterSec: err429Minute.retryAfterSec,
        isTransient: true,
      }),
      'gemini-2.5-flash'
    );
    if (!(classified429Min instanceof LlmRateLimitError) || classified429Min.retryAfterSec !== 12 || classified429Min.isDailyQuota) {
      failures.push(`429 minute mismatch: retryAfter=${classified429Min.retryAfterSec}, daily=${classified429Min instanceof LlmRateLimitError ? classified429Min.isDailyQuota : 'n/a'}`);
    }

    const err429Daily = parseGoogleErrorDetails(
      {
        error: {
          message: 'Quota exceeded for quota metric GenerateRequestsPerDayPerProjectPerModel',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }],
            },
          ],
        },
      },
      '429',
      429
    );
    const classified429Daily = classifyLlmError(
      new GeminiApiError(err429Daily.message, {
        status: 429,
        isRateLimit: true,
        isDailyQuota: err429Daily.isDailyQuota,
      }),
      'gemini-2.5-flash'
    );
    if (!(classified429Daily instanceof LlmRateLimitError) || !classified429Daily.isDailyQuota) {
      failures.push('429 per-day quota not flagged with isDailyQuota=true');
    }

    const auth401 = classifyLlmError(new GeminiApiError('401 UNAUTHENTICATED', { status: 401 }), 'gemini-2.5-flash');
    const netOffline = classifyLlmError(new TypeError('Failed to fetch'), 'gemini-2.5-flash');
    if (!(auth401 instanceof LlmAuthError)) failures.push('401 not mapped to LlmAuthError');
    if (!(netOffline instanceof LlmNetworkError)) failures.push('TypeError fetch not mapped to LlmNetworkError');

    results.push({
      name: 'FIX 4: Error Classification Table',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? '503/500->LlmOverloadedError, 429 retryDelay=12s vs daily quota, 401->LlmAuthError, offline->LlmNetworkError'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 2) Retry & failover simulation (503, 503, 503, 200 + 2x overload 10m cooldown & recovery + lite-first ordering)
  {
    const t0 = performance.now();
    const failures: string[] = [];
    resetModelHealth();
    try {
      let nowMs = 1_700_000_000_000;
      const recordedWaits: number[] = [];
      let callCount = 0;

      const models = [
        { id: 'gemini-2.5-pro', name: 'models/gemini-2.5-pro', displayName: 'Pro', description: '', supportedGenerationMethods: ['generateContent'] },
        { id: 'gemini-2.5-flash', name: 'models/gemini-2.5-flash', displayName: 'Flash', description: '', supportedGenerationMethods: ['generateContent'] },
        { id: 'gemini-2.5-flash-lite', name: 'models/gemini-2.5-flash-lite', displayName: 'Flash Lite', description: '', supportedGenerationMethods: ['generateContent'] },
      ];

      const encoder = new TextEncoder();
      const mockFetchRetry: typeof fetch = async () => {
        callCount += 1;
        if (callCount <= 3) {
          return new Response(
            JSON.stringify({ error: { message: 'This model is currently experiencing high demand' } }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const sse = `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"recovered":true}' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
        })}\n\n`;
        const stream = new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(encoder.encode(sse));
            ctrl.close();
          },
        });
        return new Response(stream, { status: 200 });
      };

      const res4 = await callGeminiStream('test 4th attempt', {
        apiKey: 'test-key',
        keyType: 'paid',
        model: 'gemini-2.5-flash',
        availableModels: models,
        backupEnabled: true,
        fallbackOrder: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
        suppressToast: true,
        suppressSwitchToast: true,
        _fetch: mockFetchRetry,
        _now: () => nowMs,
        _sleep: async (ms: number) => {
          recordedWaits.push(ms);
          nowMs += ms;
        },
      });

      if (res4.attempts !== 4 || res4.modelUsed !== 'gemini-2.5-flash' || res4.usedFallback) {
        failures.push(`Expected 4th-attempt primary recovery, got attempts=${res4.attempts}, model=${res4.modelUsed}, fb=${res4.usedFallback}`);
      }
      if (recordedWaits.join(',') !== '1500,3000,6000') {
        failures.push(`Expected overload backoff [1500,3000,6000], got [${recordedWaits.join(',')}]`);
      }

      // Check strict user-selected order among backups (no auto-adding or lite-first reordering)
      const healthyQ = selectHealthyModelQueue({
        primaryModel: 'gemini-2.5-flash',
        eligibleModels: models,
        fallbackOrder: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
        backupEnabled: true,
        now: nowMs,
      });
      if (healthyQ.queue[1] !== 'gemini-2.5-pro' || healthyQ.queue[2] !== 'gemini-2.5-flash-lite') {
        failures.push(`Expected exact user backup order [gemini-2.5-pro,gemini-2.5-flash-lite], got queue=[${healthyQ.queue.join(',')}]`);
      }

      const emptyQ = selectHealthyModelQueue({
        primaryModel: 'gemini-2.5-flash',
        eligibleModels: models,
        fallbackOrder: [],
        backupEnabled: true,
        now: nowMs,
      });
      if (emptyQ.queue.length !== 1 || emptyQ.queue[0] !== 'gemini-2.5-flash' || emptyQ.selectedBackupsCount !== 0) {
        failures.push(`Expected no auto-added backups when fallbackOrder is empty, got queue=[${emptyQ.queue.join(',')}]`);
      }

      // Trigger 2 consecutive overloads -> 10m cooldown -> skip primary -> recover after 10m
      resetModelHealth();
      markModelFailure('gemini-2.5-flash', { isOverloaded: true }, nowMs);
      markModelFailure('gemini-2.5-flash', { isOverloaded: true }, nowMs + 100);
      if (isModelHealthy('gemini-2.5-flash', nowMs + 5000)) {
        failures.push('Expected gemini-2.5-flash unhealthy after 2 consecutive overloads');
      }
      const cooldownQ = selectHealthyModelQueue({
        primaryModel: 'gemini-2.5-flash',
        eligibleModels: models,
        fallbackOrder: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
        backupEnabled: true,
        now: nowMs + 5000,
      });
      if (cooldownQ.queue[0] !== 'gemini-2.5-pro') {
        failures.push(`Expected cooldown queue to pick first user backup (gemini-2.5-pro), got [${cooldownQ.queue.join(',')}]`);
      }
      if (!isModelHealthy('gemini-2.5-flash', nowMs + 10 * 60 * 1000 + 200)) {
        failures.push('Model did not recover cleanly after 10m cooldown expiry');
      }
    } finally {
      resetModelHealth();
    }

    results.push({
      name: 'FIX 4: 4-Attempt Overload Retry, Cooldown & User-Order Failover',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? '503x3+200 recovered on 4th attempt ([1500,3000,6000]ms), strict user backup order, 10m cooldown + recovery'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 3) Timestamp stripping & Auto duration computation
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const rawScript = [
      'Script 8..',
      '[00:00] Welcome to smart studio budgeting.',
      '00:25 - Save ৪৮,০০০ টাকা every year without stress.',
      '00:01:24 Keep your emergency reserve untouched.',
    ].join('\n');

    const stripped = stripScriptTimestamps(rawScript);
    if (/\b00:25\b|\b00:01:24\b|Script 8/i.test(stripped.text)) {
      failures.push(`Timestamps/headers leaked into stripped text: "${stripped.text}"`);
    }
    if (stripped.lastTimestampSec !== 84) {
      failures.push(`Expected lastTimestampSec=84, got ${stripped.lastTimestampSec}`);
    }

    const analysis = analyzeEngineInput({
      title: 'Script 8..',
      mode: 'script',
      scriptText: rawScript,
      duration: 'auto',
    });
    if (analysis.narrationSeconds !== 84 || analysis.targetSeconds !== 84) {
      failures.push(`Expected narrationSeconds=84 & auto targetSeconds=84, got ${analysis.narrationSeconds}/${analysis.targetSeconds}`);
    }
    if (/\d{2}:\d{2}/.test(analysis.sourceText)) {
      failures.push('analysis.sourceText still contains MM:SS timestamp');
    }

    const shortClamped = analyzeEngineInput({
      mode: 'script',
      scriptText: '[00:08] Quick short clip.',
      duration: 'auto',
    });
    const longClamped = analyzeEngineInput({
      mode: 'script',
      scriptText: '[04:00] Very long documentary narration ending here.',
      duration: 'auto',
    });
    if (shortClamped.targetSeconds !== 20) failures.push(`Expected min clamp 20s, got ${shortClamped.targetSeconds}s`);
    if (longClamped.targetSeconds !== 180) failures.push(`Expected max clamp 180s, got ${longClamped.targetSeconds}s`);

    results.push({
      name: 'FIX 4: Timestamp Stripping & Auto Duration',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'Stripped headers & [00:00]/00:25/00:01:24 -> narrationSeconds=84 -> auto target=84s; [20..180] clamps ok'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 4) Text fit on Bengali long unbroken tokens ("৪৮,০০০ টাকা" & "৪৮হাজার") across 9:16 & 1:1
  {
    const t0 = performance.now();
    const failures: string[] = [];

    for (const aspect of ['9:16', '1:1'] as const) {
      const dims = getDimensionsForAspect(aspect, '1080p');
      const doc: SceneDocument = {
        meta: {
          title: 'Bengali Long Token Fit',
          aspect,
          width: dims.width,
          height: dims.height,
          fps: 30,
          totalDuration: 4,
          language: 'bn',
          palette: ['#0B0B10', '#F5C451', '#38BDF8', '#F8FAFC'],
          fontFamily: 'Hind Siliguri',
        },
        scenes: [
          {
            id: 'bn_fit_scene',
            duration: 4,
            narration: 'Bengali text fit test',
            background: { type: 'gradient', colors: ['#0B0B10', '#111827', '#1E293B'], angle: 135 },
            transitionOut: { type: 'none', duration: 0 },
            layers: [
              {
                id: 'plain_bn_48k',
                type: 'text',
                text: '৪৮,০০০ টাকা আয় করুন এখনই',
                x: 0.5,
                y: 0.3,
                maxWidth: 0.96, // intentionally wider than 0.88 cap to test ceiling clamping
                fontSize: 130,
                fontWeight: '800',
                color: '#F8FAFC',
                align: 'center',
                anchor: 'center',
                start: 0,
                end: 4,
                animations: [],
              },
              {
                id: 'plain_bn_unbroken',
                type: 'text',
                text: '৪৮হাজার',
                x: 0.5,
                y: 0.5,
                maxWidth: 0.42,
                fontSize: 165,
                fontWeight: '900',
                color: '#F5C451',
                align: 'center',
                anchor: 'center',
                start: 0,
                end: 4,
                animations: [],
              },
              {
                id: 'styled_bn_unbroken',
                type: 'text',
                text: 'মোট ৪৮হাজার টাকা',
                runs: parseHighlightRuns('মোট **৪৮হাজার** টাকা', '#F8FAFC', '#F5C451', '#0B0B10', false).runs,
                x: 0.5,
                y: 0.72,
                maxWidth: 0.92,
                fontSize: 132,
                fontWeight: '800',
                color: '#F8FAFC',
                align: 'center',
                anchor: 'center',
                start: 0,
                end: 4,
                animations: [],
              },
            ],
          },
        ],
      };

      const drawLog: MockDrawRecord[] = [];
      const mockCtx = createMockNodeCanvasContext(dims.width, dims.height, { drawLog });
      const boxes: TextBoxReport[] = [];
      renderFrame(mockCtx, doc, 1.0, dims.width, dims.height, {
        cache: createRendererCache(),
        onTextBox: (b) => boxes.push(b),
      });

      if (boxes.length !== 3) {
        failures.push(`${aspect}: expected 3 text boxes, got ${boxes.length}`);
      }
      for (const b of boxes) {
        if (b.w > dims.width * 0.88 + 0.5) {
          failures.push(`${aspect} ${b.layerId}: box.w=${b.w.toFixed(1)} > 0.88*${dims.width} (${(dims.width * 0.88).toFixed(1)})`);
        }
        if (b.x < -0.5 || b.x + b.w > dims.width + 0.5) {
          failures.push(`${aspect} ${b.layerId}: clipped [${b.x.toFixed(1)}..${(b.x + b.w).toFixed(1)}] outside [0..${dims.width}]`);
        }
      }
      const unbrokenDrawCount = drawLog.filter((d) => d.kind === 'fillText' && d.text?.includes('৪৮হাজার')).length;
      if (unbrokenDrawCount < 2) {
        failures.push(`${aspect}: expected unbroken token "৪৮হাজার" to stay intact via font shrink, drawCount=${unbrokenDrawCount}`);
      }
    }

    results.push({
      name: 'FIX 4: Text Fit on Bengali Long Tokens',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? '9:16 & 1:1 plain + styled "৪৮,০০০ টাকা" & "৪৮হাজার" shrunk smoothly, <= 0.88W, 0 clipping'
          : failures.slice(0, 4).join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 5) Highlight pill alignment (<= 2px under proportional + kerning measureText & letterSpacing)
  {
    const t0 = performance.now();
    const failures: string[] = [];
    const samples = [
      { id: 'p_center', align: 'center' as const, ls: 0, markup: 'আপনার **৪৮,০০০ টাকা** আয় বাড়ান' },
      { id: 'p_left', align: 'left' as const, ls: 2, markup: 'প্রথমত **ক্যামেরা সেটআপ** ঠিক করুন এখন' },
      { id: 'p_multi', align: 'center' as const, ls: 1.5, markup: '**দ্রুত কাজ** এবং **সঠিক কৌশল** শিখুন' },
      { id: 'p_right', align: 'right' as const, ls: 0, markup: 'মাত্র **৫ মিনিটে** শুরু করুন' },
    ];

    let verifiedPills = 0;
    for (const sample of samples) {
      const drawLog: MockDrawRecord[] = [];
      const mockCtx = createMockNodeCanvasContext(1080, 1080, { drawLog });
      const pills: StyledPillReport[] = [];
      const doc: SceneDocument = {
        meta: {
          title: 'Pill Align Test',
          aspect: '1:1',
          width: 1080,
          height: 1080,
          fps: 30,
          totalDuration: 4,
          language: 'bn',
          palette: ['#0B0B10', '#F5C451', '#38BDF8', '#F8FAFC'],
          fontFamily: 'Hind Siliguri',
        },
        scenes: [
          {
            id: 'pill_scene',
            duration: 4,
            narration: 'Pill alignment test',
            background: { type: 'gradient', colors: ['#0B0B10', '#111827', '#1E293B'], angle: 135 },
            transitionOut: { type: 'none', duration: 0 },
            layers: [
              {
                id: sample.id,
                type: 'text',
                text: sample.markup.replace(/\*\*/g, ''),
                runs: parseHighlightRuns(sample.markup, '#F8FAFC', '#F5C451', '#0B0B10', false).runs,
                x: 0.5,
                y: 0.5,
                maxWidth: 0.84,
                fontSize: 72,
                fontWeight: '700',
                letterSpacing: sample.ls,
                color: '#F8FAFC',
                align: sample.align,
                anchor: 'center',
                start: 0,
                end: 4,
                animations: [],
              },
            ],
          },
        ],
      };

      renderFrame(mockCtx, doc, 1.5, 1080, 1080, {
        cache: createRendererCache(),
        onStyledPill: (info) => pills.push(info),
      });

      if (pills.length === 0) {
        failures.push(`${sample.id}: no highlight pills emitted`);
        continue;
      }

      for (const pill of pills) {
        verifiedPills += 1;
        const leftPad = pill.glyphX - pill.pillX;
        const rightPad = pill.pillX + pill.pillW - (pill.glyphX + pill.glyphW);
        if (Math.abs(leftPad - rightPad) > 2.0) {
          failures.push(`${sample.id} ("${pill.text}"): asymmetric pill padding left=${leftPad.toFixed(2)} right=${rightPad.toFixed(2)}`);
        }
        const matchingTextDraw = drawLog.find(
          (d) => d.kind === 'fillText' && d.text === pill.text && Math.abs(d.x - pill.glyphX) <= 2.0
        );
        const matchingPillDraw = drawLog.find(
          (d) => d.kind === 'fillPath' && Math.abs(d.x - pill.pillX) <= 2.0 && Math.abs(d.w - pill.pillW) <= 2.0
        );
        if (!matchingTextDraw || !matchingPillDraw) {
          failures.push(`${sample.id} ("${pill.text}"): rendered draw coordinates drifted >2px from pill report`);
        }
      }
    }

    results.push({
      name: 'FIX 4: Highlight Pill Alignment (<=2px)',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `${verifiedPills} Bengali pills verified under proportional kerning & letterSpacing (<= 2px drift)`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 6) Duplicate-item, headline-echo & ellipsis ban guard
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const dupShot: BlueprintShot = {
      k: 'checklist',
      say: 'ফ্রিল্যান্সিং শুরু করার জন্য সঠিক একটি দক্ষতা বেছে নিন।',
      tree: {
        n: 'stack',
        c: [
          { n: 'title', p: { text: 'ফ্রিল্যান্সিং শুরু করার উপায়' } },
          {
            n: 'checklist',
            p: {
              items: [
                'ফ্রিল্যান্সিং শুরু করার উপায়', // headline echo
                'মূল পয়েন্ট', // BN placeholder
                'একটি দক্ষতা বেছে নিন',
                'একটি দক্ষতা বেছে নিন', // duplicate
              ],
            },
          },
        ],
      },
    };
    const dedupRes = dedupeShotListsAndConvertSparse(
      dupShot,
      'bn',
      'ফ্রিল্যান্সিং শুরু করার জন্য একটি দক্ষতা বেছে নিন।'
    );
    if (!dedupRes.deduped || !dedupRes.convertedToStatement || dedupRes.shot.k !== 'statement') {
      failures.push(`Expected <2 unique items to convert to statement, got k=${dedupRes.shot.k}, converted=${dedupRes.convertedToStatement}`);
    }

    const zeroEllipsisChecks = [
      truncateWordsCleanly('একটি সুন্দর উদাহরণ যা অনেক লম্বা হতে পারে এখনই', 4),
      shortenTextForLevel('Very long descriptive English phrase to shorten cleanly', 2),
      getLabels('en').typeHere,
      getLabels('en').uploading,
      getLabels('bn').typeHere,
      getLabels('bn').uploading,
    ];
    for (const s of zeroEllipsisChecks) {
      if (s.includes('...') || s.includes('…')) {
        failures.push(`Ellipsis leaked in output/label: "${s}"`);
      }
    }

    const compiledSample = await compileAndPolishBlueprint({
      blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
      aspect: '9:16',
      resolution: '720p',
      targetSeconds: 56,
    });
    for (const sc of compiledSample.sceneDoc.scenes) {
      for (const l of sc.layers) {
        if (l.type === 'text' && l.text && (l.text.includes('...') || l.text.includes('…'))) {
          failures.push(`Sample text layer ${l.id} emitted ellipsis: "${l.text}"`);
        }
      }
    }

    results.push({
      name: 'FIX 4: Duplicate-Item & Ellipsis Ban Guard',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? 'Headline echoes, placeholders & duplicates removed -> <2 items converted to statement; 0 ellipses'
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 7) Icon policy ('camera' EN/BN match, low-confidence null, no 'sparkles', no repeat in 4-shot window)
  {
    const t0 = performance.now();
    const failures: string[] = [];

    const camEn = pickIcon('Set up your camera lens lighting properly', { lang: 'en' });
    const camBn = pickIcon('ভালো ক্যামেরা দিয়ে ভিডিও শুট করুন', { lang: 'bn' });
    if (camEn.name !== 'camera' || camEn.confidence < 0.6) {
      failures.push(`EN camera pick mismatch: ${JSON.stringify(camEn)}`);
    }
    if (camBn.name !== 'camera' || camBn.confidence < 0.6) {
      failures.push(`BN camera pick mismatch: ${JSON.stringify(camBn)}`);
    }

    const vague = pickIcon('an abstract thought sits quietly here', { lang: 'en' });
    if (vague.name !== null || vague.confidence >= 0.6) {
      failures.push(`Vague phrase returned forced icon instead of null: ${JSON.stringify(vague)}`);
    }

    const repeatShots: BlueprintShot[] = Array.from({ length: 8 }, (_, idx) => ({
      k: idx === 0 ? 'hook' : idx === 7 ? 'cta' : 'statement',
      say: `Grow your money and revenue chart higher step ${idx + 1}.`,
      tree: {
        n: 'stack',
        c: [
          { n: 'icon', p: { name: 'coin', role: 'hero', hero: true } },
          { n: 'title', p: { text: `Grow money revenue #${idx + 1}` } },
        ],
      },
    }));
    const edited = editBlueprintShots({
      shots: repeatShots,
      targetSeconds: 32,
      look: resolveLook('midnight'),
      aspect: '9:16',
      width: 720,
      height: 1280,
      language: 'en',
      usedComponents: {},
    });
    const iconPerShot = edited.scenes.map((sc) => {
      const ico = sc.layers.find((l) => l.type === 'icon');
      return ico?.name ?? null;
    });
    for (let i = 0; i < iconPerShot.length; i++) {
      if (iconPerShot[i] === 'sparkles') {
        failures.push(`Shot ${i + 1} used banned sparkles default`);
      }
      if (!iconPerShot[i]) continue;
      for (let prev = Math.max(0, i - 3); prev < i; prev++) {
        if (iconPerShot[prev] === iconPerShot[i]) {
          failures.push(`Repeated icon "${iconPerShot[i]}" within 4-shot window at shots ${prev + 1} & ${i + 1}`);
        }
      }
    }

    results.push({
      name: 'FIX 4: Icon Confidence & 4-Shot Non-Repeat Policy',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `camera matched EN/BN, vague->null (<0.6), 0 sparkles, 8-shot window=[${iconPerShot.map((x) => x || 'none').join(',')}]`
          : failures.join(' | '),
      timeMs: Math.round(performance.now() - t0),
    });
  }

  // 8) Fact coverage & Bengali digits normalization
  {
    const t0 = performance.now();
    const failures: string[] = [];

    if (normalizeDigitsToLatin('৪৮,০০০ টাকা ও ২৫%') !== '48000 টাকা ও 25%') {
      failures.push(`normalizeDigitsToLatin mismatch: "${normalizeDigitsToLatin('৪৮,০০০ টাকা ও ২৫%')}"`);
    }

    const src = 'প্রতি মাসে ৪৮,০০০ টাকা আয় এবং ২৫% সঞ্চয় করতে Canva ও YouTube ব্যবহার করুন';
    const facts = extractSourceFacts(src);
    if (!facts.numbers.includes('48000') || !facts.numbers.includes('25')) {
      failures.push(`extractSourceFacts missed numbers: [${facts.numbers.join(',')}]`);
    }
    if (!facts.names.includes('Canva') || !facts.names.includes('YouTube')) {
      failures.push(`extractSourceFacts missed names: [${facts.names.join(',')}]`);
    }

    const fullCov = evaluateFactCoverage(src, [
      {
        k: 'stat',
        say: 'মাসে ৪৮,০০০ টাকা আয় ও ২৫% সঞ্চয় সম্ভব।',
        tree: { n: 'number', p: { value: 48000, label: 'মাসিক আয় ২৫%' } },
      },
      {
        k: 'statement',
        say: 'Canva এবং YouTube ব্যবহার করুন।',
        tree: { n: 'title', p: { text: 'Canva ও YouTube গাইড' } },
      },
    ]);
    if (fullCov.factsCoveredPct !== 100 || fullCov.missingNumbers.length > 0) {
      failures.push(`Expected 100% coverage, got ${fullCov.factsCoveredPct}% (missing=[${fullCov.missingNumbers.join(',')}])`);
    }

    const partialCov = evaluateFactCoverage(src, [
      {
        k: 'statement',
        say: '২৫% সঞ্চয় করুন।',
        tree: { n: 'title', p: { text: 'Canva দিয়ে কাজ শুরু করুন' } },
      },
    ]);
    if (!partialCov.missingNumbers.includes('48000') || partialCov.factsCoveredPct >= 100 || partialCov.missingNumberRatio < 0.5) {
      failures.push(`Partial coverage mismatch: pct=${partialCov.factsCoveredPct}, ratio=${partialCov.missingNumberRatio}`);
    }

    results.push({
      name: 'FIX 4: Fact Coverage & Bengali Digit Normalization',
      passed: failures.length === 0,
      detail:
        failures.length === 0
          ? `৪৮,০০০->48000 & ২৫%->25 normalized; full=${fullCov.factsCoveredPct}%, partial=${partialCov.factsCoveredPct}%`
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
  v2Suites.push(...(await runFix3aOfflineSuites()));
  v2Suites.push(...(await runArt3bOfflineSuites()));
  v2Suites.push(...(await runFix4OfflineSuites()));

  return {
    allPassed: aspects.every((a) => a.passed) && v2Suites.every((s) => s.passed),
    totalTimeMs: Math.round(performance.now() - tStart),
    aspects,
    v2Suites,
  };
}
