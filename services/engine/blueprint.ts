import { DetectedLanguage, detectLanguageByUnicode, InputAnalysis } from '@/lib/engine/analysis';
import { buildBrain } from '@/lib/engine/brain/modules';
import { ALLOWED_NODE_NAMES, CONTAINER_NODE_NAMES } from '@/lib/engine/components';
import { buildSmartFallbackShotsForBeats } from '@/lib/engine/fallback';
import { getLabels } from '@/lib/engine/labels';
import { getLastUsedLook, LOOK_IDS, LookId, pickNonRepeatingLook, resolveLook } from '@/lib/engine/looks';
import { salvageBlueprintEnvelope, salvagePlanEnvelope } from '@/lib/engine/salvage';
import { adaptShotKind, normalizeSceneKind } from '@/lib/engine/sceneKinds';
import { ensureTreeHasVisual, FlatShotSlots, slotsToTree } from '@/lib/engine/slots';
import {
  BlueprintBrief,
  BlueprintDocument,
  BlueprintShot,
  SceneKind,
  SceneTreeNode,
} from '@/lib/engine/types';
import {
  computeShotWordBudget,
  computeTotalWordBudget,
  getWpsForLanguage,
} from '@/lib/engine/wordBudget';
import { LlmProvider } from '@/lib/llm/provider';
import {
  DeadlineExceededError,
  executeStreamTextCall,
  GeminiStreamTransport,
  GlobalDeadline,
  ReportAccumulator,
} from './reliableGemini';

export class BlueprintTotalFailureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlueprintTotalFailureError';
  }
}

export interface BlueprintProgressEvent {
  phase: 'plan' | 'sections';
  fraction: number; // 0..1 within phase
  message: string;
  estimatedRemainingSec?: number;
}

export interface BlueprintGenerationResult {
  blueprint: BlueprintDocument;
  modelUsed: string;
  partialFallbackCount: number;
  partialFallbackReason?: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function normalizeLookId(raw: unknown, contextHint = ''): LookId {
  return pickNonRepeatingLook(typeof raw === 'string' ? raw : '', contextHint);
}

export function sanitizeFreeTree(
  raw: unknown,
  warnings: string[] = [],
  depth = 1
): SceneTreeNode | null {
  if (!raw || typeof raw !== 'object' || depth > 4) {
    if (depth > 4) {
      warnings.push('Clamped free shot tree depth to 4.');
    }
    return null;
  }

  const o = raw as Record<string, unknown>;
  const rawName = typeof o.n === 'string' ? o.n.trim().toLowerCase() : '';
  if (!rawName || !ALLOWED_NODE_NAMES.has(rawName)) {
    warnings.push(`Dropped unknown component "${rawName || 'empty'}" from free shot.`);
    return null;
  }

  const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : undefined;
  const p =
    o.p && typeof o.p === 'object' && !Array.isArray(o.p)
      ? ({ ...o.p } as Record<string, unknown>)
      : undefined;

  let children: SceneTreeNode[] | undefined;
  if (Array.isArray(o.c)) {
    if (o.c.length > 6) {
      warnings.push(`Clamped "${rawName}" children from ${o.c.length} to 6.`);
    }
    const sanitizedChildren: SceneTreeNode[] = [];
    for (const child of o.c.slice(0, 6)) {
      const cleaned = sanitizeFreeTree(child, warnings, depth + 1);
      if (cleaned) sanitizedChildren.push(cleaned);
    }
    if (sanitizedChildren.length > 0) {
      children = sanitizedChildren;
    }
  }

  // Drop empty container if it has no valid children
  if (CONTAINER_NODE_NAMES.has(rawName) && rawName !== 'spacer' && (!children || children.length === 0)) {
    warnings.push(`Dropped empty container "${rawName}" from free shot.`);
    return null;
  }

  return {
    n: rawName,
    ...(id ? { id } : {}),
    ...(p ? { p } : {}),
    ...(children ? { c: children } : {}),
  };
}

function sanitizeTreeNode(
  raw: unknown,
  fallbackText: string,
  warnings: string[] = [],
  lang = 'en'
): SceneTreeNode {
  const L = getLabels(lang);
  const cleaned = sanitizeFreeTree(raw, warnings, 1);
  if (cleaned) return cleaned;
  return { n: 'title', p: { text: fallbackText || L.keyIdea, size: 'lg' } };
}

export function inferSceneKindFromTree(node: SceneTreeNode | undefined): SceneKind {
  const names = new Set<string>();
  const walk = (n: SceneTreeNode | undefined) => {
    if (!n) return;
    names.add((n.n || '').toLowerCase());
    if (Array.isArray(n.c)) n.c.forEach(walk);
  };
  walk(node);

  if (names.has('phone') || names.has('browser') || names.has('thumbnail-compare')) return 'ui-demo';
  if (names.has('compare')) return 'compare';
  if (names.has('bar-chart') || names.has('line-chart') || names.has('donut')) return 'chart';
  if (names.has('number') || names.has('stat-grid')) return 'stat';
  if (names.has('steps')) return 'steps';
  if (names.has('checklist')) return 'checklist';
  if (names.has('timeline')) return 'timeline';
  if (names.has('flow')) return 'flow';
  if (names.has('quote')) return 'quote';
  if (names.has('split')) return 'split';
  if (names.has('grid')) return 'gallery';
  return 'statement';
}

function hasFlatSlotFields(o: Record<string, unknown>): boolean {
  return (
    o.h !== undefined ||
    o.sub !== undefined ||
    o.by !== undefined ||
    o.v !== undefined ||
    o.label !== undefined ||
    o.pts !== undefined ||
    o.nodes !== undefined ||
    o.items !== undefined ||
    o.a !== undefined ||
    o.b !== undefined ||
    o.blocks !== undefined ||
    o.frame !== undefined
  );
}

function extractFlatSlots(o: Record<string, unknown>): FlatShotSlots {
  const slotsObj =
    o.slots && typeof o.slots === 'object' && !Array.isArray(o.slots)
      ? (o.slots as Record<string, unknown>)
      : o;
  return {
    h: typeof slotsObj.h === 'string' ? slotsObj.h : undefined,
    sub: typeof slotsObj.sub === 'string' ? slotsObj.sub : undefined,
    by: typeof slotsObj.by === 'string' ? slotsObj.by : undefined,
    v: slotsObj.v !== undefined ? Number(slotsObj.v) : undefined,
    pre: typeof slotsObj.pre === 'string' ? slotsObj.pre : undefined,
    suf: typeof slotsObj.suf === 'string' ? slotsObj.suf : undefined,
    label: typeof slotsObj.label === 'string' ? slotsObj.label : undefined,
    end: typeof slotsObj.end === 'string' ? slotsObj.end : undefined,
    pts: Array.isArray(slotsObj.pts) ? slotsObj.pts.map(Number) : undefined,
    nodes: Array.isArray(slotsObj.nodes) ? slotsObj.nodes.map(String) : undefined,
    items: Array.isArray(slotsObj.items)
      ? (slotsObj.items as FlatShotSlots['items'])
      : undefined,
    a:
      slotsObj.a && typeof slotsObj.a === 'object'
        ? (slotsObj.a as FlatShotSlots['a'])
        : undefined,
    b:
      slotsObj.b && typeof slotsObj.b === 'object'
        ? (slotsObj.b as FlatShotSlots['b'])
        : undefined,
    frame: slotsObj.frame === 'phone' ? 'phone' : slotsObj.frame === 'browser' ? 'browser' : undefined,
    url: typeof slotsObj.url === 'string' ? slotsObj.url : undefined,
    blocks: Array.isArray(slotsObj.blocks)
      ? (slotsObj.blocks as FlatShotSlots['blocks'])
      : undefined,
    icon: typeof slotsObj.icon === 'string' ? slotsObj.icon : undefined,
  };
}

export function sanitizeBlueprintShot(
  raw: unknown,
  fallbackText?: string,
  lookId: LookId = 'midnight',
  lang = 'en',
  warnings: string[] = []
): BlueprintShot {
  const L = getLabels(lang);
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawKindStr = typeof o.k === 'string' ? o.k.trim().toLowerCase() : 'statement';
  const isFreeShot = rawKindStr === 'free';
  const isExplicitCustomOrUi = rawKindStr === 'ui-demo' || rawKindStr === 'custom' || isFreeShot;
  const safeFallback = fallbackText?.trim() || L.keyPoint;
  const say = typeof o.say === 'string' && o.say.trim() ? o.say.trim() : safeFallback;
  const look = resolveLook(lookId);

  let k: SceneKind = isFreeShot ? 'statement' : normalizeSceneKind(rawKindStr);
  let tree: SceneTreeNode;
  let slots: Record<string, unknown> | undefined;

  if (o.tree && typeof o.tree === 'object' && (!hasFlatSlotFields(o) || isExplicitCustomOrUi)) {
    const cleanedTree = sanitizeTreeNode(o.tree, say, warnings, lang);
    if (isFreeShot) {
      k = inferSceneKindFromTree(cleanedTree);
    }
    tree = ensureTreeHasVisual(cleanedTree, k, say, lang);
  } else {
    const flat = extractFlatSlots(o);
    slots = flat as Record<string, unknown>;
    tree = ensureTreeHasVisual(slotsToTree(k, flat, look, lang, say), k, say, lang);
  }

  const fx = Array.isArray(o.fx)
    ? o.fx.filter(
        (x): x is NonNullable<BlueprintShot['fx']>[number] => Boolean(x && typeof x === 'object')
      )
    : undefined;

  const needsArt = Array.isArray(o.needsArt)
    ? o.needsArt
        .filter((x): x is { id: string; brief: string } => {
          const item = x as Record<string, unknown>;
          return Boolean(item && typeof item.id === 'string' && typeof item.brief === 'string');
        })
        .slice(0, 2)
    : undefined;

  const fi =
    typeof o.fi === 'number' && Number.isFinite(o.fi) ? Math.max(0, Math.floor(o.fi)) : undefined;

  return {
    k,
    say,
    tree,
    ...(fi !== undefined ? { fi } : {}),
    ...(isFreeShot ? { isFree: true } : {}),
    ...(slots ? { slots } : {}),
    ...(fx && fx.length > 0 ? { fx } : {}),
    ...(needsArt && needsArt.length > 0 ? { needsArt } : {}),
  };
}

export function enforceFreeShotCap(
  shots: BlueprintShot[],
  warnings: string[] = [],
  lang = 'en'
): { shots: BlueprintShot[]; freeCount: number } {
  if (shots.length === 0) return { shots, freeCount: 0 };
  const maxFree = Math.floor(shots.length * 0.35);
  let keptFree = 0;
  let converted = 0;

  const result = shots.map((shot) => {
    if (!shot.isFree) return shot;
    if (keptFree < maxFree) {
      keptFree += 1;
      return shot;
    }
    converted += 1;
    const adapted = adaptShotKind(shot, shot.k, lang);
    return {
      ...adapted,
      isFree: false,
    };
  });

  if (converted > 0) {
    warnings.push(
      `Converted ${converted} surplus free shot(s) to structured kinds (cap <=35%: ${keptFree}/${shots.length}).`
    );
  }

  return { shots: result, freeCount: keptFree };
}

function buildWordBudgetInstruction(analysis: InputAnalysis, shotCount: number): string {
  const totalWords = computeTotalWordBudget(analysis.targetSeconds, analysis.language);
  const perShot = computeShotWordBudget('statement', 1, Math.max(shotCount, analysis.shotCount), analysis.targetSeconds, analysis.language);
  return `WORD BUDGET: keep total on-screen primary words <= ${totalWords} (~${perShot} words/shot; hook <= 9, cta <= 10, ui-demo <= 12). Compare: max 2 points/side. Checklist/steps: max 3 short items.`;
}

function buildRangePrompt(params: {
  title: string;
  analysis: InputAnalysis;
  shotCount: number;
  rangeNote: string;
  prevKinds?: SceneKind[];
  lookHint?: LookId;
  skillDirectionNotes?: string;
}): string {
  const { analysis, shotCount, rangeNote, prevKinds, lookHint, skillDirectionNotes } = params;
  const scriptRule = analysis.isScript
    ? 'SCRIPT MODE (STRICT PRESERVATION): Cover the full script in exact sequence without omitting, rewriting, summarizing away, reordering, or translating lines. Extract visual facts/numbers/names into "brief" first, show ONE crisp visual fact/diagram/stat per shot on screen (no paragraph text walls), and preserve the script spoken sentences in "say".'
    : 'DESCRIBE MODE (IDEA-TO-VIDEO): Turn this idea into a cohesive motion-graphics story (hook -> progression -> proof/insight -> closing action), extract core facts into "brief" first, and write crisp spoken narration in "say" in the target language without inventing unsupported factual claims.';
  const prevNote = prevKinds?.length ? `Do not start with: ${prevKinds.join(', ')}.` : '';
  const lastLook = getLastUsedLook();
  const lookRule = lookHint
    ? `look="${lookHint}".`
    : lastLook
      ? `Pick the best look matching topic mood (avoid repeating "${lastLook}" unless topic strongly fits it).`
      : 'Pick the best look matching the topic mood (mix bright/editorial/bold looks, not always dark).';
  const dirBlock = skillDirectionNotes ? `\n${skillDirectionNotes}\n` : '';

  return `Create a ${analysis.language} blueprint with EXACTLY ${shotCount} shots (${rangeNote}) for ${analysis.targetSeconds}s total duration.
Title="${params.title || 'Auto'}". ${lookRule} ${scriptRule} ${prevNote}
${buildWordBudgetInstruction(analysis, shotCount)}
${analysis.isHowTo ? 'One clear step per shot; use ui-demo for software actions.' : ''}
${analysis.hasNumbers ? 'Include stat or chart shots for key numbers.' : ''}${dirBlock}
USER BRIEF:
${analysis.sourceText.slice(0, 12000)}`;
}

async function runBlueprintShotsCall(params: {
  label: string;
  prompt: string;
  systemInstruction: string;
  targetShots: number;
  fallbackTitle: string;
  fallbackLang: string;
  defaultLook: LookId;
  model?: string;
  signal?: AbortSignal;
  deadline: GlobalDeadline;
  report: ReportAccumulator;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  onChunkShots?: (receivedCount: number) => void;
}): Promise<{
  t: string;
  lang: string;
  look: LookId;
  accent?: string;
  brief?: BlueprintBrief;
  shots: BlueprintShot[];
  modelUsed: string;
}> {
  const maxTokens = clamp(params.targetShots * 165 + 800, 1100, 6200);
  const { res, startAbsMs } = await executeStreamTextCall({
    label: params.label,
    prompt: params.prompt,
    systemInstruction: params.systemInstruction,
    model: params.model,
    maxOutputTokens: maxTokens,
    temperature: 0.78,
    signal: params.signal,
    deadline: params.deadline,
    report: params.report,
    provider: params.provider,
    transport: params.transport,
    onChunk: (textSoFar) => {
      if (!params.onChunkShots) return;
      const matches = textSoFar.match(/"say"\s*:/g);
      params.onChunkShots(Math.min(params.targetShots, matches ? matches.length : 0));
    },
  });

  const salvaged = salvageBlueprintEnvelope(res.text);
  const resolvedCandidate =
    salvaged.look && (LOOK_IDS as readonly string[]).includes(salvaged.look.trim().toLowerCase())
      ? salvaged.look
      : params.defaultLook;
  const look = normalizeLookId(resolvedCandidate, `${params.fallbackTitle} ${params.prompt}`);
  const lang = salvaged.lang?.trim() || params.fallbackLang;
  const L = getLabels(lang);
  const docTitle = salvaged.t?.trim() || params.fallbackTitle || L.untitledVideo;
  const wasSalvaged = !salvaged.completeParse;

  params.report.recordCall(res, params.label, startAbsMs, wasSalvaged);

  if (salvaged.shots.length === 0) {
    throw new Error(`Model returned 0 usable shots (${res.finishReason}).`);
  }

  const warnings: string[] = [];
  let shots = salvaged.shots.map((s) =>
    sanitizeBlueprintShot(s, L.keyPoint, look, lang, warnings)
  );
  let modelUsed = res.modelUsed;

  // Request ONLY the missing shots once if truncated
  if (
    shots.length < params.targetShots &&
    !params.deadline.isExpired(3000) &&
    (res.finishReason === 'MAX_TOKENS' || wasSalvaged)
  ) {
    const missingCount = params.targetShots - shots.length;
    const prevSays = shots.map((s, i) => `${i + 1}. ${s.say}`).join('\n');
    const contPrompt = `Return ONLY the remaining ${missingCount} shots (shots ${shots.length + 1}..${params.targetShots}) as {"shots":[...]} for "${docTitle}" in "${lang}" (look="${look}").
Already written (do NOT repeat):
${prevSays.slice(0, 1400)}`;
    try {
      const cont = await executeStreamTextCall({
        label: `${params.label}-cont`,
        prompt: contPrompt,
        systemInstruction: params.systemInstruction,
        model: params.model,
        maxOutputTokens: clamp(missingCount * 160 + 500, 900, 3200),
        temperature: 0.75,
        signal: params.signal,
        deadline: params.deadline,
        report: params.report,
        provider: params.provider,
        transport: params.transport,
      });
      const contSalvaged = salvageBlueprintEnvelope(cont.res.text);
      params.report.recordCall(
        cont.res,
        `${params.label}-cont`,
        cont.startAbsMs,
        !contSalvaged.completeParse
      );
      if (contSalvaged.shots.length > 0) {
        const extra = contSalvaged.shots.map((s) =>
          sanitizeBlueprintShot(s, L.keyPoint, look, lang, warnings)
        );
        shots = [...shots, ...extra].slice(0, params.targetShots);
        modelUsed = cont.res.modelUsed || modelUsed;
      }
    } catch {
      // Keep salvaged shots
    }
  }

  for (const w of warnings) {
    params.report.addWarning(w);
  }

  return {
    t: docTitle,
    lang,
    look,
    accent: salvaged.accent,
    brief: salvaged.brief,
    shots,
    modelUsed,
  };
}

interface PlannedBeat {
  k: string;
  idea: string;
  fi?: number;
}

export async function generateBlueprint(params: {
  title: string;
  analysis: InputAnalysis;
  model?: string;
  skillDirectionNotes?: string;
  skillLookHint?: LookId;
  signal?: AbortSignal;
  report: ReportAccumulator;
  deadline?: GlobalDeadline;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  onProgress?: (event: BlueprintProgressEvent) => void;
}): Promise<BlueprintGenerationResult> {
  const { analysis, report, skillDirectionNotes, skillLookHint } = params;
  const deadline = params.deadline ?? GlobalDeadline.forTargetSeconds(analysis.targetSeconds);

  const planBrain = buildBrain(analysis, { mode: 'plan' });
  const shotsBrain = buildBrain(analysis, { mode: 'shots' });

  const finalizeFreeCap = (shots: BlueprintShot[], lang: string): BlueprintShot[] => {
    const capWarnings: string[] = [];
    const capped = enforceFreeShotCap(shots, capWarnings, lang);
    report.freeShotsCount = capped.freeCount;
    for (const w of capWarnings) {
      report.addWarning(w);
    }
    return capped.shots;
  };

  // Fast single-call path for <= 8 shots
  if (analysis.shotCount <= 8) {
    params.onProgress?.({
      phase: 'sections',
      fraction: 0.08,
      message: `Writing ${analysis.shotCount} storyboard shots...`,
    });

    const res = await runBlueprintShotsCall({
      label: 'shots-1',
      prompt: buildRangePrompt({
        title: params.title,
        analysis,
        shotCount: analysis.shotCount,
        rangeNote: `all ${analysis.shotCount} shots`,
        lookHint: skillLookHint,
        skillDirectionNotes,
      }),
      systemInstruction: shotsBrain.systemInstruction,
      targetShots: analysis.shotCount,
      fallbackTitle: params.title,
      fallbackLang: analysis.language,
      defaultLook:
        skillLookHint || pickNonRepeatingLook(undefined, analysis.sourceText),
      model: params.model,
      signal: params.signal,
      deadline,
      report,
      provider: params.provider,
      transport: params.transport,
      onChunkShots: (count) => {
        const frac = clamp(0.12 + (count / Math.max(1, analysis.shotCount)) * 0.84, 0.12, 0.96);
        params.onProgress?.({
          phase: 'sections',
          fraction: frac,
          message:
            count > 0
              ? `Streaming shots (${count}/${analysis.shotCount})...`
              : `Writing ${analysis.shotCount} storyboard shots...`,
        });
      },
    });

    params.onProgress?.({
      phase: 'sections',
      fraction: 1,
      message: 'Storyboard ready',
    });

    return {
      blueprint: {
        t: res.t,
        lang: res.lang,
        look: res.look,
        accent: res.accent,
        brief: res.brief,
        shots: finalizeFreeCap(res.shots, res.lang),
      },
      modelUsed: res.modelUsed,
      partialFallbackCount: 0,
    };
  }

  // > 8 shots: 1 small Plan call (0 -> 15%) -> sections of 6 beats, max 2 concurrent (15 -> 85%)
  params.onProgress?.({
    phase: 'plan',
    fraction: 0.25,
    message: `Planning ${analysis.shotCount}-beat storyboard...`,
  });

  const planTokens = clamp(analysis.shotCount * 42 + 480, 700, 2500);
  const planDirNote = skillDirectionNotes ? `\n${skillDirectionNotes}` : '';
  const planLookNote = skillLookHint ? ` Suggested look="${skillLookHint}".` : '';
  const planCall = await executeStreamTextCall({
    label: 'plan',
    prompt: `Plan a ${analysis.shotCount}-beat storyboard in "${analysis.language}" (${analysis.targetSeconds}s). Title hint: "${params.title || 'Auto'}".${planLookNote}
${analysis.isScript ? 'SCRIPT MODE: Extract compact "brief" (key facts with exact numbers/names, subjects, arc) FIRST, then plan beats covering every part of the script in exact original order without translating, shortening, reordering, or omitting lines.' : 'DESCRIBE MODE: Extract compact "brief" FIRST, then turn this idea into a gripping hook, clear progression, insight/proof, and CTA without inventing unsupported factual claims.'}${planDirNote}
USER BRIEF:
${analysis.sourceText.slice(0, 12000)}`,
    systemInstruction: planBrain.systemInstruction,
    model: params.model,
    maxOutputTokens: planTokens,
    temperature: 0.65,
    signal: params.signal,
    deadline,
    report,
    provider: params.provider,
    transport: params.transport,
    onChunk: (txt) => {
      const beatCount = (txt.match(/"idea"\s*:/g) ?? []).length;
      const frac = clamp(0.25 + (beatCount / Math.max(1, analysis.shotCount)) * 0.7, 0.25, 0.95);
      params.onProgress?.({
        phase: 'plan',
        fraction: frac,
        message: beatCount > 0 ? `Planned ${beatCount}/${analysis.shotCount} beats...` : 'Planning beats...',
      });
    },
  });

  const salvagedPlan = salvagePlanEnvelope(planCall.res.text);
  report.recordCall(planCall.res, 'plan', planCall.startAbsMs, !salvagedPlan.completeParse);

  const planLang = salvagedPlan.lang?.trim() || analysis.language;
  const planL = getLabels(planLang);
  const planTitle = salvagedPlan.t?.trim() || params.title || planL.untitledVideo;
  const planLook = normalizeLookId(
    salvagedPlan.look || skillLookHint,
    `${planTitle} ${analysis.sourceText}`
  );
  const planBrief: BlueprintBrief = salvagedPlan.brief ?? {
    topic: planTitle,
    audience: '',
    claim: '',
    facts: [],
    subjects: [],
    arc: '',
  };
  const beats: PlannedBeat[] = salvagedPlan.beats
    .map((b, idx) => ({
      k:
        typeof b.k === 'string' && b.k.trim().toLowerCase() === 'free'
          ? 'free'
          : normalizeSceneKind(b.k || (idx === 0 ? 'hook' : 'statement')),
      idea: (b.idea || '').trim() || `${planL.keyPoint} ${idx + 1}`,
      ...(b.fi !== undefined ? { fi: b.fi } : {}),
    }))
    .slice(0, analysis.shotCount);

  if (beats.length === 0) {
    throw new BlueprintTotalFailureError('Plan returned zero beats.');
  }

  while (beats.length < Math.min(analysis.shotCount, beats.length + 4) && beats.length < analysis.shotCount) {
    const isLast = beats.length === analysis.shotCount - 1;
    beats.push({
      k: isLast ? 'cta' : 'statement',
      idea: isLast ? `${planL.takeAction}: ${planTitle}` : `${planL.keyPoint} ${beats.length + 1}`,
    });
  }

  params.onProgress?.({
    phase: 'plan',
    fraction: 1,
    message: `Planned ${beats.length} beats`,
  });

  const SECTION_SIZE = 6;
  const sections: Array<{ index: number; start: number; end: number; beats: PlannedBeat[] }> = [];
  for (let i = 0; i < beats.length; i += SECTION_SIZE) {
    const slice = beats.slice(i, i + SECTION_SIZE);
    sections.push({
      index: sections.length,
      start: i + 1,
      end: i + slice.length,
      beats: slice,
    });
  }

  const sectionShots: Array<BlueprintShot[] | null> = new Array(sections.length).fill(null);
  const failedSectionIndices: number[] = [];
  let modelUsed = planCall.res.modelUsed;
  let lastSectionError = '';
  const beatOutlineSummary = beats.map((b, idx) => `${idx + 1}. [${b.k}] ${b.idea}`).join('\n');
  const compactBriefJson = JSON.stringify(planBrief);

  const runOneSection = async (sec: (typeof sections)[number], attemptTag = '') => {
    const label = `sec-${sec.start}-${sec.end}${attemptTag}`;
    const assignedList = sec.beats
      .map((b, idx) => `${sec.start + idx}. [${b.k}${b.fi !== undefined ? ` fi=${b.fi}` : ''}] ${b.idea}`)
      .join('\n');
    const secDirNote = skillDirectionNotes ? `\n${skillDirectionNotes}` : '';
    const prompt = `Write shots ${sec.start}-${sec.end} of ${beats.length} for "${planTitle}" (lang="${planLang}", look="${planLook}", total=${analysis.targetSeconds}s).
SHARED BRIEF: ${compactBriefJson}
${buildWordBudgetInstruction(analysis, beats.length)}${secDirNote}
Full beat map:
${beatOutlineSummary.slice(0, 1800)}

Write ONLY these ${sec.beats.length} shots in order (keep exact numbers/names from brief/context; ${analysis.isScript ? 'preserve script meaning and sequence cleanly without rewriting or omitting; ' : ''}short visuals on screen, full spoken line in "say"):
${assignedList}
USER BRIEF CONTEXT:
${analysis.sourceText.slice(0, analysis.isScript ? 12000 : 4500)}`;

    return runBlueprintShotsCall({
      label,
      prompt,
      systemInstruction: shotsBrain.systemInstruction,
      targetShots: sec.beats.length,
      fallbackTitle: planTitle,
      fallbackLang: planLang,
      defaultLook: planLook,
      model: params.model,
      signal: params.signal,
      deadline,
      report,
      provider: params.provider,
      transport: params.transport,
    });
  };

  let completedSections = 0;
  for (let i = 0; i < sections.length; i += 2) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (deadline.isExpired()) {
      for (let rem = i; rem < sections.length; rem++) {
        failedSectionIndices.push(rem);
      }
      lastSectionError = `Time budget (${Math.round(deadline.budgetMs / 1000)}s) reached before remaining sections.`;
      break;
    }

    const batch = sections.slice(i, i + 2);
    const remainingAfterBatch = Math.max(0, sections.length - (i + batch.length));

    params.onProgress?.({
      phase: 'sections',
      fraction: clamp(completedSections / sections.length, 0.02, 0.96),
      message: `Writing shots ${batch[0].start}-${batch[batch.length - 1].end} of ${beats.length}...`,
      estimatedRemainingSec: report.estimateRemainingSec(remainingAfterBatch + 1),
    });

    const settled = await Promise.allSettled(batch.map((sec) => runOneSection(sec)));
    for (let bIdx = 0; bIdx < settled.length; bIdx++) {
      const outcome = settled[bIdx];
      const sec = batch[bIdx];
      if (outcome.status === 'fulfilled') {
        sectionShots[sec.index] = outcome.value.shots;
        modelUsed = outcome.value.modelUsed || modelUsed;
        completedSections += 1;
      } else {
        const err = outcome.reason;
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        lastSectionError = err instanceof Error ? err.message : String(err);
        failedSectionIndices.push(sec.index);
      }
    }

    params.onProgress?.({
      phase: 'sections',
      fraction: clamp((i + batch.length) / sections.length, 0.05, 0.95),
      message: `Completed ${completedSections}/${sections.length} sections (${beats.length} shots)`,
      estimatedRemainingSec: report.estimateRemainingSec(sections.length - (i + batch.length)),
    });
  }

  // Retry ONLY failed sections once at the end if deadline allows
  const stillMissing: number[] = [];
  for (const secIdx of failedSectionIndices) {
    if (params.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (deadline.isExpired(3000)) {
      stillMissing.push(secIdx);
      continue;
    }
    const sec = sections[secIdx];
    params.onProgress?.({
      phase: 'sections',
      fraction: 0.92,
      message: `Retrying shots ${sec.start}-${sec.end} of ${beats.length}...`,
      estimatedRemainingSec: report.estimateRemainingSec(1),
    });
    try {
      const retryRes = await runOneSection(sec, '-retry');
      sectionShots[sec.index] = retryRes.shots;
      modelUsed = retryRes.modelUsed || modelUsed;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastSectionError = err instanceof Error ? err.message : String(err);
      stillMissing.push(sec.index);
    }
  }

  const totalGeminiShots = sectionShots.reduce((acc, arr) => acc + (arr ? arr.length : 0), 0);
  if (totalGeminiShots === 0) {
    throw new BlueprintTotalFailureError(
      lastSectionError || 'Gemini did not return any storyboard shots.'
    );
  }

  let partialFallbackCount = 0;
  for (const secIdx of stillMissing) {
    const sec = sections[secIdx];
    sectionShots[secIdx] = buildSmartFallbackShotsForBeats({
      beats: sec.beats,
      lookId: planLook,
      lang: planLang,
    });
    partialFallbackCount += sec.beats.length;
  }

  params.onProgress?.({
    phase: 'sections',
    fraction: 1,
    message: 'All storyboard sections ready',
  });

  const allShots = finalizeFreeCap(sectionShots.flatMap((s) => s ?? []), planLang);

  return {
    blueprint: {
      t: planTitle,
      lang: planLang,
      look: planLook,
      accent: salvagedPlan.accent,
      brief: planBrief,
      shots: allShots,
    },
    modelUsed,
    partialFallbackCount,
    partialFallbackReason: partialFallbackCount > 0 ? lastSectionError || 'Deadline reached' : undefined,
  };
}

export async function regenerateSingleShotBlueprint(params: {
  title: string;
  language: string;
  look: LookId;
  narration: string;
  prevKind?: string;
  model?: string;
  signal?: AbortSignal;
  report?: ReportAccumulator;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
}): Promise<{ shot: BlueprintShot; modelUsed: string }> {
  const rawLang = (params.language || '').trim().toLowerCase();
  const normalizedLang: DetectedLanguage =
    rawLang === 'bn' || rawLang === 'hi' || rawLang === 'ar' || rawLang === 'en'
      ? rawLang
      : detectLanguageByUnicode(params.narration || params.title || '');
  const synthAnalysis: InputAnalysis = {
    sourceText: params.narration || params.title,
    language: normalizedLang,
    isScript: false,
    narrationSeconds: 30,
    wordCount: (params.narration || params.title).split(/\s+/).length,
    targetSeconds: 30,
    shotCount: 6,
    wordsPerSecond: getWpsForLanguage(normalizedLang),
    hasNumbers: /\d/.test(params.narration || ''),
    isHowTo: /how|step|click|open|create|make/i.test(params.narration || ''),
  };
  const shotsBrain = buildBrain(synthAnalysis, { mode: 'shots' });

  const { res, startAbsMs } = await executeStreamTextCall({
    label: 'regen-shot',
    prompt: `Regenerate ONE fresh shot for "${params.title}" in "${params.language}" (look="${params.look}").
${params.prevKind ? `Pick a different kind than "${params.prevKind}".` : ''}
Return ONLY JSON: {"shots":[{...}]}
USER BEAT:
"${params.narration || params.title}"`,
    systemInstruction: shotsBrain.systemInstruction,
    model: params.model,
    maxOutputTokens: 1200,
    temperature: 0.85,
    signal: params.signal,
    report: params.report,
    provider: params.provider,
    transport: params.transport,
  });

  const salvaged = salvageBlueprintEnvelope(res.text);
  params.report?.recordCall(res, 'regen-shot', startAbsMs, !salvaged.completeParse);
  if (salvaged.shots.length === 0) {
    throw new Error(`Regeneration returned zero shots (${res.finishReason})`);
  }

  const warnings: string[] = [];
  const shot = sanitizeBlueprintShot(
    salvaged.shots[0],
    params.narration || params.title,
    params.look,
    params.language,
    warnings
  );
  for (const w of warnings) {
    params.report?.addWarning(w);
  }

  return {
    shot,
    modelUsed: res.modelUsed,
  };
}
