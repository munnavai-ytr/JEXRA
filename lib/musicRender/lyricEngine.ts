import { buildApproxWordsForLine } from '@/lib/music/lyricSync';
import type {
  LyricLineTiming,
  LyricWordTiming,
  MusicLyricLanguage,
  MusicRatio,
  MusicTypographyStyle,
} from '@/lib/music/types';
import { buildMusicLyricFont } from './fonts';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function resolveLocaleForLanguage(language: MusicLyricLanguage): string {
  switch (language) {
    case 'bn':
      return 'bn-BD';
    case 'hi':
      return 'hi-IN';
    case 'en':
      return 'en-US';
    default:
      return 'en-US';
  }
}

/**
 * Splits a string into user-perceived grapheme clusters using Intl.Segmenter.
 * Guarantees Bengali (e.g. "ক্ষ", "স্ত", "্র") & Devanagari conjuncts are NEVER split mid-cluster.
 */
export function segmentGraphemes(
  text: string,
  language: MusicLyricLanguage = 'unknown'
): string[] {
  if (!text) return [];
  const IntlObj = Intl as unknown as {
    Segmenter?: new (
      locale?: string,
      opts?: { granularity: 'grapheme' | 'word' | 'sentence' }
    ) => { segment: (input: string) => Iterable<{ segment: string }> };
  };
  if (typeof IntlObj.Segmenter === 'function') {
    try {
      const seg = new IntlObj.Segmenter(resolveLocaleForLanguage(language), {
        granularity: 'grapheme',
      });
      return Array.from(seg.segment(text), (item) => item.segment);
    } catch {
      // Fallback below
    }
  }
  return Array.from(text);
}

/**
 * Returns timed word spans across [line.start, line.end].
 * If line.words is absent or empty, computes proportional timings weighted by character length.
 */
export function computeTimedWordsForLine(line: LyricLineTiming): LyricWordTiming[] {
  if (Array.isArray(line.words) && line.words.length > 0) {
    return line.words;
  }
  return buildApproxWordsForLine(line.text, line.start, line.end);
}

/**
 * Wraps lyric text into 1 or 2 balanced lines within maxWidth, stepping font size down if needed.
 * Never splits inside a Bengali/Hindi grapheme cluster.
 */
export function wrapTextToMaxTwoLines(params: {
  measureTextWidth: (candidate: string, sizePx: number) => number;
  text: string;
  maxWidth: number;
  baseSizePx: number;
  minSizePx: number;
  language: MusicLyricLanguage;
}): { lines: string[]; fontSizePx: number } {
  const { measureTextWidth, text, maxWidth, baseSizePx, minSizePx, language } = params;
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return { lines: [''], fontSizePx: baseSizePx };

  const words = clean.split(' ').filter(Boolean);

  for (let size = baseSizePx; size >= minSizePx; size -= 2) {
    if (measureTextWidth(clean, size) <= maxWidth) {
      return { lines: [clean], fontSizePx: size };
    }

    if (words.length >= 2) {
      // Find best split index balancing widths across 2 lines
      let bestSplit = -1;
      let bestDiff = Infinity;
      for (let i = 1; i < words.length; i++) {
        const l1 = words.slice(0, i).join(' ');
        const l2 = words.slice(i).join(' ');
        const w1 = measureTextWidth(l1, size);
        const w2 = measureTextWidth(l2, size);
        if (w1 <= maxWidth && w2 <= maxWidth) {
          const diff = Math.abs(w1 - w2);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestSplit = i;
          }
        }
      }
      if (bestSplit > 0) {
        return {
          lines: [
            words.slice(0, bestSplit).join(' '),
            words.slice(bestSplit).join(' '),
          ],
          fontSizePx: size,
        };
      }
    }
  }

  // Fallback at minSizePx: split greedily by words, or by grapheme clusters if single very long token
  const finalSize = minSizePx;
  if (words.length >= 2) {
    let split = 1;
    for (let i = 1; i < words.length; i++) {
      if (measureTextWidth(words.slice(0, i).join(' '), finalSize) <= maxWidth) {
        split = i;
      }
    }
    return {
      lines: [words.slice(0, split).join(' '), words.slice(split).join(' ')],
      fontSizePx: finalSize,
    };
  }

  const clusters = segmentGraphemes(clean, language);
  const mid = Math.max(1, Math.ceil(clusters.length / 2));
  return {
    lines: [clusters.slice(0, mid).join(''), clusters.slice(mid).join('')],
    fontSizePx: finalSize,
  };
}

export interface LyricContrastColors {
  isLightBg: boolean;
  primaryColor: string;
  secondaryColor: string;
  highlightColor: string;
  shadowColor: string;
  pillFill: string;
}

/**
 * Chooses lyric text colors, shadow, and optional soft scrim based on precomputed background zone luminance.
 */
export function chooseLyricContrastColors(
  bgLuminance: number,
  accentHex: string
): LyricContrastColors {
  const lum = clamp01(bgLuminance);
  const isLightBg = lum >= 0.56;
  const safeAccent = /^#[0-9a-f]{6}$/i.test(accentHex) ? accentHex : '#F5C451';

  if (isLightBg) {
    return {
      isLightBg: true,
      primaryColor: '#0B0D12',
      secondaryColor: 'rgba(11, 13, 18, 0.58)',
      highlightColor: safeAccent === '#FFFFFF' ? '#D97706' : safeAccent,
      shadowColor: 'rgba(255, 255, 255, 0.55)',
      pillFill: 'rgba(255, 255, 255, 0.72)',
    };
  }

  return {
    isLightBg: false,
    primaryColor: '#F8FAFC',
    secondaryColor: 'rgba(248, 250, 252, 0.52)',
    highlightColor: safeAccent,
    shadowColor: 'rgba(0, 0, 0, 0.78)',
    pillFill: 'rgba(7, 9, 14, 0.56)',
  };
}

function findActiveLine(
  lyricTiming: LyricLineTiming[],
  t: number
): { line: LyricLineTiming; nextLine: LyricLineTiming | null } | null {
  for (let i = 0; i < lyricTiming.length; i++) {
    const item = lyricTiming[i];
    if (t >= item.start - 0.18 && t <= item.end + 0.18) {
      return { line: item, nextLine: lyricTiming[i + 1] ?? null };
    }
  }
  return null;
}

/**
 * Draws synchronized kinetic lyrics onto ctx.
 * Immediately returns if lyricTiming is empty (never shows fake lyric bars).
 */
export function drawLyricsOverlay(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  lyricTiming: LyricLineTiming[];
  t: number;
  style: MusicTypographyStyle;
  accentHex: string;
  language: MusicLyricLanguage;
  ratio: MusicRatio;
  letterbox: boolean;
  bgLuminance: number;
  beatPulse: number;
  width: number;
  height: number;
}): void {
  const {
    ctx,
    lyricTiming,
    t,
    style,
    accentHex,
    language,
    ratio,
    letterbox,
    bgLuminance,
    beatPulse,
    width,
    height,
  } = params;

  if (!lyricTiming || lyricTiming.length === 0) {
    return;
  }

  const found = findActiveLine(lyricTiming, t);
  if (!found) return;

  const { line } = found;
  const lineSpan = Math.max(0.25, line.end - line.start);

  // Smooth fade envelope at line edges (<= 180ms)
  const fadeWindow = Math.min(0.18, lineSpan * 0.25);
  let fadeAlpha = 1;
  if (t < line.start) {
    fadeAlpha = clamp01((t - (line.start - 0.18)) / 0.18);
  } else if (t < line.start + fadeWindow) {
    fadeAlpha = 1;
  } else if (t > line.end) {
    fadeAlpha = clamp01(1 - (t - line.end) / 0.18);
  }
  if (fadeAlpha <= 0.01) return;

  const colors = chooseLyricContrastColors(bgLuminance, accentHex);

  const isPortrait = ratio === '9:16' || height > width;
  const safeBottomMarginPct = letterbox || isPortrait ? 0.2 : 0.18;
  const safeMaxWidth = width * (isPortrait ? 0.84 : 0.78);

  const baseScaleRef = Math.min(width, height);
  const rawBaseSize = Math.round(
    style === 'big-impact'
      ? baseScaleRef * 0.064
      : style === 'stacked-kinetic'
        ? baseScaleRef * 0.056
        : baseScaleRef * 0.05
  );
  const minSize = Math.max(18, Math.round(rawBaseSize * 0.68));
  const weight =
    style === 'big-impact' || style === 'stacked-kinetic'
      ? 800
      : style === 'line-fade' || style === 'handwritten-reveal'
        ? 600
        : 700;

  const measureFn = (candidate: string, sizePx: number) => {
    ctx.font = buildMusicLyricFont({
      weight,
      sizePx,
      style,
      language,
      text: candidate,
    });
    return ctx.measureText(candidate).width;
  };

  const displayText =
    style === 'big-impact' && language === 'en' ? line.text.toUpperCase() : line.text;

  const wrapped = wrapTextToMaxTwoLines({
    measureTextWidth: measureFn,
    text: displayText,
    maxWidth: safeMaxWidth,
    baseSizePx: rawBaseSize,
    minSizePx: minSize,
    language,
  });

  const fontSize = wrapped.fontSizePx;
  const lineHeight = Math.round(fontSize * 1.28);
  const totalBlockH = wrapped.lines.length * lineHeight;

  // Center of block sits safely above bottom danger zone and well below top 10%
  const safeBottomY = height * (1 - safeBottomMarginPct);
  const safeTopY = height * 0.12 + totalBlockH * 0.5;
  const blockCenterY = Math.max(
    safeTopY,
    style === 'big-impact'
      ? Math.min(safeBottomY - totalBlockH * 0.5, height * 0.74)
      : safeBottomY - totalBlockH * 0.5
  );

  const timedWords = computeTimedWordsForLine({
    ...line,
    text: displayText,
    words: undefined,
  });

  const lineProgress = clamp01((t - line.start) / lineSpan);
  const enterOffsetPx =
    style === 'line-fade'
      ? (1 - clamp01((t - (line.start - 0.18)) / 0.36)) * 10
      : 0;

  ctx.save();
  ctx.globalAlpha = fadeAlpha;
  ctx.textBaseline = 'middle';

  const fontStr = buildMusicLyricFont({
    weight,
    sizePx: fontSize,
    style,
    language,
    text: displayText,
  });
  ctx.font = fontStr;

  // Measure widest line for soft backing scrim on light/busy frames or big-impact/karaoke
  const maxMeasuredW = Math.max(
    ...wrapped.lines.map((l) => ctx.measureText(l).width),
    40
  );
  if (colors.isLightBg || style === 'big-impact' || style === 'karaoke-sweep') {
    const padX = Math.round(fontSize * 0.65);
    const padY = Math.round(fontSize * 0.32);
    const bx = width * 0.5 - maxMeasuredW * 0.5 - padX;
    const by = blockCenterY - totalBlockH * 0.5 - padY + enterOffsetPx;
    const bw = maxMeasuredW + padX * 2;
    const bh = totalBlockH + padY * 2;
    const rad = Math.min(18, Math.round(fontSize * 0.45));

    ctx.save();
    ctx.fillStyle = colors.pillFill;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, rad);
    ctx.fill();
    ctx.restore();
  }

  // Distribute timedWords across wrapped.lines by word count
  const lineTokenCounts = wrapped.lines.map((l) => l.split(/\s+/).filter(Boolean).length);
  let wordCursor = 0;

  for (let li = 0; li < wrapped.lines.length; li++) {
    const rowText = wrapped.lines[li];
    const rowY =
      blockCenterY -
      ((wrapped.lines.length - 1) * lineHeight) * 0.5 +
      li * lineHeight +
      enterOffsetPx;

    const rowWidth = ctx.measureText(rowText).width;
    const startX = width * 0.5 - rowWidth * 0.5;

    ctx.shadowColor = colors.shadowColor;
    ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.24));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2;

    if (style === 'line-fade') {
      ctx.textAlign = 'center';
      ctx.fillStyle = colors.primaryColor;
      ctx.fillText(rowText, width * 0.5, rowY);
      continue;
    }

    if (style === 'big-impact') {
      const impactScale =
        1 +
        Math.sin(Math.min(1, lineProgress * 3.5) * Math.PI) * 0.05 +
        (beatPulse - 1) * 0.8;
      ctx.save();
      ctx.translate(width * 0.5, rowY);
      ctx.scale(impactScale, impactScale);
      ctx.textAlign = 'center';
      ctx.fillStyle = colors.primaryColor;
      ctx.fillText(rowText, 0, 0);
      ctx.restore();
      continue;
    }

    if (style === 'neon-glow') {
      ctx.textAlign = 'center';
      ctx.save();
      ctx.shadowColor = colors.highlightColor;
      ctx.shadowBlur = Math.max(12, Math.round(fontSize * 0.52));
      ctx.fillStyle = colors.primaryColor;
      ctx.fillText(rowText, width * 0.5, rowY);
      ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.16));
      ctx.strokeStyle = colors.highlightColor;
      ctx.lineWidth = Math.max(1, fontSize * 0.032);
      ctx.strokeText(rowText, width * 0.5, rowY);
      ctx.restore();
      continue;
    }

    if (style === 'handwritten-reveal') {
      // Reveal strictly along grapheme clusters so conjunct ligatures render intact
      const fullClusters = segmentGraphemes(rowText, language);
      const revealSpan = clamp01(lineProgress / 0.85);
      const visibleCount = Math.max(1, Math.round(fullClusters.length * revealSpan));
      const clipWidth =
        visibleCount >= fullClusters.length
          ? rowWidth + 8
          : ctx.measureText(fullClusters.slice(0, visibleCount).join('')).width;

      ctx.save();
      ctx.textAlign = 'left';
      // Faint ghost under-line
      ctx.globalAlpha = fadeAlpha * 0.25;
      ctx.fillStyle = colors.secondaryColor;
      ctx.fillText(rowText, startX, rowY);

      ctx.beginPath();
      ctx.rect(startX - 4, rowY - lineHeight * 0.65, clipWidth + 8, lineHeight * 1.3);
      ctx.clip();
      ctx.globalAlpha = fadeAlpha;
      ctx.fillStyle = colors.primaryColor;
      ctx.fillText(rowText, startX, rowY);
      ctx.restore();
      continue;
    }

    if (style === 'karaoke-sweep') {
      // Base dim text + left-to-right sweep highlight matching current progress
      ctx.textAlign = 'left';
      ctx.fillStyle = colors.secondaryColor;
      ctx.fillText(rowText, startX, rowY);

      // Determine row sweep progress based on words assigned to this row
      const tokenCount = lineTokenCounts[li] || 1;
      const rowWords = timedWords.slice(wordCursor, wordCursor + tokenCount);
      wordCursor += tokenCount;

      const rowStartSec = rowWords[0]?.start ?? line.start;
      const rowEndSec = rowWords[rowWords.length - 1]?.end ?? line.end;
      const rowFrac = clamp01(
        (t - rowStartSec) / Math.max(0.12, rowEndSec - rowStartSec)
      );

      ctx.save();
      ctx.beginPath();
      ctx.rect(
        startX - 4,
        rowY - lineHeight * 0.65,
        (rowWidth + 8) * rowFrac,
        lineHeight * 1.3
      );
      ctx.clip();
      ctx.fillStyle = colors.highlightColor;
      ctx.fillText(rowText, startX, rowY);
      ctx.restore();
      continue;
    }

    // 'word-pop' or 'stacked-kinetic'
    const rowWords = rowText.split(' ').filter(Boolean);
    const spaceW = ctx.measureText(' ').width;
    let cursorX = startX;
    ctx.textAlign = 'left';

    for (let wi = 0; wi < rowWords.length; wi++) {
      const wText = rowWords[wi];
      const wordTiming = timedWords[wordCursor];
      wordCursor++;

      const wStart = wordTiming?.start ?? line.start;
      const wEnd = wordTiming?.end ?? line.end;
      const isActive = t >= wStart && t <= wEnd;
      const isPast = t > wEnd;

      const wordW = ctx.measureText(wText).width;
      let popScale = 1;
      if (isActive) {
        const wu = clamp01((t - wStart) / Math.max(0.08, wEnd - wStart));
        popScale =
          style === 'stacked-kinetic'
            ? 1.09 + Math.sin(wu * Math.PI) * 0.08
            : 1 + Math.sin(Math.min(1, wu * 2.2) * Math.PI) * 0.14;
      }

      const cx = cursorX + wordW * 0.5;
      const yJitter =
        style === 'stacked-kinetic' && isActive ? -(beatPulse - 1) * 140 - 3 : 0;

      ctx.save();
      ctx.translate(cx, rowY + yJitter);
      ctx.scale(popScale, popScale);
      ctx.textAlign = 'center';
      ctx.fillStyle = isActive
        ? colors.highlightColor
        : isPast
          ? colors.primaryColor
          : style === 'stacked-kinetic'
            ? colors.primaryColor
            : colors.secondaryColor;
      ctx.fillText(wText, 0, 0);
      ctx.restore();

      cursorX += wordW + spaceW;
    }
  }

  ctx.restore();
}
