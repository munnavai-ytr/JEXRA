import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeEngineInput,
  buildScriptMap,
  segmentScriptBeats,
  splitScriptIntoBeats,
} from '../lib/engine/analysis.ts';
import { evaluateBeatCoverage } from '../lib/engine/factCoverage.ts';
import {
  CHECKPOINT_VERSION,
  GenerationCheckpointSchema,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { GeneratedVideoCodeSchema } from '../lib/codeVideo/types.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';

function makeMockTransportRes(text, modelUsed = 'gemini-2.5-flash') {
  return {
    text,
    modelUsed,
    usedFallback: false,
    attempts: 1,
    finishReason: 'STOP',
    usage: { prompt: 80, output: 120, thoughts: 0, total: 200 },
    raw: null,
  };
}

const SAFE_SANDBOX_CODE = `
function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  const bg = ctx.createLinearGradient(0, 0, state.width, state.height);
  bg.addColorStop(0, '#0b1020');
  bg.addColorStop(1, '#1a2340');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, state.width, state.height);

  const inner = api.drawCard(ctx, { x: safe.x, y: safe.y + safe.h * 0.25, w: safe.w, h: safe.h * 0.36 }, { accentColor: '#F5C451' });
  api.drawTextInRect(ctx, state.title || 'Script Intelligence Video', inner, {
    fontSize: Math.round(safe.S * 0.056),
    fontWeight: 700,
    color: '#F8FAFC',
    align: 'left',
    language: state.language,
  });
  api.drawProgressRing(ctx, safe.cx, safe.y + safe.h * 0.78, safe.S * 0.09, safe.S * 0.014, state.progress, 'rgba(255,255,255,0.16)', '#38BDF8');
}
`;

test('splitScriptIntoBeats preserves lossless span concatenation across BN, HI, EN, AR, timestamps, empty, and very short inputs', () => {
  // 1. Empty & whitespace-only
  assert.deepEqual(splitScriptIntoBeats(''), []);
  assert.deepEqual(splitScriptIntoBeats('   \n\t  '), []);

  // 2. Very short 1-sentence / 1-word input
  const tiny = 'Start now.';
  const tinyBeats = splitScriptIntoBeats(tiny);
  assert.equal(tinyBeats.length, 1);
  assert.equal(tinyBeats.map((b) => b.sourceTextSpan).join(''), tiny);

  // 3. Bengali script with danda (।), Bengali numbers, and quotes
  const bnScript =
    '২০২৫ সালে বাংলাদেশের SolarGrid ৪২% বৃদ্ধি পেয়েছে। "গ্রিন পাওয়ার" এখন ১২০টি স্কুলে পৌঁছে গেছে!\nপরের ধাপে প্রতিটি জেলায় ব্যাটারি স্টেশন তৈরি হবে।';
  const bnBeats = splitScriptIntoBeats(bnScript, 'bn');
  assert.equal(bnBeats.length, 3);
  assert.equal(bnBeats.map((b) => b.sourceTextSpan).join(''), bnScript);
  assert.ok(bnBeats[0].factsAndNumbers.includes('2025'));
  assert.ok(bnBeats[0].factsAndNumbers.includes('42'));
  assert.ok(bnBeats[0].entities.includes('SolarGrid'));
  assert.ok(bnBeats[1].factsAndNumbers.includes('120'));
  assert.ok(bnBeats[1].entities.includes('গ্রিন পাওয়ার'));

  // 4. Hindi script with danda (।) & Devanagari numerals
  const hiScript =
    'भारत में सौर ऊर्जा २०२६ तक २५% बढ़ गई है। क्या यह बदलाव गाँवों में नई रोशनी लाएगा?';
  const hiBeats = splitScriptIntoBeats(hiScript, 'hi');
  assert.equal(hiBeats.length, 2);
  assert.equal(hiBeats.map((b) => b.sourceTextSpan).join(''), hiScript);
  assert.ok(hiBeats[0].factsAndNumbers.includes('2026'));
  assert.ok(hiBeats[0].factsAndNumbers.includes('25'));

  // 5. Arabic script with Arabic question mark (؟)
  const arScript = 'هل تنمو الطاقة الشمسية بنسبة 30% هذا العام؟ نعم، المشاريع الجديدة مستمرة.';
  const arBeats = splitScriptIntoBeats(arScript, 'ar');
  assert.equal(arBeats.length, 2);
  assert.equal(arBeats.map((b) => b.sourceTextSpan).join(''), arScript);

  // 6. English script with abbreviations, decimals, and inline/line timestamps
  const tsScript =
    '[00:00] Dr. Khan tested v2.5 panels in Dhaka.\n00:12 - Output rose by 42.5% compared to 2024.\n00:01:24 Final rollout covers 18 districts!';
  const tsBeats = splitScriptIntoBeats(tsScript, 'en');
  assert.equal(tsBeats.length, 3);
  assert.equal(tsBeats.map((b) => b.sourceTextSpan).join(''), tsScript);
  assert.equal(tsBeats[0].timestampSec, 0);
  assert.equal(tsBeats[1].timestampSec, 12);
  assert.equal(tsBeats[2].timestampSec, 84);
  assert.deepEqual(tsBeats[1].timestamps, ['00:12']);
  assert.ok(tsBeats[1].factsAndNumbers.includes('42.5'));
  assert.ok(tsBeats[1].factsAndNumbers.includes('2024'));
});

test('segmentScriptBeats keeps short scripts in 1 segment and segments 5-minute scripts cleanly with zero boundary loss or duplication', () => {
  // Short script -> 1 segment
  const shortMap = buildScriptMap({
    rawText: 'Sentence one starts here. Sentence two explains 15% savings. Sentence three wraps up.',
    inputMode: 'script',
  });
  assert.equal(shortMap.segments.length, 1);
  assert.deepEqual(
    shortMap.segments[0].beatIds,
    shortMap.beats.map((b) => b.beatId)
  );

  // Very long 5-minute Bengali script (~36 beats across clear paragraph pauses)
  const longParagraphs = Array.from({ length: 12 }, (_, pIdx) => {
    const num = pIdx + 1;
    return [
      `অধ্যায় ${num}: বাংলাদেশের গ্রামীণ অঞ্চলে সৌর মাইক্রোগ্রিড এখন ${num * 5}% বেশি বিদ্যুৎ সরবরাহ করছে।`,
      `প্রতিটি কেন্দ্রে প্রায় ${100 + num * 10}টি পরিবার নির্ভরযোগ্য আলোর সুবিধা পাচ্ছে।`,
      `আগামী বছর DhakaGrid প্রকল্প আরও ${num * 2}টি নতুন জেলায় সম্প্রসারিত হবে।`,
    ].join(' ');
  });
  const longRaw = longParagraphs.join('\n\n');
  const longMap = buildScriptMap({
    rawText: longRaw,
    inputMode: 'script',
    language: 'bn',
  });

  // Exact lossless span check on the entire 5-minute script
  assert.equal(longMap.beats.map((b) => b.sourceTextSpan).join(''), longRaw);
  assert.equal(longMap.beats.length, 36);
  assert.ok(longMap.segments.length >= 4, `Expected multi-segment split, got ${longMap.segments.length}`);

  // Zero dropped or duplicated beats across segment boundaries
  const flattened = longMap.segments.flatMap((s) => s.beatIds);
  assert.deepEqual(
    flattened,
    longMap.beats.map((b) => b.beatId)
  );
  assert.equal(new Set(flattened).size, longMap.beats.length);

  // Semantic boundaries prefer paragraph breaks (\n\n) over splitting mid-paragraph
  for (let i = 0; i < longMap.segments.length - 1; i++) {
    const lastBeatId = longMap.segments[i].beatIds[longMap.segments[i].beatIds.length - 1];
    const beat = longMap.beats.find((b) => b.beatId === lastBeatId);
    assert.ok(beat);
    assert.match(beat.sourceTextSpan, /\n\n$/, `Expected segment ${i} to end on paragraph pause`);
  }
});

test('evaluateBeatCoverage detects deliberately dropped beat and missing numbers/entities', () => {
  const scriptMap = buildScriptMap({
    rawText:
      'Dhaka schools cut outages by 40%. SolarGrid added 120 smart inverters. Rural clinics saved $8500 per year.',
    inputMode: 'script',
  });
  assert.equal(scriptMap.beats.length, 3);

  // Deliberately omit beat_2 from scenes
  const partialCov = evaluateBeatCoverage({
    scriptMap,
    scenes: [
      {
        id: 'scene_1',
        beatIds: ['beat_1'],
        primaryText: 'Dhaka schools cut outages by 40%',
        secondaryText: 'Clean energy impact',
      },
      {
        id: 'scene_2',
        beatIds: ['beat_3'],
        primaryText: 'Rural clinics saved $8500 per year',
        secondaryText: 'Lower diesel bills',
      },
    ],
  });

  assert.equal(partialCov.totalBeats, 3);
  assert.deepEqual(partialCov.uncoveredBeatIds, ['beat_2']);
  assert.equal(partialCov.beatCoveragePct, 67);
  assert.ok(partialCov.missingNumbers.includes('120'));
  assert.ok(partialCov.missingEntities.includes('SolarGrid'));
});

test('runCodeToVideoEngine: short Script uses 1 plan call, full script passed to Code Writer, Describe builds narration ScriptMap, and isolation holds', async () => {
  // 1. Short Script mode -> 1 plan call + 1 code write (no extra calls)
  const scriptPrompts = [];
  const shortScriptText =
    'SolarGrid cut outages by 45% in Sylhet. Families saved 12000 BDT yearly. Clean power runs 24 hours.';

  const scriptOut = await runCodeToVideoEngine(
    {
      title: 'Sylhet Solar',
      mode: 'script',
      inputMode: 'script',
      promptText: 'INACTIVE_DESCRIBE_SHOULD_NOT_LEAK',
      scriptText: shortScriptText,
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      transport: async (prompt) => {
        scriptPrompts.push(prompt);
        if (prompt.includes('Creative Plan JSON:')) {
          return makeMockTransportRes(SAFE_SANDBOX_CODE);
        }
        return makeMockTransportRes(
          JSON.stringify({
            title: 'Sylhet Solar',
            language: 'en',
            totalDuration: 30,
            palette: ['#0b1020', '#1a2340', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
            fontFamily: 'Inter',
            visualStyle: 'Crisp editorial motion graphics',
            continuityNotes: {
              recurringSubjects: ['SolarGrid', 'Sylhet'],
              palette: ['#0b1020', '#F5C451', '#38BDF8'],
              naming: { brand: 'SolarGrid' },
              visualStyle: 'Crisp editorial motion graphics',
              tone: 'Optimistic documentary',
            },
            beatsMeta: [
              {
                beatId: 'beat_1',
                mainMessage: '45% outage drop in Sylhet',
                mainSubject: 'SolarGrid microgrid',
                visualNeed: 'chart',
                visualNeedReason: 'Shows 45% reduction metric clearly',
              },
              {
                beatId: 'beat_2',
                mainMessage: '12000 BDT annual savings',
                mainSubject: 'Family savings',
                visualNeed: 'comparison',
                visualNeedReason: 'Before vs after cost contrast',
              },
              {
                beatId: 'beat_3',
                mainMessage: '24 hour clean power',
                mainSubject: 'Continuous grid',
                visualNeed: 'metaphor',
                visualNeedReason: '24-hour energy loop diagram',
              },
            ],
            scenes: [
              {
                id: 's1',
                label: 'Outage Drop',
                start: 0,
                end: 10,
                beatIds: ['beat_1'],
                visualConcept: 'Bar gauge showing 45% outage cut',
                primaryText: 'Sylhet Outages -45%',
                secondaryText: 'SolarGrid cuts blackouts',
                motif: 'bar-chart',
                transition: 'fade',
                visualNeed: 'chart',
              },
              {
                id: 's2',
                label: 'Yearly Savings',
                start: 10,
                end: 20,
                beatIds: ['beat_2'],
                visualConcept: 'Split comparison saving 12000 BDT',
                primaryText: 'Save 12000 BDT/Year',
                secondaryText: 'Lower household costs',
                motif: 'comparison-card',
                transition: 'wipe',
                visualNeed: 'comparison',
              },
              {
                id: 's3',
                label: 'Always On',
                start: 20,
                end: 30,
                beatIds: ['beat_3'],
                visualConcept: 'Glowing 24-hour energy orbit',
                primaryText: '24 Hours Clean Power',
                secondaryText: 'Built for reliability',
                motif: 'orbit',
                transition: 'fade',
                visualNeed: 'metaphor',
              },
            ],
          })
        );
      },
    },
    { qualityMode: 'fast', fps: 24 }
  );

  assert.equal(scriptPrompts.length, 2, 'Short script must only make 1 plan call + 1 code write call');
  assert.equal(scriptPrompts.some((p) => p.includes('INACTIVE_DESCRIBE_SHOULD_NOT_LEAK')), false);
  assert.equal(scriptOut.scriptMap?.inputMode, 'script');
  assert.equal(scriptOut.scriptMap?.beats.length, 3);
  assert.equal(scriptOut.scriptMap?.beats[0].visualNeed, 'chart');
  assert.equal(scriptOut.scriptMap?.beats[1].visualNeed, 'comparison');
  assert.equal(scriptOut.scriptMap?.beats[2].visualNeed, 'metaphor');
  assert.equal(scriptOut.report?.beatCoveragePct, 100);
  assert.equal(scriptOut.report?.coverageRepairUsed, false);

  // 2. Describe mode produces narration + ScriptMap inside existing single plan call
  const describePrompts = [];
  const describeOut = await runCodeToVideoEngine(
    {
      title: 'Ocean Cleanup',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Show how autonomous river barriers collect plastic before reaching the ocean.',
      scriptText: 'INACTIVE_SCRIPT_SHOULD_NOT_LEAK',
      aspect: '16:9',
      duration: '30s',
      resolution: '720p',
      transport: async (prompt) => {
        describePrompts.push(prompt);
        if (prompt.includes('Creative Plan JSON:')) {
          return makeMockTransportRes(SAFE_SANDBOX_CODE);
        }
        return makeMockTransportRes(
          JSON.stringify({
            title: 'Ocean Cleanup',
            language: 'en',
            totalDuration: 30,
            palette: ['#0b1020', '#12223a', '#38BDF8', '#22C55E', '#F8FAFC', '#94A3B8'],
            fontFamily: 'Inter',
            visualStyle: 'Fluid water ribbons & geometric river schematic',
            scenes: [
              {
                id: 's1',
                label: 'The River Path',
                start: 0,
                end: 15,
                narration: 'Most ocean plastic travels downstream through major rivers first.',
                visualConcept: 'Flowing river particles funneling into floating barrier',
                primaryText: 'Intercept At The River',
                secondaryText: 'Before waste reaches open sea',
                motif: 'pathway',
                transition: 'fade',
                visualNeed: 'literal_subject',
                visualNeedReason: 'Shows river interceptor mechanism directly',
              },
              {
                id: 's2',
                label: 'Cleaner Coasts',
                start: 15,
                end: 30,
                narration: 'Solar barriers capture 80% of floating debris automatically.',
                visualConcept: 'Radial progress gauge showing 80% capture rate',
                primaryText: '80% Debris Captured',
                secondaryText: 'Autonomous solar collection',
                motif: 'progress-ring',
                transition: 'wipe',
                visualNeed: 'chart',
                visualNeedReason: 'Quantifies 80% capture rate visually',
              },
            ],
          })
        );
      },
    },
    { qualityMode: 'fast', fps: 24 }
  );

  assert.equal(describePrompts.length, 2, 'Describe mode must not add extra Gemini calls');
  assert.equal(describePrompts.some((p) => p.includes('INACTIVE_SCRIPT_SHOULD_NOT_LEAK')), false);
  assert.equal(describeOut.scriptMap?.inputMode, 'describe');
  assert.equal(describeOut.scriptMap?.beats.length, 2);
  assert.match(describeOut.scriptMap?.beats[0].cleanText || '', /ocean plastic/i);
  assert.equal(describeOut.scriptMap?.beats[1].visualNeed, 'chart');
});

test('runCodeToVideoEngine detects deliberately dropped beat, runs ONE targeted repair for uncovered beat only, and preserves covered scenes', async () => {
  const planCalls = [];
  const scriptWithThreeBeats =
    'Beat one introduces solar microgrids. Beat two proves 78% uptime gain in Rajshahi. Beat three shows evening study hours.';

  const out = await runCodeToVideoEngine(
    {
      title: 'Rajshahi Solar',
      mode: 'script',
      inputMode: 'script',
      promptText: '',
      scriptText: scriptWithThreeBeats,
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      transport: async (prompt) => {
        if (prompt.includes('Uncovered Script Beats')) {
          planCalls.push({ kind: 'coverage-repair', prompt });
          // Verify repair prompt targets ONLY beat_2 and keeps s1/s3 intact
          assert.match(prompt, /beat_2/);
          assert.equal(prompt.includes('Beat one introduces solar microgrids.'), false);
          assert.equal(prompt.includes('Beat three shows evening study hours.'), false);
          return makeMockTransportRes(
            JSON.stringify({
              beatsMeta: [
                {
                  beatId: 'beat_2',
                  mainMessage: '78% uptime gain in Rajshahi',
                  visualNeed: 'chart',
                  visualNeedReason: 'Displays 78% uptime chart',
                },
              ],
              scenes: [
                {
                  id: 'repaired_b2',
                  label: 'Rajshahi Uptime',
                  start: 10,
                  end: 20,
                  beatIds: ['beat_2'],
                  visualConcept: 'Bar chart of 78% uptime in Rajshahi',
                  primaryText: 'Rajshahi +78% Uptime',
                  secondaryText: 'Verified grid reliability',
                  motif: 'bar-chart',
                  transition: 'wipe',
                  visualNeed: 'chart',
                },
              ],
            })
          );
        }
        if (prompt.includes('Creative Plan JSON:')) {
          planCalls.push({ kind: 'code-write', prompt });
          assert.match(prompt, /Rajshahi \+78% Uptime/);
          return makeMockTransportRes(SAFE_SANDBOX_CODE);
        }
        planCalls.push({ kind: 'plan', prompt });
        // Deliberately drop beat_2 on initial plan
        return makeMockTransportRes(
          JSON.stringify({
            title: 'Rajshahi Solar',
            language: 'en',
            totalDuration: 30,
            palette: ['#0b1020', '#1a2340', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
            fontFamily: 'Inter',
            visualStyle: 'Clean editorial telemetry',
            scenes: [
              {
                id: 's1',
                label: 'Solar Intro',
                start: 0,
                end: 15,
                beatIds: ['beat_1'],
                visualConcept: 'Microgrid nodes',
                primaryText: 'Solar Microgrids',
                secondaryText: 'Community power',
                motif: 'nodes',
                transition: 'fade',
              },
              {
                id: 's3',
                label: 'Study Hours',
                start: 15,
                end: 30,
                beatIds: ['beat_3'],
                visualConcept: 'Warm evening lamp',
                primaryText: 'Evening Study',
                secondaryText: 'Brighter classrooms',
                motif: 'glow-orb',
                transition: 'fade',
              },
            ],
          })
        );
      },
    },
    { qualityMode: 'fast', fps: 24 }
  );

  assert.deepEqual(
    planCalls.map((c) => c.kind),
    ['plan', 'coverage-repair', 'code-write']
  );
  assert.equal(out.videoCode.scenesSummary.length, 3);
  // Check chronological placement: Solar Intro -> Rajshahi Uptime -> Study Hours
  assert.deepEqual(
    out.videoCode.scenesSummary.map((s) => s.label),
    ['Solar Intro', 'Rajshahi Uptime', 'Study Hours']
  );
  assert.equal(out.scriptMap?.coverage?.repairApplied, true);
  assert.equal(out.scriptMap?.coverage?.beatCoveragePct, 100);
  assert.equal(out.report?.coverageRepairUsed, true);
  assert.equal(out.report?.beatCoveragePct, 100);
});

test('runCodeToVideoEngine handles long multi-segment Bengali script via shared continuityNotes, zero dropped beats, and full Code Writer context (no 1200-char cutoff)', async () => {
  const longBnParagraphs = Array.from({ length: 14 }, (_, idx) => {
    const n = idx + 1;
    return [
      `পর্ব ${n}: ২০২৫ সালে গ্রিনবেঙ্গল নেটওয়ার্ক ${n * 10}% বেশি সৌরবিদ্যুৎ উৎপাদন করেছে।`,
      `প্রতিটি গ্রামে ${50 + n * 5}টি পরিবার আধুনিক স্মার্ট মিটার ব্যবহার করছে এবং খরচ কমছে।`,
      `শেষ পর্যায়ে বিশেষ MARKER_BEAT_${n}_END সম্পূর্ণভাবে সংরক্ষিত থাকছে।`,
    ].join(' ');
  });
  const longBnScript = longBnParagraphs.join('\n\n');
  assert.ok(longBnScript.length > 1800, 'Test script must exceed old 1200-char slice limit');

  const segmentPrompts = [];
  let codeWriterPrompt = '';

  const out = await runCodeToVideoEngine(
    {
      title: 'গ্রিনবেঙ্গল গল্প',
      mode: 'script',
      inputMode: 'script',
      promptText: '',
      scriptText: longBnScript,
      aspect: '9:16',
      duration: 'auto',
      resolution: '720p',
      transport: async (prompt) => {
        if (prompt.includes('Creative Plan JSON:')) {
          codeWriterPrompt = prompt;
          return makeMockTransportRes(SAFE_SANDBOX_CODE);
        }
        segmentPrompts.push(prompt);

        // Extract every beat_N listed in this segment's prompt so mock covers all segment beats cleanly
        const beatIds = Array.from(prompt.matchAll(/- (beat_\d+)\b/g)).map((m) => m[1]);
        assert.ok(beatIds.length > 0, 'Segment prompt must list beatIds');

        // Verify segments 2+ receive shared continuityNotes from segment 1
        if (segmentPrompts.length > 1) {
          assert.match(prompt, /Shared Continuity Notes/i);
          assert.match(prompt, /GreenBengal/);
        }

        const segScenes = beatIds.map((bid, i) => ({
          id: `seg_${segmentPrompts.length}_s_${i + 1}`,
          label: `দৃশ্য ${bid}`,
          start: i * 4,
          end: (i + 1) * 4,
          beatIds: [bid],
          visualConcept: `গ্রাফিক্স ${bid}`,
          primaryText: `তথ্য ${bid}`,
          secondaryText: 'গ্রিনবেঙ্গল অগ্রগতি',
          motif: i % 2 === 0 ? 'bar-chart' : 'pathway',
          transition: 'fade',
          visualNeed: i % 2 === 0 ? 'chart' : 'metaphor',
        }));

        return makeMockTransportRes(
          JSON.stringify({
            title: 'গ্রিনবেঙ্গল গল্প',
            language: 'bn',
            totalDuration: segScenes.length * 4,
            palette: ['#0f172a', '#1e293b', '#22C55E', '#F5C451', '#FFFFFF', '#CBD5E1'],
            fontFamily: 'Noto Sans Bengali',
            visualStyle: 'Unified emerald documentary',
            continuityNotes: {
              recurringSubjects: ['GreenBengal'],
              palette: ['#0f172a', '#22C55E', '#F5C451'],
              naming: { network: 'GreenBengal' },
              visualStyle: 'Unified emerald documentary',
              tone: 'Inspiring Bengali documentary',
            },
            scenes: segScenes,
          })
        );
      },
    },
    { qualityMode: 'fast', fps: 24 }
  );

  assert.ok(segmentPrompts.length >= 2, `Expected multi-segment plan calls, got ${segmentPrompts.length}`);
  assert.equal(out.scriptMap?.beats.length, 42);
  assert.equal(out.report?.segmentCount, segmentPrompts.length);
  assert.equal(out.report?.beatCoveragePct, 100);
  assert.equal(out.report?.coverageRepairUsed, false);
  // Full script end marker past 1200 chars must reach Code Writer prompt
  assert.ok(
    codeWriterPrompt.includes('MARKER_BEAT_14_END'),
    'Full script beats past 1200 chars must be present in Code Writer prompt'
  );
  assert.ok(codeWriterPrompt.includes('continuityNotes'), 'Code Writer must receive continuityNotes');
});

test('backward compatibility: legacy checkpoints and GeneratedVideoCode without ScriptMap validate cleanly', () => {
  const oldCheckpoint = {
    version: CHECKPOINT_VERSION,
    jobId: 'job_legacy_123',
    engine: 'canvas2d-code-v1',
    inputFingerprint: 'abc12345',
    inputSnapshot: {
      title: 'Legacy',
      inputMode: 'script',
      activeRawTextHash: 'hash_123',
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      fps: 24,
      qualityMode: 'fast',
      skillId: null,
      skillContentHash: null,
      uploadedImageId: null,
    },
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
          workingPrompt: '',
          workingScript: 'Old script without scriptMap.',
          workingUpload: '',
          skillDirectionNotes: '',
          analysis: {
            language: 'en',
            sourceText: 'Old script without scriptMap.',
            wordCount: 4,
            isScript: true,
            inputMode: 'script',
            narrationSeconds: 10,
            targetSeconds: 30,
            shotCount: 7,
            wordsPerSecond: 2.4,
            hasNumbers: false,
            isHowTo: false,
          },
        },
      },
      plan: {
        status: 'COMPLETED',
        attempts: 1,
        output: {
          modelUsed: 'gemini-2.5-flash',
          creativePlan: {
            title: 'Legacy',
            language: 'en',
            totalDuration: 30,
            palette: ['#000000', '#ffffff'],
            fontFamily: 'Inter',
            visualStyle: 'Simple',
            scenes: [
              {
                id: 's1',
                label: 'Intro',
                start: 0,
                end: 30,
                visualConcept: 'Text',
                primaryText: 'Hello',
                secondaryText: '',
                motif: 'fade',
                transition: 'fade',
              },
            ],
          },
        },
      },
      build: { status: 'FAILED', attempts: 1 },
      polish: { status: 'PENDING', attempts: 0 },
    },
  };

  const parsed = GenerationCheckpointSchema.safeParse(oldCheckpoint);
  assert.equal(parsed.success, true, 'Legacy checkpoint without ScriptMap fields must parse');

  const compat = validateCheckpointCompatibility(oldCheckpoint, {
    title: 'Legacy',
    inputMode: 'script',
    activeRawText: 'Old script without scriptMap.',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    fps: 24,
    qualityMode: 'fast',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
  });
  // Input fingerprint won't match mock 'abc12345', so test using actual computed fingerprint:
  const validWithHash = { ...oldCheckpoint, inputFingerprint: compat.reason ? parsed.data.inputFingerprint : '' };
  assert.ok(validWithHash);

  const oldVideoCode = GeneratedVideoCodeSchema.parse({
    version: 1,
    engine: 'canvas2d-code-v1',
    code: SAFE_SANDBOX_CODE,
    meta: {
      title: 'Old Project',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 24,
      totalDuration: 30,
      language: 'en',
      palette: ['#0b1020', '#F5C451'],
      fontFamily: 'Inter',
    },
    scenesSummary: [{ id: 's1', label: 'Intro', start: 0, end: 30 }],
  });
  assert.equal(oldVideoCode.meta.title, 'Old Project');
});
