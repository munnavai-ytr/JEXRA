import test from 'node:test';
import assert from 'node:assert/strict';

import { basicDirect } from '../lib/film/plan/basic.ts';
import { buildSkeleton } from '../lib/film/plan/skeleton.ts';
import { compileSpec } from '../lib/shortkit/spec/compile.ts';
import { validateSpec } from '../lib/shortkit/spec/validate.ts';

const SETS = [
  { setId: 'pirate-deck', hour: 'afternoon' },
  { setId: 'town-street', hour: 'night' },
  { setId: 'canyon-railway', hour: 'dawn' },
];
const LENGTHS = [6, 12, 20, 30];
const LOOKS = ['captain', 'deckhand', 'merchant'];

test('basicDirect validates and compiles across all 3 sets × cast 1–3 × lengths 6/12/20/30 s', () => {
  for (const { setId, hour } of SETS) {
    for (let castCount = 1; castCount <= 3; castCount += 1) {
      const characters = Array.from({ length: castCount }, (_, i) => ({
        id: `c${i + 1}`,
        name: `Char${i + 1}`,
        role: i === 0 ? 'main' : 'supporting',
        summary: '',
        ageHint: 'adult',
        lookId: LOOKS[i],
        lookLocked: false,
        mentions: 3 - i,
        sceneIds: ['sc1'],
        origin: 'ai',
        inScript: true,
      }));
      const cast = characters.map((c, i) => ({
        localId: ['a', 'b', 'c'][i],
        characterId: c.id,
        castId: c.lookId,
      }));

      for (const seconds of LENGTHS) {
        const sentences = [
          {
            id: 's1',
            text: `Hello from ${setId} for ${seconds} seconds.`,
            start: 0,
            end: seconds,
            words: [
              { text: 'Hello', start: 0.1, end: 0.6 },
              { text: 'from', start: 0.6, end: 1.0 },
              { text: setId, start: 1.0, end: 1.8 },
              { text: 'now.', start: 1.8, end: 2.5 },
            ],
            confidence: 0.9,
            snapped: true,
          },
        ];
        const tags = [{ sentenceId: 's1', speakerId: 'c1', characterIds: characters.map((c) => c.id) }];
        const { shots: skeleton, words } = buildSkeleton({
          sceneStart: 0,
          sceneEnd: seconds,
          sentences,
          tags,
          characters,
          offsetSec: 0,
        });

        const spec = basicDirect({
          sceneId: 'sc1',
          title: `${setId} ${castCount}p ${seconds}s`,
          skeleton,
          cast,
          setId,
          hour,
          language: 'en',
          seconds,
        });

        const errors = validateSpec(spec, { voiceSynced: true }).filter((i) => i.severity === 'error');
        assert.deepEqual(errors, [], `Validation failed for ${setId} cast=${castCount} sec=${seconds}: ${JSON.stringify(errors)}`);

        const { story } = compileSpec(spec, { voice: { words } });
        assert.deepEqual(story.words, words);
        assert.ok(story.frames > 0);
      }
    }
  }
});
