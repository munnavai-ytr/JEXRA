import { FX_IDS } from '../library/fx/types';
import { INSERT_IDS } from '../library/inserts/types';
import { z } from 'zod';
import type { SpecIssue } from './issues';

export { FX_IDS, INSERT_IDS };

export const SPEC_VERSION = 1 as const;

export const LIMITS = {
  minSeconds: 10,
  maxSeconds: 30,
  minShots: 3,
  maxShots: 14,
  minShotSec: 1.5,
  maxShotSec: 4.0,
  maxActors: 3,
  maxTitle: 60,
  maxLineChars: 80,
  maxWordsPerSecond: 3.0,
  maxActsPerShot: 4,
  maxNote: 160,
  maxWhips: 4,
  maxFxPerShot: 2,
  maxProps: 4,
  maxInsertsPerShot: 1,
  maxInserts: 5,
} as const;

export const FRAMING = ['wide', 'medium', 'close', 'extreme', 'drone', 'ots'] as const;
export const SIDE = ['left', 'center', 'right'] as const;
export const HEIGHT = ['low', 'eye', 'high'] as const;
export const MOVE = [
  'push',
  'pull',
  'arcL',
  'arcR',
  'drift',
  'shake',
  'truckL',
  'truckR',
  'craneUp',
  'craneDown',
  'zoomIn',
  'zoomOut',
  'dutch',
  'handheld',
  'orbit',
  'punch',
  'dollyZoom',
] as const;
export const TRANSITION = ['cut', 'whip'] as const;
export const WALK_STYLE = ['run', 'sneak', 'crawl'] as const;
export type WalkStyle = (typeof WALK_STYLE)[number];

// "talk" is NOT an act: the speaker of a shot's line talks automatically.
// Keep the classic 8 acts FIRST in exact order for backward compatibility.
export const ACT = [
  'walk',
  'point',
  'look',
  'turn',
  'wave',
  'nod',
  'shakeHead',
  'carry',
  // Gesture clips (11)
  'shrug',
  'thinking',
  'handsOnHips',
  'armsCrossed',
  'clap',
  'cheer',
  'salute',
  'bow',
  'pointForward',
  'beckon',
  'facepalm',
  // Reaction clips (7)
  'panic',
  'jumpBack',
  'laugh',
  'angryFist',
  'cry',
  'freezeShock',
  'dizzy',
  // Interaction clips without props (3)
  'push',
  'pull',
  'pressButton',
  // Posture clips (2)
  'crouch',
  'duck',
  // Fall & recovery clips (4)
  'fallBack',
  'trip',
  'diveCover',
  'getUp',
  // Prop-aware acts (9)
  'pickUp',
  'holdUp',
  'throw',
  'hitDown',
  'pour',
  'lookThrough',
  'usePhone',
  'climbLadder',
  'drop',
] as const;

const localId = z.string().regex(/^[a-z][a-z0-9_]{0,15}$/);

export const FxRefSchema = z.object({
  id: z.enum(FX_IDS),
  on: z.string().min(1).max(24).optional(),
  at: z.number().min(0).max(0.95).optional(),
  span: z.number().min(0.05).max(1).optional(),
  intensity: z.number().min(0.2).max(1.5).optional(),
});

export const PropRefSchema = z.object({
  id: localId,
  prop: z.string().min(1).max(24),
  at: z.string().min(1).max(24).optional(),
  heldBy: localId.optional(),
  hand: z.enum(['R', 'L']).optional(),
  yaw: z.number().finite().min(-360).max(360).optional(),
  scale: z.number().finite().min(0.7).max(1.6).optional(),
});

export const InsertValueSchema = z.object({
  from: z.number().finite(),
  to: z.number().finite(),
  prefix: z.string().max(6).optional(),
  suffix: z.string().max(6).optional(),
});

export const InsertRefSchema = z.object({
  id: localId.pipe(z.enum(INSERT_IDS)),
  text: z.string().max(80).optional(),
  lines: z.array(z.string().max(80)).max(6).optional(),
  nodes: z.array(z.string().max(40)).max(6).optional(),
  value: InsertValueSchema.optional(),
  on: z.string().min(1).max(24).optional(),
  at: z.number().finite().min(0).max(0.9).optional(),
  span: z.number().finite().min(0.1).max(1).optional(),
  pos: z.enum(['top', 'center', 'bottom']).optional(),
  tone: z.enum(['info', 'warn', 'good']).optional(),
});

export const ActSchema = z.object({
  actor: localId,
  do: z.enum(ACT),
  to: z.string().min(1).max(24).optional(), // anchor id or actor id (required for walk/point/look/turn)
  at: z.number().min(0).max(0.9).optional(), // start, fraction of the shot
  span: z.number().min(0.1).max(1).optional(), // length, fraction of the shot
  side: z.enum(['L', 'R']).optional(), // for point/wave/carry
  style: z.enum(WALK_STYLE).optional(), // for walk: run | sneak | crawl
});

export const LineSchema = z.object({
  actor: localId,
  text: z.string().min(1).max(LIMITS.maxLineChars),
  at: z.number().min(0).max(0.6).optional(), // start, fraction of the shot (default 0.08)
});

export const ShotSchema = z.object({
  seconds: z.number().min(LIMITS.minShotSec).max(LIMITS.maxShotSec),
  framing: z.enum(FRAMING),
  focus: z.string().min(1).max(24), // an actor id, an anchor id, or "group"
  from: localId.optional(), // actor id whose shoulder "ots" looks over
  side: z.enum(SIDE).default('center'),
  height: z.enum(HEIGHT).default('eye'),
  move: z.enum(MOVE),
  transition: z.enum(TRANSITION).default('cut'), // how this shot is entered (ignored for shot 0)
  acts: z.array(ActSchema).max(LIMITS.maxActsPerShot).default([]),
  line: LineSchema.optional(),
  fx: z.array(FxRefSchema).max(LIMITS.maxFxPerShot).optional(),
  insert: z.array(InsertRefSchema).max(LIMITS.maxInsertsPerShot).optional(),
});

export const CastEntrySchema = z.object({
  id: localId, // local actor id used inside shots
  castId: z.string().min(1).max(24), // catalog cast id
  start: z.string().min(1).max(24), // anchor id where the actor starts
});

export const ShortSpecSchema = z.object({
  version: z.literal(SPEC_VERSION),
  title: z.string().min(1).max(LIMITS.maxTitle),
  language: z.enum(['en', 'bn']),
  setId: z.string().min(1).max(24),
  hour: z.enum(['afternoon', 'night', 'dawn']),
  seconds: z.number().min(4.5).max(LIMITS.maxSeconds),
  cast: z.array(CastEntrySchema).min(1).max(LIMITS.maxActors),
  props: z.array(PropRefSchema).max(LIMITS.maxProps).optional(),
  shots: z.array(ShotSchema).min(LIMITS.minShots).max(LIMITS.maxShots),
  note: z.string().max(LIMITS.maxNote).optional(),
});

export type FxRef = z.infer<typeof FxRefSchema>;
export type PropRef = z.infer<typeof PropRefSchema>;
export type InsertRef = z.infer<typeof InsertRefSchema>;
export type ActSpec = z.infer<typeof ActSchema>;
export type LineSpec = z.infer<typeof LineSchema>;
export type ShotSpec = z.infer<typeof ShotSchema>;
export type CastEntrySpec = z.infer<typeof CastEntrySchema>;
export type ShortSpec = z.infer<typeof ShortSpecSchema>;

export function formatZodPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  let out = '';
  for (const seg of path) {
    if (typeof seg === 'number') {
      out += `[${seg}]`;
    } else {
      const key = String(seg);
      out += out.length === 0 ? key : `.${key}`;
    }
  }
  return out;
}

export function parseSpec(
  raw: unknown
): { ok: true; spec: ShortSpec } | { ok: false; issues: SpecIssue[] } {
  const res = ShortSpecSchema.safeParse(raw);
  if (res.success) {
    return { ok: true, spec: res.data };
  }
  const issues: SpecIssue[] = res.error.issues.map((zi) => ({
    code: `SCHEMA_${String(zi.code).toUpperCase()}`,
    severity: 'error',
    path: formatZodPath(zi.path),
    message: zi.message,
  }));
  return { ok: false, issues };
}
