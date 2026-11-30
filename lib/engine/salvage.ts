export interface SalvagedEnvelope {
  t?: string;
  lang?: string;
  look?: string;
  accent?: string;
  shots: Record<string, unknown>[];
  completeParse: boolean;
}

export interface SalvagedPlanEnvelope {
  t?: string;
  lang?: string;
  look?: string;
  accent?: string;
  beats: Array<{ k?: string; idea?: string }>;
  completeParse: boolean;
}

function stripFencesAndNoise(raw: string): string {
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

function tryJsonParse<T = unknown>(text: string): T | null {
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

function extractTopLevelStringField(source: string, key: string): string | undefined {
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
function scanCompleteObjectsInArray(source: string, arrayKey?: string): Record<string, unknown>[] {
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

export function salvageBlueprintEnvelope(rawText: string): SalvagedEnvelope {
  const cleaned = stripFencesAndNoise(rawText);
  const directStart = cleaned.indexOf('{');
  const directArrStart = cleaned.indexOf('[');

  // Fast path: full valid JSON (with optional trailing comma tolerance)
  if (directStart !== -1 || directArrStart !== -1) {
    const candidate =
      directArrStart !== -1 && (directStart === -1 || directArrStart < directStart)
        ? cleaned.slice(directArrStart)
        : cleaned.slice(directStart);
    const full = tryJsonParse<unknown>(candidate);
    if (full && typeof full === 'object') {
      if (Array.isArray(full)) {
        const shots = full.filter(
          (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))
        );
        return { shots, completeParse: shots.length > 0 };
      }
      const o = full as Record<string, unknown>;
      const shots = Array.isArray(o.shots)
        ? o.shots.filter(
            (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))
          )
        : typeof o.k === 'string' || typeof o.say === 'string'
          ? [o]
          : [];
      return {
        t: typeof o.t === 'string' ? o.t : undefined,
        lang: typeof o.lang === 'string' ? o.lang : undefined,
        look: typeof o.look === 'string' ? o.look : undefined,
        accent: typeof o.accent === 'string' ? o.accent : undefined,
        shots,
        completeParse: true,
      };
    }
  }

  // Tolerant partial salvage path
  const shots = scanCompleteObjectsInArray(cleaned, 'shots');
  return {
    t: extractTopLevelStringField(cleaned, 't'),
    lang: extractTopLevelStringField(cleaned, 'lang'),
    look: extractTopLevelStringField(cleaned, 'look'),
    accent: extractTopLevelStringField(cleaned, 'accent'),
    shots,
    completeParse: false,
  };
}

export function salvagePlanEnvelope(rawText: string): SalvagedPlanEnvelope {
  const cleaned = stripFencesAndNoise(rawText);
  const directStart = cleaned.indexOf('{');
  if (directStart !== -1) {
    const full = tryJsonParse<Record<string, unknown>>(cleaned.slice(directStart));
    if (full && typeof full === 'object' && Array.isArray(full.beats)) {
      const beats = full.beats
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
        .map((b) => ({
          k: typeof b.k === 'string' ? b.k : undefined,
          idea: typeof b.idea === 'string' ? b.idea : typeof b.text === 'string' ? b.text : undefined,
        }));
      return {
        t: typeof full.t === 'string' ? full.t : undefined,
        lang: typeof full.lang === 'string' ? full.lang : undefined,
        look: typeof full.look === 'string' ? full.look : undefined,
        accent: typeof full.accent === 'string' ? full.accent : undefined,
        beats,
        completeParse: true,
      };
    }
  }

  const rawBeats = scanCompleteObjectsInArray(cleaned, 'beats');
  const beats = rawBeats.map((b) => ({
    k: typeof b.k === 'string' ? b.k : undefined,
    idea: typeof b.idea === 'string' ? b.idea : typeof b.text === 'string' ? b.text : undefined,
  }));

  return {
    t: extractTopLevelStringField(cleaned, 't'),
    lang: extractTopLevelStringField(cleaned, 'lang'),
    look: extractTopLevelStringField(cleaned, 'look'),
    accent: extractTopLevelStringField(cleaned, 'accent'),
    beats,
    completeParse: false,
  };
}
