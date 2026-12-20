import test from 'node:test';
import assert from 'node:assert/strict';

import { compileSpec } from '../lib/shortkit/spec/compile.ts';
import { validateSpec } from '../lib/shortkit/spec/validate.ts';
import { cuesInRange } from '../lib/shortkit/spec/words.ts';

function makeClassicSpec(overrides = {}) {
  return {
    version: 1,
    title: 'Classic Test',
    language: 'en',
    setId: 'town-street',
    hour: 'afternoon',
    seconds: 12,
    cast: [{ id: 'a', castId: 'captain', start: 'center' }],
    shots: [
      { seconds: 2, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'push', transition: 'cut', acts: [] },
      { seconds: 3, framing: 'wide', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      { seconds: 2.5, framing: 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
      { seconds: 2.5, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      { seconds: 2, framing: 'wide', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
    ],
    ...overrides,
  };
}

test('classic validateSpec rejects decimal and <6s seconds with SECONDS_RANGE while voiceSynced allows 4.5..30 with 1 decimal', () => {
  const decimalSpec = makeClassicSpec({
    seconds: 10.5,
    shots: [
      { seconds: 2.5, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'push', transition: 'cut', acts: [] },
      { seconds: 2.5, framing: 'wide', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      { seconds: 2.5, framing: 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
      { seconds: 3.0, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
    ],
  });

  const classicErrs = validateSpec(decimalSpec).filter((i) => i.severity === 'error');
  assert.ok(classicErrs.some((e) => e.code === 'SECONDS_RANGE'));

  const voiceErrs = validateSpec(decimalSpec, { voiceSynced: true }).filter((i) => i.severity === 'error');
  assert.deepEqual(voiceErrs, []);

  const shortVoiceSpec = makeClassicSpec({
    seconds: 4.5,
    shots: [
      { seconds: 1.5, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'push', transition: 'cut', acts: [] },
      { seconds: 1.5, framing: 'wide', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      { seconds: 1.5, framing: 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
    ],
  });
  assert.ok(validateSpec(shortVoiceSpec).some((e) => e.code === 'SECONDS_RANGE'));
  assert.deepEqual(validateSpec(shortVoiceSpec, { voiceSynced: true }).filter((i) => i.severity === 'error'), []);
});

test('voiceSynced skips LINE_TOO_LONG and LONG_FIRST_SHOT, and compileSpec uses supplied voice WordCues', () => {
  const fastLine = 'One two three four five six seven eight nine ten eleven';
  const spec = makeClassicSpec({
    seconds: 6.0,
    shots: [
      {
        seconds: 2.4,
        framing: 'medium',
        focus: 'a',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [],
        line: { actor: 'a', text: fastLine, at: 0.04 },
      },
      { seconds: 1.8, framing: 'wide', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      { seconds: 1.8, framing: 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
    ],
  });

  // Classic rejects fast line
  const classicErrs = validateSpec(spec);
  assert.ok(classicErrs.some((e) => e.code === 'LINE_TOO_LONG'));

  // Voice-synced accepts it
  const voiceErrs = validateSpec(spec, { voiceSynced: true }).filter((i) => i.severity === 'error');
  assert.deepEqual(voiceErrs, []);

  // Compile with explicit voice WordCues
  const voiceWords = [
    { t: 'Hello', f0: 2, f1: 14 },
    { t: 'captain', f0: 14, f1: 30 },
    { t: 'now', f0: 80, f1: 95 },
  ];
  const { story } = compileSpec(spec, { voice: { words: voiceWords } });
  assert.deepEqual(story.words, voiceWords);
  // Talk action in shot 0 (frames 0..72) uses cues whose midpoint falls in [0, 72)
  const talkInShot0 = story.actors[0].actions.filter((a) => a.type === 'talk');
  assert.equal(talkInShot0.length, 1);
  assert.equal(talkInShot0[0].f0, 2);
  assert.equal(talkInShot0[0].f1, 30);

  // cuesInRange boundary test
  assert.deepEqual(cuesInRange(voiceWords, 0, 72).map((w) => w.t), ['Hello', 'captain']);
  assert.deepEqual(cuesInRange(voiceWords, 72, 180).map((w) => w.t), ['now']);
});
