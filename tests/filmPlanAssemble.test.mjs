import test from 'node:test';
import assert from 'node:assert/strict';

import { assembleSpec } from '../lib/film/plan/assemble.ts';
import { applyShotEdit } from '../lib/film/plan/edit.ts';
import { parseDirectorOutput } from '../lib/film/plan/schema.ts';
import { validateSpec } from '../lib/shortkit/spec/validate.ts';

test('assembleSpec enforces editor timing/lines, separates overlapping starts, caps whips, and varies framing', () => {
  const skeleton = [
    { i: 0, start: 0, end: 2.4, seconds: 2.4, kind: 'dialogue', speakerId: 'c1', sentenceIds: ['s1'], text: 'Hello everyone on the deck!' },
    { i: 1, start: 2.4, end: 4.8, seconds: 2.4, kind: 'narration', sentenceIds: ['s2'], text: 'The wind began to rise quickly.' },
    { i: 2, start: 4.8, end: 7.2, seconds: 2.4, kind: 'dialogue', speakerId: 'c2', sentenceIds: ['s3'], text: 'Look at that ship!' },
    { i: 3, start: 7.2, end: 9.6, seconds: 2.4, kind: 'narration', sentenceIds: ['s4'], text: 'Clouds rolled overhead.' },
    { i: 4, start: 9.6, end: 12.0, seconds: 2.4, kind: 'narration', sentenceIds: ['s5'], text: 'Waves crashed hard.' },
    { i: 5, start: 12.0, end: 14.4, seconds: 2.4, kind: 'narration', sentenceIds: ['s6'], text: 'Everyone held on.' },
  ];
  const cast = [
    { localId: 'a', characterId: 'c1', castId: 'captain' },
    { localId: 'b', characterId: 'c2', castId: 'deckhand' },
  ];

  // Intentionally hostile director output: duplicate start anchors, repeated framing, 5 whips, bad focus, narration, ghost actor act
  const director = {
    starts: { a: 'center', b: 'center' },
    shots: skeleton.map((sh) => ({
      i: sh.i,
      framing: 'medium',
      focus: sh.i === 0 ? 'ghost' : 'b',
      side: 'center',
      height: 'eye',
      move: 'drift',
      transition: 'whip',
      acts: [
        { actor: 'ghost', do: 'wave', at: 0.1, span: 0.5 },
        { actor: 'a', do: 'nod', at: 0.2, span: 0.5 },
      ],
    })),
  };

  const { spec, fixed } = assembleSpec({
    sceneId: 'sc1',
    title: 'Deck Storm',
    seconds: 14.4,
    skeleton,
    cast,
    director,
    setId: 'pirate-deck',
    hour: 'afternoon',
    language: 'en',
  });

  assert.ok(fixed.length > 0);
  assert.equal(spec.seconds, 14.4);
  assert.notEqual(spec.cast[0].start, spec.cast[1].start);

  // Code owns shot durations, shot 0 transition is cut, whips <= 4
  assert.equal(spec.shots[0].transition, 'cut');
  const whips = spec.shots.filter((s) => s.transition === 'whip').length;
  assert.ok(whips <= 4);

  // Dialogue line exists on dialogue shots at at=0.04, absent on narration shots
  assert.deepEqual(spec.shots[0].line, { actor: 'a', text: 'Hello everyone on the deck!', at: 0.04 });
  assert.equal(spec.shots[1].line, undefined);
  assert.deepEqual(spec.shots[2].line, { actor: 'b', text: 'Look at that ship!', at: 0.04 });

  // No consecutive identical framing
  for (let i = 1; i < spec.shots.length; i += 1) {
    assert.notEqual(spec.shots[i].framing, spec.shots[i - 1].framing);
  }

  // Ghost actor acts filtered out
  for (const sh of spec.shots) {
    assert.ok(sh.acts.every((a) => a.actor !== 'ghost'));
  }

  // Voice-synced validation passes with zero errors
  const errors = validateSpec(spec, { voiceSynced: true }).filter((i) => i.severity === 'error');
  assert.deepEqual(errors, []);
});

test('assembleSpec grapheme-slices Bangla dialogue lines safely to <= 80 UTF-16 code units', () => {
  const longBn = 'আমি আজকে সকালে বাজারে গিয়েছিলাম এবং সেখানে অনেক সুন্দর তাজা ফুল ও ফল দেখতে পেলাম সত্যিই অসাধারণ ছিল দিনটি।';
  assert.ok(longBn.length > 80);

  const skeleton = [
    { i: 0, start: 0, end: 2.5, seconds: 2.5, kind: 'dialogue', speakerId: 'c1', sentenceIds: ['s1'], text: longBn },
    { i: 1, start: 2.5, end: 5.0, seconds: 2.5, kind: 'narration', sentenceIds: ['s2'], text: 'পরের মুহূর্তে।' },
    { i: 2, start: 5.0, end: 7.5, seconds: 2.5, kind: 'narration', sentenceIds: ['s3'], text: 'সবাই চুপ রইল।' },
  ];
  const cast = [{ localId: 'a', characterId: 'c1', castId: 'merchant' }];
  const { spec } = assembleSpec({
    sceneId: 'sc1',
    title: 'বাজার',
    seconds: 7.5,
    skeleton,
    cast,
    director: { starts: {}, shots: [] },
    setId: 'town-street',
    hour: 'afternoon',
    language: 'bn',
  });

  assert.ok(spec.shots[0].line);
  assert.ok(spec.shots[0].line.text.length <= 80);
  assert.ok(longBn.startsWith(spec.shots[0].line.text));
});

test('parseDirectorOutput + assembleSpec + applyShotEdit preserve valid props and explainer inserts', () => {
  const raw = JSON.stringify({
    starts: { a: 'barrel', b: 'bow' },
    props: [
      { id: 'bread', prop: 'loaf', at: 'barrel' },
      { id: 'bogus', prop: 'laserSword', at: 'bow' },
    ],
    shots: [
      {
        i: 0,
        framing: 'wide',
        focus: 'a',
        move: 'push',
        acts: [{ actor: 'a', do: 'pickUp', to: 'bread', at: 0.1, span: 0.5 }],
        insert: [{ id: 'label', text: 'Fresh Loaf', on: 'bread', pos: 'top', at: 0.2, span: 0.6 }],
      },
      {
        i: 1,
        framing: 'medium',
        focus: 'a',
        move: 'drift',
        acts: [{ actor: 'a', do: 'holdUp', to: 'bread', at: 0.1, span: 0.6 }],
        insert: [{ id: 'counter', text: 'Loaves', value: { from: 0, to: 5 }, at: 0.1, span: 0.7 }],
      },
      {
        i: 2,
        framing: 'close',
        focus: 'b',
        move: 'pull',
        acts: [{ actor: 'b', do: 'cheer', at: 0.1, span: 0.6 }],
        insert: [{ id: 'stamp', text: 'SOLD!', tone: 'good', at: 0.2, span: 0.5 }],
      },
    ],
  });

  const parsed = parseDirectorOutput(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const skeleton = [
    { i: 0, start: 0, end: 2.2, seconds: 2.2, kind: 'dialogue', speakerId: 'c1', sentenceIds: ['s1'], text: 'Look at this bread!' },
    { i: 1, start: 2.2, end: 4.4, seconds: 2.2, kind: 'narration', sentenceIds: ['s2'], text: 'Sales climbed fast.' },
    { i: 2, start: 4.4, end: 6.6, seconds: 2.2, kind: 'dialogue', speakerId: 'c2', sentenceIds: ['s3'], text: 'Every last one!' },
  ];
  const cast = [
    { localId: 'a', characterId: 'c1', castId: 'merchant' },
    { localId: 'b', characterId: 'c2', castId: 'captain' },
  ];

  const { spec } = assembleSpec({
    sceneId: 'sc1',
    title: 'Bakery Boom',
    seconds: 6.6,
    skeleton,
    cast,
    director: parsed.data,
    setId: 'pirate-deck',
    hour: 'afternoon',
    language: 'en',
  });

  assert.equal(spec.props?.length, 1);
  assert.equal(spec.props?.[0].id, 'bread');
  assert.equal(spec.shots[0].insert?.[0].id, 'label');
  assert.equal(spec.shots[1].insert?.[0].id, 'counter');
  assert.equal(spec.shots[2].insert?.[0].id, 'stamp');

  const errors = validateSpec(spec, { voiceSynced: true }).filter((i) => i.severity === 'error');
  assert.deepEqual(errors, []);

  // Editing camera preserves props and inserts
  const editRes = applyShotEdit(
    {
      sceneId: 'sc1',
      status: 'ready',
      cast,
      skeleton,
      words: [],
      start: 0,
      end: 6.6,
      spec,
    },
    1,
    { move: 'zoomIn', framing: 'close' }
  );
  assert.equal(editRes.ok, true);
  assert.equal(editRes.scenePlan.spec?.props?.length, 1);
  assert.equal(editRes.scenePlan.spec?.shots[1].insert?.[0].id, 'counter');
});
