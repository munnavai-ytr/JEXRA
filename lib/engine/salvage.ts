export function extractTopLevelObjectField(source: string, key: string): Record<string, unknown> | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`"${escapedKey}"\\s*:\\s*\\{`, 'i');
  const match = re.exec(source);
  if (!match) return undefined;
  const objStart = match.index + match[0].length - 1;
  let inString = false;
  let escaped = false;
  let depth = 0;
  for (let i = objStart; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return tryJsonParse<Record<string, unknown>>(source.slice(objStart, i + 1)) ?? undefined;
      }
    }
  }
  return undefined;
}

export function extractTopLevelNumberField(source: string, key: string): number | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`"${escapedKey}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`, 'i');
  const m = re.exec(source);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

export function extractTopLevelStringArrayField(source: string, key: string): string[] | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`"${escapedKey}"\\s*:\\s*\\[`, 'i');
  const match = re.exec(source);
  if (!match) return undefined;
  const arrStart = match.index + match[0].length - 1;
  let inString = false;
  let escaped = false;
  let depth = 0;
  for (let i = arrStart; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        const parsed = tryJsonParse<unknown>(source.slice(arrStart, i + 1));
        if (Array.isArray(parsed)) {
          return parsed.filter((x): x is string => typeof x === 'string');
        }
        return undefined;
      }
    }
  }
  return undefined;
}

export function stripFencesAndNoise(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function removeTrailingCommas(jsonText: string): string {
  // Remove trailing commas before } or ] outside strings
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      // Look ahead past whitespace for } or ]
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) j++;
      if (j < jsonText.length && (jsonText[j] === '}' || jsonText[j] === ']')) {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function tryJsonParse<T = unknown>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    try {
      return JSON.parse(removeTrailingCommas(text)) as T;
    } catch {
      return null;
    }
  }
}

export function extractTopLevelStringField(source: string, key: string): string | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`"${escapedKey}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'i');
  const m = re.exec(source);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return m[1];
  }
}

/**
 * Balanced-brace scanner that extracts all complete JSON object items
 * inside an array property (e.g. "shots": [ ... ] or "beats": [ ... ]),
 * even when the response is truncated mid-object or has trailing commas.
 */
export function scanCompleteObjectsInArray(source: string, arrayKey?: string): Record<string, unknown>[] {
  let startIdx = -1;
  if (arrayKey) {
    const keyRe = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`, 'i');
    const match = keyRe.exec(source);
    if (match) {
      startIdx = match.index + match[0].length;
    }
  }
  if (startIdx === -1) {
    // Fallback: look for first '[' if response is an array or starts before arrayKey
    const arrIdx = source.indexOf('[');
    if (arrIdx !== -1) {
      startIdx = arrIdx + 1;
    } else {
      startIdx = 0;
    }
  }

  const objects: Record<string, unknown>[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = startIdx; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (depth === 0 && ch === ']') {
      break;
    }

    if (ch === '{') {
      if (depth === 0) {
        objStart = i;
      }
      depth += 1;
      continue;
    }

    if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        const slice = source.slice(objStart, i + 1);
        const parsed = tryJsonParse<Record<string, unknown>>(slice);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          objects.push(parsed);
        }
        objStart = -1;
      }
    }
  }

  return objects;
}
