import { describe, expect, test } from 'bun:test';
import { checkCameraTrack } from '../lib/shortkit/engine/camera/check';
import { compileSpec } from '../lib/shortkit/spec/compile';
import { getCameraLimits } from '../lib/shortkit/spec/limits';
import { FRAMING, MOVE } from '../lib/shortkit/spec/schema';

const SETS = [
  { id: 'pirate-deck', a: 'captain', b: 'deckhandTo' },
  { id: 'town-street', a: 'center', b: 'shopLeft' },
  { id: 'canyon-railway', a: 'platform', b: 'signalPost' },
];

function makeSpec(set, framing, move) {
  return {
    version: 1,
    title: 'Director Test',
    language: 'en',
    setId: set.id,
    hour: 'afternoon',
    seconds: 6.5,
    cast: [
      { id: 'a', castId: 'captain', start: set.a },
      { id: 'b', castId: 'deckhand', start: set.b },
    ],
    shots: [
      { seconds: 2.0, framing: framing === 'wide' ? 'medium' : 'wide', focus: 'group', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      {
        seconds: 2.5,
        framing,
        focus: 'a',
        ...(framing === 'ots' ? { from: 'b' } : {}),
        side: 'center',
        height: framing === 'drone' ? 'high' : 'eye',
        move,
        transition: 'cut',
        acts: [],
      },
      { seconds: 2.0, framing: framing === 'close' ? 'medium' : 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
    ],
  };
}

describe('cameraDirector (E3)', () => {
  test('all 6 framings pass checkCameraTrack across all 3 sets', () => {
    for (const set of SETS) {
      const box = getCameraLimits(set.id);
      for (const framing of FRAMING) {
        const { story } = compileSpec(makeSpec(set, framing, 'drift'), { voice: { words: [] } });
        const check = checkCameraTrack(story.track, box, story.frames);
        expect(check.pass).toBe(true);
      }
    }
  });

  test('all 17 moves pass checkCameraTrack across all 3 sets', () => {
    for (const set of SETS) {
      const box = getCameraLimits(set.id);
      for (const move of MOVE) {
        const { story } = compileSpec(makeSpec(set, 'medium', move), { voice: { words: [] } });
        const check = checkCameraTrack(story.track, box, story.frames);
        expect(check.pass).toBe(true);
      }
    }
  });
});
