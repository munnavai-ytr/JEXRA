import { z } from 'zod';
import {
  CAPTION_ANIM_SPEED_MAX,
  CAPTION_ANIM_SPEED_MIN,
  CaptionAnimOutSchema,
  CaptionAnimSchema,
  CaptionBoxSchema,
  CaptionFontSchema,
  CaptionOutlineSchema,
  ENGINE_LIMITS,
  HEX_REGEX,
  SPEC_BOUNDS,
  validateSpec,
  type Behavior,
  type ModuleRegistry,
  type Scene,
  type SpecNode,
  type Vec3Anim,
  type VideoSpec,
} from '@/lib/engine';
import { lintDirectedScene } from '@/lib/engine/director';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  CAPTION_COLORS,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  MAX_CAPTION_STYLE_ID_LEN,
} from '@/lib/render3d/captions';
import { applyAiCaptionLook, applyAiCaptionStyle } from './aiCaptionOps';
import { applyAiVoiceFade, applyAiVoiceVolume } from './aiVoiceOps';

export const MAX_PATCH_OPS = 12;

export const LIGHT_MOODS = [
  'day',
  'night',
  'warm',
  'cool',
  'dramatic',
  'bright',
  'dim',
] as const;
export type LightMood = (typeof LIGHT_MOODS)[number];

export const CAMERA_FRAMINGS = ['close', 'medium', 'wide'] as const;
export type CameraFraming = (typeof CAMERA_FRAMINGS)[number];

export const CAMERA_MOVES = ['static', 'dolly_in', 'dolly_out', 'orbit', 'pan'] as const;
export type CameraMove = (typeof CAMERA_MOVES)[number];

export const CAMERA_SPEEDS = ['slow', 'normal', 'fast'] as const;
export type CameraSpeed = (typeof CAMERA_SPEEDS)[number];

export const TRANSITION_TYPES = ['cut', 'fade', 'slide', 'zoom', 'wipe'] as const;
export type TransitionTypeOp = (typeof TRANSITION_TYPES)[number];

const HexOnlySchema = z.string().regex(HEX_REGEX, 'Expected #rrggbb hex colour');
const FiniteNum = z.number().finite();

export const FORBIDDEN_PATCH_TARGETS = new Set([
  'audio',
  'captions',
  'captions.words',
  'meta',
  'assets',
  'start',
  'dur',
  'duration',
  'durationSec',
]);

export function isForbiddenPatchTarget(target: string): boolean {
  const clean = target.trim();
  if (!clean) return false;
  if (FORBIDDEN_PATCH_TARGETS.has(clean)) return true;
  return (
    clean.startsWith('audio.') ||
    clean.startsWith('meta.') ||
    clean.startsWith('assets.') ||
    clean.startsWith('captions.')
  );
}

export const PatchOpSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('set_color'),
      sceneId: z.string().min(1).max(64),
      target: z.enum(['background', 'ground', 'node']),
      nodeId: z.string().min(1).max(64).optional(),
      color: HexOnlySchema,
    })
    .strict(),
  z
    .object({
      op: z.literal('set_light'),
      sceneId: z.string().min(1).max(64),
      mood: z.enum(LIGHT_MOODS),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_camera'),
      sceneId: z.string().min(1).max(64),
      framing: z.enum(CAMERA_FRAMINGS).optional(),
      move: z.enum(CAMERA_MOVES).optional(),
      speed: z.enum(CAMERA_SPEEDS).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('scale_node'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
      factor: FiniteNum.min(0.3).max(3),
    })
    .strict(),
  z
    .object({
      op: z.literal('move_node'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
      dx: FiniteNum.min(-3).max(3).optional(),
      dy: FiniteNum.min(-3).max(3).optional(),
      dz: FiniteNum.min(-3).max(3).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('rotate_node'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
      degX: FiniteNum.min(-360).max(360).optional(),
      degY: FiniteNum.min(-360).max(360).optional(),
      degZ: FiniteNum.min(-360).max(360).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_behavior_speed'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
      factor: FiniteNum.min(0.25).max(4),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_visible'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
      visible: z.boolean(),
    })
    .strict(),
  z
    .object({
      op: z.literal('remove_node'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
    })
    .strict(),
  z
    .object({
      op: z.literal('duplicate_node'),
      sceneId: z.string().min(1).max(64),
      nodeId: z.string().min(1).max(64),
      offset: z
        .tuple([
          FiniteNum.min(-3).max(3),
          FiniteNum.min(-3).max(3),
          FiniteNum.min(-3).max(3),
        ])
        .optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_effects'),
      sceneId: z.string().min(1).max(64),
      bloom: z.boolean().optional(),
      vignette: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_transition'),
      sceneId: z.string().min(1).max(64),
      type: z.enum(TRANSITION_TYPES),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_caption_style'),
      sceneId: z.string().min(1).max(64).optional(),
      mode: z.enum(['none', 'words']).optional(),
      preset: z.string().min(1).max(MAX_CAPTION_STYLE_ID_LEN).optional(),
      size: z.enum(CAPTION_SIZES).optional(),
      color: z.enum(CAPTION_COLORS).optional(),
      position: z.enum(CAPTION_POSITIONS).optional(),
      sizeDelta: z
        .union([z.literal(-2), z.literal(-1), z.literal(1), z.literal(2)])
        .optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_caption_look'),
      sceneId: z.string().min(1).max(64).optional(),
      font: CaptionFontSchema.optional(),
      anim: CaptionAnimSchema.optional(),
      animOut: CaptionAnimOutSchema.optional(),
      animSpeed: FiniteNum.min(CAPTION_ANIM_SPEED_MIN)
        .max(CAPTION_ANIM_SPEED_MAX)
        .optional(),
      outline: CaptionOutlineSchema.optional(),
      box: CaptionBoxSchema.optional(),
      dx: FiniteNum.min(-0.45).max(0.45).optional(),
      dy: FiniteNum.min(-0.45).max(0.45).optional(),
      zoom: FiniteNum.min(0.5).max(2.0).optional(),
      rotate: FiniteNum.min(-180).max(180).optional(),
      reset: z
        .array(z.enum(['font', 'anim', 'animOut', 'animSpeed', 'outline', 'box', 'basic']))
        .max(7)
        .optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_voice_volume'),
      sceneId: z.string().min(1).max(64).optional(),
      gain: FiniteNum.min(0).max(SPEC_BOUNDS.voiceGainMax).optional(),
      delta: FiniteNum.min(-SPEC_BOUNDS.voiceGainMax).max(SPEC_BOUNDS.voiceGainMax).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('set_voice_fade'),
      sceneId: z.string().min(1).max(64).optional(),
      fadeInSec: FiniteNum.min(0).max(SPEC_BOUNDS.voiceFadeMax).optional(),
      fadeOutSec: FiniteNum.min(0).max(SPEC_BOUNDS.voiceFadeMax).optional(),
    })
    .strict(),
]);

export type PatchOp = z.infer<typeof PatchOpSchema>;

export interface SkippedPatchOp {
  op: PatchOp;
  reason: string;
}

export interface ApplyPatchOpsResult {
  ok: boolean;
  spec: VideoSpec;
  applied: string[];
  skipped: SkippedPatchOp[];
  touchedSceneIds: string[];
  warnings: string[];
  error?: string;
}

interface LightMoodPreset {
  bg: string;
  ambientColor: string;
  ambientIntensity: number;
  keyColor: string;
  keyIntensity: number;
}

const LIGHT_MOOD_TABLE: Record<LightMood, LightMoodPreset> = {
  day: {
    bg: '#c7dff5',
    ambientColor: '#e8f1fb',
    ambientIntensity: 0.9,
    keyColor: '#fff9ea',
    keyIntensity: 2.2,
  },
  night: {
    bg: '#090e1c',
    ambientColor: '#4c6396',
    ambientIntensity: 0.35,
    keyColor: '#a8c3ff',
    keyIntensity: 1.35,
  },
  warm: {
    bg: '#2b1b15',
    ambientColor: '#ffd1a8',
    ambientIntensity: 0.6,
    keyColor: '#ffad66',
    keyIntensity: 2.1,
  },
  cool: {
    bg: '#0d1b2a',
    ambientColor: '#a8dcff',
    ambientIntensity: 0.6,
    keyColor: '#7fd1ff',
    keyIntensity: 1.95,
  },
  dramatic: {
    bg: '#09090d',
    ambientColor: '#3a3f55',
    ambientIntensity: 0.2,
    keyColor: '#fff2dc',
    keyIntensity: 3.1,
  },
  bright: {
    bg: '#1c2434',
    ambientColor: '#ffffff',
    ambientIntensity: 1.1,
    keyColor: '#ffffff',
    keyIntensity: 2.7,
  },
  dim: {
    bg: '#0d1018',
    ambientColor: '#8d99ae',
    ambientIntensity: 0.3,
    keyColor: '#c4cede',
    keyIntensity: 0.95,
  },
};

const FRAMING_DISTANCE_FACTOR: Record<CameraFraming, { distScale: number; fov: number }> = {
  close: { distScale: 0.68, fov: 36 },
  medium: { distScale: 1.0, fov: 42 },
  wide: { distScale: 1.45, fov: 50 },
};

const CAMERA_SPEED_SCALE: Record<CameraSpeed, number> = {
  slow: 0.55,
  normal: 1.0,
  fast: 1.6,
};

const NODE_POS_CLAMP = 8;
const NODE_SCALE_MIN = 0.15;
const NODE_SCALE_MAX = 6;

function round3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function cloneSpec(spec: VideoSpec): VideoSpec {
  return JSON.parse(JSON.stringify(spec)) as VideoSpec;
}

function countSceneNodes(nodes: readonly SpecNode[]): number {
  let count = 0;
  for (const n of nodes) {
    count += 1;
    if (n.children) count += countSceneNodes(n.children);
  }
  return count;
}

function countTotalNodes(spec: VideoSpec): number {
  return spec.scenes.reduce((sum, s) => sum + countSceneNodes(s.nodes), 0);
}

function collectNodeIds(nodes: readonly SpecNode[], out: Set<string>): void {
  for (const n of nodes) {
    out.add(n.id);
    if (n.children) collectNodeIds(n.children, out);
  }
}

function findNodeAndParent(
  nodes: SpecNode[],
  nodeId: string,
  parent: SpecNode | null = null
): { node: SpecNode; list: SpecNode[]; index: number; parent: SpecNode | null } | null {
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (n.id === nodeId) {
      return { node: n, list: nodes, index: i, parent };
    }
    if (n.children && n.children.length > 0) {
      const hit = findNodeAndParent(n.children, nodeId, n);
      if (hit) return hit;
    }
  }
  return null;
}

function resolveTargetScenes(spec: VideoSpec, sceneIdOrBeatId: string): Scene[] {
  if (sceneIdOrBeatId === 'all') {
    return spec.scenes;
  }
  const byId = spec.scenes.find((s) => s.id === sceneIdOrBeatId);
  if (byId) return [byId];
  const byBeat = spec.scenes.find((s) => s.beatId === sceneIdOrBeatId);
  if (byBeat) return [byBeat];
  return [];
}

function baseVec3(anim: Vec3Anim | undefined, fallback: [number, number, number]): [number, number, number] {
  if (Array.isArray(anim) && anim.length === 3) {
    return [anim[0], anim[1], anim[2]];
  }
  if (anim && typeof anim === 'object' && 'keys' in anim && Array.isArray(anim.keys) && anim.keys.length > 0) {
    const first = anim.keys[0].v;
    return [first[0], first[1], first[2]];
  }
  return [...fallback];
}

function shiftVec3Anim(
  anim: Vec3Anim | undefined,
  delta: [number, number, number],
  min: number,
  max: number
): Vec3Anim {
  const apply = (v: [number, number, number]): [number, number, number] => [
    round3(clamp(v[0] + delta[0], min, max)),
    round3(clamp(v[1] + delta[1], min, max)),
    round3(clamp(v[2] + delta[2], min, max)),
  ];
  if (Array.isArray(anim) && anim.length === 3) {
    return apply(anim);
  }
  if (anim && typeof anim === 'object' && 'keys' in anim && Array.isArray(anim.keys) && anim.keys.length > 0) {
    return {
      keys: anim.keys.map((k) => ({
        ...k,
        v: apply(k.v),
      })),
    };
  }
  return apply([0, 0, 0]);
}

function scaleNodeTransformScale(
  raw: NonNullable<SpecNode['transform']>['scale'],
  factor: number
): NonNullable<SpecNode['transform']>['scale'] {
  const sc = (n: number) => round3(clamp(n * factor, NODE_SCALE_MIN, NODE_SCALE_MAX));
  if (raw === undefined) {
    return [sc(1), sc(1), sc(1)];
  }
  if (typeof raw === 'number') {
    return sc(raw);
  }
  if (Array.isArray(raw) && raw.length === 3) {
    return [sc(raw[0]), sc(raw[1]), sc(raw[2])];
  }
  if (raw && typeof raw === 'object' && 'keys' in raw && Array.isArray(raw.keys) && raw.keys.length > 0) {
    const first = raw.keys[0];
    if (Array.isArray(first.v)) {
      return {
        keys: (raw.keys as Array<{ t: number; v: [number, number, number]; ease?: string }>).map(
          (k) => ({
            ...k,
            v: [sc(k.v[0]), sc(k.v[1]), sc(k.v[2])] as [number, number, number],
          })
        ),
      } as NonNullable<SpecNode['transform']>['scale'];
    }
    return {
      keys: (raw.keys as Array<{ t: number; v: number; ease?: string }>).map((k) => ({
        ...k,
        v: sc(k.v),
      })),
    } as NonNullable<SpecNode['transform']>['scale'];
  }
  return [sc(1), sc(1), sc(1)];
}

function scaleBehaviors(behaviors: Behavior[], factor: number): { next: Behavior[]; changed: boolean } {
  let changed = false;
  const next = behaviors.map((b) => {
    if (b.type === 'spin' || b.type === 'orbit') {
      const nextRps = round3(clamp(b.rps * factor, -SPEC_BOUNDS.rpsMax, SPEC_BOUNDS.rpsMax));
      if (nextRps !== b.rps) changed = true;
      return { ...b, rps: nextRps };
    }
    if (b.type === 'bob' || b.type === 'shake' || b.type === 'pulse') {
      const nextHz = round3(clamp(b.hz * factor, 0, SPEC_BOUNDS.hzMax));
      if (nextHz !== b.hz) changed = true;
      return { ...b, hz: nextHz };
    }
    return b;
  });
  return { next, changed };
}

function friendlyNodeLabel(node: SpecNode): string {
  if (node.module === 'prim' && typeof node.props.shape === 'string') {
    return node.props.shape;
  }
  if (node.module === 'ground') return 'ground';
  if (node.module === 'light') return 'light';
  return node.id;
}

function sceneHumanLabel(sceneIdOrAll: string, spec: VideoSpec, plan?: VideoPlan): string {
  if (sceneIdOrAll === 'all') return 'all scenes';
  const idx = spec.scenes.findIndex((s) => s.id === sceneIdOrAll || s.beatId === sceneIdOrAll);
  if (idx >= 0) {
    const beatTitle = plan?.beats[idx]?.title;
    return beatTitle ? `scene ${idx + 1} (${beatTitle})` : `scene ${idx + 1}`;
  }
  return `scene ${sceneIdOrAll}`;
}

export function describePatchOp(op: PatchOp, spec: VideoSpec, plan?: VideoPlan): string {
  const targetSceneId = op.sceneId ?? 'all';
  const sLabel = sceneHumanLabel(targetSceneId, spec, plan);
  const scene = resolveTargetScenes(spec, targetSceneId)[0];
  const nodeName =
    scene && 'nodeId' in op && op.nodeId
      ? (() => {
          const found = findNodeAndParent(scene.nodes, op.nodeId);
          return found ? friendlyNodeLabel(found.node) : op.nodeId;
        })()
      : 'object';

  switch (op.op) {
    case 'set_color':
      if (op.target === 'background') return `Set background to ${op.color} in ${sLabel}`;
      if (op.target === 'ground') return `Set ground to ${op.color} in ${sLabel}`;
      return `Make ${nodeName} ${op.color} in ${sLabel}`;
    case 'set_light':
      return `Set lighting mood to ${op.mood} in ${sLabel}`;
    case 'set_camera': {
      const parts: string[] = [];
      if (op.framing === 'close') parts.push('zoom in');
      else if (op.framing === 'wide') parts.push('zoom out');
      else if (op.framing === 'medium') parts.push('medium framing');
      if (op.move) parts.push(op.move.replace('_', ' '));
      if (op.speed) parts.push(`${op.speed} speed`);
      return `Adjust camera (${parts.join(', ') || 'framing'}) in ${sLabel}`;
    }
    case 'scale_node':
      return `${op.factor > 1 ? 'Make' : 'Resize'} ${nodeName} ${op.factor}× in ${sLabel}`;
    case 'move_node':
      return `Move ${nodeName} in ${sLabel}`;
    case 'rotate_node':
      return `Rotate ${nodeName} in ${sLabel}`;
    case 'set_behavior_speed':
      return `${op.factor < 1 ? 'Slow down' : 'Speed up'} ${nodeName} motion (${op.factor}×) in ${sLabel}`;
    case 'set_visible':
      return `${op.visible ? 'Show' : 'Hide'} ${nodeName} in ${sLabel}`;
    case 'remove_node':
      return `Remove ${nodeName} from ${sLabel}`;
    case 'duplicate_node':
      return `Duplicate ${nodeName} in ${sLabel}`;
    case 'set_effects': {
      const fxParts: string[] = [];
      if (op.bloom !== undefined) fxParts.push(op.bloom ? 'bloom on' : 'bloom off');
      if (op.vignette !== undefined) fxParts.push(op.vignette ? 'vignette on' : 'vignette off');
      return `Update effects (${fxParts.join(', ') || 'none'}) in ${sLabel}`;
    }
    case 'set_transition':
      return `Set transition to ${op.type} on ${sLabel}`;
    case 'set_caption_style': {
      const res = applyAiCaptionStyle(spec.captions, toCaptionStyleInput(op));
      return res.ok ? res.label : 'Update caption style';
    }
    case 'set_caption_look': {
      const res = applyAiCaptionLook(spec.captions, toCaptionLookInput(op));
      return res.ok ? res.label : 'Update caption look';
    }
    case 'set_voice_volume': {
      const res = applyAiVoiceVolume(spec, { gain: op.gain, delta: op.delta });
      return res.ok ? res.label : 'Adjust voice volume';
    }
    case 'set_voice_fade': {
      const res = applyAiVoiceFade(spec, {
        fadeInSec: op.fadeInSec,
        fadeOutSec: op.fadeOutSec,
      });
      return res.ok ? res.label : 'Adjust voice fade';
    }
  }
}

function toCaptionStyleInput(op: Extract<PatchOp, { op: 'set_caption_style' }>) {
  return {
    ...(op.mode !== undefined ? { mode: op.mode } : {}),
    ...(op.preset !== undefined ? { preset: op.preset } : {}),
    ...(op.size !== undefined ? { size: op.size } : {}),
    ...(op.color !== undefined ? { color: op.color } : {}),
    ...(op.position !== undefined ? { position: op.position } : {}),
    ...(op.sizeDelta !== undefined ? { sizeDelta: op.sizeDelta } : {}),
  };
}

function toCaptionLookInput(op: Extract<PatchOp, { op: 'set_caption_look' }>) {
  return {
    ...(op.font !== undefined ? { font: op.font } : {}),
    ...(op.anim !== undefined ? { anim: op.anim } : {}),
    ...(op.animOut !== undefined ? { animOut: op.animOut } : {}),
    ...(op.animSpeed !== undefined ? { animSpeed: op.animSpeed } : {}),
    ...(op.outline !== undefined ? { outline: op.outline } : {}),
    ...(op.box !== undefined ? { box: op.box } : {}),
    ...(op.dx !== undefined ? { dx: op.dx } : {}),
    ...(op.dy !== undefined ? { dy: op.dy } : {}),
    ...(op.zoom !== undefined ? { zoom: op.zoom } : {}),
    ...(op.rotate !== undefined ? { rotate: op.rotate } : {}),
    ...(op.reset !== undefined ? { reset: op.reset } : {}),
  };
}

function makeCopyId(baseId: string, existingIds: Set<string>): string {
  const clean = baseId.slice(0, 54);
  const first = `${clean}_copy`;
  if (!existingIds.has(first)) return first;
  let i = 2;
  while (existingIds.has(`${first}_${i}`)) i += 1;
  return `${first}_${i}`;
}

function cloneNodeWithUniqueIds(node: SpecNode, usedIds: Set<string>): SpecNode {
  const nextId = makeCopyId(node.id, usedIds);
  usedIds.add(nextId);
  const cloned: SpecNode = {
    ...JSON.parse(JSON.stringify(node)) as SpecNode,
    id: nextId,
  };
  if (cloned.children && cloned.children.length > 0) {
    cloned.children = cloned.children.map((child) => cloneNodeWithUniqueIds(child, usedIds));
  }
  return cloned;
}

function applySingleOp(
  draft: VideoSpec,
  op: PatchOp,
  touched: Set<string>
): { ok: true; label: string } | { ok: false; reason: string } {
  if (op.op === 'set_caption_style') {
    const res = applyAiCaptionStyle(draft.captions, toCaptionStyleInput(op));
    if (!res.ok) return { ok: false, reason: res.error };
    if (!res.changed) return { ok: false, reason: res.label };
    draft.captions = res.captions;
    return { ok: true, label: res.label };
  }

  if (op.op === 'set_caption_look') {
    const res = applyAiCaptionLook(draft.captions, toCaptionLookInput(op));
    if (!res.ok) return { ok: false, reason: res.error };
    if (!res.changed) return { ok: false, reason: res.label };
    draft.captions = res.captions;
    return { ok: true, label: res.label };
  }

  if (op.op === 'set_voice_volume') {
    const res = applyAiVoiceVolume(draft, { gain: op.gain, delta: op.delta });
    if (!res.ok) return { ok: false, reason: res.error };
    if (!res.changed) return { ok: false, reason: res.label };
    draft.audio = res.spec.audio;
    return { ok: true, label: res.label };
  }

  if (op.op === 'set_voice_fade') {
    const res = applyAiVoiceFade(draft, {
      fadeInSec: op.fadeInSec,
      fadeOutSec: op.fadeOutSec,
    });
    if (!res.ok) return { ok: false, reason: res.error };
    if (!res.changed) return { ok: false, reason: res.label };
    draft.audio = res.spec.audio;
    return { ok: true, label: res.label };
  }

  const targets = resolveTargetScenes(draft, op.sceneId);
  if (targets.length === 0) {
    return { ok: false, reason: `Scene "${op.sceneId}" was not found.` };
  }

  const label = describePatchOp(op, draft);

  switch (op.op) {
    case 'set_color': {
      const scene = targets[0];
      const color = op.color.toLowerCase();
      if (op.target === 'background') {
        if (scene.background?.kind === 'color' && scene.background.a.toLowerCase() === color) {
          return { ok: false, reason: 'Background already uses that colour.' };
        }
        scene.background = { kind: 'color', a: color };
        touched.add(scene.id);
        return { ok: true, label };
      }
      if (op.target === 'ground') {
        const ground = op.nodeId
          ? findNodeAndParent(scene.nodes, op.nodeId)?.node
          : scene.nodes.find((n) => n.module === 'ground');
        if (!ground || ground.module !== 'ground') {
          return { ok: false, reason: 'No ground plane found in that scene.' };
        }
        if (typeof ground.props.color === 'string' && ground.props.color.toLowerCase() === color) {
          return { ok: false, reason: 'Ground already uses that colour.' };
        }
        ground.props = { ...ground.props, color };
        touched.add(scene.id);
        return { ok: true, label };
      }
      if (!op.nodeId) {
        return { ok: false, reason: 'Pick an object to recolour.' };
      }
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      if (!('color' in found.node.props)) {
        return { ok: false, reason: `Object "${op.nodeId}" does not have a colour setting.` };
      }
      if (
        typeof found.node.props.color === 'string' &&
        found.node.props.color.toLowerCase() === color
      ) {
        return { ok: false, reason: 'That object already uses that colour.' };
      }
      found.node.props = { ...found.node.props, color };
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'set_light': {
      const preset = LIGHT_MOOD_TABLE[op.mood];
      let anyChanged = false;
      for (const scene of targets) {
        const prevBg = scene.background;
        if (!prevBg || prevBg.kind !== 'color' || prevBg.a.toLowerCase() !== preset.bg) {
          scene.background = { kind: 'color', a: preset.bg };
          anyChanged = true;
        }
        const walkLights = (list: SpecNode[]) => {
          for (const n of list) {
            if (n.module === 'light') {
              const kind = n.props.kind;
              const nextColor = kind === 'ambient' ? preset.ambientColor : preset.keyColor;
              const nextIntensity =
                kind === 'ambient' ? preset.ambientIntensity : preset.keyIntensity;
              if (n.props.color !== nextColor || n.props.intensity !== nextIntensity) {
                n.props = { ...n.props, color: nextColor, intensity: nextIntensity };
                anyChanged = true;
              }
            }
            if (n.children) walkLights(n.children);
          }
        };
        walkLights(scene.nodes);
        touched.add(scene.id);
      }
      if (!anyChanged) {
        return { ok: false, reason: `Lighting is already set to ${op.mood}.` };
      }
      return { ok: true, label };
    }

    case 'set_camera': {
      const scene = targets[0];
      if (!op.framing && !op.move && !op.speed) {
        return { ok: false, reason: 'No camera change was specified.' };
      }
      const target = baseVec3(scene.camera.target, [0, 0.8, 0]);
      const pos = baseVec3(scene.camera.pos, [0, 1.2, 4]);
      const dx = pos[0] - target[0];
      const dy = pos[1] - target[1];
      const dz = pos[2] - target[2];
      const curDist = Math.max(0.8, Math.hypot(dx, dy, dz));
      const dirX = dx / curDist;
      const dirY = dy / curDist;
      const dirZ = dz / curDist;

      let nextDist = curDist;
      if (op.framing) {
        const cfg = FRAMING_DISTANCE_FACTOR[op.framing];
        nextDist = clamp(curDist * cfg.distScale, 1.4, 14);
        scene.camera.fovDeg = cfg.fov;
      }

      const speedScale = CAMERA_SPEED_SCALE[op.speed ?? 'normal'];
      const endPos: [number, number, number] = [
        round3(target[0] + dirX * nextDist),
        round3(target[1] + dirY * nextDist),
        round3(target[2] + dirZ * nextDist),
      ];

      if (op.move === 'static' || !op.move) {
        scene.camera.pos = endPos;
        scene.camera.behaviors = undefined;
      } else if (op.move === 'dolly_in') {
        const startDist = clamp(nextDist * (1 + 0.3 * speedScale), 1.6, 16);
        const targetDist = clamp(nextDist * (1 - 0.22 * speedScale), 1.3, 14);
        scene.camera.pos = {
          keys: [
            {
              t: 0,
              v: [
                round3(target[0] + dirX * startDist),
                round3(target[1] + dirY * startDist),
                round3(target[2] + dirZ * startDist),
              ],
            },
            {
              t: round3(scene.dur),
              v: [
                round3(target[0] + dirX * targetDist),
                round3(target[1] + dirY * targetDist),
                round3(target[2] + dirZ * targetDist),
              ],
              ease: 'inOut',
            },
          ],
        };
        scene.camera.behaviors = undefined;
      } else if (op.move === 'dolly_out') {
        const startDist = clamp(nextDist * (1 - 0.2 * speedScale), 1.3, 14);
        const targetDist = clamp(nextDist * (1 + 0.35 * speedScale), 1.8, 16);
        scene.camera.pos = {
          keys: [
            {
              t: 0,
              v: [
                round3(target[0] + dirX * startDist),
                round3(target[1] + dirY * startDist),
                round3(target[2] + dirZ * startDist),
              ],
            },
            {
              t: round3(scene.dur),
              v: [
                round3(target[0] + dirX * targetDist),
                round3(target[1] + dirY * targetDist),
                round3(target[2] + dirZ * targetDist),
              ],
              ease: 'inOut',
            },
          ],
        };
        scene.camera.behaviors = undefined;
      } else if (op.move === 'orbit') {
        scene.camera.pos = endPos;
        scene.camera.behaviors = [
          {
            type: 'orbit',
            center: target,
            radius: round3(clamp(nextDist, 1.5, 14)),
            rps: round3(clamp(0.08 * speedScale, 0.02, 0.5)),
          },
        ];
      } else if (op.move === 'pan') {
        const span = round3(clamp(1.2 * speedScale, 0.4, 3));
        scene.camera.pos = {
          keys: [
            { t: 0, v: [round3(endPos[0] - span), endPos[1], endPos[2]] },
            { t: round3(scene.dur), v: [round3(endPos[0] + span), endPos[1], endPos[2]], ease: 'inOut' },
          ],
        };
        scene.camera.behaviors = undefined;
      }

      if (scene.camera.behaviors === undefined) {
        delete scene.camera.behaviors;
      }
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'scale_node': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      if (Math.abs(op.factor - 1) < 0.001) {
        return { ok: false, reason: 'Scale factor 1 leaves the object unchanged.' };
      }
      const nextScale = scaleNodeTransformScale(found.node.transform?.scale, op.factor);
      found.node.transform = { ...(found.node.transform ?? {}), scale: nextScale };
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'move_node': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      const dx = op.dx ?? 0;
      const dy = op.dy ?? 0;
      const dz = op.dz ?? 0;
      if (dx === 0 && dy === 0 && dz === 0) {
        return { ok: false, reason: 'No movement offset was specified.' };
      }
      const nextPos = shiftVec3Anim(
        found.node.transform?.pos,
        [dx, dy, dz],
        -NODE_POS_CLAMP,
        NODE_POS_CLAMP
      );
      found.node.transform = { ...(found.node.transform ?? {}), pos: nextPos };
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'rotate_node': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      const rx = op.degX ?? 0;
      const ry = op.degY ?? 0;
      const rz = op.degZ ?? 0;
      if (rx === 0 && ry === 0 && rz === 0) {
        return { ok: false, reason: 'No rotation angle was specified.' };
      }
      const nextRot = shiftVec3Anim(
        found.node.transform?.rot,
        [rx, ry, rz],
        SPEC_BOUNDS.rotMin,
        SPEC_BOUNDS.rotMax
      );
      found.node.transform = { ...(found.node.transform ?? {}), rot: nextRot };
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'set_behavior_speed': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      if (!found.node.behaviors || found.node.behaviors.length === 0) {
        return { ok: false, reason: `Object "${op.nodeId}" has no motion behaviour to adjust.` };
      }
      const res = scaleBehaviors(found.node.behaviors, op.factor);
      if (!res.changed) {
        return { ok: false, reason: 'Motion speed is already at that limit.' };
      }
      found.node.behaviors = res.next;
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'set_visible': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      if (op.visible) {
        if (!found.node.visible) {
          return { ok: false, reason: 'That object is already visible.' };
        }
        delete found.node.visible;
      } else {
        const cur = found.node.visible;
        if (cur && cur.from === scene.dur && cur.to === scene.dur) {
          return { ok: false, reason: 'That object is already hidden.' };
        }
        found.node.visible = { from: scene.dur, to: scene.dur };
      }
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'remove_node': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      found.list.splice(found.index, 1);
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'duplicate_node': {
      const scene = targets[0];
      const found = findNodeAndParent(scene.nodes, op.nodeId);
      if (!found) {
        return { ok: false, reason: `Object "${op.nodeId}" is not in that scene.` };
      }
      const addedCount = countSceneNodes([found.node]);
      if (countSceneNodes(scene.nodes) + addedCount > ENGINE_LIMITS.nodesPerScene) {
        return {
          ok: false,
          reason: `This scene is already at the object limit (${ENGINE_LIMITS.nodesPerScene}).`,
        };
      }
      if (countTotalNodes(draft) + addedCount > ENGINE_LIMITS.totalNodes) {
        return {
          ok: false,
          reason: `This video is already at the total object limit (${ENGINE_LIMITS.totalNodes}).`,
        };
      }
      const usedIds = new Set<string>();
      collectNodeIds(scene.nodes, usedIds);
      const copy = cloneNodeWithUniqueIds(found.node, usedIds);
      const off: [number, number, number] = op.offset ?? [0.8, 0, 0];
      const nextPos = shiftVec3Anim(copy.transform?.pos, off, -NODE_POS_CLAMP, NODE_POS_CLAMP);
      copy.transform = { ...(copy.transform ?? {}), pos: nextPos };
      found.list.splice(found.index + 1, 0, copy);
      touched.add(scene.id);
      return { ok: true, label };
    }

    case 'set_effects': {
      if (op.bloom === undefined && op.vignette === undefined) {
        return { ok: false, reason: 'No effect change was specified.' };
      }
      let anyChanged = false;
      for (const scene of targets) {
        const list = [...(scene.effects ?? [])];
        const applyFx = (moduleId: string, enabled: boolean, defaultProps: Record<string, unknown>) => {
          const idx = list.findIndex((fx) => fx.module === moduleId);
          if (enabled && idx < 0 && list.length < ENGINE_LIMITS.effectsPerScene) {
            list.push({ module: moduleId, props: defaultProps });
            anyChanged = true;
          } else if (!enabled && idx >= 0) {
            list.splice(idx, 1);
            anyChanged = true;
          }
        };
        if (op.bloom !== undefined) {
          applyFx('fx.bloom', op.bloom, { amount: 0.35, threshold: 0.8 });
        }
        if (op.vignette !== undefined) {
          applyFx('fx.vignette', op.vignette, { amount: 0.35 });
        }
        if (list.length > 0) scene.effects = list;
        else delete scene.effects;
        touched.add(scene.id);
      }
      if (!anyChanged) {
        return { ok: false, reason: 'Effects are already set that way.' };
      }
      return { ok: true, label };
    }

    case 'set_transition': {
      const scene = targets[0];
      const dur = op.type === 'cut' ? 0 : Math.min(0.4, scene.dur);
      if (scene.transitionIn?.type === op.type) {
        return { ok: false, reason: `Transition is already ${op.type}.` };
      }
      scene.transitionIn = { type: op.type, dur };
      touched.add(scene.id);
      return { ok: true, label };
    }
  }
}

export function applyPatchOps(
  spec: VideoSpec,
  ops: readonly PatchOp[],
  registry: ModuleRegistry
): ApplyPatchOpsResult {
  if (ops.length === 0) {
    return {
      ok: false,
      spec,
      applied: [],
      skipped: [],
      touchedSceneIds: [],
      warnings: [],
      error: 'No edits were provided.',
    };
  }

  if (ops.length > MAX_PATCH_OPS) {
    return {
      ok: false,
      spec,
      applied: [],
      skipped: [],
      touchedSceneIds: [],
      warnings: [],
      error: `Too many direct edits in one request (limit ${MAX_PATCH_OPS}).`,
    };
  }

  const parsedOps: PatchOp[] = [];
  for (const rawOp of ops) {
    const check = PatchOpSchema.safeParse(rawOp);
    if (!check.success) {
      return {
        ok: false,
        spec,
        applied: [],
        skipped: [],
        touchedSceneIds: [],
        warnings: [],
        error: check.error.issues[0]?.message || 'Invalid direct edit operation.',
      };
    }
    parsedOps.push(check.data);
  }

  const draft = cloneSpec(spec);
  const applied: string[] = [];
  const skipped: SkippedPatchOp[] = [];
  const touched = new Set<string>();

  for (const op of parsedOps) {
    const res = applySingleOp(draft, op, touched);
    if (res.ok) {
      applied.push(res.label);
    } else {
      skipped.push({ op, reason: res.reason });
    }
  }

  if (applied.length === 0) {
    return {
      ok: false,
      spec,
      applied: [],
      skipped,
      touchedSceneIds: [],
      warnings: [],
      error: skipped[0]?.reason || 'Nothing could be changed.',
    };
  }

  const validated = validateSpec(draft, registry);
  if (!validated.ok || !validated.spec) {
    const firstErr = validated.issues.find((i) => i.severity === 'error');
    return {
      ok: false,
      spec,
      applied: [],
      skipped,
      touchedSceneIds: [],
      warnings: [],
      error: firstErr?.message || 'The edited scene would not be valid.',
    };
  }

  const budgetThinned = validated.issues.some((i) => i.code === 'scene_budget_thinned');
  if (budgetThinned) {
    return {
      ok: false,
      spec,
      applied: [],
      skipped,
      touchedSceneIds: [],
      warnings: [],
      error: 'That edit would exceed the scene object or performance budget.',
    };
  }

  const warnings: string[] = [];
  for (const sceneId of touched) {
    const sIdx = validated.spec.scenes.findIndex((s) => s.id === sceneId);
    if (sIdx < 0) continue;
    const lintIssues = lintDirectedScene(validated.spec, registry, sIdx);
    const hardError = lintIssues.find((i) => i.severity === 'error');
    if (hardError) {
      return {
        ok: false,
        spec,
        applied: [],
        skipped,
        touchedSceneIds: [],
        warnings: [],
        error: hardError.message,
      };
    }
    for (const w of lintIssues) {
      if (w.severity === 'warn') {
        warnings.push(`Scene ${sIdx + 1}: ${w.message}`);
      }
    }
  }

  return {
    ok: true,
    spec: validated.spec,
    applied,
    skipped,
    touchedSceneIds: Array.from(touched),
    warnings: warnings.slice(0, 4),
  };
}
