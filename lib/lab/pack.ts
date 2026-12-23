import { parseCharacterDef, type CharacterDef } from '../shortkit/library/character';
import { parseAnimClip, type AnimClipDef } from '../shortkit/library/animations/clip';
import { parsePropDef, type PropDef } from '../shortkit/library/props/types';
import { checkWorld } from '../shortkit/library/worlds/check';
import { PaletteSchema, type Palette, type WorldDef } from '../shortkit/library/worlds/types';

export const PACK_FORMAT = 'jexra-library-pack' as const;
export const PACK_VERSION = 1 as const;
export const PACK_KIND_CHARACTERS = 'characters' as const;
export const PACK_KIND_ANIMATIONS = 'animations' as const;
export const PACK_KIND_PROPS = 'props' as const;
export const PACK_KIND_WORLDS = 'worlds' as const;
export const PACK_KIND_PALETTES = 'palettes' as const;
export const PACK_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const PACK_MAX_ITEMS = 200;
export const PACK_EXPORT_FILENAME = 'Jexra characters pack.json';
export const ANIM_PACK_EXPORT_FILENAME = 'Jexra animations pack.json';
export const PROP_PACK_EXPORT_FILENAME = 'Jexra props pack.json';
export const WORLD_PACK_EXPORT_FILENAME = 'Jexra worlds pack.json';
export const PALETTE_PACK_EXPORT_FILENAME = 'Jexra palettes pack.json';

export interface CharacterPack {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  kind: typeof PACK_KIND_CHARACTERS;
  createdAt: string;
  items: CharacterDef[];
}

export interface PackItemError {
  index: number;
  id?: string;
  reason: 'invalid' | 'builtin_collision' | 'duplicate';
  message: string;
}

export interface PackImportResult {
  ok: boolean;
  fatalError?: string;
  total: number;
  valid: CharacterDef[];
  skipped: PackItemError[];
}

export function exportCharactersPack(
  allItems: readonly CharacterDef[],
  opts?: { includeBuiltin?: boolean; now?: Date }
): CharacterPack {
  const includeBuiltin = opts?.includeBuiltin ?? false;
  const items = allItems
    .filter((item) => includeBuiltin || item.source === 'custom')
    .map((item) => JSON.parse(JSON.stringify(item)) as CharacterDef);

  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    kind: PACK_KIND_CHARACTERS,
    createdAt: (opts?.now ?? new Date()).toISOString(),
    items,
  };
}

export function serializeCharactersPack(pack: CharacterPack): string {
  return JSON.stringify(pack, null, 2);
}

function byteLengthUtf8(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

export function parseAndValidateCharactersPack(
  rawText: string,
  opts: {
    builtinIds: ReadonlySet<string>;
    existingCustomIds: ReadonlySet<string>;
    fileSizeBytes?: number;
  }
): PackImportResult {
  const size = opts.fileSizeBytes ?? byteLengthUtf8(rawText);
  if (size > PACK_MAX_BYTES) {
    return {
      ok: false,
      fatalError: 'Pack file exceeds the 2 MB limit.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      fatalError: 'File is not valid JSON.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      fatalError: 'Pack file must be a JSON object.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  const obj = parsedJson as Record<string, unknown>;
  if (obj.format !== PACK_FORMAT) {
    return {
      ok: false,
      fatalError: `Expected format "${PACK_FORMAT}".`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.version !== PACK_VERSION) {
    return {
      ok: false,
      fatalError: `Unsupported pack version (expected ${PACK_VERSION}).`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.kind !== PACK_KIND_CHARACTERS) {
    return {
      ok: false,
      fatalError: `Unsupported pack kind (expected "${PACK_KIND_CHARACTERS}").`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (!Array.isArray(obj.items)) {
    return {
      ok: false,
      fatalError: 'Pack "items" field must be an array.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.items.length > PACK_MAX_ITEMS) {
    return {
      ok: false,
      fatalError: `Pack has ${obj.items.length} items (maximum is ${PACK_MAX_ITEMS}).`,
      total: obj.items.length,
      valid: [],
      skipped: [],
    };
  }

  const valid: CharacterDef[] = [];
  const skipped: PackItemError[] = [];
  const seenInPack = new Set<string>();

  for (let i = 0; i < obj.items.length; i++) {
    const rawItem = obj.items[i];
    const parsed = parseCharacterDef(rawItem);
    if (!parsed.ok) {
      const first = parsed.issues[0];
      const maybeId =
        rawItem && typeof rawItem === 'object' && typeof (rawItem as Record<string, unknown>).id === 'string'
          ? ((rawItem as Record<string, unknown>).id as string)
          : undefined;
      skipped.push({
        index: i,
        id: maybeId,
        reason: 'invalid',
        message: first ? `${first.path}: ${first.message}` : 'Invalid character data.',
      });
      continue;
    }

    const def: CharacterDef = { ...parsed.def, source: 'custom' };
    if (opts.builtinIds.has(def.id)) {
      skipped.push({
        index: i,
        id: def.id,
        reason: 'builtin_collision',
        message: `Skipped "${def.id}" because it matches a built-in character.`,
      });
      continue;
    }
    if (opts.existingCustomIds.has(def.id) || seenInPack.has(def.id)) {
      skipped.push({
        index: i,
        id: def.id,
        reason: 'duplicate',
        message: `Skipped "${def.id}" because a custom character with this id already exists.`,
      });
      continue;
    }

    seenInPack.add(def.id);
    valid.push(def);
  }

  return {
    ok: true,
    total: obj.items.length,
    valid,
    skipped,
  };
}

export interface AnimationPack {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  kind: typeof PACK_KIND_ANIMATIONS;
  createdAt: string;
  items: AnimClipDef[];
}

export interface AnimPackImportResult {
  ok: boolean;
  fatalError?: string;
  total: number;
  valid: AnimClipDef[];
  skipped: PackItemError[];
}

export function exportAnimationsPack(
  allItems: readonly AnimClipDef[],
  opts?: { includeBuiltin?: boolean; now?: Date }
): AnimationPack {
  const includeBuiltin = opts?.includeBuiltin ?? false;
  const items = allItems
    .filter((item) => includeBuiltin || item.source === 'custom')
    .map((item) => JSON.parse(JSON.stringify(item)) as AnimClipDef);

  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    kind: PACK_KIND_ANIMATIONS,
    createdAt: (opts?.now ?? new Date()).toISOString(),
    items,
  };
}

export function serializeAnimationsPack(pack: AnimationPack): string {
  return JSON.stringify(pack, null, 2);
}

export function parseAndValidateAnimationsPack(
  rawText: string,
  opts: {
    builtinIds: ReadonlySet<string>;
    existingCustomIds: ReadonlySet<string>;
    fileSizeBytes?: number;
  }
): AnimPackImportResult {
  const size = opts.fileSizeBytes ?? byteLengthUtf8(rawText);
  if (size > PACK_MAX_BYTES) {
    return {
      ok: false,
      fatalError: 'Pack file exceeds the 2 MB limit.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      fatalError: 'File is not valid JSON.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      fatalError: 'Pack file must be a JSON object.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  const obj = parsedJson as Record<string, unknown>;
  if (obj.format !== PACK_FORMAT) {
    return {
      ok: false,
      fatalError: `Expected format "${PACK_FORMAT}".`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.version !== PACK_VERSION) {
    return {
      ok: false,
      fatalError: `Unsupported pack version (expected ${PACK_VERSION}).`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.kind !== PACK_KIND_ANIMATIONS) {
    return {
      ok: false,
      fatalError: `Unsupported pack kind (expected "${PACK_KIND_ANIMATIONS}").`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (!Array.isArray(obj.items)) {
    return {
      ok: false,
      fatalError: 'Pack "items" field must be an array.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.items.length > PACK_MAX_ITEMS) {
    return {
      ok: false,
      fatalError: `Pack has ${obj.items.length} items (maximum is ${PACK_MAX_ITEMS}).`,
      total: obj.items.length,
      valid: [],
      skipped: [],
    };
  }

  const valid: AnimClipDef[] = [];
  const skipped: PackItemError[] = [];
  const seenInPack = new Set<string>();

  for (let i = 0; i < obj.items.length; i++) {
    const rawItem = obj.items[i];
    const parsed = parseAnimClip(rawItem);
    if (!parsed.ok) {
      const first = parsed.issues[0];
      const maybeId =
        rawItem && typeof rawItem === 'object' && typeof (rawItem as Record<string, unknown>).id === 'string'
          ? ((rawItem as Record<string, unknown>).id as string)
          : undefined;
      skipped.push({
        index: i,
        id: maybeId,
        reason: 'invalid',
        message: first ? `${first.path}: ${first.message}` : 'Invalid animation clip data.',
      });
      continue;
    }

    const clip: AnimClipDef = { ...parsed.clip, source: 'custom' };
    if (opts.builtinIds.has(clip.id)) {
      skipped.push({
        index: i,
        id: clip.id,
        reason: 'builtin_collision',
        message: `Skipped "${clip.id}" because it matches a built-in animation.`,
      });
      continue;
    }
    if (opts.existingCustomIds.has(clip.id) || seenInPack.has(clip.id)) {
      skipped.push({
        index: i,
        id: clip.id,
        reason: 'duplicate',
        message: `Skipped "${clip.id}" because a custom animation with this id already exists.`,
      });
      continue;
    }

    seenInPack.add(clip.id);
    valid.push(clip);
  }

  return {
    ok: true,
    total: obj.items.length,
    valid,
    skipped,
  };
}

export interface PropPack {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  kind: typeof PACK_KIND_PROPS;
  createdAt: string;
  items: PropDef[];
}

export interface PropPackImportResult {
  ok: boolean;
  fatalError?: string;
  total: number;
  valid: PropDef[];
  skipped: PackItemError[];
}

export function exportPropsPack(
  allItems: readonly PropDef[],
  opts?: { includeBuiltin?: boolean; now?: Date }
): PropPack {
  const includeBuiltin = opts?.includeBuiltin ?? false;
  const items = allItems
    .filter((item) => includeBuiltin || item.source !== 'builtin')
    .map((item) => JSON.parse(JSON.stringify(item)) as PropDef);

  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    kind: PACK_KIND_PROPS,
    createdAt: (opts?.now ?? new Date()).toISOString(),
    items,
  };
}

export function serializePropsPack(pack: PropPack): string {
  return JSON.stringify(pack, null, 2);
}

export function parseAndValidatePropsPack(
  rawText: string,
  opts: {
    builtinIds: ReadonlySet<string>;
    existingUserIds: ReadonlySet<string>;
    fileSizeBytes?: number;
  }
): PropPackImportResult {
  const size = opts.fileSizeBytes ?? byteLengthUtf8(rawText);
  if (size > PACK_MAX_BYTES) {
    return {
      ok: false,
      fatalError: 'Pack file exceeds the 2 MB limit.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      fatalError: 'File is not valid JSON.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      fatalError: 'Pack file must be a JSON object.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  const obj = parsedJson as Record<string, unknown>;
  if (obj.format !== PACK_FORMAT) {
    return {
      ok: false,
      fatalError: `Expected format "${PACK_FORMAT}".`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.version !== PACK_VERSION) {
    return {
      ok: false,
      fatalError: `Unsupported pack version (expected ${PACK_VERSION}).`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.kind !== PACK_KIND_PROPS) {
    return {
      ok: false,
      fatalError: `Unsupported pack kind (expected "${PACK_KIND_PROPS}").`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (!Array.isArray(obj.items)) {
    return {
      ok: false,
      fatalError: 'Pack "items" field must be an array.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.items.length > PACK_MAX_ITEMS) {
    return {
      ok: false,
      fatalError: `Pack has ${obj.items.length} items (maximum is ${PACK_MAX_ITEMS}).`,
      total: obj.items.length,
      valid: [],
      skipped: [],
    };
  }

  const valid: PropDef[] = [];
  const skipped: PackItemError[] = [];
  const seenInPack = new Set<string>();

  for (let i = 0; i < obj.items.length; i++) {
    const rawItem = obj.items[i];
    const parsed = parsePropDef(rawItem);
    if (!parsed.ok) {
      const first = parsed.issues[0];
      const maybeId =
        rawItem && typeof rawItem === 'object' && typeof (rawItem as Record<string, unknown>).id === 'string'
          ? ((rawItem as Record<string, unknown>).id as string)
          : undefined;
      skipped.push({
        index: i,
        id: maybeId,
        reason: 'invalid',
        message: first ? `${first.path}: ${first.message}` : 'Invalid prop data.',
      });
      continue;
    }

    const prop: PropDef = { ...parsed.prop, source: 'user' };
    if (opts.builtinIds.has(prop.id)) {
      skipped.push({
        index: i,
        id: prop.id,
        reason: 'builtin_collision',
        message: `Skipped "${prop.id}" because it matches a built-in prop.`,
      });
      continue;
    }
    if (opts.existingUserIds.has(prop.id) || seenInPack.has(prop.id)) {
      skipped.push({
        index: i,
        id: prop.id,
        reason: 'duplicate',
        message: `Skipped "${prop.id}" because a user prop with this id already exists.`,
      });
      continue;
    }

    seenInPack.add(prop.id);
    valid.push(prop);
  }

  return {
    ok: true,
    total: obj.items.length,
    valid,
    skipped,
  };
}

export interface WorldPack {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  kind: typeof PACK_KIND_WORLDS;
  createdAt: string;
  items: WorldDef[];
}

export interface WorldPackImportResult {
  ok: boolean;
  fatalError?: string;
  total: number;
  valid: WorldDef[];
  skipped: PackItemError[];
}

export function exportWorldsPack(
  allItems: readonly WorldDef[],
  opts?: { includeBuiltin?: boolean; now?: Date }
): WorldPack {
  const includeBuiltin = opts?.includeBuiltin ?? false;
  const items = allItems
    .filter((item) => includeBuiltin || item.source !== 'builtin')
    .map((item) => JSON.parse(JSON.stringify(item)) as WorldDef);

  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    kind: PACK_KIND_WORLDS,
    createdAt: (opts?.now ?? new Date()).toISOString(),
    items,
  };
}

export function serializeWorldsPack(pack: WorldPack): string {
  return JSON.stringify(pack, null, 2);
}

export function parseAndValidateWorldsPack(
  rawText: string,
  opts: {
    builtinIds: ReadonlySet<string>;
    existingUserIds: ReadonlySet<string>;
    fileSizeBytes?: number;
  }
): WorldPackImportResult {
  const size = opts.fileSizeBytes ?? byteLengthUtf8(rawText);
  if (size > PACK_MAX_BYTES) {
    return {
      ok: false,
      fatalError: 'Pack file exceeds the 2 MB limit.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      fatalError: 'File is not valid JSON.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return {
      ok: false,
      fatalError: 'Pack file must be a JSON object.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  const obj = parsedJson as Record<string, unknown>;
  if (obj.format !== PACK_FORMAT) {
    return {
      ok: false,
      fatalError: `Expected format "${PACK_FORMAT}".`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.version !== PACK_VERSION) {
    return {
      ok: false,
      fatalError: `Unsupported pack version (expected ${PACK_VERSION}).`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.kind !== PACK_KIND_WORLDS) {
    return {
      ok: false,
      fatalError: `Unsupported pack kind (expected "${PACK_KIND_WORLDS}").`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (!Array.isArray(obj.items)) {
    return {
      ok: false,
      fatalError: 'Pack "items" field must be an array.',
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (obj.items.length > PACK_MAX_ITEMS) {
    return {
      ok: false,
      fatalError: `Pack has ${obj.items.length} items (maximum is ${PACK_MAX_ITEMS}).`,
      total: obj.items.length,
      valid: [],
      skipped: [],
    };
  }

  const valid: WorldDef[] = [];
  const skipped: PackItemError[] = [];
  const seenInPack = new Set<string>();

  for (let i = 0; i < obj.items.length; i++) {
    const rawItem = obj.items[i];
    const checked = checkWorld(rawItem);
    if (!checked.ok || !checked.world) {
      const first = checked.issues[0];
      const maybeId =
        rawItem && typeof rawItem === 'object' && typeof (rawItem as Record<string, unknown>).id === 'string'
          ? ((rawItem as Record<string, unknown>).id as string)
          : undefined;
      skipped.push({
        index: i,
        id: maybeId,
        reason: 'invalid',
        message: first ? `${first.path}: ${first.message}` : 'Invalid world data.',
      });
      continue;
    }

    const world: WorldDef = { ...checked.world, source: 'user' };
    if (opts.builtinIds.has(world.id)) {
      skipped.push({
        index: i,
        id: world.id,
        reason: 'builtin_collision',
        message: `Skipped "${world.id}" because it matches a built-in world.`,
      });
      continue;
    }
    if (opts.existingUserIds.has(world.id) || seenInPack.has(world.id)) {
      skipped.push({
        index: i,
        id: world.id,
        reason: 'duplicate',
        message: `Skipped "${world.id}" because a user world with this id already exists.`,
      });
      continue;
    }

    seenInPack.add(world.id);
    valid.push(world);
  }

  return {
    ok: true,
    total: obj.items.length,
    valid,
    skipped,
  };
}

export interface PalettePack {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  kind: typeof PACK_KIND_PALETTES;
  createdAt: string;
  items: Palette[];
}

export interface PalettePackImportResult {
  ok: boolean;
  fatalError?: string;
  total: number;
  valid: Palette[];
  skipped: PackItemError[];
}

export function exportPalettesPack(
  items: readonly Palette[],
  opts?: { now?: Date }
): PalettePack {
  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    kind: PACK_KIND_PALETTES,
    createdAt: (opts?.now ?? new Date()).toISOString(),
    items: items.map((p) => JSON.parse(JSON.stringify(p)) as Palette),
  };
}

export function serializePalettesPack(pack: PalettePack): string {
  return JSON.stringify(pack, null, 2);
}

export function parseAndValidatePalettesPack(
  rawText: string,
  opts: {
    builtinIds: ReadonlySet<string>;
    existingUserIds: ReadonlySet<string>;
    fileSizeBytes?: number;
  }
): PalettePackImportResult {
  const size = opts.fileSizeBytes ?? byteLengthUtf8(rawText);
  if (size > PACK_MAX_BYTES) {
    return {
      ok: false,
      fatalError: `Pack file is too large (max ${Math.round(PACK_MAX_BYTES / 1024)} KB).`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return { ok: false, fatalError: 'File is not valid JSON.', total: 0, valid: [], skipped: [] };
  }
  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return { ok: false, fatalError: 'Pack file must be a JSON object.', total: 0, valid: [], skipped: [] };
  }
  const obj = parsedJson as Record<string, unknown>;
  if (obj.format !== PACK_FORMAT || obj.version !== PACK_VERSION || obj.kind !== PACK_KIND_PALETTES) {
    return {
      ok: false,
      fatalError: `Expected "${PACK_FORMAT}" v${PACK_VERSION} kind "${PACK_KIND_PALETTES}".`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }
  if (!Array.isArray(obj.items) || obj.items.length > PACK_MAX_ITEMS) {
    return {
      ok: false,
      fatalError: `Pack "items" must be an array with at most ${PACK_MAX_ITEMS} palettes.`,
      total: 0,
      valid: [],
      skipped: [],
    };
  }

  const valid: Palette[] = [];
  const skipped: PackItemError[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < obj.items.length; i++) {
    const res = PaletteSchema.safeParse(obj.items[i]);
    if (!res.success) {
      skipped.push({
        index: i,
        reason: 'invalid',
        message: res.error.issues[0]?.message ?? 'Invalid palette data.',
      });
      continue;
    }
    const pal = res.data;
    if (opts.builtinIds.has(pal.id)) {
      skipped.push({
        index: i,
        id: pal.id,
        reason: 'builtin_collision',
        message: `Skipped "${pal.id}" because it matches a built-in palette.`,
      });
      continue;
    }
    if (opts.existingUserIds.has(pal.id) || seen.has(pal.id)) {
      skipped.push({
        index: i,
        id: pal.id,
        reason: 'duplicate',
        message: `Skipped "${pal.id}" because a palette with this id already exists.`,
      });
      continue;
    }
    seen.add(pal.id);
    valid.push(pal);
  }

  return { ok: true, total: obj.items.length, valid, skipped };
}

