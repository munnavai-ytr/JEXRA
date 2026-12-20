import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSkeleton } from '../lib/film/plan/skeleton.ts';

function makeChars() {
  return [
    { id: 'c1', name: 'Rina', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 3, sceneIds: ['sc1'], origin: 'ai', inScript: true },
    { id: 'c2', name: 'Tariq', role: 'main', summary: '', ageHint: 'adult', lookId: 'detective', lookLocked: false, mentions: 2, sceneIds: ['sc1'], origin: 'ai', inScript: true },
  ];
}

function sentWithWords(id, start, end, text, pauseAfterWordIdx = -1) {
  const toks = text.split(/\s+/);
  const step = (end - start) / toks.length;
  const words = toks.map((t, i) => ({
    text: t,
    start: start + i * step + (i === pauseAfterWordIdx + 1 ? 0.12 : 0),
    end: start + (i + 1) * step - (i === pauseAfterWordIdx ? 0.12 : 0),
  }));
  return { id, text, start, end, words, confidence: 0.9, snapped: true };
}

test('buildSkeleton splits sentences > 4.0 s at word boundaries and enforces exact duration sum', () => {
  const sentences = [
    sentWithWords(
      's1',
      0.5,
      10.5,
      'Rina walked down the quiet street, looking carefully at every closed shop door while the wind blew softly.',
      5
    ),
  ];
  const { shots, words } = buildSkeleton({
    sceneStart: 0,
    sceneEnd: 11.0,
    sentences,
    tags: [{ sentenceId: 's1', characterIds: ['c1'] }],
    characters: makeChars(),
    offsetSec: 0,
  });

  assert.ok(shots.length >= 3 && shots.length <= 7);
  const sumTenths = shots.reduce((s, sh) => s + Math.round(sh.seconds * 10), 0);
  assert.equal(sumTenths, 110);
  for (const sh of shots) {
    assert.ok(sh.seconds >= 1.5 && sh.seconds <= 4.0, `shot dur out of bounds: ${sh.seconds}`);
  }
  assert.equal(shots[0].start, 0);
  assert.equal(shots[shots.length - 1].end, 11.0);

  // Word cues: monotonic, >= 4 frames when space permits, within [0, 330]
  assert.ok(words.length > 0);
  for (let i = 0; i < words.length; i += 1) {
    assert.ok(words[i].f0 >= 0 && words[i].f1 <= 330);
    assert.ok(words[i].f1 > words[i].f0);
    if (i > 0) {
      assert.ok(words[i].f0 >= words[i - 1].f1, 'word cues must not overlap');
    }
  }
});

test('buildSkeleton avoids merging two different dialogue speakers when one sentence is short', () => {
  const sentences = [
    sentWithWords('s1', 0, 3.0, 'Rina says we should leave right now.'),
    sentWithWords('s2', 3.0, 3.8, 'Wait here!'), // short dialogue by c2
    sentWithWords('s3', 3.8, 7.0, 'Rina replies that the tide is rising fast.'),
  ];
  const tags = [
    { sentenceId: 's1', speakerId: 'c1', characterIds: ['c1'] },
    { sentenceId: 's2', speakerId: 'c2', characterIds: ['c2'] },
    { sentenceId: 's3', speakerId: 'c1', characterIds: ['c1'] },
  ];

  const { shots } = buildSkeleton({
    sceneStart: 0,
    sceneEnd: 7.0,
    sentences,
    tags,
    characters: makeChars(),
    offsetSec: 0,
  });

  assert.ok(shots.length >= 3);
  const sumTenths = shots.reduce((s, sh) => s + Math.round(sh.seconds * 10), 0);
  assert.equal(sumTenths, 70);
  for (const sh of shots) {
    assert.ok(sh.seconds >= 1.5 && sh.seconds <= 4.0);
  }
  const speakers = new Set(shots.filter((s) => s.kind === 'dialogue').map((s) => s.speakerId));
  assert.ok(speakers.has('c1'));
  assert.ok(speakers.has('c2'));
});

test('buildSkeleton merges narration/short pieces and caps pause extension at <= 7 frames (0.25 s)', () => {
  const sentences = [
    {
      id: 's1',
      text: 'One two',
      start: 0.0,
      end: 2.0,
      words: [
        { text: 'One', start: 0.0, end: 0.2 }, // huge pause before "two"
        { text: 'two', start: 1.8, end: 1.9 },
      ],
      confidence: 0.9,
      snapped: true,
    },
    sentWithWords('s2', 2.0, 4.5, 'Three four five six seven.'),
  ];

  const { shots, words } = buildSkeleton({
    sceneStart: 0,
    sceneEnd: 4.5,
    sentences,
    tags: [],
    characters: makeChars(),
    offsetSec: 0,
  });

  assert.equal(shots.length, 3);
  const sumTenths = shots.reduce((s, sh) => s + Math.round(sh.seconds * 10), 0);
  assert.equal(sumTenths, 45);

  const oneCue = words.find((w) => w.t === 'One');
  assert.ok(oneCue);
  // raw f1 = 6; max pause extension = 7 frames -> <= 13
  assert.ok(oneCue.f1 <= 13, `pause extension exceeded 7 frames: f1=${oneCue.f1}`);
  assert.ok(oneCue.f1 - oneCue.f0 >= 4);
});

test('buildSkeleton avoids splitting Bangla two-word character names like রহিম চাচা and prefers conjunction cuts', () => {
  const chars = [
    {
      id: 'c1',
      name: 'রহিম চাচা',
      role: 'main',
      summary: '',
      ageHint: 'elder',
      lookId: 'elder',
      lookLocked: false,
      mentions: 2,
      sceneIds: ['sc1'],
      origin: 'ai',
      inScript: true,
    },
  ];
  // Put "রহিম চাচা" straddling the 2.0 s ideal cut in a 3-shot 6.0 s scene right next to conjunction "এবং"
  // 12 words over 6.0 s = 0.5 s/word -> index 3 ("রহিম") ends at 2.0 s, index 4 ("চাচা") starts at 2.0 s!
  const text = 'আজ সকালে এবং রহিম চাচা ধীরে বাজারে গিয়ে সুন্দর বই কিনলেন';
  const sentences = [sentWithWords('s1', 0, 6.0, text)];

  const { shots } = buildSkeleton({
    sceneStart: 0,
    sceneEnd: 6.0,
    sentences,
    tags: [{ sentenceId: 's1', characterIds: ['c1'] }],
    characters: chars,
    offsetSec: 0,
  });

  assert.equal(shots.length, 3);
  // No shot boundary may split "রহিম" from "চাচা"
  for (let i = 0; i < shots.length - 1; i += 1) {
    const leftWords = shots[i].text.trim().split(/\s+/).filter(Boolean);
    const rightWords = shots[i + 1].text.trim().split(/\s+/).filter(Boolean);
    assert.ok(
      !(leftWords[leftWords.length - 1] === 'রহিম' && rightWords[0] === 'চাচা'),
      `Split character name across shots ${i}|${i + 1}: [${leftWords.join(' ')}] | [${rightWords.join(' ')}]`
    );
  }
  // Verify exact duration sum and bounds
  const sumTenths = shots.reduce((s, sh) => s + Math.round(sh.seconds * 10), 0);
  assert.equal(sumTenths, 60);
});

