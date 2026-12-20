import { describe, expect, it } from 'bun:test';
import { assignCast, swapCharacterLook } from '../lib/film/analysis/cast.ts';
import {
  applyAddCharacter,
  applyPatchCharacter,
  applyRemoveCharacter,
  applySceneLocation,
  applySetAutoAi,
} from '../lib/film/reducerHelpers.ts';

function baseAnalysis() {
  return {
    v: 1,
    analyzedAt: 1000,
    scriptHash: 'h1',
    modelId: 'test-model',
    logline: 'Test story',
    characters: [
      {
        id: 'c1',
        name: 'Rahim',
        role: 'main',
        summary: 'Ship captain',
        ageHint: 'adult',
        lookId: 'captain',
        lookLocked: false,
        mentions: 3,
        sceneIds: ['sc1'],
        origin: 'ai',
        inScript: true,
      },
      {
        id: 'c2',
        name: 'Mina',
        role: 'supporting',
        summary: 'Little girl',
        ageHint: 'child',
        lookId: 'child',
        lookLocked: false,
        mentions: 1,
        sceneIds: ['sc1'],
        origin: 'ai',
        inScript: true,
      },
    ],
    scenes: [
      {
        id: 'sc1',
        title: 'Harbor',
        start: 0,
        end: 15,
        sentenceIds: ['s1'],
        setId: 'pirate-deck',
        hour: 'night',
        characterIds: ['c1', 'c2'],
        extras: [],
      },
    ],
    sentenceTags: [{ sentenceId: 's1', characterIds: ['c1', 'c2'] }],
    autoAi: true,
    source: 'ai',
  };
}

describe('film cast assignment & reducer helpers', () => {
  it('assigns distinct looks and respects locked characters', () => {
    const input = [
      {
        id: 'c1',
        name: 'Old Sage',
        role: 'main',
        summary: 'Wise grandfather',
        ageHint: 'elder',
        lookId: 'captain',
        lookLocked: true,
        mentions: 1,
        sceneIds: [],
        origin: 'ai',
        inScript: true,
      },
      {
        id: 'c2',
        name: 'Captain Joe',
        role: 'main',
        summary: 'Leader of the ship',
        ageHint: 'adult',
        lookId: 'captain',
        lookLocked: false,
        mentions: 5,
        sceneIds: [],
        origin: 'ai',
        inScript: true,
      },
    ];
    const { characters, dropped } = assignCast(input, {
      suggestions: { c2: 'captain' },
    });
    expect(dropped.length).toBe(0);
    expect(characters.find((c) => c.id === 'c1')?.lookId).toBe('captain');
    expect(characters.find((c) => c.id === 'c2')?.lookId).not.toBe('captain');
  });

  it('swaps looks cleanly when assigning an already used look', () => {
    const swapped = swapCharacterLook(baseAnalysis().characters, 'c1', 'child', true);
    expect(swapped.find((c) => c.id === 'c1')?.lookId).toBe('child');
    expect(swapped.find((c) => c.id === 'c1')?.lookLocked).toBe(true);
    expect(swapped.find((c) => c.id === 'c2')?.lookId).toBe('captain');
  });

  it('supports adding, patching, removing, Auto AI toggle, and scene location clamping', () => {
    let a = baseAnalysis();
    const timing = {
      sentences: [{ id: 's1', text: 'Rahim met Mina.', start: 0, end: 15, words: [], confidence: 1, snapped: true }],
      quality: 'good',
      qualityNote: '',
      analysisVersion: 1,
    };

    const addRes = applyAddCharacter(a, { name: 'Karim', role: 'supporting' }, 'Rahim met Mina.', timing);
    expect(addRes.error).toBeUndefined();
    expect(addRes.addedId).toBeTruthy();
    a = addRes.analysis;
    const karim = a.characters.find((c) => c.id === addRes.addedId);
    expect(karim?.inScript).toBe(false);
    expect(new Set(a.characters.map((c) => c.lookId)).size).toBe(3);

    const patchRes = applyPatchCharacter(a, 'c1', { lookId: 'detective', lookLocked: true }, 'Rahim met Mina.', timing);
    expect(patchRes.error).toBeUndefined();
    a = patchRes.analysis;
    expect(a.characters.find((c) => c.id === 'c1')?.lookId).toBe('detective');

    a = applySetAutoAi(a, false);
    expect(a.autoAi).toBe(false);
    a = applySetAutoAi(a, true);
    expect(a.autoAi).toBe(true);
    expect(a.characters.find((c) => c.id === 'c1')?.lookId).toBe('detective');

    // canyon-railway does not support 'night' -> clamps to 'afternoon'
    a = applySceneLocation(a, 'sc1', 'canyon-railway', 'night');
    expect(a.scenes[0].setId).toBe('canyon-railway');
    expect(a.scenes[0].hour).toBe('afternoon');

    // Removing leaves >= 1 character
    a = applyRemoveCharacter(a, 'c2');
    expect(a.characters.some((c) => c.id === 'c2')).toBe(false);
    a = applyRemoveCharacter(a, addRes.addedId);
    expect(a.characters.length).toBe(1);
    a = applyRemoveCharacter(a, 'c1');
    expect(a.characters.length).toBe(1);
  });
});
