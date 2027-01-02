import { CAPTION_FONT_ID_SET } from '@/lib/fonts/catalog';
import type { ModuleDef, ModuleRegistry } from '../registry/registry';
import {
  CAPTION_ANIM_SPEED_MAX,
  CAPTION_ANIM_SPEED_MIN,
  CAPTION_IN_ANIM_IDS,
  CAPTION_OUT_ANIM_IDS,
  ENGINE_LIMITS,
  ENGINE_SPEC_VERSION,
  HEX_REGEX,
  PALETTE_REF_REGEX,
  SPEC_BOUNDS,
  VideoSpecSchema,
  isValidCaptionPhraseStyleId,
  type Behavior,
  type CaptionLook,
  type CaptionLookBeforeStyle,
  type CaptionPhraseStyleId,
  type Ease,
  type EditClip,
  type EditClipKey,
  type EditSpec,
  type EditSpeedBaseline,
  type EditVoiceClip,
  type EffectUse,
  type Scene,
  type SpecNode,
  type SpecPalette,
  type TransitionIn,
  type VideoSpec,
} from '../spec/types';
import { resolveClips } from '../timeline/clips';
import { getClipOutputDuration, isDefaultSpeed, normalizeClipSpeed } from '../timeline/speed';
import { layoutScenes } from '../timeline/timeline';
import { clamp, roundNum, utf8ByteLength, type Vec3 } from '../util/rng';

export const CAPTION_MIN_WORD_SEC = 0.08;
const CAPTION_DROP_MIN_SEC = 0.04;
const SHORT_HEX_REGEX = /^#[0-9a-fA-F]{3}$/;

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

const CAPTION_LOOK_FONTS = CAPTION_FONT_ID_SET;
const CAPTION_LOOK_ANIMS = new Set<string>(CAPTION_IN_ANIM_IDS);
const CAPTION_LOOK_OUT_ANIMS = new Set<string>(CAPTION_OUT_ANIM_IDS);
const CAPTION_LOOK_OUTLINES = new Set(['none', 'thin', 'normal', 'thick']);
const CAPTION_LOOK_BOXES = new Set(['none', 'dark', 'light', 'yellow']);

function sanitizeCaptionLookNum(
  raw: unknown,
  min: number,
  max: number,
  label: string,
  fixed: string[]
): number | undefined {
  if (raw === undefined) return undefined;
  let num = Number.NaN;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    num = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      num = parsed;
      fixed.push(`Coerced numeric string for ${label}`);
    }
  }
  if (!Number.isFinite(num)) {
    fixed.push(`Dropped invalid ${label}`);
    return undefined;
  }
  const clamped = clamp(num, min, max);
  if (clamped !== num) {
    fixed.push(`Clamped ${label} to ${clamped}`);
  }
  return roundNum(clamped, 4);
}

function sanitizeCaptionLook(
  raw: unknown,
  fixed: string[]
): CaptionLook | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    fixed.push('Dropped invalid captions.look');
    return undefined;
  }
  stripUnknownKeys(
    raw,
    ['font', 'anim', 'animOut', 'animSpeed', 'outline', 'box', 'dx', 'dy', 'zoom', 'rotate'],
    'captions.look',
    fixed
  );
  const out: CaptionLook = {};

  if (raw.font !== undefined) {
    if (typeof raw.font === 'string' && CAPTION_LOOK_FONTS.has(raw.font)) {
      out.font = raw.font as CaptionLook['font'];
    } else {
      fixed.push('Dropped invalid captions.look.font');
    }
  }
  if (raw.anim !== undefined) {
    if (typeof raw.anim === 'string' && CAPTION_LOOK_ANIMS.has(raw.anim)) {
      out.anim = raw.anim as CaptionLook['anim'];
    } else {
      fixed.push('Dropped invalid captions.look.anim');
    }
  }
  if (raw.animOut !== undefined) {
    if (typeof raw.animOut === 'string' && CAPTION_LOOK_OUT_ANIMS.has(raw.animOut)) {
      out.animOut = raw.animOut as CaptionLook['animOut'];
    } else {
      fixed.push('Dropped invalid captions.look.animOut');
    }
  }
  const animSpeed = sanitizeCaptionLookNum(
    raw.animSpeed,
    CAPTION_ANIM_SPEED_MIN,
    CAPTION_ANIM_SPEED_MAX,
    'captions.look.animSpeed',
    fixed
  );
  if (animSpeed !== undefined) out.animSpeed = animSpeed;
  if (raw.outline !== undefined) {
    if (typeof raw.outline === 'string' && CAPTION_LOOK_OUTLINES.has(raw.outline)) {
      out.outline = raw.outline as CaptionLook['outline'];
    } else {
      fixed.push('Dropped invalid captions.look.outline');
    }
  }
  if (raw.box !== undefined) {
    if (typeof raw.box === 'string' && CAPTION_LOOK_BOXES.has(raw.box)) {
      out.box = raw.box as CaptionLook['box'];
    } else {
      fixed.push('Dropped invalid captions.look.box');
    }
  }

  const dx = sanitizeCaptionLookNum(raw.dx, -0.45, 0.45, 'captions.look.dx', fixed);
  if (dx !== undefined) out.dx = dx;
  const dy = sanitizeCaptionLookNum(raw.dy, -0.45, 0.45, 'captions.look.dy', fixed);
  if (dy !== undefined) out.dy = dy;
  const zoom = sanitizeCaptionLookNum(raw.zoom, 0.5, 2.0, 'captions.look.zoom', fixed);
  if (zoom !== undefined) out.zoom = zoom;
  const rotate = sanitizeCaptionLookNum(raw.rotate, -45, 45, 'captions.look.rotate', fixed);
  if (rotate !== undefined) out.rotate = rotate;

  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeCaptionLookBeforeStyle(
  raw: unknown,
  fixed: string[]
): CaptionLookBeforeStyle | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    fixed.push('Dropped invalid captions.lookBeforeStyle');
    return undefined;
  }
  stripUnknownKeys(
    raw,
    ['font', 'anim', 'animOut', 'animSpeed', 'outline', 'box'],
    'captions.lookBeforeStyle',
    fixed
  );
  const out: CaptionLookBeforeStyle = {};

  if (raw.font !== undefined) {
    if (typeof raw.font === 'string' && CAPTION_LOOK_FONTS.has(raw.font)) {
      out.font = raw.font as CaptionLookBeforeStyle['font'];
    } else {
      fixed.push('Dropped invalid captions.lookBeforeStyle.font');
    }
  }
  if (raw.anim !== undefined) {
    if (typeof raw.anim === 'string' && CAPTION_LOOK_ANIMS.has(raw.anim)) {
      out.anim = raw.anim as CaptionLookBeforeStyle['anim'];
    } else {
      fixed.push('Dropped invalid captions.lookBeforeStyle.anim');
    }
  }
  if (raw.animOut !== undefined) {
    if (typeof raw.animOut === 'string' && CAPTION_LOOK_OUT_ANIMS.has(raw.animOut)) {
      out.animOut = raw.animOut as CaptionLookBeforeStyle['animOut'];
    } else {
      fixed.push('Dropped invalid captions.lookBeforeStyle.animOut');
    }
  }
  const animSpeed = sanitizeCaptionLookNum(
    raw.animSpeed,
    CAPTION_ANIM_SPEED_MIN,
    CAPTION_ANIM_SPEED_MAX,
    'captions.lookBeforeStyle.animSpeed',
    fixed
  );
  if (animSpeed !== undefined) out.animSpeed = animSpeed;
  if (raw.outline !== undefined) {
    if (typeof raw.outline === 'string' && CAPTION_LOOK_OUTLINES.has(raw.outline)) {
      out.outline = raw.outline as CaptionLookBeforeStyle['outline'];
    } else {
      fixed.push('Dropped invalid captions.lookBeforeStyle.outline');
    }
  }
  if (raw.box !== undefined) {
    if (typeof raw.box === 'string' && CAPTION_LOOK_BOXES.has(raw.box)) {
      out.box = raw.box as CaptionLookBeforeStyle['box'];
    } else {
      fixed.push('Dropped invalid captions.lookBeforeStyle.box');
    }
  }

  return out;
}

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
  if (clamped !== num) {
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
  if (!trimmed) {
    fixed.push(`Replaced empty string for ${label}`);
    return fallback;
  }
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

function expandShortHex(hex: string): string {
  const h = hex.toLowerCase();
  return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
}

function cloneValue<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => cloneValue(item)) as unknown as T;
  }
  if (isRecord(val)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = cloneValue(v);
    }
    return out as T;
  }
  return val;
}

function formatIssuePath(basePath: string, segments: readonly PropertyKey[]): string {
  let out = basePath;
  for (const seg of segments) {
    if (typeof seg === 'number') {
      out += `[${seg}]`;
    } else {
      out += `.${String(seg)}`;
    }
  }
  return out;
}

function getValueAtPath(root: Record<string, unknown>, path: readonly PropertyKey[]): unknown {
  let cur: unknown = root;
  for (const seg of path) {
    if (Array.isArray(cur) && typeof seg === 'number') {
      if (seg < 0 || seg >= cur.length) return undefined;
      cur = cur[seg];
    } else if (isRecord(cur) && typeof seg === 'string') {
      cur = cur[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function setValueAtPath(root: Record<string, unknown>, path: readonly PropertyKey[], value: unknown): boolean {
  if (path.length === 0) return false;
  const parent = getValueAtPath(root, path.slice(0, -1));
  const last = path[path.length - 1];
  if (Array.isArray(parent) && typeof last === 'number' && last >= 0 && last < parent.length) {
    if (Object.is(parent[last], value)) return false;
    parent[last] = value;
    return true;
  }
  if (isRecord(parent) && typeof last === 'string') {
    if (Object.is(parent[last], value)) return false;
    parent[last] = value;
    return true;
  }
  return false;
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
  if (SHORT_HEX_REGEX.test(trimmed)) {
    const expanded = expandShortHex(trimmed);
    fixed.push(`Expanded shorthand hex "${trimmed}" to "${expanded}" at ${label}`);
    return expanded;
  }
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
      out[k] = Array.isArray(v) ? cloneValue(v) : v;
    }
  }
  return out;
}

function salvageProps(
  def: ModuleDef,
  rawProps: unknown,
  path: string,
  palette: SpecPalette,
  fixed: string[],
  issues: Issue[]
): Record<string, unknown> {
  const baseDefaults = isRecord(def.defaults) ? def.defaults : {};
  if (!isRecord(rawProps)) {
    fixed.push(
      rawProps === undefined
        ? `Defaulted missing props for module "${def.id}" at ${path}`
        : `Replaced invalid props for module "${def.id}" at ${path} with defaults`
    );
    issues.push({
      path,
      code: 'invalid_props',
      message: `Invalid props for "${def.id}" replaced with module defaults`,
      severity: 'warn',
    });
    return cloneValue(baseDefaults);
  }

  const current = sanitizeColorFields(rawProps, palette, path, fixed, issues);
  const initialCheck = def.schema.safeParse(current);
  if (initialCheck.success) {
    return initialCheck.data as Record<string, unknown>;
  }

  let salvaged = false;
  for (let pass = 0; pass < 8; pass += 1) {
    const check = def.schema.safeParse(current);
    if (check.success) {
      if (salvaged) {
        issues.push({
          path,
          code: 'invalid_props',
          message: `Invalid props for "${def.id}" repaired per field`,
          severity: 'warn',
        });
      }
      return check.data as Record<string, unknown>;
    }

    let mutated = false;
    const replacedTopKeys = new Set<string>();

    for (const issue of check.error.issues) {
      const issuePath = issue.path;

      // 1. Unknown keys at issue.path (root or nested object)
      if (issue.code === 'unrecognized_keys') {
        const keys = (issue as { keys?: unknown }).keys;
        const container = getValueAtPath(current, issuePath);
        if (isRecord(container) && Array.isArray(keys)) {
          for (const k of keys) {
            if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(container, k)) {
              delete container[k];
              mutated = true;
              fixed.push(`Removed unknown prop ${k} at ${formatIssuePath(path, issuePath)}`);
            }
          }
        }
        continue;
      }

      // 2. Clamp numeric too_big / too_small issues (scalars and tuple/array elements)
      if (
        (issue.code === 'too_big' || issue.code === 'too_small') &&
        (issue as { origin?: unknown }).origin === 'number'
      ) {
        const bound =
          issue.code === 'too_big'
            ? (issue as { maximum?: unknown }).maximum
            : (issue as { minimum?: unknown }).minimum;
        if (typeof bound === 'number' && Number.isFinite(bound)) {
          const val = getValueAtPath(current, issuePath);
          if (typeof val === 'number' && Number.isFinite(val)) {
            if (setValueAtPath(current, issuePath, bound)) {
              mutated = true;
              fixed.push(`Clamped ${formatIssuePath(path, issuePath)} to ${bound}`);
            }
            continue;
          }
        }
      }

      const topKey = typeof issuePath[0] === 'string' ? issuePath[0] : undefined;
      if (!topKey || replacedTopKeys.has(topKey)) continue;

      // 3. Expand scalar number into vector when default is an array (e.g. size: 2 -> [2, 2, 2])
      if (
        typeof current[topKey] === 'number' &&
        Number.isFinite(current[topKey]) &&
        Array.isArray(baseDefaults[topKey])
      ) {
        const scalar = current[topKey] as number;
        const len = (baseDefaults[topKey] as unknown[]).length;
        current[topKey] = Array(len).fill(scalar);
        replacedTopKeys.add(topKey);
        mutated = true;
        fixed.push(`Expanded scalar ${topKey} to vector at ${path}`);
        continue;
      }

      // 4. Replace only the invalid top-level key with its default, or remove it if optional without default
      if (Object.prototype.hasOwnProperty.call(baseDefaults, topKey)) {
        const nextVal = cloneValue(baseDefaults[topKey]);
        if (JSON.stringify(current[topKey]) !== JSON.stringify(nextVal)) {
          current[topKey] = nextVal;
          replacedTopKeys.add(topKey);
          mutated = true;
          fixed.push(`Replaced invalid prop ${topKey} at ${path} with default`);
        }
      } else if (Object.prototype.hasOwnProperty.call(current, topKey)) {
        delete current[topKey];
        replacedTopKeys.add(topKey);
        mutated = true;
        fixed.push(`Removed invalid prop ${topKey} at ${path}`);
      }
    }

    if (mutated) {
      salvaged = true;
    } else {
      break;
    }
  }

  const finalCheck = def.schema.safeParse(current);
  if (finalCheck.success) {
    if (salvaged) {
      issues.push({
        path,
        code: 'invalid_props',
        message: `Invalid props for "${def.id}" repaired per field`,
        severity: 'warn',
      });
    }
    return finalCheck.data as Record<string, unknown>;
  }

  fixed.push(`Merged defaults for invalid props on module "${def.id}" at ${path}`);
  issues.push({
    path,
    code: 'invalid_props',
    message: `Invalid props for "${def.id}" repaired with module defaults`,
    severity: 'warn',
  });
  return cloneValue(baseDefaults);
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
    let droppedKeys = 0;
    const mapped: Array<{ t: number; v: number; ease?: Ease; origIdx: number }> = [];
    for (let i = 0; i < raw.keys.length; i += 1) {
      const k = raw.keys[i];
      if (!isRecord(k)) {
        droppedKeys += 1;
        continue;
      }
      const entry: { t: number; v: number; ease?: Ease; origIdx: number } = {
        t: toNum(k.t, 0, 0, sceneDur, `${label}.t`, fixed),
        v: toNum(k.v, fallback, min, max, `${label}.v`, fixed),
        origIdx: i,
      };
      if (k.ease !== undefined) {
        if (typeof k.ease === 'string' && VALID_EASES.has(k.ease)) {
          entry.ease = k.ease as Ease;
        } else {
          fixed.push(`Removed invalid ease "${String(k.ease)}" at ${label}`);
        }
      }
      mapped.push(entry);
    }
    if (droppedKeys > 0) {
      fixed.push(`Dropped ${droppedKeys} invalid keyframe(s) at ${label}`);
    }

    let wasUnsorted = false;
    for (let i = 1; i < mapped.length; i += 1) {
      if (mapped[i].t < mapped[i - 1].t) {
        wasUnsorted = true;
        break;
      }
    }
    if (wasUnsorted) {
      mapped.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.origIdx - b.origIdx));
      fixed.push(`Sorted keyframes at ${label}`);
    }

    const deduped: Array<{ t: number; v: number; ease?: Ease }> = [];
    for (const k of mapped) {
      const clean = k.ease !== undefined ? { t: k.t, v: k.v, ease: k.ease } : { t: k.t, v: k.v };
      if (deduped.length > 0 && clean.t === deduped[deduped.length - 1].t) {
        deduped[deduped.length - 1] = clean;
        fixed.push(`Deduplicated keyframe at t=${clean.t} in ${label}`);
      } else {
        deduped.push(clean);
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
    let droppedKeys = 0;
    const mapped: Array<{ t: number; v: Vec3; ease?: Ease; origIdx: number }> = [];
    for (let i = 0; i < raw.keys.length; i += 1) {
      const k = raw.keys[i];
      if (!isRecord(k)) {
        droppedKeys += 1;
        continue;
      }
      const entry: { t: number; v: Vec3; ease?: Ease; origIdx: number } = {
        t: toNum(k.t, 0, 0, sceneDur, `${label}.t`, fixed),
        v: sanitizeVec3(k.v, fallback, min, max, `${label}.v`, fixed),
        origIdx: i,
      };
      if (k.ease !== undefined) {
        if (typeof k.ease === 'string' && VALID_EASES.has(k.ease)) {
          entry.ease = k.ease as Ease;
        } else {
          fixed.push(`Removed invalid ease "${String(k.ease)}" at ${label}`);
        }
      }
      mapped.push(entry);
    }
    if (droppedKeys > 0) {
      fixed.push(`Dropped ${droppedKeys} invalid keyframe(s) at ${label}`);
    }

    let wasUnsorted = false;
    for (let i = 1; i < mapped.length; i += 1) {
      if (mapped[i].t < mapped[i - 1].t) {
        wasUnsorted = true;
        break;
      }
    }
    if (wasUnsorted) {
      mapped.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.origIdx - b.origIdx));
      fixed.push(`Sorted keyframes at ${label}`);
    }

    const deduped: Array<{ t: number; v: Vec3; ease?: Ease }> = [];
    for (const k of mapped) {
      const clean = k.ease !== undefined ? { t: k.t, v: k.v, ease: k.ease } : { t: k.t, v: k.v };
      if (deduped.length > 0 && clean.t === deduped[deduped.length - 1].t) {
        deduped[deduped.length - 1] = clean;
        fixed.push(`Deduplicated keyframe at t=${clean.t} in ${label}`);
      } else {
        deduped.push(clean);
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

function resolveAxis(raw: unknown, type: string, path: string, fixed: string[]): 'x' | 'y' | 'z' {
  if (raw === 'x' || raw === 'y' || raw === 'z') return raw;
  if (raw === undefined) {
    fixed.push(`Defaulted ${type}.axis to y at ${path}`);
  } else {
    fixed.push(`Replaced invalid ${type}.axis with y at ${path}`);
  }
  return 'y';
}

function sanitizeBehaviors(
  raw: unknown,
  label: string,
  fixed: string[]
): Behavior[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    fixed.push(`Replaced invalid behaviors list at ${label}`);
    return undefined;
  }
  const out: Behavior[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (out.length >= ENGINE_LIMITS.behaviorsPerNode) {
      fixed.push(`Trimmed behaviors at ${label} to ${ENGINE_LIMITS.behaviorsPerNode}`);
      break;
    }
    const b = raw[i];
    const bPath = `${label}[${i}]`;
    if (!isRecord(b) || typeof b.type !== 'string') {
      fixed.push(`Dropped invalid behavior at ${bPath}`);
      continue;
    }
    switch (b.type) {
      case 'spin': {
        const axis = resolveAxis(b.axis, 'spin', bPath, fixed);
        if (b.rps === undefined) fixed.push(`Defaulted spin.rps to 0.25 at ${bPath}`);
        out.push({
          type: 'spin',
          axis,
          rps: toNum(b.rps, 0.25, -SPEC_BOUNDS.rpsMax, SPEC_BOUNDS.rpsMax, `${bPath}.rps`, fixed),
        });
        break;
      }
      case 'bob': {
        const axis = resolveAxis(b.axis, 'bob', bPath, fixed);
        if (b.amp === undefined) fixed.push(`Defaulted bob.amp to 0.2 at ${bPath}`);
        if (b.hz === undefined) fixed.push(`Defaulted bob.hz to 0.5 at ${bPath}`);
        const entry: Behavior = {
          type: 'bob',
          axis,
          amp: toNum(b.amp, 0.2, 0, SPEC_BOUNDS.ampMax, `${bPath}.amp`, fixed),
          hz: toNum(b.hz, 0.5, 0, SPEC_BOUNDS.hzMax, `${bPath}.hz`, fixed),
        };
        if (b.phase !== undefined) {
          entry.phase = toNum(b.phase, 0, -100, 100, `${bPath}.phase`, fixed);
        }
        out.push(entry);
        break;
      }
      case 'orbit': {
        if (b.center === undefined) fixed.push(`Defaulted orbit.center to [0,0,0] at ${bPath}`);
        if (b.radius === undefined) fixed.push(`Defaulted orbit.radius to 3 at ${bPath}`);
        if (b.rps === undefined) fixed.push(`Defaulted orbit.rps to 0.1 at ${bPath}`);
        const entry: Behavior = {
          type: 'orbit',
          center: sanitizeVec3(b.center, [0, 0, 0], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, `${bPath}.center`, fixed),
          radius: toNum(b.radius, 3, 0, SPEC_BOUNDS.posMax, `${bPath}.radius`, fixed),
          rps: toNum(b.rps, 0.1, -SPEC_BOUNDS.rpsMax, SPEC_BOUNDS.rpsMax, `${bPath}.rps`, fixed),
        };
        if (b.heightAmp !== undefined) {
          entry.heightAmp = toNum(b.heightAmp, 0, 0, SPEC_BOUNDS.ampMax, `${bPath}.heightAmp`, fixed);
        }
        if (b.phase !== undefined) {
          entry.phase = toNum(b.phase, 0, -100, 100, `${bPath}.phase`, fixed);
        }
        out.push(entry);
        break;
      }
      case 'shake':
        if (b.amp === undefined) fixed.push(`Defaulted shake.amp to 0.05 at ${bPath}`);
        if (b.hz === undefined) fixed.push(`Defaulted shake.hz to 4 at ${bPath}`);
        out.push({
          type: 'shake',
          amp: toNum(b.amp, 0.05, 0, SPEC_BOUNDS.ampMax, `${bPath}.amp`, fixed),
          hz: toNum(b.hz, 4, 0, SPEC_BOUNDS.hzMax, `${bPath}.hz`, fixed),
        });
        break;
      case 'pulse':
        if (b.amp === undefined) fixed.push(`Defaulted pulse.amp to 0.1 at ${bPath}`);
        if (b.hz === undefined) fixed.push(`Defaulted pulse.hz to 1 at ${bPath}`);
        out.push({
          type: 'pulse',
          amp: toNum(b.amp, 0.1, 0, SPEC_BOUNDS.ampMax, `${bPath}.amp`, fixed),
          hz: toNum(b.hz, 1, 0, SPEC_BOUNDS.hzMax, `${bPath}.hz`, fixed),
        });
        break;
      case 'follow':
        if (typeof b.nodeId === 'string' && b.nodeId.trim()) {
          if (b.offset === undefined) fixed.push(`Defaulted follow.offset to [0,1,3] at ${bPath}`);
          out.push({
            type: 'follow',
            nodeId: b.nodeId.trim().slice(0, 64),
            offset: sanitizeVec3(b.offset, [0, 1, 3], SPEC_BOUNDS.posMin, SPEC_BOUNDS.posMax, `${bPath}.offset`, fixed),
          });
        } else {
          fixed.push(`Dropped follow behavior without nodeId at ${bPath}`);
        }
        break;
      default:
        fixed.push(`Dropped unknown behavior "${b.type}" at ${bPath}`);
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
  const trimmed = base.trim();
  if (!trimmed) {
    fixed.push(`Replaced empty id at ${path} with "node"`);
  } else if (trimmed.length > 64) {
    fixed.push(`Trimmed id at ${path} to 64 characters`);
  }
  const clean = trimmed.slice(0, 64) || 'node';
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
  stripUnknownKeys(root, ['v', 'meta', 'palette', 'scenes', 'captions', 'audio', 'assets', 'edit'], 'root', fixed);

  // 1. Palette
  const rawPalette = isRecord(root.palette) ? root.palette : {};
  if (isRecord(root.palette)) {
    stripUnknownKeys(rawPalette, ['bg', 'colors'], 'palette', fixed);
  } else if (root.palette !== undefined) {
    fixed.push('Replaced invalid palette with defaults');
  }
  let bg = '#0f172a';
  if (typeof rawPalette.bg === 'string' && HEX_REGEX.test(rawPalette.bg.trim())) {
    bg = rawPalette.bg.trim().toLowerCase();
  } else if (typeof rawPalette.bg === 'string' && SHORT_HEX_REGEX.test(rawPalette.bg.trim())) {
    const trimmedBg = rawPalette.bg.trim();
    bg = expandShortHex(trimmedBg);
    fixed.push(`Expanded shorthand hex "${trimmedBg}" to "${bg}" at palette.bg`);
  } else {
    fixed.push('Replaced invalid palette.bg with #0f172a');
  }
  if (rawPalette.colors !== undefined && !Array.isArray(rawPalette.colors)) {
    fixed.push('Replaced invalid palette.colors with empty list');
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
    } else if (typeof c === 'string' && SHORT_HEX_REGEX.test(c.trim())) {
      const trimmedC = c.trim();
      const expanded = expandShortHex(trimmedC);
      colors.push(expanded);
      fixed.push(`Expanded shorthand hex "${trimmedC}" to "${expanded}" at palette.colors[${i}]`);
    } else {
      fixed.push(`Dropped invalid palette color at palette.colors[${i}]`);
    }
  }
  const palette: SpecPalette = { bg, colors };

  // 2. Assets (references only)
  const assets: NonNullable<VideoSpec['assets']> = {};
  if (root.assets !== undefined && !isRecord(root.assets)) {
    fixed.push('Dropped invalid assets map');
  } else if (isRecord(root.assets)) {
    for (const [assetId, entry] of Object.entries(root.assets)) {
      if (!isRecord(entry)) {
        fixed.push(`Dropped invalid asset entry "${assetId}"`);
        continue;
      }
      stripUnknownKeys(
        entry,
        ['kind', 'mime', 'bytes', 'durationSec', 'width', 'height'],
        `assets.${assetId}`,
        fixed
      );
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
      const safeId = assetId.slice(0, 64);
      if (assetId.length > 64) {
        fixed.push(`Trimmed asset id "${safeId}" to 64 characters`);
      }
      assets[safeId] = cleanAsset;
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
      } else if (d !== undefined) {
        fixed.push(`Removed invalid transition dir "${String(d)}" at ${sPath}.transitionIn.dir`);
      }
    }

    // Background
    let background: Scene['background'];
    if (isRecord(rs.background)) {
      stripUnknownKeys(rs.background, ['kind', 'a', 'b', 'angleDeg'], `${sPath}.background`, fixed);
      const rawKind = rs.background.kind;
      const kind = rawKind === 'gradient' ? 'gradient' : 'color';
      if (rawKind !== 'color' && rawKind !== 'gradient') {
        fixed.push(`Replaced invalid background kind at ${sPath}.background.kind with "color"`);
      }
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
    } else if (rs.camera !== undefined) {
      fixed.push(`Replaced invalid camera at ${sPath}.camera with defaults`);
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
      if (!Array.isArray(arr)) {
        if (arr !== undefined) fixed.push(`Replaced invalid list at ${path}`);
        return [];
      }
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

        // Validate props per-field against module schema; fall back to defaults only if unrecoverable.
        const finalProps = salvageProps(def, rn.props, `${nPath}.props`, palette, fixed, issues);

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

        if (rn.children !== undefined && !Array.isArray(rn.children)) {
          fixed.push(`Replaced invalid list at ${nPath}.children`);
        } else if (Array.isArray(rn.children) && rn.children.length > 0) {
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
    if (rs.effects !== undefined && !Array.isArray(rs.effects)) {
      fixed.push(`Replaced invalid list at ${sPath}.effects`);
    } else if (Array.isArray(rs.effects)) {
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
        const fxProps = salvageProps(def, fx.props, `${fxPath}.props`, palette, fixed, issues);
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
    if (rs.beatId !== undefined) {
      if (typeof rs.beatId === 'string' && rs.beatId.trim()) {
        const trimmedBeat = rs.beatId.trim();
        if (trimmedBeat.length > 32) {
          fixed.push(`Trimmed ${sPath}.beatId to 32 characters`);
        }
        scene.beatId = trimmedBeat.slice(0, 32);
      } else {
        fixed.push(`Dropped invalid beatId at ${sPath}.beatId`);
      }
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
  } else if (root.meta !== undefined) {
    fixed.push('Replaced invalid meta with defaults');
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
  if (rm.planRef !== undefined) {
    if (typeof rm.planRef === 'string' && rm.planRef.trim()) {
      const trimmedRef = rm.planRef.trim();
      if (trimmedRef.length > 64) {
        fixed.push('Trimmed meta.planRef to 64 characters');
      }
      meta.planRef = trimmedRef.slice(0, 64);
    } else {
      fixed.push('Dropped invalid meta.planRef');
    }
  }
  if (
    rm.durationSec !== undefined &&
    (typeof rm.durationSec !== 'number' ||
      !Number.isFinite(rm.durationSec) ||
      Math.abs(rm.durationSec - meta.durationSec) > 0.001)
  ) {
    fixed.push(`Synced meta.durationSec to ${meta.durationSec}s`);
  }

  // 5. Captions (normalised strictly after meta.durationSec is final)
  const rcap = isRecord(root.captions) ? root.captions : {};
  if (isRecord(root.captions)) {
    stripUnknownKeys(
      rcap,
      ['mode', 'words', 'stylePreset', 'look', 'lookBeforeStyle', 'phraseStyle'],
      'captions',
      fixed
    );
  } else if (root.captions !== undefined) {
    fixed.push('Replaced invalid captions with defaults');
  }
  if (rcap.mode !== undefined && rcap.mode !== 'words' && rcap.mode !== 'none') {
    fixed.push('Replaced invalid captions.mode with "none"');
  }
  const captions: VideoSpec['captions'] = {
    mode: rcap.mode === 'words' ? 'words' : 'none',
  };
  if (rcap.stylePreset !== undefined) {
    if (typeof rcap.stylePreset === 'string' && rcap.stylePreset.trim()) {
      const trimmedPreset = rcap.stylePreset.trim();
      if (trimmedPreset.length > 48) {
        fixed.push('Trimmed captions.stylePreset to 48 characters');
      }
      captions.stylePreset = trimmedPreset.slice(0, 48);
    } else {
      fixed.push('Dropped invalid captions.stylePreset');
    }
  }
  if (rcap.phraseStyle !== undefined) {
    if (typeof rcap.phraseStyle === 'string') {
      const trimmedPhraseStyle = rcap.phraseStyle.trim();
      if (isValidCaptionPhraseStyleId(trimmedPhraseStyle)) {
        captions.phraseStyle = trimmedPhraseStyle;
      } else if (trimmedPhraseStyle) {
        fixed.push(`Dropped unknown captions.phraseStyle "${trimmedPhraseStyle.slice(0, 32)}"`);
      } else {
        fixed.push('Dropped empty captions.phraseStyle');
      }
    } else {
      fixed.push('Dropped invalid captions.phraseStyle');
    }
  }
  const cleanLook = sanitizeCaptionLook(rcap.look, fixed);
  if (cleanLook) {
    captions.look = cleanLook;
  }
  const cleanLookBeforeStyle = sanitizeCaptionLookBeforeStyle(rcap.lookBeforeStyle, fixed);
  if (cleanLookBeforeStyle !== undefined) {
    captions.lookBeforeStyle = cleanLookBeforeStyle;
  }
  if (rcap.words !== undefined && !Array.isArray(rcap.words)) {
    fixed.push('Replaced invalid captions.words with empty list');
  } else if (Array.isArray(rcap.words)) {
    let dur = meta.durationSec;
    if (isRecord(root.edit)) {
      let editedSpan = 0;
      if (Array.isArray(root.edit.clips)) {
        let clipTotal = 0;
        const sceneDurById = new Map<string, number>();
        for (const sc of laidOut.scenes) sceneDurById.set(sc.id, sc.dur);
        for (const rc of root.edit.clips.slice(0, ENGINE_LIMITS.editClips)) {
          if (!isRecord(rc) || typeof rc.sceneId !== 'string') continue;
          const sDur = sceneDurById.get(rc.sceneId.trim());
          if (sDur === undefined) continue;
          const cIn = typeof rc.in === 'number' && Number.isFinite(rc.in) ? clamp(rc.in, 0, sDur) : 0;
          const cOut = typeof rc.out === 'number' && Number.isFinite(rc.out) ? clamp(rc.out, 0, sDur) : sDur;
          const cSpeed = typeof rc.speed === 'number' && Number.isFinite(rc.speed) ? normalizeClipSpeed(rc.speed) : 1;
          clipTotal += getClipOutputDuration(cIn, cOut, cSpeed);
        }
        editedSpan = Math.max(editedSpan, clipTotal);
      }
      if (Array.isArray(root.edit.voiceClips)) {
        const rawOffset =
          isRecord(root.audio) &&
          isRecord(root.audio.voice) &&
          typeof root.audio.voice.offsetSec === 'number' &&
          Number.isFinite(root.audio.voice.offsetSec)
            ? root.audio.voice.offsetSec
            : 0;
        for (const rv of root.edit.voiceClips.slice(0, ENGINE_LIMITS.voiceClips)) {
          if (
            !isRecord(rv) ||
            typeof rv.in !== 'number' || !Number.isFinite(rv.in) ||
            typeof rv.out !== 'number' || !Number.isFinite(rv.out) ||
            typeof rv.at !== 'number' || !Number.isFinite(rv.at)
          ) {
            continue;
          }
          const vSpeed = typeof rv.speed === 'number' && Number.isFinite(rv.speed) ? normalizeClipSpeed(rv.speed) : 1;
          const vEnd = rv.at + rawOffset + getClipOutputDuration(rv.in, rv.out, vSpeed);
          if (vEnd > editedSpan) editedSpan = vEnd;
        }
      }
      if (editedSpan > dur) {
        dur = Math.min(SPEC_BOUNDS.editedTotalDurMax, roundNum(editedSpan, 4));
      }
    }
    let droppedEmpty = 0;
    let droppedInvalidOrRange = 0;
    let clampedT1 = 0;
    let extendedMinDur = 0;
    let trimmedOverlap = 0;
    let droppedTooShort = 0;

    const candidates: Array<{
      t0: number;
      t1: number;
      text: string;
      brk?: true;
      phraseStyle?: CaptionPhraseStyleId;
      origIdx: number;
    }> = [];
    for (let i = 0; i < rcap.words.length; i += 1) {
      const w = rcap.words[i];
      if (!isRecord(w) || typeof w.text !== 'string' || !w.text.trim()) {
        droppedEmpty += 1;
        continue;
      }
      stripUnknownKeys(w, ['t0', 't1', 'text', 'brk', 'phraseStyle'], `captions.words[${i}]`, fixed);

      let brk: true | undefined;
      if (w.brk !== undefined) {
        if (typeof w.brk === 'boolean') {
          if (w.brk) brk = true;
        } else {
          fixed.push(`Dropped invalid captions.words[${i}].brk`);
        }
      }

      let wordPhraseStyle: CaptionPhraseStyleId | undefined;
      if (w.phraseStyle !== undefined) {
        if (typeof w.phraseStyle === 'string') {
          const trimmedWordStyle = w.phraseStyle.trim();
          if (isValidCaptionPhraseStyleId(trimmedWordStyle)) {
            wordPhraseStyle = trimmedWordStyle;
          } else if (trimmedWordStyle) {
            fixed.push(`Dropped unknown captions.words[${i}].phraseStyle "${trimmedWordStyle.slice(0, 32)}"`);
          } else {
            fixed.push(`Dropped empty captions.words[${i}].phraseStyle`);
          }
        } else {
          fixed.push(`Dropped invalid captions.words[${i}].phraseStyle`);
        }
      }

      let rawT0 = Number.NaN;
      if (typeof w.t0 === 'number' && Number.isFinite(w.t0)) {
        rawT0 = w.t0;
      } else if (typeof w.t0 === 'string' && w.t0.trim() !== '') {
        const parsed = Number(w.t0);
        if (Number.isFinite(parsed)) {
          rawT0 = parsed;
          fixed.push(`Coerced numeric string for captions.words[${i}].t0`);
        }
      }
      if (!Number.isFinite(rawT0) || rawT0 < 0 || rawT0 >= dur) {
        droppedInvalidOrRange += 1;
        continue;
      }
      const t0 = roundNum(rawT0, 4);

      let rawT1 = Number.NaN;
      if (typeof w.t1 === 'number' && Number.isFinite(w.t1)) {
        rawT1 = w.t1;
      } else if (typeof w.t1 === 'string' && w.t1.trim() !== '') {
        const parsed = Number(w.t1);
        if (Number.isFinite(parsed)) {
          rawT1 = parsed;
          fixed.push(`Coerced numeric string for captions.words[${i}].t1`);
        }
      }
      let t1: number;
      if (!Number.isFinite(rawT1)) {
        t1 = roundNum(Math.min(t0 + 0.2, dur), 4);
        clampedT1 += 1;
      } else {
        const clamped = clamp(rawT1, t0, dur);
        if (Math.abs(clamped - rawT1) > 1e-9) clampedT1 += 1;
        t1 = roundNum(clamped, 4);
      }

      const trimmedText = w.text.trim();
      const text = trimmedText.length > 40 ? trimmedText.slice(0, 40) : trimmedText;
      if (trimmedText.length > 40) {
        fixed.push(`Trimmed captions.words[${i}].text to 40 characters`);
      }

      candidates.push({
        t0,
        t1,
        text,
        ...(brk ? { brk } : {}),
        ...(wordPhraseStyle ? { phraseStyle: wordPhraseStyle } : {}),
        origIdx: i,
      });
    }

    // Stable-sort by start time
    let wasUnsorted = false;
    for (let i = 1; i < candidates.length; i += 1) {
      if (candidates[i].t0 < candidates[i - 1].t0) {
        wasUnsorted = true;
        break;
      }
    }
    if (wasUnsorted) {
      candidates.sort((a, b) => (a.t0 !== b.t0 ? a.t0 - b.t0 : a.origIdx - b.origIdx));
      fixed.push('Sorted caption words by start time');
    }

    // Remove overlaps first (trim w[i].t1 = w[i+1].t0, dropping if < 0.04s)
    const nonOverlapping: Array<{
      t0: number;
      t1: number;
      text: string;
      brk?: true;
      phraseStyle?: CaptionPhraseStyleId;
    }> = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const cur = {
        t0: candidates[i].t0,
        t1: candidates[i].t1,
        text: candidates[i].text,
        ...(candidates[i].brk ? { brk: true as const } : {}),
        ...(candidates[i].phraseStyle ? { phraseStyle: candidates[i].phraseStyle } : {}),
      };
      while (nonOverlapping.length > 0 && nonOverlapping[nonOverlapping.length - 1].t1 > cur.t0) {
        const prev = nonOverlapping[nonOverlapping.length - 1];
        const nextT1 = roundNum(cur.t0, 4);
        if (nextT1 - prev.t0 < CAPTION_DROP_MIN_SEC - 1e-9) {
          nonOverlapping.pop();
          droppedTooShort += 1;
        } else {
          prev.t1 = nextT1;
          trimmedOverlap += 1;
        }
      }
      nonOverlapping.push(cur);
    }

    // Enforce minimum duration (0.08s, bounded by next word start and durationSec) for idempotence
    const finalWords: NonNullable<VideoSpec['captions']['words']> = [];
    for (let i = 0; i < nonOverlapping.length; i += 1) {
      const w = nonOverlapping[i];
      const cap = i + 1 < nonOverlapping.length ? Math.min(dur, nonOverlapping[i + 1].t0) : dur;
      if (w.t1 - w.t0 < CAPTION_MIN_WORD_SEC - 1e-9) {
        const extended = roundNum(Math.min(w.t0 + CAPTION_MIN_WORD_SEC, cap), 4);
        if (extended > w.t1 + 1e-9) {
          w.t1 = extended;
          extendedMinDur += 1;
        }
      }
      if (w.t1 - w.t0 < CAPTION_DROP_MIN_SEC - 1e-9) {
        droppedTooShort += 1;
        continue;
      }
      finalWords.push(w);
    }

    if (finalWords.length > ENGINE_LIMITS.captionWords) {
      const over = finalWords.length - ENGINE_LIMITS.captionWords;
      finalWords.length = ENGINE_LIMITS.captionWords;
      fixed.push(`Trimmed ${over} caption word(s) to stay within ${ENGINE_LIMITS.captionWords} limit`);
    }

    if (droppedEmpty > 0) fixed.push(`Dropped ${droppedEmpty} empty or invalid caption word(s)`);
    if (droppedInvalidOrRange > 0) {
      fixed.push(`Dropped ${droppedInvalidOrRange} caption word(s) with invalid or out-of-range start time`);
    }
    if (clampedT1 > 0) fixed.push(`Clamped ${clampedT1} caption word end time(s) to valid range`);
    if (extendedMinDur > 0) {
      fixed.push(`Extended ${extendedMinDur} caption word(s) to minimum ${CAPTION_MIN_WORD_SEC}s duration`);
    }
    if (trimmedOverlap > 0) fixed.push(`Trimmed ${trimmedOverlap} overlapping caption word(s)`);
    if (droppedTooShort > 0) {
      fixed.push(`Dropped ${droppedTooShort} caption word(s) shorter than ${CAPTION_DROP_MIN_SEC}s`);
    }

    captions.words = finalWords;
  }

  // 6. Audio (voice only — strip any music/sfx keys!)
  const raud = isRecord(root.audio) ? root.audio : {};
  if (isRecord(root.audio)) {
    stripUnknownKeys(raud, ['voice'], 'audio', fixed);
  } else if (root.audio !== undefined) {
    fixed.push('Replaced invalid audio with empty object');
  }
  const audio: VideoSpec['audio'] = {};
  if (raud.voice !== undefined && !isRecord(raud.voice)) {
    fixed.push('Dropped invalid audio.voice');
  } else if (isRecord(raud.voice)) {
    stripUnknownKeys(
      raud.voice,
      ['assetId', 'gain', 'offsetSec', 'fadeInSec', 'fadeOutSec'],
      'audio.voice',
      fixed
    );
    const assetId = typeof raud.voice.assetId === 'string' ? raud.voice.assetId.trim() : '';
    if (assetId && assets[assetId] && assets[assetId].kind === 'voice') {
      const fadeInSec =
        raud.voice.fadeInSec !== undefined
          ? toNum(raud.voice.fadeInSec, 0, 0, SPEC_BOUNDS.voiceFadeMax, 'audio.voice.fadeInSec', fixed)
          : 0;
      const fadeOutSec =
        raud.voice.fadeOutSec !== undefined
          ? toNum(raud.voice.fadeOutSec, 0, 0, SPEC_BOUNDS.voiceFadeMax, 'audio.voice.fadeOutSec', fixed)
          : 0;
      audio.voice = {
        assetId,
        gain: toNum(raud.voice.gain, 1, 0, SPEC_BOUNDS.voiceGainMax, 'audio.voice.gain', fixed),
        offsetSec: toNum(raud.voice.offsetSec, 0, -10, meta.durationSec, 'audio.voice.offsetSec', fixed),
        ...(fadeInSec > 0 ? { fadeInSec } : {}),
        ...(fadeOutSec > 0 ? { fadeOutSec } : {}),
      };
    } else if (assetId) {
      fixed.push(`Dropped audio.voice referencing missing asset "${assetId}"`);
      issues.push({
        path: 'audio.voice.assetId',
        code: 'missing_asset',
        message: `Voice asset "${assetId}" not found in spec.assets`,
        severity: 'warn',
      });
    } else {
      fixed.push('Dropped audio.voice without valid assetId');
    }
  }

  // 7. Edit layer (optional; never modifies scenes, captions, voice, or meta.durationSec)
  let editSpec: EditSpec | undefined;
  if (root.edit !== undefined) {
    if (!isRecord(root.edit)) {
      fixed.push('Dropped invalid edit object');
    } else {
      stripUnknownKeys(root.edit, ['clips', 'voiceClips', 'globalSpeed', 'speedBaseline'], 'edit', fixed);
      let validClips: EditClip[] | undefined;

      if (root.edit.clips !== undefined) {
        if (!Array.isArray(root.edit.clips)) {
          fixed.push('Dropped invalid edit.clips list');
        } else {
          const sceneDurById = new Map<string, number>();
          for (const sc of laidOut.scenes) {
            sceneDurById.set(sc.id, sc.dur);
          }
          const preClips: EditClip[] = [];
          let droppedInvalidClips = 0;
          if (root.edit.clips.length > ENGINE_LIMITS.editClips) {
            fixed.push(`Trimmed edit.clips to ${ENGINE_LIMITS.editClips} entries`);
          }
          const clipCap = Math.min(ENGINE_LIMITS.editClips, root.edit.clips.length);
          for (let i = 0; i < clipCap; i += 1) {
            const rc = root.edit.clips[i];
            if (!isRecord(rc)) {
              droppedInvalidClips += 1;
              continue;
            }
            const cPath = `edit.clips[${i}]`;
            stripUnknownKeys(rc, ['id', 'sceneId', 'in', 'out', 'speed', 'transition', 'keys'], cPath, fixed);
            const rawId = typeof rc.id === 'string' ? rc.id.trim() : '';
            const rawSceneId = typeof rc.sceneId === 'string' ? rc.sceneId.trim() : '';
            const sceneDur = rawSceneId ? sceneDurById.get(rawSceneId) : undefined;
            if (!rawId || !rawSceneId || sceneDur === undefined) {
              droppedInvalidClips += 1;
              continue;
            }
            const safeId = rawId.slice(0, 64);
            if (rawId.length > 64) {
              fixed.push(`Trimmed ${cPath}.id to 64 characters`);
            }
            const rawIn = toNum(rc.in, 0, 0, sceneDur, `${cPath}.in`, fixed);
            const rawOut = toNum(rc.out, sceneDur, 0, sceneDur, `${cPath}.out`, fixed);
            if (rawOut - rawIn < SPEC_BOUNDS.clipDurMin - 1e-6) {
              droppedInvalidClips += 1;
              continue;
            }

            let transition: TransitionIn | undefined;
            if (isRecord(rc.transition)) {
              stripUnknownKeys(rc.transition, ['type', 'dur', 'dir'], `${cPath}.transition`, fixed);
              const tType = rc.transition.type;
              const validType: TransitionIn['type'] =
                tType === 'cut' || tType === 'fade' || tType === 'slide' || tType === 'zoom' || tType === 'wipe'
                  ? tType
                  : 'cut';
              if (tType !== validType) {
                fixed.push(`Replaced invalid transition type at ${cPath}.transition.type`);
              }
              const tDur = toNum(
                rc.transition.dur,
                0,
                0,
                SPEC_BOUNDS.transitionDurMax,
                `${cPath}.transition.dur`,
                fixed
              );
              transition = { type: validType, dur: tDur };
              const d = rc.transition.dir;
              if (d === 'l' || d === 'r' || d === 'u' || d === 'd') {
                transition.dir = d;
              } else if (d !== undefined) {
                fixed.push(`Removed invalid transition dir "${String(d)}" at ${cPath}.transition.dir`);
              }
            } else if (rc.transition !== undefined) {
              fixed.push(`Dropped invalid transition at ${cPath}.transition`);
            }

            let keys: EditClipKey[] | undefined;
            if (Array.isArray(rc.keys)) {
              const cleanKeys: EditClipKey[] = [];
              if (rc.keys.length > ENGINE_LIMITS.keysPerClip) {
                fixed.push(`Trimmed ${cPath}.keys to ${ENGINE_LIMITS.keysPerClip} entries`);
              }
              const kCap = Math.min(ENGINE_LIMITS.keysPerClip, rc.keys.length);
              for (let j = 0; j < kCap; j += 1) {
                const rk = rc.keys[j];
                if (!isRecord(rk)) {
                  fixed.push(`Dropped invalid keyframe at ${cPath}.keys[${j}]`);
                  continue;
                }
                const kPath = `${cPath}.keys[${j}]`;
                stripUnknownKeys(rk, ['t', 'zoom', 'x', 'y'], kPath, fixed);
                cleanKeys.push({
                  t: toNum(rk.t, 0, 0, sceneDur, `${kPath}.t`, fixed),
                  zoom: toNum(rk.zoom, 1, SPEC_BOUNDS.clipZoomMin, SPEC_BOUNDS.clipZoomMax, `${kPath}.zoom`, fixed),
                  x: toNum(rk.x, 0, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax, `${kPath}.x`, fixed),
                  y: toNum(rk.y, 0, -SPEC_BOUNDS.clipOffsetMax, SPEC_BOUNDS.clipOffsetMax, `${kPath}.y`, fixed),
                });
              }
              if (cleanKeys.length > 0) keys = cleanKeys;
            } else if (rc.keys !== undefined) {
              fixed.push(`Dropped invalid keys at ${cPath}.keys`);
            }

            let clipSpeed: number | undefined;
            if (rc.speed !== undefined) {
              if (typeof rc.speed === 'number' && Number.isFinite(rc.speed)) {
                const clampedSpeed = toNum(
                  rc.speed,
                  1,
                  SPEC_BOUNDS.speedMin,
                  SPEC_BOUNDS.speedMax,
                  `${cPath}.speed`,
                  fixed
                );
                const normSpeed = normalizeClipSpeed(clampedSpeed);
                if (!isDefaultSpeed(normSpeed)) clipSpeed = normSpeed;
              } else {
                fixed.push(`Dropped invalid ${cPath}.speed`);
              }
            }

            preClips.push({
              id: safeId,
              sceneId: rawSceneId,
              in: roundNum(rawIn, 4),
              out: roundNum(rawOut, 4),
              ...(clipSpeed !== undefined ? { speed: clipSpeed } : {}),
              ...(transition ? { transition } : {}),
              ...(keys ? { keys } : {}),
            });
          }

          const resolved = resolveClips({
            v: ENGINE_SPEC_VERSION,
            meta,
            palette,
            scenes: laidOut.scenes,
            captions,
            audio,
            ...(Object.keys(assets).length > 0 ? { assets } : {}),
            edit: { clips: preClips },
          });
          if (resolved && resolved.length > 0) {
            if (resolved.length < preClips.length) {
              droppedInvalidClips += preClips.length - resolved.length;
            }
            validClips = resolved.map((c) => ({
              id: c.id,
              sceneId: c.sceneId,
              in: c.in,
              out: c.out,
              ...(!isDefaultSpeed(c.speed) ? { speed: c.speed } : {}),
              ...(c.transition ? { transition: c.transition } : {}),
              ...(c.keys ? { keys: c.keys } : {}),
            }));
          } else if (root.edit.clips.length > 0) {
            fixed.push('Dropped invalid edit layer with no valid clips');
          }
          if (droppedInvalidClips > 0 && validClips) {
            fixed.push(`Dropped ${droppedInvalidClips} invalid or overlapping edit clip(s)`);
          }
        }
      }

      let validVoiceClips: EditVoiceClip[] | undefined;
      if (root.edit.voiceClips !== undefined) {
        if (!Array.isArray(root.edit.voiceClips)) {
          fixed.push('Dropped invalid edit.voiceClips list');
        } else {
          const voiceAssetDur = audio.voice ? assets[audio.voice.assetId]?.durationSec : undefined;
          const maxFileDur =
            typeof voiceAssetDur === 'number' && Number.isFinite(voiceAssetDur) && voiceAssetDur > 0
              ? Math.min(3600, voiceAssetDur)
              : 3600;
          if (root.edit.voiceClips.length > ENGINE_LIMITS.voiceClips) {
            fixed.push(`Trimmed edit.voiceClips to ${ENGINE_LIMITS.voiceClips} entries`);
          }
          const vCap = Math.min(ENGINE_LIMITS.voiceClips, root.edit.voiceClips.length);
          const preVoice: Array<EditVoiceClip & { _origIdx: number }> = [];
          let droppedVoice = 0;

          for (let i = 0; i < vCap; i += 1) {
            const rv = root.edit.voiceClips[i];
            if (!isRecord(rv)) {
              droppedVoice += 1;
              continue;
            }
            const vPath = `edit.voiceClips[${i}]`;
            stripUnknownKeys(
              rv,
              ['id', 'in', 'out', 'at', 'lane', 'speed', 'changePitch', 'gain', 'fadeInSec', 'fadeOutSec'],
              vPath,
              fixed
            );
            const rawId = typeof rv.id === 'string' ? rv.id.trim() : '';
            if (!rawId) {
              droppedVoice += 1;
              continue;
            }
            const safeId = rawId.slice(0, 64);
            if (rawId.length > 64) {
              fixed.push(`Trimmed ${vPath}.id to 64 characters`);
            }
            if (
              typeof rv.in !== 'number' || !Number.isFinite(rv.in) ||
              typeof rv.out !== 'number' || !Number.isFinite(rv.out) ||
              typeof rv.at !== 'number' || !Number.isFinite(rv.at)
            ) {
              droppedVoice += 1;
              continue;
            }
            let vLane: 0 | 1 = 0;
            if (rv.lane !== undefined) {
              if (rv.lane === 0 || rv.lane === 1) {
                vLane = rv.lane;
              } else {
                fixed.push(`Reset invalid ${vPath}.lane to 0`);
              }
            }
            let vSpeed: number | undefined;
            if (rv.speed !== undefined) {
              if (typeof rv.speed === 'number' && Number.isFinite(rv.speed)) {
                const clampedSpeed = toNum(
                  rv.speed,
                  1,
                  SPEC_BOUNDS.speedMin,
                  SPEC_BOUNDS.speedMax,
                  `${vPath}.speed`,
                  fixed
                );
                const normSpeed = normalizeClipSpeed(clampedSpeed);
                if (!isDefaultSpeed(normSpeed)) vSpeed = normSpeed;
              } else {
                fixed.push(`Dropped invalid ${vPath}.speed`);
              }
            }
            let vChangePitch = false;
            if (rv.changePitch !== undefined) {
              if (typeof rv.changePitch === 'boolean') {
                vChangePitch = rv.changePitch;
              } else {
                fixed.push(`Dropped invalid ${vPath}.changePitch`);
              }
            }
            let vGain: number | undefined;
            if (rv.gain !== undefined) {
              if (typeof rv.gain === 'number' && Number.isFinite(rv.gain)) {
                vGain = roundNum(
                  toNum(rv.gain, 1, 0, SPEC_BOUNDS.voiceGainMax, `${vPath}.gain`, fixed),
                  4
                );
              } else {
                fixed.push(`Dropped invalid ${vPath}.gain`);
              }
            }
            let vFadeIn: number | undefined;
            if (rv.fadeInSec !== undefined) {
              if (typeof rv.fadeInSec === 'number' && Number.isFinite(rv.fadeInSec)) {
                const clamped = toNum(
                  rv.fadeInSec,
                  0,
                  0,
                  SPEC_BOUNDS.voiceFadeMax,
                  `${vPath}.fadeInSec`,
                  fixed
                );
                vFadeIn = roundNum(clamped, 4);
              } else {
                fixed.push(`Dropped invalid ${vPath}.fadeInSec`);
              }
            }
            let vFadeOut: number | undefined;
            if (rv.fadeOutSec !== undefined) {
              if (typeof rv.fadeOutSec === 'number' && Number.isFinite(rv.fadeOutSec)) {
                const clamped = toNum(
                  rv.fadeOutSec,
                  0,
                  0,
                  SPEC_BOUNDS.voiceFadeMax,
                  `${vPath}.fadeOutSec`,
                  fixed
                );
                vFadeOut = roundNum(clamped, 4);
              } else {
                fixed.push(`Dropped invalid ${vPath}.fadeOutSec`);
              }
            }
            const vIn = roundNum(clamp(rv.in, 0, maxFileDur), 4);
            const vOut = roundNum(clamp(rv.out, 0, maxFileDur), 4);
            const vAt = roundNum(clamp(rv.at, 0, 3600), 4);
            if (vIn !== rv.in) fixed.push(`Clamped ${vPath}.in to [0, ${roundNum(maxFileDur, 4)}]`);
            if (vOut !== rv.out) fixed.push(`Clamped ${vPath}.out to [0, ${roundNum(maxFileDur, 4)}]`);
            if (vAt !== rv.at) fixed.push(`Clamped ${vPath}.at to [0, 3600]`);
            if (vOut - vIn < SPEC_BOUNDS.voiceClipDurMin - 1e-6) {
              droppedVoice += 1;
              continue;
            }
            preVoice.push({
              id: safeId,
              in: vIn,
              out: vOut,
              at: vAt,
              ...(vLane === 1 ? { lane: 1 as const } : {}),
              ...(vSpeed !== undefined ? { speed: vSpeed } : {}),
              ...(vChangePitch ? { changePitch: true } : {}),
              ...(vGain !== undefined ? { gain: vGain } : {}),
              ...(vFadeIn !== undefined ? { fadeInSec: vFadeIn } : {}),
              ...(vFadeOut !== undefined ? { fadeOutSec: vFadeOut } : {}),
              _origIdx: i,
            });
          }

          preVoice.sort(
            (a, b) =>
              a.at - b.at ||
              a.in - b.in ||
              (a.lane === 1 ? 1 : 0) - (b.lane === 1 ? 1 : 0) ||
              a._origIdx - b._origIdx
          );
          const cleanVoice: EditVoiceClip[] = [];
          const lastEndByLane: [number, number] = [-1, -1];
          for (const item of preVoice) {
            const laneIdx: 0 | 1 = item.lane === 1 ? 1 : 0;
            const lastEnd = lastEndByLane[laneIdx];
            if (lastEnd >= 0 && item.at < lastEnd - 1e-6) {
              droppedVoice += 1;
              continue;
            }
            cleanVoice.push({
              id: item.id,
              in: item.in,
              out: item.out,
              at: item.at,
              ...(laneIdx === 1 ? { lane: 1 as const } : {}),
              ...(item.speed !== undefined && !isDefaultSpeed(item.speed)
                ? { speed: item.speed }
                : {}),
              ...(item.changePitch ? { changePitch: true } : {}),
              ...(item.gain !== undefined ? { gain: item.gain } : {}),
              ...(item.fadeInSec !== undefined ? { fadeInSec: item.fadeInSec } : {}),
              ...(item.fadeOutSec !== undefined ? { fadeOutSec: item.fadeOutSec } : {}),
            });
            lastEndByLane[laneIdx] =
              item.at + getClipOutputDuration(item.in, item.out, item.speed);
          }

          // Empty array is valid and means all voice was deleted
          validVoiceClips = cleanVoice;
          if (droppedVoice > 0) {
            fixed.push(`Dropped ${droppedVoice} invalid or overlapping edit voice clip(s)`);
          }
        }
      }

      let validGlobalSpeed: number | undefined;
      if (root.edit.globalSpeed !== undefined) {
        if (typeof root.edit.globalSpeed === 'number' && Number.isFinite(root.edit.globalSpeed)) {
          const clampedG = toNum(
            root.edit.globalSpeed,
            1,
            SPEC_BOUNDS.speedMin,
            SPEC_BOUNDS.speedMax,
            'edit.globalSpeed',
            fixed
          );
          const normG = normalizeClipSpeed(clampedG);
          if (!isDefaultSpeed(normG)) validGlobalSpeed = normG;
        } else {
          fixed.push('Dropped invalid edit.globalSpeed');
        }
      }

      let validSpeedBaseline: EditSpeedBaseline | undefined;
      if (root.edit.speedBaseline !== undefined) {
        if (isRecord(root.edit.speedBaseline)) {
          const rb = root.edit.speedBaseline;
          stripUnknownKeys(rb, ['clips', 'voiceClips', 'captions', 'voiceOffsetSec'], 'edit.speedBaseline', fixed);
          const base: EditSpeedBaseline = {};
          if (Array.isArray(rb.clips)) {
            const bClips: NonNullable<EditSpeedBaseline['clips']> = [];
            for (const bc of rb.clips.slice(0, ENGINE_LIMITS.editClips)) {
              if (!isRecord(bc) || typeof bc.id !== 'string' || !bc.id.trim()) continue;
              const spd =
                typeof bc.speed === 'number' && Number.isFinite(bc.speed)
                  ? normalizeClipSpeed(bc.speed)
                  : undefined;
              bClips.push({
                id: bc.id.trim().slice(0, 64),
                ...(spd !== undefined && !isDefaultSpeed(spd) ? { speed: spd } : {}),
              });
            }
            if (bClips.length > 0) base.clips = bClips;
          }
          if (Array.isArray(rb.voiceClips)) {
            const bVoice: NonNullable<EditSpeedBaseline['voiceClips']> = [];
            for (const bv of rb.voiceClips.slice(0, ENGINE_LIMITS.voiceClips)) {
              if (
                !isRecord(bv) ||
                typeof bv.id !== 'string' || !bv.id.trim() ||
                typeof bv.at !== 'number' || !Number.isFinite(bv.at)
              ) {
                continue;
              }
              const spd =
                typeof bv.speed === 'number' && Number.isFinite(bv.speed)
                  ? normalizeClipSpeed(bv.speed)
                  : undefined;
              bVoice.push({
                id: bv.id.trim().slice(0, 64),
                at: roundNum(clamp(bv.at, 0, 3600), 4),
                ...(spd !== undefined && !isDefaultSpeed(spd) ? { speed: spd } : {}),
                ...(bv.changePitch === true ? { changePitch: true } : {}),
              });
            }
            if (bVoice.length > 0) base.voiceClips = bVoice;
          }
          if (Array.isArray(rb.captions)) {
            const bCaps: NonNullable<EditSpeedBaseline['captions']> = [];
            for (const bw of rb.captions.slice(0, ENGINE_LIMITS.captionWords)) {
              if (
                !isRecord(bw) ||
                typeof bw.t0 !== 'number' || !Number.isFinite(bw.t0) ||
                typeof bw.t1 !== 'number' || !Number.isFinite(bw.t1)
              ) {
                continue;
              }
              const t0 = roundNum(clamp(bw.t0, 0, SPEC_BOUNDS.editedTotalDurMax), 4);
              const t1 = roundNum(clamp(bw.t1, t0, SPEC_BOUNDS.editedTotalDurMax), 4);
              bCaps.push({ t0, t1 });
            }
            if (bCaps.length > 0) base.captions = bCaps;
          }
          if (typeof rb.voiceOffsetSec === 'number' && Number.isFinite(rb.voiceOffsetSec)) {
            base.voiceOffsetSec = roundNum(clamp(rb.voiceOffsetSec, -10, SPEC_BOUNDS.totalDurMax), 4);
          }
          if (
            base.clips ||
            base.voiceClips ||
            base.captions ||
            base.voiceOffsetSec !== undefined
          ) {
            validSpeedBaseline = base;
          }
        } else {
          fixed.push('Dropped invalid edit.speedBaseline');
        }
      }

      if (
        validClips ||
        validVoiceClips !== undefined ||
        validGlobalSpeed !== undefined ||
        validSpeedBaseline !== undefined
      ) {
        editSpec = {
          ...(validClips ? { clips: validClips } : {}),
          ...(validVoiceClips !== undefined ? { voiceClips: validVoiceClips } : {}),
          ...(validGlobalSpeed !== undefined ? { globalSpeed: validGlobalSpeed } : {}),
          ...(validSpeedBaseline !== undefined ? { speedBaseline: validSpeedBaseline } : {}),
        };
      }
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
    ...(editSpec ? { edit: editSpec } : {}),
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
