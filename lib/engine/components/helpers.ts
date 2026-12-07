import { SceneLayer, TextRun } from '@/lib/sceneSchema';
import { px, TOKENS } from '../tokens';
import { Box, ComponentCompileContext } from '../types';

export function isUiMockPrefix(idOrPrefix: string): boolean {
  return /^(appbar|btn|inp|srch|tog|tab|prof|vc|tc|lst|notif|chat|pbar|ban|browser|phone|window)_/.test(
    idOrPrefix
  );
}

export function classifyTextRole(
  idOrPrefix: string
): 'display' | 'headline' | 'title' | 'body' | 'uiMock' | 'caption' {
  if (/^stat_num(_|$)/.test(idOrPrefix)) return 'display';
  if (/^(title|fb_main|fallback|fallback_txt|sg_val|numlist_num)(_|$)/.test(idOrPrefix)) return 'headline';
  if (/^(quote_txt|donut_pct)(_|$)/.test(idOrPrefix)) return 'title';
  if (isUiMockPrefix(idOrPrefix)) return 'uiMock';
  if (
    /^(text|chk_txt|step_txt|stat_lbl|bchart_t|lchart_t|donut_lbl|prog_lbl|cmp_ab|cmp_bb|cmp_at|cmp_bt|tl_lbl|tl_top|tl_bot|flow_t|numlist_txt|quote_auth)(_|$)/.test(
      idOrPrefix
    )
  ) {
    return 'body';
  }
  return 'caption';
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function nextId(ctx: ComponentCompileContext, prefix: string): string {
  ctx.layerCounter.count += 1;
  return `${prefix}_${ctx.layerCounter.count}`;
}

export function trackComponent(ctx: ComponentCompileContext, name: string): void {
  ctx.usedComponents[name] = (ctx.usedComponents[name] ?? 0) + 1;
}

export function aspectY(normW: number, canvasWidth: number, canvasHeight: number): number {
  if (!canvasHeight) return normW;
  return (normW * canvasWidth) / canvasHeight;
}

export function boxCenter(box: Box): { cx: number; cy: number } {
  return { cx: box.x + box.w / 2, cy: box.y + box.h / 2 };
}

function trimEllipsisSuffix(s: string): string {
  return s.replace(/(?:\.\.\.|…)+$/g, '').trim();
}

export function shortenTextForLevel(raw: string, level: number): string {
  const clean = trimEllipsisSuffix(raw).replace(/\s+/g, ' ').trim();
  if (level <= 0 || !clean) return clean;
  const maxChars = level === 1 ? 72 : 44;
  const maxWords = level === 1 ? 10 : 6;
  const words = clean.split(/\s+/).filter(Boolean);
  let out = words.length > maxWords ? words.slice(0, maxWords).join(' ') : clean;
  if (out.length > maxChars) {
    const sliced = out.slice(0, maxChars).trim();
    const lastSpace = sliced.lastIndexOf(' ');
    out = (lastSpace > 12 ? sliced.slice(0, lastSpace) : sliced).trim();
  }
  return trimEllipsisSuffix(out);
}

export function parseHighlightRuns(
  rawText: string,
  baseColor: string,
  accentColor: string,
  bgHex = '#0B0B10',
  useUnderline = false
): { text: string; runs?: TextRun[] } {
  if (!rawText.includes('**')) {
    return { text: rawText };
  }
  const parts = rawText.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  if (parts.length === 0) return { text: rawText.replace(/\*\*/g, '') };

  const runs: TextRun[] = parts.map((part) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      if (useUnderline) {
        return {
          text: inner,
          color: ensureReadableColor(accentColor, bgHex, 4.5, baseColor),
          weight: '800',
          underline: accentColor,
        };
      }
      return {
        text: inner,
        color: ensureReadableColor('#09090B', accentColor, 4.5, '#FFFFFF'),
        bg: accentColor,
        weight: '800',
      };
    }
    return {
      text: part.replace(/\*\*/g, ''),
      color: baseColor,
    };
  });

  return {
    text: runs.map((r) => r.text).join(''),
    runs,
  };
}

const VALID_RENDERER_ICONS = new Set([
  'ear', 'mic', 'play', 'star', 'check', 'cross', 'bulb', 'clock',
  'book', 'heart', 'lock', 'moon', 'chart', 'user', 'phone', 'globe',
  'arrow', 'target', 'trophy', 'fire', 'sparkles', 'warning', 'question', 'coin', 'camera',
]);

export function normalizeIconName(name?: unknown): string {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'null' || raw === 'undefined') return '';
  if (VALID_RENDERER_ICONS.has(raw)) return raw;
  if (raw.includes('cam') || raw.includes('photo') || raw.includes('lens')) return 'camera';
  if (raw.includes('light') || raw.includes('idea')) return 'bulb';
  if (raw.includes('spark') || raw.includes('magic')) return 'sparkles';
  if (raw.includes('flame') || raw.includes('hot')) return 'fire';
  if (raw.includes('arrow') || raw.includes('next') || raw.includes('right')) return 'arrow';
  if (raw.includes('rocket') || raw.includes('launch') || raw.includes('award')) return 'trophy';
  if (raw.includes('shield') || raw.includes('secur')) return 'lock';
  if (raw.includes('graph') || raw.includes('trend') || raw.includes('grow')) return 'chart';
  if (raw.includes('time') || raw.includes('watch')) return 'clock';
  if (raw.includes('video') || raw.includes('youtube') || raw.includes('media')) return 'play';
  if (raw.includes('money') || raw.includes('dollar') || raw.includes('price')) return 'coin';
  if (raw.includes('person') || raw.includes('profile') || raw.includes('avatar')) return 'user';
  if (raw.includes('mobile') || raw.includes('app')) return 'phone';
  if (raw.includes('web') || raw.includes('world') || raw.includes('net')) return 'globe';
  if (raw.includes('ok') || raw.includes('done') || raw.includes('tick')) return 'check';
  if (raw.includes('alert') || raw.includes('warn')) return 'warning';
  if (raw.includes('search') || raw.includes('help') || raw.includes('why')) return 'question';
  return '';
}

export function estimateWords(value: unknown): number {
  if (typeof value !== 'string') return 0;
  return value.replace(/\*\*/g, '').trim().split(/\s+/).filter(Boolean).length;
}

export function parseRgb(hex: string): [number, number, number] | null {
  const c = hex.trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(c)) {
    return [
      parseInt(c[0] + c[0], 16),
      parseInt(c[1] + c[1], 16),
      parseInt(c[2] + c[2], 16),
    ];
  }
  if (/^[0-9a-f]{6,8}$/i.test(c)) {
    return [
      parseInt(c.slice(0, 2), 16),
      parseInt(c.slice(2, 4), 16),
      parseInt(c.slice(4, 6), 16),
    ];
  }
  return null;
}

export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const ch = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function wcagContrast(fgHex: string, bgHex: string): number {
  const a = parseRgb(fgHex);
  const b = parseRgb(bgHex);
  if (!a || !b) return 7;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function ensureReadableColor(
  fgHex: string | undefined,
  bgHex: string,
  minRatio = 4.5,
  fallback = '#F8FAFC'
): string {
  const candidate = fgHex || fallback;
  if (wcagContrast(candidate, bgHex) >= minRatio) return candidate;
  const bgRgb = parseRgb(bgHex);
  const isLight = bgRgb ? relativeLuminance(bgRgb) >= 0.35 : false;
  return isLight ? '#111827' : '#FFFFFF';
}

export function makeTextLayer(
  ctx: ComponentCompileContext,
  opts: {
    idPrefix: string;
    text: string;
    box: Box;
    fontSize: number;
    fontWeight?: string;
    color?: string;
    align?: 'left' | 'center' | 'right';
    start?: number;
    preset?: SceneLayer['animations'][number]['preset'];
    italic?: boolean;
    bgForContrast?: string;
    extraAnimations?: SceneLayer['animations'];
  }
): SceneLayer {
  const raw = shortenTextForLevel(opts.text, ctx.shortenLevel);
  const bgHex = opts.bgForContrast || ctx.surfaceBg || ctx.look.bg[0];
  const baseColor = ensureReadableColor(
    opts.color || ctx.look.text,
    bgHex,
    4.5,
    ctx.look.text
  );
  const useUnderline = (ctx.shotIndex ?? 0) % 2 === 1 || ctx.layoutFamily === 'numeral-list';
  const parsed = parseHighlightRuns(raw, baseColor, ctx.look.accent, bgHex, useUnderline);
  const { cx, cy } = boxCenter(opts.box);
  const start = clamp(opts.start ?? ctx.delay, 0, Math.max(0, ctx.duration - 0.3));
  const role = classifyTextRole(opts.idPrefix);
  const floorToken =
    role === 'display'
      ? TOKENS.floors.display
      : role === 'headline'
        ? TOKENS.floors.headline
        : role === 'title'
          ? TOKENS.floors.title
          : role === 'body'
            ? TOKENS.floors.body
            : role === 'uiMock'
              ? TOKENS.floors.uiMock
              : TOKENS.floors.caption;
  const minFloor = px(floorToken);
  const scaledFont = Math.max(minFloor, Math.round(opts.fontSize * ctx.fontScale));

  const animations: SceneLayer['animations'] = [
    {
      preset: opts.preset ?? 'slideUp',
      start,
      duration: 0.48,
      easing: 'easeOut',
    },
    ...(opts.extraAnimations ?? []),
  ];

  return {
    id: nextId(ctx, opts.idPrefix),
    type: 'text',
    text: parsed.text,
    ...(parsed.runs ? { runs: parsed.runs } : {}),
    fontSize: scaledFont,
    fontWeight: opts.fontWeight ?? '700',
    color: baseColor,
    align: opts.align ?? 'center',
    maxWidth: clamp(opts.box.w, 0.14, 0.92),
    italic: opts.italic,
    x: clamp(cx, 0.05, 0.95),
    y: clamp(cy, 0.05, 0.95),
    anchor: 'center',
    start,
    end: ctx.duration,
    animations,
  };
}

