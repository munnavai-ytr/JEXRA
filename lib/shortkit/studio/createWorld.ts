import { z } from 'zod';
import { getGenerator, listGenerators } from '../library/worlds/generators';
import { getPalette, PALETTE_IDS } from '../library/worlds/palettes';
import { scoreWorld, type QualityReport } from '../library/worlds/quality';
import { getTemplate } from '../library/worlds/templates';
import {
  WORLD_HOURS,
  WORLD_LIGHTING_BASES,
  WORLD_WEATHERS,
  type WorldDef,
  type WorldHour,
  type WorldLightingBase,
  type WorldWeather,
} from '../library/worlds/types';
import { extractJson } from '../llm/extractJson';
import {
  isAbortError,
  isFatalAuthOrCreditError,
  STUDIO_LIMITS,
  type StudioIssue,
  type StudioLibrary,
  type StudioLlm,
  type StudioProgress,
} from './host';
import { sanitizeUserText } from './prompts/styleGuide';
import {
  buildComposePrompt,
  buildImprovePrompt,
  buildPlanPrompt,
  buildRepairPrompt,
} from './prompts/worldPrompts';
import {
  recipeToWorld,
  sanitizePlaceKey,
  type StudioWorldRecipe,
} from './recipe';

const PlanResponseSchema = z.object({
  mode: z.enum(['customise', 'compose']).optional(),
  base: z.string().optional(),
  palette: z.string().optional(),
  lighting: z
    .object({
      base: z.enum(WORLD_LIGHTING_BASES).optional(),
      weather: z.enum(WORLD_WEATHERS).optional(),
    })
    .optional(),
  hours: z.array(z.enum(WORLD_HOURS)).optional(),
  generators: z.array(z.string()).optional(),
});

interface WorldPlan {
  mode: 'customise' | 'compose';
  base?: string;
  palette: string;
  lightingBase: WorldLightingBase;
  weather: WorldWeather;
  hours: WorldHour[];
  generators: string[];
}

function deterministicPlanFromText(
  description: string,
  opts: {
    mode?: 'customise' | 'compose';
    baseTemplateId?: string;
    indoor?: boolean;
    hour?: WorldHour;
  }
): WorldPlan {
  const lower = description.toLowerCase();
  const isIndoor =
    opts.indoor ?? /\b(room|interior|inside|indoor|office|kitchen|bedroom|classroom|shop|bakery|cafe)\b/.test(lower);
  const isNight = opts.hour === 'night' || /\b(night|midnight|dark|neon|stars|evening|raat|ratri)\b/.test(lower);
  const isDawn = opts.hour === 'dawn' || /\b(dawn|morning|sunrise|fog|mist|shokal|sokal)\b/.test(lower);
  const isStorm = /\b(rain|rainy|storm|thunder|wet|monsoon)\b/.test(lower);
  const isFog = /\b(fog|foggy|mist|misty|hazy)\b/.test(lower);

  let palette = isNight ? 'nightNeon' : isIndoor ? 'pastelHome' : 'warmTown';
  if (/\b(forest|woods|camp|pine|jungle)\b/.test(lower)) palette = 'deepForest';
  else if (/\b(beach|ocean|sea|island|palm)\b/.test(lower)) palette = 'sunsetBeach';
  else if (/\b(harbor|harbour|dock|pier|boat|port)\b/.test(lower)) palette = 'harbourBlue';
  else if (/\b(village|cottage|old)\b/.test(lower)) palette = 'oldVillage';
  else if (/\b(farm|barn|wheat|crop)\b/.test(lower)) palette = 'farmland';
  else if (/\b(office|lab|clinic)\b/.test(lower)) palette = 'coolOffice';
  else if (/\b(school|class)\b/.test(lower)) palette = 'schoolBrick';

  const allGens = new Set(listGenerators().map((g) => g.id));
  const picked: string[] = [];
  const add = (id: string) => {
    if (allGens.has(id) && !picked.includes(id) && picked.length < 8) picked.push(id);
  };

  if (isIndoor) {
    add('room');
    if (/\b(shop|bakery|store|cafe)\b/.test(lower)) add('shopInterior');
    if (/\b(office|desk|lab)\b/.test(lower)) add('officeSet');
    if (/\b(class|school)\b/.test(lower)) add('classroomSet');
    if (/\b(bed|sleep)\b/.test(lower)) add('bedroomSet');
    if (/\b(kitchen|cook)\b/.test(lower)) add('kitchenSet');
    if (picked.length < 2) add('livingSet');
  } else {
    if (/\b(alley|street|road|city|town)\b/.test(lower)) {
      add('road');
      add('shopFront');
      add('lampPost');
      add('fence');
      add('car');
    }
    if (/\b(camp|hill|forest|woods|pine)\b/.test(lower)) {
      add('campsite');
      add('tree');
      add('rockCluster');
      add('landscape');
    }
    if (/\b(dock|pier|harbor|boat)\b/.test(lower)) {
      add('dock');
      add('boat');
      add('lampPost');
    }
    if (/\b(market|bazaar|stall)\b/.test(lower)) {
      add('plaza');
      add('marketStall');
      add('cart');
    }
    if (picked.length < 3) {
      add('road');
      add('house');
      add('tree');
      add('lampPost');
      add('fence');
    }
  }

  return {
    mode: opts.mode ?? (opts.baseTemplateId ? 'customise' : 'compose'),
    base: opts.baseTemplateId,
    palette,
    lightingBase: isIndoor ? 'indoor' : isNight ? 'night' : isDawn ? 'dawn' : 'day',
    weather: isStorm ? 'storm' : isFog ? 'foggy' : 'clear',
    hours: isNight ? ['night', 'dawn'] : isDawn ? ['dawn', 'afternoon'] : ['afternoon', 'dawn', 'night'],
    generators: picked,
  };
}

function byteSizeUtf8(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else bytes += 3;
  }
  return bytes;
}

function fallbackWorldFor(description: string, indoor?: boolean, placeKey?: string): WorldDef {
  const lower = description.toLowerCase();
  const isIn =
    indoor ?? /\b(room|interior|inside|indoor|office|kitchen|bedroom|classroom|shop|bakery|cafe)\b/.test(lower);
  const tplId = isIn ? 'home_living' : 'main_street';
  const tpl = getTemplate(tplId) ?? getTemplate('home_living')!;
  const cleanKey = sanitizePlaceKey(placeKey);
  return {
    ...tpl,
    meta: {
      ...tpl.meta,
      createdBy: 'builtin',
      ...(cleanKey ? { placeKey: cleanKey } : {}),
    },
  };
}

function extractRecipeJson(raw: string): { ok: true; data: unknown } | { ok: false; error: string } {
  if (byteSizeUtf8(raw) > STUDIO_LIMITS.maxResponseBytes) {
    return {
      ok: false,
      error: `Response exceeded ${STUDIO_LIMITS.maxResponseBytes} bytes limit.`,
    };
  }
  const parsed = extractJson(raw);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  return { ok: true, data: parsed.value };
}

export interface CreateWorldRequest {
  description: string;
  placeKey?: string;
  indoor?: boolean;
  hour?: WorldHour;
  mode?: 'customise' | 'compose';
  baseTemplateId?: string;
  signal?: AbortSignal;
  onProgress?: (p: StudioProgress) => void;
}

export interface CreateWorldHost {
  llm: StudioLlm;
  library: StudioLibrary;
}

export interface CreateWorldResult {
  world: WorldDef;
  recipe?: StudioWorldRecipe;
  quality: QualityReport;
  mode: 'customise' | 'compose' | 'library';
  reusedFromLibrary: boolean;
  usedFallback: boolean;
  issues: StudioIssue[];
  fixed: string[];
  calls: number;
  charsSent: number;
}

export async function createWorld(
  req: CreateWorldRequest,
  host: CreateWorldHost
): Promise<CreateWorldResult> {
  const description = sanitizeUserText(req.description, STUDIO_LIMITS.maxDescriptionChars);
  const placeKey = sanitizePlaceKey(req.placeKey);
  const issues: StudioIssue[] = [];
  const fixed: string[] = [];

  if (!description) {
    const fb = fallbackWorldFor('', req.indoor, placeKey);
    return {
      world: fb,
      quality: scoreWorld(fb),
      mode: 'library',
      reusedFromLibrary: false,
      usedFallback: true,
      issues: [{ stage: 'plan', message: 'Empty description provided; using fallback template.' }],
      fixed: [],
      calls: 0,
      charsSent: 0,
    };
  }

  // Library-first reuse by placeKey (0 LLM calls)
  if (placeKey) {
    const saved = await host.library.listWorlds();
    const existing = saved.find((w) => w.meta?.placeKey === placeKey);
    if (existing) {
      return {
        world: existing,
        quality: scoreWorld(existing),
        mode: 'library',
        reusedFromLibrary: true,
        usedFallback: false,
        issues: [],
        fixed: [],
        calls: 0,
        charsSent: 0,
      };
    }
  }

  let calls = 0;
  let charsSent = 0;
  const maxCalls = STUDIO_LIMITS.maxTotalCallsPerWorld;
  const maxChars = STUDIO_LIMITS.maxTotalCharsSentPerWorld;

  const emit = (stage: StudioProgress['stage'], message: string, attempt: number, chars = 0) => {
    req.onProgress?.({ stage, message, attempt, chars, totalCalls: calls, totalCharsSent: charsSent });
  };

  const callLlm = async (
    stage: StudioProgress['stage'],
    prompt: { system: string; user: string },
    maxTokens: number,
    attempt: number
  ): Promise<string | null> => {
    if (req.signal?.aborted) {
      const abortErr = new Error('Cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const cost = prompt.system.length + prompt.user.length;
    if (calls >= maxCalls || charsSent + cost > maxChars) {
      issues.push({ stage, message: 'Reached studio call/character budget.' });
      return null;
    }
    calls += 1;
    charsSent += cost;
    emit(stage, `${stage} (call ${calls}/${maxCalls})...`, attempt, 0);

    try {
      const raw = await host.llm.complete({
        system: prompt.system,
        user: prompt.user,
        maxTokens,
        temperature: stage === 'plan' ? 0.2 : 0.4,
        signal: req.signal,
        onChars: (c) => emit(stage, `${stage}...`, attempt, c),
      });
      return raw;
    } catch (err) {
      if (isAbortError(err) || isFatalAuthOrCreditError(err)) {
        throw err;
      }
      issues.push({
        stage,
        message: err instanceof Error ? err.message.slice(0, 160) : 'LLM call failed.',
      });
      return null;
    }
  };

  // ---- STAGE 1: PLAN ----
  let plan: WorldPlan = deterministicPlanFromText(description, {
    mode: req.mode,
    baseTemplateId: req.baseTemplateId,
    indoor: req.indoor,
    hour: req.hour,
  });

  if (!req.baseTemplateId || !req.mode) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const pPrompt = buildPlanPrompt({
        description,
        hintIndoor: req.indoor,
        preferredHour: req.hour,
      });
      const rawPlan = await callLlm('plan', pPrompt, STUDIO_LIMITS.tokens.plan, attempt);
      if (!rawPlan) break;
      const ext = extractJson(rawPlan);
      if (!ext.ok) {
        issues.push({ stage: 'plan', message: ext.error });
        continue;
      }
      const parsed = PlanResponseSchema.safeParse(ext.value);
      if (!parsed.success) {
        issues.push({ stage: 'plan', message: 'Invalid plan JSON shape.' });
        continue;
      }
      const d = parsed.data;
      const validBase = d.base && getTemplate(d.base) ? d.base : plan.base;
      const mode = req.mode ?? d.mode ?? (validBase ? 'customise' : 'compose');
      const finalBase = mode === 'customise' ? (req.baseTemplateId ?? validBase) : undefined;
      const pal = d.palette && getPalette(d.palette) ? d.palette : plan.palette;
      const gens = (d.generators ?? []).filter((g) => Boolean(getGenerator(g))).slice(0, 8);
      plan = {
        mode: finalBase ? mode : 'compose',
        base: finalBase,
        palette: PALETTE_IDS.includes(pal as (typeof PALETTE_IDS)[number]) ? pal : plan.palette,
        lightingBase: d.lighting?.base ?? plan.lightingBase,
        weather: d.lighting?.weather ?? plan.weather,
        hours: d.hours && d.hours.length > 0 ? d.hours.slice(0, 3) : plan.hours,
        generators: gens.length >= 2 ? gens : plan.generators,
      };
      break;
    }
  } else {
    plan.mode = req.mode;
    plan.base = req.baseTemplateId;
  }

  const baseWorld = plan.mode === 'customise' && plan.base ? getTemplate(plan.base) : undefined;
  if (plan.mode === 'customise' && !baseWorld) {
    plan.mode = 'compose';
    plan.base = undefined;
  }

  // ---- STAGE 2: COMPOSE ----
  let bestValid: { world: WorldDef; recipe: StudioWorldRecipe; quality: QualityReport; fixed: string[] } | null = null;
  let lastRaw = '';
  let lastErrors: string[] = [];

  const composePrompt = buildComposePrompt({
    description,
    mode: plan.mode,
    baseWorld,
    paletteId: plan.palette,
    lightingBase: plan.lightingBase,
    weather: plan.weather,
    hours: plan.hours,
    chosenGenerators: plan.generators,
  });

  const composeRaw = await callLlm('compose', composePrompt, STUDIO_LIMITS.tokens.compose, 1);
  if (composeRaw) {
    lastRaw = composeRaw;
    emit('validate', 'Validating recipe...', 1);
    const ext = extractRecipeJson(composeRaw);
    if (!ext.ok) {
      lastErrors = [ext.error];
      issues.push({ stage: 'zod', message: ext.error });
    } else {
      const built = recipeToWorld(ext.data, {
        placeKey,
        createdBy: 'ai',
        overrideBaseTemplate: plan.mode === 'customise' ? plan.base : undefined,
      });
      if (built.ok && built.world && built.recipe && built.quality) {
        bestValid = {
          world: built.world,
          recipe: built.recipe,
          quality: built.quality,
          fixed: built.fixed,
        };
        if (built.quality.score < STUDIO_LIMITS.minAcceptScore) {
          const tipList = built.quality.issues.slice(0, 4).map((i) => i.message);
          lastErrors = [
            `Quality score too low (${built.quality.score}/100). Improve: ${tipList.join('; ')}`,
          ];
          issues.push({ stage: 'quality', message: lastErrors[0] });
        }
      } else {
        lastErrors = built.issues.map((i) => `${i.path}: ${i.message}`);
        issues.push(...built.issues.slice(0, 6).map((i) => ({ stage: 'check' as const, message: `${i.path}: ${i.message}` })));
      }
    }
  }

  // ---- STAGE 3: REPAIR LOOP ----
  let repairRound = 0;
  while (
    repairRound < STUDIO_LIMITS.maxRepairRounds &&
    calls < maxCalls &&
    (!bestValid || bestValid.quality.score < STUDIO_LIMITS.minAcceptScore) &&
    lastRaw.length > 0
  ) {
    repairRound += 1;
    const repPrompt = buildRepairPrompt({
      description,
      previousRaw: lastRaw,
      issues: lastErrors.length > 0 ? lastErrors : ['Fix schema/check errors and keep valid generator params.'],
      chosenGenerators: plan.generators,
    });
    const repRaw = await callLlm('repair', repPrompt, STUDIO_LIMITS.tokens.repair, repairRound);
    if (!repRaw) break;
    lastRaw = repRaw;
    emit('validate', `Validating repair #${repairRound}...`, repairRound);

    const ext = extractRecipeJson(repRaw);
    if (!ext.ok) {
      lastErrors = [ext.error];
      issues.push({ stage: 'zod', message: ext.error });
      continue;
    }
    const built = recipeToWorld(ext.data, {
      placeKey,
      createdBy: 'ai',
      overrideBaseTemplate: plan.mode === 'customise' ? plan.base : undefined,
    });
    if (built.ok && built.world && built.recipe && built.quality) {
      if (!bestValid || built.quality.score > bestValid.quality.score) {
        bestValid = {
          world: built.world,
          recipe: built.recipe,
          quality: built.quality,
          fixed: built.fixed,
        };
      }
      if (built.quality.score >= STUDIO_LIMITS.minAcceptScore) {
        lastErrors = [];
        break;
      }
      const tipList = built.quality.issues.slice(0, 4).map((i) => i.message);
      lastErrors = [
        `Quality score ${built.quality.score}/100 still below ${STUDIO_LIMITS.minAcceptScore}. Tips: ${tipList.join('; ')}`,
      ];
    } else {
      lastErrors = built.issues.map((i) => `${i.path}: ${i.message}`);
      issues.push(...built.issues.slice(0, 4).map((i) => ({ stage: 'check' as const, message: `${i.path}: ${i.message}` })));
    }
  }

  // ---- STAGE 4: OPTIONAL IMPROVE PASS ----
  if (
    bestValid &&
    bestValid.quality.score < STUDIO_LIMITS.improveTargetScore &&
    calls < maxCalls &&
    STUDIO_LIMITS.maxImproveRounds > 0
  ) {
    const weakParts = Object.entries(bestValid.quality.parts)
      .filter(([, v]) => v < 75)
      .map(([k]) => k);
    const impPrompt = buildImprovePrompt({
      description,
      recipe: bestValid.recipe,
      score: bestValid.quality.score,
      weakParts,
      tips: bestValid.quality.issues.map((i) => i.message),
    });
    const impRaw = await callLlm('improve', impPrompt, STUDIO_LIMITS.tokens.improve, 1);
    if (impRaw) {
      const ext = extractRecipeJson(impRaw);
      if (ext.ok) {
        const built = recipeToWorld(ext.data, {
          placeKey,
          createdBy: 'ai',
          overrideBaseTemplate: plan.mode === 'customise' ? plan.base : undefined,
        });
        if (built.ok && built.world && built.recipe && built.quality) {
          if (built.quality.score > bestValid.quality.score) {
            bestValid = {
              world: built.world,
              recipe: built.recipe,
              quality: built.quality,
              fixed: [...built.fixed, `Improved score ${bestValid.quality.score} -> ${built.quality.score}.`],
            };
          } else {
            fixed.push('Kept earlier recipe because improve pass did not raise the score.');
          }
        }
      }
    }
  }

  if (bestValid) {
    emit('done', `Ready (score ${bestValid.quality.score}/100)`, calls);
    return {
      world: bestValid.world,
      recipe: bestValid.recipe,
      quality: bestValid.quality,
      mode: bestValid.recipe.mode,
      reusedFromLibrary: false,
      usedFallback: false,
      issues,
      fixed: [...bestValid.fixed, ...fixed],
      calls,
      charsSent,
    };
  }

  // ---- FALLBACK ----
  const fb = fallbackWorldFor(description, req.indoor, placeKey);
  emit('fallback', 'Using closest built-in world fallback.', calls);
  return {
    world: fb,
    quality: scoreWorld(fb),
    mode: 'library',
    reusedFromLibrary: false,
    usedFallback: true,
    issues: issues.length > 0 ? issues : [{ stage: 'fallback', message: 'Could not produce a valid recipe.' }],
    fixed: ['Fell back to closest built-in world template.'],
    calls,
    charsSent,
  };
}
