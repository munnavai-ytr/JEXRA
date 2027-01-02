import { MAX_CUSTOM_PACKS, type PackOrigin, type PackV1, type StoredPack } from './types';

export type PacksAction =
  | { type: 'add'; pack: PackV1; origin: Exclude<PackOrigin, 'builtin'>; nowIso: string }
  | { type: 'replace'; pack: PackV1; origin?: Exclude<PackOrigin, 'builtin'>; nowIso: string }
  | { type: 'remove'; id: string }
  | { type: 'duplicate'; id: string; nowIso: string }
  | { type: 'bumpRev'; id: string; nowIso: string };

export type PacksReducerResult =
  | { ok: true; packs: StoredPack[]; changed?: StoredPack }
  | { ok: false; error: string; code: 'collision' | 'not_found' | 'builtin' | 'limit' };

function countUserPacks(list: readonly StoredPack[]): number {
  let count = 0;
  for (const item of list) {
    if (item.origin !== 'builtin') count += 1;
  }
  return count;
}

export function pickDuplicatePackId(baseId: string, existingIds: ReadonlySet<string>): string {
  const cleanBase = baseId.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'pack';

  const makeCandidate = (suffix: string): string => {
    const maxBaseLen = Math.max(3, 40 - suffix.length);
    const trimmedBase = cleanBase.slice(0, maxBaseLen).replace(/-+$/g, '') || 'pack';
    return `${trimmedBase}${suffix}`;
  };

  const first = makeCandidate('-copy');
  if (!existingIds.has(first)) return first;

  for (let n = 2; n < 999; n += 1) {
    const candidate = makeCandidate(`-copy-${n}`);
    if (!existingIds.has(candidate)) return candidate;
  }
  return makeCandidate(`-copy-999`);
}

export function packsReducer(
  list: readonly StoredPack[],
  action: PacksAction
): PacksReducerResult {
  switch (action.type) {
    case 'add': {
      const exists = list.some((item) => item.pack.id === action.pack.id);
      if (exists) {
        return {
          ok: false,
          code: 'collision',
          error: `A video type with ID "${action.pack.id}" already exists.`,
        };
      }
      if (countUserPacks(list) >= MAX_CUSTOM_PACKS) {
        return {
          ok: false,
          code: 'limit',
          error: `You can save up to ${MAX_CUSTOM_PACKS} custom video types.`,
        };
      }
      const added: StoredPack = {
        pack: action.pack,
        origin: action.origin,
        createdAtIso: action.nowIso,
        updatedAtIso: action.nowIso,
      };
      return {
        ok: true,
        packs: [...list, added],
        changed: added,
      };
    }

    case 'replace': {
      const idx = list.findIndex((item) => item.pack.id === action.pack.id);
      if (idx === -1) {
        return {
          ok: false,
          code: 'not_found',
          error: `Video type "${action.pack.id}" was not found.`,
        };
      }
      const current = list[idx];
      if (current.origin === 'builtin') {
        return {
          ok: false,
          code: 'builtin',
          error: 'Built-in video types cannot be modified. Duplicate it to customize.',
        };
      }
      const nextRev = Math.max(current.pack.rev + 1, action.pack.rev);
      const updated: StoredPack = {
        pack: { ...action.pack, rev: nextRev },
        origin: action.origin ?? current.origin,
        createdAtIso: current.createdAtIso,
        updatedAtIso: action.nowIso,
      };
      const nextList = list.slice();
      nextList[idx] = updated;
      return {
        ok: true,
        packs: nextList,
        changed: updated,
      };
    }

    case 'remove': {
      const target = list.find((item) => item.pack.id === action.id);
      if (!target) {
        return {
          ok: false,
          code: 'not_found',
          error: `Video type "${action.id}" was not found.`,
        };
      }
      if (target.origin === 'builtin') {
        return {
          ok: false,
          code: 'builtin',
          error: 'Built-in video types cannot be deleted.',
        };
      }
      return {
        ok: true,
        packs: list.filter((item) => item.pack.id !== action.id),
      };
    }

    case 'duplicate': {
      const source = list.find((item) => item.pack.id === action.id);
      if (!source) {
        return {
          ok: false,
          code: 'not_found',
          error: `Video type "${action.id}" was not found.`,
        };
      }
      if (countUserPacks(list) >= MAX_CUSTOM_PACKS) {
        return {
          ok: false,
          code: 'limit',
          error: `You can save up to ${MAX_CUSTOM_PACKS} custom video types.`,
        };
      }
      const existingIds = new Set(list.map((item) => item.pack.id));
      const newId = pickDuplicatePackId(source.pack.id, existingIds);
      const copyName = `${source.pack.name}`.slice(0, 35) + ' copy';
      const duplicated: StoredPack = {
        pack: {
          ...source.pack,
          id: newId,
          rev: 1,
          name: copyName.slice(0, 40),
          defaults: {
            ...source.pack.defaults,
            palette: [...source.pack.defaults.palette],
          },
          plan: {
            ...source.pack.plan,
            structure: source.pack.plan.structure.map((s) => ({ ...s })),
          },
          director: {
            guides: [...source.pack.director.guides],
            avoid: [...source.pack.director.avoid],
          },
        },
        origin: 'custom',
        createdAtIso: action.nowIso,
        updatedAtIso: action.nowIso,
      };
      return {
        ok: true,
        packs: [...list, duplicated],
        changed: duplicated,
      };
    }

    case 'bumpRev': {
      const idx = list.findIndex((item) => item.pack.id === action.id);
      if (idx === -1) {
        return {
          ok: false,
          code: 'not_found',
          error: `Video type "${action.id}" was not found.`,
        };
      }
      const current = list[idx];
      if (current.origin === 'builtin') {
        return {
          ok: false,
          code: 'builtin',
          error: 'Built-in video types cannot be modified.',
        };
      }
      const updated: StoredPack = {
        ...current,
        pack: { ...current.pack, rev: current.pack.rev + 1 },
        updatedAtIso: action.nowIso,
      };
      const nextList = list.slice();
      nextList[idx] = updated;
      return {
        ok: true,
        packs: nextList,
        changed: updated,
      };
    }
  }
}
