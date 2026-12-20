import { describe, expect, it } from 'bun:test';
import { computeScriptHash, effectiveScriptHash } from '../lib/film/castLooks.ts';
import {
  applyAddCharacter,
  applyPatchCharacter,
  applySceneLocation,
  clampStepForDraft,
  hasManualCharacterEdits,
} from '../lib/film/reducerHelpers.ts';

function makeTiming(bounds = [[0, 6], [6, 14]]) {
  return {
    sentences: [
      { id: 's1', text: 'Rahim opened the door.', start: bounds[0][0], end: bounds[0][1], words: [], confidence: 0.9, snapped: true },
      { id: 's2', text: 'Mina smiled warmly.', start: bounds[1][0], end: bounds[1][1], words: [], confidence: 0.9, snapped: true },
    ],
    quality: 'good',
    qualityNote: 'Clean breaks',
    analysisVersion: 1,
  };
}

function makeAnalysis(chars, analyzedBounds = [[0, 6], [6, 14]]) {
  return {
    v: 1,
    analyzedAt: 1000,
    scriptHash: computeScriptHash('Rahim opened the door. Mina smiled warmly.', makeTiming()),
    modelId: 'test-model',
    logline: 'Test story',
    characters: chars,
    scenes: [
      {
        id: 'sc1',
        title: 'Room',
        start: 0,
        end: 14,
        sentenceIds: ['s1', 's2'],
        setId: 'town-street',
        hour: 'afternoon',
        characterIds: chars.slice(0, 3).map((c) => c.id),
        extras: [],
      },
    ],
    sentenceTags: [],
    autoAi: true,
    source: 'ai',
    edited: false,
    analyzedBounds,
  };
}

function makeChar(id, name, role, lookId, extra = {}) {
  return {
    id,
    name,
    role,
    summary: '',
    ageHint: 'adult',
    lookId,
    lookLocked: false,
    mentions: 1,
    sceneIds: ['sc1'],
    origin: 'ai',
    inScript: true,
    ...extra,
  };
}

describe('film reducer helpers, hash tolerance & step clamping', () => {
  it('enforces NFC duplicate-name check and role caps in applyPatchCharacter & applyAddCharacter', () => {
    const script = 'Rahim opened the door. Mina smiled warmly.';
    const timing = makeTiming();

    // NFC vs NFD Bangla name duplicate check
    const nfcName = '\u09b0\u09b9\u09bf\u09ae'; // রহিম (NFC)
    const nfdName = '\u09af\u09bc'; // য় in NFD
    const composedName = '\u09df'; // য় in NFC
    const analysis = makeAnalysis([
      makeChar('c1', composedName, 'main', 'captain'),
      makeChar('c2', nfcName, 'main', 'deckhand'),
      makeChar('c3', 'Lead 3', 'main', 'merchant'),
      makeChar('c4', 'Lead 4', 'main', 'mechanic'),
      makeChar('c5', 'Sup 1', 'supporting', 'detective'),
      makeChar('c6', 'Sup 2', 'supporting', 'child'),
      makeChar('c7', 'Sup 3', 'supporting', 'elder'),
    ]);

    // Empty name rejected
    const emptyRes = applyPatchCharacter(analysis, 'c2', { name: '   ' }, script, timing);
    expect(emptyRes.error).toBeTruthy();

    // Duplicate NFC/NFD name rejected
    const dupRes = applyPatchCharacter(analysis, 'c2', { name: nfdName }, script, timing);
    expect(dupRes.error).toBeTruthy();

    // Promoting supporting -> main when 4 mains exist fails cleanly
    const capPromote = applyPatchCharacter(analysis, 'c5', { role: 'main' }, script, timing);
    expect(capPromote.error).toBeTruthy();
    expect(capPromote.analysis.characters.find((c) => c.id === 'c5')?.role).toBe('supporting');

    // Total cap blocks applyAddCharacter when 7 exist
    const capAddTotal = applyAddCharacter(analysis, { name: 'Extra', role: 'supporting' }, script, timing);
    expect(capAddTotal.addedId).toBeNull();
    expect(capAddTotal.error).toBeTruthy();

    // Role cap blocks adding 5th main when <7 total
    const fiveChars = makeAnalysis([
      makeChar('c1', 'A', 'main', 'captain'),
      makeChar('c2', 'B', 'main', 'deckhand'),
      makeChar('c3', 'C', 'main', 'merchant'),
      makeChar('c4', 'D', 'main', 'mechanic'),
    ]);
    const capAddMain = applyAddCharacter(fiveChars, { name: 'E', role: 'main' }, script, timing);
    expect(capAddMain.addedId).toBeNull();
    expect(capAddMain.error).toBeTruthy();
  });

  it('tracks edited flag for manual character and scene edits', () => {
    const analysis = makeAnalysis([makeChar('c1', 'Rahim', 'main', 'captain')]);
    expect(hasManualCharacterEdits(analysis)).toBe(false);

    const moved = applySceneLocation(analysis, 'sc1', 'pirate-deck', 'night');
    expect(moved.edited).toBe(true);
    expect(hasManualCharacterEdits(moved)).toBe(true);
  });

  it('tolerates < 0.5s timing nudges in effectiveScriptHash and invalidates >= 0.5s or text edits', () => {
    const script = 'Rahim opened the door. Mina smiled warmly.';
    const origTiming = makeTiming([[0, 6], [6, 14]]);
    const analysis = makeAnalysis([makeChar('c1', 'Rahim', 'main', 'captain')], [[0, 6], [6, 14]]);
    const origHash = computeScriptHash(script, origTiming);
    expect(analysis.scriptHash).toBe(origHash);

    // Small 0.3s nudge stays valid
    const smallNudge = makeTiming([[0, 6.3], [6.3, 14]]);
    expect(effectiveScriptHash(script, smallNudge, analysis)).toBe(origHash);

    // Large 0.7s nudge invalidates
    const largeNudge = makeTiming([[0, 6.7], [6.7, 14]]);
    expect(effectiveScriptHash(script, largeNudge, analysis)).not.toBe(origHash);

    // Script text edit invalidates even with identical timing
    expect(effectiveScriptHash(`${script} Wait.`, origTiming, analysis)).not.toBe(origHash);
  });

  it('clamps draft step to prerequisites in clampStepForDraft', () => {
    const script = 'Rahim opened the door. Mina smiled warmly.';
    const timing = makeTiming();
    const analysis = makeAnalysis([makeChar('c1', 'Rahim', 'main', 'captain')]);

    // Missing voice -> forces 'voice' even if stored step is 'plan'
    expect(
      clampStepForDraft({
        v: 1,
        id: 'd1',
        createdAt: 1,
        updatedAt: 1,
        step: 'plan',
        scriptText: script,
        language: 'en',
        languageAuto: true,
      })
    ).toBe('voice');

    // Voice ready, unconfirmed characters -> forces 'characters' instead of 'plan'
    const baseReady = {
      v: 1,
      id: 'd2',
      createdAt: 1,
      updatedAt: 1,
      step: 'plan',
      scriptText: script,
      language: 'en',
      languageAuto: true,
      voice: {
        fileName: 'a.mp3',
        mime: 'audio/mpeg',
        sizeBytes: 1000,
        durationSec: 14,
        sampleRate: 16000,
        channels: 1,
        assetKey: 'k1',
      },
      voiceAnalysis: {
        durationSec: 14,
        speechStart: 0,
        speechEnd: 14,
        pauses: [],
        peaks: [0.5],
        noiseFloorDb: -50,
        speechDb: -18,
      },
      timing,
      analysis,
      characterStepConfirmed: false,
    };
    expect(clampStepForDraft(baseReady)).toBe('characters');

    // Confirmed + matching hash -> keeps 'plan'
    expect(clampStepForDraft({ ...baseReady, characterStepConfirmed: true })).toBe('plan');

    // Confirmed + stale hash -> falls back to 'characters'
    expect(
      clampStepForDraft({
        ...baseReady,
        characterStepConfirmed: true,
        scriptText: `${script} Extra sentence added here.`,
      })
    ).toBe('characters');
  });
});
