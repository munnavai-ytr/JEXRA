import { loadCachedValue, saveCachedValue } from '@/lib/cryptoVault';
import { artElementToPathD } from '@/lib/engine/components/artComponent';
import { EngineLook } from '@/lib/engine/looks';
import { ArtElement, BlueprintDocument, NeedsArtItem, SceneTreeNode } from '@/lib/engine/types';
import { LlmProvider } from '@/lib/llm/provider';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';
import { callGeminiJsonWithRecovery, ReportAccumulator } from './reliableGemini';

function hashBriefAndLook(brief: string, lookId: string): string {
  const input = `${lookId}::${brief.trim().toLowerCase()}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `art_${(h >>> 0).toString(16)}`;
}

function collectArtRequests(blueprint: BlueprintDocument): NeedsArtItem[] {
  const seen = new Map<string, string>();

  const scanTree = (node: SceneTreeNode | undefined) => {
    if (!node) return;
    if (node.n === 'art' && node.p) {
      const id = String(node.p.id || node.id || '').trim();
      const brief = String(node.p.brief || '').trim();
      if (id && brief && !seen.has(id)) {
        seen.set(id, brief);
      }
    }
    if (Array.isArray(node.c)) {
      node.c.forEach(scanTree);
    }
  };

  for (const shot of blueprint.shots) {
    if (Array.isArray(shot.needsArt)) {
      for (const req of shot.needsArt) {
        if (req.id && req.brief && !seen.has(req.id)) {
          seen.set(req.id, req.brief);
        }
      }
    }
    scanTree(shot.tree);
  }

  return Array.from(seen.entries())
    .slice(0, 4)
    .map(([id, brief]) => ({ id, brief }));
}

function attachArtToBlueprint(blueprint: BlueprintDocument, artMap: Map<string, ArtElement[]>): void {
  const walk = (node: SceneTreeNode | undefined) => {
    if (!node) return;
    if (node.n === 'art' && node.p) {
      const id = String(node.p.id || node.id || '').trim();
      const els = artMap.get(id);
      if (els && els.length > 0) {
        node.p.elements = els;
      }
    }
    if (Array.isArray(node.c)) {
      node.c.forEach(walk);
    }
  };
  for (const shot of blueprint.shots) {
    walk(shot.tree);
  }
}

function isValidHex(color: unknown): color is string {
  return typeof color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color.trim());
}

function extractNumbers(text: string): number[] {
  const matches = text.match(/-?\d*\.?\d+/g);
  return matches ? matches.map(Number) : [];
}

function validateArtElements(raw: unknown, look: EngineLook): ArtElement[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 24) return null;

  const valid: ArtElement[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const type = String(o.type || '').trim().toLowerCase() as ArtElement['type'];
    if (!['path', 'rect', 'circle', 'ellipse', 'line', 'polygon'].includes(type)) continue;

    // Validate all numeric fields are finite & inside 0..100 bounding box (small stroke margin)
    const numericKeys = ['x', 'y', 'w', 'h', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'strokeWidth', 'opacity', 'order'];
    let badNum = false;
    for (const k of numericKeys) {
      if (o[k] !== undefined) {
        const v = Number(o[k]);
        if (!Number.isFinite(v) || v < -5 || v > 105) {
          badNum = true;
          break;
        }
      }
    }
    if (badNum) continue;

    if (typeof o.d === 'string') {
      const nums = extractNumbers(o.d);
      if (nums.some((n) => !Number.isFinite(n) || n < -8 || n > 108)) continue;
    }

    const el: ArtElement = {
      type,
      ...(typeof o.d === 'string' ? { d: o.d } : {}),
      ...(o.x !== undefined ? { x: Number(o.x) } : {}),
      ...(o.y !== undefined ? { y: Number(o.y) } : {}),
      ...(o.w !== undefined ? { w: Number(o.w) } : {}),
      ...(o.h !== undefined ? { h: Number(o.h) } : {}),
      ...(o.cx !== undefined ? { cx: Number(o.cx) } : {}),
      ...(o.cy !== undefined ? { cy: Number(o.cy) } : {}),
      ...(o.r !== undefined ? { r: Number(o.r) } : {}),
      ...(o.rx !== undefined ? { rx: Number(o.rx) } : {}),
      ...(o.ry !== undefined ? { ry: Number(o.ry) } : {}),
      ...(o.x1 !== undefined ? { x1: Number(o.x1) } : {}),
      ...(o.y1 !== undefined ? { y1: Number(o.y1) } : {}),
      ...(o.x2 !== undefined ? { x2: Number(o.x2) } : {}),
      ...(o.y2 !== undefined ? { y2: Number(o.y2) } : {}),
      ...(typeof o.points === 'string' ? { points: o.points } : {}),
      fill: isValidHex(o.fill) ? o.fill : type === 'line' ? undefined : look.accent,
      stroke: isValidHex(o.stroke) ? o.stroke : type === 'line' ? look.text : undefined,
      ...(o.strokeWidth !== undefined ? { strokeWidth: Number(o.strokeWidth) } : {}),
      ...(o.opacity !== undefined ? { opacity: Number(o.opacity) } : {}),
      ...(o.order !== undefined ? { order: Number(o.order) } : {}),
      ...(o.anim === 'float' || o.anim === 'pulse' || o.anim === 'draw' ? { anim: o.anim } : {}),
    };

    if (!artElementToPathD(el)) continue;
    valid.push(el);
  }

  if (valid.length === 0) return null;

  // Offscreen render check at 100x100 to verify visible ink
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(100, 100)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: 100, height: 100 })
        : null;
  const ctx = canvas?.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
    | undefined;
  if (ctx) {
    renderFrame(
      ctx,
      {
        meta: {
          title: 'art_check',
          aspect: '1:1',
          width: 100,
          height: 100,
          fps: 30,
          totalDuration: 3,
          language: 'en',
          palette: [look.bg[0], look.accent, look.accent2, look.text],
          fontFamily: 'Inter',
        },
        scenes: [
          {
            id: 'art_chk',
            duration: 3,
            narration: '',
            background: { type: 'solid', colors: ['rgba(0,0,0,0)'] },
            transitionOut: { type: 'none', duration: 0 },
            layers: valid.map((el, idx) => ({
              id: `art_chk_${idx}`,
              type: 'path' as const,
              d: artElementToPathD(el) || 'M 40 40 L 60 60',
              viewBox: '0 0 100 100',
              size: 90,
              fill: el.fill,
              stroke: el.stroke,
              strokeWidth: el.strokeWidth ?? (el.fill ? 0 : 3),
              x: 0.5,
              y: 0.5,
              anchor: 'center' as const,
              start: 0,
              end: 3,
              animations: [],
            })),
          },
        ],
      },
      1.5,
      100,
      100,
      { cache: createRendererCache(), lowEndMode: true }
    );
    const data = ctx.getImageData(0, 0, 100, 100).data;
    let inked = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 20) inked++;
    }
    if (inked < 40) return null;
  }

  return valid;
}

export async function resolveBlueprintArt(params: {
  blueprint: BlueprintDocument;
  look: EngineLook;
  model?: string;
  signal?: AbortSignal;
  report?: ReportAccumulator;
  provider?: LlmProvider;
}): Promise<Map<string, ArtElement[]>> {
  const artMap = new Map<string, ArtElement[]>();
  const requests = collectArtRequests(params.blueprint);
  if (requests.length === 0) return artMap;

  const uncached: NeedsArtItem[] = [];
  for (const req of requests) {
    const cacheKey = hashBriefAndLook(req.brief, params.look.id);
    const cached = await loadCachedValue<ArtElement[]>(cacheKey).catch(() => null);
    if (cached && Array.isArray(cached) && cached.length > 0) {
      artMap.set(req.id, cached);
    } else {
      uncached.push(req);
    }
  }

  if (uncached.length === 0) {
    attachArtToBlueprint(params.blueprint, artMap);
    return artMap;
  }

  try {
    const palette = [params.look.accent, params.look.accent2, params.look.surfaceAlt, params.look.text, params.look.muted];
    const prompt = `Create clean flat-vector illustrations on a 0..100 viewBox for each item below.
Colors ONLY from: ${palette.join(', ')}.
Rules: closed clean shapes, max 24 elements per item, types: path|rect|circle|ellipse|line|polygon, all numbers inside 4..96, optional order (0..5) and anim (float|pulse|draw).
Return JSON object mapping each id to { "elements": [...] }:
Items: ${JSON.stringify(uncached)}`;

    const res = await callGeminiJsonWithRecovery<Record<string, { elements?: unknown[] }>>({
      label: 'illustrator',
      prompt,
      model: params.model,
      maxOutputTokens: 4096,
      temperature: 0.7,
      signal: params.signal,
      suppressToast: true,
      report: params.report,
      provider: params.provider,
      validate: (raw) => {
        if (!raw || typeof raw !== 'object') throw new Error('Invalid illustrator response');
        return raw as Record<string, { elements?: unknown[] }>;
      },
    });

    for (const req of uncached) {
      const candidate = res.data[req.id]?.elements ?? (res.data as unknown as Record<string, unknown>)[req.id];
      const validated = validateArtElements(candidate, params.look);
      if (validated) {
        artMap.set(req.id, validated);
        const cacheKey = hashBriefAndLook(req.brief, params.look.id);
        await saveCachedValue(cacheKey, validated).catch(() => undefined);
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    params.report?.recordError(err);
  }

  attachArtToBlueprint(params.blueprint, artMap);
  return artMap;
}
