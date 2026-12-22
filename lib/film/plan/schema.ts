// Lenient Zod schema for LLM director output (creative camera + acting only; no timing/text).
import { z } from 'zod';
import {
  ACT,
  FRAMING,
  FX_IDS,
  HEIGHT,
  INSERT_IDS,
  LIMITS,
  MOVE,
  SIDE,
  TRANSITION,
  WALK_STYLE,
  type ActSpec,
  type FxRef,
  type InsertRef,
  type PropRef,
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

const lenientPropSchema = z
  .object({
    id: safeLocalId,
    prop: z.string().min(1).max(24),
    at: z.string().min(1).max(24).optional(),
    heldBy: safeLocalId.optional(),
    hand: z.enum(['R', 'L']).optional(),
    yaw: z.coerce.number().finite().min(-360).max(360).optional(),
    scale: z.coerce.number().finite().min(0.7).max(1.6).optional(),
  })
  .transform((p): PropRef => {
    const out: PropRef = { id: p.id, prop: p.prop };
    if (p.at !== undefined) out.at = p.at;
    if (p.heldBy !== undefined) out.heldBy = p.heldBy;
    if (p.hand !== undefined) out.hand = p.hand;
    if (p.yaw !== undefined) out.yaw = p.yaw;
    if (p.scale !== undefined) out.scale = p.scale;
    return out;
  });

const lenientInsertValueSchema = z.object({
  from: z.coerce.number().finite(),
  to: z.coerce.number().finite(),
  prefix: z.string().max(6).optional(),
  suffix: z.string().max(6).optional(),
});

const lenientInsertSchema = z
  .object({
    id: z.enum(INSERT_IDS),
    text: z.string().max(80).optional(),
    lines: z.array(z.string().max(80)).max(6).optional(),
    nodes: z.array(z.string().max(40)).max(6).optional(),
    value: lenientInsertValueSchema.optional(),
    on: z.string().min(1).max(24).optional(),
    at: z.coerce.number().finite().min(0).max(0.9).optional(),
    span: z.coerce.number().finite().min(0.1).max(1).optional(),
    pos: z.enum(['top', 'center', 'bottom']).optional(),
    tone: z.enum(['info', 'warn', 'good']).optional(),
  })
  .transform((ins): InsertRef => {
    const out: InsertRef = { id: ins.id };
    if (ins.text !== undefined) out.text = ins.text;
    if (ins.lines !== undefined) out.lines = ins.lines;
    if (ins.nodes !== undefined) out.nodes = ins.nodes;
    if (ins.value !== undefined) out.value = ins.value;
    if (ins.on !== undefined) out.on = ins.on;
    if (ins.at !== undefined) out.at = ins.at;
    if (ins.span !== undefined) out.span = ins.span;
    if (ins.pos !== undefined) out.pos = ins.pos;
    if (ins.tone !== undefined) out.tone = ins.tone;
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
  insert: z
    .array(z.unknown())
    .optional()
    .transform((arr): InsertRef[] | undefined => {
      if (!Array.isArray(arr)) return undefined;
      const valid: InsertRef[] = [];
      for (const item of arr.slice(0, LIMITS.maxInsertsPerShot)) {
        const res = lenientInsertSchema.safeParse(item);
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
  props: z
    .array(z.unknown())
    .optional()
    .transform((arr): PropRef[] | undefined => {
      if (!Array.isArray(arr)) return undefined;
      const valid: PropRef[] = [];
      for (const item of arr.slice(0, LIMITS.maxProps)) {
        const res = lenientPropSchema.safeParse(item);
        if (res.success) valid.push(res.data);
      }
      return valid.length > 0 ? valid : undefined;
    }),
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
    ...(Array.isArray(rawRecord.props) ? { props: rawRecord.props } : {}),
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
