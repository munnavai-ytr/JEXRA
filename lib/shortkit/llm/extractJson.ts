function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Strips // line comments and trailing commas before } or ] outside JSON string literals.
 */
function sanitizeJsonLoose(text: string): string {
  let noComments = '';
  let inString = false;
  let escapeNext = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      noComments += ch;
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      noComments += ch;
      continue;
    }

    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        i++;
      }
      if (i < text.length && text[i] === '\n') {
        noComments += '\n';
      }
      continue;
    }

    noComments += ch;
  }

  // Remove trailing commas outside strings
  let out = '';
  inString = false;
  escapeNext = false;
  for (let i = 0; i < noComments.length; i++) {
    const ch = noComments[i];
    if (inString) {
      out += ch;
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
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
      while (j < noComments.length && /\s/.test(noComments[j])) {
        j++;
      }
      if (noComments[j] === '}' || noComments[j] === ']') {
        continue;
      }
    }

    out += ch;
  }

  return out.trim();
}

function tryParse(candidate: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch {
    return { ok: false };
  }
}

export function extractJson(
  rawText: string
): { ok: true; value: unknown } | { ok: false; error: string } {
  const cleaned = stripThinkBlocks(rawText ?? '');
  if (!cleaned) {
    return { ok: false, error: 'Model returned an empty response.' };
  }

  // 1. Direct JSON.parse
  const direct = tryParse(cleaned);
  if (direct.ok) return direct;

  const candidates: string[] = [];

  // 2. First fenced ```json ... ``` or ``` ... ``` block
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    const fenced = fenceMatch[1].trim();
    const resFenced = tryParse(fenced);
    if (resFenced.ok) return resFenced;
    candidates.push(fenced);
  }

  // 3. First `{` to last `}`
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = cleaned.slice(firstBrace, lastBrace + 1);
    const resSliced = tryParse(sliced);
    if (resSliced.ok) return resSliced;
    candidates.push(sliced);
  }

  candidates.push(cleaned);

  // 4. Fallback: strip line comments + trailing commas safely outside strings
  for (const cand of candidates) {
    const repaired = sanitizeJsonLoose(cand);
    const resRepaired = tryParse(repaired);
    if (resRepaired.ok) return resRepaired;
  }

  return {
    ok: false,
    error: 'Could not extract valid JSON from model response.',
  };
}
