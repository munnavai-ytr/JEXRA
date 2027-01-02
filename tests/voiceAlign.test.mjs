import test from 'node:test';
import assert from 'node:assert/strict';
import { alignNarration } from '../lib/engine/index.ts';

test('3 beats snap to natural pauses within ±0.15 s', () => {
  const segments = [
    { t0: 0.2, t1: 3.1 },
    { t0: 3.7, t1: 6.5 },
    { t0: 7.1, t1: 10.0 },
  ];
  const pauses = [
    { t0: 3.1, t1: 3.7, dur: 0.6 },
    { t0: 6.5, t1: 7.1, dur: 0.6 },
  ];
  const beats = [
    { id: 'b1', narration: 'Welcome to this quick three part visual story.' },
    { id: 'b2', narration: 'Now watch the shapes rotate around the center.' },
    { id: 'b3', narration: 'And finally everything settles into calm harmony.' },
  ];

  const res = alignNarration({
    beats,
    segments,
    pauses,
    speechStart: 0.2,
    speechEnd: 10.0,
    locale: 'en',
  });

  assert.equal(res.beatSpans.length, 3);
  assert.ok(Math.abs(res.beatSpans[0].t1 - 3.4) <= 0.15, `b1 end=${res.beatSpans[0].t1}`);
  assert.ok(Math.abs(res.beatSpans[1].t0 - 3.4) <= 0.15, `b2 start=${res.beatSpans[1].t0}`);
  assert.ok(Math.abs(res.beatSpans[1].t1 - 6.8) <= 0.15, `b2 end=${res.beatSpans[1].t1}`);
  assert.ok(Math.abs(res.beatSpans[2].t0 - 6.8) <= 0.15, `b3 start=${res.beatSpans[2].t0}`);
  assert.ok(res.confidence >= 0.4, `expected reasonable confidence, got ${res.confidence}`);
});

test('continuous speech with no pauses splits proportionally and monotonically >= 0.5 s', () => {
  const beats = [
    { id: 'b1', narration: 'One two three four.' },
    { id: 'b2', narration: 'Five six seven eight nine ten eleven twelve.' },
    { id: 'b3', narration: 'Done.' },
  ];

  const res = alignNarration({
    beats,
    segments: [{ t0: 0, t1: 9 }],
    pauses: [],
    speechStart: 0,
    speechEnd: 9,
  });

  assert.equal(res.beatSpans.length, 3);
  for (let i = 0; i < res.beatSpans.length; i += 1) {
    const s = res.beatSpans[i];
    assert.ok(s.t1 - s.t0 >= 0.5, `beat ${s.id} too short: ${s.t1 - s.t0}`);
    if (i > 0) {
      assert.ok(s.t0 >= res.beatSpans[i - 1].t1 - 1e-6);
    }
  }
  const b2Dur = res.beatSpans[1].t1 - res.beatSpans[1].t0;
  const b3Dur = res.beatSpans[2].t1 - res.beatSpans[2].t0;
  assert.ok(b2Dur > b3Dur, 'longer beat should receive more duration');
});

test('Bengali, English, and CJK scripts are preserved byte-for-byte with non-overlapping sorted words', () => {
  const beats = [
    { id: 'b1', narration: 'আজকে আমরা দেখব কীভাবে আলো কাজ করে।' },
    { id: 'b2', narration: 'Bright rays bend softly.' },
    { id: 'b3', narration: '光の波がとても美しい。' },
  ];
  const res = alignNarration({
    beats,
    segments: [
      { t0: 0.1, t1: 3.0 },
      { t0: 3.4, t1: 6.0 },
      { t0: 6.4, t1: 9.0 },
    ],
    pauses: [
      { t0: 3.0, t1: 3.4, dur: 0.4 },
      { t0: 6.0, t1: 6.4, dur: 0.4 },
    ],
    speechStart: 0.1,
    speechEnd: 9.0,
    locale: 'bn',
  });

  const joined = res.words.map((w) => w.text).join('');
  assert.ok(joined.includes('আজকে'), 'Bengali token preserved');
  assert.ok(joined.includes('আলো'), 'Bengali token preserved');
  assert.ok(joined.includes('Bright'), 'English token preserved');
  assert.ok(joined.includes('美しい'), 'CJK token preserved');

  for (let i = 0; i < res.words.length; i += 1) {
    const w = res.words[i];
    assert.ok(w.t1 > w.t0, `word ${w.text} must have positive length`);
    if (i > 0) {
      assert.ok(w.t0 >= res.words[i - 1].t1 - 1e-6, 'words must not overlap');
    }
  }
});

test('more than 400 words are deterministically merged to cap with a note', () => {
  const longText = Array.from({ length: 440 }, (_, i) => `w${i}`).join(' ');
  const beats = [{ id: 'b1', narration: longText }];
  const resA = alignNarration({
    beats,
    segments: [{ t0: 0, t1: 58 }],
    pauses: [],
    speechStart: 0,
    speechEnd: 58,
  });
  const resB = alignNarration({
    beats,
    segments: [{ t0: 0, t1: 58 }],
    pauses: [],
    speechStart: 0,
    speechEnd: 58,
  });

  assert.equal(resA.words.length, 400);
  assert.deepEqual(resA.words, resB.words);
  assert.ok(resA.notes.some((n) => n.toLowerCase().includes('merged')));
});

test('very mismatched duration yields low confidence', () => {
  const beats = [
    { id: 'b1', narration: 'This script has quite a lot of words meant to take a long time when read clearly aloud to an audience.' },
    { id: 'b2', narration: 'It continues explaining every single subtle step in complete detail so that expected duration is very long.' },
  ];
  const res = alignNarration({
    beats,
    segments: [{ t0: 0, t1: 2.0 }],
    pauses: [],
    speechStart: 0,
    speechEnd: 2.0,
  });
  assert.ok(res.confidence < 0.35, `expected low confidence, got ${res.confidence}`);
});
