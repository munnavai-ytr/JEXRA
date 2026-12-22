import { describe, expect, it } from 'bun:test';
import { actorPose } from '../lib/shortkit/engine/acting/actions';
import { compileSpec } from '../lib/shortkit/spec/compile';
import { normalizeSpec } from '../lib/shortkit/spec/normalize';
import { evalPropTimeline } from '../lib/shortkit/spec/propTimeline';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples';
import { ShortSpecSchema, parseSpec } from '../lib/shortkit/spec/schema';
import { validateSpec } from '../lib/shortkit/spec/validate';
import { isStoryReadyAnimClip, listStoryActClips } from '../lib/shortkit/library/animations/registry';

function assertFinitePose(pose) {
  for (const n of [...pose.hips, pose.turn, ...pose.handR, ...pose.handL, ...pose.footR.p, ...pose.footL.p]) {
    expect(Number.isFinite(n)).toBe(true);
  }
}

describe('prop-aware acts & timeline (Part B)', () => {
  it('unlocks all 8 prop animation clips as storyReady', () => {
    const propClipIds = ['pickUp', 'holdUp', 'throw', 'hitDown', 'pour', 'lookThrough', 'usePhone', 'climbLadder'];
    for (const id of propClipIds) {
      expect(isStoryReadyAnimClip(id)).toBe(true);
    }
    const storyIds = new Set(listStoryActClips().map((c) => c.id));
    for (const id of propClipIds) {
      expect(storyIds.has(id)).toBe(true);
    }
  });

  it('compiles pirate-deck loaf pickUp -> holdUp cleanly with no errors', () => {
    const spec = {
      version: 1,
      title: 'Captain Loaf',
      language: 'en',
      setId: 'pirate-deck',
      hour: 'afternoon',
      seconds: 10,
      cast: [
        { id: 'cap', castId: 'captain', start: 'captain' },
        { id: 'mate', castId: 'deckhand', start: 'deckhandTo' },
      ],
      props: [{ id: 'bread', prop: 'loaf', at: 'captain' }],
      shots: [
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'push',
          acts: [{ actor: 'cap', do: 'pickUp', to: 'bread', at: 0.1, span: 0.8 }],
          line: { actor: 'cap', text: 'Look at this loaf.' },
        },
        {
          seconds: 2.5,
          framing: 'close',
          focus: 'cap',
          move: 'push',
          acts: [{ actor: 'cap', do: 'holdUp', to: 'bread', at: 0.1, span: 0.8 }],
          line: { actor: 'cap', text: 'Fresh from the galley!' },
        },
        {
          seconds: 2.5,
          framing: 'medium',
          focus: 'mate',
          move: 'arcL',
          acts: [{ actor: 'mate', do: 'cheer', at: 0.1, span: 0.8 }],
          line: { actor: 'mate', text: 'Save me a slice!' },
        },
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'pull',
          acts: [{ actor: 'cap', do: 'wave', at: 0.2, span: 0.6 }],
        },
      ],
    };

    const parsed = parseSpec(spec);
    expect(parsed.ok).toBe(true);
    const issues = validateSpec(parsed.spec);
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);

    const { story, report } = compileSpec(parsed.spec);
    expect(report.cameraCheck.pass).toBe(true);
    expect(story.props?.length).toBe(1);
    for (let f = 0; f < story.frames; f += 5) {
      const st = evalPropTimeline(story.props[0], f);
      expect(Number.isFinite(st.pos[0])).toBe(true);
      expect(Number.isFinite(st.pos[1])).toBe(true);
      expect(Number.isFinite(st.pos[2])).toBe(true);
      for (const a of story.actors) assertFinitePose(actorPose(a, f, story.camMid));
    }
  });

  it('compiles town-street hammer holdUp -> hitDown cleanly', () => {
    const spec = {
      version: 1,
      title: 'Town Repair',
      language: 'en',
      setId: 'town-street',
      hour: 'afternoon',
      seconds: 10,
      cast: [{ id: 'fix', castId: 'mechanic', start: 'center' }],
      props: [{ id: 'tool', prop: 'hammer', heldBy: 'fix', hand: 'R' }],
      shots: [
        {
          seconds: 2.5,
          framing: 'medium',
          focus: 'fix',
          move: 'push',
          acts: [{ actor: 'fix', do: 'holdUp', to: 'tool', at: 0.1, span: 0.8 }],
          line: { actor: 'fix', text: 'I got the hammer.' },
        },
        {
          seconds: 2.5,
          framing: 'close',
          focus: 'fix',
          move: 'push',
          acts: [{ actor: 'fix', do: 'hitDown', to: 'tool', at: 0.1, span: 0.8 }],
          line: { actor: 'fix', text: 'Bang! Fixed it.' },
        },
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'pull',
          acts: [{ actor: 'fix', do: 'handsOnHips', at: 0.1, span: 0.8 }],
        },
        {
          seconds: 2.5,
          framing: 'medium',
          focus: 'fix',
          move: 'drift',
          acts: [{ actor: 'fix', do: 'nod', at: 0.2, span: 0.6 }],
        },
      ],
    };

    const parsed = parseSpec(spec);
    expect(parsed.ok).toBe(true);
    const { story, report } = compileSpec(parsed.spec);
    expect(report.cameraCheck.pass).toBe(true);
    expect(story.props?.length).toBe(1);
    for (let f = 0; f < story.frames; f += 6) {
      const st = evalPropTimeline(story.props[0], f);
      expect(Number.isFinite(st.pos[1])).toBe(true);
      assertFinitePose(actorPose(story.actors[0], f, story.camMid));
    }
  });

  it('compiles canyon-railway phone usePhone + ball throw to another actor deterministically', () => {
    const spec = {
      version: 1,
      title: 'Canyon Toss',
      language: 'en',
      setId: 'canyon-railway',
      hour: 'afternoon',
      seconds: 10,
      cast: [
        { id: 'a', castId: 'detective', start: 'platform' },
        { id: 'b', castId: 'merchant', start: 'signalPost' },
      ],
      props: [
        { id: 'ph', prop: 'phone', heldBy: 'a', hand: 'R' },
        { id: 'bl', prop: 'ball', heldBy: 'b', hand: 'R' },
      ],
      shots: [
        {
          seconds: 2.5,
          framing: 'medium',
          focus: 'a',
          move: 'push',
          acts: [{ actor: 'a', do: 'usePhone', to: 'ph', at: 0.1, span: 0.8 }],
          line: { actor: 'a', text: 'Train is arriving.' },
        },
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'drift',
          acts: [{ actor: 'b', do: 'throw', to: 'a', at: 0.15, span: 0.7 }],
          line: { actor: 'b', text: 'Catch this ball!' },
        },
        {
          seconds: 2.5,
          framing: 'close',
          focus: 'a',
          move: 'arcR',
          acts: [{ actor: 'a', do: 'jumpBack', at: 0.1, span: 0.7 }],
        },
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'pull',
          acts: [{ actor: 'b', do: 'wave', at: 0.2, span: 0.6 }],
        },
      ],
    };

    const parsed = parseSpec(spec);
    expect(parsed.ok).toBe(true);
    const { story, report } = compileSpec(parsed.spec);
    expect(report.cameraCheck.pass).toBe(true);
    expect(story.props?.length).toBe(2);

    // Determinism: forward vs shuffled evaluation
    const ballTl = story.props.find((p) => p.id === 'bl');
    expect(ballTl.segments.some((s) => s.kind === 'flying')).toBe(true);
    expect(ballTl.segments.some((s) => s.kind === 'landed')).toBe(true);

    const forward = [];
    for (let f = 0; f < story.frames; f++) forward.push(evalPropTimeline(ballTl, f));
    const indices = Array.from({ length: story.frames }, (_, i) => i).reverse();
    for (const f of indices) {
      expect(evalPropTimeline(ballTl, f)).toEqual(forward[f]);
    }

    // Never both hand-held and free-world visible on the same frame
    for (let f = 0; f < story.frames; f++) {
      const freeVisible = evalPropTimeline(ballTl, f).visible;
      const heldVisible = story.actors.some((a) =>
        (a.held ?? []).some((h) => h.prop === 'ball' && f >= h.f0 && f < h.f1)
      );
      expect(freeVisible && heldVisible).toBe(false);
    }
  });

  it('auto-fixes PROP_NOT_AVAILABLE, PROP_AUTOHELD, and THROW_NOTHING', () => {
    const spec = {
      version: 1,
      title: 'Auto Fix',
      language: 'en',
      setId: 'pirate-deck',
      hour: 'afternoon',
      seconds: 10,
      cast: [
        { id: 'a', castId: 'captain', start: 'captain' },
        { id: 'b', castId: 'deckhand', start: 'deckhandTo' },
      ],
      props: [
        { id: 'p1', prop: 'loaf', heldBy: 'a' },
        { id: 'p2', prop: 'hammer', at: 'barrel' },
      ],
      shots: [
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'push',
          acts: [
            { actor: 'b', do: 'pickUp', to: 'p1' }, // already held by a -> PROP_NOT_AVAILABLE
            { actor: 'b', do: 'throw' }, // b holds nothing -> THROW_NOTHING
          ],
        },
        {
          seconds: 2.5,
          framing: 'medium',
          focus: 'b',
          move: 'drift',
          acts: [
            { actor: 'b', do: 'hitDown', to: 'p2' }, // p2 placed -> PROP_AUTOHELD
          ],
        },
        {
          seconds: 2.5,
          framing: 'close',
          focus: 'a',
          move: 'arcL',
          acts: [{ actor: 'a', do: 'nod' }],
        },
        {
          seconds: 2.5,
          framing: 'wide',
          focus: 'group',
          move: 'pull',
          acts: [{ actor: 'a', do: 'wave' }],
        },
      ],
    };

    const { fixed } = normalizeSpec(spec);
    const codes = new Set(fixed.map((f) => f.code));
    expect(codes.has('PROP_NOT_AVAILABLE')).toBe(true);
    expect(codes.has('THROW_NOTHING')).toBe(true);
    expect(codes.has('PROP_AUTOHELD')).toBe(true);
  });

  it('keeps existing SAMPLE_SPECS compiling cleanly without props', () => {
    for (const s of SAMPLE_SPECS) {
      const { story } = compileSpec(s);
      expect(story.props).toBeUndefined();
      for (const a of story.actors) expect(a.held).toBeUndefined();
    }
  });
});
