import test from 'node:test';
import assert from 'node:assert/strict';
import { getBlockingPlanErrors, lintPlan, normalizePlan } from '../lib/engine/plan/index.ts';

function makePlan(overrides = {}) {
  return normalizePlan({
    v: 1,
    language: 'en',
    title: 'Clean Plan',
    logline: 'A focused vertical video.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'calm',
    style: {
      look: 'Soft daylight over minimal studio props.',
      palette: ['#111827', '#f59e0b'],
      pacing: 'medium',
    },
    beats: [
      {
        id: 'b1',
        title: 'Hook',
        seconds: 3,
        narration: 'Look closely at this drop.',
        visuals: 'Macro shot of a water drop landing on a leaf.',
      },
      {
        id: 'b2',
        title: 'Build',
        seconds: 5.5,
        narration: 'Surface tension holds the whole sphere together cleanly.',
        visuals: 'Slow side pan across the glowing droplet edge.',
      },
      {
        id: 'b3',
        title: 'Payoff',
        seconds: 6.5,
        narration: 'Then sunlight splits the entire frame into quiet color.',
        visuals: 'Warm refraction sweeps across the soft background wall.',
      },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
    ...overrides,
  }).plan;
}

test('lintPlan flags on-screen-text phrases in look, visuals, and camera', () => {
  const plan = makePlan({
    style: {
      look: 'Clean studio with floating text around the product.',
      palette: ['#111827'],
      pacing: 'medium',
    },
    beats: [
      {
        id: 'b1',
        title: 'Hook',
        seconds: 3,
        narration: 'Watch this.',
        visuals: 'Show a bold title card on screen.',
      },
      {
        id: 'b2',
        title: 'End',
        seconds: 5,
        narration: 'Simple.',
        visuals: 'Hold on the object.',
        camera: 'Slow zoom over subtitles',
      },
    ],
  });
  const warnings = lintPlan(plan);
  const textCodes = warnings.filter((w) => w.code === 'on_screen_text');
  assert.equal(textCodes.length, 3);
});

test('lintPlan flags uniform pacing, missing character note, no payoff, and narration mismatch', () => {
  const plan = makePlan({
    needs: { characters: true, voice: 'none' },
    beats: [
      {
        id: 'b1',
        title: 'Start',
        seconds: 5,
        narration: '',
        visuals: 'Short shot',
      },
      {
        id: 'b2',
        title: 'Mid',
        seconds: 5,
        narration: 'Hi.',
        visuals: 'Medium studio pan around the tabletop object.',
      },
      {
        id: 'b3',
        title: 'End',
        seconds: 5,
        narration: '',
        visuals: 'Tiny end',
      },
    ],
  });
  const codes = new Set(lintPlan(plan).map((w) => w.code));
  assert.ok(codes.has('uniform_pacing'));
  assert.ok(codes.has('characters_note_missing'));
  assert.ok(codes.has('no_hook'));
  assert.ok(codes.has('no_payoff'));
  assert.ok(codes.has('narration_mismatch'));
});

test('getBlockingPlanErrors blocks over-cap duration and empty narration when voice != none', () => {
  const base = makePlan();
  const silentWithVoice = {
    ...base,
    needs: { characters: false, voice: 'user' },
    beats: base.beats.map((b) => ({ ...b, narration: '   ' })),
  };
  assert.ok(getBlockingPlanErrors(silentWithVoice).some((e) => e.includes('empty narration')));

  const overCap = {
    ...base,
    beats: base.beats.map((b) => ({ ...b, seconds: 25 })),
  };
  assert.ok(getBlockingPlanErrors(overCap).some((e) => e.includes('exceeds')));

  const silentOk = {
    ...silentWithVoice,
    needs: { characters: false, voice: 'none' },
  };
  assert.deepEqual(getBlockingPlanErrors(silentOk), []);
});
