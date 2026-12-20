import test from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeline } from '../lib/film/plan/timeline.ts';

function makeSent(id, start, end, text) {
  return {
    id,
    text: text ?? `Sentence ${id}.`,
    start,
    end,
    words: [
      { text: 'Hello', start, end: (start + end) * 0.5 },
      { text: 'world.', start: (start + end) * 0.5, end },
    ],
    confidence: 0.9,
    snapped: true,
  };
}

function makeScene(id, start, end, sentenceIds, setId = 'town-street', hour = 'afternoon') {
  return {
    id,
    title: `Scene ${id}`,
    start,
    end,
    sentenceIds,
    setId,
    hour,
    characterIds: ['c1'],
    extras: [],
  };
}

test('buildTimeline shifts offsetSec by speechStart - 0.4, rounds totalSec up to 0.1, and avoids drift', () => {
  const sentences = [
    makeSent('s1', 2.0, 7.0),
    makeSent('s2', 7.2, 12.1),
    makeSent('s3', 12.3, 18.0),
  ];
  const timing = { sentences, quality: 'good', qualityNote: 'Clear.', analysisVersion: 1 };
  const scenes = [
    makeScene('sc1', 2.0, 12.1, ['s1', 's2']),
    makeScene('sc2', 12.1, 18.0, ['s3']),
  ];
  const analysis = {
    v: 1,
    analyzedAt: 1,
    scriptHash: 'h1',
    modelId: 'm1',
    logline: 'Test',
    characters: [{ id: 'c1', name: 'Rina', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 1, sceneIds: ['sc1', 'sc2'], origin: 'ai', inScript: true }],
    scenes,
    sentenceTags: [],
    autoAi: true,
    source: 'ai',
  };

  const tl = buildTimeline(timing, analysis, scenes, {
    speechStart: 2.0,
    speechEnd: 18.0,
    voiceDurationSec: 20.0,
  });

  // offsetSec = max(0, 2.0 - 0.4) = 1.6
  assert.equal(tl.offsetSec, 1.6);
  // rawEnd = min(20, 18.0 + 0.6) = 18.6 -> 18.6 - 1.6 = 17.0
  assert.equal(tl.totalSec, 17.0);
  assert.equal(tl.scenes.length, 2);
  assert.equal(tl.scenes[0].start, 0);
  assert.equal(tl.scenes[1].end, 17.0);
  assert.equal(tl.scenes[0].end, tl.scenes[1].start);

  // Sum of durations equals totalSec exactly in tenths
  const sumTenths = tl.scenes.reduce((s, sc) => s + Math.round(sc.seconds * 10), 0);
  assert.equal(sumTenths, Math.round(tl.totalSec * 10));
});

test('buildTimeline merges scenes < 4.5 s and splits scenes > 30 s with notes', () => {
  const sentences = [
    makeSent('s1', 0, 2.0),
    makeSent('s2', 2.0, 10.0),
    makeSent('s3', 10.0, 25.0),
    makeSent('s4', 25.0, 44.0),
  ];
  const timing = { sentences, quality: 'good', qualityNote: 'Clear.', analysisVersion: 1 };
  const scenes = [
    makeScene('sc1', 0, 2.0, ['s1']), // too short (< 4.5s) -> merge
    makeScene('sc2', 2.0, 44.0, ['s2', 's3', 's4']), // too long (> 30s) -> split
  ];
  const analysis = {
    v: 1,
    analyzedAt: 1,
    scriptHash: 'h2',
    modelId: 'm1',
    logline: 'Test',
    characters: [{ id: 'c1', name: 'Rina', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 1, sceneIds: ['sc1', 'sc2'], origin: 'ai', inScript: true }],
    scenes,
    sentenceTags: [],
    autoAi: true,
    source: 'ai',
  };

  const tl = buildTimeline(timing, analysis, scenes, {
    speechStart: 0,
    speechEnd: 44.0,
    voiceDurationSec: 45.0,
  });

  assert.ok(tl.scenes.length >= 2);
  for (const sc of tl.scenes) {
    assert.ok(sc.seconds >= 4.5, `Expected >= 4.5s, got ${sc.seconds}`);
    assert.ok(sc.seconds <= 30.0, `Expected <= 30.0s, got ${sc.seconds}`);
  }
  assert.ok(tl.notes.some((n) => /merged/i.test(n)));
  assert.ok(tl.notes.some((n) => /split/i.test(n)));
  assert.equal(tl.scenes[0].start, 0);
  assert.equal(tl.scenes[tl.scenes.length - 1].end, tl.totalSec);
});

test('buildTimeline caps total timeline at 61 s and clamps scenes to <= 8', () => {
  const sentences = Array.from({ length: 10 }, (_, i) =>
    makeSent(`s${i + 1}`, i * 6.5, i * 6.5 + 6.0)
  );
  const scenes = sentences.map((s, i) => makeScene(`sc${i + 1}`, s.start, s.end, [s.id]));
  const timing = { sentences, quality: 'good', qualityNote: 'Clear.', analysisVersion: 1 };
  const analysis = {
    v: 1,
    analyzedAt: 1,
    scriptHash: 'h3',
    modelId: 'm1',
    logline: 'Long',
    characters: [{ id: 'c1', name: 'Hero', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 1, sceneIds: scenes.map((x) => x.id), origin: 'ai', inScript: true }],
    scenes,
    sentenceTags: [],
    autoAi: true,
    source: 'ai',
  };

  const tl = buildTimeline(timing, analysis, scenes, {
    speechStart: 0,
    speechEnd: 65,
    voiceDurationSec: 65,
  });

  assert.equal(tl.totalSec, 61);
  assert.ok(tl.scenes.length <= 8);
  assert.equal(tl.scenes[tl.scenes.length - 1].end, 61);
});

test('buildTimeline handles empty scene list and extends ultra-short voice to 4.5 s', () => {
  const sentences = [makeSent('s1', 0.2, 2.0)];
  const timing = { sentences, quality: 'fair', qualityNote: 'Short.', analysisVersion: 1 };
  const analysis = {
    v: 1,
    analyzedAt: 1,
    scriptHash: 'h4',
    modelId: 'm1',
    logline: 'Short',
    characters: [{ id: 'c1', name: 'Hero', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 1, sceneIds: [], origin: 'ai', inScript: true }],
    scenes: [],
    sentenceTags: [],
    autoAi: true,
    source: 'fallback',
  };

  const tl = buildTimeline(timing, analysis, [], {
    speechStart: 0.2,
    speechEnd: 2.0,
    voiceDurationSec: 2.2,
  });

  assert.equal(tl.totalSec, 4.5);
  assert.equal(tl.scenes.length, 1);
  assert.equal(tl.scenes[0].seconds, 4.5);
});
