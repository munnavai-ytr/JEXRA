import { describe, expect, test } from 'bun:test';
import { SYSTEM_PROMPT } from '../lib/shortkit/llm/prompt';
import { buildDirectorMessages } from '../lib/film/plan/prompt';
import { parseDirectorOutput } from '../lib/film/plan/schema';

describe('storyActsPrompt', () => {
  test('ShortSpec SYSTEM_PROMPT mentions walk style, props, and explainer inserts', () => {
    expect(SYSTEM_PROMPT).toContain('"style"?: "run"|"sneak"|"crawl"');
    expect(SYSTEM_PROMPT).toContain('ACTS EXPRESSIVE:');
    expect(SYSTEM_PROMPT).toContain('PROPS GUIDE:');
    expect(SYSTEM_PROMPT).toContain('EXPLAINER GUIDE:');
    expect(SYSTEM_PROMPT).toContain('usePhone');
    expect(SYSTEM_PROMPT).toContain('climbLadder');
  });

  test('film director prompt includes concise ACTING GUIDE, PROPS GUIDE, and EXPLAINER GUIDE', () => {
    const messages = buildDirectorMessages({
      scene: { id: 's1', title: 'Shock', setId: 'pirate-deck', hour: 'afternoon' },
      skeleton: [
        { i: 0, seconds: 2.0, kind: 'narration', text: 'A sudden storm rolled in.' },
        { i: 1, seconds: 2.5, kind: 'dialogue', speakerId: 'c1', text: 'Watch out!' },
      ],
      cast: [{ localId: 'cap', characterId: 'c1', castId: 'captain' }],
      characters: [{ id: 'c1', name: 'Cap', role: 'lead', look: 'captain' }],
      setId: 'pirate-deck',
      hour: 'afternoon',
      language: 'en',
      isFirstSceneOfVideo: true,
    });
    const sys = messages[0].content;
    expect(sys).toContain('ACTING GUIDE:');
    expect(sys).toContain('PROPS GUIDE:');
    expect(sys).toContain('EXPLAINER GUIDE:');
    expect(sys).toContain('"style"?: "run"|"sneak"|"crawl"');
    expect(sys).toContain('fallBack');
    expect(sys).toContain('pickUp');
    expect(sys).toContain('binoculars');

    const guideStart = sys.indexOf('ACTING GUIDE:');
    const propsStart = sys.indexOf('PROPS GUIDE:');
    const explainerStart = sys.indexOf('EXPLAINER GUIDE:');
    const rulesStart = sys.indexOf('DIRECTOR & ENGINE RULES:');
    expect(sys.slice(guideStart, propsStart).trim().split('\n').length).toBeLessThanOrEqual(12);
    expect(sys.slice(propsStart, explainerStart).trim().split('\n').length).toBeLessThanOrEqual(12);
    expect(sys.slice(explainerStart, rulesStart).trim().split('\n').length).toBeLessThanOrEqual(12);
  });

  test('parseDirectorOutput preserves style on walk and strips style on non-walk', () => {
    const parsed = parseDirectorOutput(
      JSON.stringify({
        starts: { cap: 'captain' },
        shots: [
          {
            i: 0,
            framing: 'medium',
            focus: 'cap',
            move: 'push',
            acts: [
              { actor: 'cap', do: 'walk', to: 'barrel', style: 'run' },
              { actor: 'cap', do: 'shrug', style: 'sneak' },
            ],
          },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.data.shots[0].acts[0]).toEqual({
      actor: 'cap',
      do: 'walk',
      to: 'barrel',
      style: 'run',
    });
    expect(parsed.data.shots[0].acts[1]).toEqual({
      actor: 'cap',
      do: 'shrug',
    });
  });
});
