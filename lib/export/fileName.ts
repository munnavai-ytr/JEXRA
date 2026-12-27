const MAX_SLUG_CHARS = 40;

function pad2(n: number): string {
  return String(Math.trunc(n)).padStart(2, '0');
}

/**
 * Produces a Unicode-safe, filesystem-safe MP4 filename:
 * `jexra-<slug-of-title>-<yyyymmdd-hhmm>.mp4`
 * Preserves Bengali and other Unicode letters/combining marks.
 */
export function buildExportFileName(title: string, date: Date): string {
  const normalized = (title || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[\s/\\:*?"<>|_]+/g, '-')
    .replace(/[^\p{L}\p{N}\p{M}-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  // Truncate cleanly by code points / grapheme-safe boundary without splitting surrogates
  let slug = '';
  for (const ch of normalized) {
    if (slug.length + ch.length > MAX_SLUG_CHARS) break;
    slug += ch;
  }
  slug = slug.replace(/-+$/g, '');
  if (!slug) {
    slug = 'video';
  }

  const stamp = Number.isNaN(date.getTime())
    ? '19700101-0000'
    : `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(
        date.getHours()
      )}${pad2(date.getMinutes())}`;

  return `jexra-${slug}-${stamp}.mp4`;
}
