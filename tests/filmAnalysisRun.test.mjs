import { describe, expect, it } from 'bun:test';
import { ANALYSIS_MAX_TOKENS, runAnalysis } from '../lib/film/analysis/index.ts';
import { LlmError } from '../lib/shortkit/llm/openrouter.ts';

const TIMING = {
  sentences: [
    { id: 's1', text: 'Rahim walked along the pier.', start: 0, end: 12, words: [], confidence: 0.9, snapped: true },
  ],
  quality: 'good',
  qualityNote: 'Good alignment.',
  analysisVersion: 1,
};

describe('film runAnalysis orchestrator', () => {
  it('calls client.chat with streaming and generous token budget', async () => {
    let seenOpts = null;
    const client = {
      async chat(opts) {
        seenOpts = opts;
        return {
          content: JSON.stringify({
            logline: 'Rahim walks along the pier.',
            characters: [{ id: 'c1', name: 'Rahim', role: 'main', suggestedLook: 'captain' }],
            scenes: [
              {
                id: 'sc1',
                title: 'Pier walk',
                sentenceIds: ['s1'],
                setId: 'pirate-deck',
                hour: 'afternoon',
                characterIds: ['c1'],
              },
            ],
          }),
        };
      },
    };

    const res = await runAnalysis({
      client,
      modelId: 'fake-model',
      scriptText: 'Rahim walked along the pier.',
      timing: TIMING,
      language: 'en',
    });

    expect(seenOpts.stream).toBe(true);
    expect(seenOpts.maxTokens).toBe(ANALYSIS_MAX_TOKENS);
    expect(res.source).toBe('ai');
    expect(res.characters[0].name).toBe('Rahim');
  });

  it('repairs malformed JSON up to 2 retry rounds', async () => {
    let calls = 0;
    const client = {
      async chat() {
        calls += 1;
        if (calls === 1) return { content: 'not valid json at all' };
        return {
          content: JSON.stringify({
            logline: 'Fixed output.',
            characters: [{ id: 'c1', name: 'Rahim', role: 'main' }],
            scenes: [{ id: 'sc1', title: 'Pier', sentenceIds: ['s1'], setId: 'town-street', hour: 'afternoon', characterIds: ['c1'] }],
          }),
        };
      },
    };

    const res = await runAnalysis({
      client,
      modelId: 'fake-model',
      scriptText: 'Rahim walked along the pier.',
      timing: TIMING,
      language: 'en',
    });

    expect(calls).toBe(2);
    expect(res.characters[0].name).toBe('Rahim');
  });

  it('fails fast on transport/auth errors without entering repair loop', async () => {
    let calls = 0;
    const client = {
      async chat() {
        calls += 1;
        throw new LlmError('auth', 'bad key sk-TESTKEY00000000', 401);
      },
    };

    await expect(
      runAnalysis({
        client,
        modelId: 'fake-model',
        scriptText: 'Rahim walked along the pier.',
        timing: TIMING,
        language: 'en',
      })
    ).rejects.toMatchObject({ kind: 'auth', canRetry: false });
    expect(calls).toBe(1);
  });
});
