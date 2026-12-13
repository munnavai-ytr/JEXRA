import { SceneLayer } from '@/lib/sceneSchema';
import { pickIcon } from '../iconPicker';
import { getLabels } from '../labels';
import { px, REFERENCE_S, sizeFor } from '../tokens';
import {
  BlueprintShot,
  Box,
  ComponentCompileContext,
  ComponentOutput,
  LayoutFamily,
  SceneKind,
  SceneTreeNode,
} from '../types';
import { countTextWords, truncateWordsCleanly } from '../wordBudget';
import {
  aspectY,
  boxCenter,
  clamp,
  ensureReadableColor,
  estimateWords,
  makeTextLayer,
  nextId,
  normalizeIconName,
} from './helpers';

export interface ExtractedShotContent {
  headline: string;
  sub: string;
  badge: string;
  author: string;
  icon: string | null;
  items: Array<{ title: string; desc?: string; label?: string }>;
  compareLeft: { title: string; text: string };
  compareRight: { title: string; text: string };
  stat: {
    value: number;
    prefix: string;
    suffix: string;
    label: string;
    decimals: number;
  };
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asStr(v: unknown): string {
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

function formatOrdinal(idx: number, lang: string): string {
  const n = idx + 1;
  const padded = n < 10 ? `0${n}` : `${n}`;
  if (lang === 'bn') {
    const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    return padded.replace(/\d/g, (d) => bn[Number(d)] ?? d);
  }
  return padded;
}

export function extractShotContent(shot: BlueprintShot, lang: string): ExtractedShotContent {
  const L = getLabels(lang);
  let headline = '';
  let sub = '';
  let badge = '';
  let author = '';
  let icon = '';
  const items: Array<{ title: string; desc?: string; label?: string }> = [];
  let compareLeft: { title: string; text: string } | null = null;
  let compareRight: { title: string; text: string } | null = null;
  let stat: ExtractedShotContent['stat'] | null = null;

  const walk = (node: SceneTreeNode | undefined) => {
    if (!node) return;
    const n = (node.n || '').trim().toLowerCase();
    const p = asObj(node.p);

    if (n === 'title' && !headline) {
      headline = asStr(p.text || p.title);
    } else if (n === 'quote') {
      if (!headline) headline = asStr(p.text || p.quote);
      if (!author) author = asStr(p.author);
    } else if ((n === 'text' || n === 'caption') && !sub) {
      sub = asStr(p.text || p.body || p.label);
    } else if (n === 'badge' && !badge) {
      badge = asStr(p.text || p.label);
    } else if (n === 'icon' && !icon) {
      icon = asStr(p.name || p.icon);
    } else if (n === 'number' && !stat) {
      const rawVal = Number(p.value ?? p.to ?? 100);
      const val = Number.isFinite(rawVal) ? rawVal : 100;
      const decimals = Number.isInteger(p.decimals)
        ? clamp(Number(p.decimals), 0, 2)
        : val % 1 !== 0
          ? 1
          : 0;
      stat = {
        value: val,
        prefix: asStr(p.prefix),
        suffix: asStr(p.suffix),
        label: asStr(p.label),
        decimals,
      };
    } else if (n === 'compare' || n === 'thumbnail-compare') {
      const l = asObj(p.left);
      const r = asObj(p.right);
      compareLeft = {
        title: asStr(l.title || p.aTitle || p.aLabel) || L.before,
        text: asStr(l.text || l.body || p.aText) || L.oldApproach,
      };
      compareRight = {
        title: asStr(r.title || p.bTitle || p.bLabel) || L.after,
        text: asStr(r.text || r.body || p.bText) || L.betterApproach,
      };
    } else if (n === 'steps' || n === 'checklist' || n === 'timeline' || n === 'pill-list' || n === 'stat-grid') {
      const raw = Array.isArray(p.items) ? p.items : [];
      for (const it of raw) {
        if (typeof it === 'string' && it.trim()) {
          items.push({ title: it.trim() });
        } else if (it && typeof it === 'object') {
          const o = it as Record<string, unknown>;
          const val = asStr(o.value);
          const lbl = asStr(o.label);
          const tit = asStr(o.title || o.text || o.label) || (val ? `${val}${lbl ? ` ${lbl}` : ''}` : '');
          const desc = asStr(o.desc || o.subtitle);
          if (tit) items.push({ title: tit, ...(desc ? { desc } : {}), ...(lbl ? { label: lbl } : {}) });
        }
      }
    } else if (n === 'flow') {
      const nodes = Array.isArray(p.nodes) ? p.nodes : Array.isArray(p.items) ? p.items : [];
      for (const it of nodes) {
        const s = typeof it === 'string' ? it.trim() : asStr(asObj(it).label || asObj(it).title || asObj(it).text);
        if (s) items.push({ title: s });
      }
    } else if (n === 'card') {
      const t = asStr(p.title);
      const txt = asStr(p.text);
      if (t) items.push({ title: t, ...(txt ? { desc: txt } : {}) });
    }

    if (Array.isArray(node.c)) {
      for (const ch of node.c) walk(ch);
    }
  };

  walk(shot.tree);

  const slots = asObj(shot.slots);
  if (!headline) {
    headline =
      asStr(slots.h) ||
      truncateWordsCleanly(asStr(shot.say), 10) ||
      L.keyIdea;
  }
  if (!sub) sub = asStr(slots.sub);
  if (!author) author = asStr(slots.by);
  const rawSlotIcon = String(slots.icon || '').trim().toLowerCase();
  let resolvedIcon: string | null = icon ? normalizeIconName(icon) || null : null;
  if (!resolvedIcon && rawSlotIcon !== 'none') {
    const slotIco = normalizeIconName(slots.icon);
    if (slotIco) {
      resolvedIcon = slotIco;
    } else {
      resolvedIcon = pickIcon(`${headline} ${sub} ${shot.say}`, {
        lang,
        kind: shot.k as SceneKind,
      }).name;
    }
  }

  if (items.length === 0 && Array.isArray(slots.items)) {
    for (const it of slots.items) {
      if (typeof it === 'string' && it.trim()) items.push({ title: it.trim() });
      else if (it && typeof it === 'object') {
        const o = it as Record<string, unknown>;
        const tit = asStr(o.t || o.title || o.label || o.text);
        const desc = asStr(o.d || o.desc);
        const lbl = asStr(o.l || o.label);
        if (tit) items.push({ title: tit, ...(desc ? { desc } : {}), ...(lbl ? { label: lbl } : {}) });
      }
    }
  }

  if (items.length === 0 && (shot.k === 'gallery' || shot.k === 'split')) {
    const fallbackTexts: string[] = [];
    const gatherTexts = (node: SceneTreeNode | undefined) => {
      if (!node) return;
      const p = asObj(node.p);
      const s = asStr(p.text || p.title);
      if (s && !fallbackTexts.includes(s)) fallbackTexts.push(s);
      if (Array.isArray(node.c)) node.c.forEach(gatherTexts);
    };
    gatherTexts(shot.tree);
    for (const ft of fallbackTexts.slice(0, 4)) {
      items.push({ title: ft });
    }
  }

  if (!compareLeft || !compareRight) {
    const a = asObj(slots.a);
    const b = asObj(slots.b);
    const aItems = Array.isArray(a.items) ? a.items.map(String).filter(Boolean) : [];
    const bItems = Array.isArray(b.items) ? b.items.map(String).filter(Boolean) : [];
    compareLeft = {
      title: asStr(a.t) || L.before,
      text: aItems.join(' · ') || sub || L.oldApproach,
    };
    compareRight = {
      title: asStr(b.t) || L.after,
      text: bItems.join(' · ') || headline || L.betterApproach,
    };
  }

  if (!stat) {
    const rawV = Number(slots.v);
    const numMatch = /(^|[^\d])(\d+(?:\.\d+)?)([%xXkKmM+]*)/.exec(`${headline} ${shot.say}`);
    const val = Number.isFinite(rawV) ? rawV : numMatch ? Number(numMatch[2]) : 3;
    stat = {
      value: val,
      prefix: asStr(slots.pre),
      suffix: asStr(slots.suf) || (numMatch?.[3] ?? ''),
      label: asStr(slots.label) || sub || headline,
      decimals: val % 1 !== 0 ? 1 : 0,
    };
  }

  return {
    headline,
    sub,
    badge,
    author,
    icon: resolvedIcon,
    items: items.slice(0, 4),
    compareLeft,
    compareRight,
    stat,
  };
}

function posterHeadlineFont(ctx: ComponentCompileContext, text: string, box: Box): number {
  const raw = Math.max(
    px(0.096),
    Math.round(sizeFor('headline-xl', ctx, box) * (ctx.width < ctx.height ? 1.04 : 1.08))
  );
  const words = estimateWords(text);
  // Keep poster headlines solidly >= 0.092 S while fitting multi-word lines comfortably inside safe margins
  if (words > 8) return Math.max(px(0.092), Math.round(raw * 0.92));
  return raw;
}

function buildPosterFamily(
  variantIndex: number,
  shot: BlueprintShot,
  ctx: ComponentCompileContext
): ComponentOutput {
  const L = getLabels(ctx.language);
  const content = extractShotContent(shot, ctx.language);
  const start = ctx.delay;
  const isPortrait = ctx.width < ctx.height;
  const v = ((variantIndex % 3) + 3) % 3;
  const heroScale = clamp(ctx.heroScale ?? 1, 1, 1.3);
  const bgColor = ctx.look.bg[0];
  const primaryAccent = ensureReadableColor(ctx.look.accent, bgColor, 3.0, ctx.look.accent);
  const altAccent = ensureReadableColor(ctx.look.accent2, bgColor, 3.0, ctx.look.accent2);

  const layers: SceneLayer[] = [];

  // 1) Huge translucent hero glyph behind text (>= 0.90 S) ONLY when a confident icon matched
  if (content.icon) {
    const glyphSize = Math.max(px(0.92), Math.round(px(0.96) * heroScale));
    const glyphX = v === 0 ? 0.5 : v === 1 ? (isPortrait ? 0.68 : 0.76) : isPortrait ? 0.34 : 0.24;
    const glyphY = v === 2 ? 0.52 : 0.48;
    layers.push({
      id: nextId(ctx, 'poster_glyph'),
      type: 'icon',
      name: content.icon,
      size: glyphSize,
      color: v === 1 ? altAccent : primaryAccent,
      opacity: ctx.look.isLight ? 0.14 : 0.18,
      x: glyphX,
      y: glyphY,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [
        { preset: 'popIn', start, duration: 0.45, easing: 'backOut' },
        { preset: 'float', start: start + 0.2, duration: 2.2, easing: 'easeInOut' },
      ],
    });
  } else {
    layers.push({
      id: nextId(ctx, 'poster_ring'),
      type: 'shape',
      shape: 'circle',
      x: 0.5,
      y: 0.5,
      w: isPortrait ? 0.64 : 0.38,
      h: aspectY(isPortrait ? 0.64 : 0.38, ctx.width, ctx.height),
      fill: 'transparent',
      stroke: v === 1 ? altAccent : primaryAccent,
      strokeWidth: sizeFor('stroke-thin', ctx),
      opacity: ctx.look.isLight ? 0.16 : 0.2,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [
        { preset: 'popIn', start, duration: 0.45, easing: 'backOut' },
        { preset: 'float', start: start + 0.2, duration: 2.2, easing: 'easeInOut' },
      ],
    });
  }

  // 2) Bold open accent geometric mark (no enclosing card!)
  if (v === 1) {
    layers.push({
      id: nextId(ctx, 'poster_accent'),
      type: 'shape',
      shape: 'rect',
      x: 0.098,
      y: 0.5,
      w: isPortrait ? 0.022 : 0.014,
      h: 0.54,
      fill: ctx.look.accent,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'growBar', start, duration: 0.5, easing: 'easeOut' }],
    });
  } else if (v === 2) {
    layers.push({
      id: nextId(ctx, 'poster_accent'),
      type: 'shape',
      shape: 'rect',
      x: 0.5,
      y: 0.14,
      w: isPortrait ? 0.28 : 0.18,
      h: 0.016,
      fill: ctx.look.accent,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'growBar', start, duration: 0.45, easing: 'easeOut' }],
    });
    layers.push({
      id: nextId(ctx, 'poster_rule'),
      type: 'shape',
      shape: 'rect',
      x: 0.5,
      y: 0.85,
      w: isPortrait ? 0.16 : 0.11,
      h: 0.008,
      fill: ctx.look.accent2,
      anchor: 'center',
      start: start + 0.08,
      end: ctx.duration,
      animations: [{ preset: 'growBar', start: start + 0.08, duration: 0.45, easing: 'easeOut' }],
    });
  } else {
    layers.push({
      id: nextId(ctx, 'poster_accent'),
      type: 'shape',
      shape: 'circle',
      x: 0.84,
      y: 0.2,
      w: isPortrait ? 0.28 : 0.18,
      h: aspectY(isPortrait ? 0.28 : 0.18, ctx.width, ctx.height),
      fill: ctx.look.accent2,
      opacity: 0.24,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'popIn', start, duration: 0.45, easing: 'backOut' }],
    });
    layers.push({
      id: nextId(ctx, 'poster_bar'),
      type: 'shape',
      shape: 'rect',
      x: 0.5,
      y: 0.18,
      w: isPortrait ? 0.24 : 0.16,
      h: 0.014,
      fill: ctx.look.accent,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'growBar', start, duration: 0.45, easing: 'easeOut' }],
    });
  }

  // 3) Kicker caption (plain typographic kicker — no card pill!)
  const kickerText = content.badge || (shot.k === 'cta' ? L.takeAction : '');
  const leftAlign = v === 1;
  const textX = leftAlign ? 0.145 : 0.09;
  const textW = leftAlign ? 0.76 : 0.82;
  const align = leftAlign ? 'left' : 'center';

  if (kickerText) {
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'cap_poster',
        text: kickerText,
        box: { x: textX, y: 0.2, w: textW, h: 0.08 },
        fontSize: sizeFor('caption', ctx),
        fontWeight: '800',
        color: ensureReadableColor(ctx.look.accent, bgColor, 4.5, ctx.look.text),
        align,
        start: start + 0.04,
        preset: 'slideRight',
        bgForContrast: bgColor,
      })
    );
  }

  // 4) Giant full-bleed poster headline (>= 0.09 S)
  const subText =
    shot.k === 'quote'
      ? content.author
        ? `— ${content.author}`
        : ''
      : content.sub && content.sub !== content.headline
        ? content.sub
        : '';
  const headText =
    shot.k === 'quote'
      ? `"${content.headline.replace(/^["']|["']$/g, '')}"`
      : content.headline;
  const headBox: Box = {
    x: textX,
    y: kickerText ? (subText ? 0.3 : 0.34) : subText ? 0.22 : 0.28,
    w: textW,
    h: subText ? 0.36 : 0.44,
  };
  const headFont = posterHeadlineFont(ctx, headText, headBox);
  layers.push(
    makeTextLayer(ctx, {
      idPrefix: 'title_poster',
      text: headText,
      box: headBox,
      fontSize: headFont,
      fontWeight: '900',
      color: ctx.look.text,
      align,
      italic: shot.k === 'quote',
      start: start + 0.07,
      preset: headText.includes('**') ? 'highlightSweep' : 'wordByWord',
      bgForContrast: bgColor,
      extraAnimations: [
        {
          preset: 'pulse',
          start: clamp(start + 0.6, 0.35, Math.max(0.4, ctx.duration - 0.85)),
          duration: 0.45,
          easing: 'easeInOut',
        },
      ],
    })
  );

  // 5) Optional supporting line (never overlapping headline)
  if (subText) {
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: shot.k === 'quote' ? 'quote_auth' : 'text_poster',
        text: subText,
        box: { x: textX, y: 0.67, w: textW, h: 0.16 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '600',
        color: ensureReadableColor(
          shot.k === 'quote' ? ctx.look.accent : ctx.look.muted,
          bgColor,
          4.5,
          ctx.look.text
        ),
        align,
        start: start + 0.16,
        preset: 'slideUp',
        bgForContrast: bgColor,
      })
    );
  }

  // Fallback sub-list for gallery/split in poster variant
  if (!subText && content.items.length > 0 && (shot.k === 'gallery' || shot.k === 'split')) {
    const summaryLine = content.items.map((it) => it.title).slice(0, 3).join('  ·  ');
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'text_poster',
        text: summaryLine,
        box: { x: textX, y: 0.68, w: textW, h: 0.15 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '600',
        color: ensureReadableColor(ctx.look.muted, bgColor, 4.5, ctx.look.text),
        align,
        start: start + 0.16,
        preset: 'slideUp',
        bgForContrast: bgColor,
      })
    );
  }

  return {
    layers,
    minDuration: 2.5,
    readingWords: estimateWords(`${headText} ${subText} ${kickerText}`),
  };
}

function buildNumeralListFamily(
  variantIndex: number,
  shot: BlueprintShot,
  ctx: ComponentCompileContext
): ComponentOutput {
  const L = getLabels(ctx.language);
  const content = extractShotContent(shot, ctx.language);
  const start = ctx.delay;
  const v = ((variantIndex % 3) + 3) % 3;
  const bgColor = ctx.look.bg[0];
  const rawItems =
    content.items.length > 0
      ? content.items
      : [
          { title: content.headline },
          ...(content.sub ? [{ title: content.sub }] : [{ title: L.clearStep }]),
        ];

  const exceedsItemCount = rawItems.length > 3;
  const exceedsWordLimit = rawItems.some((it) => {
    const rawStr = it.desc
      ? `${it.title} — ${it.desc}`
      : it.label && it.label !== it.title
        ? `${it.label}: ${it.title}`
        : it.title;
    return countTextWords(rawStr) > 12;
  });
  if (exceedsItemCount || exceedsWordLimit) {
    if (shot.k === 'compare') {
      return buildVersusFamily(variantIndex, shot, ctx);
    }
    return buildPosterFamily(variantIndex, shot, ctx);
  }

  const items = rawItems.slice(0, 3);
  const layers: SceneLayer[] = [];
  let words = estimateWords(content.headline);

  // Top headline (no card)
  layers.push(
    makeTextLayer(ctx, {
      idPrefix: 'title_numlist',
      text: content.headline,
      box: { x: 0.085, y: 0.09, w: 0.83, h: 0.14 },
      fontSize: sizeFor('headline-md', ctx),
      fontWeight: '800',
      color: ctx.look.text,
      align: 'left',
      start,
      preset: content.headline.includes('**') ? 'highlightSweep' : 'wordByWord',
      bgForContrast: bgColor,
    })
  );

  // Accent rule under heading
  layers.push({
    id: nextId(ctx, 'div_numlist_hdr'),
    type: 'line',
    x: 0.5,
    y: 0.245,
    w: 0.83,
    h: 0.006,
    fill: ctx.look.accent,
    anchor: 'center',
    start: start + 0.05,
    end: ctx.duration,
    animations: [{ preset: 'drawOn', start: start + 0.05, duration: 0.45, easing: 'easeOut' }],
  });

  const listTop = 0.27;
  const listH = Math.min(0.62, items.length * 0.165);
  const rowH = listH / items.length;
  const numRight = v === 2;

  if (v === 1) {
    layers.push({
      id: nextId(ctx, 'tl_line'),
      type: 'line',
      x: 0.145,
      y: listTop + rowH * 0.35,
      x2: 0.145,
      y2: listTop + listH - rowH * 0.35,
      stroke: ctx.look.accent,
      strokeWidth: sizeFor('stroke-thin', ctx),
      opacity: 0.55,
      start: start + 0.08,
      end: ctx.duration,
      animations: [{ preset: 'drawOn', start: start + 0.08, duration: 0.65, easing: 'easeOut' }],
    });
  }

  items.forEach((it, idx) => {
    const rowDelay = clamp(start + 0.09 + idx * 0.085, 0.08, Math.max(0.2, ctx.duration - 0.6));
    const ry = listTop + idx * rowH;
    const itemText = it.desc ? `${it.title} — ${it.desc}` : it.label && it.label !== it.title ? `${it.label}: ${it.title}` : it.title;
    words += estimateWords(itemText);

    const numStr = formatOrdinal(idx, ctx.language);
    const numColor = ensureReadableColor(
      idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2,
      bgColor,
      4.5,
      ctx.look.text
    );

    const numBox: Box = numRight
      ? { x: 0.685, y: ry + 0.01, w: 0.23, h: rowH - 0.02 }
      : { x: 0.088, y: ry + 0.01, w: 0.23, h: rowH - 0.02 };

    const txtBox: Box = numRight
      ? { x: 0.088, y: ry + 0.01, w: 0.68, h: rowH - 0.02 }
      : { x: 0.235, y: ry + 0.01, w: 0.68, h: rowH - 0.02 };

    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'numlist_num',
        text: numStr,
        box: numBox,
        fontSize: sizeFor('headline-md', ctx),
        fontWeight: '900',
        color: numColor,
        align: numRight ? 'right' : 'left',
        start: rowDelay,
        preset: 'popIn',
        bgForContrast: bgColor,
        ...(idx === 0
          ? {
              extraAnimations: [
                {
                  preset: 'pulse',
                  start: clamp(rowDelay + 0.55, 0.4, Math.max(0.45, ctx.duration - 0.85)),
                  duration: 0.45,
                  easing: 'easeInOut',
                },
              ],
            }
          : {}),
      })
    );

    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'numlist_txt',
        text: itemText,
        box: txtBox,
        fontSize: sizeFor('body', ctx),
        fontWeight: '700',
        color: ctx.look.text,
        align: 'left',
        start: rowDelay + 0.04,
        preset: 'slideRight',
        bgForContrast: bgColor,
      })
    );

    if (idx < items.length - 1) {
      layers.push({
        id: nextId(ctx, 'div_numlist'),
        type: 'line',
        x: 0.5,
        y: ry + rowH - 0.005,
        w: 0.83,
        h: 0.003,
        fill: ctx.look.line,
        opacity: 0.72,
        anchor: 'center',
        start: rowDelay + 0.06,
        end: ctx.duration,
        animations: [{ preset: 'drawOn', start: rowDelay + 0.06, duration: 0.35, easing: 'easeOut' }],
      });
    }
  });

  return {
    layers,
    minDuration: Math.max(2.9, 1.4 + items.length * 0.45),
    readingWords: words,
  };
}

function buildVersusFamily(
  variantIndex: number,
  shot: BlueprintShot,
  ctx: ComponentCompileContext
): ComponentOutput {
  const L = getLabels(ctx.language);
  const content = extractShotContent(shot, ctx.language);
  const start = ctx.delay;
  const isPortrait = ctx.width < ctx.height;
  const v = ((variantIndex % 3) + 3) % 3;
  const bgColor = ctx.look.bg[0];
  const blockFill = v === 1 ? ctx.look.accent : ctx.look.surface3;
  const flipped = v === 2;
  const layers: SceneLayer[] = [];

  // Full-bleed open color blocks (no card borders!)
  if (isPortrait) {
    const topBox: Box = { x: 0.08, y: 0.1, w: 0.84, h: 0.34 };
    const botBox: Box = { x: 0.08, y: 0.56, w: 0.84, h: 0.34 };
    const blockY = flipped ? 0.25 : 0.75;
    const accentStripeY = flipped ? 0.99 : 0.01;
    const blockBgA = flipped ? blockFill : bgColor;
    const blockBgB = flipped ? bgColor : blockFill;

    layers.push({
      id: nextId(ctx, 'vs_zone'),
      type: 'shape',
      shape: 'rect',
      x: 0.5,
      y: blockY,
      w: 1.0,
      h: 0.5,
      fill: blockFill,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'slideUp', start, duration: 0.42, easing: 'easeOut' }],
    });
    layers.push({
      id: nextId(ctx, 'vs_stripe'),
      type: 'shape',
      shape: 'rect',
      x: 0.5,
      y: accentStripeY,
      w: 1.0,
      h: 0.02,
      fill: ctx.look.accent2,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'growBar', start, duration: 0.4, easing: 'easeOut' }],
    });

    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'cmp_at',
        text: content.compareLeft.title,
        box: { x: topBox.x, y: topBox.y, w: topBox.w, h: topBox.h * 0.42 },
        fontSize: sizeFor('headline-md', ctx),
        fontWeight: '900',
        color: ensureReadableColor(ctx.look.accent2, blockBgA, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.06,
        preset: 'wordByWord',
        bgForContrast: blockBgA,
      }),
      makeTextLayer(ctx, {
        idPrefix: 'cmp_ab',
        text: content.compareLeft.text,
        box: { x: topBox.x, y: topBox.y + topBox.h * 0.44, w: topBox.w, h: topBox.h * 0.52 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '600',
        color: ensureReadableColor(ctx.look.text, blockBgA, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.14,
        preset: 'fadeIn',
        bgForContrast: blockBgA,
      }),
      makeTextLayer(ctx, {
        idPrefix: 'cmp_bt',
        text: content.compareRight.title,
        box: { x: botBox.x, y: botBox.y, w: botBox.w, h: botBox.h * 0.42 },
        fontSize: sizeFor('headline-md', ctx),
        fontWeight: '900',
        color: ensureReadableColor(ctx.look.accent, blockBgB, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.22,
        preset: 'wordByWord',
        bgForContrast: blockBgB,
      }),
      makeTextLayer(ctx, {
        idPrefix: 'cmp_bb',
        text: content.compareRight.text,
        box: { x: botBox.x, y: botBox.y + botBox.h * 0.44, w: botBox.w, h: botBox.h * 0.52 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '700',
        color: ensureReadableColor(ctx.look.text, blockBgB, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.28,
        preset: 'fadeIn',
        bgForContrast: blockBgB,
      })
    );
  } else {
    const leftBox: Box = { x: 0.08, y: 0.18, w: 0.37, h: 0.64 };
    const rightBox: Box = { x: 0.55, y: 0.18, w: 0.37, h: 0.64 };
    const blockX = flipped ? 0.25 : 0.75;
    const stripeX = flipped ? 0.992 : 0.008;
    const blockBgA = flipped ? blockFill : bgColor;
    const blockBgB = flipped ? bgColor : blockFill;

    layers.push({
      id: nextId(ctx, 'vs_zone'),
      type: 'shape',
      shape: 'rect',
      x: blockX,
      y: 0.5,
      w: 0.5,
      h: 1.0,
      fill: blockFill,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'slideRight', start, duration: 0.42, easing: 'easeOut' }],
    });
    layers.push({
      id: nextId(ctx, 'vs_stripe'),
      type: 'shape',
      shape: 'rect',
      x: stripeX,
      y: 0.5,
      w: 0.016,
      h: 1.0,
      fill: ctx.look.accent2,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'growBar', start, duration: 0.4, easing: 'easeOut' }],
    });

    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'cmp_at',
        text: content.compareLeft.title,
        box: { x: leftBox.x, y: leftBox.y, w: leftBox.w, h: leftBox.h * 0.4 },
        fontSize: sizeFor('headline-md', ctx),
        fontWeight: '900',
        color: ensureReadableColor(ctx.look.accent2, blockBgA, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.06,
        preset: 'wordByWord',
        bgForContrast: blockBgA,
      }),
      makeTextLayer(ctx, {
        idPrefix: 'cmp_ab',
        text: content.compareLeft.text,
        box: { x: leftBox.x, y: leftBox.y + leftBox.h * 0.42, w: leftBox.w, h: leftBox.h * 0.54 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '600',
        color: ensureReadableColor(ctx.look.text, blockBgA, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.14,
        preset: 'fadeIn',
        bgForContrast: blockBgA,
      }),
      makeTextLayer(ctx, {
        idPrefix: 'cmp_bt',
        text: content.compareRight.title,
        box: { x: rightBox.x, y: rightBox.y, w: rightBox.w, h: rightBox.h * 0.4 },
        fontSize: sizeFor('headline-md', ctx),
        fontWeight: '900',
        color: ensureReadableColor(ctx.look.accent, blockBgB, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.22,
        preset: 'wordByWord',
        bgForContrast: blockBgB,
      }),
      makeTextLayer(ctx, {
        idPrefix: 'cmp_bb',
        text: content.compareRight.text,
        box: { x: rightBox.x, y: rightBox.y + rightBox.h * 0.42, w: rightBox.w, h: rightBox.h * 0.54 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '700',
        color: ensureReadableColor(ctx.look.text, blockBgB, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.28,
        preset: 'fadeIn',
        bgForContrast: blockBgB,
      })
    );
  }

  const badgeFill = v === 1 ? ctx.look.accent2 : ctx.look.accent;
  const vsW = isPortrait ? 0.115 : 0.08;
  layers.push(
    {
      id: nextId(ctx, 'cmp_vs_bg'),
      type: 'shape',
      shape: 'circle',
      x: 0.5,
      y: 0.5,
      w: vsW,
      h: aspectY(vsW, ctx.width, ctx.height),
      fill: badgeFill,
      anchor: 'center',
      start: start + 0.14,
      end: ctx.duration,
      animations: [
        { preset: 'popIn', start: start + 0.14, duration: 0.35, easing: 'backOut' },
        {
          preset: 'pulse',
          start: clamp(start + 0.6, 0.35, Math.max(0.4, ctx.duration - 0.85)),
          duration: 0.45,
          easing: 'easeInOut',
        },
      ],
    },
    makeTextLayer(ctx, {
      idPrefix: 'cmp_vs',
      text: L.vs,
      box: { x: 0.45, y: 0.465, w: 0.1, h: 0.07 },
      fontSize: sizeFor('caption', ctx),
      fontWeight: '900',
      color: ensureReadableColor('#09090B', badgeFill, 4.5, '#FFFFFF'),
      align: 'center',
      start: start + 0.18,
      preset: 'popIn',
      bgForContrast: badgeFill,
    })
  );

  return {
    layers,
    minDuration: 3.1,
    readingWords: estimateWords(
      `${content.compareLeft.title} ${content.compareLeft.text} ${content.compareRight.title} ${content.compareRight.text}`
    ),
  };
}

function buildStatPosterFamily(
  variantIndex: number,
  shot: BlueprintShot,
  ctx: ComponentCompileContext
): ComponentOutput {
  const content = extractShotContent(shot, ctx.language);
  const start = ctx.delay;
  const isPortrait = ctx.width < ctx.height;
  const v = ((variantIndex % 3) + 3) % 3;
  const bgColor = ctx.look.bg[0];
  const heroScale = clamp(ctx.heroScale ?? 1, 1, 1.25);

  // Giant numeral >= 0.20 S (calibrates to >= 216px at 1080)
  const statFont = Math.max(px(0.215), Math.round(px(0.22) * heroScale));
  const numStr = `${content.stat.prefix}${content.stat.value}${content.stat.suffix}`;
  const numColor = ensureReadableColor(ctx.look.accent, bgColor, 4.5, ctx.look.text);

  const layers: SceneLayer[] = content.icon
    ? [
        {
          id: nextId(ctx, 'stat_glyph'),
          type: 'icon',
          name: content.icon,
          size: Math.max(px(0.58), Math.round(px(0.68) * heroScale)),
          color: ctx.look.accent2,
          opacity: ctx.look.isLight ? 0.15 : 0.19,
          x: v === 1 ? 0.5 : isPortrait ? 0.5 : 0.72,
          y: 0.44,
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [
            { preset: 'popIn', start, duration: 0.42, easing: 'backOut' },
            { preset: 'float', start: start + 0.18, duration: 2.0, easing: 'easeInOut' },
          ],
        },
      ]
    : [
        {
          id: nextId(ctx, 'poster_ring'),
          type: 'shape',
          shape: 'circle',
          x: 0.5,
          y: 0.44,
          w: isPortrait ? 0.54 : 0.34,
          h: aspectY(isPortrait ? 0.54 : 0.34, ctx.width, ctx.height),
          fill: 'transparent',
          stroke: ctx.look.accent2,
          strokeWidth: sizeFor('stroke-thin', ctx),
          opacity: ctx.look.isLight ? 0.16 : 0.2,
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [
            { preset: 'popIn', start, duration: 0.42, easing: 'backOut' },
            { preset: 'float', start: start + 0.18, duration: 2.0, easing: 'easeInOut' },
          ],
        },
      ];

  // Top corner accent block to keep clean architectural weight without card wrapper
  layers.push({
    id: nextId(ctx, 'poster_accent'),
    type: 'shape',
    shape: 'circle',
    x: 0.14,
    y: 0.18,
    w: isPortrait ? 0.24 : 0.16,
    h: aspectY(isPortrait ? 0.24 : 0.16, ctx.width, ctx.height),
    fill: ctx.look.accent,
    opacity: 0.18,
    anchor: 'center',
    start,
    end: ctx.duration,
    animations: [{ preset: 'popIn', start, duration: 0.4, easing: 'backOut' }],
  });

  if (content.badge) {
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'cap_stat',
        text: content.badge,
        box: { x: 0.1, y: 0.15, w: 0.8, h: 0.08 },
        fontSize: sizeFor('caption', ctx),
        fontWeight: '800',
        color: ensureReadableColor(ctx.look.accent2, bgColor, 4.5, ctx.look.text),
        align: 'center',
        start: start + 0.04,
        preset: 'fadeIn',
        bgForContrast: bgColor,
      })
    );
  }

  layers.push({
    id: nextId(ctx, 'stat_num'),
    type: 'text',
    counter: {
      from: 0,
      to: content.stat.value,
      prefix: content.stat.prefix,
      suffix: content.stat.suffix,
      digits: ctx.language === 'bn' ? 'bn' : 'en',
      decimals: content.stat.decimals,
    },
    fontSize: numStr.length > 6 ? Math.max(px(0.205), Math.round(statFont * 0.92)) : statFont,
    fontWeight: '900',
    color: numColor,
    align: 'center',
    maxWidth: 0.86,
    x: 0.5,
    y: 0.42,
    anchor: 'center',
    start: start + 0.05,
    end: ctx.duration,
    animations: [
      { preset: 'countUp', start: start + 0.05, duration: 1.05, easing: 'backOut' },
      {
        preset: 'pulse',
        start: clamp(start + 1.1, 0.45, Math.max(0.5, ctx.duration - 0.85)),
        duration: 0.45,
        easing: 'easeInOut',
      },
    ],
  });

  layers.push({
    id: nextId(ctx, 'stat_bar'),
    type: 'shape',
    shape: 'rect',
    x: 0.5,
    y: 0.61,
    w: isPortrait ? 0.38 : 0.26,
    h: 0.014,
    fill: ctx.look.accent2,
    anchor: 'center',
    start: start + 0.14,
    end: ctx.duration,
    animations: [{ preset: 'growBar', start: start + 0.14, duration: 0.5, easing: 'easeOut' }],
  });

  layers.push(
    makeTextLayer(ctx, {
      idPrefix: 'stat_lbl',
      text: content.stat.label,
      box: { x: 0.1, y: 0.65, w: 0.8, h: 0.2 },
      fontSize: sizeFor('title', ctx),
      fontWeight: '800',
      color: ctx.look.text,
      align: 'center',
      start: start + 0.2,
      preset: 'slideUp',
      bgForContrast: bgColor,
    })
  );

  return {
    layers,
    minDuration: 2.7,
    readingWords: 2 + estimateWords(content.stat.label),
  };
}

function buildColorSplitFamily(
  variantIndex: number,
  shot: BlueprintShot,
  ctx: ComponentCompileContext
): ComponentOutput {
  const content = extractShotContent(shot, ctx.language);
  const start = ctx.delay;
  const isPortrait = ctx.width < ctx.height;
  const v = ((variantIndex % 3) + 3) % 3;
  const bgColor = ctx.look.bg[0];
  const blockFill = v === 0 ? ctx.look.accent : v === 1 ? ctx.look.accent2 : ctx.look.surface3;
  const fgOnBlock = ensureReadableColor(ctx.look.bg[0], blockFill, 4.5, ctx.look.isLight ? '#FFFFFF' : '#09090B');
  const heroScale = clamp(ctx.heroScale ?? 1, 1, 1.25);
  const layers: SceneLayer[] = [];

  if (isPortrait) {
    // Top 36% full-bleed accent block; bottom 64% open surface (no card!)
    const splitH = 0.36;
    layers.push({
      id: nextId(ctx, 'csplit_top'),
      type: 'shape',
      shape: 'rect',
      x: 0.5,
      y: splitH / 2,
      w: 1.0,
      h: splitH,
      fill: blockFill,
      anchor: 'center',
      start,
      end: ctx.duration,
      animations: [{ preset: 'slideDown', start, duration: 0.42, easing: 'easeOut' }],
    });

    if (content.icon) {
      layers.push({
        id: nextId(ctx, 'hero_ico'),
        type: 'icon',
        name: content.icon,
        size: Math.max(px(0.28), Math.round(px(0.29) * heroScale)),
        color: fgOnBlock,
        x: 0.5,
        y: content.badge ? 0.16 : 0.185,
        anchor: 'center',
        start: start + 0.06,
        end: ctx.duration,
        animations: [
          { preset: 'popIn', start: start + 0.06, duration: 0.4, easing: 'backOut' },
          {
            preset: 'pulse',
            start: clamp(start + 0.65, 0.4, Math.max(0.45, ctx.duration - 0.85)),
            duration: 0.45,
            easing: 'easeInOut',
          },
        ],
      });
    } else {
      layers.push(
        makeTextLayer(ctx, {
          idPrefix: 'numlist_num',
          text: formatOrdinal(ctx.shotIndex ?? 0, ctx.language),
          box: { x: 0.25, y: 0.08, w: 0.5, h: 0.2 },
          fontSize: sizeFor('headline-xl', ctx),
          fontWeight: '900',
          color: fgOnBlock,
          align: 'center',
          start: start + 0.06,
          preset: 'popIn',
          bgForContrast: blockFill,
        })
      );
    }

    if (content.badge) {
      layers.push(
        makeTextLayer(ctx, {
          idPrefix: 'cap_csplit',
          text: content.badge,
          box: { x: 0.12, y: 0.275, w: 0.76, h: 0.075 },
          fontSize: sizeFor('caption', ctx),
          fontWeight: '800',
          color: fgOnBlock,
          align: 'center',
          start: start + 0.1,
          preset: 'fadeIn',
          bgForContrast: blockFill,
        })
      );
    }

    const bodyText =
      content.items.length > 0
        ? content.items.slice(0, 3).map((i) => `• ${i.title}`).join('\n')
        : shot.k === 'stat'
          ? `${content.stat.prefix}${content.stat.value}${content.stat.suffix} — ${content.stat.label}`
          : content.sub && content.sub !== content.headline
            ? content.sub
            : '';

    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'title_csplit',
        text: content.headline,
        box: { x: 0.09, y: bodyText ? 0.42 : 0.49, w: 0.82, h: bodyText ? 0.22 : 0.34 },
        fontSize: sizeFor('headline-md', ctx),
        fontWeight: '800',
        color: ctx.look.text,
        align: 'center',
        start: start + 0.12,
        preset: content.headline.includes('**') ? 'highlightSweep' : 'wordByWord',
        bgForContrast: bgColor,
      })
    );

    if (bodyText) {
      layers.push(
        makeTextLayer(ctx, {
          idPrefix: 'text_csplit',
          text: bodyText,
          box: { x: 0.09, y: 0.66, w: 0.82, h: 0.22 },
          fontSize: sizeFor('body', ctx),
          fontWeight: '600',
          color: ensureReadableColor(ctx.look.muted, bgColor, 4.5, ctx.look.text),
          align: 'center',
          start: start + 0.2,
          preset: 'slideUp',
          bgForContrast: bgColor,
        })
      );
    }

    return {
      layers,
      minDuration: 2.8,
      readingWords: estimateWords(`${content.headline} ${bodyText}`),
    };
  }

  // Landscape / Square: 36% accent panel left (or right for v2)
  const accentOnRight = v === 2;
  const blockW = 0.36;
  const blockCx = accentOnRight ? 1 - blockW / 2 : blockW / 2;
  const textX = accentOnRight ? 0.08 : blockW + 0.055;
  const textW = 1 - blockW - 0.135;

  layers.push({
    id: nextId(ctx, 'csplit_top'),
    type: 'shape',
    shape: 'rect',
    x: blockCx,
    y: 0.5,
    w: blockW,
    h: 1.0,
    fill: blockFill,
    anchor: 'center',
    start,
    end: ctx.duration,
    animations: [{ preset: accentOnRight ? 'slideLeft' : 'slideRight', start, duration: 0.42, easing: 'easeOut' }],
  });

  if (content.icon) {
    layers.push({
      id: nextId(ctx, 'hero_ico'),
      type: 'icon',
      name: content.icon,
      size: Math.max(px(0.28), Math.round(px(0.31) * heroScale)),
      color: fgOnBlock,
      x: blockCx,
      y: content.badge ? 0.44 : 0.5,
      anchor: 'center',
      start: start + 0.06,
      end: ctx.duration,
      animations: [
        { preset: 'popIn', start: start + 0.06, duration: 0.4, easing: 'backOut' },
        {
          preset: 'pulse',
          start: clamp(start + 0.65, 0.4, Math.max(0.45, ctx.duration - 0.85)),
          duration: 0.45,
          easing: 'easeInOut',
        },
      ],
    });
  } else {
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'numlist_num',
        text: formatOrdinal(ctx.shotIndex ?? 0, ctx.language),
        box: { x: blockCx - blockW * 0.35, y: 0.34, w: blockW * 0.7, h: 0.3 },
        fontSize: sizeFor('headline-xl', ctx),
        fontWeight: '900',
        color: fgOnBlock,
        align: 'center',
        start: start + 0.06,
        preset: 'popIn',
        bgForContrast: blockFill,
      })
    );
  }

  if (content.badge) {
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'cap_csplit',
        text: content.badge,
        box: { x: blockCx - blockW * 0.4, y: 0.66, w: blockW * 0.8, h: 0.1 },
        fontSize: sizeFor('caption', ctx),
        fontWeight: '800',
        color: fgOnBlock,
        align: 'center',
        start: start + 0.1,
        preset: 'fadeIn',
        bgForContrast: blockFill,
      })
    );
  }

  const bodyText =
    content.items.length > 0
      ? content.items.slice(0, 3).map((i) => `• ${i.title}`).join('\n')
      : shot.k === 'stat'
        ? `${content.stat.prefix}${content.stat.value}${content.stat.suffix} — ${content.stat.label}`
        : content.sub && content.sub !== content.headline
          ? content.sub
          : '';

  layers.push(
    makeTextLayer(ctx, {
      idPrefix: 'title_csplit',
      text: content.headline,
      box: { x: textX, y: bodyText ? 0.18 : 0.28, w: textW, h: bodyText ? 0.32 : 0.44 },
      fontSize: sizeFor('headline-md', ctx),
      fontWeight: '800',
      color: ctx.look.text,
      align: 'left',
      start: start + 0.12,
      preset: content.headline.includes('**') ? 'highlightSweep' : 'wordByWord',
      bgForContrast: bgColor,
    })
  );

  if (bodyText) {
    layers.push(
      makeTextLayer(ctx, {
        idPrefix: 'text_csplit',
        text: bodyText,
        box: { x: textX, y: 0.54, w: textW, h: 0.34 },
        fontSize: sizeFor('body', ctx),
        fontWeight: '600',
        color: ensureReadableColor(ctx.look.muted, bgColor, 4.5, ctx.look.text),
        align: 'left',
        start: start + 0.2,
        preset: 'slideUp',
        bgForContrast: bgColor,
      })
    );
  }

  return {
    layers,
    minDuration: 2.8,
    readingWords: estimateWords(`${content.headline} ${bodyText}`),
  };
}

export function compileCardFreeFamily(
  family: Exclude<LayoutFamily, 'card'>,
  variantIndex: number,
  shot: BlueprintShot,
  ctx: ComponentCompileContext
): ComponentOutput {
  switch (family) {
    case 'poster':
      return buildPosterFamily(variantIndex, shot, ctx);
    case 'numeral-list':
      return buildNumeralListFamily(variantIndex, shot, ctx);
    case 'versus':
      return buildVersusFamily(variantIndex, shot, ctx);
    case 'stat-poster':
      return buildStatPosterFamily(variantIndex, shot, ctx);
    case 'color-split':
      return buildColorSplitFamily(variantIndex, shot, ctx);
  }
}

export function ensurePixelSafeReferenceScale(val: number): number {
  return (val * REFERENCE_S) / REFERENCE_S;
}
