import { SceneLayer } from '@/lib/sceneSchema';
import { Box, ComponentCompileContext, ComponentOutput } from '../types';
import {
  aspectY,
  boxCenter,
  clamp,
  ensureReadableColor,
  estimateWords,
  makeTextLayer,
  nextId,
  normalizeIconName,
  trackComponent,
} from './helpers';

export function compileStructureOrVisualComponent(
  name: string,
  p: Record<string, unknown>,
  box: Box,
  ctx: ComponentCompileContext
): ComponentOutput | null {
  const { cx, cy } = boxCenter(box);
  const start = ctx.delay;
  const isPortrait = ctx.width < ctx.height;

  switch (name) {
    case 'checklist': {
      trackComponent(ctx, 'checklist');
      const rawItems = Array.isArray(p.items) ? p.items.slice(0, 6) : ['Clear idea', 'Visual proof', 'Strong ending'];
      const items = rawItems.map((it) =>
        typeof it === 'string' ? it : String((it as Record<string, unknown>)?.text || (it as Record<string, unknown>)?.label || it)
      );
      const rowH = box.h / Math.max(1, items.length);
      const layers: SceneLayer[] = [];
      let words = 0;

      items.forEach((text, idx) => {
        words += estimateWords(text);
        const delay = start + idx * 0.25;
        const ry = box.y + idx * rowH;
        const iconSizeNorm = 0.055;
        const iconH = Math.min(rowH * 0.72, aspectY(iconSizeNorm, ctx.width, ctx.height));

        layers.push({
          id: nextId(ctx, 'chk_bg'),
          type: 'shape',
          shape: 'roundRect',
          x: cx,
          y: ry + rowH / 2,
          w: box.w,
          h: rowH * 0.82,
          radius: 14,
          fill: ctx.look.surface,
          stroke: ctx.look.line,
          strokeWidth: 1.5,
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [{ preset: 'slideUp', start: delay, duration: 0.35, easing: 'easeOut' }],
        });
        layers.push({
          id: nextId(ctx, 'chk_dot'),
          type: 'shape',
          shape: 'circle',
          x: box.x + 0.045,
          y: ry + rowH / 2,
          w: iconSizeNorm * 0.85,
          h: iconH * 0.85,
          fill: ctx.look.accent,
          anchor: 'center',
          start: delay + 0.12,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay + 0.12, duration: 0.3, easing: 'backOut' }],
        });
        layers.push({
          id: nextId(ctx, 'chk_ico'),
          type: 'icon',
          name: 'check',
          size: 28,
          color: ensureReadableColor('#0B0B10', ctx.look.accent, 4.5, '#111827'),
          x: box.x + 0.045,
          y: ry + rowH / 2,
          anchor: 'center',
          start: delay + 0.15,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay + 0.15, duration: 0.28, easing: 'backOut' }],
        });
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'chk_txt',
            text,
            box: { x: box.x + 0.095, y: ry, w: Math.max(0.2, box.w - 0.115), h: rowH },
            fontSize: 28,
            fontWeight: '600',
            color: ctx.look.text,
            align: 'left',
            start: delay + 0.1,
            preset: 'slideRight',
            bgForContrast: ctx.look.surface,
          })
        );
      });
      return { layers, minDuration: Math.max(2.8, 1.4 + items.length * 0.45), readingWords: words };
    }

    case 'steps': {
      trackComponent(ctx, 'steps');
      const rawItems = Array.isArray(p.items)
        ? p.items.slice(0, 5)
        : [{ title: 'Plan it' }, { title: 'Design it' }, { title: 'Publish' }];
      const items = rawItems.map((it, i) => {
        if (typeof it === 'string') return { title: it, desc: '' };
        const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
        return {
          title: String(o.title || o.label || o.text || `Step ${i + 1}`),
          desc: typeof o.desc === 'string' ? o.desc : typeof o.subtitle === 'string' ? o.subtitle : '',
        };
      });
      const rowH = box.h / Math.max(1, items.length);
      const layers: SceneLayer[] = [];
      let words = 0;

      items.forEach((step, idx) => {
        words += estimateWords(step.title) + estimateWords(step.desc);
        const delay = start + idx * 0.22;
        const ry = box.y + idx * rowH;
        const badgeW = 0.075;
        const badgeH = Math.min(rowH * 0.72, aspectY(badgeW, ctx.width, ctx.height));

        layers.push({
          id: nextId(ctx, 'step_card'),
          type: 'shape',
          shape: 'roundRect',
          x: cx,
          y: ry + rowH / 2,
          w: box.w,
          h: rowH * 0.84,
          radius: 16,
          fill: ctx.look.surface,
          stroke: idx === 0 ? ctx.look.accent : ctx.look.line,
          strokeWidth: 1.5,
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [{ preset: 'slideUp', start: delay, duration: 0.4, easing: 'easeOut' }],
        });
        layers.push({
          id: nextId(ctx, 'step_num_bg'),
          type: 'shape',
          shape: 'roundRect',
          x: box.x + 0.058,
          y: ry + rowH / 2,
          w: badgeW,
          h: badgeH,
          radius: 12,
          fill: ctx.look.accent,
          anchor: 'center',
          start: delay + 0.06,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay + 0.06, duration: 0.3, easing: 'backOut' }],
        });
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'step_num',
            text: `${idx + 1}`,
            box: { x: box.x + 0.058 - badgeW / 2, y: ry, w: badgeW, h: rowH },
            fontSize: 28,
            fontWeight: '800',
            color: ensureReadableColor('#0B0B10', ctx.look.accent, 4.5, '#111827'),
            align: 'center',
            start: delay + 0.08,
            preset: 'fadeIn',
            bgForContrast: ctx.look.accent,
          })
        );
        const txt = step.desc ? `${step.title} — ${step.desc}` : step.title;
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'step_txt',
            text: txt,
            box: { x: box.x + 0.115, y: ry, w: Math.max(0.2, box.w - 0.135), h: rowH },
            fontSize: 28,
            fontWeight: '600',
            color: ctx.look.text,
            align: 'left',
            start: delay + 0.12,
            preset: 'fadeIn',
            bgForContrast: ctx.look.surface,
          })
        );
      });
      return { layers, minDuration: Math.max(3.0, 1.5 + items.length * 0.45), readingWords: words };
    }

    case 'compare': {
      trackComponent(ctx, 'compare');
      const left = (typeof p.left === 'object' && p.left ? p.left : {}) as Record<string, unknown>;
      const right = (typeof p.right === 'object' && p.right ? p.right : {}) as Record<string, unknown>;
      const leftTitle = String(left.title || p.aTitle || 'Option A');
      const leftBody = String(left.text || left.body || p.aText || 'Manual approach');
      const rightTitle = String(right.title || p.bTitle || 'Option B');
      const rightBody = String(right.text || right.body || p.bText || 'Guided workflow');

      const boxA: Box = isPortrait
        ? { x: box.x, y: box.y, w: box.w, h: box.h * 0.44 }
        : { x: box.x, y: box.y, w: box.w * 0.46, h: box.h };
      const boxB: Box = isPortrait
        ? { x: box.x, y: box.y + box.h * 0.56, w: box.w, h: box.h * 0.44 }
        : { x: box.x + box.w * 0.54, y: box.y, w: box.w * 0.46, h: box.h };

      const layers: SceneLayer[] = [
        {
          id: nextId(ctx, 'cmp_a'),
          type: 'shape',
          shape: 'roundRect',
          x: boxA.x + boxA.w / 2,
          y: boxA.y + boxA.h / 2,
          w: boxA.w,
          h: boxA.h,
          radius: 20,
          fill: ctx.look.surface,
          stroke: ctx.look.line,
          strokeWidth: 2,
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [{ preset: 'slideLeft', start, duration: 0.45, easing: 'easeOut' }],
        },
        makeTextLayer(ctx, {
          idPrefix: 'cmp_at',
          text: leftTitle,
          box: { x: boxA.x + 0.03, y: boxA.y + 0.02, w: boxA.w - 0.06, h: boxA.h * 0.34 },
          fontSize: 30,
          fontWeight: '800',
          color: ctx.look.muted,
          align: 'center',
          start: start + 0.1,
          bgForContrast: ctx.look.surface,
        }),
        makeTextLayer(ctx, {
          idPrefix: 'cmp_ab',
          text: leftBody,
          box: { x: boxA.x + 0.03, y: boxA.y + boxA.h * 0.36, w: boxA.w - 0.06, h: boxA.h * 0.58 },
          fontSize: 27,
          fontWeight: '600',
          color: ctx.look.text,
          align: 'center',
          start: start + 0.16,
          bgForContrast: ctx.look.surface,
        }),
        {
          id: nextId(ctx, 'cmp_b'),
          type: 'shape',
          shape: 'roundRect',
          x: boxB.x + boxB.w / 2,
          y: boxB.y + boxB.h / 2,
          w: boxB.w,
          h: boxB.h,
          radius: 20,
          fill: ctx.look.surfaceAlt,
          stroke: ctx.look.accent,
          strokeWidth: 2.5,
          anchor: 'center',
          start: start + 0.18,
          end: ctx.duration,
          animations: [{ preset: 'slideRight', start: start + 0.18, duration: 0.45, easing: 'easeOut' }],
        },
        makeTextLayer(ctx, {
          idPrefix: 'cmp_bt',
          text: rightTitle,
          box: { x: boxB.x + 0.03, y: boxB.y + 0.02, w: boxB.w - 0.06, h: boxB.h * 0.34 },
          fontSize: 30,
          fontWeight: '800',
          color: ctx.look.accent,
          align: 'center',
          start: start + 0.26,
          bgForContrast: ctx.look.surfaceAlt,
        }),
        makeTextLayer(ctx, {
          idPrefix: 'cmp_bb',
          text: rightBody,
          box: { x: boxB.x + 0.03, y: boxB.y + boxB.h * 0.36, w: boxB.w - 0.06, h: boxB.h * 0.58 },
          fontSize: 27,
          fontWeight: '600',
          color: ctx.look.text,
          align: 'center',
          start: start + 0.32,
          bgForContrast: ctx.look.surfaceAlt,
        }),
        {
          id: nextId(ctx, 'cmp_vs_bg'),
          type: 'shape',
          shape: 'circle',
          x: cx,
          y: cy,
          w: 0.09,
          h: aspectY(0.09, ctx.width, ctx.height),
          fill: ctx.look.accent,
          anchor: 'center',
          start: start + 0.25,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: start + 0.25, duration: 0.35, easing: 'backOut' }],
        },
        makeTextLayer(ctx, {
          idPrefix: 'cmp_vs',
          text: 'VS',
          box: { x: cx - 0.04, y: cy - 0.03, w: 0.08, h: 0.06 },
          fontSize: 24,
          fontWeight: '800',
          color: ensureReadableColor('#0B0B10', ctx.look.accent, 4.5, '#111827'),
          align: 'center',
          start: start + 0.28,
          preset: 'fadeIn',
          bgForContrast: ctx.look.accent,
        }),
      ];

      return {
        layers,
        minDuration: 3.3,
        readingWords: estimateWords(`${leftTitle} ${leftBody} ${rightTitle} ${rightBody}`),
      };
    }

    case 'timeline': {
      trackComponent(ctx, 'timeline');
      const rawItems = Array.isArray(p.items)
        ? p.items.slice(0, 5)
        : [
            { label: 'Day 1', title: 'Launch' },
            { label: 'Week 2', title: 'Iterate' },
            { label: 'Month 1', title: 'Scale' },
          ];
      const items = rawItems.map((it, idx) => {
        const o = (typeof it === 'object' && it ? it : { title: String(it) }) as Record<string, unknown>;
        return {
          label: String(o.label || o.year || o.time || `Step ${idx + 1}`),
          title: String(o.title || o.text || ''),
        };
      });
      const layers: SceneLayer[] = [];
      let words = 0;

      if (isPortrait) {
        const lineX = box.x + 0.08;
        layers.push({
          id: nextId(ctx, 'tl_line'),
          type: 'line',
          x: lineX,
          y: box.y + 0.05,
          x2: lineX,
          y2: box.y + box.h - 0.05,
          stroke: ctx.look.accent,
          strokeWidth: 4,
          start,
          end: ctx.duration,
          animations: [{ preset: 'drawOn', start, duration: 0.9, easing: 'easeOut' }],
        });
        const rowH = box.h / items.length;
        items.forEach((it, idx) => {
          words += estimateWords(it.label) + estimateWords(it.title);
          const py = box.y + idx * rowH + rowH / 2;
          const delay = start + 0.15 + idx * 0.2;
          layers.push({
            id: nextId(ctx, 'tl_dot'),
            type: 'shape',
            shape: 'circle',
            x: lineX,
            y: py,
            w: 0.045,
            h: aspectY(0.045, ctx.width, ctx.height),
            fill: ctx.look.accent,
            stroke: ctx.look.bg[0],
            strokeWidth: 3,
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start: delay, duration: 0.3, easing: 'backOut' }],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'tl_lbl',
              text: `${it.label}: ${it.title}`.trim(),
              box: { x: lineX + 0.05, y: box.y + idx * rowH, w: Math.max(0.2, box.x + box.w - lineX - 0.06), h: rowH },
              fontSize: 28,
              fontWeight: '700',
              color: ctx.look.text,
              align: 'left',
              start: delay + 0.05,
              preset: 'slideRight',
            })
          );
        });
      } else {
        const lineY = cy;
        layers.push({
          id: nextId(ctx, 'tl_line'),
          type: 'line',
          x: box.x + 0.04,
          y: lineY,
          x2: box.x + box.w - 0.04,
          y2: lineY,
          stroke: ctx.look.accent,
          strokeWidth: 4,
          start,
          end: ctx.duration,
          animations: [{ preset: 'drawOn', start, duration: 0.9, easing: 'easeOut' }],
        });
        const colW = box.w / items.length;
        items.forEach((it, idx) => {
          words += estimateWords(it.label) + estimateWords(it.title);
          const px = box.x + idx * colW + colW / 2;
          const delay = start + 0.15 + idx * 0.2;
          layers.push({
            id: nextId(ctx, 'tl_dot'),
            type: 'shape',
            shape: 'circle',
            x: px,
            y: lineY,
            w: 0.032,
            h: aspectY(0.032, ctx.width, ctx.height),
            fill: ctx.look.accent,
            stroke: ctx.look.bg[0],
            strokeWidth: 3,
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start: delay, duration: 0.3, easing: 'backOut' }],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'tl_top',
              text: it.label,
              box: { x: box.x + idx * colW + 0.01, y: box.y, w: colW - 0.02, h: box.h * 0.38 },
              fontSize: 26,
              fontWeight: '800',
              color: ctx.look.accent,
              align: 'center',
              start: delay,
            })
          );
          if (it.title) {
            layers.push(
              makeTextLayer(ctx, {
                idPrefix: 'tl_bot',
                text: it.title,
                box: { x: box.x + idx * colW + 0.01, y: lineY + 0.06, w: colW - 0.02, h: box.h * 0.38 },
                fontSize: 24,
                fontWeight: '600',
                color: ctx.look.text,
                align: 'center',
                start: delay + 0.08,
              })
            );
          }
        });
      }
      return { layers, minDuration: 3.2, readingWords: words };
    }

    case 'flow': {
      trackComponent(ctx, 'flow');
      const toNodeLabel = (it: unknown): string =>
        typeof it === 'string'
          ? it
          : String(
              (it as Record<string, unknown>)?.label ||
                (it as Record<string, unknown>)?.title ||
                (it as Record<string, unknown>)?.text ||
                it
            );
      const rawNodes = Array.isArray(p.nodes)
        ? p.nodes.slice(0, 4).map(toNodeLabel)
        : Array.isArray(p.items)
          ? p.items.slice(0, 4).map(toNodeLabel)
          : ['Input', 'Process', 'Result'];
      const nodes = rawNodes.length > 0 ? rawNodes : ['Input', 'Output'];
      const layers: SceneLayer[] = [];
      let words = 0;

      if (isPortrait) {
        const slotH = box.h / nodes.length;
        const cardH = slotH * 0.62;
        nodes.forEach((label, idx) => {
          words += estimateWords(label);
          const delay = start + idx * 0.24;
          const nodeY = box.y + idx * slotH + cardH / 2;
          layers.push({
            id: nextId(ctx, 'flow_n'),
            type: 'shape',
            shape: 'roundRect',
            x: cx,
            y: nodeY,
            w: Math.min(box.w, 0.72),
            h: cardH,
            radius: 18,
            fill: ctx.look.surface,
            stroke: idx === nodes.length - 1 ? ctx.look.accent : ctx.look.accent2,
            strokeWidth: 2,
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start: delay, duration: 0.35, easing: 'backOut' }],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'flow_t',
              text: label,
              box: { x: cx - 0.32, y: box.y + idx * slotH, w: 0.64, h: cardH },
              fontSize: 28,
              fontWeight: '700',
              color: ctx.look.text,
              align: 'center',
              start: delay + 0.06,
              bgForContrast: ctx.look.surface,
            })
          );
          if (idx < nodes.length - 1) {
            layers.push({
              id: nextId(ctx, 'flow_arr'),
              type: 'line',
              x: cx,
              y: nodeY + cardH / 2 + 0.01,
              x2: cx,
              y2: box.y + (idx + 1) * slotH - 0.01,
              stroke: ctx.look.accent,
              strokeWidth: 4,
              start: delay + 0.15,
              end: ctx.duration,
              animations: [{ preset: 'drawOn', start: delay + 0.15, duration: 0.3, easing: 'easeOut' }],
            });
          }
        });
      } else {
        const slotW = box.w / nodes.length;
        const cardW = slotW * 0.76;
        const cardH = Math.min(box.h * 0.62, 0.22);
        nodes.forEach((label, idx) => {
          words += estimateWords(label);
          const delay = start + idx * 0.24;
          const nodeX = box.x + idx * slotW + cardW / 2;
          layers.push({
            id: nextId(ctx, 'flow_n'),
            type: 'shape',
            shape: 'roundRect',
            x: nodeX,
            y: cy,
            w: cardW,
            h: cardH,
            radius: 18,
            fill: ctx.look.surface,
            stroke: idx === nodes.length - 1 ? ctx.look.accent : ctx.look.accent2,
            strokeWidth: 2,
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start: delay, duration: 0.35, easing: 'backOut' }],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'flow_t',
              text: label,
              box: { x: nodeX - cardW * 0.44, y: cy - cardH / 2, w: cardW * 0.88, h: cardH },
              fontSize: 26,
              fontWeight: '700',
              color: ctx.look.text,
              align: 'center',
              start: delay + 0.06,
              bgForContrast: ctx.look.surface,
            })
          );
          if (idx < nodes.length - 1) {
            layers.push({
              id: nextId(ctx, 'flow_arr'),
              type: 'line',
              x: nodeX + cardW / 2 + 0.01,
              y: cy,
              x2: box.x + (idx + 1) * slotW - 0.01,
              y2: cy,
              stroke: ctx.look.accent,
              strokeWidth: 4,
              start: delay + 0.15,
              end: ctx.duration,
              animations: [{ preset: 'drawOn', start: delay + 0.15, duration: 0.3, easing: 'easeOut' }],
            });
          }
        });
      }
      return { layers, minDuration: 3.2, readingWords: words };
    }

    case 'pill-list': {
      trackComponent(ctx, 'pill-list');
      const items = Array.isArray(p.items)
        ? p.items.slice(0, 6).map((it) =>
            typeof it === 'string'
              ? it
              : String(
                  (it as Record<string, unknown>)?.label ||
                    (it as Record<string, unknown>)?.title ||
                    (it as Record<string, unknown>)?.text ||
                    it
                )
          )
        : ['Fast', 'Clear', 'Visual'];
      const cols = isPortrait ? 2 : Math.min(3, items.length);
      const rows = Math.ceil(items.length / cols);
      const cellW = box.w / cols;
      const cellH = box.h / rows;
      const layers: SceneLayer[] = [];
      let words = 0;

      items.forEach((label, idx) => {
        words += estimateWords(label);
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const px = box.x + c * cellW + cellW / 2;
        const py = box.y + r * cellH + cellH / 2;
        const delay = start + idx * 0.12;
        layers.push({
          id: nextId(ctx, 'pill_bg'),
          type: 'shape',
          shape: 'roundRect',
          x: px,
          y: py,
          w: cellW * 0.88,
          h: Math.min(cellH * 0.72, 0.085),
          radius: 24,
          fill: ctx.look.surface,
          stroke: idx === 0 ? ctx.look.accent : ctx.look.line,
          strokeWidth: 1.5,
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay, duration: 0.3, easing: 'backOut' }],
        });
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'pill_t',
            text: label,
            box: { x: px - cellW * 0.4, y: py - cellH * 0.35, w: cellW * 0.8, h: cellH * 0.7 },
            fontSize: 24,
            fontWeight: '600',
            color: ctx.look.text,
            align: 'center',
            start: delay + 0.05,
            bgForContrast: ctx.look.surface,
          })
        );
      });
      return { layers, minDuration: 2.5, readingWords: words };
    }

    case 'stat-grid': {
      trackComponent(ctx, 'stat-grid');
      const rawStats = Array.isArray(p.items)
        ? p.items.slice(0, 4)
        : [
            { value: '10x', label: 'Faster' },
            { value: '95%', label: 'Retention' },
          ];
      const cols = isPortrait && rawStats.length > 2 ? 2 : Math.min(rawStats.length, isPortrait ? 2 : 3);
      const rows = Math.ceil(rawStats.length / cols);
      const cellW = box.w / cols;
      const cellH = box.h / rows;
      const layers: SceneLayer[] = [];
      let words = 0;

      rawStats.forEach((raw, idx) => {
        const o = (typeof raw === 'object' && raw ? raw : { value: String(raw), label: '' }) as Record<string, unknown>;
        const val = String(o.value ?? o.number ?? '100%');
        const lbl = String(o.label ?? o.title ?? '');
        words += estimateWords(val) + estimateWords(lbl);
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const bx = box.x + c * cellW + 0.015;
        const by = box.y + r * cellH + 0.015;
        const bw = cellW - 0.03;
        const bh = cellH - 0.03;
        const delay = start + idx * 0.14;
        layers.push({
          id: nextId(ctx, 'sg_card'),
          type: 'shape',
          shape: 'roundRect',
          x: bx + bw / 2,
          y: by + bh / 2,
          w: bw,
          h: bh,
          radius: 18,
          fill: ctx.look.surface,
          stroke: ctx.look.line,
          strokeWidth: 1.5,
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay, duration: 0.35, easing: 'backOut' }],
        });
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'sg_val',
            text: val,
            box: { x: bx + 0.015, y: by + bh * 0.12, w: bw - 0.03, h: bh * 0.42 },
            fontSize: 40,
            fontWeight: '800',
            color: idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2,
            align: 'center',
            start: delay + 0.06,
            bgForContrast: ctx.look.surface,
          })
        );
        if (lbl) {
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'sg_lbl',
              text: lbl,
              box: { x: bx + 0.015, y: by + bh * 0.56, w: bw - 0.03, h: bh * 0.34 },
              fontSize: 22,
              fontWeight: '600',
              color: ctx.look.muted,
              align: 'center',
              start: delay + 0.1,
              bgForContrast: ctx.look.surface,
            })
          );
        }
      });
      return { layers, minDuration: 2.8, readingWords: words };
    }

    case 'icon': {
      trackComponent(ctx, 'icon');
      const iconName = normalizeIconName(p.name || p.icon);
      const size = clamp(Number(p.size) || (isPortrait ? 72 : 68), 28, 140);
      return {
        layers: [
          {
            id: nextId(ctx, 'ico'),
            type: 'icon',
            name: iconName,
            size,
            color: typeof p.color === 'string' ? p.color : ctx.look.accent,
            x: cx,
            y: cy,
            anchor: 'center',
            start,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start, duration: 0.4, easing: 'backOut' }],
          },
        ],
        minDuration: 1.5,
        readingWords: 0,
      };
    }

    case 'shape': {
      trackComponent(ctx, 'shape');
      const shape = p.shape === 'circle' || p.shape === 'rect' ? p.shape : 'roundRect';
      return {
        layers: [
          {
            id: nextId(ctx, 'shp'),
            type: 'shape',
            shape,
            x: cx,
            y: cy,
            w: box.w,
            h: shape === 'circle' ? aspectY(Math.min(box.w, box.h), ctx.width, ctx.height) : box.h,
            radius: 20,
            fill: typeof p.fill === 'string' ? p.fill : ctx.look.surface,
            stroke: typeof p.stroke === 'string' ? p.stroke : ctx.look.line,
            strokeWidth: 2,
            anchor: 'center',
            start,
            end: ctx.duration,
            animations: [{ preset: 'fadeIn', start, duration: 0.35, easing: 'easeOut' }],
          },
        ],
        minDuration: 1.5,
        readingWords: 0,
      };
    }

    case 'blob': {
      trackComponent(ctx, 'blob');
      const w = clamp(Number(p.w) || box.w, 0.15, 0.7);
      return {
        layers: [
          {
            id: nextId(ctx, 'blob'),
            type: 'shape',
            shape: 'circle',
            x: cx,
            y: cy,
            w,
            h: aspectY(w, ctx.width, ctx.height),
            fill: ctx.look.accent,
            opacity: 0.16,
            anchor: 'center',
            start,
            end: ctx.duration,
            animations: [{ preset: 'float', start, duration: 2.5, easing: 'easeInOut' }],
          },
        ],
        minDuration: 1.5,
        readingWords: 0,
      };
    }

    case 'divider': {
      trackComponent(ctx, 'divider');
      return {
        layers: [
          {
            id: nextId(ctx, 'div'),
            type: 'line',
            x: cx,
            y: cy,
            w: clamp(box.w * 0.7, 0.18, 0.8),
            h: 0.005,
            fill: ctx.look.accent,
            anchor: 'center',
            start,
            end: ctx.duration,
            animations: [{ preset: 'drawOn', start, duration: 0.5, easing: 'easeOut' }],
          },
        ],
        minDuration: 1.4,
        readingWords: 0,
      };
    }

    case 'grid-bg': {
      trackComponent(ctx, 'grid-bg');
      const layers: SceneLayer[] = [];
      for (let i = 1; i <= 3; i++) {
        const frac = i / 4;
        layers.push({
          id: nextId(ctx, 'grid_v'),
          type: 'line',
          x: box.x + box.w * frac,
          y: box.y,
          x2: box.x + box.w * frac,
          y2: box.y + box.h,
          stroke: ctx.look.line,
          strokeWidth: 1,
          opacity: 0.35,
          start,
          end: ctx.duration,
          animations: [{ preset: 'fadeIn', start, duration: 0.4, easing: 'easeOut' }],
        });
        layers.push({
          id: nextId(ctx, 'grid_h'),
          type: 'line',
          x: box.x,
          y: box.y + box.h * frac,
          x2: box.x + box.w,
          y2: box.y + box.h * frac,
          stroke: ctx.look.line,
          strokeWidth: 1,
          opacity: 0.35,
          start,
          end: ctx.duration,
          animations: [{ preset: 'fadeIn', start, duration: 0.4, easing: 'easeOut' }],
        });
      }
      return { layers, minDuration: 1.5, readingWords: 0 };
    }

    case 'highlight': {
      trackComponent(ctx, 'highlight');
      const kind = String(p.kind || 'ring');
      if (kind === 'underline') {
        return {
          layers: [
            {
              id: nextId(ctx, 'hl_line'),
              type: 'line',
              x: cx,
              y: box.y + box.h * 0.86,
              w: box.w * 0.84,
              h: 0.008,
              fill: ctx.look.accent,
              anchor: 'center',
              start,
              end: ctx.duration,
              animations: [{ preset: 'drawOn', start, duration: 0.45, easing: 'easeOut' }],
            },
          ],
          minDuration: 1.5,
          readingWords: 0,
        };
      }
      return {
        layers: [
          {
            id: nextId(ctx, 'hl_ring'),
            type: 'shape',
            shape: 'roundRect',
            x: cx,
            y: cy,
            w: box.w + 0.02,
            h: box.h + 0.02,
            radius: 18,
            fill: kind === 'spotlight' ? ctx.look.accent : undefined,
            opacity: kind === 'spotlight' ? 0.14 : 0.95,
            stroke: ctx.look.accent,
            strokeWidth: 3,
            anchor: 'center',
            start,
            end: ctx.duration,
            animations: [{ preset: 'pulse', start, duration: 1.2, easing: 'easeInOut' }],
          },
        ],
        minDuration: 1.5,
        readingWords: 0,
      };
    }

    default:
      return null;
  }
}
