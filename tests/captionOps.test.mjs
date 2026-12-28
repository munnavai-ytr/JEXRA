import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addCaptionLine,
  applyCaptionOps,
  friendlyCaptionPresetLabel,
  getCaptionPresetChoices,
  groupCaptionLines,
  removeCaptionLine,
  replaceLineText,
  setCaptionMode,
  setStylePreset,
} from '../lib/edit/captionOps.ts';

test('groupCaptionLines splits on >=0.45s gaps, sentence punctuation (incl. danda), and >=7 words', () => {
  const words = [
    { t0: 0, t1: 0.3, text: 'Hello' },
    { t0: 0.32, t1: 0.6, text: 'world.' },
    { t0: 0.7, t1: 0.9, text: 'Next' },
    { t0: 1.5, t1: 1.8, text: 'GapSplit' },
    { t0: 1.82, t1: 2.0, text: 'বাংলা' },
    { t0: 2.02, t1: 2.3, text: 'বাক্য।' },
    { t0: 2.4, t1: 2.6, text: 'one' },
    { t0: 2.62, t1: 2.8, text: 'two' },
    { t0: 2.82, t1: 3.0, text: 'three' },
    { t0: 3.02, t1: 3.2, text: 'four' },
    { t0: 3.22, t1: 3.4, text: 'five' },
    { t0: 3.42, t1: 3.6, text: 'six' },
    { t0: 3.62, t1: 3.8, text: 'seven' },
    { t0: 3.82, t1: 4.0, text: 'eight' },
  ];

  const lines = groupCaptionLines(words);
  assert.deepEqual(
    lines.map((l) => l.text),
    [
      'Hello world.',
      'Next',
      'GapSplit বাংলা বাক্য।',
      'one two three four five six seven',
      'eight',
    ]
  );
  assert.equal(lines[0].startWordIndex, 0);
  assert.equal(lines[0].endWordIndex, 2);
});

test('replaceLineText updates wording and redistributes timings monotonically inside line bounds', () => {
  const words = [
    { t0: 0, t1: 0.5, text: 'Old' },
    { t0: 0.52, t1: 1.0, text: 'line.' },
    { t0: 2.0, t1: 2.5, text: 'Keep' },
    { t0: 2.52, t1: 3.0, text: 'this.' },
  ];

  const res = replaceLineText(words, 0, 'Fresh crisp new words');
  assert.equal(res.ok, true);
  assert.equal(res.words.length, 6);
  assert.equal(res.words[0].text, 'Fresh');
  assert.equal(res.words[0].t0, 0);
  assert.ok(res.words[3].t1 <= 1.01);
  assert.equal(res.words[4].text, 'Keep');

  for (let i = 1; i < res.words.length; i += 1) {
    assert.ok(res.words[i].t0 >= res.words[i - 1].t1 - 0.001);
  }
});

test('addCaptionLine blocks overlap unless replaceExisting is true', () => {
  const words = [
    { t0: 1.0, t1: 1.5, text: 'Already' },
    { t0: 1.55, t1: 2.0, text: 'here' },
  ];

  const blocked = addCaptionLine(
    words,
    { t0: 1.2, t1: 2.2, text: 'Overlap text' },
    { durationSec: 10 }
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.overlap, true);

  const replaced = addCaptionLine(
    words,
    { t0: 1.2, t1: 2.2, text: 'Replaced line' },
    { durationSec: 10, replaceExisting: true }
  );
  assert.equal(replaced.ok, true);
  assert.deepEqual(
    replaced.words.map((w) => w.text),
    ['Replaced', 'line']
  );

  const appended = addCaptionLine(
    words,
    { t0: 3.0, t1: 4.5, text: 'Later note' },
    { durationSec: 10 }
  );
  assert.equal(appended.ok, true);
  assert.equal(appended.words.length, 4);
});

test('removeCaptionLine, setCaptionMode, setStylePreset, and applyCaptionOps validate cleanly', () => {
  const words = [
    { t0: 0, t1: 0.4, text: 'First.' },
    { t0: 1.0, t1: 1.4, text: 'Second.' },
  ];

  const removed = removeCaptionLine(words, 0);
  assert.equal(removed.ok, true);
  assert.deepEqual(removed.words.map((w) => w.text), ['Second.']);

  assert.equal(setCaptionMode('none').ok, true);
  assert.equal(setCaptionMode('invalid').ok, false);

  assert.equal(setStylePreset('default').ok, true);
  assert.equal(setStylePreset('nonexistent').ok, false);
  assert.equal(friendlyCaptionPresetLabel('default'), 'Bold');
  assert.ok(getCaptionPresetChoices().some((c) => c.key === 'default'));

  const applied = applyCaptionOps(
    { mode: 'words', words },
    [
      { op: 'replace', lineIndex: 0, text: 'Updated first.' },
      { op: 'add', t0: 2.0, t1: 3.0, text: 'Bonus line' },
      { op: 'style', preset: 'default' },
    ],
    { durationSec: 10 }
  );
  assert.equal(applied.ok, true);
  assert.equal(applied.captions.stylePreset, 'default');
  assert.equal(applied.firstChangedTime, 0);
  assert.ok((applied.captions.words ?? []).length >= 5);
});
