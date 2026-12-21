import { describe, expect, test } from 'bun:test';
import { basicDirect } from '../lib/film/plan/basic';

describe('fxBasic (E3)', () => {
  test('basicDirect rotates safe framings/moves, never uses ots/drone, and emits no fx', () => {
    const skeleton = Array.from({ length: 8 }, (_, i) => ({
      i,
      start: i * 2,
      end: i * 2 + 2,
      seconds: 2,
      kind: 'narration',
      text: `Beat ${i + 1}.`,
    }));
    const spec = basicDirect({
      sceneId: 's1',
      title: 'Basic Test',
      skeleton,
      cast: [
        { localId: 'a', castId: 'captain', extra: false, characterId: 'c1' },
        { localId: 'b', castId: 'deckhand', extra: false, characterId: 'c2' },
      ],
      setId: 'pirate-deck',
      hour: 'afternoon',
      language: 'en',
      seconds: 16,
    });

    expect(spec.shots.map((s) => s.framing)).toEqual([
      'wide',
      'medium',
      'close',
      'extreme',
      'wide',
      'medium',
      'close',
      'extreme',
    ]);
    expect(spec.shots.map((s) => s.move)).toEqual([
      'push',
      'arcL',
      'drift',
      'truckR',
      'craneUp',
      'zoomIn',
      'pull',
      'arcR',
    ]);
    for (const shot of spec.shots) {
      expect(shot.framing).not.toBe('ots');
      expect(shot.framing).not.toBe('drone');
      expect(shot.fx).toBeUndefined();
    }
  });
});
