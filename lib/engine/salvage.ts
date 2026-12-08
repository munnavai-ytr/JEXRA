import { BlueprintBrief } from '@/lib/engine/types';

export interface SalvagedEnvelope {
  t?: string;
  lang?: string;
  look?: string;
  accent?: string;
  brief?: BlueprintBrief;
  shots: Record<string, unknown>[];
  completeParse: boolean;
}

export interface SalvagedPlanEnvelope {
  t?: string;
  lang?: string;
  look?: string;
  accent?: string;
  brief?: BlueprintBrief;
  beats: Array<{ k?: string; idea?: string; fi?: number }>;
  completeParse: boolean;
}

export function sanitizeBriefObject(raw: unknown): BlueprintBrief | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const topic = typeof o.topic === 'string' ? o.topic.trim().slice(0, 120) : '';
  const audience = typeof o.audience === 'string' ? o.audience.trim().slice(0, 80) : '';
  const claim = typeof o.claim === 'string' ? o.claim.trim().slice(0, 160) : '';
  const arc = typeof o.arc === 'string' ? o.arc.trim().slice(0, 140) : '';
  const facts = Array.isArray(o.facts)
    ? o.facts
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const subjects = Array.isArray(o.subjects)
    ? o.subjects
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .slice(0, 6)
    : [];
  if (!topic && !claim && facts.length === 0 && subjects.length === 0) return undefined;
  return { topic, audience, claim, facts, subjects, arc };
}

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
        brief: sanitizeBriefObject(o.brief),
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
    brief: sanitizeBriefObject(extractTopLevelObjectField(cleaned, 'brief')),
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
          fi: typeof b.fi === 'number' && Number.isFinite(b.fi) ? Math.max(0, Math.floor(b.fi)) : undefined,
        }));
      return {
        t: typeof full.t === 'string' ? full.t : undefined,
        lang: typeof full.lang === 'string' ? full.lang : undefined,
        look: typeof full.look === 'string' ? full.look : undefined,
        accent: typeof full.accent === 'string' ? full.accent : undefined,
        brief: sanitizeBriefObject(full.brief),
        beats,
        completeParse: true,
      };
    }
  }

  const rawBeats = scanCompleteObjectsInArray(cleaned, 'beats');
  const beats = rawBeats.map((b) => ({
    k: typeof b.k === 'string' ? b.k : undefined,
    idea: typeof b.idea === 'string' ? b.idea : typeof b.text === 'string' ? b.text : undefined,
    fi: typeof b.fi === 'number' && Number.isFinite(b.fi) ? Math.max(0, Math.floor(b.fi)) : undefined,
  }));

  return {
    t: extractTopLevelStringField(cleaned, 't'),
    lang: extractTopLevelStringField(cleaned, 'lang'),
    look: extractTopLevelStringField(cleaned, 'look'),
    accent: extractTopLevelStringField(cleaned, 'accent'),
    brief: sanitizeBriefObject(extractTopLevelObjectField(cleaned, 'brief')),
    beats,
    completeParse: false,
  };
}
