export type ParsePlanResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

function stripTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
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
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j += 1;
      if (input[j] === '}' || input[j] === ']') {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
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
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function extractCodeFenceCandidate(text: string): string | null {
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = fenceRegex.exec(text);
  while (match) {
    const inner = match[1].trim();
    if (inner.includes('{')) return inner;
    match = fenceRegex.exec(text);
  }
  return null;
}

function tryParseJson(candidate: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (firstErr) {
    const cleaned = stripTrailingCommas(candidate);
    if (cleaned !== candidate) {
      try {
        return { ok: true, value: JSON.parse(cleaned) };
      } catch (secondErr) {
        return {
          ok: false,
          error: secondErr instanceof Error ? secondErr.message : 'Invalid JSON syntax.',
        };
      }
    }
    return {
      ok: false,
      error: firstErr instanceof Error ? firstErr.message : 'Invalid JSON syntax.',
    };
  }
}

export function parsePlanJson(rawText: string): ParsePlanResult {
  if (typeof rawText !== 'string') {
    return { ok: false, error: 'Response was not text.' };
  }

  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Response was empty.' };
  }

  // 1. Direct JSON parse (fastest path for JSON mode replies)
  const direct = tryParseJson(trimmed);
  if (direct.ok) return direct;

  // 2. Markdown code fence extraction
  const fenced = extractCodeFenceCandidate(trimmed);
  if (fenced) {
    const fencedDirect = tryParseJson(fenced);
    if (fencedDirect.ok) return fencedDirect;
    const fencedObj = extractFirstJsonObject(fenced);
    if (fencedObj) {
      const parsedFencedObj = tryParseJson(fencedObj);
      if (parsedFencedObj.ok) return parsedFencedObj;
    }
  }

  // 3. Prose-wrapped JSON object extraction
  const extracted = extractFirstJsonObject(trimmed);
  if (extracted) {
    return tryParseJson(extracted);
  }

  return { ok: false, error: 'No valid JSON object found in AI response.' };
}
