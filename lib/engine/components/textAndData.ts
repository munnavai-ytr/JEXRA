import { SceneLayer } from '@/lib/sceneSchema';
import { getLabels } from '../labels';
import { resolveSurfaceTone } from '../looks';
import { px, REFERENCE_S, sizeFor, TOKENS } from '../tokens';
import { Box, ComponentCompileContext, ComponentOutput } from '../types';
import {
  aspectY,
  boxCenter,
  clamp,
  ensureReadableColor,
  estimateWords,
  makeTextLayer,
  nextId,
  trackComponent,
} from './helpers';

function textAlignFromProp(p: Record<string, unknown>, fallback: 'left' | 'center' | 'right' = 'center') {
  const a = String(p.align || '').toLowerCase();
  if (a === 'left' || a === 'right' || a === 'center') return a;
  return fallback;
}

export function compileTextOrDataComponent(
  name: string,
  p: Record<string, unknown>,
  box: Box,
  ctx: ComponentCompileContext
): ComponentOutput | null {
  const { cx, cy } = boxCenter(box);
  const start = ctx.delay;
  const heroScale = ctx.heroScale ?? 1;
  const L = getLabels(ctx.language);

  switch (name) {
    case 'title': {
      trackComponent(ctx, 'title');
      const text = String(p.text || p.title || L.keyIdea);
      const sizeKey = String(p.size || 'lg').toLowerCase();
      const role =
        sizeKey === 'xl'
          ? 'headline-xl'
          : sizeKey === 'md' || sizeKey === 'sm'
            ? 'headline-md'
            : 'headline-lg';
      const fontSize = sizeFor(role, ctx, box);
      const hasAccentRun = text.includes('**');
      const layer = makeTextLayer(ctx, {
        idPrefix: 'title',
        text,
        box,
        fontSize,
        fontWeight: '800',
        color: ctx.look.text,
        align: textAlignFromProp(p, 'center'),
        start,
        preset: hasAccentRun ? 'highlightSweep' : 'wordByWord',
        extraAnimations: hasAccentRun
          ? [
              {
                preset: 'pulse',
                start: clamp(start + 0.55, 0.25, Math.max(0.3, ctx.duration - 0.9)),
                duration: 0.45,
                easing: 'easeInOut',
              },
            ]
          : undefined,
      });
      return { layers: [layer], minDuration: 2.2, readingWords: estimateWords(text) };
    }

    case 'text': {
      trackComponent(ctx, 'text');
      const text = String(p.text || p.body || '');
      const layer = makeTextLayer(ctx, {
        idPrefix: 'text',
        text,
        box,
        fontSize: sizeFor('body', ctx, box),
        fontWeight: '600',
        color: ctx.look.text,
        align: textAlignFromProp(p, 'center'),
        start,
        preset: 'slideUp',
      });
      return { layers: [layer], minDuration: 2.2, readingWords: estimateWords(text) };
    }

    case 'caption': {
      trackComponent(ctx, 'caption');
      const text = String(p.text || p.label || '');
      const layer = makeTextLayer(ctx, {
        idPrefix: 'cap',
        text,
        box,
        fontSize: sizeFor('caption', ctx, box),
        fontWeight: '600',
        color: ctx.look.muted,
        align: textAlignFromProp(p, 'center'),
        start,
        preset: 'fadeIn',
      });
      return { layers: [layer], minDuration: 1.8, readingWords: estimateWords(text) };
    }

    case 'badge': {
      trackComponent(ctx, 'badge');
      const text = String(p.text || p.label || L.highlight).slice(0, 32);
      const pillW = clamp(Math.max(0.3, Math.min(box.w, text.length * 0.026 + 0.16)), 0.28, box.w);
      const pillH = clamp(Math.min(box.h, 0.075), 0.052, 0.095);
      const shapeLayer: SceneLayer = {
        id: nextId(ctx, 'badge_bg'),
        type: 'shape',
        shape: 'roundRect',
        x: cx,
        y: cy,
        w: pillW,
        h: pillH,
        radius: sizeFor('radius-pill', ctx),
        fill: ctx.look.surface,
        stroke: ctx.look.accent,
        strokeWidth: sizeFor('stroke-thin', ctx),
        anchor: 'center',
        start,
        end: ctx.duration,
        animations: [
          { preset: 'popIn', start, duration: 0.35, easing: 'backOut' },
          {
            preset: 'pulse',
            start: clamp(start + 0.5, 0.3, Math.max(0.35, ctx.duration - 0.9)),
            duration: 0.45,
            easing: 'easeInOut',
          },
        ],
      };
      const labelLayer = makeTextLayer(ctx, {
        idPrefix: 'badge_txt',
        text,
        box: { x: cx - pillW * 0.44, y: cy - pillH * 0.42, w: pillW * 0.88, h: pillH * 0.84 },
        fontSize: sizeFor('badge', ctx),
        fontWeight: '700',
        color: ctx.look.accent,
        align: 'center',
        start: start + 0.05,
        preset: 'fadeIn',
        bgForContrast: ctx.look.surface,
      });
      return { layers: [shapeLayer, labelLayer], minDuration: 1.8, readingWords: estimateWords(text) };
    }

    case 'quote': {
      trackComponent(ctx, 'quote');
      const text = String(p.text || p.quote || L.greatIdeasStartSimple);
      const author = typeof p.author === 'string' ? p.author.trim() : '';
      const barLayer: SceneLayer = {
        id: nextId(ctx, 'quote_bar'),
        type: 'shape',
        shape: 'roundRect',
        x: box.x + 0.022,
        y: cy,
        w: 0.014,
        h: Math.min(box.h * 0.82, 0.32),
        radius: sizeFor('radius-xs', ctx),
        fill: ctx.look.accent,
        anchor: 'center',
        start,
        end: ctx.duration,
        animations: [{ preset: 'growBar', start, duration: 0.48, easing: 'easeOut' }],
      };
      const textBox: Box = {
        x: box.x + 0.055,
        y: box.y,
        w: Math.max(0.32, box.w - 0.065),
        h: author ? box.h * 0.72 : box.h,
      };
      const quoteLayer = makeTextLayer(ctx, {
        idPrefix: 'quote_txt',
        text: `"${text.replace(/^["']|["']$/g, '')}"`,
        box: textBox,
        fontSize: sizeFor('title', ctx),
        fontWeight: '700',
        color: ctx.look.text,
        align: 'left',
        italic: true,
        start: start + 0.05,
        preset: 'highlightSweep',
      });
      const layers: SceneLayer[] = [barLayer, quoteLayer];
      if (author) {
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'quote_auth',
            text: `— ${author}`,
            box: { x: textBox.x, y: box.y + box.h * 0.74, w: textBox.w, h: box.h * 0.24 },
            fontSize: sizeFor('caption', ctx),
            fontWeight: '600',
            color: ctx.look.accent,
            align: 'left',
            start: start + 0.2,
            preset: 'slideRight',
          })
        );
      }
      return {
        layers,
        minDuration: 2.8,
        readingWords: estimateWords(text) + estimateWords(author),
      };
    }

    case 'number': {
      trackComponent(ctx, 'number');
      const rawVal = Number(p.value ?? p.to ?? 100);
      const toVal = Number.isFinite(rawVal) ? rawVal : 100;
      const fromVal = Number.isFinite(Number(p.from)) ? Number(p.from) : 0;
      const prefix = typeof p.prefix === 'string' ? p.prefix : '';
      const suffix = typeof p.suffix === 'string' ? p.suffix : '';
      const label = typeof p.label === 'string' ? p.label : '';
      const decimals = Number.isInteger(p.decimals) ? clamp(Number(p.decimals), 0, 2) : toVal % 1 !== 0 ? 1 : 0;
      const numBox: Box = label
        ? { x: box.x, y: box.y, w: box.w, h: box.h * 0.6 }
        : box;
      const numFont = Math.round(sizeFor('display', ctx) * clamp(heroScale, 1, 1.25));
      const numLayer: SceneLayer = {
        id: nextId(ctx, 'stat_num'),
        type: 'text',
        counter: {
          from: fromVal,
          to: toVal,
          prefix,
          suffix,
          digits: ctx.language === 'bn' ? 'bn' : 'en',
          decimals,
        },
        fontSize: numFont,
        fontWeight: '800',
        color: ctx.look.accent,
        align: 'center',
        maxWidth: clamp(numBox.w, 0.25, 0.92),
        x: cx,
        y: numBox.y + numBox.h / 2,
        anchor: 'center',
        start,
        end: ctx.duration,
        animations: [
          { preset: 'countUp', start, duration: 1.05, easing: 'easeOut' },
          {
            preset: 'pulse',
            start: clamp(start + 1.05, 0.4, Math.max(0.45, ctx.duration - 0.85)),
            duration: 0.45,
            easing: 'easeInOut',
          },
        ],
      };
      const layers: SceneLayer[] = [numLayer];
      if (label) {
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'stat_lbl',
            text: label,
            box: { x: box.x, y: box.y + box.h * 0.62, w: box.w, h: box.h * 0.36 },
            fontSize: sizeFor('body', ctx),
            fontWeight: '700',
            color: ctx.look.text,
            align: 'center',
            start: start + 0.16,
            preset: 'slideUp',
          })
        );
      }
      return { layers, minDuration: 2.6, readingWords: 2 + estimateWords(label) };
    }

    case 'bar-chart': {
      trackComponent(ctx, 'bar-chart');
      const rawItems = Array.isArray(p.items) ? p.items.slice(0, 6) : [];
      const items =
        rawItems.length > 0
          ? rawItems.map((it, idx) => {
              const o = (typeof it === 'object' && it ? it : {}) as Record<string, unknown>;
              return {
                label: String(o.label || o.name || `${L.itemWord} ${idx + 1}`).slice(0, 26),
                value: clamp(Number(o.value ?? o.v ?? (idx + 1) * 25) || 25, 1, 1_000_000),
                suffix: typeof o.suffix === 'string' ? o.suffix : '',
              };
            })
          : [
              { label: L.before, value: 28, suffix: '%' },
              { label: L.after, value: 84, suffix: '%' },
            ];
      const maxVal = Math.max(...items.map((i) => i.value), 1);
      const layers: SceneLayer[] = [];
      let totalWords = 0;

      const hasTitle = typeof p.title === 'string' && p.title.trim().length > 0;
      const cardH = clamp(
        items.length * 0.135 + (hasTitle ? 0.16 : 0.08),
        0.34,
        Math.min(box.h, ctx.width > ctx.height ? 0.62 : 0.56)
      );
      const cardW = clamp(box.w * 0.96, Math.min(box.w, TOKENS.hero.chartMinW), box.w);
      const cardBox: Box = {
        x: cx - cardW / 2,
        y: cy - cardH / 2,
        w: cardW,
        h: cardH,
      };

      layers.push({
        id: nextId(ctx, 'bchart_bg'),
        type: 'shape',
        shape: 'roundRect',
        x: cardBox.x + cardBox.w / 2,
        y: cardBox.y + cardBox.h / 2,
        w: cardBox.w,
        h: cardBox.h,
        radius: sizeFor('radius', ctx),
        fill: ctx.look.surface,
        stroke: ctx.look.line,
        strokeWidth: sizeFor('stroke-thin', ctx),
        anchor: 'center',
        start,
        end: ctx.duration,
        animations: [{ preset: 'popIn', start, duration: 0.35, easing: 'backOut' }],
      });

      const padX = 0.032;
      const padY = 0.032;
      const innerX = cardBox.x + padX;
      const innerW = Math.max(0.24, cardBox.w - padX * 2);

      if (hasTitle) {
        totalWords += estimateWords(p.title);
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'bchart_t',
            text: String(p.title),
            box: { x: innerX, y: cardBox.y + padY, w: innerW, h: Math.max(0.08, cardBox.h * 0.2) },
            fontSize: sizeFor('title', ctx),
            fontWeight: '800',
            color: ctx.look.text,
            align: 'left',
            start,
            preset: 'wordByWord',
            bgForContrast: ctx.look.surface,
          })
        );
      }

      const chartTop = hasTitle ? cardBox.y + padY + Math.max(0.095, cardBox.h * 0.24) : cardBox.y + padY;
      const chartH = Math.max(0.14, cardBox.y + cardBox.h - padY - chartTop);
      const rowH = chartH / items.length;

      items.forEach((item, idx) => {
        totalWords += estimateWords(item.label) + 1;
        const rowY = chartTop + idx * rowH;
        const barDelay = start + 0.1 + idx * 0.12;
        const labelW = clamp(innerW * 0.25, 0.15, 0.23);
        const valW = 0.1;
        const trackX = innerX + labelW + 0.015;
        const trackW = Math.max(0.18, innerW - labelW - valW - 0.035);
        const fillW = Math.max(0.05, trackW * (item.value / maxVal));
        const isLast = idx === items.length - 1;
        const barColor = isLast ? ctx.look.accent : ctx.look.accent2;

        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'bchart_l',
            text: item.label,
            box: { x: innerX, y: rowY, w: labelW, h: rowH },
            fontSize: sizeFor('caption', ctx),
            fontWeight: '600',
            color: ctx.look.text,
            align: 'left',
            start: barDelay,
            preset: 'slideRight',
            bgForContrast: ctx.look.surface,
          })
        );
        layers.push({
          id: nextId(ctx, 'bchart_track'),
          type: 'shape',
          shape: 'roundRect',
          x: trackX + trackW / 2,
          y: rowY + rowH / 2,
          w: trackW,
          h: Math.min(rowH * 0.5, 0.052),
          radius: sizeFor('radius-xs', ctx),
          fill: ctx.look.surfaceAlt,
          anchor: 'center',
          start: barDelay,
          end: ctx.duration,
          animations: [{ preset: 'fadeIn', start: barDelay, duration: 0.25, easing: 'easeOut' }],
        });
        layers.push({
          id: nextId(ctx, 'bchart_bar'),
          type: 'shape',
          shape: 'roundRect',
          x: trackX + fillW / 2,
          y: rowY + rowH / 2,
          w: fillW,
          h: Math.min(rowH * 0.5, 0.052),
          radius: sizeFor('radius-xs', ctx),
          fill: barColor,
          anchor: 'center',
          start: barDelay + 0.04,
          end: ctx.duration,
          animations: [
            { preset: 'growBar', start: barDelay + 0.04, duration: 0.65, easing: 'easeOut' },
            ...(isLast
              ? [
                  {
                    preset: 'pulse' as const,
                    start: clamp(barDelay + 0.72, 0.4, Math.max(0.45, ctx.duration - 0.85)),
                    duration: 0.42,
                    easing: 'easeInOut' as const,
                  },
                ]
              : []),
          ],
        });

        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'bchart_v',
            text: `${item.value}${item.suffix}`,
            box: { x: trackX + trackW + 0.01, y: rowY, w: valW, h: rowH },
            fontSize: sizeFor('caption', ctx),
            fontWeight: '800',
            color: barColor,
            align: 'right',
            start: barDelay + 0.14,
            preset: 'popIn',
            bgForContrast: ctx.look.surface,
          })
        );
      });
      return { layers, minDuration: 3.0, readingWords: totalWords };
    }

    case 'line-chart': {
      trackComponent(ctx, 'line-chart');
      const rawPoints = Array.isArray(p.points)
        ? p.points.map(Number).filter((n) => Number.isFinite(n))
        : [12, 24, 38, 62, 95];
      const pts = rawPoints.length >= 2 ? rawPoints.slice(0, 10) : [15, 35, 58, 92];
      const minV = Math.min(...pts);
      const maxV = Math.max(...pts, minV + 1);
      const layers: SceneLayer[] = [];
      let words = 0;

      const hasTitle = typeof p.title === 'string' && p.title.trim().length > 0;
      const innerX = box.x + 0.015;
      const innerW = Math.max(0.24, box.w - 0.03);
      if (hasTitle) {
        words += estimateWords(p.title);
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'lchart_t',
            text: String(p.title),
            box: { x: innerX, y: box.y, w: innerW, h: Math.max(0.08, box.h * 0.22) },
            fontSize: sizeFor('title', ctx),
            fontWeight: '800',
            color: ctx.look.text,
            align: 'left',
            start,
            preset: 'wordByWord',
          })
        );
      }

      const rawH = hasTitle ? box.h * 0.74 : box.h;
      const cardH = clamp(rawH, 0.18, ctx.width > ctx.height ? 0.38 : 0.42);
      const cardY = hasTitle ? box.y + Math.max(0.09, box.h * 0.24) : cy - cardH / 2;
      const cardW = clamp(innerW * 0.92, Math.min(innerW, TOKENS.hero.chartMinW), innerW);
      const cardBox: Box = {
        x: cx - cardW / 2,
        y: cardY,
        w: cardW,
        h: Math.min(cardH, box.y + box.h - cardY),
      };
      layers.push({
        id: nextId(ctx, 'lchart_bg'),
        type: 'shape',
        shape: 'roundRect',
        x: cardBox.x + cardBox.w / 2,
        y: cardBox.y + cardBox.h / 2,
        w: cardBox.w,
        h: cardBox.h,
        radius: sizeFor('radius-sm', ctx),
        fill: ctx.look.surface,
        stroke: ctx.look.line,
        strokeWidth: sizeFor('stroke-thin', ctx),
        anchor: 'center',
        start,
        end: ctx.duration,
        animations: [{ preset: 'popIn', start, duration: 0.35, easing: 'backOut' }],
      });

      const dCoords = pts.map((v, i) => {
        const pxCoord = 10 + (i / (pts.length - 1)) * 80;
        const norm = (v - minV) / (maxV - minV);
        const pyCoord = 82 - norm * 60;
        return `${i === 0 ? 'M' : 'L'} ${pxCoord.toFixed(1)} ${pyCoord.toFixed(1)}`;
      });
      const scaleFactor = ctx.S / REFERENCE_S;
      const pathSize = Math.max(
        px(TOKENS.hero.artMinW),
        (Math.min(cardBox.w * ctx.width, cardBox.h * ctx.height) * 0.86) / Math.max(0.15, scaleFactor)
      );

      layers.push({
        id: nextId(ctx, 'lchart_curve'),
        type: 'path',
        d: dCoords.join(' '),
        viewBox: '0 0 100 100',
        size: pathSize,
        stroke: ctx.look.accent,
        strokeWidth: sizeFor('stroke-thick', ctx),
        lineCap: 'round',
        x: cardBox.x + cardBox.w / 2,
        y: cardBox.y + cardBox.h / 2,
        anchor: 'center',
        start: start + 0.12,
        end: ctx.duration,
        animations: [{ preset: 'drawOn', start: start + 0.12, duration: 1.15, easing: 'easeInOut' }],
      });

      const endLabel = typeof p.endLabel === 'string' ? p.endLabel : `${pts[pts.length - 1]}`;
      words += estimateWords(endLabel);
      layers.push(
        makeTextLayer(ctx, {
          idPrefix: 'lchart_end',
          text: endLabel,
          box: { x: cardBox.x + cardBox.w * 0.5, y: cardBox.y + cardBox.h * 0.08, w: cardBox.w * 0.42, h: 0.1 },
          fontSize: sizeFor('body-compact', ctx),
          fontWeight: '800',
          color: ctx.look.accent,
          align: 'right',
          start: start + 0.72,
          preset: 'popIn',
          bgForContrast: ctx.look.surface,
          extraAnimations: [
            {
              preset: 'pulse',
              start: clamp(start + 1.1, 0.4, Math.max(0.45, ctx.duration - 0.85)),
              duration: 0.45,
              easing: 'easeInOut',
            },
          ],
        })
      );
      return { layers, minDuration: 3.1, readingWords: words };
    }

    case 'donut': {
      trackComponent(ctx, 'donut');
      const pct = clamp(Number(p.percent ?? p.value ?? 75) || 75, 1, 100);
      const label = String(p.label || `${pct}%`);
      const ringSizePx = Math.min(box.w * ctx.width, box.h * ctx.height * 0.72);
      const scaleFactor = ctx.S / REFERENCE_S;
      const pathSize = Math.max(px(TOKENS.hero.iconMin), ringSizePx / Math.max(0.15, scaleFactor));

      const angle = (pct / 100) * Math.PI * 2;
      const r = 38;
      const cxSvg = 50;
      const cySvg = 50;
      const endX = cxSvg + r * Math.sin(angle);
      const endY = cySvg - r * Math.cos(angle);
      const largeArc = pct > 50 ? 1 : 0;
      const arcD =
        pct >= 99.5
          ? `M 50 12 A 38 38 0 1 1 49.9 12`
          : `M 50 12 A 38 38 0 ${largeArc} 1 ${endX.toFixed(2)} ${endY.toFixed(2)}`;

      const ringStroke = Math.round(sizeFor('stroke-thick', ctx) * 1.4);
      const layers: SceneLayer[] = [
        {
          id: nextId(ctx, 'donut_track'),
          type: 'path',
          d: 'M 50 12 A 38 38 0 1 1 49.9 12',
          viewBox: '0 0 100 100',
          size: pathSize,
          stroke: ctx.look.surface,
          strokeWidth: ringStroke,
          lineCap: 'round',
          x: cx,
          y: box.y + box.h * 0.42,
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [{ preset: 'fadeIn', start, duration: 0.3, easing: 'easeOut' }],
        },
        {
          id: nextId(ctx, 'donut_arc'),
          type: 'path',
          d: arcD,
          viewBox: '0 0 100 100',
          size: pathSize,
          stroke: ctx.look.accent,
          strokeWidth: ringStroke,
          lineCap: 'round',
          x: cx,
          y: box.y + box.h * 0.42,
          anchor: 'center',
          start: start + 0.08,
          end: ctx.duration,
          animations: [{ preset: 'drawOn', start: start + 0.08, duration: 1.0, easing: 'easeOut' }],
        },
        makeTextLayer(ctx, {
          idPrefix: 'donut_pct',
          text: `${Math.round(pct)}%`,
          box: { x: cx - 0.18, y: box.y + box.h * 0.3, w: 0.36, h: 0.24 },
          fontSize: sizeFor('title', ctx),
          fontWeight: '800',
          color: ctx.look.text,
          align: 'center',
          start: start + 0.2,
          preset: 'popIn',
        }),
        makeTextLayer(ctx, {
          idPrefix: 'donut_lbl',
          text: label,
          box: { x: box.x, y: box.y + box.h * 0.76, w: box.w, h: box.h * 0.22 },
          fontSize: sizeFor('body-compact', ctx),
          fontWeight: '600',
          color: ctx.look.muted,
          align: 'center',
          start: start + 0.26,
          preset: 'slideUp',
        }),
      ];
      return { layers, minDuration: 2.8, readingWords: 1 + estimateWords(label) };
    }

    case 'progress': {
      trackComponent(ctx, 'progress');
      const pct = clamp(Number(p.percent ?? p.value ?? 70) || 70, 5, 100);
      const label = String(p.label || L.progress);
      const trackW = Math.max(0.3, box.w);
      const fillW = Math.max(0.05, trackW * (pct / 100));
      const barY = box.y + box.h * 0.66;
      const barH = Math.min(0.052, box.h * 0.36);

      const layers: SceneLayer[] = [
        makeTextLayer(ctx, {
          idPrefix: 'prog_lbl',
          text: label,
          box: { x: box.x, y: box.y, w: box.w * 0.72, h: box.h * 0.45 },
          fontSize: sizeFor('body-compact', ctx),
          fontWeight: '700',
          color: ctx.look.text,
          align: 'left',
          start,
          preset: 'slideRight',
        }),
        makeTextLayer(ctx, {
          idPrefix: 'prog_pct',
          text: `${Math.round(pct)}%`,
          box: { x: box.x + box.w * 0.72, y: box.y, w: box.w * 0.28, h: box.h * 0.45 },
          fontSize: sizeFor('body-compact', ctx),
          fontWeight: '800',
          color: ctx.look.accent,
          align: 'right',
          start: start + 0.08,
          preset: 'popIn',
        }),
        {
          id: nextId(ctx, 'prog_track'),
          type: 'shape',
          shape: 'roundRect',
          x: box.x + trackW / 2,
          y: barY,
          w: trackW,
          h: barH,
          radius: sizeFor('radius-xs', ctx),
          fill: ctx.look.surface,
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [{ preset: 'fadeIn', start, duration: 0.25, easing: 'easeOut' }],
        },
        {
          id: nextId(ctx, 'prog_fill'),
          type: 'shape',
          shape: 'roundRect',
          x: box.x + fillW / 2,
          y: barY,
          w: fillW,
          h: barH,
          radius: sizeFor('radius-xs', ctx),
          fill: ctx.look.accent,
          anchor: 'center',
          start: start + 0.08,
          end: ctx.duration,
          animations: [{ preset: 'growBar', start: start + 0.08, duration: 0.85, easing: 'easeOut' }],
        },
      ];
      return { layers, minDuration: 2.4, readingWords: 1 + estimateWords(label) };
    }

    case 'table': {
      trackComponent(ctx, 'table');
      const headers = Array.isArray(p.headers) ? p.headers.map(String).slice(0, 4) : [L.metric, L.value];
      const rows = Array.isArray(p.rows)
        ? (p.rows as unknown[]).slice(0, 5).map((r) => (Array.isArray(r) ? r.map(String) : [String(r)]))
        : [
            [L.speed, L.faster2x],
            [L.clarity, '100%'],
          ];
      const totalRows = 1 + rows.length;
      const rowH = box.h / totalRows;
      const cols = Math.max(headers.length, rows[0]?.length ?? 2);
      const colW = box.w / cols;
      const layers: SceneLayer[] = [];
      let words = 0;

      const drawRow = (cells: string[], rIdx: number, isHeader: boolean) => {
        const y = box.y + rIdx * rowH;
        const fill = isHeader ? ctx.look.surface3 : resolveSurfaceTone(ctx.look, rIdx);
        layers.push({
          id: nextId(ctx, 'tbl_row'),
          type: 'shape',
          shape: 'roundRect',
          x: cx,
          y: y + rowH / 2,
          w: box.w,
          h: rowH * 0.88,
          radius: sizeFor('radius-xs', ctx),
          fill,
          anchor: 'center',
          start: start + rIdx * 0.1,
          end: ctx.duration,
          animations: [{ preset: 'slideRight', start: start + rIdx * 0.1, duration: 0.35, easing: 'easeOut' }],
        });
        for (let c = 0; c < cols; c++) {
          const val = String(cells[c] ?? '').slice(0, 24);
          words += estimateWords(val);
          const color = isHeader
            ? ensureReadableColor(ctx.look.accent, fill, 4.5, ctx.look.text)
            : ensureReadableColor(ctx.look.text, fill, 4.5, ctx.look.text);
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'tbl_cell',
              text: val,
              box: { x: box.x + c * colW + 0.015, y, w: Math.max(0.08, colW - 0.03), h: rowH },
              fontSize: sizeFor('caption', ctx),
              fontWeight: isHeader ? '800' : '600',
              color,
              align: c === 0 ? 'left' : 'right',
              start: start + rIdx * 0.1 + 0.04,
              preset: 'fadeIn',
              bgForContrast: fill,
            })
          );
        }
      };

      drawRow(headers, 0, true);
      rows.forEach((r, idx) => drawRow(r, idx + 1, false));
      const iconApprox = aspectY(0.01, ctx.width, ctx.height);
      if (iconApprox < 0) return null;
      return { layers, minDuration: 3.2, readingWords: words };
    }

    default:
      return null;
  }
}
