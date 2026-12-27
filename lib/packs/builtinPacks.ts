import { PACK_EXPLAINER, STORED_PACK_EXPLAINER } from './builtin/explainer';
import type { PackV1, StoredPack } from './types';

export const BUILTIN_PACKS: readonly PackV1[] = [PACK_EXPLAINER];

export const BUILTIN_STORED_PACKS: readonly StoredPack[] = [STORED_PACK_EXPLAINER];

export const BUILTIN_PACK_IDS: ReadonlySet<string> = new Set(BUILTIN_PACKS.map((p) => p.id));
