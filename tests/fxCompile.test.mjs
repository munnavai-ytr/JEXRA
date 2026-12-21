import { describe, expect, test } from 'bun:test';
import { compileSpec } from '../lib/shortkit/spec/compile';

describe('fxCompile (E3)', () => {
  test('compiles shot.fx to deterministic absolute-frame FxEvent list with resolved world positions', () => {
    const spec = {
      version: 1,
      title: 'FX Compile Test',
      language: 'en',
      setId: 'pirate-deck',
      hour: 'afternoon',
      seconds: 6,
      cast: [
        { id: 'a', castId: 'captain', start: 'captain' },
        { id: 'b', castId: 'deckhand', start: 'deckhandTo' },
      ],
      shots: [
        {
          seconds: 2,
          framing: 'wide',
          focus: 'group',
          side: 'center',
          height: 'eye',
          move: 'push',
          transition: 'cut',
          acts: [],
          fx: [{ id: 'gradeWarm' }],
        },
        {
          seconds: 2,
          framing: 'medium',
          focus: 'a',
          side: 'left',
          height: 'eye',
          move: 'drift',
          transition: 'cut',
          acts: [],
          fx: [{ id: 'dust', on: 'b', at: 0.25, span: 0.5 }],
        },
        {
          seconds: 2,
          framing: 'close',
          focus: 'a',
          side: 'right',
          height: 'eye',
          move: 'pull',
          transition: 'cut',
          acts: [],
        },
      ],
    };

    const r1 = compileSpec(spec, { voice: { words: [] } });
    const r2 = compileSpec(spec, { voice: { words: [] } });
    expect(r1.story.fx).toEqual(r2.story.fx);
    expect(r1.story.fx?.length).toBe(2);
    expect(r1.story.fx?.[0].f0).toBe(0);
    expect(r1.story.fx?.[0].f1).toBe(59);
    expect(r1.story.fx?.[1].f0).toBe(75);
    expect(r1.story.fx?.[1].at).toBeDefined();
    expect(r1.story.fx?.[1].at?.[1]).toBeCloseTo(0.1, 2);
  });

  test('omits fx field on story when spec has no fx (backward compatibility)', () => {
    const spec = {
      version: 1,
      title: 'No FX Test',
      language: 'en',
      setId: 'town-street',
      hour: 'afternoon',
      seconds: 6,
      cast: [{ id: 'a', castId: 'captain', start: 'center' }],
      shots: [
        { seconds: 2, framing: 'wide', focus: 'a', side: 'center', height: 'eye', move: 'push', transition: 'cut', acts: [] },
        { seconds: 2, framing: 'medium', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
        { seconds: 2, framing: 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
      ],
    };
    const { story } = compileSpec(spec, { voice: { words: [] } });
    expect(story.fx).toBeUndefined();
  });
});
