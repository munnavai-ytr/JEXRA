import { z } from 'zod';
import type { VideoSpec } from '@/lib/engine';
import { parsePlanJson, type PlanLlm, type VideoPlan } from '@/lib/engine/plan';
import type { EditContext } from './prompts';
import { detectUnsupportedEditRequest, stripControlAndAngles } from './safety';

export const EDIT_IDEAS_STORAGE_PREFIX = 'jexra:editIdeas:v1:';
export const MAX_EDIT_IDEAS = 5;
export const MAX_EDIT_IDEA_CHARS = 48;
export const IDEAS_MAX_TOKENS = 600;
export const IDEAS_TEMPERATURE = 0.7;

const RawIdeasSchema = z
  .object({
    ideas: z.array(z.string().min(1).max(120)).max(10),
  })
  .strict();

function clipIdea(text: string): string {
  const clean = stripControlAndAngles(text);
  if (!clean) return '';
  if (clean.length <= MAX_EDIT_IDEA_CHARS) return clean;
  return clean.slice(0, MAX_EDIT_IDEA_CHARS).trim();
}

export function sanitizeEditIdeas(
  raw: unknown,
  maxIdeas = MAX_EDIT_IDEAS
): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const limit = Math.max(1, Math.min(MAX_EDIT_IDEAS, Math.trunc(maxIdeas)));

  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clipped = clipIdea(item);
    if (!clipped) continue;
    if (detectUnsupportedEditRequest(clipped) !== null) continue;
    const norm = clipped.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(clipped);
    if (out.length >= limit) break;
  }

  return out;
}

export function computeEditIdeasContextHash(
  plan: VideoPlan,
  spec: VideoSpec
): string {
  const payload = JSON.stringify({
    lang: plan.language,
    title: plan.title,
    beats: plan.beats.map((b) => ({
      id: b.id,
      t: b.title,
      n: b.narration,
      v: b.visuals,
    })),
    captions: {
      mode: spec.captions.mode,
      preset: spec.captions.stylePreset ?? 'default',
      look: spec.captions.look ?? null,
    },
    voice: spec.audio.voice
      ? {
          gain: spec.audio.voice.gain,
          in: spec.audio.voice.fadeInSec ?? 0,
          out: spec.audio.voice.fadeOutSec ?? 0,
        }
      : null,
    scenes: spec.scenes.map((s) => ({
      id: s.id,
      dur: s.dur,
      n: s.nodes.length,
    })),
  });

  // Deterministic 32-bit FNV-1a hash encoded as base36
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function editIdeasStorageKey(projectId: string): string {
  const clean = projectId.trim();
  return `${EDIT_IDEAS_STORAGE_PREFIX}${clean || 'draft'}`;
}

export function parseStoredEditIdeas(
  raw: string | null | undefined,
  expectedHash: string
): string[] | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as { hash?: unknown; ideas?: unknown };
    if (rec.hash !== expectedHash) return null;
    const clean = sanitizeEditIdeas(rec.ideas);
    return clean.length > 0 ? clean : null;
  } catch {
    return null;
  }
}

export function serializeStoredEditIdeas(
  hash: string,
  ideas: readonly string[]
): string | null {
  const clean = sanitizeEditIdeas(ideas);
  if (clean.length === 0) return null;
  return JSON.stringify({ hash, ideas: clean });
}

function buildIdeasSystemPrompt(): string {
  return `You suggest short, concrete editing ideas for a user's 9:16 3D video.

OUTPUT CONTRACT:
- Return ONLY valid JSON: { "ideas": ["idea 1", "idea 2", "idea 3", "idea 4", "idea 5"] }.
- Write 5 distinct, specific, actionable ideas (each <= ${MAX_EDIT_IDEA_CHARS} characters) grounded in the actual scenes, objects, captions, narration, or voice in <PROJECT_CONTEXT>.
- Write all ideas in the video/user language specified in <LANGUAGE>.
- Vary the suggestions across look/lighting, camera, objects, captions appearance/wording, and pacing/voice where relevant.
- NEVER suggest background music, sound effects, non-9:16 aspect ratios, logos, watermarks, or separate text overlays.
- NEVER mention app button names, menus, or Editor tools.
- NEVER include emojis, angle brackets, or markdown fences.`.trim();
}

export async function generateEditIdeas(input: {
  context: EditContext;
  language: string;
  llm: PlanLlm;
  signal?: AbortSignal;
}): Promise<string[]> {
  if (input.signal?.aborted) return [];

  const lang = stripControlAndAngles(input.language || input.context.language || 'en') || 'en';
  const contextStr = JSON.stringify(input.context).slice(0, 7000);
  const userPrompt = [
    `<LANGUAGE>${lang}</LANGUAGE>`,
    '<PROJECT_CONTEXT>',
    contextStr,
    '</PROJECT_CONTEXT>',
  ].join('\n');

  try {
    const res = await input.llm.complete({
      system: buildIdeasSystemPrompt(),
      user: userPrompt,
      maxTokens: IDEAS_MAX_TOKENS,
      temperature: IDEAS_TEMPERATURE,
      json: true,
      signal: input.signal,
    });
    if (input.signal?.aborted || res.truncated) return [];
    const parsed = parsePlanJson(res.text);
    if (!parsed.ok) return [];
    const check = RawIdeasSchema.safeParse(parsed.value);
    if (!check.success) {
      if (
        parsed.value &&
        typeof parsed.value === 'object' &&
        'ideas' in parsed.value &&
        Array.isArray((parsed.value as { ideas: unknown }).ideas)
      ) {
        return sanitizeEditIdeas((parsed.value as { ideas: unknown[] }).ideas);
      }
      return [];
    }
    return sanitizeEditIdeas(check.data.ideas);
  } catch {
    return [];
  }
}
