import { propsForHint } from '../props/registry';
import { parseAnimClip, type AnimCategory, type AnimClipDef, type AnimClipIssue } from './clip';
import { GESTURE_CLIPS } from './builtin/gesture';
import { INTERACTION_CLIPS } from './builtin/interaction';
import { LOCOMOTION_CLIPS } from './builtin/locomotion';
import { POSTURE_FALL_CLIPS } from './builtin/posture';
import { REACTION_CLIPS } from './builtin/reaction';

export const BUILTIN_ANIM_CLIPS: readonly AnimClipDef[] = [
  ...LOCOMOTION_CLIPS,
  ...GESTURE_CLIPS,
  ...REACTION_CLIPS,
  ...INTERACTION_CLIPS,
  ...POSTURE_FALL_CLIPS,
];

export interface AnimRegistryEntry {
  clip: AnimClipDef;
  storyReady: boolean;
}

const BUILTIN_ENTRIES: readonly AnimRegistryEntry[] = BUILTIN_ANIM_CLIPS.map((clip) => ({
  clip,
  storyReady: !clip.needsProp || propsForHint(clip.needsProp).length > 0,
}));

const builtinMap = new Map<string, AnimClipDef>(
  BUILTIN_ENTRIES.map((e) => [e.clip.id, e.clip])
);
const storyReadyMap = new Map<string, boolean>(
  BUILTIN_ENTRIES.map((e) => [e.clip.id, e.storyReady])
);
const customMap = new Map<string, AnimClipDef>();

export type RegisterAnimClipResult =
  | { ok: true; clip: AnimClipDef }
  | { ok: false; reason: 'invalid' | 'builtin_collision' | 'duplicate'; issues: AnimClipIssue[] };

export function isBuiltinAnimClip(id: string): boolean {
  return builtinMap.has(id);
}

/** True when a built-in clip is allowed inside stories/ShortSpec (no prop dependency). */
export function isStoryReadyAnimClip(id: string): boolean {
  return storyReadyMap.get(id) === true;
}

/** Built-in clips approved for story acts & walk styles (all built-ins without needsProp). */
export function listStoryActClips(): AnimClipDef[] {
  return BUILTIN_ENTRIES.filter((e) => e.storyReady).map((e) => e.clip);
}

export function listAnimClips(opts?: { includeCustom?: boolean }): AnimClipDef[] {
  if (opts?.includeCustom === false) return [...BUILTIN_ANIM_CLIPS];
  return [...BUILTIN_ANIM_CLIPS, ...customMap.values()];
}

export function getAnimClip(id: string): AnimClipDef | undefined {
  return builtinMap.get(id) ?? customMap.get(id);
}

export function getAnimClipsByCategory(category: AnimCategory): AnimClipDef[] {
  return listAnimClips().filter((c) => c.category === category);
}

export function registerAnimClip(raw: AnimClipDef | unknown): RegisterAnimClipResult {
  const parsed = parseAnimClip(raw);
  if (!parsed.ok) {
    return { ok: false, reason: 'invalid', issues: parsed.issues };
  }
  const clip: AnimClipDef = { ...parsed.clip, source: 'custom' };
  if (builtinMap.has(clip.id)) {
    return {
      ok: false,
      reason: 'builtin_collision',
      issues: [{ path: 'id', message: `Clip id "${clip.id}" collides with a built-in animation.` }],
    };
  }
  if (customMap.has(clip.id)) {
    return {
      ok: false,
      reason: 'duplicate',
      issues: [{ path: 'id', message: `Custom clip id "${clip.id}" is already registered.` }],
    };
  }
  customMap.set(clip.id, clip);
  return { ok: true, clip };
}

export function unregisterAnimClip(id: string): boolean {
  if (builtinMap.has(id)) return false;
  return customMap.delete(id);
}

export function clearCustomAnimClips(): void {
  customMap.clear();
}
