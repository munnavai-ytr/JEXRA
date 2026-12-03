import {
  getDimensionsForAspect,
  normalizeAndClampSceneDocument,
  SceneDocument,
  SceneDocumentSchema,
  SceneItem,
} from '@/lib/sceneSchema';
import { AspectRatio, VideoResolution } from '@/lib/types';
import { InputAnalysis } from './analysis';
import { classifyTextRole } from './components/helpers';
import { editBlueprintShots } from './editor';
import { pickIcon } from './iconPicker';
import { getLabels } from './labels';
import { fontForLanguageAndLook, resolveLook, EngineLook } from './looks';
import { runQualityPass } from './quality';
import { normalizeSceneKind } from './sceneKinds';
import { FlatShotSlots, slotsToTree } from './slots';
import { px, TOKENS } from './tokens';
import { BlueprintShot, SceneKind } from './types';

export interface BeatInput {
  k?: string;
  idea?: string;
}

/**
 * Splits text cleanly at sentence boundaries first, and at natural clause boundaries
 * (comma, semicolon, colon, em-dash) only when a sentence is long.
 * NEVER cuts words mid-phrase and NEVER repeats any fragment.
 */
export function splitIntoSentencesAndClauses(rawText: string): string[] {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const sentences = rawText
    .split(/(?<=[.!?।؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const s of sentences) {
    const words = s.split(/\s+/).filter(Boolean);
    if (words.length <= 14) {
      units.push(s);
      continue;
    }
    const clauses = s
      .split(/\s*[;:—]\s*|,\s+(?=[A-Za-z\u0980-\u09FF\u0900-\u097F\u0600-\u06FF]{2,})/)
      .map((c) => c.trim())
      .filter(Boolean);

    if (clauses.length >= 2 && clauses.every((c) => c.split(/\s+/).length >= 3)) {
      units.push(...clauses);
    } else {
      units.push(s);
    }
  }

  // Deduplicate exact repeats while preserving order
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const u of uniqueList(units, seen)) {
    unique.push(u);
  }
  return unique;
}

function uniqueList(items: string[], seen: Set<string>): string[] {
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function extractShortHeadline(sentence: string): string {
  const cleaned = sentence.replace(/^[-•*\d.)\s]+/, '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 8) return cleaned;
  return words.slice(0, 8).join(' ');
}

function cleanFallbackSlice(text: string, maxChars: number): string {
  const clean = text.replace(/(?:\.\.\.|…)+/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars).trim();
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 10 ? sliced.slice(0, lastSpace) : sliced).trim();
}

function detectBeatKindAndSlots(
  segment: string,
  idx: number,
  total: number,
  _look: EngineLook,
  lang: string,
  preferredKind?: string,
  recentIcons?: string[]
): { k: SceneKind; slots: FlatShotSlots } {
  const L = getLabels(lang);
  const trimmed = segment.replace(/(?:\.\.\.|…)+/g, '').trim();
  const picked = pickIcon(trimmed, { lang, recentIcons });
  const icon = picked.name || undefined;

  if (idx === 0) {
    return {
      k: 'hook',
      slots: {
        h: extractShortHeadline(trimmed),
        sub: trimmed.length > 52 ? cleanFallbackSlice(trimmed, 110) : '',
        ...(icon ? { icon } : {}),
      },
    };
  }

  if (idx === total - 1 && total >= 3) {
    const ctaPick = pickIcon(trimmed, { lang, kind: 'cta', recentIcons });
    return {
      k: 'cta',
      slots: {
        h: extractShortHeadline(trimmed),
        sub: L.startToday,
        ...(ctaPick.name ? { icon: ctaPick.name } : {}),
      },
    };
  }

  if (preferredKind) {
    const norm = normalizeSceneKind(preferredKind);
    if (norm === 'steps') {
      return {
        k: 'steps',
        slots: {
          h: extractShortHeadline(trimmed),
          items: [{ t: extractShortHeadline(trimmed), d: trimmed.slice(0, 72) }],
        },
      };
    }
    if (norm === 'checklist') {
      const parts = trimmed
        .split(/\s*[•·,;]\s*|\s+and\s+/i)
        .map((p) => p.trim())
        .filter((p) => p.length > 2)
        .slice(0, 4);
      return {
        k: 'checklist',
        slots: {
          h: extractShortHeadline(trimmed),
          items: parts.length >= 2 ? parts : [trimmed],
        },
      };
    }
  }

  // Quoted text
  if (/["'“”«»]/.test(trimmed)) {
    return {
      k: 'quote',
      slots: {
        h: trimmed.replace(/["'“”«»]/g, ''),
        icon,
      },
    };
  }

  // List-like text
  if (/^\s*[-•*\d]+[.)]|\s*[,;]\s*/.test(trimmed)) {
    const listParts = trimmed
      .split(/\s*[,;•·]\s*/)
      .map((p) => p.replace(/^[-•*\d.)\s]+/, '').trim())
      .filter((p) => p.length > 2)
      .slice(0, 4);
    if (listParts.length >= 2) {
      return {
        k: 'checklist',
        slots: {
          h: extractShortHeadline(listParts[0]),
          items: listParts,
        },
      };
    }
  }

  // Number -> stat
  const numMatch = /(^|[^\w])([$€£৳+]?\d+(?:\.\d+)?)([%xXkKmMbB+]*)/.exec(trimmed);
  if (numMatch) {
    const numVal = Number(numMatch[2].replace(/[^0-9.]/g, ''));
    const pre = numMatch[2].replace(/[0-9.]/g, '');
    const suf = numMatch[3] || '';
    if (Number.isFinite(numVal) && numVal > 0) {
      return {
        k: 'stat',
        slots: {
          v: numVal,
          pre,
          suf,
          label: extractShortHeadline(trimmed),
          h: L.keyMetric,
          icon,
        },
      };
    }
  }

  if (idx % 3 === 2) {
    return {
      k: 'split',
      slots: {
        h: extractShortHeadline(trimmed),
        items: [cleanFallbackSlice(trimmed, 96)],
        ...(icon ? { icon } : {}),
      },
    };
  }

  return {
    k: 'statement',
    slots: {
      h: extractShortHeadline(trimmed),
      sub: trimmed !== extractShortHeadline(trimmed) ? cleanFallbackSlice(trimmed, 110) : '',
      ...(icon ? { icon } : {}),
    },
  };
}

/**
 * Generates clean non-repeating fallback BlueprintShots ONLY for specific failed beats.
 */
export function buildSmartFallbackShotsForBeats(params: {
  beats: BeatInput[];
  lookId?: string;
  lang: string;
}): BlueprintShot[] {
  const L = getLabels(params.lang);
  const look = resolveLook(params.lookId);
  const total = params.beats.length;
  const recentIcons: string[] = [];
  return params.beats.map((beat, idx) => {
    const text = (beat.idea || '').trim() || `${L.keyPoint} ${idx + 1}`;
    const detected = detectBeatKindAndSlots(
      text,
      idx,
      total,
      look,
      params.lang,
      beat.k,
      recentIcons
    );
    const tree = slotsToTree(detected.k, detected.slots, look, params.lang, text, recentIcons);
    return {
      k: detected.k,
      say: text,
      tree,
      slots: detected.slots as Record<string, unknown>,
    };
  });
}

function buildGroupedSegmentsForShortOrFullFallback(
  sourceText: string,
  maxShots: number,
  lang = 'en'
): string[] {
  const L = getLabels(lang);
  const rawSentences = sourceText
    .split(/(?<=[.!?।؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawSentences.length === 0) {
    return [L.focusCoreMessage, L.keepFramesClear, L.publishConfidence];
  }

  // Less than 3 sentences -> produce a short, honest 3-5 shot sequence (<= 20s) without repeating
  if (rawSentences.length < 3) {
    const clauses = splitIntoSentencesAndClauses(sourceText);
    if (clauses.length >= 3) {
      return clauses.slice(0, Math.min(5, maxShots));
    }
    const single = rawSentences.join(' ');
    const words = single.split(/\s+/).filter(Boolean);
    if (words.length <= 10) {
      const titlePhrase = words.join(' ');
      const phraseLower = lang === 'en' ? titlePhrase.toLowerCase() : titlePhrase;
      return [
        titlePhrase,
        L.whyPrefix(phraseLower),
        L.actionPrefixPhrase(phraseLower),
      ];
    }
    const third = Math.ceil(words.length / 3);
    return [
      words.slice(0, third).join(' '),
      words.slice(third, third * 2).join(' '),
      words.slice(third * 2).join(' '),
    ].filter(Boolean);
  }

  const units = splitIntoSentencesAndClauses(sourceText);
  if (units.length <= maxShots) {
    return units;
  }

  const grouped: string[] = [];
  const groupSize = Math.ceil(units.length / maxShots);
  for (let i = 0; i < units.length; i += groupSize) {
    const group = units.slice(i, i + groupSize).join(' ');
    if (group) grouped.push(group);
  }
  return grouped.slice(0, maxShots);
}

/**
 * Smart deterministic local fallback (used ONLY when explicitly requested via
 * "Make a basic version" or in automated fallback tests).
 */
export async function buildSmartFallbackDocument(params: {
  title?: string;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  resolution: VideoResolution;
  lookId?: string;
}): Promise<SceneDocument> {
  const L = getLabels(params.analysis.language);
  const look = resolveLook(params.lookId);
  const rawSentenceCount = params.analysis.sourceText
    .split(/(?<=[.!?।؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean).length;

  const isVeryShortSource = rawSentenceCount < 3;
  const maxShots = isVeryShortSource ? 5 : Math.min(24, Math.max(3, params.analysis.shotCount));
  const segments = buildGroupedSegmentsForShortOrFullFallback(
    params.analysis.sourceText,
    maxShots,
    params.analysis.language
  );

  const recentIcons: string[] = [];
  const rawShots: BlueprintShot[] = segments.map((seg, idx) => {
    const detected = detectBeatKindAndSlots(
      seg,
      idx,
      segments.length,
      look,
      params.analysis.language,
      undefined,
      recentIcons
    );
    const tree = slotsToTree(
      detected.k,
      detected.slots,
      look,
      params.analysis.language,
      seg,
      recentIcons
    );
    return {
      k: detected.k,
      say: seg,
      tree,
      slots: detected.slots as Record<string, unknown>,
    };
  });

  const { width, height } = getDimensionsForAspect(params.aspect, params.resolution);
  const effectiveTarget = isVeryShortSource
    ? Math.min(18, Math.max(10, segments.length * 3.8))
    : params.analysis.targetSeconds;

  const usedComponents: Record<string, number> = {};
  const edited = editBlueprintShots({
    shots: rawShots,
    targetSeconds: effectiveTarget,
    look,
    aspect: params.aspect,
    width,
    height,
    language: params.analysis.language,
    usedComponents,
  });

  const boostedScenes: SceneItem[] = edited.scenes.map((scene) => {
    const layers = scene.layers.map((l) => {
      if (l.type !== 'text') return l;
      const role = classifyTextRole(l.id);
      const minSize =
        role === 'display'
          ? px(TOKENS.floors.display)
          : role === 'headline'
            ? px(TOKENS.floors.headline)
            : role === 'title'
              ? px(TOKENS.floors.title)
              : role === 'body'
                ? px(TOKENS.floors.body)
                : role === 'uiMock'
                  ? px(TOKENS.floors.uiMock)
                  : px(TOKENS.floors.caption);
      return {
        ...l,
        fontSize: Math.max(minSize, l.fontSize ?? minSize),
      };
    });
    return { ...scene, layers };
  });

  const rawTotal = Number(boostedScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2));
  const meta: SceneDocument['meta'] = {
    title: params.title?.trim() || extractShortHeadline(segments[0]) || L.basicVideo,
    aspect: params.aspect,
    width,
    height,
    fps: 30,
    totalDuration: Math.max(1, rawTotal),
    language: params.analysis.language,
    palette: [look.bg[0], look.accent, look.accent2, look.text],
    fontFamily: fontForLanguageAndLook(params.analysis.language, look),
    look: look.id,
  };

  const quality = await runQualityPass({
    shots: edited.shots,
    scenes: boostedScenes,
    meta,
    look,
    aspect: params.aspect,
    width,
    height,
    language: params.analysis.language,
    usedComponents,
  });

  const finalScenes = isVeryShortSource
    ? clampDurationUnder20(quality.scenes)
    : quality.scenes;

  const doc = SceneDocumentSchema.parse({
    meta: {
      ...meta,
      totalDuration: Number(finalScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)),
    },
    scenes: finalScenes,
  });

  return normalizeAndClampSceneDocument(doc, params.aspect, params.resolution);
}

function clampDurationUnder20(scenes: SceneItem[]): SceneItem[] {
  const total = scenes.reduce((acc, s) => acc + s.duration, 0);
  if (total <= 20) return scenes;
  const scale = 19.5 / total;
  return scenes.map((s) => {
    const dur = Math.max(2.6, Number((s.duration * scale).toFixed(2)));
    return {
      ...s,
      duration: dur,
      layers: s.layers.map((l) => ({ ...l, end: dur })),
    };
  });
}
