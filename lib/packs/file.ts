import { CORE_KNOWN_MODULE_IDS, lintPack } from './lint';
import {
  MAX_PACK_FILE_BYTES,
  PACK_FILE_VERSION,
  PackFileEnvelopeSchema,
  PackV1Schema,
  type PackV1,
  type ParsePackFileResult,
} from './types';

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

function clipSnippet(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 180 ? `${clean.slice(0, 180)}…` : clean;
}

function toStablePack(pack: PackV1): PackV1 {
  return {
    v: 1,
    id: pack.id,
    rev: pack.rev,
    name: pack.name,
    summary: pack.summary,
    whenToUse: pack.whenToUse,
    defaults: {
      durationSec: pack.defaults.durationSec,
      pacing: pack.defaults.pacing,
      palette: [...pack.defaults.palette],
    },
    plan: {
      guide: pack.plan.guide,
      structure: pack.plan.structure.map((item) => ({
        role: item.role,
        share: item.share,
      })),
    },
    director: {
      guides: [...pack.director.guides],
      avoid: [...pack.director.avoid],
    },
  };
}

export function serializePackFile(pack: PackV1): string {
  const envelope = {
    jexraPack: PACK_FILE_VERSION,
    pack: toStablePack(pack),
  };
  return JSON.stringify(envelope, null, 2);
}

export function suggestPackFileName(pack: Pick<PackV1, 'id'>): string {
  const safeId =
    String(pack.id || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 40) || 'pack';
  return `${safeId}.jexra-pack.json`;
}

export function parsePackFile(
  text: string,
  knownModuleIds: ReadonlySet<string> | readonly string[] = CORE_KNOWN_MODULE_IDS
): ParsePackFileResult {
  if (typeof text !== 'string') {
    return { ok: false, reason: 'json', details: ['Pack file must be text JSON.'] };
  }

  const bytes = utf8ByteLength(text);
  if (bytes > MAX_PACK_FILE_BYTES) {
    return {
      ok: false,
      reason: 'size',
      details: [`Pack file is too large (${Math.ceil(bytes / 1024)} KB). Maximum is 64 KB.`],
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      reason: 'json',
      details: [`Invalid JSON file (${clipSnippet(text) || 'empty'}).`],
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      reason: 'schema',
      details: ['Pack file must be a JSON object.'],
    };
  }

  const obj = raw as Record<string, unknown>;
  let validatedPack: PackV1;

  if ('jexraPack' in obj) {
    const envParsed = PackFileEnvelopeSchema.safeParse(obj);
    if (!envParsed.success) {
      return {
        ok: false,
        reason: 'schema',
        details: envParsed.error.issues.slice(0, 8).map((i) => {
          const path = i.path.length > 0 ? `${i.path.join('.')}: ` : '';
          return `${path}${i.message}`.slice(0, 180);
        }),
      };
    }
    validatedPack = envParsed.data.pack;
  } else {
    const bareParsed = PackV1Schema.safeParse(obj);
    if (!bareParsed.success) {
      return {
        ok: false,
        reason: 'schema',
        details: bareParsed.error.issues.slice(0, 8).map((i) => {
          const path = i.path.length > 0 ? `${i.path.join('.')}: ` : '';
          return `${path}${i.message}`.slice(0, 180);
        }),
      };
    }
    validatedPack = bareParsed.data;
  }

  const lint = lintPack(validatedPack, knownModuleIds);
  if (lint.errors.length > 0) {
    return {
      ok: false,
      reason: 'lint',
      details: lint.errors.map((e) => e.slice(0, 180)),
    };
  }

  return {
    ok: true,
    pack: toStablePack(validatedPack),
    warnings: lint.warnings,
  };
}
