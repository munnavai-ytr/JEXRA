import { InputAnalysis } from '@/lib/engine/analysis';
import { LOOK_IDS, LookId } from '@/lib/engine/looks';
import { normalizeSceneKind } from '@/lib/engine/sceneKinds';
import {
  BlueprintDocument,
  BlueprintShot,
  SCENE_KINDS,
  SceneKind,
  SceneTreeNode,
} from '@/lib/engine/types';
import { callGeminiJsonWithRecovery, ReportAccumulator } from './reliableGemini';

const TREE_ITEM_OBJECT_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    label: { type: 'STRING' },
    text: { type: 'STRING' },
    desc: { type: 'STRING' },
    sub: { type: 'STRING' },
    value: { type: 'NUMBER' },
    suffix: { type: 'STRING' },
    icon: { type: 'STRING' },
    checked: { type: 'BOOLEAN' },
  },
};

const TREE_PROPS_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    text: { type: 'STRING' },
    title: { type: 'STRING' },
    label: { type: 'STRING' },
    subtitle: { type: 'STRING' },
    caption: { type: 'STRING' },
    author: { type: 'STRING' },
    size: { type: 'STRING' },
    align: { type: 'STRING' },
    gap: { type: 'NUMBER' },
    cols: { type: 'INTEGER' },
    name: { type: 'STRING' },
    icon: { type: 'STRING' },
    value: { type: 'NUMBER' },
    from: { type: 'NUMBER' },
    to: { type: 'NUMBER' },
    prefix: { type: 'STRING' },
    suffix: { type: 'STRING' },
    percent: { type: 'NUMBER' },
    endLabel: { type: 'STRING' },
    kind: { type: 'STRING' },
    shape: { type: 'STRING' },
    brief: { type: 'STRING' },
    meta: { type: 'STRING' },
    sub: { type: 'STRING' },
    handle: { type: 'STRING' },
    subscribers: { type: 'STRING' },
    button: { type: 'STRING' },
    placeholder: { type: 'STRING' },
    url: { type: 'STRING' },
    app: { type: 'STRING' },
    checked: { type: 'BOOLEAN' },
    active: { type: 'INTEGER' },
    accent: { type: 'BOOLEAN' },
    points: { type: 'ARRAY', items: { type: 'NUMBER' } },
    nodes: { type: 'ARRAY', items: { type: 'STRING' } },
    headers: { type: 'ARRAY', items: { type: 'STRING' } },
    tabs: { type: 'ARRAY', items: { type: 'STRING' } },
    rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } },
    items: { type: 'ARRAY', items: TREE_ITEM_OBJECT_SCHEMA },
    left: {
      type: 'OBJECT',
      properties: { title: { type: 'STRING' }, text: { type: 'STRING' } },
    },
    right: {
      type: 'OBJECT',
      properties: { title: { type: 'STRING' }, text: { type: 'STRING' } },
    },
  },
};

function buildTreeNodeSchema(depth: number): Record<string, unknown> {
  const props: Record<string, unknown> = {
    n: { type: 'STRING' },
    id: { type: 'STRING' },
    p: TREE_PROPS_SCHEMA,
  };
  if (depth > 0) {
    props.c = {
      type: 'ARRAY',
      items: buildTreeNodeSchema(depth - 1),
    };
  }
  return {
    type: 'OBJECT',
    required: ['n'],
    properties: props,
  };
}

export const BLUEPRINT_SHOT_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['k', 'say', 'tree'],
  properties: {
    k: { type: 'STRING', enum: [...SCENE_KINDS] },
    say: { type: 'STRING' },
    tree: buildTreeNodeSchema(4),
    fx: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          t: { type: 'NUMBER' },
          to: { type: 'STRING' },
          act: { type: 'STRING', enum: ['move', 'click', 'type'] },
          text: { type: 'STRING' },
          focus: { type: 'STRING' },
          zoom: { type: 'NUMBER' },
          kind: { type: 'STRING', enum: ['ring', 'underline', 'spotlight', 'pulse', 'shake'] },
        },
      },
    },
    needsArt: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'brief'],
        properties: {
          id: { type: 'STRING' },
          brief: { type: 'STRING' },
        },
      },
    },
  },
};

export const BLUEPRINT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['t', 'lang', 'look', 'shots'],
  properties: {
    t: { type: 'STRING' },
    lang: { type: 'STRING' },
    look: { type: 'STRING', enum: [...LOOK_IDS] },
    accent: { type: 'STRING' },
    shots: {
      type: 'ARRAY',
      items: BLUEPRINT_SHOT_SCHEMA,
    },
  },
};

const COMPACT_CHEAT_SHEET = `You are JEXRA Studio Director. Return ONLY JSON matching the schema. NEVER output pixel coordinates.
KINDS: hook,statement,steps,compare,stat,chart,timeline,flow,checklist,quote,split,gallery,title,cta,ui-demo
LOOKS: midnight,paper,fresh,bold,ocean,sunset (optional hex "accent")
CONTAINERS: stack{gap,align},row{gap},grid{cols,gap},split(2 kids),card{title,text,accent},frame,spacer,phone(kids),browser{url}(kids),window{title}(kids)
TEXT: title{text,size:xl|lg|md|sm},text{text},caption{text},badge{text},quote{text,author} (wrap key words in **asterisks** for accent highlight, <=9 words/line)
DATA: number{value,prefix,suffix,label},bar-chart{title,items:[{label,value,suffix}]},line-chart{title,points:[...],endLabel},donut{percent,label},progress{percent,label},table{headers:[...],rows:[[...]]}
STRUCTURE: checklist{items:[{text}]},steps{items:[{title,desc}]},compare{left:{title,text},right:{title,text}},timeline{items:[{label,title}]},flow{nodes:[...]},pill-list{items:[{label}]},stat-grid{items:[{value,label}]}
UI MOCK (brand-neutral): app-bar{title},list{items:[{title,sub}]},video-card{title,meta},thumbnail-compare{left:{title},right:{title}},profile{title,handle,button},button{label,kind},input{label,placeholder},toggle{label,checked},tabs{tabs:[...],active},search-bar{placeholder},notification{title,text},chat{items:[{text}]},form{title,label,button},progress-bar{label,percent},banner{title,subtitle},settings-panel{items:[{title,sub}]}
FX (optional on shot): fx:[{t,to:"nodeId",act:"move"|"click"|"type",text?},{t,focus:"nodeId",zoom:1.7}]
VISUAL/FX: icon{name},shape,blob,divider,grid-bg,highlight{kind:ring|underline|spotlight},pulse,shake,art{id,brief}
RULES:
1) Hook in shot 1 (k:"hook"), then problem, solution/steps (1 step per shot for how-to, use ui-demo with browser/phone+fx when showing clicks/typing), proof/stat, takeaway/CTA (k:"cta").
2) Visual Relevance: NEVER add random icons/charts. Every visual must directly fit the sentence. Never use real brand logos.
3) Mix kinds naturally; never repeat the same kind consecutively.
EXAMPLES:
Ex1 ui-demo: {"k":"ui-demo","say":"Tap Create Channel and name it clearly.","tree":{"n":"browser","p":{"url":"studio.creator.app"},"c":[{"n":"input","id":"name_in","p":{"label":"Channel Name"}},{"n":"button","id":"go_btn","p":{"label":"Create Channel"}}]},"fx":[{"t":0.6,"to":"name_in","act":"type","text":"Tech Daily"},{"t":1.8,"to":"go_btn","act":"click"},{"t":1.6,"focus":"go_btn","zoom":1.65}]}
Ex2 stat: {"k":"stat","say":"Strong thumbnails boost clicks by three times.","tree":{"n":"stack","c":[{"n":"badge","p":{"text":"GROWTH"}},{"n":"number","p":{"value":3,"suffix":"x","label":"More Clicks"}}]}}
Ex3 compare: {"k":"compare","say":"Clean thumbnails beat cluttered frames.","tree":{"n":"thumbnail-compare","p":{"left":{"title":"Busy & Tiny Text"},"right":{"title":"Bold Face + 3 Words"}}}}`;

function sanitizeTreeNode(raw: unknown): SceneTreeNode {
  if (!raw || typeof raw !== 'object') {
    return { n: 'title', p: { text: 'Key Idea', size: 'lg' } };
  }
  const o = raw as Record<string, unknown>;
  const n = typeof o.n === 'string' && o.n.trim() ? o.n.trim().toLowerCase() : 'text';
  const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : undefined;
  const p = o.p && typeof o.p === 'object' && !Array.isArray(o.p)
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

export function sanitizeBlueprintShot(raw: unknown, fallbackText = 'Key Point'): BlueprintShot {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const k = normalizeSceneKind(typeof o.k === 'string' ? o.k : 'statement');
  const say = typeof o.say === 'string' && o.say.trim() ? o.say.trim() : fallbackText;
  const tree = sanitizeTreeNode(o.tree);
  const fx = Array.isArray(o.fx)
    ? o.fx.filter((x): x is NonNullable<BlueprintShot['fx']>[number] => Boolean(x && typeof x === 'object'))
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
    ...(fx && fx.length > 0 ? { fx } : {}),
    ...(needsArt && needsArt.length > 0 ? { needsArt } : {}),
  };
}

function normalizeLookId(raw: unknown): LookId {
  const clean = String(raw || '').trim().toLowerCase();
  if ((LOOK_IDS as readonly string[]).includes(clean)) return clean as LookId;
  return 'midnight';
}

function validateBlueprintDoc(
  raw: unknown,
  fallbackTitle: string,
  fallbackLang: string
): BlueprintDocument {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawShots = Array.isArray(o.shots) ? o.shots : [];
  if (rawShots.length === 0) {
    throw new Error('Blueprint returned zero shots');
  }
  return {
    t: typeof o.t === 'string' && o.t.trim() ? o.t.trim() : fallbackTitle || 'Untitled Video',
    lang: typeof o.lang === 'string' && o.lang.trim() ? o.lang.trim() : fallbackLang,
    look: normalizeLookId(o.look),
    accent: typeof o.accent === 'string' ? o.accent : undefined,
    shots: rawShots.map((s) => sanitizeBlueprintShot(s)),
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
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
    ? 'Keep exact script wording in "say" and mirror key phrases on screen.'
    : 'Turn this idea into crisp visual narration in "say".';
  const prevNote = prevKinds?.length
    ? `Avoid starting with kinds: ${prevKinds.join(', ')}.`
    : '';
  const lookRule = lookHint ? `Use look "${lookHint}".` : 'Pick best look for tone.';

  return `Create a video blueprint in "${analysis.language}" with EXACTLY ${shotCount} shots (${rangeNote}).
Title hint: "${params.title || 'Auto'}". ${lookRule} ${scriptRule} ${prevNote}
${analysis.isHowTo ? 'How-to topic: 1 clear step per shot, use ui-demo when showing app/screen clicks.' : ''}
${analysis.hasNumbers ? 'Include stat/chart shots for numbers in the input.' : ''}
Brief:
${analysis.sourceText.slice(0, 6000)}`;
}

interface OutlineSection {
  name: string;
  summary: string;
  shots: number;
}

export async function generateBlueprint(params: {
  title: string;
  analysis: InputAnalysis;
  model?: string;
  signal?: AbortSignal;
  report: ReportAccumulator;
  onProgress?: (fraction: number, message: string) => void;
}): Promise<{ blueprint: BlueprintDocument; modelUsed: string }> {
  const { analysis, report } = params;

  // Single-call path for <= 75 seconds
  if (analysis.targetSeconds <= 75) {
    params.onProgress?.(0.15, 'Directing storyboard & scenes...');
    const half = Math.ceil(analysis.shotCount / 2);
    const maxTokens = clamp(analysis.shotCount * 320 + 800, 1800, 12000);

    const res = await callGeminiJsonWithRecovery<BlueprintDocument>({
      prompt: buildRangePrompt({
        title: params.title,
        analysis,
        shotCount: analysis.shotCount,
        rangeNote: `all ${analysis.shotCount} shots`,
      }),
      systemInstruction: COMPACT_CHEAT_SHEET,
      model: params.model,
      maxOutputTokens: maxTokens,
      temperature: 0.8,
      responseSchema: BLUEPRINT_RESPONSE_SCHEMA,
      signal: params.signal,
      report,
      validate: (raw) => validateBlueprintDoc(raw, params.title, analysis.language),
      splitHalf: () => ({
        firstPrompt: buildRangePrompt({
          title: params.title,
          analysis,
          shotCount: half,
          rangeNote: `Part 1 (shots 1..${half})`,
        }),
        secondPrompt: buildRangePrompt({
          title: params.title,
          analysis,
          shotCount: analysis.shotCount - half,
          rangeNote: `Part 2 (shots ${half + 1}..${analysis.shotCount})`,
        }),
        merge: (a, b) => ({
          ...a,
          shots: [...a.shots, ...b.shots],
        }),
      }),
    });
    params.onProgress?.(1, 'Storyboard ready');
    return { blueprint: res.data, modelUsed: res.modelUsed };
  }

  // Long video (> 75s): 1 small outline call -> 2-3 section calls (max concurrency 2)
  params.onProgress?.(0.1, 'Planning video outline...');
  const sectionTargetCount = analysis.targetSeconds > 125 ? 3 : 2;
  const outlineSchema: Record<string, unknown> = {
    type: 'OBJECT',
    required: ['t', 'lang', 'look', 'sections'],
    properties: {
      t: { type: 'STRING' },
      lang: { type: 'STRING' },
      look: { type: 'STRING', enum: [...LOOK_IDS] },
      accent: { type: 'STRING' },
      sections: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          required: ['name', 'summary', 'shots'],
          properties: {
            name: { type: 'STRING' },
            summary: { type: 'STRING' },
            shots: { type: 'INTEGER' },
          },
        },
      },
    },
  };

  const outlineRes = await callGeminiJsonWithRecovery<{
    t: string;
    lang: string;
    look: LookId;
    accent?: string;
    sections: OutlineSection[];
  }>({
    prompt: `Split this ${analysis.targetSeconds}s video (${analysis.shotCount} total shots) in "${analysis.language}" into ${sectionTargetCount} balanced sections. Title: "${params.title || 'Auto'}".
Brief: ${analysis.sourceText.slice(0, 6000)}`,
    systemInstruction: `Return ONLY JSON with title t, lang, look (${LOOK_IDS.join('|')}), and ${sectionTargetCount} sections summing to ${analysis.shotCount} shots.`,
    model: params.model,
    maxOutputTokens: 1200,
    temperature: 0.6,
    responseSchema: outlineSchema,
    signal: params.signal,
    report,
    validate: (raw) => {
      const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const secs = Array.isArray(o.sections) ? o.sections : [];
      if (secs.length === 0) throw new Error('Outline returned zero sections');
      const perSec = Math.max(3, Math.round(analysis.shotCount / secs.length));
      return {
        t: typeof o.t === 'string' && o.t.trim() ? o.t.trim() : params.title || 'Untitled Video',
        lang: typeof o.lang === 'string' ? o.lang : analysis.language,
        look: normalizeLookId(o.look),
        accent: typeof o.accent === 'string' ? o.accent : undefined,
        sections: secs.slice(0, 3).map((s, idx) => {
          const so = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
          return {
            name: String(so.name || `Section ${idx + 1}`),
            summary: String(so.summary || analysis.sourceText.slice(0, 300)),
            shots: clamp(Number(so.shots) || perSec, 3, 18),
          };
        }),
      };
    },
  });

  const outline = outlineRes.data;
  const sections = outline.sections;
  const sectionBlueprints: BlueprintDocument[] = new Array(sections.length);
  let lastKinds: SceneKind[] = [];
  let modelUsed = outlineRes.modelUsed;

  // Run sections in batches of max concurrency 2
  for (let i = 0; i < sections.length; i += 2) {
    const batchIndices = [i, i + 1].filter((idx) => idx < sections.length);
    const results = await Promise.all(
      batchIndices.map(async (secIdx) => {
        const sec = sections[secIdx];
        const secPrompt = `Section ${secIdx + 1}/${sections.length} ("${sec.name}") of "${outline.t}".
Focus: ${sec.summary}
${buildRangePrompt({
  title: outline.t,
  analysis,
  shotCount: sec.shots,
  rangeNote: `${sec.shots} shots for section "${sec.name}"`,
  prevKinds: secIdx > 0 ? lastKinds : undefined,
  lookHint: outline.look,
})}`;

        const secRes = await callGeminiJsonWithRecovery<BlueprintDocument>({
          prompt: secPrompt,
          systemInstruction: COMPACT_CHEAT_SHEET,
          model: params.model,
          maxOutputTokens: clamp(sec.shots * 340 + 800, 2000, 12000),
          temperature: 0.78,
          responseSchema: BLUEPRINT_RESPONSE_SCHEMA,
          signal: params.signal,
          report,
          validate: (raw) => validateBlueprintDoc(raw, outline.t, outline.lang),
        });
        return { secIdx, secRes };
      })
    );

    for (const { secIdx, secRes } of results) {
      sectionBlueprints[secIdx] = secRes.data;
      modelUsed = secRes.modelUsed || modelUsed;
      const shots = secRes.data.shots;
      lastKinds = shots.slice(-2).map((s) => s.k);
    }
    params.onProgress?.(0.2 + 0.75 * ((i + batchIndices.length) / sections.length), 'Directing sections...');
  }

  return {
    blueprint: {
      t: outline.t,
      lang: outline.lang,
      look: outline.look,
      accent: outline.accent,
      shots: sectionBlueprints.flatMap((b) => b?.shots ?? []),
    },
    modelUsed,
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
}): Promise<{ shot: BlueprintShot; modelUsed: string }> {
  const res = await callGeminiJsonWithRecovery<BlueprintShot>({
    prompt: `Regenerate ONE fresh shot for "${params.title}" in "${params.language}" (look "${params.look}").
Narration / idea: "${params.narration || params.title}".
${params.prevKind ? `Pick a different kind than "${params.prevKind}".` : ''}
Return ONLY JSON for one shot: {"k":"...","say":"...","tree":{...},"fx":[...]}`,
    systemInstruction: COMPACT_CHEAT_SHEET,
    model: params.model,
    maxOutputTokens: 2048,
    temperature: 0.85,
    responseSchema: BLUEPRINT_SHOT_SCHEMA,
    signal: params.signal,
    report: params.report,
    validate: (raw) => sanitizeBlueprintShot(raw, params.narration || params.title),
  });

  return { shot: res.data, modelUsed: res.modelUsed };
}
