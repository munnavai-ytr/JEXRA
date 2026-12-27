import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlan } from '../lib/engine/plan/index.ts';
import {
  buildPlanProjectPayload,
  buildPlanScene,
  getPlanStatusLabel,
  PLAN_ENGINE_ID,
  readPlanFromProject,
} from '../lib/newProject/projectPlan.ts';
import { readProjectScene } from '../lib/types.ts';

function makePlan() {
  return normalizePlan({
    v: 1,
    language: 'en',
    title: 'Saved Plan Demo',
    logline: 'Testing project persistence round-trip.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'neutral',
    style: { look: 'Clean minimal look', palette: ['#111827', '#f59e0b'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 5, narration: 'First line.', visuals: 'Opening shot.' },
      { id: 'b2', title: 'End', seconds: 10, narration: 'Final line.', visuals: 'Closing shot.' },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  }).plan;
}

test('buildPlanScene / readPlanFromProject / getPlanStatusLabel round-trip cleanly', () => {
  const plan = makePlan();
  const payload = buildPlanProjectPayload({
    id: 'local_123',
    plan,
    idea: 'My idea text',
    durationPref: 15,
    model: 'test-model',
  });

  const record = {
    ...payload,
    id: 'local_123',
    user_id: 'u1',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const read = readPlanFromProject(record);
  assert.ok(read);
  assert.equal(read.engine, PLAN_ENGINE_ID);
  assert.equal(read.idea, 'My idea text');
  assert.equal(read.durationPref, 15);
  assert.equal(getPlanStatusLabel(record), 'Plan');

  const confirmedRecord = {
    ...record,
    scene: buildPlanScene({
      plan,
      idea: 'My idea text',
      durationPref: 15,
      confirmedAt: '2026-01-01T00:05:00.000Z',
    }),
  };
  assert.equal(getPlanStatusLabel(confirmedRecord), 'Plan confirmed');
});

test('legacy projects stay backwards compatible and return null for readPlanFromProject', () => {
  const legacy = {
    id: 'legacy_1',
    user_id: 'u1',
    title: 'Old Video',
    mode: 'idea',
    aspect: '9:16',
    duration: '30s',
    model: null,
    scene: { kind: 'video', engine: 'old-v0', data: { foo: 1 } },
    status: 'draft',
    created_at: '2025-01-01T00:00:00.000Z',
  };
  assert.equal(readProjectScene(legacy).engine, 'old-v0');
  assert.equal(readPlanFromProject(legacy), null);
  assert.equal(getPlanStatusLabel(legacy), null);
});

test('PackSnapshot round-trips in project plans and invalid snapshots are dropped silently', async () => {
  const { makePackSnapshot } = await import('../lib/packs/compose.ts');
  const { PACK_EXPLAINER } = await import('../lib/packs/builtin/explainer.ts');
  const plan = makePlan();
  const snap = makePackSnapshot(PACK_EXPLAINER);

  const payload = buildPlanProjectPayload({
    id: 'with_pack_1',
    plan,
    idea: 'How solar panels work',
    durationPref: 30,
    model: 'test-model',
    pack: snap,
  });
  const record = {
    ...payload,
    id: 'with_pack_1',
    user_id: 'u1',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const read = readPlanFromProject(record);
  assert.ok(read);
  assert.deepEqual(read.pack, snap);

  const corrupted = {
    ...record,
    scene: { ...record.scene, pack: { id: 'BAD', rev: -1, extra: true } },
  };
  const readCorrupt = readPlanFromProject(corrupted);
  assert.ok(readCorrupt);
  assert.equal(readCorrupt.pack, undefined);
  assert.equal(readCorrupt.plan.title, plan.title);
});

test('voicePlan and narrationScript round-trip and corrupt values are dropped silently', () => {
  const plan = makePlan();
  const payload = buildPlanProjectPayload({
    id: 'voice_plan_1',
    plan,
    idea: 'My narrated video',
    durationPref: 15,
    model: 'test-model',
    voicePlan: { mode: 'upload', hasScript: true },
    narrationScript: 'Exact script line one. Exact line two.',
  });
  const record = {
    ...payload,
    id: 'voice_plan_1',
    user_id: 'u1',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const read = readPlanFromProject(record);
  assert.ok(read);
  assert.deepEqual(read.voicePlan, { mode: 'upload', hasScript: true });
  assert.equal(read.narrationScript, 'Exact script line one. Exact line two.');

  const corrupted = {
    ...record,
    scene: {
      ...record.scene,
      voicePlan: { mode: 'unknown_mode', extra: 1 },
      narrationScript: 12345,
    },
  };
  const readCorrupt = readPlanFromProject(corrupted);
  assert.ok(readCorrupt);
  assert.equal(readCorrupt.voicePlan, undefined);
  assert.equal(readCorrupt.narrationScript, undefined);
});

