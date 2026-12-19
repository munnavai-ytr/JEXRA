import { describe, expect, it } from 'bun:test';
import { normalizeAnalysis } from '../lib/film/analysis/normalize.ts';
import { scanCharacterMentions } from '../lib/film/analysis/textMatch.ts';

function makeTiming(items) {
  return {
    sentences: items.map((x, idx) => ({
      id: `s${idx + 1}`,
      text: x.text,
      start: x.start,
      end: x.end,
      words: [],
      confidence: 0.9,
      snapped: true,
    })),
    quality: 'good',
    qualityNote: 'Good pause alignment.',
    analysisVersion: 1,
  };
}

describe('film analysis textMatch & normalize', () => {
  it('counts Bangla and English inflected mentions accurately', () => {
    const bnTiming = makeTiming([
      { text: 'রহিম বন্দরে পৌঁছাল।', start: 0, end: 4 },
      { text: 'রহিমের হাতে একটি চিঠি ছিল।', start: 4.5, end: 9 },
    ]);
    const bnScan = scanCharacterMentions(
      'রহিম',
      'রহিম বন্দরে পৌঁছাল। রহিমের হাতে একটি চিঠি ছিল।',
      bnTiming.sentences
    );
    expect(bnScan.inScript).toBe(true);
    expect(bnScan.mentions).toBe(2);
    expect(bnScan.sentenceIds).toEqual(['s1', 's2']);

    const enTiming = makeTiming([
      { text: "Rahim's coat hung beside the mast.", start: 0, end: 5 },
      { text: 'The wind grew cold.', start: 5.5, end: 10 },
    ]);
    const enScan = scanCharacterMentions(
      'Rahim',
      "Rahim's coat hung beside the mast. The wind grew cold.",
      enTiming.sentences
    );
    expect(enScan.inScript).toBe(true);
    expect(enScan.mentions).toBe(1);
    expect(enScan.sentenceIds).toEqual(['s1']);
  });

  it('drops hallucinated characters and deduplicates repeated names', () => {
    const timing = makeTiming([
      { text: 'Captain Mira waved at Mina on the street.', start: 0.5, end: 12 },
      { text: 'Mira smiled and walked toward Mina.', start: 12.5, end: 24 },
    ]);
    const res = normalizeAnalysis({
      raw: {
        logline: 'Mira meets Mina.',
        characters: [
          { id: 'c1', name: 'Mira', role: 'main', suggestedLook: 'captain' },
          { id: 'c2', name: 'mira', role: 'main', suggestedLook: 'deckhand' },
          { id: 'c3', name: 'Ghost', role: 'supporting', suggestedLook: 'elder' },
          { id: 'c4', name: 'Mina', role: 'supporting', suggestedLook: 'child' },
        ],
        scenes: [
          {
            id: 'sc1',
            title: 'Street greeting',
            sentenceIds: ['s1', 's2'],
            setId: 'town-street',
            hour: 'dawn', // invalid for town-street -> clamped to afternoon
            characterIds: ['c1', 'c2', 'c3', 'c4'],
            extras: [{ label: 'Shoppers', count: 99 }],
          },
        ],
      },
      scriptText: timing.sentences.map((s) => s.text).join(' '),
      timing,
      voiceAnalysis: {
        durationSec: 25,
        speechStart: 0.5,
        speechEnd: 24,
        pauses: [],
        peaks: [],
        noiseFloorDb: -50,
        speechDb: -18,
      },
      language: 'en',
      modelId: 'test-model',
    });

    expect(res.characters.map((c) => c.name)).toEqual(['Mira', 'Mina']);
    expect(res.characters[0].mentions).toBe(2);
    expect(res.scenes.length).toBe(1);
    expect(res.scenes[0].setId).toBe('town-street');
    expect(res.scenes[0].hour).toBe('afternoon');
    expect(res.scenes[0].extras[0].count).toBe(6);
    expect(res.scenes[0].start).toBe(0.5);
    expect(res.scenes[0].end).toBe(24);
  });

  it('repairs long scenes, caps total characters at 7, and keeps scenes contiguous', () => {
    const script = 'Asha Ben Cora Dan Eli Fae Gus Hal walked through town together.';
    const timing = makeTiming([
      { text: 'Asha Ben Cora Dan Eli Fae Gus Hal walked.', start: 0, end: 12 },
      { text: 'Asha spoke loudly.', start: 12, end: 24 },
      { text: 'Ben listened closely.', start: 24, end: 36 },
      { text: 'Cora nodded softly.', start: 36, end: 48 },
      { text: 'Dan smiled brightly.', start: 48, end: 60 },
    ]);
    const res = normalizeAnalysis({
      raw: {
        characters: ['Asha', 'Ben', 'Cora', 'Dan', 'Eli', 'Fae', 'Gus', 'Hal'].map((n, i) => ({
          id: `c${i + 1}`,
          name: n,
          role: 'main',
        })),
        scenes: [
          {
            id: 'sc1',
            title: 'Whole story',
            sentenceIds: ['s1', 's2', 's3', 's4', 's5'],
            setId: 'invalid-set',
            hour: 'night',
            characterIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
          },
        ],
      },
      scriptText: script + ' ' + timing.sentences.map((s) => s.text).join(' '),
      timing,
      language: 'en',
      modelId: 'test-model',
    });

    expect(res.characters.length).toBe(7);
    expect(res.droppedCount).toBe(1);
    expect(res.characters.filter((c) => c.role === 'main').length).toBe(4);
    expect(new Set(res.characters.map((c) => c.lookId)).size).toBe(7);

    // Every sentence covered once in order
    const flatIds = res.scenes.flatMap((sc) => sc.sentenceIds);
    expect(flatIds).toEqual(['s1', 's2', 's3', 's4', 's5']);
    for (const sc of res.scenes) {
      expect(sc.setId).toBe('town-street');
      expect(sc.characterIds.length).toBeLessThanOrEqual(3);
      expect(sc.end - sc.start).toBeGreaterThanOrEqual(10);
      expect(sc.end - sc.start).toBeLessThanOrEqual(30);
    }
  });

  it('guarantees at least 1 character when LLM returns empty list', () => {
    const timing = makeTiming([{ text: 'একটি শান্ত সকাল ছিল।', start: 0, end: 8 }]);
    const res = normalizeAnalysis({
      raw: { characters: [], scenes: [] },
      scriptText: 'একটি শান্ত সকাল ছিল।',
      timing,
      language: 'bn',
      modelId: 'test-model',
    });
    expect(res.characters.length).toBe(1);
    expect(res.characters[0].name).toBe('নায়ক');
    expect(res.scenes.length).toBe(1);
  });
});
