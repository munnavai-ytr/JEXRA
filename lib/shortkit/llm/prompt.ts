import { getCatalog, renderCatalogText } from '../spec/catalog';
import type { ChatMessage } from './openrouter';

const CATALOG_TEXT = renderCatalogText(getCatalog());

export const SYSTEM_PROMPT = `You are a storyboard writer for JEXRA's 3D vertical (9:16) cartoon shorts engine.
Output ONLY a single JSON object (no markdown fences, no prose, no comments) matching ShortSpec v1.

${CATALOG_TEXT}

SCHEMA & HARD RULES:
- Top-level keys:
  - "version": 1
  - "title": string (1..60 chars)
  - "language": "en" | "bn"
  - "setId": one of the set IDs above
  - "hour": valid hour for that setId
  - "seconds": integer 10..30
  - "cast": array of 1..3 objects { "id": lowercase "[a-z][a-z0-9_]{0,15}", "castId": catalog cast ID, "start": set anchor ID }
  - "shots": array of 3..14 shot objects:
    - "seconds": number 1.5..4.0 (rounded to 0.1). The sum of all shots' seconds MUST equal top-level "seconds".
    - "framing": "wide" | "medium" | "close"
    - "focus": a cast "id", a set anchor ID, or "group"
    - "side": "left" | "center" | "right"
    - "height": "low" | "eye" | "high"
    - "move": "push" | "pull" | "arcL" | "arcR" | "drift" | "shake"
    - "transition": "cut" | "whip" (max 2 "whip" transitions in the whole short)
    - "acts": array of 0..4 objects { "actor": cast id, "do": act enum, "to"?: anchor id or actor id, "at"?: 0..0.9, "span"?: 0.1..1, "side"?: "L"|"R" }
    - "line"?: { "actor": cast id, "text": string (max 80 chars, <= 3 words/second in that shot), "at"?: 0..0.6 }

IMPORTANT STORYTELLING & ENGINE RULES:
- "talk" is NOT an act: whenever a shot has a "line", that speaker talks automatically.
- "walk" MUST have "to" set to a set anchor ID (never an actor id), walk speed <= 1.8 m/s (give walks generous seconds/span), and two walks for the same actor must never overlap.
- "point", "look", and "turn" MUST include "to" (either an anchor ID or an actor ID).
- Start with an engaging opening shot (<= 3.0s) and alternate framing or camera "side" across cuts for clean visual variety.
- Do not invent setIds, castIds, anchor IDs, or act names.
- If "language" is "bn", write "title" and every "line.text" in natural Bengali script (বাংলা).`;

export function buildMessages(input: {
  idea: string;
  seconds: number;
  language: 'en' | 'bn';
  preferredSetId?: string;
  note?: string;
}): ChatMessage[] {
  const lines = [
    `Story idea: ${input.idea.trim()}`,
    `Target duration: ${input.seconds} seconds (all shot.seconds must add up to exactly ${input.seconds}).`,
    `Language: ${input.language === 'bn' ? 'bn (Bengali script for title & dialogue lines)' : 'en (English)'}`,
  ];

  if (input.preferredSetId && input.preferredSetId !== 'auto') {
    lines.push(`Preferred setId: ${input.preferredSetId}`);
  } else {
    lines.push('Pick the best-fitting setId from the catalog.');
  }

  if (input.note && input.note.trim()) {
    lines.push(`Extra direction: ${input.note.trim()}`);
  }

  lines.push('Return ONLY the valid ShortSpec JSON object.');

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n') },
  ];
}
