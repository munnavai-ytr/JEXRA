import { checkWorld } from '../check';
import { applyWorldPatch, type PatchOp } from '../patch';
import type { WorldDef } from '../types';
import { INDOOR_TEMPLATES } from './indoor';
import { NATURE_TEMPLATES } from './nature';
import { OUTDOOR_TEMPLATES } from './outdoor';

export const WORLD_TAGS = [
  'indoor',
  'outdoor',
  'home',
  'office',
  'school',
  'shop',
  'street',
  'village',
  'market',
  'forest',
  'farm',
  'beach',
  'harbor',
  'rooftop',
  'station',
  'park',
  'night',
  'day',
] as const;

export type WorldTag = (typeof WORLD_TAGS)[number];

/** Raw ready-made world templates (mostly generator refs + palettes + lighting + anchors). */
export const BUILTIN_TEMPLATES: WorldDef[] = [
  ...INDOOR_TEMPLATES,
  ...OUTDOOR_TEMPLATES,
  ...NATURE_TEMPLATES,
];

const TEMPLATE_BY_ID = new Map<string, WorldDef>(
  BUILTIN_TEMPLATES.map((t) => [t.id, t])
);

const resolvedCache = new Map<string, WorldDef>();

export function listTemplates(): WorldDef[] {
  return [...BUILTIN_TEMPLATES];
}

export function isBuiltinTemplate(id: string): boolean {
  return TEMPLATE_BY_ID.has(id);
}

/**
 * Returns a resolved & checked copy of a built-in template (zero `ref` nodes remaining).
 */
export function getTemplate(id: string): WorldDef | undefined {
  const raw = TEMPLATE_BY_ID.get(id);
  if (!raw) return undefined;
  let cached = resolvedCache.get(id);
  if (!cached) {
    const res = checkWorld(raw);
    if (!res.ok || !res.world) {
      return undefined;
    }
    cached = res.world;
    resolvedCache.set(id, cached);
  }
  return JSON.parse(JSON.stringify(cached)) as WorldDef;
}

/**
 * Instantiates a template as a fresh user-owned world (`source: 'user'`, `storyReady: false`)
 * with optional WorldPatch operations applied and re-checked.
 */
export function instantiateTemplate(
  id: string,
  newId: string,
  ops?: PatchOp[]
): WorldDef | undefined {
  const resolved = getTemplate(id);
  if (!resolved) return undefined;
  const cleanId = newId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || `${id}_copy`;
  const clone: WorldDef = {
    ...resolved,
    id: cleanId,
    source: 'user',
    storyReady: false,
  };
  if (ops && ops.length > 0) {
    const patched = applyWorldPatch(clone, ops);
    if (patched.ok && patched.world) {
      return {
        ...patched.world,
        id: cleanId,
        source: 'user',
        storyReady: false,
      };
    }
  }
  const checked = checkWorld(clone);
  return checked.ok && checked.world
    ? { ...checked.world, id: cleanId, source: 'user', storyReady: false }
    : clone;
}

/**
 * Compact one-line summary per template (each <= 140 chars):
 * `id | name | tags | hours`
 */
export function describeTemplates(): string {
  return BUILTIN_TEMPLATES.map((t) => {
    const line = `${t.id} | ${t.name} | ${t.tags.join(',')} | ${t.hours.join(',')}`;
    return line.length <= 140 ? line : line.slice(0, 140);
  }).join('\n');
}
