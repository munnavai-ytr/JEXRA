'use client';

import { create } from 'zustand';
import { BUILTIN_PACK_IDS, BUILTIN_STORED_PACKS } from './builtinPacks';
import { parsePackFile } from './file';
import { CORE_KNOWN_MODULE_IDS, lintPack } from './lint';
import { packsReducer } from './reducer';
import {
  loadLastUsedPackId,
  loadUserPacks,
  PACKS_LAST_USED_KEY,
  PACKS_STORAGE_KEY,
  saveLastUsedPackId,
  saveUserPacks,
} from './storage';
import { PackV1Schema, type PackOrigin, type PackV1, type StoredPack } from './types';

function mergePacks(userPacks: readonly StoredPack[]): StoredPack[] {
  return [...BUILTIN_STORED_PACKS, ...userPacks];
}

function nowIso(): string {
  return new Date().toISOString();
}

export type PackSaveResult =
  | { ok: true; stored: StoredPack; warnings: string[] }
  | { ok: false; error: string; errors?: string[]; warnings?: string[] };

export type PackImportResult =
  | { ok: true; stored: StoredPack; warnings: string[] }
  | { ok: false; error: string; collision?: PackV1; warnings?: string[] };

interface PacksStoreState {
  hydrated: boolean;
  userPacks: StoredPack[];
  packs: StoredPack[];
  lastUsedId: string | null;

  hydrate: () => void;
  getById: (id: string | null | undefined) => StoredPack | undefined;
  save: (pack: PackV1, origin?: Exclude<PackOrigin, 'builtin'>) => PackSaveResult;
  remove: (id: string) => { ok: true } | { ok: false; error: string };
  duplicate: (id: string) => { ok: true; stored: StoredPack } | { ok: false; error: string };
  importFile: (
    text: string,
    options?: { onCollision?: 'fail' | 'replace' | 'keep_both' }
  ) => PackImportResult;
  setLastUsed: (id: string | null) => void;
}

let storageListenerBound = false;

export const usePacksStore = create<PacksStoreState>((set, get) => {
  const bindCrossTabSync = () => {
    if (storageListenerBound || typeof window === 'undefined') return;
    storageListenerBound = true;
    window.addEventListener('storage', (ev) => {
      if (ev.key === PACKS_STORAGE_KEY) {
        const nextUser = loadUserPacks();
        set({
          userPacks: nextUser,
          packs: mergePacks(nextUser),
        });
      } else if (ev.key === PACKS_LAST_USED_KEY) {
        set({ lastUsedId: loadLastUsedPackId() });
      }
    });
  };

  return {
    hydrated: false,
    userPacks: [],
    packs: [...BUILTIN_STORED_PACKS],
    lastUsedId: null,

    hydrate() {
      bindCrossTabSync();
      const userPacks = loadUserPacks();
      const lastUsedId = loadLastUsedPackId();
      set({
        hydrated: true,
        userPacks,
        packs: mergePacks(userPacks),
        lastUsedId,
      });
    },

    getById(id) {
      if (!id) return undefined;
      return get().packs.find((item) => item.pack.id === id);
    },

    save(pack, origin = 'custom') {
      const schemaRes = PackV1Schema.safeParse(pack);
      if (!schemaRes.success) {
        const errors = schemaRes.error.issues.map((i) =>
          i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message
        );
        return {
          ok: false,
          error: errors[0] || 'Video type has invalid fields.',
          errors,
        };
      }

      const lint = lintPack(schemaRes.data, CORE_KNOWN_MODULE_IDS);
      if (lint.errors.length > 0) {
        return {
          ok: false,
          error: lint.errors[0],
          errors: lint.errors,
          warnings: lint.warnings,
        };
      }

      const currentAll = get().packs;
      const existing = currentAll.find((item) => item.pack.id === schemaRes.data.id);
      const action = existing
        ? ({ type: 'replace', pack: schemaRes.data, origin: existing.origin === 'builtin' ? undefined : existing.origin, nowIso: nowIso() } as const)
        : ({ type: 'add', pack: schemaRes.data, origin, nowIso: nowIso() } as const);

      const reduced = packsReducer(currentAll, action);
      if (!reduced.ok || !reduced.changed) {
        return { ok: false, error: reduced.ok ? 'Could not save video type.' : reduced.error };
      }

      const nextUser = reduced.packs.filter((item) => item.origin !== 'builtin');
      const saved = saveUserPacks(nextUser);
      if (!saved.ok) {
        return { ok: false, error: saved.error || 'Could not save video type.' };
      }

      set({ userPacks: nextUser, packs: mergePacks(nextUser) });
      return { ok: true, stored: reduced.changed, warnings: lint.warnings };
    },

    remove(id) {
      const reduced = packsReducer(get().packs, { type: 'remove', id });
      if (!reduced.ok) {
        return { ok: false, error: reduced.error };
      }

      const nextUser = reduced.packs.filter((item) => item.origin !== 'builtin');
      const saved = saveUserPacks(nextUser);
      if (!saved.ok) {
        return { ok: false, error: saved.error || 'Could not update saved video types.' };
      }

      const nextLastUsed = get().lastUsedId === id ? null : get().lastUsedId;
      if (get().lastUsedId === id) {
        saveLastUsedPackId(null);
      }
      set({ userPacks: nextUser, packs: mergePacks(nextUser), lastUsedId: nextLastUsed });
      return { ok: true };
    },

    duplicate(id) {
      const reduced = packsReducer(get().packs, {
        type: 'duplicate',
        id,
        nowIso: nowIso(),
      });
      if (!reduced.ok || !reduced.changed) {
        return {
          ok: false,
          error: reduced.ok ? 'Could not duplicate video type.' : reduced.error,
        };
      }

      const nextUser = reduced.packs.filter((item) => item.origin !== 'builtin');
      const saved = saveUserPacks(nextUser);
      if (!saved.ok) {
        return { ok: false, error: saved.error || 'Could not save duplicated video type.' };
      }

      set({ userPacks: nextUser, packs: mergePacks(nextUser) });
      return { ok: true, stored: reduced.changed };
    },

    importFile(text, options) {
      const parsed = parsePackFile(text, CORE_KNOWN_MODULE_IDS);
      if (!parsed.ok) {
        return { ok: false, error: parsed.details[0] || 'Invalid pack file.' };
      }

      const mode = options?.onCollision ?? 'fail';
      const currentAll = get().packs;
      const existing = currentAll.find((item) => item.pack.id === parsed.pack.id);

      if (existing) {
        if (mode === 'fail') {
          return {
            ok: false,
            error: `A video type with ID "${parsed.pack.id}" already exists.`,
            collision: parsed.pack,
            warnings: parsed.warnings,
          };
        }
        if (mode === 'replace') {
          if (BUILTIN_PACK_IDS.has(parsed.pack.id) || existing.origin === 'builtin') {
            return {
              ok: false,
              error: 'Built-in video types cannot be replaced. Choose Keep both instead.',
              warnings: parsed.warnings,
            };
          }
          const reduced = packsReducer(currentAll, {
            type: 'replace',
            pack: parsed.pack,
            origin: 'imported',
            nowIso: nowIso(),
          });
          if (!reduced.ok || !reduced.changed) {
            return { ok: false, error: reduced.ok ? 'Could not replace video type.' : reduced.error };
          }
          const nextUser = reduced.packs.filter((item) => item.origin !== 'builtin');
          const saved = saveUserPacks(nextUser);
          if (!saved.ok) {
            return { ok: false, error: saved.error || 'Could not save imported video type.' };
          }
          set({ userPacks: nextUser, packs: mergePacks(nextUser) });
          return { ok: true, stored: reduced.changed, warnings: parsed.warnings };
        }
        if (mode === 'keep_both') {
          // Temporarily insert as custom candidate using duplicate ID picker logic
          const existingIds = new Set(currentAll.map((item) => item.pack.id));
          let candidateId = `${parsed.pack.id.slice(0, 35)}-copy`;
          let counter = 2;
          while (existingIds.has(candidateId) && counter < 999) {
            const suffix = `-copy-${counter}`;
            candidateId = `${parsed.pack.id.slice(0, Math.max(3, 40 - suffix.length)).replace(/-+$/g, '')}${suffix}`;
            counter += 1;
          }
          const renamedPack: PackV1 = { ...parsed.pack, id: candidateId, rev: 1 };
          const reduced = packsReducer(currentAll, {
            type: 'add',
            pack: renamedPack,
            origin: 'imported',
            nowIso: nowIso(),
          });
          if (!reduced.ok || !reduced.changed) {
            return { ok: false, error: reduced.ok ? 'Could not import video type.' : reduced.error };
          }
          const nextUser = reduced.packs.filter((item) => item.origin !== 'builtin');
          const saved = saveUserPacks(nextUser);
          if (!saved.ok) {
            return { ok: false, error: saved.error || 'Could not save imported video type.' };
          }
          set({ userPacks: nextUser, packs: mergePacks(nextUser) });
          return { ok: true, stored: reduced.changed, warnings: parsed.warnings };
        }
      }

      const reduced = packsReducer(currentAll, {
        type: 'add',
        pack: parsed.pack,
        origin: 'imported',
        nowIso: nowIso(),
      });
      if (!reduced.ok || !reduced.changed) {
        return { ok: false, error: reduced.ok ? 'Could not import video type.' : reduced.error };
      }

      const nextUser = reduced.packs.filter((item) => item.origin !== 'builtin');
      const saved = saveUserPacks(nextUser);
      if (!saved.ok) {
        return { ok: false, error: saved.error || 'Could not save imported video type.' };
      }

      set({ userPacks: nextUser, packs: mergePacks(nextUser) });
      return { ok: true, stored: reduced.changed, warnings: parsed.warnings };
    },

    setLastUsed(id) {
      saveLastUsedPackId(id);
      set({ lastUsedId: id });
    },
  };
});
