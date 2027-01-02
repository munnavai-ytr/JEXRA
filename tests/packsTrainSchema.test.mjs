import test from 'node:test';
import assert from 'node:assert/strict';
import { PackDraftSchema, TrainInputSchema, TRAIN_LIMITS } from '../lib/packs/train/types.ts';
import { uniquePackId } from '../lib/packs/train/slug.ts';

function validDraft(overrides = {}) {
  return {
    name: 'Product Teaser',
    summary: 'Punchy vertical product spotlight built around three sharp benefits.',
    whenToUse: 'Best for short launches and social teasers.',
    defaults: {
      durationSec: 30,
      pacing: 'fast',
      palette: ['#0f172a', '#38bdf8', '#f8fafc'],
    },
    plan: {
      guide: 'Open with a rapid visual question, showcase three crisp benefits, and close with a memorable reveal beat.',
      structure: [
        { role: 'hook', share: 20 },
        { role: 'features', share: 60 },
        { role: 'payoff', share: 20 },
      ],
    },
    director: {
      guides: ['Stage hero primitives center-frame with crisp rim lighting and swift push-in camera sweeps.'],
      avoid: ['cluttered wide shots', 'static locked camera'],
    },
    sampleIdea: 'A 30-second teaser for a foldable titanium desk lamp built for night travelers.',
    learned: ['Tight 20% hook before features', 'Fast push-in camera energy'],
    ...overrides,
  };
}

test('PackDraftSchema accepts a valid draft and rejects extra keys', () => {
  const ok = PackDraftSchema.safeParse(validDraft());
  assert.equal(ok.success, true);

  const extra = PackDraftSchema.safeParse({ ...validDraft(), extraField: true });
  assert.equal(extra.success, false);
});

test('PackDraftSchema validates structure share totals and bounds', () => {
  const badSum = PackDraftSchema.safeParse(
    validDraft({
      plan: {
        guide: 'A crisp structure guide with enough detail for testing.',
        structure: [
          { role: 'hook', share: 30 },
          { role: 'body', share: 50 },
        ],
      },
    })
  );
  assert.equal(badSum.success, false);

  const badSample = PackDraftSchema.safeParse(validDraft({ sampleIdea: 'Too short' }));
  assert.equal(badSample.success, false);

  const tooManyLearned = PackDraftSchema.safeParse(
    validDraft({ learned: ['a', 'b', 'c', 'd', 'e', 'f'] })
  );
  assert.equal(tooManyLearned.success, false);
});

test('TrainInputSchema enforces description, reference, and feedback bounds', () => {
  const ok = TrainInputSchema.safeParse({
    description: 'Fast energetic 30-second explainer for mobile learners.',
    references: [{ label: 'Ref 1', notes: 'Quick cuts, bold visual metaphor.' }],
    feedback: 'Make the hook even punchier.',
  });
  assert.equal(ok.success, true);

  const tooShort = TrainInputSchema.safeParse({
    description: 'Too short',
    references: [],
  });
  assert.equal(tooShort.success, false);

  const tooManyRefs = TrainInputSchema.safeParse({
    description: 'A valid description long enough to pass validation.',
    references: Array.from({ length: TRAIN_LIMITS.maxReferences + 1 }, (_, i) => ({
      label: `R${i}`,
      notes: 'Some notes',
    })),
  });
  assert.equal(tooManyRefs.success, false);
});

test('uniquePackId slugifies, handles non-Latin fallback, and resolves collisions', () => {
  assert.equal(uniquePackId('Product Teaser!', []), 'product-teaser');
  assert.equal(uniquePackId('বাংলা ভিডিও', []), 'custom-type');
  assert.equal(uniquePackId('Product Teaser', ['product-teaser']), 'product-teaser-2');
  assert.equal(
    uniquePackId('Product Teaser', ['product-teaser', 'product-teaser-2']),
    'product-teaser-3'
  );
  assert.equal(uniquePackId('বাংলা ভিডিও', ['custom-type']), 'custom-type-2');
  const longSlug = uniquePackId('A'.repeat(60), ['a'.repeat(40)]);
  assert.ok(longSlug.length <= 40);
  assert.match(longSlug, /^[a-z0-9][a-z0-9-]{2,39}$/);
});
