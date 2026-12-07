import { SceneLayer } from '@/lib/sceneSchema';
import { getLabels } from '../labels';
import { resolveSurfaceTone } from '../looks';
import { px, sizeFor, TOKENS } from '../tokens';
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

function stagedDelay(start: number, idx: number, count: number, duration: number): number {
  if (count <= 1) return start;
  const perItemStep = duration > 5 ? 0.1 : 0.085;
  const maxSpan = Math.max(0.2, duration * 0.64 - start);
  const span = Math.min(maxSpan, (count - 1) * perItemStep);
  return Number((start + (idx / Math.max(1, count - 1)) * span).toFixed(2));
}

export function compileStructureOrVisualComponent(
  name: string,
  p: Record<string, unknown>,
  box: Box,
  ctx: ComponentCompileContext
): ComponentOutput | null {
  const { cx, cy } = boxCenter(box);
  const start = ctx.delay;
  const isPortrait = ctx.width < ctx.height;
  const heroScale = ctx.heroScale ?? 1;
  const L = getLabels(ctx.language);

  switch (name) {
    case 'checklist': {
      trackComponent(ctx, 'checklist');
      const rawItems = Array.isArray(p.items)
        ? p.items.slice(0, 5)
        : [L.clearIdea, L.visualProof, L.strongEnding];
      const items = rawItems.map((it) =>
        typeof it === 'string'
          ? it
          : String((it as Record<string, unknown>)?.text || (it as Record<string, unknown>)?.label || it)
      );
      const effectiveH = Math.min(box.h, items.length * (isPortrait ? 0.12 : 0.145));
      const startY = cy - effectiveH / 2;
      const rowH = effectiveH / Math.max(1, items.length);
      const layers: SceneLayer[] = [];
      let words = 0;

      items.forEach((text, idx) => {
        words += estimateWords(text);
        const delay = stagedDelay(start, idx, items.length, ctx.duration);
        const ry = startY + idx * rowH;
        const iconSizeNorm = isPortrait ? 0.068 : 0.042;
        const iconH = Math.min(rowH * 0.72, aspectY(iconSizeNorm, ctx.width, ctx.height));
        const dotX = box.x + iconSizeNorm * 0.85;
        const cardFill = resolveSurfaceTone(ctx.look, idx);

        layers.push({
          id: nextId(ctx, 'chk_bg'),
          type: 'shape',
          shape: 'roundRect',
          x: cx,
          y: ry + rowH / 2,
          w: box.w,
          h: rowH * 0.84,
          radius: sizeFor('radius-sm', ctx),
          fill: cardFill,
          stroke: idx === 0 ? ctx.look.accent : idx === 1 ? ctx.look.accent2 : ctx.look.line,
          strokeWidth: idx === 0 ? sizeFor('stroke', ctx) : sizeFor('stroke-thin', ctx),
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [{ preset: 'slideRight', start: delay, duration: 0.38, easing: 'easeOut' }],
        });
        layers.push({
          id: nextId(ctx, 'chk_dot'),
          type: 'shape',
          shape: 'circle',
          x: dotX,
          y: ry + rowH / 2,
          w: iconSizeNorm * 0.85,
          h: iconH * 0.85,
          fill: idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2,
          anchor: 'center',
          start: delay + 0.08,
          end: ctx.duration,
          animations: [
            { preset: 'popIn', start: delay + 0.08, duration: 0.3, easing: 'backOut' },
            ...(idx === 0
              ? [
                  {
                    preset: 'pulse' as const,
                    start: clamp(delay + 0.5, 0.35, Math.max(0.4, ctx.duration - 0.85)),
                    duration: 0.45,
                    easing: 'easeInOut' as const,
                  },
                ]
              : []),
          ],
        });
        const dotFill = idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2;
        layers.push({
          id: nextId(ctx, 'chk_ico'),
          type: 'icon',
          name: 'check',
          size: sizeFor('ui-icon', ctx),
          color: ensureReadableColor('#0B0B10', dotFill, 4.5, '#111827'),
          x: dotX,
          y: ry + rowH / 2,
          anchor: 'center',
          start: delay + 0.1,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay + 0.1, duration: 0.28, easing: 'backOut' }],
        });
        const textX = dotX + iconSizeNorm * 0.72;
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'chk_txt',
            text,
            box: { x: textX, y: ry, w: Math.max(0.24, box.x + box.w - textX - 0.02), h: rowH },
            fontSize: sizeFor('body-compact', ctx),
            fontWeight: '700',
            color: ctx.look.text,
            align: 'left',
            start: delay + 0.08,
            preset: 'slideRight',
            bgForContrast: cardFill,
          })
        );
      });
      return { layers, minDuration: Math.max(2.8, 1.3 + items.length * 0.4), readingWords: words };
    }

    case 'steps': {
      trackComponent(ctx, 'steps');
      const rawItems = Array.isArray(p.items)
        ? p.items.slice(0, 4)
        : [{ title: L.planIt }, { title: L.designIt }, { title: L.publish }];
      const items = rawItems.map((it, i) => {
        if (typeof it === 'string') return { title: it, desc: '' };
        const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
        return {
          title: String(o.title || o.label || o.text || `${L.stepWord} ${i + 1}`),
          desc: typeof o.desc === 'string' ? o.desc : typeof o.subtitle === 'string' ? o.subtitle : '',
        };
      });
      const effectiveH = Math.min(box.h, items.length * (isPortrait ? 0.14 : 0.165));
      const startY = cy - effectiveH / 2;
      const rowH = effectiveH / Math.max(1, items.length);
      const layers: SceneLayer[] = [];
      let words = 0;

      items.forEach((step, idx) => {
        words += estimateWords(step.title) + estimateWords(step.desc);
        const delay = stagedDelay(start, idx, items.length, ctx.duration);
        const ry = startY + idx * rowH;
        const badgeW = isPortrait ? 0.082 : 0.052;
        const badgeH = Math.min(rowH * 0.72, aspectY(badgeW, ctx.width, ctx.height));
        const badgeX = box.x + badgeW * 0.78;
        const cardFill = resolveSurfaceTone(ctx.look, idx);
        const badgeFill = idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2;

        layers.push({
          id: nextId(ctx, 'step_card'),
          type: 'shape',
          shape: 'roundRect',
          x: cx,
          y: ry + rowH / 2,
          w: box.w,
          h: rowH * 0.85,
          radius: sizeFor('radius-sm', ctx),
          fill: cardFill,
          stroke: idx === 0 ? ctx.look.accent : idx === 1 ? ctx.look.accent2 : ctx.look.line,
          strokeWidth: idx === 0 ? sizeFor('stroke', ctx) : sizeFor('stroke-thin', ctx),
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [
            { preset: 'slideRight', start: delay, duration: 0.38, easing: 'easeOut' },
            ...(idx === items.length - 1
              ? [
                  {
                    preset: 'float' as const,
                    start: clamp(delay + 0.45, 0.4, Math.max(0.45, ctx.duration - 0.8)),
                    duration: 1.8,
                    easing: 'easeInOut' as const,
                  },
                ]
              : []),
          ],
        });
        layers.push({
          id: nextId(ctx, 'step_num_bg'),
          type: 'shape',
          shape: 'roundRect',
          x: badgeX,
          y: ry + rowH / 2,
          w: badgeW,
          h: badgeH,
          radius: sizeFor('radius-xs', ctx),
          fill: badgeFill,
          anchor: 'center',
          start: delay + 0.05,
          end: ctx.duration,
          animations: [
            { preset: 'popIn', start: delay + 0.05, duration: 0.3, easing: 'backOut' },
            ...(idx === 0
              ? [
                  {
                    preset: 'pulse' as const,
                    start: clamp(delay + 0.48, 0.35, Math.max(0.4, ctx.duration - 0.85)),
                    duration: 0.45,
                    easing: 'easeInOut' as const,
                  },
                ]
              : []),
          ],
        });
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'step_num',
            text: `${idx + 1}`,
            box: { x: badgeX - badgeW / 2, y: ry, w: badgeW, h: rowH },
            fontSize: sizeFor('caption', ctx),
            fontWeight: '800',
            color: ensureReadableColor('#0B0B10', badgeFill, 4.5, '#111827'),
            align: 'center',
            start: delay + 0.07,
            preset: 'popIn',
            bgForContrast: badgeFill,
          })
        );
        const txt = step.desc ? `${step.title} — ${step.desc}` : step.title;
        const textX = badgeX + badgeW * 0.72;
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'step_txt',
            text: txt,
            box: { x: textX, y: ry, w: Math.max(0.24, box.x + box.w - textX - 0.02), h: rowH },
            fontSize: sizeFor('body-compact', ctx),
            fontWeight: '700',
            color: ctx.look.text,
            align: 'left',
            start: delay + 0.1,
            preset: 'slideRight',
            bgForContrast: cardFill,
          })
        );
      });
      return { layers, minDuration: Math.max(3.0, 1.4 + items.length * 0.45), readingWords: words };
    }

    case 'compare': {
      trackComponent(ctx, 'compare');
      const left = (typeof p.left === 'object' && p.left ? p.left : {}) as Record<string, unknown>;
      const right = (typeof p.right === 'object' && p.right ? p.right : {}) as Record<string, unknown>;
      const leftTitle = String(left.title || p.aTitle || L.optionA);
      const leftBody = String(left.text || left.body || p.aText || L.manualApproach);
      const rightTitle = String(right.title || p.bTitle || L.optionB);
      const rightBody = String(right.text || right.body || p.bText || L.guidedWorkflow);

      const cardH = isPortrait ? Math.min(box.h * 0.41, 0.34) : clamp(box.h * 0.58, 0.34, 0.48);
      const cardY = cy - cardH / 2;
      const boxA: Box = isPortrait
        ? { x: box.x, y: cy - cardH - 0.035, w: box.w, h: cardH }
        : { x: box.x, y: cardY, w: box.w * 0.46, h: cardH };
      const boxB: Box = isPortrait
        ? { x: box.x, y: cy + 0.035, w: box.w, h: cardH }
        : { x: box.x + box.w * 0.54, y: cardY, w: box.w * 0.46, h: cardH };

      const leftFill = ctx.look.surface;
      const rightFill = ctx.look.surface3;
      const rightRevealStart =
        ctx.duration > 5
          ? clamp(ctx.duration * 0.28, start + 0.45, ctx.duration * 0.42)
          : clamp(start + Math.min(0.45, ctx.duration * 0.16), start + 0.15, Math.max(start + 0.2, ctx.duration * 0.35));

      const layers: SceneLayer[] = [
        {
          id: nextId(ctx, 'cmp_a'),
          type: 'shape',
          shape: 'roundRect',
          x: boxA.x + boxA.w / 2,
          y: boxA.y + boxA.h / 2,
          w: boxA.w,
          h: boxA.h,
          radius: sizeFor('radius-sm', ctx),
          fill: leftFill,
          stroke: ctx.look.accent2,
          strokeWidth: sizeFor('stroke-thin', ctx),
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [{ preset: 'slideLeft', start, duration: 0.45, easing: 'easeOut' }],
        },
        makeTextLayer(ctx, {
          idPrefix: 'cmp_at',
          text: leftTitle,
          box: { x: boxA.x + 0.03, y: boxA.y + 0.02, w: boxA.w - 0.06, h: boxA.h * 0.34 },
          fontSize: sizeFor('body', ctx),
          fontWeight: '800',
          color: ensureReadableColor(ctx.look.accent2, leftFill, 4.5, ctx.look.text),
          align: 'center',
          start: start + 0.08,
          preset: 'slideUp',
          bgForContrast: leftFill,
        }),
        makeTextLayer(ctx, {
          idPrefix: 'cmp_ab',
          text: leftBody,
          box: { x: boxA.x + 0.03, y: boxA.y + boxA.h * 0.36, w: boxA.w - 0.06, h: boxA.h * 0.58 },
          fontSize: sizeFor('body-compact', ctx),
          fontWeight: '600',
          color: ctx.look.text,
          align: 'center',
          start: start + 0.14,
          preset: 'fadeIn',
          bgForContrast: leftFill,
        }),
        {
          id: nextId(ctx, 'cmp_b'),
          type: 'shape',
          shape: 'roundRect',
          x: boxB.x + boxB.w / 2,
          y: boxB.y + boxB.h / 2,
          w: boxB.w,
          h: boxB.h,
          radius: sizeFor('radius-sm', ctx),
          fill: rightFill,
          stroke: ctx.look.accent,
          strokeWidth: sizeFor('stroke', ctx),
          anchor: 'center',
          start: rightRevealStart,
          end: ctx.duration,
          animations: [
            { preset: 'slideRight', start: rightRevealStart, duration: 0.48, easing: 'easeOut' },
            {
              preset: 'float',
              start: clamp(rightRevealStart + 0.5, 0.5, Math.max(0.55, ctx.duration - 0.8)),
              duration: 1.8,
              easing: 'easeInOut',
            },
          ],
        },
        makeTextLayer(ctx, {
          idPrefix: 'cmp_bt',
          text: rightTitle,
          box: { x: boxB.x + 0.03, y: boxB.y + 0.02, w: boxB.w - 0.06, h: boxB.h * 0.34 },
          fontSize: sizeFor('body', ctx),
          fontWeight: '800',
          color: ensureReadableColor(ctx.look.accent, rightFill, 4.5, ctx.look.text),
          align: 'center',
          start: rightRevealStart + 0.08,
          preset: 'slideUp',
          bgForContrast: rightFill,
        }),
        makeTextLayer(ctx, {
          idPrefix: 'cmp_bb',
          text: rightBody,
          box: { x: boxB.x + 0.03, y: boxB.y + boxB.h * 0.36, w: boxB.w - 0.06, h: boxB.h * 0.58 },
          fontSize: sizeFor('body-compact', ctx),
          fontWeight: '700',
          color: ctx.look.text,
          align: 'center',
          start: rightRevealStart + 0.14,
          preset: 'fadeIn',
          bgForContrast: rightFill,
          extraAnimations: [
            {
              preset: 'float',
              start: clamp(rightRevealStart + 0.5, 0.5, Math.max(0.55, ctx.duration - 0.8)),
              duration: 1.8,
              easing: 'easeInOut',
            },
          ],
        }),
        {
          id: nextId(ctx, 'cmp_vs_bg'),
          type: 'shape',
          shape: 'circle',
          x: cx,
          y: cy,
          w: isPortrait ? 0.105 : 0.075,
          h: aspectY(isPortrait ? 0.105 : 0.075, ctx.width, ctx.height),
          fill: ctx.look.accent,
          anchor: 'center',
          start: rightRevealStart + 0.06,
          end: ctx.duration,
          animations: [
            { preset: 'popIn', start: rightRevealStart + 0.06, duration: 0.35, easing: 'backOut' },
            {
              preset: 'pulse',
              start: clamp(rightRevealStart + 0.5, 0.35, Math.max(0.4, ctx.duration - 0.85)),
              duration: 0.45,
              easing: 'easeInOut',
            },
          ],
        },
        makeTextLayer(ctx, {
          idPrefix: 'cmp_vs',
          text: L.vs,
          box: { x: cx - 0.04, y: cy - 0.03, w: 0.08, h: 0.06 },
          fontSize: sizeFor('caption', ctx),
          fontWeight: '800',
          color: ensureReadableColor('#0B0B10', ctx.look.accent, 4.5, '#111827'),
          align: 'center',
          start: rightRevealStart + 0.1,
          preset: 'popIn',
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
        ? p.items.slice(0, 4)
        : [
            { label: L.day1, title: L.launch },
            { label: L.week2, title: L.iterate },
            { label: L.month1, title: L.scale },
          ];
      const items = rawItems.map((it, idx) => {
        const o = (typeof it === 'object' && it ? it : { title: String(it) }) as Record<string, unknown>;
        return {
          label: String(o.label || o.year || o.time || `${L.stepWord} ${idx + 1}`),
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
          strokeWidth: sizeFor('stroke', ctx),
          start,
          end: ctx.duration,
          animations: [{ preset: 'drawOn', start, duration: 0.9, easing: 'easeOut' }],
        });
        const rowH = box.h / items.length;
        items.forEach((it, idx) => {
          words += estimateWords(it.label) + estimateWords(it.title);
          const py = box.y + idx * rowH + rowH / 2;
          const delay = stagedDelay(start + 0.08, idx, items.length, ctx.duration);
          layers.push({
            id: nextId(ctx, 'tl_dot'),
            type: 'shape',
            shape: 'circle',
            x: lineX,
            y: py,
            w: 0.052,
            h: aspectY(0.052, ctx.width, ctx.height),
            fill: ctx.look.accent,
            stroke: ctx.look.bg[0],
            strokeWidth: sizeFor('stroke-thin', ctx),
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [
              { preset: 'popIn', start: delay, duration: 0.3, easing: 'backOut' },
              ...(idx === items.length - 1
                ? [
                    {
                      preset: 'pulse' as const,
                      start: clamp(delay + 0.55, 0.35, Math.max(0.4, ctx.duration - 0.85)),
                      duration: 0.45,
                      easing: 'easeInOut' as const,
                    },
                  ]
                : []),
            ],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'tl_lbl',
              text: `${it.label}: ${it.title}`.trim(),
              box: { x: lineX + 0.06, y: box.y + idx * rowH, w: Math.max(0.24, box.x + box.w - lineX - 0.07), h: rowH },
              fontSize: sizeFor('body-compact', ctx),
              fontWeight: '700',
              color: ctx.look.text,
              align: 'left',
              start: delay + 0.05,
              preset: 'slideRight',
              ...(idx === items.length - 1
                ? {
                    extraAnimations: [
                      {
                        preset: 'float' as const,
                        start: clamp(delay + 0.4, 0.3, Math.max(0.35, ctx.duration - 0.8)),
                        duration: 1.8,
                        easing: 'easeInOut' as const,
                      },
                    ],
                  }
                : {}),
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
          strokeWidth: sizeFor('stroke', ctx),
          start,
          end: ctx.duration,
          animations: [{ preset: 'drawOn', start, duration: 0.9, easing: 'easeOut' }],
        });
        const colW = box.w / items.length;
        items.forEach((it, idx) => {
          words += estimateWords(it.label) + estimateWords(it.title);
          const pxPos = box.x + idx * colW + colW / 2;
          const delay = stagedDelay(start + 0.08, idx, items.length, ctx.duration);
          layers.push({
            id: nextId(ctx, 'tl_dot'),
            type: 'shape',
            shape: 'circle',
            x: pxPos,
            y: lineY,
            w: 0.036,
            h: aspectY(0.036, ctx.width, ctx.height),
            fill: ctx.look.accent,
            stroke: ctx.look.bg[0],
            strokeWidth: sizeFor('stroke-thin', ctx),
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start: delay, duration: 0.3, easing: 'backOut' }],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'tl_top',
              text: it.label,
              box: { x: box.x + idx * colW + 0.01, y: box.y, w: colW - 0.02, h: box.h * 0.34 },
              fontSize: sizeFor('body-compact', ctx),
              fontWeight: '800',
              color: ctx.look.accent,
              align: 'center',
              start: delay,
              preset: 'slideDown',
            })
          );
          if (it.title) {
            layers.push(
              makeTextLayer(ctx, {
                idPrefix: 'tl_bot',
                text: it.title,
                box: { x: box.x + idx * colW + 0.01, y: lineY + 0.08, w: colW - 0.02, h: box.h * 0.36 },
                fontSize: sizeFor('body-compact', ctx),
                fontWeight: '600',
                color: ctx.look.text,
                align: 'center',
                start: delay + 0.08,
                preset: 'slideUp',
                ...(idx === items.length - 1
                  ? {
                      extraAnimations: [
                        {
                          preset: 'float' as const,
                          start: clamp(delay + 0.4, 0.3, Math.max(0.35, ctx.duration - 0.8)),
                          duration: 1.8,
                          easing: 'easeInOut' as const,
                        },
                      ],
                    }
                  : {}),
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
          : [L.input, L.process, L.result];
      const nodes = rawNodes.length > 0 ? rawNodes : [L.input, L.output];
      const layers: SceneLayer[] = [];
      let words = 0;

      if (isPortrait) {
        const slotH = box.h / nodes.length;
        const cardH = slotH * 0.64;
        nodes.forEach((label, idx) => {
          words += estimateWords(label);
          const delay = stagedDelay(start, idx, nodes.length, ctx.duration);
          const nodeY = box.y + idx * slotH + cardH / 2;
          const isLast = idx === nodes.length - 1;
          const nodeFill = resolveSurfaceTone(ctx.look, idx);
          layers.push({
            id: nextId(ctx, 'flow_n'),
            type: 'shape',
            shape: 'roundRect',
            x: cx,
            y: nodeY,
            w: Math.min(box.w, 0.78),
            h: cardH,
            radius: sizeFor('radius-sm', ctx),
            fill: nodeFill,
            stroke: isLast ? ctx.look.accent : ctx.look.accent2,
            strokeWidth: sizeFor('stroke', ctx),
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [
              { preset: 'popIn', start: delay, duration: 0.35, easing: 'backOut' },
              ...(isLast
                ? [
                    {
                      preset: 'pulse' as const,
                      start: clamp(delay + 0.55, 0.4, Math.max(0.45, ctx.duration - 0.85)),
                      duration: 0.45,
                      easing: 'easeInOut' as const,
                    },
                  ]
                : []),
            ],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'flow_t',
              text: label,
              box: { x: cx - 0.34, y: box.y + idx * slotH, w: 0.68, h: cardH },
              fontSize: sizeFor('body-compact', ctx),
              fontWeight: '700',
              color: ctx.look.text,
              align: 'center',
              start: delay + 0.05,
              preset: 'slideRight',
              bgForContrast: nodeFill,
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
              strokeWidth: sizeFor('stroke', ctx),
              start: delay + 0.12,
              end: ctx.duration,
              animations: [{ preset: 'drawOn', start: delay + 0.12, duration: 0.35, easing: 'easeOut' }],
            });
          }
        });
      } else {
        const slotW = box.w / nodes.length;
        const cardW = slotW * 0.78;
        const cardH = Math.min(box.h * 0.65, 0.24);
        nodes.forEach((label, idx) => {
          words += estimateWords(label);
          const delay = stagedDelay(start, idx, nodes.length, ctx.duration);
          const nodeX = box.x + idx * slotW + cardW / 2;
          const isLast = idx === nodes.length - 1;
          const nodeFill = resolveSurfaceTone(ctx.look, idx);
          layers.push({
            id: nextId(ctx, 'flow_n'),
            type: 'shape',
            shape: 'roundRect',
            x: nodeX,
            y: cy,
            w: cardW,
            h: cardH,
            radius: sizeFor('radius-sm', ctx),
            fill: nodeFill,
            stroke: isLast ? ctx.look.accent : ctx.look.accent2,
            strokeWidth: sizeFor('stroke', ctx),
            anchor: 'center',
            start: delay,
            end: ctx.duration,
            animations: [
              { preset: 'popIn', start: delay, duration: 0.35, easing: 'backOut' },
              ...(isLast
                ? [
                    {
                      preset: 'pulse' as const,
                      start: clamp(delay + 0.55, 0.4, Math.max(0.45, ctx.duration - 0.85)),
                      duration: 0.45,
                      easing: 'easeInOut' as const,
                    },
                  ]
                : []),
            ],
          });
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'flow_t',
              text: label,
              box: { x: nodeX - cardW * 0.44, y: cy - cardH / 2, w: cardW * 0.88, h: cardH },
              fontSize: sizeFor('body-compact', ctx),
              fontWeight: '700',
              color: ctx.look.text,
              align: 'center',
              start: delay + 0.05,
              preset: 'slideRight',
              bgForContrast: nodeFill,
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
              strokeWidth: sizeFor('stroke', ctx),
              start: delay + 0.12,
              end: ctx.duration,
              animations: [{ preset: 'drawOn', start: delay + 0.12, duration: 0.35, easing: 'easeOut' }],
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
        : [L.fast, L.clear, L.visual];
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
        const pxPos = box.x + c * cellW + cellW / 2;
        const pyPos = box.y + r * cellH + cellH / 2;
        const delay = stagedDelay(start, idx, items.length, ctx.duration);
        const pillFill = resolveSurfaceTone(ctx.look, idx);
        layers.push({
          id: nextId(ctx, 'pill_bg'),
          type: 'shape',
          shape: 'roundRect',
          x: pxPos,
          y: pyPos,
          w: cellW * 0.9,
          h: Math.min(cellH * 0.76, 0.095),
          radius: sizeFor('radius-pill', ctx),
          fill: pillFill,
          stroke: idx === 0 ? ctx.look.accent : ctx.look.line,
          strokeWidth: sizeFor('stroke-thin', ctx),
          anchor: 'center',
          start: delay,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start: delay, duration: 0.3, easing: 'backOut' }],
        });
        layers.push(
          makeTextLayer(ctx, {
            idPrefix: 'pill_t',
            text: label,
            box: { x: pxPos - cellW * 0.4, y: pyPos - cellH * 0.35, w: cellW * 0.8, h: cellH * 0.7 },
            fontSize: sizeFor('caption', ctx),
            fontWeight: '700',
            color: ctx.look.text,
            align: 'center',
            start: delay + 0.05,
            preset: 'slideRight',
            bgForContrast: pillFill,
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
            { value: '10x', label: L.faster },
            { value: '95%', label: L.retention },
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
        const delay = stagedDelay(start, idx, rawStats.length, ctx.duration);
        const cardFill = resolveSurfaceTone(ctx.look, idx);
        layers.push({
          id: nextId(ctx, 'sg_card'),
          type: 'shape',
          shape: 'roundRect',
          x: bx + bw / 2,
          y: by + bh / 2,
          w: bw,
          h: bh,
          radius: sizeFor('radius-sm', ctx),
          fill: cardFill,
          stroke: idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2,
          strokeWidth: sizeFor('stroke-thin', ctx),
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
            fontSize: sizeFor('headline-md', ctx),
            fontWeight: '800',
            color: idx % 2 === 0 ? ctx.look.accent : ctx.look.accent2,
            align: 'center',
            start: delay + 0.06,
            preset: 'popIn',
            bgForContrast: cardFill,
          })
        );
        if (lbl) {
          layers.push(
            makeTextLayer(ctx, {
              idPrefix: 'sg_lbl',
              text: lbl,
              box: { x: bx + 0.015, y: by + bh * 0.56, w: bw - 0.03, h: bh * 0.34 },
              fontSize: sizeFor('caption', ctx),
              fontWeight: '600',
              color: ctx.look.text,
              align: 'center',
              start: delay + 0.1,
              preset: 'fadeIn',
              bgForContrast: cardFill,
            })
          );
        }
      });
      return { layers, minDuration: 2.8, readingWords: words };
    }

    case 'icon': {
      trackComponent(ctx, 'icon');
      const iconName = normalizeIconName(p.name || p.icon);
      if (!iconName) {
        return { layers: [], minDuration: 1.5, readingWords: 0 };
      }
      const roleStr = String(p.role || (p.hero === true ? 'hero' : p.inline === true ? 'inline' : '')).toLowerCase();
      const boxShortRatio = Math.min((box.w * ctx.width) / ctx.S, (box.h * ctx.height) / ctx.S);
      const isHero = roleStr === 'hero' || (roleStr !== 'inline' && roleStr !== 'card' && boxShortRatio >= 0.25);

      const iconPx = isHero
        ? Math.round(sizeFor('hero-icon', ctx, box) * clamp(heroScale, 1, 1.35))
        : roleStr === 'card'
          ? sizeFor('card-icon', ctx)
          : sizeFor('inline-icon', ctx);

      const minIcon = isHero ? px(TOKENS.hero.iconMin) : px(TOKENS.hero.inlineIcon);
      const finalSize = Math.max(minIcon, iconPx);

      const layers: SceneLayer[] = [];
      if (isHero) {
        const ringFrac = clamp(Math.max(0.32, finalSize / px(1)) * 1.15, 0.34, 0.44);
        const ringW = Math.min(box.w * 0.92, (ringFrac * ctx.S) / ctx.width);
        const ringH = Math.min(box.h * 0.92, aspectY(ringW, ctx.width, ctx.height));
        layers.push({
          id: nextId(ctx, 'ico_halo'),
          type: 'shape',
          shape: 'circle',
          x: cx,
          y: cy,
          w: ringW,
          h: ringH,
          fill: ctx.look.surfaceAlt,
          stroke: ctx.look.accent,
          strokeWidth: sizeFor('stroke-thin', ctx),
          opacity: 0.72,
          anchor: 'center',
          start,
          end: ctx.duration,
          animations: [{ preset: 'popIn', start, duration: 0.38, easing: 'backOut' }],
        });
      }

      layers.push({
        id: nextId(ctx, isHero ? 'hero_ico' : 'ico'),
        type: 'icon',
        name: iconName,
        size: finalSize,
        color: typeof p.color === 'string' ? p.color : ctx.look.accent,
        x: cx,
        y: cy,
        anchor: 'center',
        start: start + (isHero ? 0.03 : 0),
        end: ctx.duration,
        animations: [
          { preset: 'popIn', start: start + (isHero ? 0.03 : 0), duration: 0.42, easing: 'backOut' },
          ...(isHero
            ? [
                {
                  preset: 'pulse' as const,
                  start: clamp(start + 0.65, 0.4, Math.max(0.45, ctx.duration - 0.85)),
                  duration: 0.5,
                  easing: 'easeInOut' as const,
                },
              ]
            : []),
        ],
      });

      return { layers, minDuration: 1.5, readingWords: 0 };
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
            radius: sizeFor('radius-sm', ctx),
            fill: typeof p.fill === 'string' ? p.fill : ctx.look.surface,
            stroke: typeof p.stroke === 'string' ? p.stroke : ctx.look.line,
            strokeWidth: sizeFor('stroke-thin', ctx),
            anchor: 'center',
            start,
            end: ctx.duration,
            animations: [{ preset: 'popIn', start, duration: 0.35, easing: 'backOut' }],
          },
        ],
        minDuration: 1.5,
        readingWords: 0,
      };
    }

    case 'blob': {
      trackComponent(ctx, 'blob');
      const w = clamp(Number(p.w) || box.w, 0.18, 0.72);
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
            w: clamp(box.w * 0.72, 0.2, 0.82),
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
          strokeWidth: sizeFor('stroke-thin', ctx),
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
          strokeWidth: sizeFor('stroke-thin', ctx),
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
            radius: sizeFor('radius-sm', ctx),
            fill: kind === 'spotlight' ? ctx.look.accent : undefined,
            opacity: kind === 'spotlight' ? 0.14 : 0.95,
            stroke: ctx.look.accent,
            strokeWidth: sizeFor('stroke', ctx),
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
