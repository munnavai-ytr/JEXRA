import { SceneLayer } from '@/lib/sceneSchema';
import { pickIcon } from '../iconPicker';
import { px, REFERENCE_S, sizeFor, TOKENS } from '../tokens';
import { ArtElement, Box, ComponentCompileContext, ComponentOutput } from '../types';
import { aspectY, boxCenter, clamp, nextId, normalizeIconName, trackComponent } from './helpers';

export function artElementToPathD(el: ArtElement): string | null {
  switch (el.type) {
    case 'path':
      return typeof el.d === 'string' && el.d.trim() ? el.d.trim() : null;
    case 'rect': {
      const x = Number(el.x ?? 10);
      const y = Number(el.y ?? 10);
      const w = Math.max(1, Number(el.w ?? 20));
      const h = Math.max(1, Number(el.h ?? 20));
      return `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
    }
    case 'circle': {
      const cx = Number(el.cx ?? 50);
      const cy = Number(el.cy ?? 50);
      const r = Math.max(1, Number(el.r ?? 20));
      return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
    }
    case 'ellipse': {
      const cx = Number(el.cx ?? 50);
      const cy = Number(el.cy ?? 50);
      const rx = Math.max(1, Number(el.rx ?? 20));
      const ry = Math.max(1, Number(el.ry ?? 14));
      return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;
    }
    case 'line': {
      const x1 = Number(el.x1 ?? 15);
      const y1 = Number(el.y1 ?? 50);
      const x2 = Number(el.x2 ?? 85);
      const y2 = Number(el.y2 ?? 50);
      return `M ${x1} ${y1} L ${x2} ${y2}`;
    }
    case 'polygon': {
      if (typeof el.points !== 'string') return null;
      const nums = el.points
        .trim()
        .split(/[\s,]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      if (nums.length < 4) return null;
      const cmds: string[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        cmds.push(`${i === 0 ? 'M' : 'L'} ${nums[i]} ${nums[i + 1]}`);
      }
      return `${cmds.join(' ')} Z`;
    }
    default:
      return null;
  }
}

export function compileArtComponent(
  p: Record<string, unknown>,
  box: Box,
  ctx: ComponentCompileContext,
  nodeId?: string
): ComponentOutput {
  trackComponent(ctx, 'art');
  const { cx, cy } = boxCenter(box);
  const start = ctx.delay;
  const heroScale = ctx.heroScale ?? 1;
  const artId = String(p.id || nodeId || '').trim();
  const brief = String(p.brief || p.title || '');
  const rawElements = Array.isArray(p.elements)
    ? (p.elements as ArtElement[])
    : artId
      ? ctx.artMap?.get(artId)
      : undefined;

  if (rawElements && rawElements.length > 0) {
    const scaleFactor = ctx.S / REFERENCE_S;
    const targetPx = Math.min(box.w * ctx.width, box.h * ctx.height) * 0.9;
    const size = Math.max(
      px(TOKENS.hero.artMinW),
      Math.round((targetPx / Math.max(0.15, scaleFactor)) * clamp(heroScale, 1, 1.35))
    );
    const layers: SceneLayer[] = [];

    rawElements.slice(0, 24).forEach((el, idx) => {
      const d = artElementToPathD(el);
      if (!d) return;
      const order = Number.isFinite(el.order) ? clamp(Number(el.order), 0, 10) : idx;
      const delay = clamp(start + order * 0.08, 0, Math.max(0.2, ctx.duration - 0.6));
      const preset =
        el.anim === 'float'
          ? 'float'
          : el.anim === 'pulse'
            ? 'pulse'
            : el.type === 'line' || el.anim === 'draw'
              ? 'drawOn'
              : 'popIn';

      layers.push({
        id: nextId(ctx, 'art_el'),
        type: 'path',
        d,
        viewBox: '0 0 100 100',
        size,
        fill: el.fill,
        stroke: el.stroke || (!el.fill ? ctx.look.accent : undefined),
        strokeWidth: el.strokeWidth ?? (el.fill ? 0 : sizeFor('stroke', ctx)),
        opacity: el.opacity !== undefined ? clamp(el.opacity, 0.1, 1) : 1,
        lineCap: 'round',
        x: cx,
        y: cy,
        anchor: 'center',
        start: delay,
        end: ctx.duration,
        animations: [{ preset, start: delay, duration: preset === 'drawOn' ? 0.65 : 0.45, easing: 'backOut' }],
      });
    });

    if (layers.length > 0) {
      return { layers, minDuration: 2.6, readingWords: 0 };
    }
  }

  // Graceful fallback to bold built-in icon + accent halo >= 50% S
  const pickedFallback = pickIcon(brief || String(p.icon || '')).name || 'bulb';
  const iconName = normalizeIconName(pickedFallback) || 'bulb';
  const ringW = clamp(Math.min(box.w, box.h) * 0.85, (TOKENS.hero.artMinW * ctx.S) / ctx.width, box.w);
  return {
    layers: [
      {
        id: nextId(ctx, 'art_fb_bg'),
        type: 'shape',
        shape: 'circle',
        x: cx,
        y: cy,
        w: ringW,
        h: Math.min(box.h * 0.92, aspectY(ringW, ctx.width, ctx.height)),
        fill: ctx.look.surfaceAlt,
        stroke: ctx.look.accent,
        strokeWidth: sizeFor('stroke', ctx),
        anchor: 'center',
        start,
        end: ctx.duration,
        animations: [{ preset: 'popIn', start, duration: 0.4, easing: 'backOut' }],
      },
      {
        id: nextId(ctx, 'art_fb_ico'),
        type: 'icon',
        name: iconName,
        size: Math.round(sizeFor('hero-icon', ctx, box) * clamp(heroScale, 1, 1.35)),
        color: ctx.look.accent,
        x: cx,
        y: cy,
        anchor: 'center',
        start: start + 0.06,
        end: ctx.duration,
        animations: [
          { preset: 'popIn', start: start + 0.06, duration: 0.35, easing: 'backOut' },
          {
            preset: 'pulse',
            start: clamp(start + 0.65, 0.4, Math.max(0.45, ctx.duration - 0.85)),
            duration: 0.48,
            easing: 'easeInOut',
          },
        ],
      },
    ],
    minDuration: 2.2,
    readingWords: 0,
  };
}
