import { describe, expect, test } from 'bun:test';
import { buildDirectorMessages } from '../lib/film/plan/prompt';
import { renderCatalogText } from '../lib/shortkit/spec/catalog';

describe('cameraPrompt (E3)', () => {
  test('catalog CAMERA NOTES and FX NOTES each stay <= 500 chars', () => {
    const lines = renderCatalogText().split('\n');
    const camNotes = lines.find((l) => l.startsWith('CAMERA NOTES:')) ?? '';
    const fxNotes = lines.find((l) => l.startsWith('FX NOTES:')) ?? '';
    expect(camNotes.length).toBeGreaterThan(20);
    expect(camNotes.length).toBeLessThanOrEqual(500);
    expect(fxNotes.length).toBeGreaterThan(20);
    expect(fxNotes.length).toBeLessThanOrEqual(500);
  });

  test('director prompt includes CINEMATOGRAPHY GUIDE (<=14 lines) and EFFECTS GUIDE (<=10 lines)', () => {
    const msgs = buildDirectorMessages({
      scene: { id: 's1', title: 'Test', text: 'Hello!', kind: 'action', start: 0, end: 2 },
      skeleton: [{ i: 0, start: 0, end: 2, seconds: 2, kind: 'narration', text: 'Hello!' }],
      cast: [{ localId: 'a', castId: 'captain', extra: false, characterId: 'c1' }],
      characters: [{ id: 'c1', name: 'Hero', role: 'main', lookId: 'captain' }],
      setId: 'pirate-deck',
      hour: 'afternoon',
      language: 'en',
    });
    const sys = msgs[0].content;
    const cineMatch = sys.match(/CINEMATOGRAPHY GUIDE:\n([\s\S]*?)\n\nEFFECTS GUIDE:/);
    const fxMatch = sys.match(/EFFECTS GUIDE:\n([\s\S]*?)\n\nACTING GUIDE:/);
    expect(cineMatch).not.toBeNull();
    expect(fxMatch).not.toBeNull();
    expect((cineMatch?.[1] ?? '').split('\n').length).toBeLessThanOrEqual(14);
    expect((fxMatch?.[1] ?? '').split('\n').length).toBeLessThanOrEqual(10);
  });
});
