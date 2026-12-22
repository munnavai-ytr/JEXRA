import type { AnimPropHint } from '../animations/clip';
import { HERO_PROPS } from './builtin/hero';
import { TOOL_PROPS } from './builtin/tools';
import { WORLD_PROPS } from './builtin/world';
import { parsePropDef, type PropDef, type PropIssue } from './types';

export const BUILTIN_PROPS: readonly PropDef[] = [
  ...HERO_PROPS,
  ...TOOL_PROPS,
  ...WORLD_PROPS,
];

const builtinMap = new Map<string, PropDef>(BUILTIN_PROPS.map((p) => [p.id, p]));
const customMap = new Map<string, PropDef>();

export type RegisterPropResult =
  | { ok: true; prop: PropDef }
  | { ok: false; reason: 'invalid' | 'builtin_collision' | 'duplicate'; issues: PropIssue[] };

export function isBuiltinProp(id: string): boolean {
  return builtinMap.has(id);
}

export function listProps(opts?: { includeCustom?: boolean }): PropDef[] {
  if (opts?.includeCustom === false) return [...BUILTIN_PROPS];
  return [...BUILTIN_PROPS, ...customMap.values()];
}

export function getProp(id: string): PropDef | undefined {
  return builtinMap.get(id) ?? customMap.get(id);
}

export function propsForHint(hint: AnimPropHint): PropDef[] {
  return listProps().filter((p) => p.storyReady && p.hint === hint);
}

export function isStoryProp(id: string): boolean {
  const p = getProp(id);
  return !!p && p.storyReady;
}

export function registerProp(raw: PropDef | unknown, source: 'user' | 'ai' = 'user'): RegisterPropResult {
  const parsed = parsePropDef(raw);
  if (!parsed.ok) {
    return { ok: false, reason: 'invalid', issues: parsed.issues };
  }
  const prop: PropDef = { ...parsed.prop, source };
  if (builtinMap.has(prop.id)) {
    return {
      ok: false,
      reason: 'builtin_collision',
      issues: [{ path: 'id', message: `Prop id "${prop.id}" collides with a built-in prop.` }],
    };
  }
  if (customMap.has(prop.id)) {
    return {
      ok: false,
      reason: 'duplicate',
      issues: [{ path: 'id', message: `Custom prop id "${prop.id}" is already registered.` }],
    };
  }
  customMap.set(prop.id, prop);
  return { ok: true, prop };
}

export function unregisterProp(id: string): boolean {
  if (builtinMap.has(id)) return false;
  return customMap.delete(id);
}

export function clearCustomProps(): void {
  customMap.clear();
}

const PROP_SHORT_PHRASE: Record<string, string> = {
  loaf: 'bread loaf',
  bucket: 'water bucket',
  sack: 'burlap sack',
  hammer: 'tool hammer',
  pot: 'cooking pot',
  phone: 'smartphone',
  binoculars: 'binoculars',
  ball: 'play ball',
  crate: 'wooden crate',
  ladder: 'tall ladder',
  chair: 'wood chair',
  steeringWheel: 'ship/car wheel',
  moneyStack: 'cash stack',
  coin: 'gold coin',
  key: 'brass key',
  torch: 'fire torch',
  signBoard: 'blank sign post',
  ropeCoil: 'coiled rope',
  umbrella: 'rain umbrella',
  flag: 'signal flag',
  bottle: 'glass bottle',
  cup: 'coffee cup',
  trophy: 'prize trophy',
  shovel: 'digging shovel',
};

/** Compact prop catalog string for LLM prompts (<= 700 chars). */
export function renderPropCatalogText(): string {
  const parts = BUILTIN_PROPS.filter((p) => p.storyReady).map(
    (p) => `${p.id}=${PROP_SHORT_PHRASE[p.id] ?? p.name.toLowerCase()}`
  );
  const text = parts.join('; ');
  return text.length <= 700 ? text : text.slice(0, 697) + '...';
}
