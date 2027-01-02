export const MAX_PEEK_SCAN_CHARS = 8000;
const MAX_PEEK_STRING_CHARS = 220;
const MAX_PEEK_IDS = 10;
const MAX_ID_CHARS = 64;

function skipWhitespace(src: string, idx: number): number {
  let i = idx;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13) {
      i += 1;
    } else {
      break;
    }
  }
  return i;
}

/**
 * Reads a JSON string literal starting at `quoteIdx` (the opening `"`).
 * Safe on truncated/partial JSON: stops cleanly at end-of-input and drops
 * any incomplete trailing escape sequence.
 */
function readJsonString(src: string, quoteIdx: number, maxOutChars: number): {
  value: string;
  endIdx: number;
  closed: boolean;
} {
  if (src.charCodeAt(quoteIdx) !== 34) {
    return { value: '', endIdx: quoteIdx, closed: false };
  }
  let out = '';
  let i = quoteIdx + 1;
  while (i < src.length) {
    const ch = src.charCodeAt(i);
    if (ch === 34) {
      return { value: out, endIdx: i + 1, closed: true };
    }
    if (ch === 92) {
      if (i + 1 >= src.length) {
        return { value: out, endIdx: src.length, closed: false };
      }
      const next = src.charCodeAt(i + 1);
      let decoded = '';
      let step = 2;
      switch (next) {
        case 34:
          decoded = '"';
          break;
        case 92:
          decoded = '\\';
          break;
        case 47:
          decoded = '/';
          break;
        case 98:
          decoded = '\b';
          break;
        case 102:
          decoded = '\f';
          break;
        case 110:
          decoded = '\n';
          break;
        case 114:
          decoded = '\r';
          break;
        case 116:
          decoded = '\t';
          break;
        case 117: {
          if (i + 6 <= src.length) {
            const hex = src.slice(i + 2, i + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              decoded = String.fromCharCode(parseInt(hex, 16));
              step = 6;
            } else {
              step = 2;
            }
          } else {
            return { value: out, endIdx: src.length, closed: false };
          }
          break;
        }
        default:
          decoded = src[i + 1] ?? '';
          break;
      }
      if (out.length < maxOutChars) {
        out += decoded;
      }
      i += step;
      continue;
    }
    if (out.length < maxOutChars) {
      out += src[i];
    }
    i += 1;
  }
  return { value: out, endIdx: src.length, closed: false };
}

/**
 * Finds the start index of the value token for a top-level (depth 1) JSON key.
 * Falls back safely to -1 on malformed or truncated prefixes.
 */
function findTopLevelFieldValueStart(src: string, fieldName: string): number {
  let depth = 0;
  let i = 0;
  while (i < src.length) {
    const ch = src.charCodeAt(i);
    if (ch === 34) {
      const str = readJsonString(src, i, 64);
      const afterStr = skipWhitespace(src, str.endIdx);
      if (depth === 1 && str.closed && str.value === fieldName && src.charCodeAt(afterStr) === 58) {
        return skipWhitespace(src, afterStr + 1);
      }
      i = str.endIdx;
      continue;
    }
    if (ch === 123 || ch === 91) {
      depth += 1;
    } else if (ch === 125 || ch === 93) {
      if (depth > 0) depth -= 1;
    }
    i += 1;
  }
  return -1;
}

/**
 * Safely peeks a top-level string field from partial/streaming JSON text.
 * Scans at most `MAX_PEEK_SCAN_CHARS` characters and never throws.
 */
export function peekStringField(text: string, fieldName: string): string | undefined {
  if (!text || !fieldName) return undefined;
  const src = text.length > MAX_PEEK_SCAN_CHARS ? text.slice(0, MAX_PEEK_SCAN_CHARS) : text;
  const valStart = findTopLevelFieldValueStart(src, fieldName);
  if (valStart < 0 || src.charCodeAt(valStart) !== 34) return undefined;
  const parsed = readJsonString(src, valStart, MAX_PEEK_STRING_CHARS);
  const cleaned = parsed.value.replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Safely peeks IDs from a top-level JSON array field (e.g. `add` or `remove`).
 * Supports both string arrays (`["old_lamp"]`) and object arrays (`[{ "id": "palm_tree" }]`).
 * Scans at most `MAX_PEEK_SCAN_CHARS` characters and never throws.
 */
export function peekIdList(text: string, arrayField: string): string[] {
  if (!text || !arrayField) return [];
  const src = text.length > MAX_PEEK_SCAN_CHARS ? text.slice(0, MAX_PEEK_SCAN_CHARS) : text;
  const valStart = findTopLevelFieldValueStart(src, arrayField);
  if (valStart < 0 || src.charCodeAt(valStart) !== 91) return [];

  const results: string[] = [];
  const seen = new Set<string>();
  const pushId = (raw: string) => {
    const clean = raw.trim().slice(0, MAX_ID_CHARS);
    if (!clean || seen.has(clean) || results.length >= MAX_PEEK_IDS) return;
    seen.add(clean);
    results.push(clean);
  };

  let i = valStart + 1;
  let arrDepth = 1;
  let objDepth = 0;

  while (i < src.length && arrDepth > 0 && results.length < MAX_PEEK_IDS) {
    const ch = src.charCodeAt(i);
    if (ch === 34) {
      const str = readJsonString(src, i, MAX_ID_CHARS);
      if (!str.closed) break;
      const afterStr = skipWhitespace(src, str.endIdx);
      if (arrDepth === 1 && objDepth === 0) {
        if (src.charCodeAt(afterStr) !== 58) {
          pushId(str.value);
        }
      } else if (arrDepth === 1 && objDepth === 1 && str.value === 'id' && src.charCodeAt(afterStr) === 58) {
        const valIdx = skipWhitespace(src, afterStr + 1);
        if (src.charCodeAt(valIdx) === 34) {
          const idStr = readJsonString(src, valIdx, MAX_ID_CHARS);
          if (idStr.closed) {
            pushId(idStr.value);
          }
          i = idStr.endIdx;
          continue;
        }
      }
      i = str.endIdx;
      continue;
    }
    if (ch === 91) {
      arrDepth += 1;
    } else if (ch === 93) {
      arrDepth -= 1;
      if (arrDepth <= 0) break;
    } else if (ch === 123) {
      objDepth += 1;
    } else if (ch === 125) {
      if (objDepth > 0) objDepth -= 1;
    }
    i += 1;
  }

  return results;
}

/**
 * Formats an object/node ID like `red_sports_car` or `heroLamp2` into readable words.
 */
export function humanizePeekedId(rawId: string): string {
  const clean = rawId.trim();
  if (!clean) return '';
  return clean
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
