import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignFromCharTimings,
  createRegistry,
  ENGINE_SAMPLES,
  registerCoreModules,
  retimeSpec,
  validateSpec,
} from '../lib/engine/index.ts';

function buildCharAlignment(text, stepSec = 0.08, gapBetweenWords = 0.05) {
  const chars = Array.from(text);
  const starts = [];
  const ends = [];
  let cursor = 0.1;

  for (const ch of chars) {
    if (ch === ' ' || ch === '\n') {
      starts.push(Number(cursor.toFixed(4)));
      cursor += gapBetweenWords;
      ends.push(Number(cursor.toFixed(4)));
    } else {
      starts.push(Number(cursor.toFixed(4)));
      cursor += stepSec;
      ends.push(Number(cursor.toFixed(4)));
    }
  }

  return {
    characters: chars,
    character_start_times_seconds: starts,
    character_end_times_seconds: ends,
  };
}

test('alignFromCharTimings matches exact characters with high confidence and bridges micro-gaps', () => {
  const beats = [
    { id: 'b1', narration: 'Hello world' },
    { id: 'b2', narration: 'Second beat here' },
  ];
  const text = 'Hello world\n\nSecond beat here';
  const alignment = buildCharAlignment(text, 0.1, 0.04);

  const res = alignFromCharTimings({ beats, text, alignment, locale: 'en' });
  assert.ok(res.confidence >= 0.9, `expected confidence >= 0.9, got ${res.confidence}`);
  assert.equal(res.beatSpans.length, 2);
  assert.deepEqual(
    res.words.map((w) => w.text),
    ['Hello', 'world', 'Second', 'beat', 'here']
  );

  // Micro-gaps (< 0.12 s) between consecutive words should be bridged cleanly
  for (let i = 0; i < res.words.length; i += 1) {
    const w = res.words[i];
    assert.ok(w.t1 - w.t0 >= 0.08 - 1e-6);
    if (i > 0) {
      assert.ok(w.t0 >= res.words[i - 1].t1 - 1e-6);
      assert.ok(w.t0 - res.words[i - 1].t1 < 0.01 || w.t0 - res.words[i - 1].t1 >= 0.12);
    }
  }
});

test('alignFromCharTimings preserves Bengali Unicode words and omits empty beats from beatSpans', () => {
  const beats = [
    { id: 'b1', narration: 'আজকের গল্প' },
    { id: 'b2', narration: '   ' },
    { id: 'b3', narration: 'শুরু হলো' },
  ];
  const text = 'আজকের গল্প\n\nশুরু হলো';
  const alignment = buildCharAlignment(text, 0.09, 0.06);

  const res = alignFromCharTimings({ beats, text, alignment, locale: 'bn' });
  assert.equal(res.beatSpans.length, 2);
  assert.deepEqual(
    res.beatSpans.map((b) => b.id),
    ['b1', 'b3']
  );
  assert.deepEqual(
    res.words.map((w) => w.text),
    ['আজকের', 'গল্প', 'শুরু', 'হলো']
  );
});

test('alignFromCharTimings falls back to normalizedAlignment and then proportional timing cleanly', () => {
  const beats = [
    { id: 'b1', narration: 'Alpha beta' },
    { id: 'b2', narration: 'Gamma delta' },
  ];
  const text = 'Alpha beta\n\nGamma delta';
  const normalizedAlignment = buildCharAlignment(text, 0.1, 0.05);

  const normRes = alignFromCharTimings({
    beats,
    text,
    alignment: { characters: ['a'], character_start_times_seconds: [NaN], character_end_times_seconds: [1] },
    normalizedAlignment,
  });
  assert.ok(normRes.confidence >= 0.7 && normRes.confidence < 0.9);
  assert.equal(normRes.words.length, 4);

  const propRes = alignFromCharTimings({
    beats,
    text,
    alignment: null,
    normalizedAlignment: null,
    audioDurationSec: 6.0,
  });
  assert.equal(propRes.confidence, 0.4);
  assert.equal(propRes.words.length, 4);
  assert.equal(propRes.beatSpans.length, 2);
});

test('alignFromCharTimings caps > 400 words and integrates with retimeSpec + validateSpec with 0 fixes', () => {
  const manyWords = Array.from({ length: 430 }, (_, i) => `w${i}`).join(' ');
  const beats = [{ id: 'b1', narration: manyWords }];
  const alignment = buildCharAlignment(manyWords, 0.02, 0.01);

  const aligned = alignFromCharTimings({ beats, text: manyWords, alignment, locale: 'en' });
  assert.ok(aligned.words.length <= 400);

  const baseSpec = structuredClone(ENGINE_SAMPLES[0].spec);
  const reg = createRegistry();
  registerCoreModules(reg);

  const beatIds = baseSpec.scenes.map((s) => s.id);
  const simpleBeats = beatIds.map((id, idx) => ({ id, narration: `Beat ${idx + 1} voice line.` }));
  const simpleText = simpleBeats.map((b) => b.narration).join('\n\n');
  const simpleAlign = alignFromCharTimings({
    beats: simpleBeats,
    text: simpleText,
    alignment: buildCharAlignment(simpleText, 0.08, 0.04),
    locale: 'en',
  });

  const lastEnd = simpleAlign.words[simpleAlign.words.length - 1].t1 + 0.3;
  const retimed = retimeSpec(
    baseSpec,
    {
      ...simpleAlign,
      beatSpans: beatIds.map((id, i) => ({
        id,
        t0: simpleAlign.beatSpans[i]?.t0 ?? i,
        t1: simpleAlign.beatSpans[i]?.t1 ?? i + 1,
      })),
    },
    {
      assetId: 'ai_test_1',
      mime: 'audio/mpeg',
      bytes: 12345,
      audioDurationSec: lastEnd,
    }
  );

  const checked = validateSpec(retimed.spec, reg);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.fixed, []);
});
