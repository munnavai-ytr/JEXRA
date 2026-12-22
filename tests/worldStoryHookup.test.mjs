import { afterEach, describe, expect, test } from 'bun:test';
import {
  clearWorldSets,
  findSet,
  registerBuiltinWorlds,
  registerWorldSet,
} from '../lib/shortkit/engine/sets/registry';
import { sampleCorner, sampleRoom } from '../lib/shortkit/library/worlds';
import {
  FILM_SETS,
  getFilmSet,
  isFilmSetId,
  listFilmSets,
} from '../lib/film/castLooks';
import { buildAnalysisMessages } from '../lib/film/analysis/prompt';
import { normalizeAnalysis } from '../lib/film/analysis/normalize';
import {
  collectPlanWorldSnapshots,
  ensureWorldsRegistered,
} from '../lib/film/worlds/ensureWorlds';

afterEach(() => {
  clearWorldSets();
});

describe('worldStoryHookup', () => {
  test('listFilmSets, isFilmSetId, and getFilmSet include registered storyReady worlds while FILM_SETS stays builtin-only', () => {
    expect(FILM_SETS.length).toBe(3);
    expect(listFilmSets().length).toBe(3);

    registerBuiltinWorlds();
    const sets = listFilmSets();
    expect(sets.length).toBe(6);
    expect(isFilmSetId(sampleRoom.id)).toBe(true);
    expect(getFilmSet(sampleRoom.id).isWorld).toBe(true);
    expect(getFilmSet(sampleRoom.id).id).toBe(sampleRoom.id);

    const hidden = structuredClone(sampleCorner);
    hidden.id = 'hidden_user_world';
    hidden.source = 'user';
    hidden.storyReady = false;
    registerWorldSet(hidden);
    expect(listFilmSets().some((s) => s.id === 'hidden_user_world')).toBe(false);
    expect(isFilmSetId('hidden_user_world')).toBe(true);
    expect(getFilmSet('hidden_user_world').id).toBe('hidden_user_world');
  });

  test('buildAnalysisMessages lists story worlds and caps custom worlds at 12', () => {
    registerBuiltinWorlds();
    for (let i = 0; i < 15; i += 1) {
      const w = structuredClone(sampleRoom);
      w.id = `cap_world_${String(i).padStart(2, '0')}`;
      w.name = `Cap World ${i}`;
      w.source = 'user';
      w.storyReady = true;
      registerWorldSet(w);
    }

    const msgs = buildAnalysisMessages({
      timing: {
        sentences: [
          { id: 's1', text: 'Maya walks into a quiet room and finds a glowing key.', start: 0, end: 6, words: [] },
          { id: 's2', text: 'She smiles and holds it up.', start: 6, end: 12, words: [] },
        ],
        duration: 12,
        words: [],
      },
      language: 'en',
    });
    const text = msgs.map((m) => m.content).join('\n');
    expect(text).toContain('town-street');
    expect(text).toContain(sampleRoom.id);
    // At most 12 world entries emitted in prompt
    const worldLines = text.match(/cap_world_\d{2}/g) ?? [];
    expect(worldLines.length).toBeLessThanOrEqual(12);
  });

  test('normalizeAnalysis falls back unknown setId to town-street with visible note', () => {
    const scriptText = 'Maya stands on the moon. She waves hello.';
    const out = normalizeAnalysis({
      raw: {
        logline: 'Test story.',
        characters: [{ id: 'c1', name: 'Maya', role: 'main', summary: 'Curious kid', ageHint: 'child', suggestedLook: 'kid' }],
        scenes: [
          {
            id: 'sc1',
            title: 'Scene 1',
            sentenceIds: ['s1', 's2'],
            setId: 'nonexistent_moon_base',
            hour: 'afternoon',
            characterIds: ['c1'],
            mood: 'warm',
          },
        ],
        sentenceTags: [
          { sentenceId: 's1', speakerId: 'c1', characterIds: ['c1'] },
          { sentenceId: 's2', speakerId: 'c1', characterIds: ['c1'] },
        ],
      },
      scriptText,
      timing: {
        sentences: [
          { id: 's1', start: 0, end: 5, text: 'Maya stands on the moon.', words: [] },
          { id: 's2', start: 5, end: 10, text: 'She waves hello.', words: [] },
        ],
        duration: 10,
        words: [],
      },
      voiceAnalysis: null,
      language: 'en',
      modelId: 'test-model',
    });

    expect(out.scenes[0].setId).toBe('town-street');
    expect(out.notes.some((n) => n.includes('nonexistent_moon_base'))).toBe(true);
  });

  test('collectPlanWorldSnapshots embeds used worlds and ensureWorldsRegistered restores them', () => {
    const custom = structuredClone(sampleCorner);
    custom.id = 'snap_market_01';
    custom.source = 'user';
    custom.storyReady = true;
    registerWorldSet(custom);

    const snaps = collectPlanWorldSnapshots([
      'town-street',
      'snap_market_01',
      'snap_market_01',
    ]);
    expect(snaps.length).toBe(1);
    expect(snaps[0].id).toBe('snap_market_01');

    clearWorldSets();
    expect(findSet('snap_market_01')).toBeUndefined();

    ensureWorldsRegistered(snaps);
    expect(findSet('snap_market_01')?.id).toBe('snap_market_01');
  });
});
