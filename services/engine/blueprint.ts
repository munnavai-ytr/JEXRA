import { InputAnalysis } from '@/lib/engine/analysis';
import { buildSmartFallbackShotsForBeats } from '@/lib/engine/fallback';
import { LOOK_IDS, LookId, resolveLook } from '@/lib/engine/looks';
import { salvageBlueprintEnvelope, salvagePlanEnvelope } from '@/lib/engine/salvage';
import { normalizeSceneKind } from '@/lib/engine/sceneKinds';
import { ensureTreeHasVisual, FlatShotSlots, slotsToTree } from '@/lib/engine/slots';
import {
  BlueprintDocument,
  BlueprintShot,
  SceneKind,
  SceneTreeNode,
} from '@/lib/engine/types';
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

const COMPACT_CHEAT_SHEET = `You are JEXRA Studio Director. Output valid JSON ONLY — no prose, no markdown fences.
Envelope: {"t":"Title","lang":"en|bn|hi|ar","look":"midnight|paper|fresh|bold|ocean|sunset","shots":[...]}
Return FLAT SLOTS per shot (NOT pixel coordinates, NOT nested trees except ui-demo/custom):
- hook | title | statement | cta: {"k":"...","say":"narration","h":"Headline <=8 words","sub":"short line","icon":"optional"}
- steps: {"k":"steps","say":"...","h":"Heading","items":[{"t":"Step","d":"Detail"}]}
- compare: {"k":"compare","say":"...","a":{"t":"Left","items":["..."]},"b":{"t":"Right","items":["..."]}}
- stat: {"k":"stat","say":"...","v":3,"pre":"","suf":"x","label":"More Clicks","h":"BADGE"}
- chart: {"k":"chart","say":"...","h":"Title","pts":[10,30,65,95],"end":"Now"} OR {"k":"chart","say":"...","h":"Title","items":[{"l":"A","v":40}]}
- timeline: {"k":"timeline","say":"...","h":"Title","items":[{"l":"Day 1","t":"Milestone"}]}
- flow: {"k":"flow","say":"...","h":"Title","nodes":["Step A","Step B","Step C"]}
- checklist: {"k":"checklist","say":"...","h":"Title","items":["Item 1","Item 2"]}
- quote: {"k":"quote","say":"...","h":"Quote text","by":"Author"}
- split | gallery: {"k":"...","say":"...","h":"Heading","items":["Point 1","Point 2"]}
- ui-demo: {"k":"ui-demo","say":"...","frame":"browser"|"phone","url":"app.studio","blocks":[{"c":"input"|"button"|"list"|"toggle"|"tabs"|"video-card"|"profile"|"notification"|"search-bar"|"progress-bar","id":"b1","l":"Label","sub":"Sub"}],"fx":[{"t":0.6,"to":"b1","act":"type"|"click"|"move","text":"..."},{"t":1.5,"focus":"b1","zoom":1.65}]}

Rules:
1) Shot 1 = "hook", last = "cta". Wrap key emphasis words in **asterisks**.
2) Keep lines <=9 words. Keep user's language and script wording faithfully.
3) Match visuals directly to meaning; vary kinds (never two identical kinds back-to-back); never use real brand logos.
4) How-to steps: 1 clear step per shot; use ui-demo when showing clicks/typing.

Examples:
{"k":"ui-demo","say":"Enter your channel name and click Create.","frame":"browser","url":"studio.creator.app","blocks":[{"c":"input","id":"in1","l":"Channel Name","sub":"Tech Daily"},{"c":"button","id":"btn1","l":"Create Channel"}],"fx":[{"t":0.5,"to":"in1","act":"type","text":"Tech Daily"},{"t":1.6,"to":"btn1","act":"click"},{"t":1.5,"focus":"btn1","zoom":1.6}]}
{"k":"stat","say":"Clear thumbnails lift click rate three times higher.","v":3,"suf":"x","label":"More Clicks","h":"GROWTH"}
{"k":"compare","say":"Clean frames beat cluttered thumbnails.","a":{"t":"Cluttered","items":["Tiny text","5 colors"]},"b":{"t":"Focused","items":["Bold face","3 words"]}}`;

const PLAN_SYSTEM_PROMPT = `Return ONLY valid JSON:
{"t":"Title","lang":"en|bn|hi|ar","look":"midnight|paper|fresh|bold|ocean|sunset","beats":[{"k":"hook|statement|steps|compare|stat|chart|timeline|flow|checklist|quote|split|gallery|title|cta|ui-demo","idea":"short beat idea"}]}
Shot 1 must be "hook", last shot "cta". Vary kinds naturally.`;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function normalizeLookId(raw: unknown): LookId {
  const clean = String(raw || '').trim().toLowerCase();
  if ((LOOK_IDS as readonly string[]).includes(clean)) return clean as LookId;
  return 'midnight';
}

function sanitizeTreeNode(raw: unknown): SceneTreeNode {
  if (!raw || typeof raw !== 'object') {
    return { n: 'title', p: { text: 'Key Idea', size: 'lg' } };
  }
  const o = raw as Record<string, unknown>;
  const n = typeof o.n === 'string' && o.n.trim() ? o.n.trim().toLowerCase() : 'text';
  const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : undefined;
  const p =
    o.p && typeof o.p === 'object' && !Array.isArray(o.p)
      ? (o.p as Record<string, unknown>)
      : undefined;
  const c = Array.isArray(o.c) ? o.c.slice(0, 8).map(sanitizeTreeNode) : undefined;
  return {
    n,
    ...(id ? { id } : {}),
    ...(p ? { p } : {}),
    ...(c && c.length > 0 ? { c } : {}),
  };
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
  fallbackText = 'Key Point',
  lookId: LookId = 'midnight',
  lang = 'en'
): BlueprintShot {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawKindStr = typeof o.k === 'string' ? o.k.trim().toLowerCase() : 'statement';
  const isExplicitCustomOrUi = rawKindStr === 'ui-demo' || rawKindStr === 'custom';
  const k = normalizeSceneKind(rawKindStr);
  const say = typeof o.say === 'string' && o.say.trim() ? o.say.trim() : fallbackText;
  const look = resolveLook(lookId);

  let tree: SceneTreeNode;
  let slots: Record<string, unknown> | undefined;

  if (o.tree && typeof o.tree === 'object' && (!hasFlatSlotFields(o) || isExplicitCustomOrUi)) {
    tree = ensureTreeHasVisual(sanitizeTreeNode(o.tree), k, say, lang);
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

  return {
    k,
    say,
    tree,
    ...(slots ? { slots } : {}),
    ...(fx && fx.length > 0 ? { fx } : {}),
    ...(needsArt && needsArt.length > 0 ? { needsArt } : {}),
  };
}

function buildRangePrompt(params: {
  title: string;
  analysis: InputAnalysis;
  shotCount: number;
  rangeNote: string;
  prevKinds?: SceneKind[];
  lookHint?: LookId;
}): string {
  const { analysis, shotCount, rangeNote, prevKinds, lookHint } = params;
  const scriptRule = analysis.isScript
    ? 'Keep exact script wording in "say".'
    : 'Turn this brief into crisp visual narration in "say".';
  const prevNote = prevKinds?.length ? `Do not start with: ${prevKinds.join(', ')}.` : '';
  const lookRule = lookHint ? `look="${lookHint}".` : 'Pick best look.';

  return `Create a ${analysis.language} video blueprint with EXACTLY ${shotCount} shots (${rangeNote}).
Title="${params.title || 'Auto'}". ${lookRule} ${scriptRule} ${prevNote}
${analysis.isHowTo ? 'How-to: 1 step per shot, use ui-demo for clicks/typing.' : ''}
${analysis.hasNumbers ? 'Include stat/chart shots for key numbers.' : ''}
Brief:
${analysis.sourceText.slice(0, 4500)}`;
}

async function runBlueprintShotsCall(params: {
  label: string;
  prompt: string;
  targetShots: number;
  fallbackTitle: string;
  fallbackLang: string;
  defaultLook: LookId;
  model?: string;
  signal?: AbortSignal;
  deadline: GlobalDeadline;
  report: ReportAccumulator;
  transport?: GeminiStreamTransport;
  onChunkShots?: (receivedCount: number) => void;
}): Promise<{
  t: string;
  lang: string;
  look: LookId;
  accent?: string;
  shots: BlueprintShot[];
  modelUsed: string;
}> {
  const maxTokens = clamp(params.targetShots * 150 + 600, 1000, 6000);
  const { res, startAbsMs } = await executeStreamTextCall({
    label: params.label,
    prompt: params.prompt,
    systemInstruction: COMPACT_CHEAT_SHEET,
    model: params.model,
    maxOutputTokens: maxTokens,
    temperature: 0.78,
    signal: params.signal,
    deadline: params.deadline,
    report: params.report,
    transport: params.transport,
    onChunk: (textSoFar) => {
      if (!params.onChunkShots) return;
      const matches = textSoFar.match(/"say"\s*:/g);
      params.onChunkShots(Math.min(params.targetShots, matches ? matches.length : 0));
    },
  });

  const salvaged = salvageBlueprintEnvelope(res.text);
  const look = normalizeLookId(salvaged.look || params.defaultLook);
  const lang = salvaged.lang?.trim() || params.fallbackLang;
  const docTitle = salvaged.t?.trim() || params.fallbackTitle || 'Untitled Video';
  const wasSalvaged = !salvaged.completeParse;

  params.report.recordCall(res, params.label, startAbsMs, wasSalvaged);

  if (salvaged.shots.length === 0) {
    throw new Error(`Model returned 0 usable shots (${res.finishReason}).`);
  }

  let shots = salvaged.shots.map((s) => sanitizeBlueprintShot(s, 'Key Point', look, lang));
  let modelUsed = res.modelUsed;

  // If truncated with fewer than target shots, request ONLY the missing range once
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
        systemInstruction: COMPACT_CHEAT_SHEET,
        model: params.model,
        maxOutputTokens: clamp(missingCount * 150 + 500, 900, 3200),
        temperature: 0.75,
        signal: params.signal,
        deadline: params.deadline,
        report: params.report,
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
        const extra = contSalvaged.shots.map((s) => sanitizeBlueprintShot(s, 'Key Point', look, lang));
        shots = [...shots, ...extra].slice(0, params.targetShots);
        modelUsed = cont.res.modelUsed || modelUsed;
      }
    } catch {
      // Keep the salvaged shots we already got without discarding progress
    }
  }

  return {
    t: docTitle,
    lang,
    look,
    accent: salvaged.accent,
    shots,
    modelUsed,
  };
}

interface PlannedBeat {
  k: string;
  idea: string;
}

export async function generateBlueprint(params: {
  title: string;
  analysis: InputAnalysis;
  model?: string;
  signal?: AbortSignal;
  report: ReportAccumulator;
  deadline?: GlobalDeadline;
  transport?: GeminiStreamTransport;
  onProgress?: (event: BlueprintProgressEvent) => void;
}): Promise<BlueprintGenerationResult> {
  const { analysis, report } = params;
  const deadline = params.deadline ?? GlobalDeadline.forTargetSeconds(analysis.targetSeconds);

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
      }),
      targetShots: analysis.shotCount,
      fallbackTitle: params.title,
      fallbackLang: analysis.language,
      defaultLook: 'midnight',
      model: params.model,
      signal: params.signal,
      deadline,
      report,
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
        shots: res.shots,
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

  const planTokens = clamp(analysis.shotCount * 35 + 300, 500, 2200);
  const planCall = await executeStreamTextCall({
    label: 'plan',
    prompt: `Plan a ${analysis.shotCount}-beat storyboard in "${analysis.language}" (${analysis.targetSeconds}s). Title hint: "${params.title || 'Auto'}".
${analysis.isScript ? 'Preserve the script arc faithfully.' : 'Turn this idea into hook, clear progression, proof, and CTA.'}
Brief:
${analysis.sourceText.slice(0, 4500)}`,
    systemInstruction: PLAN_SYSTEM_PROMPT,
    model: params.model,
    maxOutputTokens: planTokens,
    temperature: 0.65,
    signal: params.signal,
    deadline,
    report,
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

  const planTitle = salvagedPlan.t?.trim() || params.title || 'Untitled Video';
  const planLang = salvagedPlan.lang?.trim() || analysis.language;
  const planLook = normalizeLookId(salvagedPlan.look);
  let beats: PlannedBeat[] = salvagedPlan.beats
    .map((b, idx) => ({
      k: normalizeSceneKind(b.k || (idx === 0 ? 'hook' : 'statement')),
      idea: (b.idea || '').trim() || `Key point ${idx + 1}`,
    }))
    .slice(0, analysis.shotCount);

  if (beats.length === 0) {
    throw new BlueprintTotalFailureError('Plan returned zero beats.');
  }

  // Pad missing beats cleanly if plan was slightly truncated before reaching shotCount
  while (beats.length < Math.min(analysis.shotCount, beats.length + 4) && beats.length < analysis.shotCount) {
    const isLast = beats.length === analysis.shotCount - 1;
    beats.push({
      k: isLast ? 'cta' : 'statement',
      idea: isLast ? `Wrap up ${planTitle}` : `Key takeaway ${beats.length + 1} for ${planTitle}`,
    });
  }

  params.onProgress?.({
    phase: 'plan',
    fraction: 1,
    message: `Planned ${beats.length} beats`,
  });

  // Partition into sections of 6 beats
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

  const runOneSection = async (sec: (typeof sections)[number], attemptTag = '') => {
    const label = `sec-${sec.start}-${sec.end}${attemptTag}`;
    const assignedList = sec.beats
      .map((b, idx) => `${sec.start + idx}. [${b.k}] ${b.idea}`)
      .join('\n');
    const prompt = `Write shots ${sec.start}-${sec.end} of ${beats.length} for "${planTitle}" (lang="${planLang}", look="${planLook}").
Full beat map:
${beatOutlineSummary.slice(0, 1800)}

Write ONLY these ${sec.beats.length} shots in order:
${assignedList}
Brief context:
${analysis.sourceText.slice(0, 2200)}`;

    return runBlueprintShotsCall({
      label,
      prompt,
      targetShots: sec.beats.length,
      fallbackTitle: planTitle,
      fallbackLang: planLang,
      defaultLook: planLook,
      model: params.model,
      signal: params.signal,
      deadline,
      report,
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
        if (!(err instanceof DeadlineExceededError)) {
          failedSectionIndices.push(sec.index);
        } else {
          failedSectionIndices.push(sec.index);
        }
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

  // Fill ONLY still-missing beats with smart fallback while preserving all completed Gemini sections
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

  return {
    blueprint: {
      t: planTitle,
      lang: planLang,
      look: planLook,
      accent: salvagedPlan.accent,
      shots: sectionShots.flatMap((s) => s ?? []),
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
  transport?: GeminiStreamTransport;
}): Promise<{ shot: BlueprintShot; modelUsed: string }> {
  const { res, startAbsMs } = await executeStreamTextCall({
    label: 'regen-shot',
    prompt: `Regenerate ONE fresh shot for "${params.title}" in "${params.language}" (look="${params.look}").
Narration/idea: "${params.narration || params.title}".
${params.prevKind ? `Pick a different kind than "${params.prevKind}".` : ''}
Return ONLY JSON: {"shots":[{...}]}`,
    systemInstruction: COMPACT_CHEAT_SHEET,
    model: params.model,
    maxOutputTokens: 1200,
    temperature: 0.85,
    signal: params.signal,
    report: params.report,
    transport: params.transport,
  });

  const salvaged = salvageBlueprintEnvelope(res.text);
  params.report?.recordCall(res, 'regen-shot', startAbsMs, !salvaged.completeParse);
  if (salvaged.shots.length === 0) {
    throw new Error(`Regeneration returned zero shots (${res.finishReason})`);
  }

  return {
    shot: sanitizeBlueprintShot(
      salvaged.shots[0],
      params.narration || params.title,
      params.look,
      params.language
    ),
    modelUsed: res.modelUsed,
  };
}
