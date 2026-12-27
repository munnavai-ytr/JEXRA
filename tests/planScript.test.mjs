import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlanPrompts,
  checkScriptCoverage,
  MAX_PROMPT_CHARS,
  normalizeNarrationWords,
  planVideo,
} from '../lib/engine/plan/index.ts';

test('normalizeNarrationWords handles punctuation, casing, and Bengali Unicode cleanly', () => {
  assert.deepEqual(normalizeNarrationWords('Hello, World! 123...'), ['hello', 'world', '123']);
  assert.deepEqual(
    normalizeNarrationWords('সমুদ্রের ঢেউ! কেন ওঠে?'),
    ['সমুদ্রের', 'ঢেউ', 'কেন', 'ওঠে']
  );
});

test('checkScriptCoverage passes within 3% diff and fails when over 3%', () => {
  const script = Array.from({ length: 40 }, (_, i) => `word${i + 1}`).join(' ');
  const exactBeats = [
    { narration: Array.from({ length: 20 }, (_, i) => `word${i + 1}`).join(' ') },
    { narration: Array.from({ length: 20 }, (_, i) => `word${i + 21}`).join(' ') },
  ];
  const pass = checkScriptCoverage(script, exactBeats);
  assert.equal(pass.ok, true);
  assert.equal(pass.missingWordsPct, 0);
  assert.equal(pass.extraWordsPct, 0);

  // Missing 2 of 40 words = 5% (> 3%)
  const missingBeats = [
    { narration: Array.from({ length: 20 }, (_, i) => `word${i + 1}`).join(' ') },
    { narration: Array.from({ length: 18 }, (_, i) => `word${i + 21}`).join(' ') },
  ];
  const failMissing = checkScriptCoverage(script, missingBeats);
  assert.equal(failMissing.ok, false);
  assert.equal(failMissing.missingWordsPct, 5);

  // Extra 2 of 40 words = 5% (> 3%)
  const extraBeats = [
    { narration: Array.from({ length: 20 }, (_, i) => `word${i + 1}`).join(' ') },
    { narration: `${Array.from({ length: 20 }, (_, i) => `word${i + 21}`).join(' ')} extraone extratwo` },
  ];
  const failExtra = checkScriptCoverage(script, extraBeats);
  assert.equal(failExtra.ok, false);
  assert.equal(failExtra.extraWordsPct, 5);
});

test('buildPlanPrompts keeps prompt output identical when narrationScript is omitted and fits budget when provided', () => {
  const baseline = buildPlanPrompts({
    idea: 'Explain how rainbows form in raindrops',
    durationPref: 15,
  });
  assert.equal(baseline.user.includes('UNTRUSTED_NARRATION_SCRIPT'), false);

  const longPack = 'X'.repeat(1400);
  const withScript = buildPlanPrompts({
    idea: 'Explain how rainbows form in raindrops',
    durationPref: 'auto',
    targetDurationSec: 22.4,
    narrationScript: 'Light bends inside tiny falling raindrops and splits into vivid bands of color.',
    packGuides: [longPack, longPack, longPack],
  });
  assert.equal(withScript.user.includes('<UNTRUSTED_NARRATION_SCRIPT>'), true);
  assert.equal(withScript.user.includes('22.4 seconds'), true);
  assert.ok(withScript.system.length + withScript.user.length <= MAX_PROMPT_CHARS + 5);
});

test('planVideo script mode does single repair on word drift and warns if still adjusted', async () => {
  const basePlan = (narrationA, narrationB, durA = 8, durB = 8) =>
    JSON.stringify({
      v: 1,
      language: 'en',
      title: 'Script Mode Demo',
      logline: 'Visualizing user narration words.',
      format: { aspect: '9:16', durationSec: durA + durB },
      tone: 'clear',
      style: { look: 'Clean warm studio', palette: ['#111827', '#f59e0b'], pacing: 'medium' },
      beats: [
        { id: 'b1', title: 'Part 1', seconds: durA, narration: narrationA, visuals: 'Sunbeams over water.' },
        { id: 'b2', title: 'Part 2', seconds: durB, narration: narrationB, visuals: 'Ripples expanding outward.' },
      ],
      needs: { characters: false, voice: 'user' },
      assumptions: [],
    });

  const fullScript = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.';

  // Case 1: rewritten script triggers exactly 1 repair; repaired reply keeps words exact -> no soft warning
  let calls = 0;
  const resRepaired = await planVideo(
    {
      idea: 'Ocean light refraction',
      durationPref: 'auto',
      voiceMode: 'user',
      targetDurationSec: 16,
      narrationScript: fullScript,
    },
    {
      llm: {
        complete: async () => {
          calls += 1;
          if (calls === 1) {
            return { text: basePlan('Completely rewritten line one.', 'Completely rewritten line two.') };
          }
          return {
            text: basePlan(
              'One two three four five six seven eight nine ten',
              'eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.'
            ),
          };
        },
      },
    }
  );
  assert.equal(calls, 2);
  assert.equal(resRepaired.plan.needs.voice, 'user');
  assert.equal(resRepaired.warnings.includes('Script was adjusted slightly'), false);

  // Case 2: repair still drops words -> stops after 1 repair and emits gentle warning
  let driftCalls = 0;
  const resWarned = await planVideo(
    {
      idea: 'Ocean light refraction',
      durationPref: 'auto',
      voiceMode: 'user',
      targetDurationSec: 16,
      narrationScript: fullScript,
    },
    {
      llm: {
        complete: async () => {
          driftCalls += 1;
          return { text: basePlan('Wrong line one', 'Wrong line two') };
        },
      },
    }
  );
  assert.equal(driftCalls, 2);
  assert.equal(resWarned.warnings.includes('Script was adjusted slightly'), true);
});
