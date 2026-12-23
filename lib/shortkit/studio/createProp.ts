import { BUILTIN_PROPS } from '../library/props/registry';
import { parsePropDef, type PropDef, type PropPart } from '../library/props/types';
import { extractJson } from '../llm/extractJson';
import {
  isAbortError,
  isFatalAuthOrCreditError,
  STUDIO_LIMITS,
  type StudioIssue,
  type StudioLlm,
  type StudioProgress,
} from './host';
import { buildPropPrompt } from './prompts/propPrompts';
import { sanitizeUserText } from './prompts/styleGuide';

export interface PropBounds {
  width: number;
  height: number;
  depth: number;
  minY: number;
}

/**
 * Pure bounding-box estimate for PropDef parts (no `three` import).
 */
export function estimatePropBoundsPure(parts: readonly PropPart[]): PropBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of parts) {
    let hx = p.size[0] * 0.5;
    let hy = p.size[1] * 0.5;
    let hz = p.size[2] * 0.5;

    if (p.shape === 'cyl' || p.shape === 'cone') {
      const r = Math.max(p.size[0], p.size[2]);
      hx = r;
      hz = r;
    } else if (p.shape === 'ball') {
      hx = p.size[0];
      hy = p.size[1];
      hz = p.size[2];
    } else if (p.shape === 'torus') {
      const r = p.size[0] + p.size[1];
      hx = r;
      hy = r;
      hz = p.size[1];
    } else if (p.shape === 'capsule') {
      hx = p.size[0];
      hy = p.size[1] * 0.5 + p.size[0];
      hz = p.size[0];
    } else if (p.shape === 'lathe' && p.profile && p.profile.length >= 2) {
      let maxR = 0;
      let py0 = Infinity;
      let py1 = -Infinity;
      for (const [r, y] of p.profile) {
        if (r > maxR) maxR = r;
        if (y < py0) py0 = y;
        if (y > py1) py1 = y;
      }
      hx = maxR * p.size[0];
      hz = maxR * p.size[2];
      const ly0 = p.pos[1] + py0 * p.size[1];
      const ly1 = p.pos[1] + py1 * p.size[1];
      minX = Math.min(minX, p.pos[0] - hx);
      maxX = Math.max(maxX, p.pos[0] + hx);
      minY = Math.min(minY, ly0);
      maxY = Math.max(maxY, ly1);
      minZ = Math.min(minZ, p.pos[2] - hz);
      maxZ = Math.max(maxZ, p.pos[2] + hz);
      continue;
    }

    minX = Math.min(minX, p.pos[0] - hx);
    maxX = Math.max(maxX, p.pos[0] + hx);
    minY = Math.min(minY, p.pos[1] - hy);
    maxY = Math.max(maxY, p.pos[1] + hy);
    minZ = Math.min(minZ, p.pos[2] - hz);
    maxZ = Math.max(maxZ, p.pos[2] + hz);
  }

  if (!Number.isFinite(minX)) {
    return { width: 0, height: 0, depth: 0, minY: 0 };
  }
  return {
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
    depth: Math.max(0, maxZ - minZ),
    minY,
  };
}

export interface PropLookCheck {
  ok: boolean;
  issues: string[];
  stats: {
    parts: number;
    shapes: number;
    colors: number;
    depthRatio: number;
  };
}

export function checkPropLookRules(prop: PropDef): PropLookCheck {
  const issues: string[] = [];
  const shapes = new Set(prop.parts.map((p) => p.shape));
  const colors = new Set(prop.parts.map((p) => p.color.toUpperCase()));
  const bounds = estimatePropBoundsPure(prop.parts);
  const majorSpan = Math.max(bounds.width, bounds.height, 0.001);
  const depthRatio = Number((bounds.depth / majorSpan).toFixed(3));

  if (prop.parts.length < 6) {
    issues.push(`Prop needs at least 6 parts (got ${prop.parts.length}).`);
  }
  if (shapes.size < 3) {
    issues.push(`Prop needs at least 3 distinct shape types (got ${shapes.size}).`);
  }
  if (colors.size < 3) {
    issues.push(`Prop needs at least 3 distinct hex colors (got ${colors.size}).`);
  }
  const flatAllowed =
    prop.category === 'sign' ||
    prop.tags.some((t) => /^(sign|flat|paper|card|coin|key|board|map|book|plate)$/i.test(t));
  if (!flatAllowed && depthRatio < 0.25) {
    issues.push(`Prop is too flat (depth ratio ${depthRatio} < 0.25). Add real 3D thickness.`);
  }

  return {
    ok: issues.length === 0,
    issues,
    stats: {
      parts: prop.parts.length,
      shapes: shapes.size,
      colors: colors.size,
      depthRatio,
    },
  };
}

function fallbackPropFor(description: string): PropDef {
  const lower = description.toLowerCase();
  const match = BUILTIN_PROPS.find((p) =>
    lower.includes(p.id.toLowerCase()) ||
    lower.includes(p.name.toLowerCase()) ||
    p.tags.some((t) => lower.includes(t.toLowerCase()))
  );
  return match ?? BUILTIN_PROPS.find((p) => p.id === 'pot') ?? BUILTIN_PROPS[0];
}

export interface CreatePropRequest {
  description: string;
  signal?: AbortSignal;
  onProgress?: (p: StudioProgress) => void;
}

export interface CreatePropResult {
  prop: PropDef;
  look: PropLookCheck;
  usedFallback: boolean;
  issues: StudioIssue[];
  calls: number;
  charsSent: number;
}

export async function createProp(
  req: CreatePropRequest,
  host: { llm: StudioLlm }
): Promise<CreatePropResult> {
  const description = sanitizeUserText(req.description, STUDIO_LIMITS.maxDescriptionChars);
  const issues: StudioIssue[] = [];
  let calls = 0;
  let charsSent = 0;

  if (!description) {
    const fb = fallbackPropFor('');
    return {
      prop: fb,
      look: checkPropLookRules(fb),
      usedFallback: true,
      issues: [{ stage: 'plan', message: 'Empty prop description.' }],
      calls: 0,
      charsSent: 0,
    };
  }

  let bestValid: { prop: PropDef; look: PropLookCheck } | null = null;
  let lastRaw = '';
  let lastErrors: string[] = [];

  for (let attempt = 0; attempt <= STUDIO_LIMITS.maxPropRepairRounds; attempt++) {
    if (req.signal?.aborted) {
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      throw err;
    }

    const prompt = buildPropPrompt(
      description,
      attempt > 0 ? lastErrors : undefined,
      attempt > 0 ? lastRaw : undefined
    );
    calls += 1;
    charsSent += prompt.system.length + prompt.user.length;
    const stage: StudioProgress['stage'] = attempt === 0 ? 'compose' : 'repair';
    req.onProgress?.({
      stage,
      message: attempt === 0 ? 'Designing prop...' : `Refining prop (#${attempt})...`,
      attempt,
      chars: 0,
      totalCalls: calls,
      totalCharsSent: charsSent,
    });

    let raw = '';
    try {
      raw = await host.llm.complete({
        system: prompt.system,
        user: prompt.user,
        maxTokens: STUDIO_LIMITS.tokens.prop,
        temperature: 0.4,
        signal: req.signal,
        onChars: (c) =>
          req.onProgress?.({
            stage,
            message: attempt === 0 ? 'Designing prop...' : `Refining prop (#${attempt})...`,
            attempt,
            chars: c,
            totalCalls: calls,
            totalCharsSent: charsSent,
          }),
      });
    } catch (err) {
      if (isAbortError(err) || isFatalAuthOrCreditError(err)) throw err;
      issues.push({
        stage,
        message: err instanceof Error ? err.message.slice(0, 160) : 'LLM call failed.',
      });
      break;
    }

    lastRaw = raw;
    const ext = extractJson(raw);
    if (!ext.ok) {
      lastErrors = [ext.error];
      issues.push({ stage: 'zod', message: ext.error });
      continue;
    }

    const parsed = parsePropDef(ext.value);
    if (!parsed.ok) {
      lastErrors = parsed.issues.map((i) => `${i.path}: ${i.message}`);
      issues.push(...parsed.issues.slice(0, 5).map((i) => ({ stage: 'zod' as const, message: `${i.path}: ${i.message}` })));
      continue;
    }

    const cleanProp: PropDef = { ...parsed.prop, source: 'ai', storyReady: false };
    const look = checkPropLookRules(cleanProp);
    bestValid = { prop: cleanProp, look };
    if (look.ok) {
      req.onProgress?.({ stage: 'done', message: 'Prop ready.', attempt, chars: raw.length, totalCalls: calls, totalCharsSent: charsSent });
      return { prop: cleanProp, look, usedFallback: false, issues, calls, charsSent };
    }
    lastErrors = look.issues;
    issues.push(...look.issues.map((m) => ({ stage: 'look' as const, message: m })));
  }

  if (bestValid) {
    req.onProgress?.({ stage: 'done', message: 'Prop created with look warnings.', attempt: calls, chars: 0, totalCalls: calls, totalCharsSent: charsSent });
    return { prop: bestValid.prop, look: bestValid.look, usedFallback: false, issues, calls, charsSent };
  }

  const fb = fallbackPropFor(description);
  req.onProgress?.({ stage: 'fallback', message: 'Using closest built-in prop fallback.', attempt: calls, chars: 0, totalCalls: calls, totalCharsSent: charsSent });
  return { prop: fb, look: checkPropLookRules(fb), usedFallback: true, issues, calls, charsSent };
}
