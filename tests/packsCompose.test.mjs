import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectorSystemPrompt,
  createRegistry,
  registerCoreModules,
} from '../lib/engine/index.ts';
import {
  MAX_DIRECTOR_SYSTEM_PROMPT_CHARS,
  MAX_EXTRA_PROMPT_SECTION_CHARS,
  MAX_EXTRA_PROMPT_SECTIONS,
} from '../lib/engine/director/prompts.ts';
import {
  MAX_PACK_GUIDE_CHARS,
  MAX_PACK_GUIDES,
} from '../lib/engine/plan/prompts.ts';
import {
  composeDirectorSections,
  composePlanGuides,
  makePackSnapshot,
} from '../lib/packs/compose.ts';
import { PackSnapshotSchema } from '../lib/packs/types.ts';
import { PACK_EXPLAINER } from '../lib/packs/builtin/explainer.ts';

test('empty pack composes empty arrays', () => {
  const emptyPack = {
    v: 1,
    id: 'empty-pack',
    rev: 1,
    name: 'Empty',
    summary: '',
    whenToUse: '',
    defaults: { durationSec: null, pacing: null, palette: [] },
    plan: { guide: '', structure: [] },
    director: { guides: [], avoid: [] },
  };
  assert.deepEqual(composePlanGuides(emptyPack), []);
  assert.deepEqual(composeDirectorSections(emptyPack), []);
});

test('worst-case long fields obey planner/director caps, strip angle brackets, and stay deterministic', () => {
  const longSentence = 'Keep the camera steady and smooth while highlighting one glowing part. ';
  const noisyPack = {
    v: 1,
    id: 'stress-pack',
    rev: 2,
    name: 'Stress <Pack>',
    summary: 'Testing limits.',
    whenToUse: 'Stress testing.',
    defaults: {
      durationSec: 60,
      pacing: 'fast',
      palette: ['#000000', '#111111', '#222222', '#333333', '#ffffff'],
    },
    plan: {
      guide: `Intro <tag> ${longSentence.repeat(40)}`,
      structure: [
        { role: 'hook', share: 20 },
        { role: 'body', share: 60 },
        { role: 'close', share: 20 },
      ],
    },
    director: {
      guides: [
        `Guide one <foo> ${longSentence.repeat(40)}`,
        `Guide two </bar> ${longSentence.repeat(40)}`,
        `Guide three ${'z'.repeat(2000)}`,
      ],
      avoid: Array.from({ length: 6 }, (_, i) => `Avoid item ${i} <bad> with long explanation`.slice(0, 80)),
    },
  };

  const planGuides = composePlanGuides(noisyPack);
  const dirSections = composeDirectorSections(noisyPack);

  assert.ok(planGuides.length <= MAX_PACK_GUIDES);
  for (const g of planGuides) {
    assert.ok(g.length <= MAX_PACK_GUIDE_CHARS);
    assert.equal(/[<>]/.test(g), false);
  }

  assert.ok(dirSections.length <= MAX_EXTRA_PROMPT_SECTIONS);
  for (const s of dirSections) {
    assert.ok(s.length <= MAX_EXTRA_PROMPT_SECTION_CHARS);
    assert.equal(/[<>]/.test(s), false);
  }

  // Deterministic
  assert.deepEqual(planGuides, composePlanGuides(noisyPack));
  assert.deepEqual(dirSections, composeDirectorSections(noisyPack));

  const snap = makePackSnapshot(noisyPack);
  assert.equal(PackSnapshotSchema.safeParse(snap).success, true);
  assert.equal(/[<>]/.test(snap.name), false);
});

test('built-in explainer snapshot fits planner, director, and system prompt budgets', () => {
  const snap = makePackSnapshot(PACK_EXPLAINER);
  assert.equal(PackSnapshotSchema.safeParse(snap).success, true);
  assert.equal(snap.planGuides.length, 2);
  assert.equal(snap.directorSections.length, 4);
  assert.match(snap.planGuides[1], /hook 12% → overview 16% → mechanism 50% → payoff 14% → close 8%/);
  assert.match(snap.directorSections[3], /Pack palette: #0f172a/);

  const registry = createRegistry();
  registerCoreModules(registry);
  const sys = buildDirectorSystemPrompt(registry);
  assert.ok(sys.length <= MAX_DIRECTOR_SYSTEM_PROMPT_CHARS);
});
