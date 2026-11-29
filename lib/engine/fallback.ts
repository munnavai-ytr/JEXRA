import {
  getDimensionsForAspect,
  normalizeAndClampSceneDocument,
  SceneDocument,
  SceneDocumentSchema,
  SceneItem,
  SceneLayer,
} from '@/lib/sceneSchema';
import { AspectRatio, VideoResolution } from '@/lib/types';
import { InputAnalysis } from './analysis';
import { fontForLanguageAndLook, resolveLook } from './looks';

function splitIntoChunks(sourceText: string, targetCount: number): string[] {
  const sentences = sourceText
    .split(/(?<=[.!?।؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length >= targetCount) {
    return sentences.slice(0, targetCount);
  }

  const out: string[] = [...sentences];
  const words = sourceText.split(/\s+/).filter(Boolean);
  if (out.length === 0) out.push('Create your next standout video');

  // Expand long sentences or build structured beats from key words until targetCount is reached
  let cursor = 0;
  while (out.length < targetCount) {
    if (words.length >= 6) {
      const sliceSize = Math.max(3, Math.min(8, Math.ceil(words.length / Math.max(2, targetCount - 2))));
      const start = (cursor * sliceSize) % Math.max(1, words.length - sliceSize + 1);
      const chunk = words.slice(start, start + sliceSize).join(' ');
      out.push(chunk);
      cursor += 1;
    } else {
      const base = out[cursor % out.length];
      out.push(base);
      cursor += 1;
    }
  }
  return out;
}

function buildFallbackSceneLayers(
  kind: string,
  text: string,
  index: number,
  duration: number,
  lookId: string,
  lang: string
): SceneLayer[] {
  const look = resolveLook(lookId);
  const shortText = text.replace(/\*\*/g, '').slice(0, 110);
  const titleSize = lang === 'bn' ? 46 : 54;

  if (kind === 'hook' || kind === 'title') {
    return [
      {
        id: `fb_${index}_badge`,
        type: 'shape',
        shape: 'roundRect',
        x: 0.5,
        y: 0.25,
        w: 0.34,
        h: 0.06,
        radius: 20,
        fill: look.surface,
        stroke: look.accent,
        strokeWidth: 2,
        anchor: 'center',
        start: 0,
        end: duration,
        animations: [{ preset: 'popIn', start: 0, duration: 0.35, easing: 'backOut' }],
      },
      {
        id: `fb_${index}_kicker`,
        type: 'text',
        text: kind === 'hook' ? 'KEY IDEA' : 'OVERVIEW',
        x: 0.5,
        y: 0.25,
        maxWidth: 0.3,
        fontSize: 22,
        fontWeight: '700',
        color: look.accent,
        align: 'center',
        anchor: 'center',
        start: 0.05,
        end: duration,
        animations: [{ preset: 'fadeIn', start: 0.05, duration: 0.3, easing: 'easeOut' }],
      },
      {
        id: `fb_${index}_main`,
        type: 'text',
        text: shortText,
        x: 0.5,
        y: 0.52,
        maxWidth: 0.76,
        fontSize: titleSize + 6,
        fontWeight: '800',
        color: look.text,
        align: 'center',
        anchor: 'center',
        start: 0.1,
        end: duration,
        animations: [{ preset: 'slideUp', start: 0.1, duration: 0.45, easing: 'easeOut' }],
      },
    ];
  }

  if (kind === 'steps') {
    return [
      {
        id: `fb_${index}_card`,
        type: 'shape',
        shape: 'roundRect',
        x: 0.5,
        y: 0.5,
        w: 0.82,
        h: 0.44,
        radius: 24,
        fill: look.surface,
        stroke: look.line,
        strokeWidth: 2,
        anchor: 'center',
        start: 0,
        end: duration,
        animations: [{ preset: 'zoomIn', start: 0, duration: 0.4, easing: 'easeOut' }],
      },
      {
        id: `fb_${index}_num`,
        type: 'text',
        text: `0${index}`,
        x: 0.22,
        y: 0.38,
        maxWidth: 0.2,
        fontSize: 44,
        fontWeight: '800',
        color: look.accent,
        align: 'left',
        anchor: 'center',
        start: 0.1,
        end: duration,
        animations: [{ preset: 'popIn', start: 0.1, duration: 0.35, easing: 'backOut' }],
      },
      {
        id: `fb_${index}_text`,
        type: 'text',
        text: shortText,
        x: 0.5,
        y: 0.55,
        maxWidth: 0.72,
        fontSize: titleSize - 6,
        fontWeight: '700',
        color: look.text,
        align: 'center',
        anchor: 'center',
        start: 0.15,
        end: duration,
        animations: [{ preset: 'slideUp', start: 0.15, duration: 0.4, easing: 'easeOut' }],
      },
    ];
  }

  return [
    {
      id: `fb_${index}_icon`,
      type: 'icon',
      name: kind === 'cta' ? 'arrow' : 'sparkles',
      size: 64,
      color: look.accent,
      x: 0.5,
      y: 0.31,
      anchor: 'center',
      start: 0,
      end: duration,
      animations: [{ preset: 'popIn', start: 0, duration: 0.4, easing: 'backOut' }],
    },
    {
      id: `fb_${index}_text`,
      type: 'text',
      text: shortText,
      x: 0.5,
      y: 0.55,
      maxWidth: 0.76,
      fontSize: titleSize,
      fontWeight: '700',
      color: look.text,
      align: 'center',
      anchor: 'center',
      start: 0.1,
      end: duration,
      animations: [{ preset: 'slideUp', start: 0.1, duration: 0.45, easing: 'easeOut' }],
    },
  ];
}

export function buildFullLengthLocalFallback(params: {
  title?: string;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  resolution: VideoResolution;
  lookId?: string;
}): SceneDocument {
  const look = resolveLook(params.lookId);
  const count = Math.max(4, params.analysis.shotCount);
  const chunks = splitIntoChunks(params.analysis.sourceText, count);
  const perShot = Math.max(2.6, Number((params.analysis.targetSeconds / count).toFixed(2)));
  const kinds = ['statement', 'steps', 'split', 'quote', 'checklist'];

  const scenes: SceneItem[] = chunks.map((chunk, idx) => {
    const kind =
      idx === 0
        ? 'hook'
        : idx === chunks.length - 1
          ? 'cta'
          : kinds[(idx - 1) % kinds.length];
    const chunkWords = chunk.split(/\s+/).filter(Boolean).length + (kind === 'hook' || kind === 'title' ? 2 : 0);
    const minReading = Number((chunkWords / 3 + 0.85).toFixed(2));
    const baseDur = Math.max(perShot, minReading);
    const duration = idx === chunks.length - 1 ? Number((baseDur + 1.1).toFixed(2)) : baseDur;
    return {
      id: `fallback_scene_${idx + 1}`,
      kind,
      duration,
      background: {
        type: 'gradient',
        colors: look.bg,
        angle: 135,
        vignette: true,
      },
      narration: chunk,
      transitionOut: {
        type: idx % 2 === 0 ? 'fade' : 'slide',
        duration: 0.4,
      },
      camera: [
        { t: 0, zoom: 1, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
        { t: duration, zoom: 1.05, cx: 0.5, cy: 0.5, easing: 'easeInOut' },
      ],
      layers: buildFallbackSceneLayers(
        kind,
        idx === chunks.length - 1 && chunks.length > 2 ? `Takeaway: ${chunk}` : chunk,
        idx,
        duration,
        look.id,
        params.analysis.language
      ),
    };
  });

  const { width, height } = getDimensionsForAspect(params.aspect, params.resolution);
  const doc = SceneDocumentSchema.parse({
    meta: {
      title: params.title?.trim() || chunks[0].slice(0, 42) || 'Untitled Video',
      aspect: params.aspect,
      width,
      height,
      fps: 30,
      totalDuration: scenes.reduce((acc, s) => acc + s.duration, 0),
      language: params.analysis.language,
      palette: [look.bg[0], look.accent, look.accent2, look.text],
      fontFamily: fontForLanguageAndLook(params.analysis.language, look),
      look: look.id,
    },
    scenes,
  });

  return normalizeAndClampSceneDocument(doc, params.aspect, params.resolution);
}
