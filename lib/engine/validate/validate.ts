import type { ModuleRegistry } from '../registry/registry';
import {
  ENGINE_LIMITS,
  ENGINE_SPEC_VERSION,
  HEX_REGEX,
  PALETTE_REF_REGEX,
  SPEC_BOUNDS,
  VideoSpecSchema,
  type Behavior,
  type EffectUse,
  type Scene,
  type SpecNode,
  type SpecPalette,
  type VideoSpec,
} from '../spec/types';
import { layoutScenes } from '../timeline/timeline';
import { clamp, roundNum, utf8ByteLength, type Vec3 } from '../util/rng';

export type IssueSeverity = 'error' | 'warn';

export interface Issue {
  path: string;
  code: string;
  message: string;
  severity: IssueSeverity;
}

export interface SpecStats {
  bytes: number;
  scenes: number;
  nodes: number;
  maxNodesInScene: number;
  maxDepth: number;
  triangles: number;
  maxTrianglesInScene: number;
  draws: number;
  maxDrawsInScene: number;
  durationSec: number;
  captionWords: number;
}

export interface ValidateSpecResult {
  ok: boolean;
  spec?: VideoSpec;
  issues: Issue[];
  fixed: string[];
  stats: SpecStats;
}

const EMPTY_STATS: SpecStats = {
  bytes: 0,
  scenes: 0,
  nodes: 0,
  maxNodesInScene: 0,
  maxDepth: 0,
  triangles: 0,
  maxTrianglesInScene: 0,
  draws: 0,
  maxDrawsInScene: 0,
  durationSec: 0,
  captionWords: 0,
};

const VALID_EASES = new Set([
  'linear',
  'in',
  'out',
  'inOut',
  'inCubic',
  'outCubic',
  'inOutCubic',
  'outBack',
  'inBack',
  'outElastic',
  'outBounce',
  'step',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function toNum(raw: unknown, fallback: number, min: number, max: number, label: string, fixed: string[]): number {
  let num = fallback;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    num = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      num = parsed;
      fixed.push(`Coerced numeric string for ${label}`);
    } else {
      fixed.push(`Replaced invalid number for ${label} with ${fallback}`);
    }
  } else if (raw !== undefined) {
    fixed.push(`Replaced invalid number for ${label} with ${fallback}`);
  }
  const clamped = clamp(num, min, max);
  if (typeof raw === 'number' && Number.isFinite(raw) && clamped !== num) {
    fixed.push(`Clamped ${label} to ${clamped}`);
  }
  return roundNum(clamped, 4);
}

function toStr(raw: unknown, fallback: string, maxLen: number, label: string, fixed: string[]): string {
  if (typeof raw !== 'string') {
    if (raw !== undefined) fixed.push(`Replaced invalid string for ${label}`);
    return fallback;
  }
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.length > maxLen) {
    fixed.push(`Trimmed ${label} to ${maxLen} characters`);
    return trimmed.slice(0, maxLen);
  }
  return trimmed;
}

function stripUnknownKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  fixed: string[]
): void {
  const allowedSet = new Set(allowed);
  const removed: string[] = [];
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) removed.push(key);
  }
  if (removed.length > 0) {
    fixed.push(`Removed unknown keys at ${path}: ${removed.join(', ')}`);
  }
}

function sanitizeColor(
  raw: unknown,
  palette: SpecPalette,
  label: string,
  fixed: string[],
  issues: Issue[]
): string {
  const fallback = palette.colors[0] ?? palette.bg;
  if (typeof raw !== 'string') {
    fixed.push(`Replaced invalid color at ${label} with ${fallback}`);
    issues.push({ path: label, code: 'bad_color', message: `Invalid color replaced with ${fallback}`, severity: 'warn' });
    return fallback;
  }
  const trimmed = raw.trim();
  if (HEX_REGEX.test(trimmed)) return trimmed.toLowerCase();
  if (PALETTE_REF_REGEX.test(trimmed)) {
    if (trimmed === '$bg') return '$bg';
    const idx = trimmed.charCodeAt(1) - 48;
    if (idx < palette.colors.length) return trimmed;
    fixed.push(`Color ref ${trimmed} out of palette range at ${label}; fell back to ${fallback}`);
    issues.push({
      path: label,
      code: 'bad_color_ref',
      message: `Color reference ${trimmed} does not exist in palette`,
      severity: 'warn',
    });
    return palette.colors.length > 0 ? '$0' : '$bg';
  }
  fixed.push(`Replaced invalid color "${trimmed}" at ${label} with ${fallback}`);
  issues.push({ path: label, code: 'bad_color', message: `Invalid color "${trimmed}" replaced`, severity: 'warn' });
  return fallback;
}

function sanitizeColorFields(
  obj: Record<string, unknown>,
  palette: SpecPalette,
  basePath: string,
  fixed: string[],
  issues: Issue[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'color' && typeof v === 'string') {
      out[k] = sanitizeColor(v, palette, `${basePath}.${k}`, fixed, issues);
    } else if (isRecord(v)) {
      out[k] = sanitizeColorFields(v, palette, `${basePath}.${k}`, fixed, issues);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeVec3(raw: unknown, fallback: Vec3, min: number, max: number, label: string, fixed: string[]): Vec3 {
  if (!Array.isArray(raw) || raw.length < 3) {
    if (raw !== undefined) fixed.push(`Replaced invalid vec3 at ${label}`);
    return [...fallback];
  }
  return [
    toNum(raw[0], fallback[0], min, max, `${label}[0]`, fixed),
    toNum(raw[1], fallback[1], min, max, `${label}[1]`, fixed),
    toNum(raw[2], fallback[2], min, max, `${label}[2]`, fixed),
  ];
}

function sanitizeNumAnim(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
  sceneDur: number,
  label: string,
  fixed: string[]
) {
  if (typeof raw === 'number' || typeof raw === 'string') {
    return toNum(raw, fallback, min, max, label, fixed);
  }
  if (isRecord(raw) && Array.isArray(raw.keys)) {
    const cleaned = raw.keys
      .filter(isRecord)
      .map((k) => {
        const entry: { t: number; v: number; ease?: Scene['camera']['pos'] extends never ? never : 'linear' } = {
          t: toNum(k.t, 0, 0, sceneDur, `${label}.t`, fixed),
          v: toNum(k.v, fallback, min, max, `${label}.v`, fixed),
        };
        if (typeof k.ease === 'string' && VALID_EASES.has(k.ease)) {
          return { ...entry, ease: k.ease as 'linear' };
        }
        return entry;
      })
      .sort((a, b) => a.t - b.t);

    const deduped: typeof cleaned = [];
    for (const k of cleaned) {
      if (deduped.length > 0 && k.t === deduped[deduped.length - 1].t) {
        deduped[deduped.length - 1] = k;
        fixed.push(`Deduplicated keyframe at t=${k.t} in ${label}`);
      } else {
        deduped.push(k);
      }
    }
    if (deduped.length > ENGINE_LIMITS.keysPerTrack) {
      fixed.push(`Trimmed ${label} keys to ${ENGINE_LIMITS.keysPerTrack}`);
      deduped.length = ENGINE_LIMITS.keysPerTrack;
    }
    if (deduped.length > 0) return { keys: deduped };
  }
  if (raw !== undefined) fixed.push(`Replaced invalid numeric track at ${label}`);
  return fallback;
}

function sanitizeVec3Anim(
  raw: unknown,
  fallback: Vec3,
  min: number,
  max: number,
  sceneDur: number,
  label: string,
  fixed: string[]
) {
  if (Array.isArray(raw)) {
    return sanitizeVec3(raw, fallback, min, max, label, fixed);
  }
  if (isRecord(raw) && Array.isArray(raw.keys)) {
    const cleaned = raw.keys
      .filter(isRecord)
      .map((k) => {
        const entry = {
          t: toNum(k.t, 0, 0, sceneDur, `${label}.t`, fixed),
          v: sanitizeVec3(k.v, fallback, min, max, `${label}.v`, fixed),
        };
        if (typeof k.ease === 'string' && VALID_EASES.has(k.ease)) {
          return { ...entry, ease: k.ease as 'linear' };
        }
        return entry;
      })
      .sort((a, b) => a.t - b.t);

    const deduped: typeof cleaned = [];
    for (const k of cleaned) {
      if (deduped.length > 0 && k.t === deduped[deduped.length - 1].t) {
        deduped[deduped.length - 1] = k;
        fixed.push(`Deduplicated keyframe at t=${k.t} in ${label}`);
      } else {
        deduped.push(k);
      }
    }
    if (deduped.length > ENGINE_LIMITS.keysPerTrack) {
      fixed.push(`Trimmed ${label} keys to ${ENGINE_LIMITS.keysPerTrack}`);
      deduped.length = ENGINE_LIMITS.keysPerTrack;
    }
    if (deduped.length > 0) return { keys: deduped };
  }
  if (raw !== undefined) fixed.push(`Replaced invalid vec3 track at ${label}`);
  return [...fallback] as Vec3;
}

function sanitizeBehaviors(
  raw: unknown,
  label: string,
  fixed: string[]
): Behavior[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Behavior[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (out.length >= ENGINE_LIMITS.behaviorsPerNode) {
      fixed.push(`Trimmed behaviors at ${label} to ${ENGINE_LIMITS.behaviorsPerNode}`);
      break;
    }
    const b = raw[i];
    if (!isRecord(b) || typeof b.type !== 'string') {
      fixed.push(`Dropped invalid behavior at ${label}[${i}]`);
      continue;
    }
    const axis = b.axis === 'x' || b.axis === 'y' || b.axis === 'z' ? b.axis : 'y';
    switch (b.type) {
      case 'spin':
        out.push({
          type: 'spin',
          axis,
          rps: toNum(b.rps, 0.25, -SPEC_BOUNDS.rpsMax, SPEC_BOUNDS.rpsMax, `${label}[${i}].rps`, fixed),
        });
        break;
      case 'bob': {
        const entry: Behavior = {
          type: 'bob',
          axis,
          amp: toNum(b.amp, 0.2, 0, SPEC_BOUNDS.ampMax, `${label}[${i}].amp`, fixed),
          hz: toNum(b.hz, 0.5, 0, SPEC_BOUNDS.hzMax, `${label}[${i}].hz`, fixed),
        };
        if (b.phase !== undefined) {
          entry.phase = toNum(b.phase, 0, -100, 100, `${label}[${i}].phase`, fixed);
        }
        out.push(entry);
        break;
      }
      case 'orbit': {
        const entry: Behavior = {
          type: 'orbit',
          center: sanitizeVec3(b.center, [0, 0, 0], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, `${label}[${i}].center`, fixed),
          radius: toNum(b.radius, 3, 0, SPEC_BOUNDS.posMax, `${label}[${i}].radius`, fixed),
          rps: toNum(b.rps, 0.1, -SPEC_BOUNDS.rpsMax, SPEC_BOUNDS.rpsMax, `${label}[${i}].rps`, fixed),
        };
        if (b.heightAmp !== undefined) {
          entry.heightAmp = toNum(b.heightAmp, 0, 0, SPEC_BOUNDS.ampMax, `${label}[${i}].heightAmp`, fixed);
        }
        if (b.phase !== undefined) {
          entry.phase = toNum(b.phase, 0, -100, 100, `${label}[${i}].phase`, fixed);
        }
        out.push(entry);
        break;
      }
      case 'shake':
        out.push({
          type: 'shake',
          amp: toNum(b.amp, 0.05, 0, SPEC_BOUNDS.ampMax, `${label}[${i}].amp`, fixed),
          hz: toNum(b.hz, 4, 0, SPEC_BOUNDS.hzMax, `${label}[${i}].hz`, fixed),
        });
        break;
      case 'pulse':
        out.push({
          type: 'pulse',
          amp: toNum(b.amp, 0.1, 0, SPEC_BOUNDS.ampMax, `${label}[${i}].amp`, fixed),
          hz: toNum(b.hz, 1, 0, SPEC_BOUNDS.hzMax, `${label}[${i}].hz`, fixed),
        });
        break;
      case 'follow':
        if (typeof b.nodeId === 'string' && b.nodeId.trim()) {
          out.push({
            type: 'follow',
            nodeId: b.nodeId.trim().slice(0, 64),
            offset: sanitizeVec3(b.offset, [0, 1, 3], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, `${label}[${i}].offset`, fixed),
          });
        } else {
          fixed.push(`Dropped follow behavior without nodeId at ${label}[${i}]`);
        }
        break;
      default:
        fixed.push(`Dropped unknown behavior "${b.type}" at ${label}[${i}]`);
    }
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Schema version migration hook. Only v1 exists in F3.
 */
export function migrateSpec(raw: Record<string, unknown>): {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
} {
  const version = raw.v;
  if (version === undefined || version === ENGINE_SPEC_VERSION) {
    return { ok: true, data: { ...raw, v: ENGINE_SPEC_VERSION } };
  }
  return { ok: false, error: `Unsupported spec version: ${String(version)}` };
}

function makeUniqueId(base: string, used: Set<string>, path: string, fixed: string[]): string {
  const clean = base.trim().slice(0, 64) || 'node';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let suffix = 2;
  while (used.has(`${clean}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${clean}_${suffix}`;
  used.add(unique);
  fixed.push(`Renamed duplicate id "${clean}" to "${unique}" at ${path}`);
  return unique;
}

function countSceneTree(nodes: readonly SpecNode[], depth = 1): { count: number; maxDepth: number } {
  let count = 0;
  let maxDepth = nodes.length > 0 ? depth : depth - 1;
  for (const n of nodes) {
    count += 1;
    if (n.children && n.children.length > 0) {
      const sub = countSceneTree(n.children, depth + 1);
      count += sub.count;
      if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
    }
  }
  return { count, maxDepth };
}

function collectNodeIds(nodes: readonly SpecNode[], set: Set<string>): void {
  for (const n of nodes) {
    set.add(n.id);
    if (n.children) collectNodeIds(n.children, set);
  }
}

function dropMissingFollowTargets(
  behaviors: Behavior[] | undefined,
  existingIds: Set<string>,
  path: string,
  fixed: string[],
  issues: Issue[]
): Behavior[] | undefined {
  if (!behaviors || behaviors.length === 0) return undefined;
  const kept: Behavior[] = [];
  for (const b of behaviors) {
    if (b.type === 'follow' && !existingIds.has(b.nodeId)) {
      fixed.push(`Dropped follow behavior targeting missing node "${b.nodeId}" at ${path}`);
      issues.push({
        path,
        code: 'missing_follow_target',
        message: `follow target "${b.nodeId}" does not exist in scene`,
        severity: 'warn',
      });
      continue;
    }
    kept.push(b);
  }
  return kept.length > 0 ? kept : undefined;
}

function pruneFollowRefsInNodes(
  nodes: SpecNode[],
  existingIds: Set<string>,
  scenePath: string,
  fixed: string[],
  issues: Issue[]
): void {
  for (const n of nodes) {
    n.behaviors = dropMissingFollowTargets(n.behaviors, existingIds, `${scenePath}.${n.id}.behaviors`, fixed, issues);
    if (n.children) pruneFollowRefsInNodes(n.children, existingIds, scenePath, fixed, issues);
  }
}

function estimateSceneMetrics(
  scene: Scene,
  registry: ModuleRegistry
): { nodes: number; maxDepth: number; triangles: number; draws: number } {
  let nodes = 0;
  let maxDepth = 0;
  let triangles = 0;
  let draws = 0;

  const walk = (list: readonly SpecNode[], depth: number) => {
    for (const n of list) {
      nodes += 1;
      if (depth > maxDepth) maxDepth = depth;
      const def = registry.get(n.module);
      if (def) {
        const c = def.cost(n.props);
        triangles += c.triangles ?? 0;
        draws += c.draws ?? 0;
      }
      if (n.children && n.children.length > 0) {
        walk(n.children, depth + 1);
      }
    }
  };

  walk(scene.nodes, 1);
  if (scene.effects) {
    for (const fx of scene.effects) {
      const def = registry.get(fx.module);
      if (def) draws += def.cost(fx.props).draws ?? 0;
    }
  }
  return { nodes, maxDepth, triangles, draws };
}

function dropLastNonLightNode(nodes: SpecNode[]): boolean {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const n = nodes[i];
    if (n.children && n.children.length > 0 && dropLastNonLightNode(n.children)) {
      return true;
    }
    if (n.module !== 'light') {
      nodes.splice(i, 1);
      return true;
    }
  }
  return false;
}

export function validateSpec(raw: unknown, registry: ModuleRegistry): ValidateSpecResult {
  const issues: Issue[] = [];
  const fixed: string[] = [];

  if (!isRecord(raw)) {
    issues.push({
      path: 'root',
      code: 'not_object',
      message: 'Spec must be a JSON object.',
      severity: 'error',
    });
    return { ok: false, issues, fixed, stats: { ...EMPTY_STATS } };
  }

  let rawJson: string;
  try {
    rawJson = JSON.stringify(raw);
  } catch {
    issues.push({
      path: 'root',
      code: 'unserializable',
      message: 'Spec could not be serialized to JSON.',
      severity: 'error',
    });
    return { ok: false, issues, fixed, stats: { ...EMPTY_STATS } };
  }

  const rawBytes = utf8ByteLength(rawJson);
  if (rawBytes > ENGINE_LIMITS.jsonBytes) {
    issues.push({
      path: 'root',
      code: 'json_too_large',
      message: `Spec JSON size (${rawBytes} bytes) exceeds limit (${ENGINE_LIMITS.jsonBytes} bytes).`,
      severity: 'error',
    });
    return {
      ok: false,
      issues,
      fixed,
      stats: { ...EMPTY_STATS, bytes: rawBytes },
    };
  }

  const migrated = migrateSpec(raw);
  if (!migrated.ok || !migrated.data) {
    issues.push({
      path: 'v',
      code: 'unsupported_version',
      message: migrated.error ?? 'Unsupported spec version.',
      severity: 'error',
    });
    return { ok: false, issues, fixed, stats: { ...EMPTY_STATS, bytes: rawBytes } };
  }

  const root = migrated.data;
  stripUnknownKeys(root, ['v', 'meta', 'palette', 'scenes', 'captions', 'audio', 'assets'], 'root', fixed);

  // 1. Palette
  const rawPalette = isRecord(root.palette) ? root.palette : {};
  if (isRecord(root.palette)) {
    stripUnknownKeys(rawPalette, ['bg', 'colors'], 'palette', fixed);
  }
  const bg =
    typeof rawPalette.bg === 'string' && HEX_REGEX.test(rawPalette.bg.trim())
      ? rawPalette.bg.trim().toLowerCase()
      : '#0f172a';
  if (typeof rawPalette.bg !== 'string' || !HEX_REGEX.test(rawPalette.bg.trim())) {
    fixed.push('Replaced invalid palette.bg with #0f172a');
  }
  const rawColors = Array.isArray(rawPalette.colors) ? rawPalette.colors : [];
  const colors: string[] = [];
  for (let i = 0; i < rawColors.length; i += 1) {
    if (colors.length >= 8) {
      fixed.push('Trimmed palette.colors to 8 entries');
      break;
    }
    const c = rawColors[i];
    if (typeof c === 'string' && HEX_REGEX.test(c.trim())) {
      colors.push(c.trim().toLowerCase());
    } else {
      fixed.push(`Dropped invalid palette color at palette.colors[${i}]`);
    }
  }
  const palette: SpecPalette = { bg, colors };

  // 2. Assets (references only)
  const assets: NonNullable<VideoSpec['assets']> = {};
  if (isRecord(root.assets)) {
    for (const [assetId, entry] of Object.entries(root.assets)) {
      if (!isRecord(entry)) {
        fixed.push(`Dropped invalid asset entry "${assetId}"`);
        continue;
      }
      if (entry.kind !== 'voice' && entry.kind !== 'image') {
        fixed.push(`Dropped asset "${assetId}" with unsupported kind`);
        continue;
      }
      const cleanAsset: NonNullable<VideoSpec['assets']>[string] = {
        kind: entry.kind,
        mime: toStr(entry.mime, entry.kind === 'voice' ? 'audio/mpeg' : 'image/png', 80, `assets.${assetId}.mime`, fixed),
        bytes: Math.trunc(toNum(entry.bytes, 0, 0, 200_000_000, `assets.${assetId}.bytes`, fixed)),
      };
      if (entry.durationSec !== undefined) {
        cleanAsset.durationSec = toNum(entry.durationSec, 0, 0, 3600, `assets.${assetId}.durationSec`, fixed);
      }
      if (entry.width !== undefined) {
        cleanAsset.width = Math.trunc(toNum(entry.width, 1, 1, 8192, `assets.${assetId}.width`, fixed));
      }
      if (entry.height !== undefined) {
        cleanAsset.height = Math.trunc(toNum(entry.height, 1, 1, 8192, `assets.${assetId}.height`, fixed));
      }
      assets[assetId.slice(0, 64)] = cleanAsset;
    }
  }

  // 3. Scenes
  const rawScenes = Array.isArray(root.scenes) ? root.scenes : [];
  if (rawScenes.length === 0) {
    issues.push({
      path: 'scenes',
      code: 'no_scenes',
      message: 'Spec must contain at least one scene.',
      severity: 'error',
    });
    return { ok: false, issues, fixed, stats: { ...EMPTY_STATS, bytes: rawBytes } };
  }

  const usedSceneIds = new Set<string>();
  const scenes: Scene[] = [];

  for (let si = 0; si < rawScenes.length; si += 1) {
    if (scenes.length >= ENGINE_LIMITS.scenes) {
      fixed.push(`Trimmed scenes to maximum of ${ENGINE_LIMITS.scenes}`);
      break;
    }
    const rs = rawScenes[si];
    if (!isRecord(rs)) {
      fixed.push(`Dropped invalid scene at scenes[${si}]`);
      continue;
    }
    const sPath = `scenes[${si}]`;
    stripUnknownKeys(
      rs,
      ['id', 'beatId', 'start', 'dur', 'transitionIn', 'background', 'camera', 'nodes', 'effects'],
      sPath,
      fixed
    );

    const sceneId = makeUniqueId(
      typeof rs.id === 'string' ? rs.id : `s${si + 1}`,
      usedSceneIds,
      `${sPath}.id`,
      fixed
    );
    const dur = toNum(rs.dur, 3, SPEC_BOUNDS.sceneDurMin, SPEC_BOUNDS.sceneDurMax, `${sPath}.dur`, fixed);
    const start = toNum(rs.start, 0, 0, SPEC_BOUNDS.totalDurMax, `${sPath}.start`, fixed);

    // Transition
    let transitionIn: Scene['transitionIn'];
    if (isRecord(rs.transitionIn)) {
      stripUnknownKeys(rs.transitionIn, ['type', 'dur', 'dir'], `${sPath}.transitionIn`, fixed);
      const tType = rs.transitionIn.type;
      const validType =
        tType === 'cut' || tType === 'fade' || tType === 'slide' || tType === 'zoom' || tType === 'wipe'
          ? tType
          : 'fade';
      if (tType !== validType) fixed.push(`Replaced invalid transition type at ${sPath}.transitionIn.type`);
      const tDur = toNum(
        rs.transitionIn.dur,
        validType === 'cut' ? 0 : 0.4,
        0,
        Math.min(SPEC_BOUNDS.transitionDurMax, dur),
        `${sPath}.transitionIn.dur`,
        fixed
      );
      transitionIn = { type: validType, dur: tDur };
      const d = rs.transitionIn.dir;
      if (d === 'l' || d === 'r' || d === 'u' || d === 'd') {
        transitionIn.dir = d;
      }
    }

    // Background
    let background: Scene['background'];
    if (isRecord(rs.background)) {
      stripUnknownKeys(rs.background, ['kind', 'a', 'b', 'angleDeg'], `${sPath}.background`, fixed);
      const kind = rs.background.kind === 'gradient' ? 'gradient' : 'color';
      background = {
        kind,
        a: sanitizeColor(rs.background.a, palette, `${sPath}.background.a`, fixed, issues),
      };
      if (kind === 'gradient') {
        background.b = sanitizeColor(
          rs.background.b ?? palette.bg,
          palette,
          `${sPath}.background.b`,
          fixed,
          issues
        );
      } else if (rs.background.b !== undefined) {
        background.b = sanitizeColor(rs.background.b, palette, `${sPath}.background.b`, fixed, issues);
      }
      if (rs.background.angleDeg !== undefined) {
        background.angleDeg = toNum(rs.background.angleDeg, 180, -360, 360, `${sPath}.background.angleDeg`, fixed);
      }
    }

    // Camera
    const rc = isRecord(rs.camera) ? rs.camera : {};
    if (isRecord(rs.camera)) {
      stripUnknownKeys(rc, ['fovDeg', 'pos', 'target', 'roll', 'behaviors'], `${sPath}.camera`, fixed);
    }
    const camera: Scene['camera'] = {
      fovDeg: toNum(rc.fovDeg, 40, SPEC_BOUNDS.fovMin, SPEC_BOUNDS.fovMax, `${sPath}.camera.fovDeg`, fixed),
      pos: sanitizeVec3Anim(rc.pos, [0, 1.2, 3], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, dur, `${sPath}.camera.pos`, fixed),
      target: sanitizeVec3Anim(rc.target, [0, 0.8, 0], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, dur, `${sPath}.camera.target`, fixed),
    };
    if (rc.roll !== undefined) {
      camera.roll = sanitizeNumAnim(rc.roll, 0, -180, 180, dur, `${sPath}.camera.roll`, fixed);
    }
    const camBehaviors = sanitizeBehaviors(rc.behaviors, `${sPath}.camera.behaviors`, fixed);
    if (camBehaviors) camera.behaviors = camBehaviors;

    // Nodes
    const usedNodeIds = new Set<string>();
    const sanitizeNodes = (arr: unknown, depth: number, path: string): SpecNode[] => {
      if (!Array.isArray(arr)) return [];
      if (depth > ENGINE_LIMITS.treeDepth) {
        fixed.push(`Dropped nodes deeper than depth ${ENGINE_LIMITS.treeDepth} at ${path}`);
        issues.push({
          path,
          code: 'max_depth',
          message: `Exceeded maximum tree depth of ${ENGINE_LIMITS.treeDepth}`,
          severity: 'warn',
        });
        return [];
      }
      const list: SpecNode[] = [];
      for (let ni = 0; ni < arr.length; ni += 1) {
        const rn = arr[ni];
        const nPath = `${path}[${ni}]`;
        if (!isRecord(rn)) {
          fixed.push(`Dropped invalid node at ${nPath}`);
          continue;
        }
        stripUnknownKeys(rn, ['id', 'module', 'props', 'transform', 'visible', 'behaviors', 'children'], nPath, fixed);
        const modId = typeof rn.module === 'string' ? rn.module.trim() : '';
        const def = registry.get(modId);
        if (!def || def.kind !== 'node') {
          fixed.push(`Dropped node with unknown module "${modId || '(empty)'}" at ${nPath}`);
          issues.push({
            path: nPath,
            code: 'unknown_module',
            message: `Unknown node module "${modId || '(empty)'}" dropped`,
            severity: 'warn',
          });
          continue;
        }

        // Validate props against module schema; fall back to defaults merged on error.
        const rawProps = isRecord(rn.props) ? rn.props : {};
        const colorSafeProps = sanitizeColorFields(rawProps, palette, `${nPath}.props`, fixed, issues);
        const propCheck = def.schema.safeParse(colorSafeProps);
        let finalProps: Record<string, unknown>;
        if (propCheck.success) {
          finalProps = propCheck.data as Record<string, unknown>;
        } else {
          const baseDefaults = isRecord(def.defaults) ? { ...def.defaults } : {};
          const merged = { ...baseDefaults, ...colorSafeProps };
          const recheck = def.schema.safeParse(merged);
          finalProps = recheck.success
            ? (recheck.data as Record<string, unknown>)
            : baseDefaults;
          fixed.push(`Merged defaults for invalid props on module "${modId}" at ${nPath}`);
          issues.push({
            path: `${nPath}.props`,
            code: 'invalid_props',
            message: `Invalid props for "${modId}" repaired with module defaults`,
            severity: 'warn',
          });
        }

        // Verify image assetId exists
        if (modId === 'image') {
          const assetId = typeof finalProps.assetId === 'string' ? finalProps.assetId : '';
          if (!assetId || !assets[assetId] || assets[assetId].kind !== 'image') {
            fixed.push(`Dropped image node referencing missing asset "${assetId}" at ${nPath}`);
            issues.push({
              path: nPath,
              code: 'missing_asset',
              message: `Image asset "${assetId}" not found in spec.assets`,
              severity: 'warn',
            });
            continue;
          }
        }

        const nodeId = makeUniqueId(
          typeof rn.id === 'string' ? rn.id : `n${ni + 1}`,
          usedNodeIds,
          `${nPath}.id`,
          fixed
        );

        const node: SpecNode = {
          id: nodeId,
          module: modId,
          props: finalProps,
        };

        if (isRecord(rn.transform)) {
          stripUnknownKeys(rn.transform, ['pos', 'rot', 'scale'], `${nPath}.transform`, fixed);
          const tf: NonNullable<SpecNode['transform']> = {};
          if (rn.transform.pos !== undefined) {
            tf.pos = sanitizeVec3Anim(rn.transform.pos, [0, 0, 0], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, dur, `${nPath}.transform.pos`, fixed);
          }
          if (rn.transform.rot !== undefined) {
            tf.rot = sanitizeVec3Anim(rn.transform.rot, [0, 0, 0], SPEC_BOUNDS.rotMin, SPEC_BOUNDS.rotMax, dur, `${nPath}.transform.rot`, fixed);
          }
          if (rn.transform.scale !== undefined) {
            if (typeof rn.transform.scale === 'number' || typeof rn.transform.scale === 'string') {
              tf.scale = sanitizeNumAnim(rn.transform.scale, 1, SPEC_BOUNDS.scaleMin, SPEC_BOUNDS.scaleMax, dur, `${nPath}.transform.scale`, fixed);
            } else {
              tf.scale = sanitizeVec3Anim(rn.transform.scale, [1, 1, 1], SPEC_BOUNDS.scaleMin, SPEC_BOUNDS.scaleMax, dur, `${nPath}.transform.scale`, fixed);
            }
          }
          if (Object.keys(tf).length > 0) node.transform = tf;
        }

        if (isRecord(rn.visible)) {
          stripUnknownKeys(rn.visible, ['from', 'to'], `${nPath}.visible`, fixed);
          const vis: NonNullable<SpecNode['visible']> = {};
          if (rn.visible.from !== undefined) {
            vis.from = toNum(rn.visible.from, 0, 0, dur, `${nPath}.visible.from`, fixed);
          }
          if (rn.visible.to !== undefined) {
            vis.to = toNum(rn.visible.to, dur, vis.from ?? 0, dur, `${nPath}.visible.to`, fixed);
          }
          if (vis.from !== undefined || vis.to !== undefined) node.visible = vis;
        }

        const behaviors = sanitizeBehaviors(rn.behaviors, `${nPath}.behaviors`, fixed);
        if (behaviors) node.behaviors = behaviors;

        if (Array.isArray(rn.children) && rn.children.length > 0) {
          const kids = sanitizeNodes(rn.children, depth + 1, `${nPath}.children`);
          if (kids.length > 0) node.children = kids;
        }

        list.push(node);
      }
      return list;
    };

    const nodes = sanitizeNodes(rs.nodes, 1, `${sPath}.nodes`);

    // Effects
    const effects: EffectUse[] = [];
    if (Array.isArray(rs.effects)) {
      for (let ei = 0; ei < rs.effects.length; ei += 1) {
        if (effects.length >= ENGINE_LIMITS.effectsPerScene) {
          fixed.push(`Trimmed effects at ${sPath} to ${ENGINE_LIMITS.effectsPerScene}`);
          break;
        }
        const fx = rs.effects[ei];
        const fxPath = `${sPath}.effects[${ei}]`;
        if (!isRecord(fx)) {
          fixed.push(`Dropped invalid effect at ${fxPath}`);
          continue;
        }
        stripUnknownKeys(fx, ['module', 'props', 'from', 'to'], fxPath, fixed);
        const modId = typeof fx.module === 'string' ? fx.module.trim() : '';
        const def = registry.get(modId);
        if (!def || def.kind !== 'effect') {
          fixed.push(`Dropped unknown effect "${modId}" at ${fxPath}`);
          issues.push({
            path: fxPath,
            code: 'unknown_effect',
            message: `Unknown effect module "${modId}" dropped`,
            severity: 'warn',
          });
          continue;
        }
        const colorSafe = isRecord(fx.props)
          ? sanitizeColorFields(fx.props, palette, `${fxPath}.props`, fixed, issues)
          : {};
        const check = def.schema.safeParse(colorSafe);
        let fxProps: Record<string, unknown>;
        if (check.success) {
          fxProps = check.data as Record<string, unknown>;
        } else {
          const defs = isRecord(def.defaults) ? { ...def.defaults } : {};
          const recheck = def.schema.safeParse({ ...defs, ...colorSafe });
          fxProps = recheck.success ? (recheck.data as Record<string, unknown>) : defs;
          fixed.push(`Merged defaults for invalid effect props "${modId}" at ${fxPath}`);
        }
        const cleanFx: EffectUse = { module: modId, props: fxProps };
        if (fx.from !== undefined) cleanFx.from = toNum(fx.from, 0, 0, dur, `${fxPath}.from`, fixed);
        if (fx.to !== undefined) cleanFx.to = toNum(fx.to, dur, cleanFx.from ?? 0, dur, `${fxPath}.to`, fixed);
        effects.push(cleanFx);
      }
    }

    // Thin scene deterministically if over node, triangle, or draw budget (never drop lights).
    let metrics = estimateSceneMetrics(
      { id: sceneId, start, dur, camera, nodes, ...(effects.length ? { effects } : {}) },
      registry
    );
    let droppedForBudget = 0;
    while (
      metrics.nodes > ENGINE_LIMITS.nodesPerScene ||
      metrics.triangles > ENGINE_LIMITS.trianglesPerScene ||
      metrics.draws > ENGINE_LIMITS.drawsPerScene
    ) {
      if (!dropLastNonLightNode(nodes)) break;
      droppedForBudget += 1;
      metrics = estimateSceneMetrics(
        { id: sceneId, start, dur, camera, nodes, ...(effects.length ? { effects } : {}) },
        registry
      );
    }
    if (droppedForBudget > 0) {
      fixed.push(`Thinned ${droppedForBudget} node(s) in scene "${sceneId}" to stay within budget`);
      issues.push({
        path: `${sPath}.nodes`,
        code: 'scene_budget_thinned',
        message: `Scene "${sceneId}" exceeded budgets; dropped ${droppedForBudget} lowest-priority node(s)`,
        severity: 'warn',
      });
    }

    // Drop follow behaviors pointing to missing/dropped nodes
    const existingIds = new Set<string>();
    collectNodeIds(nodes, existingIds);
    camera.behaviors = dropMissingFollowTargets(camera.behaviors, existingIds, `${sPath}.camera.behaviors`, fixed, issues);
    pruneFollowRefsInNodes(nodes, existingIds, sPath, fixed, issues);

    const scene: Scene = {
      id: sceneId,
      start,
      dur,
      camera,
      nodes,
    };
    if (typeof rs.beatId === 'string' && rs.beatId.trim()) {
      scene.beatId = rs.beatId.trim().slice(0, 32);
    }
    if (transitionIn) scene.transitionIn = transitionIn;
    if (background) scene.background = background;
    if (effects.length > 0) scene.effects = effects;

    scenes.push(scene);
  }

  if (scenes.length === 0) {
    issues.push({
      path: 'scenes',
      code: 'no_scenes',
      message: 'No valid scenes remained after repair.',
      severity: 'error',
    });
    return { ok: false, issues, fixed, stats: { ...EMPTY_STATS, bytes: rawBytes } };
  }

  // Enforce contiguous starts and total duration <= 60s
  let laidOut = layoutScenes(scenes);
  if (laidOut.totalDuration > ENGINE_LIMITS.seconds) {
    const scale = ENGINE_LIMITS.seconds / laidOut.totalDuration;
    for (const sc of laidOut.scenes) {
      sc.dur = Math.max(SPEC_BOUNDS.sceneDurMin, roundNum(sc.dur * scale, 2));
    }
    laidOut = layoutScenes(laidOut.scenes);
    while (laidOut.totalDuration > ENGINE_LIMITS.seconds && laidOut.scenes.length > 1) {
      laidOut.scenes.pop();
      laidOut = layoutScenes(laidOut.scenes);
    }
    fixed.push(`Rescaled scene durations to ${laidOut.totalDuration}s to respect 60s limit`);
  } else if (laidOut.totalDuration < SPEC_BOUNDS.totalDurMin) {
    const boost = SPEC_BOUNDS.totalDurMin - laidOut.totalDuration;
    laidOut.scenes[laidOut.scenes.length - 1].dur = roundNum(
      laidOut.scenes[laidOut.scenes.length - 1].dur + boost,
      2
    );
    laidOut = layoutScenes(laidOut.scenes);
    fixed.push(`Extended final scene to meet ${SPEC_BOUNDS.totalDurMin}s minimum duration`);
  }

  // Verify original starts matched layout before noting repair
  for (let i = 0; i < laidOut.scenes.length; i += 1) {
    if (scenes[i] && Math.abs(scenes[i].start - laidOut.scenes[i].start) > 0.001) {
      fixed.push('Aligned scene start times contiguously from 0s');
      break;
    }
  }

  // Enforce global totalNodes budget
  let totalNodes = laidOut.scenes.reduce((acc, sc) => acc + countSceneTree(sc.nodes).count, 0);
  if (totalNodes > ENGINE_LIMITS.totalNodes) {
    let removed = 0;
    for (let i = laidOut.scenes.length - 1; i >= 0 && totalNodes > ENGINE_LIMITS.totalNodes; i -= 1) {
      while (totalNodes > ENGINE_LIMITS.totalNodes && dropLastNonLightNode(laidOut.scenes[i].nodes)) {
        totalNodes -= 1;
        removed += 1;
      }
    }
    if (removed > 0) {
      fixed.push(`Dropped ${removed} node(s) to stay under global ${ENGINE_LIMITS.totalNodes} node limit`);
    }
  }

  // 4. Meta
  const rm = isRecord(root.meta) ? root.meta : {};
  if (isRecord(root.meta)) {
    stripUnknownKeys(rm, ['id', 'title', 'aspect', 'width', 'height', 'fps', 'durationSec', 'seed', 'planRef'], 'meta', fixed);
  }
  const fpsRaw = rm.fps;
  const fps: 24 | 30 = fpsRaw === 24 ? 24 : 30;
  if (fpsRaw !== undefined && fpsRaw !== 24 && fpsRaw !== 30) {
    fixed.push('Set meta.fps to 30');
  }
  if (rm.aspect !== undefined && rm.aspect !== '9:16') {
    fixed.push('Forced meta.aspect to 9:16');
    issues.push({ path: 'meta.aspect', code: 'aspect_forced', message: 'Only 9:16 aspect is supported.', severity: 'warn' });
  }
  if (rm.width !== undefined && rm.width !== 1080) fixed.push('Forced meta.width to 1080');
  if (rm.height !== undefined && rm.height !== 1920) fixed.push('Forced meta.height to 1920');

  const meta: VideoSpec['meta'] = {
    id: toStr(rm.id, 'spec_1', 64, 'meta.id', fixed),
    title: toStr(rm.title, 'Untitled Video', 60, 'meta.title', fixed),
    aspect: '9:16',
    width: 1080,
    height: 1920,
    fps,
    durationSec: laidOut.totalDuration,
    seed: Math.trunc(toNum(rm.seed, 1, -2_147_483_648, 2_147_483_647, 'meta.seed', fixed)),
  };
  if (typeof rm.planRef === 'string' && rm.planRef.trim()) {
    meta.planRef = rm.planRef.trim().slice(0, 64);
  }
  if (typeof rm.durationSec === 'number' && Math.abs(rm.durationSec - meta.durationSec) > 0.001) {
    fixed.push(`Synced meta.durationSec to ${meta.durationSec}s`);
  }

  // 5. Captions
  const rcap = isRecord(root.captions) ? root.captions : {};
  if (isRecord(root.captions)) {
    stripUnknownKeys(rcap, ['mode', 'words', 'stylePreset'], 'captions', fixed);
  }
  const captions: VideoSpec['captions'] = {
    mode: rcap.mode === 'words' ? 'words' : 'none',
  };
  if (typeof rcap.stylePreset === 'string' && rcap.stylePreset.trim()) {
    captions.stylePreset = rcap.stylePreset.trim().slice(0, 48);
  }
  if (Array.isArray(rcap.words)) {
    const words: NonNullable<VideoSpec['captions']['words']> = [];
    for (let i = 0; i < rcap.words.length; i += 1) {
      if (words.length >= ENGINE_LIMITS.captionWords) {
        fixed.push(`Trimmed captions.words to ${ENGINE_LIMITS.captionWords}`);
        break;
      }
      const w = rcap.words[i];
      if (!isRecord(w) || typeof w.text !== 'string' || !w.text.trim()) continue;
      const t0 = toNum(w.t0, 0, 0, meta.durationSec, `captions.words[${i}].t0`, fixed);
      const t1 = toNum(w.t1, t0 + 0.2, t0, meta.durationSec, `captions.words[${i}].t1`, fixed);
      words.push({
        t0,
        t1,
        text: toStr(w.text, '', 40, `captions.words[${i}].text`, fixed),
      });
    }
    captions.words = words;
  }

  // 6. Audio (voice only — strip any music/sfx keys!)
  const raud = isRecord(root.audio) ? root.audio : {};
  if (isRecord(root.audio)) {
    stripUnknownKeys(raud, ['voice'], 'audio', fixed);
  }
  const audio: VideoSpec['audio'] = {};
  if (isRecord(raud.voice)) {
    stripUnknownKeys(raud.voice, ['assetId', 'gain', 'offsetSec'], 'audio.voice', fixed);
    const assetId = typeof raud.voice.assetId === 'string' ? raud.voice.assetId.trim() : '';
    if (assetId && assets[assetId] && assets[assetId].kind === 'voice') {
      audio.voice = {
        assetId,
        gain: toNum(raud.voice.gain, 1, 0, SPEC_BOUNDS.voiceGainMax, 'audio.voice.gain', fixed),
        offsetSec: toNum(raud.voice.offsetSec, 0, -10, meta.durationSec, 'audio.voice.offsetSec', fixed),
      };
    } else if (assetId) {
      fixed.push(`Dropped audio.voice referencing missing asset "${assetId}"`);
      issues.push({
        path: 'audio.voice.assetId',
        code: 'missing_asset',
        message: `Voice asset "${assetId}" not found in spec.assets`,
        severity: 'warn',
      });
    }
  }

  const candidate: VideoSpec = {
    v: ENGINE_SPEC_VERSION,
    meta,
    palette,
    scenes: laidOut.scenes,
    captions,
    audio,
    ...(Object.keys(assets).length > 0 ? { assets } : {}),
  };

  const finalCheck = VideoSpecSchema.safeParse(candidate);
  const stats = computeStats(candidate, registry);

  if (!finalCheck.success) {
    for (const issue of finalCheck.error.issues.slice(0, 8)) {
      issues.push({
        path: issue.path.join('.') || 'root',
        code: 'schema_error',
        message: issue.message,
        severity: 'error',
      });
    }
    return {
      ok: false,
      issues,
      fixed: Array.from(new Set(fixed)),
      stats,
    };
  }

  return {
    ok: true,
    spec: finalCheck.data,
    issues,
    fixed: Array.from(new Set(fixed)),
    stats,
  };
}

function computeStats(spec: VideoSpec, registry: ModuleRegistry): SpecStats {
  let nodes = 0;
  let maxNodesInScene = 0;
  let maxDepth = 0;
  let triangles = 0;
  let maxTrianglesInScene = 0;
  let draws = 0;
  let maxDrawsInScene = 0;

  for (const sc of spec.scenes) {
    const m = estimateSceneMetrics(sc, registry);
    nodes += m.nodes;
    triangles += m.triangles;
    draws += m.draws;
    if (m.nodes > maxNodesInScene) maxNodesInScene = m.nodes;
    if (m.maxDepth > maxDepth) maxDepth = m.maxDepth;
    if (m.triangles > maxTrianglesInScene) maxTrianglesInScene = m.triangles;
    if (m.draws > maxDrawsInScene) maxDrawsInScene = m.draws;
  }

  return {
    bytes: utf8ByteLength(JSON.stringify(spec)),
    scenes: spec.scenes.length,
    nodes,
    maxNodesInScene,
    maxDepth,
    triangles,
    maxTrianglesInScene,
    draws,
    maxDrawsInScene,
    durationSec: spec.meta.durationSec,
    captionWords: spec.captions.words?.length ?? 0,
  };
}

/**
 * Summarizes validator issues into at most 6 short plain-English lines.
 */
export function summarizeIssues(issues: readonly Issue[]): string[] {
  if (issues.length === 0) return [];
  const errors = issues.filter((i) => i.severity === 'error');
  const warns = issues.filter((i) => i.severity === 'warn');
  const ordered = [...errors, ...warns];

  const lines: string[] = [];
  const limit = ordered.length > 6 ? 5 : 6;
  for (let i = 0; i < Math.min(limit, ordered.length); i += 1) {
    const item = ordered[i];
    const prefix = item.severity === 'error' ? 'Error' : 'Note';
    lines.push(`${prefix} (${item.path}): ${item.message}`);
  }
  if (ordered.length > limit) {
    lines.push(`And ${ordered.length - limit} more issue(s).`);
  }
  return lines;
}
