// Lenient Zod schema for LLM director output (creative camera + acting only; no timing/text).
import { z } from 'zod';
import {
  ACT,
  FRAMING,
  FX_IDS,
  HEIGHT,
  LIMITS,
  MOVE,
  SIDE,
  TRANSITION,
  WALK_STYLE,
  type ActSpec,
  type FxRef,
} from '../../shortkit/spec/schema.ts';
import { extractJson } from '../../shortkit/llm/extractJson.ts';

const safeLocalId = z.string().regex(/^[a-z][a-z0-9_]{0,15}$/);

const lenientActSchema = z
  .object({
    actor: safeLocalId,
    do: z.enum(ACT),
    to: z.string().min(1).max(24).optional(),
    at: z.coerce.number().finite().min(0).max(0.9).optional(),
    span: z.coerce.number().finite().min(0.1).max(1).optional(),
    side: z.enum(['L', 'R']).optional(),
    style: z.enum(WALK_STYLE).optional(),
  })
  .transform((a): ActSpec => {
    const out: ActSpec = { actor: a.actor, do: a.do };
    if (a.to !== undefined) out.to = a.to;
    if (a.at !== undefined) out.at = a.at;
    if (a.span !== undefined) out.span = a.span;
    if (a.side !== undefined) out.side = a.side;
    if (a.style !== undefined && a.do === 'walk') out.style = a.style;
    return out;
  });

const lenientFxSchema = z
  .object({
    id: z.enum(FX_IDS),
    on: z.string().min(1).max(24).optional(),
    at: z.coerce.number().finite().min(0).max(0.95).optional(),
    span: z.coerce.number().finite().min(0.05).max(1).optional(),
    intensity: z.coerce.number().finite().min(0.2).max(1.5).optional(),
  })
  .transform((f): FxRef => {
    const out: FxRef = { id: f.id };
    if (f.on !== undefined) out.on = f.on;
    if (f.at !== undefined) out.at = f.at;
    if (f.span !== undefined) out.span = f.span;
    if (f.intensity !== undefined) out.intensity = f.intensity;
    return out;
  });

export const DirectorShotSchema = z.object({
  i: z.coerce.number().int().min(0).max(LIMITS.maxShots - 1),
  framing: z.enum(FRAMING).catch('medium'),
  focus: z.string().min(1).max(24).catch('group'),
  from: safeLocalId.optional().catch(undefined),
  side: z.enum(SIDE).optional(),
  height: z.enum(HEIGHT).optional(),
  move: z.enum(MOVE).catch('drift'),
  transition: z.enum(TRANSITION).optional(),
  acts: z
    .array(z.unknown())
    .optional()
    .transform((arr) => {
      if (!Array.isArray(arr)) return [];
      const valid: ActSpec[] = [];
      for (const item of arr.slice(0, LIMITS.maxActsPerShot)) {
        const res = lenientActSchema.safeParse(item);
        if (res.success) valid.push(res.data);
      }
      return valid;
    }),
  fx: z
    .array(z.unknown())
    .optional()
    .transform((arr): FxRef[] | undefined => {
      if (!Array.isArray(arr)) return undefined;
      const valid: FxRef[] = [];
      for (const item of arr.slice(0, LIMITS.maxFxPerShot)) {
        const res = lenientFxSchema.safeParse(item);
        if (res.success) valid.push(res.data);
      }
      return valid.length > 0 ? valid : undefined;
    }),
});

export const DirectorOutputSchema = z.object({
  starts: z
    .record(z.string(), z.string().min(1).max(24))
    .optional()
    .default({}),
  shots: z.array(DirectorShotSchema).max(LIMITS.maxShots * 2),
});

export type DirectorShot = z.infer<typeof DirectorShotSchema>;
export type DirectorOutput = z.infer<typeof DirectorOutputSchema>;

export function parseDirectorOutput(
  rawText: string
): { ok: true; data: DirectorOutput } | { ok: false; error: string } {
  const extracted = extractJson(rawText);
  if (!extracted.ok) {
    return { ok: false, error: extracted.error };
  }
  const obj = extracted.value;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Director output must be a JSON object.' };
  }

  // Filter unknown shot entries tolerantly before strict shot validation
  const rawRecord = obj as Record<string, unknown>;
  const startsRaw: Record<string, string> = {};
  if (rawRecord.starts && typeof rawRecord.starts === 'object' && !Array.isArray(rawRecord.starts)) {
    for (const [k, v] of Object.entries(rawRecord.starts as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim().length > 0 && k.length <= 16) {
        startsRaw[k.trim()] = v.trim().slice(0, 24);
      }
    }
  }

  const parsed = DirectorOutputSchema.safeParse({
    starts: startsRaw,
    shots: Array.isArray(rawRecord.shots) ? rawRecord.shots : [],
  });

  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: first
        ? `Invalid director JSON at ${first.path.join('.') || '(root)'}: ${first.message}`
        : 'Invalid director JSON structure.',
    };
  }

  return { ok: true, data: parsed.data };
}
