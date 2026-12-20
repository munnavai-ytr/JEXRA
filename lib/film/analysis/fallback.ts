// Offline deterministic basic analysis used when AI is unavailable or the user skips AI.
import { computeScriptHash } from '../castLooks.ts';
import {
  FILM_ANALYSIS_LIMITS,
  type FilmCharacter,
  type FilmScene,
  type Lang,
  type ScriptAnalysis,
  type SentenceTag,
  type TimingResult,
  type VoiceAnalysis,
} from '../types.ts';

const TARGET_FALLBACK_SCENE_SEC = 18;

export interface FallbackAnalysisInput {
  scriptText: string;
  timing: TimingResult;
  voiceAnalysis?: VoiceAnalysis;
  language: Lang;
  now?: number;
}

/**
 * Produces a valid, offline-safe ScriptAnalysis without calling any LLM:
 * - Single main lead (`Hero` / `নায়ক`) wearing `captain`
 * - Contiguous 15–20 s scenes on `town-street` (`afternoon`) covering all sentences
 * - Spans the exact voice speech window when `voiceAnalysis` is provided
 */
export function fallbackAnalysis(input: FallbackAnalysisInput): ScriptAnalysis {
  const { scriptText, timing, voiceAnalysis, language } = input;
  const now = input.now ?? Date.now();
  const sentences = timing.sentences;

  const heroName = language === 'bn' ? 'নায়ক' : 'Hero';
  const heroSummary =
    language === 'bn'
      ? 'মূল চরিত্র (অফলাইন বিশ্লেষণ থেকে যোগ করা)'
      : 'Lead character (basic offline breakdown)';

  const scenes: FilmScene[] = [];
  if (sentences.length > 0) {
    const groups: number[][] = [];
    let cur: number[] = [];
    let curStart = sentences[0].start;

    for (let i = 0; i < sentences.length; i += 1) {
      cur.push(i);
      const elapsed = sentences[i].end - curStart;
      const remaining = sentences.length - 1 - i;
      if (
        elapsed >= TARGET_FALLBACK_SCENE_SEC &&
        remaining > 0 &&
        groups.length + 1 < FILM_ANALYSIS_LIMITS.maxScenes
      ) {
        groups.push(cur);
        cur = [];
        curStart = sentences[i + 1].start;
      }
    }
    if (cur.length > 0) {
      groups.push(cur);
    }

    const windowStart =
      voiceAnalysis && Number.isFinite(voiceAnalysis.speechStart)
        ? Math.max(0, voiceAnalysis.speechStart)
        : sentences[0].start;
    const windowEnd =
      voiceAnalysis && Number.isFinite(voiceAnalysis.speechEnd)
        ? Math.max(windowStart, voiceAnalysis.speechEnd)
        : sentences[sentences.length - 1].end;

    groups.forEach((idxs, idx) => {
      const start = idx === 0 ? windowStart : sentences[idxs[0]].start;
      const end =
        idx === groups.length - 1
          ? windowEnd
          : sentences[idxs[idxs.length - 1]].end;
      scenes.push({
        id: `sc${idx + 1}`,
        title: language === 'bn' ? `দৃশ্য ${idx + 1}` : `Scene ${idx + 1}`,
        start: Number(start.toFixed(3)),
        end: Number(Math.max(start, end).toFixed(3)),
        sentenceIds: idxs.map((i) => sentences[i].id),
        setId: 'town-street',
        hour: 'afternoon',
        characterIds: ['c1'],
        extras: [],
      });
    });
  }

  const hero: FilmCharacter = {
    id: 'c1',
    name: heroName,
    role: 'main',
    summary: heroSummary,
    ageHint: 'adult',
    lookId: 'captain',
    lookLocked: false,
    mentions: 0,
    sceneIds: scenes.map((s) => s.id),
    origin: 'ai',
    inScript: false,
  };

  const sentenceTags: SentenceTag[] = sentences.map((s) => ({
    sentenceId: s.id,
    characterIds: ['c1'],
  }));

  const logline =
    language === 'bn'
      ? 'মৌলিক অফলাইন বিশ্লেষণ তৈরি হয়েছে — চাইলে চরিত্র ও দৃশ্য বদলে নিন।'
      : 'Basic offline breakdown created — add or rename characters anytime.';

  const analyzedBounds: Array<[number, number]> = sentences.map((s) => [
    Math.round(s.start * 10) / 10,
    Math.round(s.end * 10) / 10,
  ]);

  return {
    v: 1,
    analyzedAt: now,
    scriptHash: computeScriptHash(scriptText, timing, analyzedBounds),
    modelId: 'fallback',
    logline,
    characters: [hero],
    scenes,
    sentenceTags,
    autoAi: true,
    source: 'fallback',
    edited: false,
    analyzedBounds,
    notes: [
      language === 'bn'
        ? 'এটি অফলাইন মৌলিক বিশ্লেষণ। পরে AI দিয়ে আবার বিশ্লেষণ করতে পারবেন।'
        : 'Using basic offline analysis. You can re-run AI analysis anytime.',
    ],
  };
}
