import { countHueFamilies, hexColorDist, hexToHsl } from '../library/worlds/color';
import { getPalette, PALETTES } from '../library/worlds/palettes';
import { PaletteSchema, type Palette } from '../library/worlds/types';
import { extractJson } from '../llm/extractJson';
import {
  isAbortError,
  isFatalAuthOrCreditError,
  STUDIO_LIMITS,
  type StudioIssue,
  type StudioLlm,
  type StudioProgress,
} from './host';
import { buildPalettePrompt } from './prompts/palettePrompts';
import { sanitizeUserText } from './prompts/styleGuide';

export interface PaletteHarmonyCheck {
  ok: boolean;
  issues: string[];
  hueFamilies: number;
  baseGroundContrast: number;
  trimBaseContrast: number;
  maxLargeSurfaceSat: number;
}

export function checkPaletteHarmony(palette: Palette): PaletteHarmonyCheck {
  const issues: string[] = [];
  const largeSurfaces = [palette.base, palette.base2, palette.ground, palette.ground2, palette.roof];
  const hueFamilies = countHueFamilies(largeSurfaces);
  const maxLargeSurfaceSat = Math.max(...largeSurfaces.map((hex) => hexToHsl(hex)[1]));
  const baseGroundContrast = Number(hexColorDist(palette.base, palette.ground).toFixed(3));
  const trimBaseContrast = Number(hexColorDist(palette.trim, palette.base).toFixed(3));

  if (hueFamilies > 3) {
    issues.push(`Large surfaces span ${hueFamilies} hue families (max 3).`);
  }
  if (maxLargeSurfaceSat > 0.65) {
    issues.push(`Large-surface saturation too high (${maxLargeSurfaceSat.toFixed(2)} > 0.65).`);
  }
  if (baseGroundContrast < 0.08) {
    issues.push(`base and ground are too similar (distance ${baseGroundContrast} < 0.08).`);
  }
  if (trimBaseContrast < 0.06) {
    issues.push(`trim and base lack contrast (distance ${trimBaseContrast} < 0.06).`);
  }

  return {
    ok: issues.length === 0,
    issues,
    hueFamilies,
    baseGroundContrast,
    trimBaseContrast,
    maxLargeSurfaceSat: Number(maxLargeSurfaceSat.toFixed(3)),
  };
}

function fallbackPaletteFor(description: string): Palette {
  const lower = description.toLowerCase();
  if (/\b(night|neon|cyber|dark|midnight|city)\b/.test(lower)) return PALETTES.nightNeon;
  if (/\b(forest|moss|pine|woods|green|deep)\b/.test(lower)) return PALETTES.deepForest;
  if (/\b(beach|sunset|tropical|coral|sand)\b/.test(lower)) return PALETTES.sunsetBeach;
  if (/\b(harbor|harbour|sea|ocean|blue|port|dock)\b/.test(lower)) return PALETTES.harbourBlue;
  if (/\b(desert|dusk|warm|orange|spice)\b/.test(lower)) return PALETTES.desertDusk;
  if (/\b(office|cool|modern|steel|blue|grey|gray)\b/.test(lower)) return PALETTES.coolOffice;
  if (/\b(pastel|cute|soft|bakery|pink|cozy|home)\b/.test(lower)) return PALETTES.pastelHome;
  if (/\b(farm|wheat|barn|autumn|gold)\b/.test(lower)) return PALETTES.farmland;
  if (/\b(school|brick|red|campus)\b/.test(lower)) return PALETTES.schoolBrick;
  if (/\b(pirate|ship|wood|rust)\b/.test(lower)) return PALETTES.pirateSea;
  if (/\b(village|old|fog|mist|stone|muted)\b/.test(lower)) return PALETTES.oldVillage;
  return getPalette('warmTown') ?? PALETTES.warmTown;
}

export interface CreatePaletteRequest {
  description: string;
  signal?: AbortSignal;
  onProgress?: (p: StudioProgress) => void;
}

export interface CreatePaletteResult {
  palette: Palette;
  harmony: PaletteHarmonyCheck;
  usedFallback: boolean;
  issues: StudioIssue[];
  calls: number;
  charsSent: number;
}

export async function createPalette(
  req: CreatePaletteRequest,
  host: { llm: StudioLlm }
): Promise<CreatePaletteResult> {
  const description = sanitizeUserText(req.description, STUDIO_LIMITS.maxDescriptionChars);
  const issues: StudioIssue[] = [];
  let calls = 0;
  let charsSent = 0;

  if (!description) {
    const fb = fallbackPaletteFor('');
    return {
      palette: fb,
      harmony: checkPaletteHarmony(fb),
      usedFallback: true,
      issues: [{ stage: 'plan', message: 'Empty palette description.' }],
      calls: 0,
      charsSent: 0,
    };
  }

  let bestValid: { palette: Palette; harmony: PaletteHarmonyCheck } | null = null;
  let lastRaw = '';
  let lastErrors: string[] = [];

  for (let attempt = 0; attempt <= STUDIO_LIMITS.maxPaletteRepairRounds; attempt++) {
    if (req.signal?.aborted) {
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      throw err;
    }

    const prompt = buildPalettePrompt(
      description,
      attempt > 0 ? lastErrors : undefined,
      attempt > 0 ? lastRaw : undefined
    );
    calls += 1;
    charsSent += prompt.system.length + prompt.user.length;
    const stage: StudioProgress['stage'] = attempt === 0 ? 'compose' : 'repair';
    req.onProgress?.({
      stage,
      message: attempt === 0 ? 'Mixing palette...' : `Balancing palette (#${attempt})...`,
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
        maxTokens: STUDIO_LIMITS.tokens.palette,
        temperature: 0.45,
        signal: req.signal,
        onChars: (c) =>
          req.onProgress?.({
            stage,
            message: attempt === 0 ? 'Mixing palette...' : `Balancing palette (#${attempt})...`,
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

    const parsed = PaletteSchema.safeParse(ext.value);
    if (!parsed.success) {
      lastErrors = parsed.error.issues.map((zi) => `${zi.path.join('.') || 'palette'}: ${zi.message}`);
      issues.push(...lastErrors.slice(0, 5).map((m) => ({ stage: 'zod' as const, message: m })));
      continue;
    }

    const harmony = checkPaletteHarmony(parsed.data);
    bestValid = { palette: parsed.data, harmony };
    if (harmony.ok) {
      req.onProgress?.({ stage: 'done', message: 'Palette ready.', attempt, chars: raw.length, totalCalls: calls, totalCharsSent: charsSent });
      return { palette: parsed.data, harmony, usedFallback: false, issues, calls, charsSent };
    }
    lastErrors = harmony.issues;
    issues.push(...harmony.issues.map((m) => ({ stage: 'harmony' as const, message: m })));
  }

  if (bestValid) {
    req.onProgress?.({ stage: 'done', message: 'Palette created with harmony warnings.', attempt: calls, chars: 0, totalCalls: calls, totalCharsSent: charsSent });
    return { palette: bestValid.palette, harmony: bestValid.harmony, usedFallback: false, issues, calls, charsSent };
  }

  const fb = fallbackPaletteFor(description);
  req.onProgress?.({ stage: 'fallback', message: 'Using closest built-in palette fallback.', attempt: calls, chars: 0, totalCalls: calls, totalCharsSent: charsSent });
  return { palette: fb, harmony: checkPaletteHarmony(fb), usedFallback: true, issues, calls, charsSent };
}
