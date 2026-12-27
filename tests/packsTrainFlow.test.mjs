import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, registerCoreModules } from '../lib/engine/index.ts';
import { trainPack } from '../lib/packs/train/trainPack.ts';
import { TrainError } from '../lib/packs/train/types.ts';

function makeRegistry() {
  const reg = createRegistry();
  registerCoreModules(reg);
  return reg;
}

function validDraftJson(overrides = {}) {
  return JSON.stringify({
    name: 'Quick How-To',
    summary: 'Crisp step-by-step explainer using clean visual metaphors.',
    whenToUse: 'Great for teaching a simple concept under 30 seconds.',
    defaults: {
      durationSec: 30,
      pacing: 'medium',
      palette: ['#0f172a', '#38bdf8', '#f8fafc'],
    },
    plan: {
      guide: 'Open with a sharp question in 3 seconds, step through three clear beats, and close with a memorable takeaway.',
      structure: [
        { role: 'hook', share: 20 },
        { role: 'steps', share: 60 },
        { role: 'payoff', share: 20 },
      ],
    },
    director: {
      guides: ['Frame central 3D primitives clearly with smooth push-in camera moves and clean lighting contrast.'],
      avoid: ['cluttered backgrounds', 'static wide shots'],
    },
    sampleIdea: 'A 30-second visual guide showing how rechargeable batteries store energy safely.',
    learned: ['Tight opening question', 'Three-step middle structure'],
    ...overrides,
  });
}

test('trainPack succeeds on first valid call and records stages', async () => {
  const stages = [];
  const res = await trainPack(
    {
      description: 'A clean 30-second educational style for curious beginners.',
      references: [],
    },
    {
      llm: {
        async complete() {
          return { text: validDraftJson() };
        },
      },
      registry: makeRegistry(),
      onStage: (s) => stages.push(s),
    },
    ['quick-how-to']
  );

  assert.equal(res.calls, 1);
  assert.equal(res.pack.id, 'quick-how-to-2');
  assert.equal(res.pack.v, 1);
  assert.equal(res.pack.rev, 1);
  assert.deepEqual(stages, ['studying', 'checking', 'done']);
});

test('trainPack repairs once on truncated output and asks for shorter guides', async () => {
  const seenUsers = [];
  let count = 0;
  const res = await trainPack(
    {
      description: 'Fast visual teardown format focused on clever product mechanics.',
      references: [],
    },
    {
      llm: {
        async complete(req) {
          seenUsers.push(req.user);
          count += 1;
          if (count === 1) {
            return { text: '{"name":"Cut off', truncated: true };
          }
          return { text: validDraftJson() };
        },
      },
      registry: makeRegistry(),
    },
    []
  );

  assert.equal(res.calls, 2);
  assert.match(seenUsers[1], /shorter/i);
});

test('trainPack repairs invalid/lint errors and throws TrainError(too_similar) on repeated copying', async () => {
  const copiedRef = 'Golden spheres float smoothly above a dark obsidian mirror plane while bright rings expand.';
  const copyingJson = validDraftJson({
    plan: {
      guide: `Start strong. ${copiedRef} End cleanly with a payoff.`,
      structure: [
        { role: 'hook', share: 20 },
        { role: 'steps', share: 60 },
        { role: 'payoff', share: 20 },
      ],
    },
  });

  await assert.rejects(
    () =>
      trainPack(
        {
          description: 'Atmospheric visual story style with clean lighting.',
          references: [{ label: 'Ref', notes: copiedRef }],
        },
        {
          llm: {
            async complete() {
              return { text: copyingJson };
            },
          },
          registry: makeRegistry(),
        },
        []
      ),
    (err) => {
      assert.ok(err instanceof TrainError);
      assert.equal(err.kind, 'too_similar');
      assert.equal(err.field, 'plan.guide');
      assert.equal(err.message.includes('obsidian mirror plane'), false);
      return true;
    }
  );
});

test('trainPack honours AbortSignal and does not make extra calls', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;

  await assert.rejects(
    () =>
      trainPack(
        {
          description: 'Short crisp explainer format for vertical mobile video.',
          references: [],
        },
        {
          llm: {
            async complete() {
              calls += 1;
              return { text: validDraftJson() };
            },
          },
          registry: makeRegistry(),
          signal: controller.signal,
        },
        []
      ),
    (err) => err && err.name === 'AbortError'
  );
  assert.equal(calls, 0);
});
