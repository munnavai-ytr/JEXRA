import { InputAnalysis } from '@/lib/engine/analysis';
import { buildBrain } from '@/lib/engine/brain/modules';
import { getLabels, isPlaceholderText, normalizeLabelLang } from '@/lib/engine/labels';
import { resolveLook } from '@/lib/engine/looks';
import { sanitizeBlueprintShot } from '@/services/engine/blueprint';
import {
  DeadlineExceededError,
  executeStreamTextCall,
  extractJsonObjectText,
  GlobalDeadline,
  ReportAccumulator,
} from '@/services/engine/reliableGemini';
import { BlueprintDocument, BlueprintShot, SceneTreeNode } from '@/lib/engine/types';
import { LlmProvider } from '@/lib/llm/provider';
import { ContentGuardCounts } from '@/lib/types';

export interface ContentDefectSummary {
  empty: boolean;
  placeholder: boolean;
  languageMismatch: boolean;
  reasons: string[];
}

export interface ContentGuardResult {
  blueprint: BlueprintDocument;
  counts: ContentGuardCounts;
}

const NON_TEXT_NODES = new Set([
  'icon',
  'blob',
  'shape',
  'divider',
  'grid-bg',
  'spacer',
  'art',
  'highlight',
  'pulse',
  'shake',
]);

const TEXT_PROP_KEYS = new Set([
  'text',
  'title',
  'label',
  'sub',
  'badge',
  'caption',
  'author',
  'by',
  'leftTitle',
  'rightTitle',
  'leftLabel',
  'rightLabel',
  'status',
  'cta',
  'button',
  'placeholder',
  'detail',
  'desc',
  'note',
]);

const ITEM_TEXT_KEYS = ['label', 'title', 'text', 'sub', 'detail', 'desc', 'value', 'author', 'badge'];

const ALLOWED_LATIN_TOKENS = new Set([
  'ai',
  'seo',
  'ctr',
  'pdf',
  'mp4',
  'api',
  'url',
  'hd',
  'uhd',
  '4k',
  '8k',
  'ui',
  'ux',
  'fps',
  'ok',
  'tv',
  'pc',
  'os',
  'usb',
  'qr',
  'gps',
  'vip',
  'pro',
  'ceo',
  'diy',
  'faq',
  'jexra',
  'youtube',
  'google',
  'studio',
  'gemini',
  'chrome',
  'ios',
  'android',
  'instagram',
  'tiktok',
  'facebook',
  'whatsapp',
  'shorts',
  'reels',
  'http',
  'https',
  'www',
  'com',
  'px',
  'ms',
  'sec',
  'min',
  'km',
  'kg',
  'mb',
  'gb',
  'tb',
]);

function extractSourceLatinTokens(sourceText: string): Set<string> {
  const tokens = new Set<string>();
  const matches = sourceText.match(/[A-Za-z][A-Za-z0-9_-]{1,}/g) ?? [];
  for (const m of matches) {
    tokens.add(m.toLowerCase());
  }
  return tokens;
}

function hasUnexpectedEnglishPhrase(
  raw: string,
  targetLang: string,
  sourceLatinTokens: Set<string>
): boolean {
  const normLang = normalizeLabelLang(targetLang);
  if (normLang === 'en') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  // Strip URLs and @handles before scanning for stray English
  const stripped = trimmed
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@[A-Za-z0-9_.-]+/g, ' ')
    .replace(/\*\*/g, '');

  const latinWords = stripped.match(/[A-Za-z]{2,}/g) ?? [];
  if (latinWords.length === 0) return false;

  const unexpected = latinWords.filter((w) => {
    const lw = w.toLowerCase();
    return !ALLOWED_LATIN_TOKENS.has(lw) && !sourceLatinTokens.has(lw);
  });

  if (unexpected.length === 0) return false;

  // Any unexpected English structural word or >=1 multi-letter Latin word not in source/allowlist
  return unexpected.length >= 1;
}

function collectVisibleStrings(node: SceneTreeNode | undefined): Array<{ value: string; emptySlot: boolean }> {
  const out: Array<{ value: string; emptySlot: boolean }> = [];
  if (!node || typeof node !== 'object') return out;
  const n = (node.n || '').trim().toLowerCase();
  const p = node.p && typeof node.p === 'object' && !Array.isArray(node.p) ? node.p : {};

  if (!NON_TEXT_NODES.has(n)) {
    for (const key of Object.keys(p)) {
      if (!TEXT_PROP_KEYS.has(key)) continue;
      const val = p[key];
      if (typeof val === 'string') {
        out.push({ value: val, emptySlot: val.trim().length === 0 });
      }
    }

    // Also inspect common array containers (items, steps, points, labels, pills, left, right, headers, cols, nodes, rows)
    const arrayKeys = ['items', 'steps', 'points', 'labels', 'pills', 'badges', 'headers', 'cols', 'nodes', 'left', 'right', 'tags'];
      for (const ak of arrayKeys) {
      const arr = p[ak];
      if (!Array.isArray(arr)) continue;
      for (const el of arr) {
        if (typeof el === 'string') {
          out.push({ value: el, emptySlot: el.trim().length === 0 });
        } else if (el && typeof el === 'object' && !Array.isArray(el)) {
          const obj = el as Record<string, unknown>;
          for (const tk of ITEM_TEXT_KEYS) {
            if (typeof obj[tk] === 'string') {
              out.push({ value: String(obj[tk]), emptySlot: String(obj[tk]).trim().length === 0 });
            }
          }
        }
      }
    }

    // Also inspect nested object props like p.a / p.b / p.left / p.right in compare trees
    for (const nestedKey of ['a', 'b', 'left', 'right']) {
      const nested = p[nestedKey];
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        const obj = nested as Record<string, unknown>;
        for (const tk of ITEM_TEXT_KEYS) {
          if (typeof obj[tk] === 'string') {
            out.push({ value: String(obj[tk]), emptySlot: String(obj[tk]).trim().length === 0 });
          }
        }
        if (Array.isArray(obj.items)) {
          for (const el of obj.items) {
            if (typeof el === 'string') {
              out.push({ value: el, emptySlot: el.trim().length === 0 });
            } else if (el && typeof el === 'object' && !Array.isArray(el)) {
              const itemObj = el as Record<string, unknown>;
              for (const tk of ITEM_TEXT_KEYS) {
                if (typeof itemObj[tk] === 'string') {
                  out.push({
                    value: String(itemObj[tk]),
                    emptySlot: String(itemObj[tk]).trim().length === 0,
                  });
                }
              }
            }
          }
        }
      }
    }

    if (Array.isArray(p.rows)) {
      for (const row of p.rows) {
        if (Array.isArray(row)) {
          for (const cell of row) {
            if (typeof cell === 'string') {
              out.push({ value: cell, emptySlot: cell.trim().length === 0 });
            }
          }
        }
      }
    }

    // Text-primary leaves must not have empty content
    if ((n === 'title' || n === 'text' || n === 'quote' || n === 'caption' || n === 'badge') &&
      typeof p.text !== 'string' &&
      typeof p.title !== 'string' &&
      typeof p.label !== 'string') {
      out.push({ value: '', emptySlot: true });
    }
  }

  if (Array.isArray(node.c)) {
    for (const ch of node.c) {
      out.push(...collectVisibleStrings(ch));
    }
  }

  return out;
}

export function inspectShotContent(
  shot: BlueprintShot,
  targetLang: string,
  sourceText: string
): ContentDefectSummary {
  const sourceLatin = extractSourceLatinTokens(sourceText);
  const strings = collectVisibleStrings(shot.tree);
  const reasons: string[] = [];

  let empty = false;
  let placeholder = false;
  let languageMismatch = false;

  const say = (shot.say || '').trim();
  if (!say) {
    empty = true;
    reasons.push('empty narration');
  } else {
    if (isPlaceholderText(say) && !sourceText.toLowerCase().includes(say.toLowerCase())) {
      placeholder = true;
      reasons.push(`placeholder say "${say.slice(0, 28)}"`);
    }
    if (hasUnexpectedEnglishPhrase(say, targetLang, sourceLatin)) {
      languageMismatch = true;
      reasons.push(`unexpected English in say "${say.slice(0, 28)}"`);
    }
  }

  const nonEmptyVisible = strings.filter((s) => !s.emptySlot && s.value.trim().length > 0);
  if (strings.some((s) => s.emptySlot) || nonEmptyVisible.length === 0) {
    empty = true;
    reasons.push('empty text slot');
  }

  for (const s of nonEmptyVisible) {
    const clean = s.value.trim();
    if (isPlaceholderText(clean) && !sourceText.toLowerCase().includes(clean.toLowerCase())) {
      placeholder = true;
      reasons.push(`placeholder "${clean.slice(0, 28)}"`);
    }
    if (hasUnexpectedEnglishPhrase(clean, targetLang, sourceLatin)) {
      languageMismatch = true;
      reasons.push(`English in ${normalizeLabelLang(targetLang)} shot "${clean.slice(0, 28)}"`);
    }
  }

  return { empty, placeholder, languageMismatch, reasons };
}

function buildLocalizedLookup(targetLang: string): Map<string, string> {
  const L = getLabels(targetLang);
  const entries: Array<[string, string]> = [
    ['key point', L.keyPoint],
    ['key idea', L.keyIdea],
    ['untitled video', L.untitledVideo],
    ['basic video', L.basicVideo],
    ['overview', L.overview],
    ['start here', L.startHere],
    ['start now', L.startNow],
    ['start today', L.startToday],
    ['take action', L.takeAction],
    ['step', L.stepWord],
    ['before', L.before],
    ['after', L.after],
    ['old approach', L.oldApproach],
    ['better approach', L.betterApproach],
    ['manual approach', L.manualApproach],
    ['guided workflow', L.guidedWorkflow],
    ['option a', L.optionA],
    ['option b', L.optionB],
    ['vs', L.vs],
    ['key metric', L.keyMetric],
    ['start', L.start],
    ['target', L.target],
    ['milestone', L.milestone],
    ['now', L.now],
    ['begin', L.begin],
    ['next', L.next],
    ['build', L.build],
    ['goal', L.goal],
    ['launch', L.launch],
    ['input', L.input],
    ['process', L.process],
    ['result', L.result],
    ['output', L.output],
    ['highlight', L.highlight],
    ['visual clarity', L.visualClarity],
    ['great ideas start simple.', L.greatIdeasStartSimple],
    ['progress', L.progress],
    ['metric', L.metric],
    ['value', L.value],
    ['speed', L.speed],
    ['2x faster', L.faster2x],
    ['clarity', L.clarity],
    ['clear idea', L.clearIdea],
    ['clear step', L.clearStep],
    ['clear action step', L.clearStep],
    ['clear key insight', L.clearInsight],
    ['visual proof', L.visualProof],
    ['strong ending', L.strongEnding],
    ['plan it', L.planIt],
    ['design it', L.designIt],
    ['publish', L.publish],
    ['day 1', L.day1],
    ['week 2', L.week2],
    ['month 1', L.month1],
    ['iterate', L.iterate],
    ['scale', L.scale],
    ['fast', L.fast],
    ['clear', L.clear],
    ['visual', L.visual],
    ['faster', L.faster],
    ['retention', L.retention],
    ['action', L.actionWord],
    ['continue', L.continueBtn],
    ['ready to preview', L.readyToPreview],
    ['just now', L.justNow],
    ['updated', L.updated],
    ['ready', L.ready],
    ['active', L.active],
    ['more', L.more],
    ['details', L.details],
    ['settings', L.settings],
    ['interactive preview', L.interactivePreview],
    ['get started', L.getStarted],
    ['type here...', L.typeHere],
    ['enable feature', L.enableFeature],
    ['home', L.home],
    ['videos', L.videos],
    ['about', L.about],
    ['your channel', L.yourChannel],
    ['customize', L.customize],
    ['weak thumbnail', L.weakThumbnail],
    ['strong thumbnail', L.strongThumbnail],
    ['before change', L.weakThumbnail],
    ['after change', L.strongThumbnail],
    ['channel name', L.channelName],
    ['profile photo', L.profilePhoto],
    ['description', L.description],
    ['new milestone', L.newMilestone],
    ['setup complete', L.setupComplete],
    ['how do i start?', L.howToStart],
    ['pick one clear topic!', L.pickClearTopic],
    ['channel details', L.channelDetails],
    ['name your channel', L.nameChannel],
    ['save & continue', L.saveContinue],
    ['uploading...', L.uploading],
    ['channel art', L.channelArt],
    ['focus on your core message', L.focusCoreMessage],
    ['keep every frame clean and clear', L.keepFramesClear],
    ['publish with confidence', L.publishConfidence],
  ];
  return new Map(entries);
}

function shortSnippetFromSay(say: string, maxWords = 6): string {
  const clean = say.replace(/\*\*/g, '').replace(/[।?!.,:;]+$/, '').trim();
  if (!clean) return '';
  const clauses = clean.split(/[।,;|–—-]+/).map((c) => c.trim()).filter(Boolean);
  const first = clauses[0] || clean;
  const words = first.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return first;
  return words.slice(0, maxWords).join(' ');
}

function repairStringLocally(
  raw: string,
  opts: {
    targetLang: string;
    sourceText: string;
    sourceLatin: Set<string>;
    fallbackSay: string;
    lookup: Map<string, string>;
    counts: ContentGuardCounts;
    preferSayWhenPlaceholder: boolean;
  }
): string {
  const L = getLabels(opts.targetLang);
  const normLang = normalizeLabelLang(opts.targetLang);
  const trimmed = raw.trim();

  if (!trimmed) {
    const snippet = shortSnippetFromSay(opts.fallbackSay, 6);
    if (snippet && !isPlaceholderText(snippet)) {
      opts.counts.emptyFixed += 1;
      return snippet;
    }
    return '';
  }

  const lower = trimmed.replace(/\*\*/g, '').toLowerCase();

  // Direct structural label translation in non-English
  if (normLang !== 'en') {
    const direct = opts.lookup.get(lower);
    if (direct && !isPlaceholderText(direct)) {
      opts.counts.languageFixed += 1;
      return direct;
    }
    const stepMatch = /^(?:step|item|action|option)\s*#?(\d+)$/i.exec(lower);
    if (stepMatch) {
      opts.counts.languageFixed += 1;
      return `${L.stepWord} ${stepMatch[1]}`;
    }
  }

  // If string is a known placeholder (and not literally in user source)
  if (isPlaceholderText(trimmed) && !opts.sourceText.toLowerCase().includes(lower)) {
    // Check if lookup provides a non-placeholder domain label (e.g. Before/After/Start Now)
    const direct = opts.lookup.get(lower);
    if (normLang !== 'en' && direct && !isPlaceholderText(direct)) {
      opts.counts.languageFixed += 1;
      return direct;
    }
    if (opts.preferSayWhenPlaceholder) {
      const snippet = shortSnippetFromSay(opts.fallbackSay, 6);
      if (
        snippet &&
        !isPlaceholderText(snippet) &&
        !hasUnexpectedEnglishPhrase(snippet, opts.targetLang, opts.sourceLatin)
      ) {
        opts.counts.placeholderFixed += 1;
        return snippet;
      }
    }
  }

  // Inline structural prefix replacement for mixed text (e.g. "Step 1: ..." inside bn)
  if (normLang !== 'en' && hasUnexpectedEnglishPhrase(trimmed, opts.targetLang, opts.sourceLatin)) {
    let rewritten = trimmed
      .replace(/\bStep\s+(\d+)\b/gi, `${L.stepWord} $1`)
      .replace(/\bVS\b/g, L.vs)
      .replace(/\bBefore\b/gi, L.before)
      .replace(/\bAfter\b/gi, L.after);
    if (rewritten !== trimmed) {
      opts.counts.languageFixed += 1;
      return rewritten;
    }
  }

  return raw;
}

function repairTreeLocally(
  node: SceneTreeNode,
  opts: {
    targetLang: string;
    sourceText: string;
    sourceLatin: Set<string>;
    fallbackSay: string;
    lookup: Map<string, string>;
    counts: ContentGuardCounts;
  }
): SceneTreeNode {
  const n = (node.n || '').trim().toLowerCase();
  if (NON_TEXT_NODES.has(n)) {
    return {
      ...node,
      ...(Array.isArray(node.c)
        ? { c: node.c.map((ch) => repairTreeLocally(ch, opts)) }
        : {}),
    };
  }

  const nextP = node.p ? { ...node.p } : undefined;
  if (nextP) {
    for (const key of Object.keys(nextP)) {
      if (TEXT_PROP_KEYS.has(key) && typeof nextP[key] === 'string') {
        nextP[key] = repairStringLocally(String(nextP[key]), {
          ...opts,
          preferSayWhenPlaceholder: key === 'title' || key === 'text' || key === 'label',
        });
      }
    }

    const arrayKeys = ['items', 'steps', 'points', 'labels', 'pills', 'badges', 'headers', 'cols', 'nodes', 'left', 'right', 'tags'];
    for (const ak of arrayKeys) {
      const arr = nextP[ak];
      if (!Array.isArray(arr)) continue;
      nextP[ak] = arr.map((el) => {
        if (typeof el === 'string') {
          return repairStringLocally(el, { ...opts, preferSayWhenPlaceholder: false });
        }
        if (el && typeof el === 'object' && !Array.isArray(el)) {
          const obj = { ...(el as Record<string, unknown>) };
          for (const tk of ITEM_TEXT_KEYS) {
            if (typeof obj[tk] === 'string') {
              obj[tk] = repairStringLocally(String(obj[tk]), {
                ...opts,
                preferSayWhenPlaceholder: false,
              });
            }
          }
          return obj;
        }
        return el;
      });
    }

    for (const nestedKey of ['a', 'b', 'left', 'right']) {
      const nested = nextP[nestedKey];
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        const obj = { ...(nested as Record<string, unknown>) };
        for (const tk of ITEM_TEXT_KEYS) {
          if (typeof obj[tk] === 'string') {
            obj[tk] = repairStringLocally(String(obj[tk]), {
              ...opts,
              preferSayWhenPlaceholder: false,
            });
          }
        }
        if (Array.isArray(obj.items)) {
          obj.items = obj.items.map((el) => {
            if (typeof el === 'string') {
              return repairStringLocally(el, { ...opts, preferSayWhenPlaceholder: false });
            }
            if (el && typeof el === 'object' && !Array.isArray(el)) {
              const itemObj = { ...(el as Record<string, unknown>) };
              for (const tk of ITEM_TEXT_KEYS) {
                if (typeof itemObj[tk] === 'string') {
                  itemObj[tk] = repairStringLocally(String(itemObj[tk]), {
                    ...opts,
                    preferSayWhenPlaceholder: false,
                  });
                }
              }
              return itemObj;
            }
            return el;
          });
        }
        nextP[nestedKey] = obj;
      }
    }

    if (Array.isArray(nextP.rows)) {
      nextP.rows = nextP.rows.map((row) =>
        Array.isArray(row)
          ? row.map((cell) =>
              typeof cell === 'string'
                ? repairStringLocally(cell, { ...opts, preferSayWhenPlaceholder: false })
                : cell
            )
          : row
      );
    }
  }

  return {
    ...node,
    ...(nextP ? { p: nextP } : {}),
    ...(Array.isArray(node.c)
      ? { c: node.c.map((ch) => repairTreeLocally(ch, opts)) }
      : {}),
  };
}

function parseRewrittenShotsPayload(
  rawText: string
): Array<{ index?: number; k?: unknown; say?: unknown; tree?: unknown; slots?: unknown; fx?: unknown }> {
  const jsonText = extractJsonObjectText(rawText);
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.shots)) return obj.shots;
      if (Array.isArray(obj.rewritten)) return obj.rewritten;
      if (Array.isArray(obj.items)) return obj.items;
    }
  } catch {
    // ignore malformed rewrite JSON
  }
  return [];
}

/**
 * Inspects generated blueprint shots for empty text, canned placeholders, and
 * target-language mismatches (e.g. English strings inside Bengali/Hindi/Arabic videos).
 * Applies:
 *   1) Local deterministic repair from shot.say + localized structural labels,
 *   2) ONE batched LLM rewrite call (even in Fast mode) for anything still broken,
 *   3) Drops any unfixable shot cleanly while logging counts into EngineGenerationReport.
 */
export async function guardAndRepairBlueprint(params: {
  blueprint: BlueprintDocument;
  analysis: InputAnalysis;
  provider?: LlmProvider;
  model?: string;
  report?: ReportAccumulator;
  deadline?: GlobalDeadline;
  signal?: AbortSignal;
}): Promise<ContentGuardResult> {
  const { blueprint, analysis, provider, model, report, deadline, signal } = params;
  const targetLang = normalizeLabelLang(blueprint.lang || analysis.language);
  const look = resolveLook(blueprint.look, blueprint.accent);
  const sourceText = analysis.sourceText || '';
  const sourceLatin = extractSourceLatinTokens(sourceText);
  const lookup = buildLocalizedLookup(targetLang);

  const counts: ContentGuardCounts = {
    emptyFixed: 0,
    placeholderFixed: 0,
    languageFixed: 0,
    rewrittenShots: 0,
    dropped: 0,
  };

  // Pass 1: Local structural + narration-derived repair (0 tokens)
  const firstClause = (analysis.sourceText || blueprint.t || '')
    .split(/[.!?।؟\n]+/)
    .map((s) => s.trim())
    .find(Boolean) || '';
  let shots = blueprint.shots.map((shot) => {
    const defect = inspectShotContent(shot, targetLang, sourceText);
    if (!defect.empty && !defect.placeholder && !defect.languageMismatch) {
      return shot;
    }
    const nextSay = shot.say.trim()
      ? repairStringLocally(shot.say, {
          targetLang,
          sourceText,
          sourceLatin,
          fallbackSay: firstClause,
          lookup,
          counts,
          preferSayWhenPlaceholder: false,
        })
      : '';

    const repairedTree = repairTreeLocally(shot.tree, {
      targetLang,
      sourceText,
      sourceLatin,
      fallbackSay: nextSay || shot.say,
      lookup,
      counts,
    });
    return {
      ...shot,
      say: nextSay || shot.say,
      tree: repairedTree,
    };
  });

  // Identify remaining broken shots for Pass 2
  const stillBrokenIndices: number[] = [];
  shots.forEach((shot, idx) => {
    const d = inspectShotContent(shot, targetLang, sourceText);
    if (d.empty || d.placeholder || d.languageMismatch) {
      stillBrokenIndices.push(idx);
    }
  });

  // Pass 2: ONE batched rewrite call (runs even in Fast mode if provider exists & budget allows)
  if (stillBrokenIndices.length > 0 && provider && !deadline?.isExpired(2500)) {
    const brain = buildBrain(analysis, { mode: 'rewrite' });
    const payloadShots = stillBrokenIndices.map((idx) => {
      const s = shots[idx];
      const defect = inspectShotContent(s, targetLang, sourceText);
      return {
        index: idx,
        kind: s.k,
        say: s.say,
        reasons: defect.reasons.slice(0, 3),
        tree: s.tree,
      };
    });

    const rewritePrompt = [
      `REWRITE ONLY THESE BROKEN SHOTS IN ${targetLang.toUpperCase()} (${blueprint.lang}):`,
      `Topic/Title: "${blueprint.t}"`,
      `Fix every empty string, placeholder label, or wrong-language phrase so EVERY visible text matches target language "${targetLang}".`,
      `Return ONLY JSON: {"shots":[{"index":0,"k":"...","say":"...","slots":{...}}]} (or "tree" for ui-demo/free).`,
      `Broken shots:`,
      JSON.stringify(payloadShots),
    ].join('\n');

    try {
      const { res, startAbsMs } = await executeStreamTextCall({
        label: 'content_guard_rewrite',
        prompt: rewritePrompt,
        systemInstruction: brain.systemInstruction,
        model,
        maxOutputTokens: Math.min(3600, Math.max(900, payloadShots.length * 320 + 400)),
        temperature: 0.3,
        signal,
        deadline,
        report,
        provider,
        callTimeoutMs: 35_000,
      });
      report?.recordCall(res, 'content_guard_rewrite', startAbsMs);

      const candidates = parseRewrittenShotsPayload(res.text);
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        const targetIdx =
          typeof cand.index === 'number' && stillBrokenIndices.includes(cand.index)
            ? cand.index
            : stillBrokenIndices[i];
        if (targetIdx === undefined || targetIdx < 0 || targetIdx >= shots.length) continue;

        const cleanShot = sanitizeBlueprintShot(
          cand,
          shots[targetIdx]?.say || firstClause,
          look.id,
          targetLang
        );
        const locallyTouched: BlueprintShot = {
          ...cleanShot,
          tree: repairTreeLocally(cleanShot.tree, {
            targetLang,
            sourceText,
            sourceLatin,
            fallbackSay: cleanShot.say,
            lookup,
            counts,
          }),
        };
        shots[targetIdx] = locallyTouched;
        counts.rewrittenShots += 1;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      if (!(err instanceof DeadlineExceededError)) {
        report?.addWarning(
          `Content guard batched rewrite skipped: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  // Pass 3: Drop unfixable shots (preserving at least 1 valid shot if needed)
  const keptShots: BlueprintShot[] = [];
  for (let idx = 0; idx < shots.length; idx++) {
    const shot = shots[idx];
    const defect = inspectShotContent(shot, targetLang, sourceText);
    if (defect.empty || defect.placeholder || defect.languageMismatch) {
      counts.dropped += 1;
      report?.addWarning(
        `Content guard dropped shot ${idx + 1} (${defect.reasons.join(', ') || 'invalid content'}).`
      );
      continue;
    }
    keptShots.push(shot);
  }

  // Safety net: if all shots were dropped, synthesize 1 valid localized shot from sourceText/title
  if (keptShots.length === 0 && shots.length > 0) {
    const L = getLabels(targetLang);
    const baseText =
      (analysis.sourceText || blueprint.t || L.focusCoreMessage).trim().slice(0, 80);
    keptShots.push({
      k: 'statement',
      say: baseText,
      tree: {
        n: 'stack',
        p: { gap: 'sm', align: 'center' },
        c: [
          { n: 'icon', p: { name: 'sparkles', role: 'hero', hero: true } },
          { n: 'title', p: { text: baseText, size: 'lg' } },
        ],
      },
    });
    if (counts.dropped > 0) {
      counts.dropped -= 1;
    }
  }

  if (report) {
    report.contentGuardCounts = {
      emptyFixed: report.contentGuardCounts.emptyFixed + counts.emptyFixed,
      placeholderFixed: report.contentGuardCounts.placeholderFixed + counts.placeholderFixed,
      languageFixed: report.contentGuardCounts.languageFixed + counts.languageFixed,
      rewrittenShots: report.contentGuardCounts.rewrittenShots + counts.rewrittenShots,
      dropped: report.contentGuardCounts.dropped + counts.dropped,
    };
  }

  const cleanTitle =
    blueprint.t &&
    !isPlaceholderText(blueprint.t) &&
    !hasUnexpectedEnglishPhrase(blueprint.t, targetLang, sourceLatin)
      ? blueprint.t
      : shortSnippetFromSay(keptShots[0]?.say || '', 6) || getLabels(targetLang).untitledVideo;

  return {
    blueprint: {
      ...blueprint,
      t: cleanTitle,
      shots: keptShots,
    },
    counts,
  };
}
