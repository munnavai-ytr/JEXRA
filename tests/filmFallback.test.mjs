import { describe, expect, it } from 'bun:test';
import { fallbackAnalysis } from '../lib/film/analysis/fallback.ts';

describe('film fallback analysis', () => {
  it('creates deterministic offline scenes covering all sentences with English Hero', () => {
    const timing = {
      sentences: [
        { id: 's1', text: 'One.', start: 0.5, end: 10, words: [], confidence: 0.8, snapped: true },
        { id: 's2', text: 'Two.', start: 10, end: 20, words: [], confidence: 0.8, snapped: true },
        { id: 's3', text: 'Three.', start: 20, end: 32, words: [], confidence: 0.8, snapped: true },
      ],
      quality: 'fair',
      qualityNote: '',
      analysisVersion: 1,
    };

    const res = fallbackAnalysis({
      scriptText: 'One. Two. Three.',
      timing,
      voiceAnalysis: {
        durationSec: 34,
        speechStart: 0.5,
        speechEnd: 32.5,
        pauses: [],
        peaks: [],
        noiseFloorDb: -50,
        speechDb: -18,
      },
      language: 'en',
      now: 12345,
    });

    expect(res.source).toBe('fallback');
    expect(res.modelId).toBe('fallback');
    expect(res.characters.length).toBe(1);
    expect(res.characters[0].name).toBe('Hero');
    expect(res.characters[0].lookId).toBe('captain');
    expect(res.scenes.length).toBe(2);
    expect(res.scenes[0].setId).toBe('town-street');
    expect(res.scenes[0].hour).toBe('afternoon');
    expect(res.scenes[0].start).toBe(0.5);
    expect(res.scenes[res.scenes.length - 1].end).toBe(32.5);
    expect(res.scenes.flatMap((s) => s.sentenceIds)).toEqual(['s1', 's2', 's3']);
  });

  it('uses Bangla hero label and scene titles for Bangla scripts', () => {
    const timing = {
      sentences: [{ id: 's1', text: 'একটি সকাল।', start: 0, end: 8, words: [], confidence: 0.8, snapped: false }],
      quality: 'rough',
      qualityNote: '',
      analysisVersion: 1,
    };

    const res = fallbackAnalysis({
      scriptText: 'একটি সকাল।',
      timing,
      language: 'bn',
    });

    expect(res.characters[0].name).toBe('নায়ক');
    expect(res.scenes[0].title).toBe('দৃশ্য 1');
  });
});
