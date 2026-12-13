import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import { detectLanguageByUnicode } from '@/lib/engine/analysis';
import type { SceneDocument } from '@/lib/sceneSchema';
import {
  buildScriptOnlyTimeline,
  type VoiceTimeline,
  type VoiceTimelineSentence,
  type VoiceTimelineWord,
} from '@/lib/sync/voiceTimeline';
import {
  type CaptionMode,
  type CaptionPosition,
  type CaptionSettings,
  type CaptionSize,
  normalizeCaptionSettings,
} from './types';

export interface CaptionCueWord {
  text: string;
  start: number;
  end: number;
  isActive: boolean;
  isSpoken: boolean;
}

export interface ActiveCaptionCue {
  mode: Exclude<CaptionMode, 'off'>;
  sentenceIndex: number;
  text: string;
  start: number;
  end: number;
  words: CaptionCueWord[];
  activeWordIndex: number;
}

export interface CaptionDrawContext {
  save: () => void;
  restore: () => void;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin?: CanvasLineJoin;
  measureText: (text: string) => { width: number };
  fillText: (text: string, x: number, y: number, maxWidth?: number) => void;
  strokeText?: (text: string, x: number, y: number, maxWidth?: number) => void;
  beginPath: () => void;
  moveTo?: (x: number, y: number) => void;
  lineTo?: (x: number, y: number) => void;
  quadraticCurveTo?: (cpx: number, cpy: number, x: number, y: number) => void;
  closePath?: () => void;
  roundRect?: (x: number, y: number, w: number, h: number, radii?: number | number[]) => void;
  rect?: (x: number, y: number, w: number, h: number) => void;
  fill: () => void;
  stroke?: () => void;
}

export function resolveCaptionTimeline(params: {
  timeline?: VoiceTimeline | null;
  videoCode?: GeneratedVideoCode | null;
  sceneDoc?: SceneDocument | null;
  scriptText?: string;
  promptText?: string;
  narrations?: string[];
  durationSec?: number;
}): VoiceTimeline | null {
  if (params.timeline && params.timeline.sentences.length > 0) {
    return params.timeline;
  }
  const metaTl = params.videoCode?.meta?.timeline;
  if (metaTl && metaTl.sentences.length > 0) {
    return metaTl;
  }

  const sceneNarrations =
    params.narrations && params.narrations.length > 0
      ? params.narrations
      : params.sceneDoc?.scenes.map((s) => s.narration).filter(Boolean);

  const rawText = (params.scriptText || params.promptText || '').trim();
  const hasSentences = Boolean(sceneNarrations && sceneNarrations.length > 0);
  if (!hasSentences && !rawText) {
    return params.timeline ?? metaTl ?? null;
  }

  const targetDuration =
    params.durationSec ??
    params.videoCode?.meta.totalDuration ??
    (params.sceneDoc ? params.sceneDoc.scenes.reduce((sum, s) => sum + s.duration, 0) : undefined);

  return buildScriptOnlyTimeline({
    ...(hasSentences ? { sentences: sceneNarrations } : { text: rawText }),
    ...(targetDuration && targetDuration >= 1 ? { targetDuration } : {}),
  });
}

function buildFallbackWords(sentence: VoiceTimelineSentence): VoiceTimelineWord[] {
  const tokens = sentence.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const total = Math.max(0.05, sentence.end - sentence.start);
  const weights = tokens.map((tok) => Math.max(2, tok.length));
  const sumWeight = weights.reduce((a, b) => a + b, 0) || tokens.length;
  let cursor = sentence.start;
  return tokens.map((tok, i) => {
    const isLast = i === tokens.length - 1;
    const wDur = isLast ? Math.max(0.01, sentence.end - cursor) : (total * weights[i]) / sumWeight;
    const wStart = cursor;
    const wEnd = isLast ? sentence.end : Math.min(sentence.end, cursor + wDur);
    cursor = wEnd;
    return {
      text: tok,
      start: wStart,
      end: Math.max(wStart, wEnd),
      approximate: true as const,
    };
  });
}

function groupWordsIntoSmartPhrases(words: VoiceTimelineWord[]): VoiceTimelineWord[][] {
  if (words.length <= 4) return words.length > 0 ? [words] : [];

  const chunks: VoiceTimelineWord[][] = [];
  let current: VoiceTimelineWord[] = [];
  let charCount = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const nextChars = charCount + (current.length > 0 ? 1 : 0) + w.text.length;
    const hitMaxWords = current.length >= 4;
    const hitMaxChars = current.length >= 2 && nextChars > 24;

    if (hitMaxWords || hitMaxChars) {
      chunks.push(current);
      current = [];
      charCount = 0;
    }

    current.push(w);
    charCount += (current.length > 1 ? 1 : 0) + w.text.length;

    const endsClause = /[,;:.!?।॥؟]$/.test(w.text) && current.length >= 2;
    if (endsClause && i < words.length - 1) {
      chunks.push(current);
      current = [];
      charCount = 0;
    }
  }

  if (current.length > 0) {
    if (current.length === 1 && chunks.length > 0 && chunks[chunks.length - 1].length <= 3) {
      chunks[chunks.length - 1].push(current[0]);
    } else {
      chunks.push(current);
    }
  }

  return chunks;
}

function findActiveSentence(
  timeline: VoiceTimeline,
  t: number
): VoiceTimelineSentence | null {
  const sentences = timeline.sentences;
  if (!Array.isArray(sentences) || sentences.length === 0) return null;
  if (!Number.isFinite(t) || t < 0 || timeline.duration <= 0 || t >= timeline.duration) {
    return null;
  }

  const lastIdx = sentences.length - 1;
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const isLast = i === lastIdx;
    const inStart = i === 0 && s.start <= 1e-6 ? t >= 0 : t >= s.start;
    const inEnd = isLast && s.end >= timeline.duration - 1e-6 ? t < timeline.duration : t < s.end;
    if (inStart && inEnd) {
      return s;
    }
  }
  return null;
}

export function getActiveCaptionCue(
  timeline: VoiceTimeline | null | undefined,
  t: number,
  mode: CaptionMode
): ActiveCaptionCue | null {
  if (mode === 'off' || !timeline) return null;
  const active = findActiveSentence(timeline, t);
  if (!active || !active.text.trim()) return null;

  if (mode === 'subtitle') {
    return {
      mode: 'subtitle',
      sentenceIndex: active.index,
      text: active.text.trim(),
      start: active.start,
      end: active.end,
      words: [],
      activeWordIndex: -1,
    };
  }

  const words =
    active.words && active.words.length > 0 ? active.words : buildFallbackWords(active);
  if (words.length === 0) {
    return {
      mode: 'smart',
      sentenceIndex: active.index,
      text: active.text.trim(),
      start: active.start,
      end: active.end,
      words: [],
      activeWordIndex: -1,
    };
  }

  const phrases = groupWordsIntoSmartPhrases(words);
  let activePhrase = phrases[phrases.length - 1];
  for (let p = 0; p < phrases.length; p++) {
    const chunk = phrases[p];
    const pStart = chunk[0].start;
    const pEnd = chunk[chunk.length - 1].end;
    const isLast = p === phrases.length - 1;
    if ((t >= pStart && t < pEnd) || (isLast && t >= pStart) || t < pStart) {
      activePhrase = chunk;
      break;
    }
  }

  let activeWordIdx = activePhrase.length - 1;
  for (let w = 0; w < activePhrase.length; w++) {
    const word = activePhrase[w];
    if (t < word.end || w === activePhrase.length - 1) {
      activeWordIdx = w;
      break;
    }
  }

  const cueWords: CaptionCueWord[] = activePhrase.map((w, idx) => ({
    text: w.text,
    start: w.start,
    end: w.end,
    isActive: idx === activeWordIdx,
    isSpoken: idx < activeWordIdx,
  }));

  return {
    mode: 'smart',
    sentenceIndex: active.index,
    text: activePhrase.map((w) => w.text).join(' '),
    start: activePhrase[0].start,
    end: activePhrase[activePhrase.length - 1].end,
    words: cueWords,
    activeWordIndex: activeWordIdx,
  };
}

function pickCaptionFontFamily(text: string): string {
  const lang = detectLanguageByUnicode(text);
  if (lang === 'bn') {
    return '"Noto Sans Bengali", "Hind Siliguri", "Inter", system-ui, sans-serif';
  }
  if (lang === 'hi') {
    return '"Noto Sans Devanagari", "Inter", system-ui, sans-serif';
  }
  if (lang === 'ar') {
    return '"Noto Naskh Arabic", "Inter", system-ui, sans-serif';
  }
  return '"Inter", "Noto Sans Bengali", system-ui, -apple-system, sans-serif';
}

function sizeMultiplier(size: CaptionSize): number {
  if (size === 'sm') return 0.86;
  if (size === 'lg') return 1.16;
  return 1.0;
}

function positionAnchorRatio(position: CaptionPosition, isPortrait: boolean): number {
  if (position === 'top') return isPortrait ? 0.14 : 0.12;
  if (position === 'center') return 0.5;
  return isPortrait ? 0.8 : 0.86;
}

function traceRoundedRect(
  ctx: CaptionDrawContext,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  if (
    typeof ctx.moveTo === 'function' &&
    typeof ctx.lineTo === 'function' &&
    typeof ctx.quadraticCurveTo === 'function'
  ) {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath?.();
    return;
  }
  ctx.rect?.(x, y, w, h);
}

function wrapSubtitleLines(
  ctx: CaptionDrawContext,
  text: string,
  maxWidth: number,
  maxLines = 3
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let cur = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${cur} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      cur = candidate;
    } else {
      lines.push(cur);
      cur = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [cur, ...words.slice(i + 1)].join(' ');
        cur = rest;
        break;
      }
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

function wrapSmartWords(
  ctx: CaptionDrawContext,
  words: CaptionCueWord[],
  maxWidth: number
): CaptionCueWord[][] {
  if (words.length === 0) return [];
  const lines: CaptionCueWord[][] = [];
  let cur: CaptionCueWord[] = [];

  for (const word of words) {
    const candidate = cur.length > 0 ? `${cur.map((w) => w.text).join(' ')} ${word.text}` : word.text;
    if (cur.length > 0 && ctx.measureText(candidate).width > maxWidth) {
      lines.push(cur);
      cur = [word];
    } else {
      cur.push(word);
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines.slice(0, 2);
}

/**
 * Deterministic Canvas2D caption overlay pass shared by PreviewPlayer and MP4 export (worker & main thread).
 * Strictly draws nothing (0 canvas calls) when mode is 'off'.
 */
export function drawCaptionOverlay(
  ctx: CaptionDrawContext,
  params: {
    width: number;
    height: number;
    t: number;
    timeline?: VoiceTimeline | null;
    captions?: Partial<CaptionSettings> | null;
  }
): { rendered: boolean; mode: CaptionMode; text?: string } {
  const cfg = normalizeCaptionSettings(params.captions);
  if (cfg.mode === 'off') {
    return { rendered: false, mode: 'off' };
  }
  if (
    !ctx ||
    !Number.isFinite(params.width) ||
    !Number.isFinite(params.height) ||
    params.width <= 0 ||
    params.height <= 0
  ) {
    return { rendered: false, mode: cfg.mode };
  }

  const cue = getActiveCaptionCue(params.timeline, params.t, cfg.mode);
  if (!cue) {
    return { rendered: false, mode: cfg.mode };
  }

  const { width, height } = params;
  const isPortrait = height >= width;
  const shortSide = Math.min(width, height);
  const scaleMult = sizeMultiplier(cfg.size);
  const fontFamily = pickCaptionFontFamily(cue.text);
  const maxBoxWidth = Math.max(120, width * (isPortrait ? 0.86 : 0.78));
  const anchorY = height * positionAnchorRatio(cfg.position, isPortrait);

  ctx.save();
  try {
    if (cue.mode === 'subtitle') {
      const fontSize = Math.round(
        Math.max(15, Math.min(44, shortSide * (isPortrait ? 0.038 : 0.044) * scaleMult))
      );
      const lineHeight = Math.round(fontSize * 1.32);
      const padX = Math.round(fontSize * 0.75);
      const padY = Math.round(fontSize * 0.48);

      ctx.font = `600 ${fontSize}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const lines = wrapSubtitleLines(ctx, cue.text, maxBoxWidth - padX * 2, 3);
      if (lines.length === 0) {
        return { rendered: false, mode: cfg.mode };
      }

      const maxLineW = lines.reduce(
        (maxW, line) => Math.max(maxW, ctx.measureText(line).width),
        0
      );
      const boxW = Math.min(maxBoxWidth, maxLineW + padX * 2);
      const boxH = lines.length * lineHeight + padY * 2;
      const boxX = (width - boxW) * 0.5;
      const clampedCenterY = Math.max(
        boxH * 0.5 + 16,
        Math.min(height - boxH * 0.5 - 16, anchorY)
      );
      const boxY = clampedCenterY - boxH * 0.5;

      traceRoundedRect(ctx, boxX, boxY, boxW, boxH, Math.round(fontSize * 0.55));
      ctx.fillStyle = 'rgba(9, 10, 14, 0.78)';
      ctx.fill();
      if (typeof ctx.stroke === 'function') {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = Math.max(1, width * 0.0014);
        ctx.stroke();
      }

      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, fontSize * 0.12);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillStyle = '#F8FAFC';

      for (let i = 0; i < lines.length; i++) {
        const lineY = boxY + padY + lineHeight * (i + 0.5);
        ctx.strokeText?.(lines[i], width * 0.5, lineY, maxBoxWidth - padX * 2);
        ctx.fillText(lines[i], width * 0.5, lineY, maxBoxWidth - padX * 2);
      }

      return { rendered: true, mode: 'subtitle', text: cue.text };
    }

    // Smart Caption mode: dynamic 2-4 word chunk with gold active-word highlight
    const fontSize = Math.round(
      Math.max(18, Math.min(54, shortSide * (isPortrait ? 0.048 : 0.052) * scaleMult))
    );
    const lineHeight = Math.round(fontSize * 1.38);
    const padX = Math.round(fontSize * 0.7);
    const padY = Math.round(fontSize * 0.45);
    const spaceW = Math.round(fontSize * 0.34);

    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const wordRows = wrapSmartWords(
      ctx,
      cue.words.length > 0
        ? cue.words
        : [{ text: cue.text, start: cue.start, end: cue.end, isActive: true, isSpoken: false }],
      maxBoxWidth - padX * 2
    );
    if (wordRows.length === 0) {
      return { rendered: false, mode: cfg.mode };
    }

    const rowMeasurements = wordRows.map((row) => {
      const widths = row.map((w) => ctx.measureText(w.text).width);
      const totalW =
        widths.reduce((sum, w) => sum + w, 0) + Math.max(0, row.length - 1) * spaceW;
      return { row, widths, totalW };
    });

    const maxRowW = rowMeasurements.reduce((m, r) => Math.max(m, r.totalW), 0);
    const boxW = Math.min(width * 0.92, maxRowW + padX * 2);
    const boxH = wordRows.length * lineHeight + padY * 2;
    const boxX = (width - boxW) * 0.5;
    const clampedCenterY = Math.max(
      boxH * 0.5 + 16,
      Math.min(height - boxH * 0.5 - 16, anchorY)
    );
    const boxY = clampedCenterY - boxH * 0.5;

    traceRoundedRect(ctx, boxX, boxY, boxW, boxH, Math.round(fontSize * 0.55));
    ctx.fillStyle = 'rgba(9, 10, 14, 0.82)';
    ctx.fill();
    if (typeof ctx.stroke === 'function') {
      ctx.strokeStyle = 'rgba(245, 196, 81, 0.28)';
      ctx.lineWidth = Math.max(1, width * 0.0016);
      ctx.stroke();
    }

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, fontSize * 0.14);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';

    for (let rIdx = 0; rIdx < rowMeasurements.length; rIdx++) {
      const { row, widths, totalW } = rowMeasurements[rIdx];
      const lineY = boxY + padY + lineHeight * (rIdx + 0.5);
      let cursorX = (width - totalW) * 0.5;

      for (let wIdx = 0; wIdx < row.length; wIdx++) {
        const word = row[wIdx];
        const wWidth = widths[wIdx];
        if (word.isActive) {
          const hlPadX = Math.round(fontSize * 0.2);
          const hlPadY = Math.round(fontSize * 0.16);
          traceRoundedRect(
            ctx,
            cursorX - hlPadX,
            lineY - fontSize * 0.5 - hlPadY * 0.5,
            wWidth + hlPadX * 2,
            fontSize + hlPadY,
            Math.round(fontSize * 0.28)
          );
          ctx.fillStyle = 'rgba(245, 196, 81, 0.2)';
          ctx.fill();
        }

        ctx.fillStyle = word.isActive
          ? '#F5C451'
          : word.isSpoken
            ? '#FFFFFF'
            : 'rgba(248, 250, 252, 0.76)';

        ctx.strokeText?.(word.text, cursorX, lineY);
        ctx.fillText(word.text, cursorX, lineY);
        cursorX += wWidth + spaceW;
      }
    }

    return { rendered: true, mode: 'smart', text: cue.text };
  } finally {
    ctx.restore();
  }
}
