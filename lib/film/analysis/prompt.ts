// Compact prompt builder for N2 script analysis.
// Privacy contract: sends ONLY timed sentence IDs/timings/text and the read-only catalog.
// Never sends voice audio, filenames, device info, or user keys.
import type { ChatMessage } from '../../shortkit/llm/openrouter.ts';
import { CAST_LOOKS, listFilmSets } from '../castLooks.ts';
import type { Lang, TimingResult } from '../types.ts';

function formatCatalog(): string {
  const castLines = CAST_LOOKS.map((c) => `- ${c.id} (${c.ageHint}): ${c.blurb}`).join('\n');
  const allSets = listFilmSets();
  const builtins = allSets.filter((s) => !s.isWorld);
  const worlds = allSets.filter((s) => s.isWorld).slice(0, 32);
  const setLines = [
    ...builtins.map((s) => `- ${s.id} [hours: ${s.hours.join(' | ')}]: ${s.blurb}`),
    ...worlds.map((w) => {
      const tags = (w.tags ?? []).slice(0, 6).join(',');
      const hours = w.hours.join('/');
      const raw = `- ${w.id} | ${w.name} | ${tags} | ${hours}`;
      return raw.length > 110 ? `${raw.slice(0, 107)}...` : raw;
    }),
  ].join('\n');
  const worldRule =
    worlds.length > 0
      ? '\nRule: pick the location whose tags best match the place described in the scene; prefer a ready-made match over the 3 legacy sets; never invent ids.'
      : '';
  return `AVAILABLE LOOKS (pick distinct ids when possible):\n${castLines}\n\nAVAILABLE SETS (use only listed hours):\n${setLines}${worldRule}`;
}

export function buildAnalysisMessages(args: {
  timing: TimingResult;
  language: Lang;
  repairError?: string;
  previousRaw?: string;
}): ChatMessage[] {
  const { timing, language, repairError, previousRaw } = args;
  const langLabel = language === 'bn' ? 'Bangla (keep names/titles in Bangla as written)' : 'English';

  const system = [
    'You are a careful film script breakdown assistant.',
    'Read the timed voice-over sentences and return ONLY a single valid JSON object (no prose, no markdown fences).',
    'Rules:',
    '1. Extract ONLY characters explicitly named or clearly described in the script. Never invent characters.',
    '2. Keep each character name in its original script language (do not translate Bangla names to English or vice versa).',
    '3. Mark recurring central figures as role="main" (max 4), others as role="supporting" (max 3). Total max 7 characters.',
    '4. For each character pick the best matching suggestedLook from AVAILABLE LOOKS.',
    '5. Group ALL sentences in order into contiguous scenes (typically 10–30 seconds each, max 8 scenes). Every sentenceId must appear in exactly one scene.',
    '6. For each scene pick one setId and one valid hour from AVAILABLE SETS, list up to 3 characterIds shown on screen, and optionally suggest background crowd groups in extras (count 1–6).',
    '7. Keep logline <= 140 chars, each summary <= 80 chars, and each scene title 3–6 words.',
    `Language: ${langLabel}.`,
    '',
    formatCatalog(),
    '',
    'Exact JSON shape:',
    '{"logline":"...","characters":[{"id":"c1","name":"...","role":"main|supporting","summary":"...","ageHint":"child|adult|elder","suggestedLook":"captain"}],"scenes":[{"id":"sc1","title":"...","sentenceIds":["s1","s2"],"setId":"town-street","hour":"afternoon","characterIds":["c1"],"extras":[{"label":"Shoppers","count":3}],"mood":"warm"}],"sentenceTags":[{"sentenceId":"s1","speakerId":"c1","characterIds":["c1"]}]}',
  ].join('\n');

  const lines = timing.sentences.map(
    (s) => `${s.id} [${s.start.toFixed(1)}s-${s.end.toFixed(1)}s]: ${s.text}`
  );
  const userContent = [
    'Timed script sentences:',
    ...lines,
    '',
    'Return ONLY the JSON object.',
  ].join('\n');

  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
  ];

  if (repairError && previousRaw) {
    messages.push({
      role: 'assistant',
      content: previousRaw.slice(0, 6000),
    });
    messages.push({
      role: 'user',
      content: `Your previous response could not be parsed (${repairError}). Return ONLY the corrected valid JSON object matching the exact shape.`,
    });
  }

  return messages;
}
