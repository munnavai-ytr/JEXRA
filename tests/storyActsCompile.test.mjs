import { describe, expect, test } from 'bun:test';
import { compileSpec } from '../lib/shortkit/spec/compile';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples';
import { actorPose } from '../lib/shortkit/engine/acting/actions';
import { getCastMember } from '../lib/shortkit/engine/cast/cast';

function makeSpec(shots, seconds) {
  return {
    version: 1,
    title: 'Compile Acts Test',
    language: 'en',
    setId: 'pirate-deck',
    hour: 'afternoon',
    seconds: seconds ?? shots.reduce((s, x) => s + x.seconds, 0),
    cast: [
      { id: 'cap', castId: 'captain', start: 'captain' },
      { id: 'deck', castId: 'deckhand', start: 'deckhandFrom' },
    ],
    shots,
  };
}

describe('storyActsCompile', () => {
  test('classic sample specs still compile cleanly with zero clip actions', () => {
    for (const sample of SAMPLE_SPECS) {
      const { story } = compileSpec(sample);
      for (const actor of story.actors) {
        expect(actor.actions.some((a) => a.type === 'clip')).toBe(false);
      }
    }
  });

  test('walk with style compiles to traveling clip action while preserving layout', () => {
    const spec = makeSpec([
      {
        seconds: 4,
        framing: 'wide',
        focus: 'group',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'deck', do: 'walk', to: 'deckhandTo', span: 0.9, style: 'run' }],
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
        line: { actor: 'cap', text: 'Slow down!' },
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
      },
    ]);
    const { story } = compileSpec(spec);
    const deck = story.actors.find((a) => a.id === 'deck');
    const runClip = deck.actions.find((a) => a.type === 'clip' && a.id === 'run');
    expect(runClip).toBeDefined();
    expect(runClip.loop).toBe(true);
    expect(runClip.from).toBeDefined();
    expect(runClip.to).toBeDefined();
    expect(deck.actions.some((a) => a.type === 'turn')).toBe(true);
  });

  test('stationary one-shot panic and looping laugh compile with expected flags and speed', () => {
    const spec = makeSpec([
      {
        seconds: 3,
        framing: 'medium',
        focus: 'cap',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'cap', do: 'panic', at: 0.1, span: 0.2 }], // short window -> speed > 1
      },
      {
        seconds: 4,
        framing: 'wide',
        focus: 'group',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [{ actor: 'deck', do: 'laugh', at: 0.05, span: 0.8 }],
      },
      {
        seconds: 3,
        framing: 'close',
        focus: 'cap',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [],
        line: { actor: 'cap', text: 'Oh no!' },
      },
    ]);
    const { story } = compileSpec(spec);
    const capClip = story.actors.find((a) => a.id === 'cap').actions.find((a) => a.type === 'clip');
    expect(capClip.id).toBe('panic');
    expect(capClip.loop).toBe(false);
    expect(capClip.speed).toBeGreaterThan(1);
    expect(capClip.speed).toBeLessThanOrEqual(1.8);

    const deckClip = story.actors.find((a) => a.id === 'deck').actions.find((a) => a.type === 'clip');
    expect(deckClip.id).toBe('laugh');
    expect(deckClip.loop).toBe(true);
    expect(deckClip.speed).toBe(1);
  });

  test('fallBack auto-inserts getUp in next shot when actor has no clip act there', () => {
    const spec = makeSpec([
      {
        seconds: 3,
        framing: 'wide',
        focus: 'group',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'cap', do: 'fallBack', at: 0.1, span: 0.7 }],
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
        line: { actor: 'deck', text: 'You ok?' },
      },
    ]);
    const { story } = compileSpec(spec);
    const capClips = story.actors.find((a) => a.id === 'cap').actions.filter((a) => a.type === 'clip');
    expect(capClips.map((c) => c.id)).toEqual(['fallBack', 'getUp']);
    expect(capClips[1].f0).toBe(90);
    expect(capClips[1].f1).toBeLessThanOrEqual(210);
  });

  test('trims overlapping clip actions on same actor so none overlap', () => {
    const spec = makeSpec([
      {
        seconds: 4,
        framing: 'medium',
        focus: 'cap',
        side: 'center',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [
          { actor: 'cap', do: 'panic', at: 0.1, span: 0.7 },
          { actor: 'cap', do: 'facepalm', at: 0.4, span: 0.5 },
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
        line: { actor: 'deck', text: 'Done!' },
      },
    ]);
    const { story } = compileSpec(spec);
    const clips = story.actors.find((a) => a.id === 'cap').actions.filter((a) => a.type === 'clip');
    expect(clips.length).toBe(2);
    expect(clips[0].f1).toBeLessThanOrEqual(clips[1].f0);
  });

  test('voice-sync mode compiles clip acts cleanly alongside external words', () => {
    const spec = makeSpec(
      [
        {
          seconds: 2.0,
          framing: 'medium',
          focus: 'cap',
          side: 'center',
          height: 'eye',
          move: 'push',
          transition: 'cut',
          acts: [{ actor: 'cap', do: 'shrug' }],
          line: { actor: 'cap', text: 'Who knows?' },
        },
        {
          seconds: 2.0,
          framing: 'wide',
          focus: 'group',
          side: 'left',
          height: 'eye',
          move: 'drift',
          transition: 'cut',
          acts: [{ actor: 'deck', do: 'cheer' }],
        },
        {
          seconds: 2.0,
          framing: 'close',
          focus: 'deck',
          side: 'right',
          height: 'eye',
          move: 'pull',
          transition: 'cut',
          acts: [],
        },
      ],
      6.0
    );
    const voiceWords = [
      { text: 'Who', f0: 5, f1: 22 },
      { text: 'knows?', f0: 24, f1: 45 },
    ];
    const { story } = compileSpec(spec, { voice: { words: voiceWords } });
    expect(story.words).toEqual(voiceWords);
    expect(story.actors[0].actions.some((a) => a.type === 'clip' && a.id === 'shrug')).toBe(true);
    expect(story.actors[1].actions.some((a) => a.type === 'clip' && a.id === 'cheer')).toBe(true);
  });

  test('actions.ts preserves talking mouth while playing a clip with a face expression', () => {
    const member = getCastMember('captain');
    const track = {
      id: 'cap',
      castId: 'captain',
      baseFace: member.face,
      defaultAt: [0, 0, 0],
      actions: [
        {
          type: 'talk',
          f0: 0,
          f1: 60,
          words: [{ t: 'Ahoy!', f0: 0, f1: 40 }],
        },
        {
          type: 'clip',
          id: 'panic',
          f0: 0,
          f1: 40,
          at: [0, 0, 0],
          loop: false,
          speed: 1,
        },
      ],
    };
    const res = actorPose(track, 12, [0, 0, 10]);
    expect(res.face.mouth).toBe('talk');
    expect(res.face.talk).toBeDefined();
    expect(res.face.talk.w).toBeGreaterThan(0);
    expect(res.face.eyes).toBe('O');
  });
});
