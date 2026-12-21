import { describe, expect, test } from 'bun:test';
import { basicDirect } from '../lib/film/plan/basic';
import { compileSpec } from '../lib/shortkit/spec/compile';

describe('storyActsBasic', () => {
  const cast = [
    { localId: 'cap', characterId: 'c1', castId: 'captain' },
    { localId: 'deck', characterId: 'c2', castId: 'deckhand' },
  ];

  test('adds at most one jumpBack on ! middle shot (on listener) and never on shot 0 or last', () => {
    const skeleton = [
      { i: 0, seconds: 2.0, kind: 'dialogue', speakerId: 'c1', text: 'First shout!' },
      { i: 1, seconds: 2.5, kind: 'dialogue', speakerId: 'c1', text: 'Look out!' },
      { i: 2, seconds: 2.5, kind: 'dialogue', speakerId: 'c2', text: 'Run away!' },
      { i: 3, seconds: 2.0, kind: 'dialogue', speakerId: 'c1', text: 'Last shout!' },
    ];
    const spec = basicDirect({
      sceneId: 's1',
      title: 'Exclaim',
      skeleton,
      cast,
      setId: 'pirate-deck',
      hour: 'afternoon',
      language: 'en',
      seconds: 9.0,
    });
    const jumpShots = spec.shots
      .map((s, idx) => ({ idx, hasJump: s.acts.some((a) => a.do === 'jumpBack') }))
      .filter((x) => x.hasJump);
    expect(jumpShots.length).toBe(1);
    expect(jumpShots[0].idx).toBe(1);
    expect(spec.shots[1].acts[0].actor).toBe('deck');

    const { story } = compileSpec(spec, { voice: { words: [] } });
    expect(story.actors[1].actions.some((a) => a.type === 'clip' && a.id === 'jumpBack')).toBe(true);
  });

  test('adds at most one thinking act on ? middle shot', () => {
    const skeleton = [
      { i: 0, seconds: 2.0, kind: 'narration', text: 'Why here?' },
      { i: 1, seconds: 2.5, kind: 'dialogue', speakerId: 'c2', text: 'Where is it?' },
      { i: 2, seconds: 2.0, kind: 'narration', text: 'Still wondering?' },
    ];
    const spec = basicDirect({
      sceneId: 's2',
      title: 'Question',
      skeleton,
      cast,
      setId: 'town-street',
      hour: 'afternoon',
      language: 'en',
      seconds: 6.5,
    });
    expect(spec.shots[0].acts.length).toBe(0);
    expect(spec.shots[1].acts).toEqual([{ actor: 'deck', do: 'thinking', at: 0.12 }]);
    expect(spec.shots[2].acts.some((a) => a.do === 'thinking')).toBe(false);

    const { story } = compileSpec(spec, { voice: { words: [] } });
    expect(story.actors[1].actions.some((a) => a.type === 'clip' && a.id === 'thinking')).toBe(true);
  });
});
