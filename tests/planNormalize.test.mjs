import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateSpeechSeconds,
  isCharTimedLanguage,
  normalizePlan,
  PLAN_LIMITS,
  VideoPlanSchema,
} from '../lib/engine/plan/index.ts';

function sampleRawPlan(overrides = {}) {
  return {
    v: 1,
    language: 'en',
    title: 'Pocket Coffee Maker',
    logline: 'Fresh pour-over coffee anywhere in under a minute.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'crisp, energetic',
    style: {
      look: 'Warm morning sunlight on matte ceramic and dark slate.',
      palette: ['#18181b', '#f59e0b', '#f8fafc'],
      pacing: 'fast',
    },
    beats: [
      {
        id: 'custom-1',
        title: 'Hook',
        seconds: 2.5,
        narration: 'Stop drinking stale office coffee.',
        visuals: 'Close-up of steam rising from a matte black pocket brewer.',
        camera: 'slow push-in',
      },
      {
        id: 'custom-2',
        title: 'Pour',
        seconds: 5,
        narration: 'Just snap it over your mug, add hot water, and wait.',
        visuals: 'Hot water spirals cleanly through ground coffee into glass.',
      },
      {
        id: 'custom-3',
        title: 'Payoff',
        seconds: 7.5,
        narration: 'Rich cafe coffee ready before your train arrives.',
        visuals: 'Hand lifts the clear mug into warm golden sunlight.',
      },
    ],
    needs: {
      characters: false,
      voice: 'tts',
    },
    assumptions: ['Viewer is familiar with pour-over coffee'],
    ...overrides,
  };
}

test('normalizePlan validates cleanly, is deterministic, and is idempotent', () => {
  const first = normalizePlan(sampleRawPlan());
  const second = normalizePlan(sampleRawPlan());
  const idem = normalizePlan(first.plan);

  assert.deepEqual(first.plan, second.plan);
  assert.deepEqual(first.plan, idem.plan);
  assert.deepEqual(
    first.plan.beats.map((b) => b.id),
    ['b1', 'b2', 'b3']
  );
  assert.equal(VideoPlanSchema.safeParse(first.plan).success, true);
});

test('normalizePlan strips HTML, URLs, control chars, and drops unknown keys', () => {
  const dirty = sampleRawPlan({
    extraTopLevel: 'nope',
    title: 'Hello <b>World</b> https://example.com/x\u0007',
    beats: [
      {
        id: 'x',
        title: 'Beat <i>1</i>',
        seconds: 4,
        narration: 'Visit www.evil.test now <script>alert(1)</script>',
        visuals: 'Ceramic cup on wood\u0000 table https://foo.bar',
        secretField: 'drop me',
      },
      {
        id: 'y',
        title: 'Beat 2',
        seconds: 5,
        narration: 'Clean coffee in seconds.',
        visuals: 'Warm morning light across the desk.',
      },
    ],
  });

  const { plan, fixed } = normalizePlan(dirty);
  assert.equal('extraTopLevel' in plan, false);
  assert.equal('secretField' in plan.beats[0], false);
  assert.equal(plan.title.includes('<'), false);
  assert.equal(plan.title.includes('https://'), false);
  assert.equal(plan.beats[0].narration.includes('www.'), false);
  assert.equal(plan.beats[0].narration.includes('<script>'), false);
  assert.equal(plan.beats[0].visuals.includes('https://'), false);
  assert.ok(fixed.length > 0);
});

test('normalizePlan removes empty and duplicate beats and enforces 2-14 beat bounds', () => {
  const dup = sampleRawPlan({
    beats: [
      { id: '1', title: 'Empty', seconds: 3, narration: '   ', visuals: '' },
      { id: '2', title: 'One', seconds: 4, narration: 'Same line', visuals: 'Same shot' },
      { id: '3', title: 'Dup', seconds: 4, narration: 'Same line', visuals: 'Same shot' },
    ],
  });
  const resMin = normalizePlan(dup);
  assert.equal(resMin.plan.beats.length, PLAN_LIMITS.minBeats);

  const many = sampleRawPlan({
    beats: Array.from({ length: 20 }, (_, i) => ({
      id: `m${i}`,
      title: `Step ${i + 1}`,
      seconds: 3,
      narration: `Line number ${i + 1}`,
      visuals: `Distinct visual scene ${i + 1}`,
    })),
  });
  const resMax = normalizePlan(many);
  assert.equal(resMax.plan.beats.length, PLAN_LIMITS.maxBeats);
  assert.ok(resMax.plan.format.durationSec <= PLAN_LIMITS.maxSeconds);
});

test('normalizePlan rescales to 15, 30, and 60s and caps over-60s keeping hook >= 2s', () => {
  for (const target of [15, 30, 60]) {
    const res = normalizePlan(sampleRawPlan(), { durationPref: target });
    assert.ok(Math.abs(res.plan.format.durationSec - target) <= 0.15, `expected ~${target}s`);
  }

  const huge = sampleRawPlan({
    beats: Array.from({ length: 6 }, (_, i) => ({
      id: `h${i}`,
      title: `Part ${i + 1}`,
      seconds: 15,
      narration: `Short narration ${i + 1}.`,
      visuals: `Bright vertical studio scene number ${i + 1}.`,
    })),
  });
  const capped = normalizePlan(huge, { durationPref: 'auto' });
  assert.ok(capped.plan.format.durationSec <= 60);
  assert.ok(capped.plan.beats[0].seconds >= 2);
});

test('normalizePlan warns when narration is longer than its slot', () => {
  const longNarration =
    'This single sentence intentionally contains far more spoken words than could ever comfortably fit inside a very short opening beat of a vertical short form video plan.';
  const res = normalizePlan(
    sampleRawPlan({
      beats: [
        { id: '1', title: 'Hook', seconds: 4, narration: longNarration, visuals: 'Quick zoom on mug.' },
        { id: '2', title: 'Mid', seconds: 4, narration: longNarration, visuals: 'Pouring hot water.' },
        { id: '3', title: 'End', seconds: 4, narration: longNarration, visuals: 'Mug resting on table.' },
      ],
    }),
    { durationPref: 15 }
  );
  assert.ok(res.warnings.some((w) => w.includes('narration is longer than its time')));
});

test('estimateSpeechSeconds supports English and char-timed languages', () => {
  assert.equal(isCharTimedLanguage('en'), false);
  assert.equal(isCharTimedLanguage('bn'), true);
  assert.equal(isCharTimedLanguage('hi'), true);
  assert.equal(isCharTimedLanguage('zh'), true);

  const enSec = estimateSpeechSeconds('One two three four five six seven eight', 'en');
  assert.ok(enSec > 2.5 && enSec < 3.6);

  const bnSec = estimateSpeechSeconds('আজকে আমরা দেখব কীভাবে কফি তৈরি হয়', 'bn');
  assert.ok(bnSec > 2);

  const hiSec = estimateSpeechSeconds('आज हम देखेंगे कॉफी कैसे बनती है', 'hi');
  assert.ok(hiSec > 2);

  const zhSec = estimateSpeechSeconds('今天我们来看看如何冲泡咖啡', 'zh');
  assert.ok(zhSec > 1.5);
});
