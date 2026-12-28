import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUserReport } from '../lib/edit/userReport.ts';

function samplePlan() {
  return {
    v: 1,
    language: 'en',
    title: 'Solar System Facts',
    logline: 'Quick space tour',
    format: { aspect: '9:16', durationSec: 8 },
    tone: 'curious',
    style: { look: 'Dark studio', palette: ['#38bdf8', '#09090b'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Sun', seconds: 4, narration: 'The sun is huge.', visuals: 'Sun sphere' },
      { id: 'b2', title: 'Earth', seconds: 4, narration: 'Earth orbits it.', visuals: 'Earth globe' },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  };
}

function sampleSpec() {
  return {
    v: 1,
    meta: { title: 'Solar System Facts', durationSec: 8, fps: 30, width: 720, height: 1280, seed: 1 },
    palette: { bg: '#09090b', primary: '#38bdf8', accent: '#f59e0b' },
    scenes: [
      { id: 's1', beatId: 'b1', start: 0, dur: 4, props: [] },
      { id: 's2', beatId: 'b2', start: 4, dur: 4, props: [] },
    ],
    captions: {
      style: 'word',
      mode: 'words',
      words: [
        { t0: 0, t1: 0.3, text: 'The' },
        { t0: 0.35, t1: 0.7, text: 'sun' },
      ],
    },
    audio: { voice: { assetId: 'v1', gain: 1, offsetSec: 0 } },
  };
}

function sampleMeta() {
  return {
    model: 'gemini-2.5-flash',
    callsUsed: 3,
    maxCalls: 8,
    promptVersion: 'v2',
    builtAt: '2026-12-28T00:00:00.000Z',
    fallbackBeatIds: ['b2'],
    fixed: ['clamped scale'],
    warnings: ['soft clip'],
    lintWarnings: ['high contrast'],
  };
}

test('buildUserReport omits technical details for regular users and marks edited scenes', () => {
  const report = buildUserReport(
    samplePlan(),
    sampleSpec(),
    sampleMeta(),
    [
      {
        id: 'e1',
        atIso: '2026-12-28T00:01:00.000Z',
        kind: 'look',
        title: 'Brighter Earth',
        request: 'Make Earth brighter',
        range: { t0: 4, t1: 8, sceneIndex: 1 },
      },
    ],
    { voiceName: 'Rachel', includeTechnical: false }
  );

  assert.equal(report.video.title, 'Solar System Facts');
  assert.equal(report.video.voiceLabel, 'AI voice (Rachel)');
  assert.equal(report.scenes[0].edited, false);
  assert.equal(report.scenes[1].edited, true);
  assert.equal(report.changes.length, 1);
  assert.equal(report.technical, undefined);
  assert.match(report.usage.summaryLine, /1 saved edit/);
});

test('buildUserReport includes technical details only when includeTechnical is true', () => {
  const report = buildUserReport(samplePlan(), sampleSpec(), sampleMeta(), [], {
    includeTechnical: true,
  });

  assert.ok(report.technical);
  assert.equal(report.technical.model, 'gemini-2.5-flash');
  assert.equal(report.technical.callsUsed, 3);
  assert.equal(report.technical.fallbackCount, 1);
  assert.equal(report.technical.warningsCount, 2);
});
