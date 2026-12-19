import { describe, expect, it } from 'bun:test';
import { parseLlmAnalysis } from '../lib/film/analysis/schema.ts';

describe('film analysis schema parser', () => {
  it('parses clean JSON objects', () => {
    const res = parseLlmAnalysis(
      JSON.stringify({
        logline: 'Rahim searches for a missing lantern.',
        characters: [
          {
            id: 'c1',
            name: 'Rahim',
            role: 'main',
            summary: 'Brave sailor',
            ageHint: 'adult',
            suggestedLook: 'captain',
          },
        ],
        scenes: [
          {
            id: 'sc1',
            title: 'Harbor departure',
            sentenceIds: ['s1', 's2'],
            setId: 'pirate-deck',
            hour: 'dawn',
            characterIds: ['c1'],
            extras: [{ label: 'Sailors', count: 3 }],
          },
        ],
      })
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.characters?.length).toBe(1);
      expect(res.data.scenes?.[0]?.setId).toBe('pirate-deck');
    }
  });

  it('strips <think> blocks and markdown fences', () => {
    const raw = `<think>Let me analyze the story carefully.</think>\n\`\`\`json\n{"logline":"Test","characters":[{"name":"Karim"}]}\n\`\`\``;
    const res = parseLlmAnalysis(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.logline).toBe('Test');
      expect(res.data.characters?.[0]?.name).toBe('Karim');
    }
  });

  it('extracts JSON wrapped in stray prose', () => {
    const raw = 'Sure! Here is your breakdown:\n{"logline":"Prose wrapped","characters":[]}\nHope that helps.';
    const res = parseLlmAnalysis(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.logline).toBe('Prose wrapped');
    }
  });

  it('rejects non-JSON or missing object responses', () => {
    expect(parseLlmAnalysis('Sorry, I cannot do that.').ok).toBe(false);
    expect(parseLlmAnalysis('{bad json').ok).toBe(false);
  });

  it('rejects characters with empty names', () => {
    const res = parseLlmAnalysis(JSON.stringify({ characters: [{ name: '' }] }));
    expect(res.ok).toBe(false);
  });
});
