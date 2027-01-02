const DEFAULT_FALLBACK_SLUG = 'custom-type';
const MAX_SLUG_LENGTH = 40;
const MIN_SLUG_LENGTH = 3;

function toBaseSlug(name: string): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

  let base = ascii.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, '');
  if (!base || base.length < MIN_SLUG_LENGTH) {
    return DEFAULT_FALLBACK_SLUG;
  }
  return base;
}

/**
 * Produces a unique PackV1 slug matching /^[a-z0-9][a-z0-9-]{2,39}$/.
 * Non-Latin names fall back to "custom-type".
 */
export function uniquePackId(name: string, existingIds: Iterable<string>): string {
  const taken = new Set(Array.from(existingIds, (id) => id.trim().toLowerCase()));
  const base = toBaseSlug(name);

  if (!taken.has(base)) {
    return base;
  }

  let n = 2;
  while (n < 10_000) {
    const suffix = `-${n}`;
    const stem = base.slice(0, Math.max(MIN_SLUG_LENGTH, MAX_SLUG_LENGTH - suffix.length)).replace(/-+$/g, '');
    const candidate = `${stem}${suffix}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
    n += 1;
  }

  return `${DEFAULT_FALLBACK_SLUG}-x`;
}
