import { describe, expect, test } from 'bun:test';
import { validateSpec } from '../lib/shortkit/spec/validate';
import { normalizeSpec } from '../lib/shortkit/spec/normalize';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples';

function baseSpec(shots) {
  return {
    version: 1,
    title: 'Validation Test',
    language: 'en',
    setId: 'pirate-deck',
    hour: 'afternoon',
    seconds: shots.reduce((s, x) => s + x.seconds, 0),
    cast: [
      { id: 'cap', castId: 'captain', start: 'captain' },
      { id: 'deck', castId: 'deckhand', start: 'deckhandFrom' },
    ],
    shots,
  };
}

describe('storyActsValidate', () => {
  test('emits ACT_STYLE_ONLY_WALK error when style is attached to a non-walk act', () => {
    const spec = baseSpec([
      {
        seconds: 4,
        framing: 'medium',
        focus: 'cap',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'cap', do: 'panic', style: 'run' }],
      },
      {
        seconds: 3,
        framing: 'wide',
        focus: 'group',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [],
      },
      {
        seconds: 3,
        framing: 'close',
        focus: 'deck',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [],
        line: { actor: 'deck', text: 'Whoa!' },
      },
    ]);
    const issues = validateSpec(spec);
    expect(issues.some((i) => i.code === 'ACT_STYLE_ONLY_WALK' && i.severity === 'error')).toBe(true);
  });

  test('allows style on walk without ACT_STYLE_ONLY_WALK error', () => {
    const spec = baseSpec([
      {
        seconds: 4,
        framing: 'wide',
        focus: 'group',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'deck', do: 'walk', to: 'deckhandTo', span: 0.9, style: 'sneak' }],
      },
      {
        seconds: 3,
        framing: 'medium',
        focus: 'cap',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [],
        line: { actor: 'cap', text: 'Quiet now.' },
      },
      {
        seconds: 3,
        framing: 'close',
        focus: 'deck',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [{ actor: 'deck', do: 'shrug' }],
      },
    ]);
    const issues = validateSpec(spec);
    expect(issues.some((i) => i.code === 'ACT_STYLE_ONLY_WALK')).toBe(false);
    expect(issues.some((i) => i.severity === 'error')).toBe(false);
  });

  test('emits ACT_CLIP_OVERLAP warning when two stationary clips overlap on same actor', () => {
    const spec = baseSpec([
      {
        seconds: 4,
        framing: 'medium',
        focus: 'cap',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [
          { actor: 'cap', do: 'panic', at: 0.1, span: 0.6 },
          { actor: 'cap', do: 'facepalm', at: 0.3, span: 0.5 },
        ],
      },
      {
        seconds: 3,
        framing: 'wide',
        focus: 'group',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [],
      },
      {
        seconds: 3,
        framing: 'close',
        focus: 'deck',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [],
        line: { actor: 'deck', text: 'Easy!' },
      },
    ]);
    const issues = validateSpec(spec);
    expect(issues.some((i) => i.code === 'ACT_CLIP_OVERLAP' && i.severity === 'warning')).toBe(true);
  });

  test('warns ACT_NEEDS_GET_UP after fallBack/trip/diveCover without getUp in a later active shot', () => {
    for (const fallAct of ['fallBack', 'trip', 'diveCover']) {
      const spec = baseSpec([
        {
          seconds: 3,
          framing: 'wide',
          focus: 'group',
          side: 'center',
          height: 'eye',
          move: 'push',
          transition: 'cut',
          acts: [{ actor: 'cap', do: fallAct }],
        },
        {
          seconds: 4,
          framing: 'medium',
          focus: 'cap',
          side: 'left',
          height: 'eye',
          move: 'drift',
          transition: 'cut',
          acts: [{ actor: 'cap', do: 'wave' }],
        },
        {
          seconds: 3,
          framing: 'close',
          focus: 'deck',
          side: 'right',
          height: 'eye',
          move: 'pull',
          transition: 'cut',
          acts: [],
          line: { actor: 'deck', text: 'Ouch!' },
        },
      ]);
      const issues = validateSpec(spec);
      expect(issues.some((i) => i.code === 'ACT_NEEDS_GET_UP' && i.severity === 'warning')).toBe(
        true
      );
    }

    // No warning when followed by getUp
    const recovered = baseSpec([
      {
        seconds: 3,
        framing: 'wide',
        focus: 'group',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'cap', do: 'fallBack' }],
      },
      {
        seconds: 4,
        framing: 'medium',
        focus: 'cap',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [{ actor: 'cap', do: 'getUp' }],
      },
      {
        seconds: 3,
        framing: 'close',
        focus: 'deck',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [],
        line: { actor: 'deck', text: 'Good.' },
      },
    ]);
    expect(validateSpec(recovered).some((i) => i.code === 'ACT_NEEDS_GET_UP')).toBe(false);
  });

  test('normalizeSpec sets default at=0.05 and clip-length span for new acts', () => {
    const spec = baseSpec([
      {
        seconds: 3,
        framing: 'medium',
        focus: 'cap',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'cap', do: 'panic' }],
      },
      {
        seconds: 4,
        framing: 'wide',
        focus: 'group',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [],
      },
      {
        seconds: 3,
        framing: 'close',
        focus: 'deck',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [],
        line: { actor: 'deck', text: 'Watch!' },
      },
    ]);
    const { spec: norm } = normalizeSpec(spec);
    expect(norm.shots[0].acts[0].at).toBe(0.05);
    expect(norm.shots[0].acts[0].span).toBeGreaterThan(0.1);
    expect(norm.shots[0].acts[0].span).toBeLessThanOrEqual(0.95);
  });

  test('existing sample specs still validate with zero errors', () => {
    for (const sample of SAMPLE_SPECS) {
      const issues = validateSpec(sample);
      expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    }
  });
});
