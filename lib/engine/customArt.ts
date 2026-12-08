import { loadCachedValue, saveCachedValue } from '@/lib/cryptoVault';
import {
  findBestCatalogMatchForSubject,
  isCatalogArtId,
  resolveCatalogArtId,
} from '@/lib/codeVideo/artCatalogMeta';
import type {
  CustomArtLayer,
  CustomArtLinearGradient,
  CustomVectorArtSpec,
  SceneArtEntry,
} from '@/lib/codeVideo/customArtTypes';
import type { LlmProvider } from '@/lib/llm/provider';
import {
  computeCustomArtMaxOutputTokens,
  extractJsonErrorPosition,
} from '@/lib/engine/planTokenBudget';
import type { GeminiModel } from '@/lib/types';
import {
  DeadlineExceededError,
  executeStreamTextCall,
  extractJsonObjectText,
  GeminiStreamTransport,
  GlobalDeadline,
  ReportAccumulator,
} from '@/services/engine/reliableGemini';

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const ALLOWED_PATH_CHARS_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]{1,1200}$/;
const UNSAFE_TEXT_RE = /(?:https?:|javascript:|data:|url\s*\(|<\s*[a-z/]|eval|function|__proto__|constructor)/i;
const PATH_TOKEN_RE = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;

export interface CustomArtValidationOutcome {
  ok: boolean;
  spec?: CustomVectorArtSpec;
  reason?: string;
  inkCoverage?: number;
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
}

function hashSubjectAndStyle(subject: string, styleKey: string): string {
  const input = `${styleKey.trim().toLowerCase()}::${subject.trim().toLowerCase()}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `custom_art_v1_${(h >>> 0).toString(16)}`;
}

export function slugifyCustomArtId(raw: string): string {
  const cleaned = (raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const slug = cleaned ? `custom-${cleaned}` : 'custom-subject';
  if (isCatalogArtId(slug)) {
    return `${slug}-v2`.slice(0, 48);
  }
  return slug;
}

interface ParsedSubpathPoint {
  x: number;
  y: number;
}

interface ParsedPathEvaluation {
  ok: boolean;
  reason?: string;
  subpaths: ParsedSubpathPoint[][];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Strictly parses an SVG `d` string in `0..100` space, verifying:
 * - max length <= 1200
 * - only [MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]
 * - finite numbers only
 * - all evaluated coordinates stay within [-8, 108]
 */
function parseAndSampleSvgPath(dRaw: string): ParsedPathEvaluation {
  if (typeof dRaw !== 'string') {
    return { ok: false, reason: 'path must be a string', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  const d = dRaw.trim();
  if (!d) {
    return { ok: false, reason: 'path is empty', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  if (d.length > 1200) {
    return { ok: false, reason: `path exceeds 1200 chars (${d.length})`, subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  if (UNSAFE_TEXT_RE.test(d) || !ALLOWED_PATH_CHARS_RE.test(d)) {
    return { ok: false, reason: 'path contains disallowed commands or unsafe characters', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  const tokens: Array<{ type: 'cmd'; val: string } | { type: 'num'; val: number }> = [];
  PATH_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PATH_TOKEN_RE.exec(d)) !== null) {
    if (match[1]) {
      tokens.push({ type: 'cmd', val: match[1] });
    } else {
      const n = Number(match[2]);
      if (!Number.isFinite(n)) {
        return { ok: false, reason: 'non-finite number in path', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      tokens.push({ type: 'num', val: n });
    }
  }
  if (tokens.length === 0) {
    return { ok: false, reason: 'no path tokens parsed', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  const subpaths: ParsedSubpathPoint[][] = [];
  let activeSubpath: ParsedSubpathPoint[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const pushPt = (px: number, py: number): boolean => {
    if (!Number.isFinite(px) || !Number.isFinite(py) || px < -8 || px > 108 || py < -8 || py > 108) {
      return false;
    }
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    activeSubpath.push({ x: px, y: py });
    return true;
  };

  let idx = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastC2x = 0;
  let lastC2y = 0;
  let lastQx = 0;
  let lastQy = 0;
  let prevCmd = '';
  let cmd = '';

  const nextNum = (): number | null => {
    const tok = tokens[idx];
    if (tok && tok.type === 'num') {
      idx += 1;
      return tok.val;
    }
    return null;
  };

  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok.type === 'cmd') {
      cmd = tok.val;
      idx += 1;
    } else if (!cmd) {
      return { ok: false, reason: 'path must start with command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
    } else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';

    if (cmd === 'Z' || cmd === 'z') {
      if (activeSubpath.length > 0) {
        activeSubpath.push({ x: sx, y: sy });
        subpaths.push(activeSubpath);
        activeSubpath = [];
      }
      cx = sx;
      cy = sy;
      prevCmd = cmd;
      cmd = '';
      continue;
    }

    if (cmd === 'M' || cmd === 'm') {
      const mx = nextNum();
      const my = nextNum();
      if (mx === null || my === null) {
        return { ok: false, reason: 'incomplete M command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      const nx = cmd === 'm' ? cx + mx : mx;
      const ny = cmd === 'm' ? cy + my : my;
      if (activeSubpath.length > 0) {
        subpaths.push(activeSubpath);
        activeSubpath = [];
      }
      cx = nx;
      cy = ny;
      sx = nx;
      sy = ny;
      if (!pushPt(cx, cy)) {
        return { ok: false, reason: 'path coordinate outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      prevCmd = cmd;
      cmd = cmd === 'm' ? 'l' : 'L';
      continue;
    }

    if (cmd === 'L' || cmd === 'l') {
      const lx = nextNum();
      const ly = nextNum();
      if (lx === null || ly === null) {
        return { ok: false, reason: 'incomplete L command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      cx = cmd === 'l' ? cx + lx : lx;
      cy = cmd === 'l' ? cy + ly : ly;
      if (!pushPt(cx, cy)) {
        return { ok: false, reason: 'path coordinate outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'H' || cmd === 'h') {
      const hx = nextNum();
      if (hx === null) return { ok: false, reason: 'incomplete H command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      cx = cmd === 'h' ? cx + hx : hx;
      if (!pushPt(cx, cy)) {
        return { ok: false, reason: 'path coordinate outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'V' || cmd === 'v') {
      const vy = nextNum();
      if (vy === null) return { ok: false, reason: 'incomplete V command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      cy = cmd === 'v' ? cy + vy : vy;
      if (!pushPt(cx, cy)) {
        return { ok: false, reason: 'path coordinate outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'C' || cmd === 'c') {
      let c1x = nextNum(), c1y = nextNum(), c2x = nextNum(), c2y = nextNum(), x = nextNum(), y = nextNum();
      if (c1x === null || c1y === null || c2x === null || c2y === null || x === null || y === null) {
        return { ok: false, reason: 'incomplete C command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      if (cmd === 'c') {
        c1x += cx; c1y += cy; c2x += cx; c2y += cy; x += cx; y += cy;
      }
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= 6; s++) {
        const u = s / 6;
        const mu = 1 - u;
        const px = mu * mu * mu * x0 + 3 * mu * mu * u * c1x + 3 * mu * u * u * c2x + u * u * u * x;
        const py = mu * mu * mu * y0 + 3 * mu * mu * u * c1y + 3 * mu * u * u * c2y + u * u * u * y;
        if (!pushPt(px, py)) {
          return { ok: false, reason: 'bezier point outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
        }
      }
      lastC2x = c2x; lastC2y = c2y; cx = x; cy = y;
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'S' || cmd === 's') {
      let c2x = nextNum(), c2y = nextNum(), x = nextNum(), y = nextNum();
      if (c2x === null || c2y === null || x === null || y === null) {
        return { ok: false, reason: 'incomplete S command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      const c1x = /[CcSs]/.test(prevCmd) ? 2 * cx - lastC2x : cx;
      const c1y = /[CcSs]/.test(prevCmd) ? 2 * cy - lastC2y : cy;
      if (cmd === 's') {
        c2x += cx; c2y += cy; x += cx; y += cy;
      }
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= 6; s++) {
        const u = s / 6;
        const mu = 1 - u;
        const px = mu * mu * mu * x0 + 3 * mu * mu * u * c1x + 3 * mu * u * u * c2x + u * u * u * x;
        const py = mu * mu * mu * y0 + 3 * mu * mu * u * c1y + 3 * mu * u * u * c2y + u * u * u * y;
        if (!pushPt(px, py)) {
          return { ok: false, reason: 'smooth bezier point outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
        }
      }
      lastC2x = c2x; lastC2y = c2y; cx = x; cy = y;
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'Q' || cmd === 'q') {
      let qx = nextNum(), qy = nextNum(), x = nextNum(), y = nextNum();
      if (qx === null || qy === null || x === null || y === null) {
        return { ok: false, reason: 'incomplete Q command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      if (cmd === 'q') { qx += cx; qy += cy; x += cx; y += cy; }
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= 5; s++) {
        const u = s / 5;
        const mu = 1 - u;
        const px = mu * mu * x0 + 2 * mu * u * qx + u * u * x;
        const py = mu * mu * y0 + 2 * mu * u * qy + u * u * y;
        if (!pushPt(px, py)) {
          return { ok: false, reason: 'quad point outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
        }
      }
      lastQx = qx; lastQy = qy; cx = x; cy = y;
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'T' || cmd === 't') {
      let x = nextNum(), y = nextNum();
      if (x === null || y === null) {
        return { ok: false, reason: 'incomplete T command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      const qx = /[QqTt]/.test(prevCmd) ? 2 * cx - lastQx : cx;
      const qy = /[QqTt]/.test(prevCmd) ? 2 * cy - lastQy : cy;
      if (cmd === 't') { x += cx; y += cy; }
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= 5; s++) {
        const u = s / 5;
        const mu = 1 - u;
        const px = mu * mu * x0 + 2 * mu * u * qx + u * u * x;
        const py = mu * mu * y0 + 2 * mu * u * qy + u * u * y;
        if (!pushPt(px, py)) {
          return { ok: false, reason: 'smooth quad point outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
        }
      }
      lastQx = qx; lastQy = qy; cx = x; cy = y;
      prevCmd = cmd;
      continue;
    }

    if (cmd === 'A' || cmd === 'a') {
      const rx = nextNum(), ry = nextNum(), rot = nextNum(), laf = nextNum(), sf = nextNum();
      let ax = nextNum(), ay = nextNum();
      if (rx === null || ry === null || rot === null || laf === null || sf === null || ax === null || ay === null) {
        return { ok: false, reason: 'incomplete A command', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      if (cmd === 'a') { ax += cx; ay += cy; }
      const dx = ax - cx, dy = ay - cy;
      const dLen = Math.hypot(dx, dy) || 1;
      const bulge = Math.min(dLen * 0.9, Math.max(Math.abs(rx), Math.abs(ry)) * 0.55) * (sf ? 1 : -1);
      const qx = (cx + ax) * 0.5 + (-dy / dLen) * bulge;
      const qy = (cy + ay) * 0.5 + (dx / dLen) * bulge;
      const x0 = cx, y0 = cy;
      for (let s = 1; s <= 5; s++) {
        const u = s / 5;
        const mu = 1 - u;
        const px = mu * mu * x0 + 2 * mu * u * qx + u * u * ax;
        const py = mu * mu * y0 + 2 * mu * u * qy + u * u * ay;
        if (!pushPt(px, py)) {
          return { ok: false, reason: 'arc point outside [-8, 108] bounds', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
        }
      }
      cx = ax; cy = ay;
      prevCmd = cmd;
      continue;
    }

    return { ok: false, reason: `unsupported path command "${cmd}"`, subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  if (activeSubpath.length > 0) {
    subpaths.push(activeSubpath);
  }
  if (!Number.isFinite(minX) || subpaths.length === 0) {
    return { ok: false, reason: 'path produced zero vertices', subpaths: [], minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  return { ok: true, subpaths, minX, minY, maxX, maxY };
}

function pointInPoly(px: number, py: number, poly: ParsedSubpathPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Computes deterministic ink coverage on a 50x50 occupancy grid inside 0..100.
 * Works identically in Node tests and browser sessions.
 */
function measureCustomLayersInkAndBounds(
  parsedLayers: Array<{ evalRes: ParsedPathEvaluation; hasFill: boolean; hasStroke: boolean; strokeWidth: number }>
): { inkCoverage: number; minX: number; minY: number; maxX: number; maxY: number } {
  const GRID = 50;
  const grid = new Uint8Array(GRID * GRID);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const markCell = (gx: number, gy: number) => {
    if (gx >= 0 && gx < GRID && gy >= 0 && gy < GRID) {
      grid[gy * GRID + gx] = 1;
    }
  };

  for (const item of parsedLayers) {
    const { evalRes, hasFill, hasStroke, strokeWidth } = item;
    if (evalRes.minX < minX) minX = evalRes.minX;
    if (evalRes.minY < minY) minY = evalRes.minY;
    if (evalRes.maxX > maxX) maxX = evalRes.maxX;
    if (evalRes.maxY > maxY) maxY = evalRes.maxY;

    if (hasFill) {
      const gx0 = Math.max(0, Math.floor((evalRes.minX / 100) * GRID));
      const gx1 = Math.min(GRID - 1, Math.ceil((evalRes.maxX / 100) * GRID));
      const gy0 = Math.max(0, Math.floor((evalRes.minY / 100) * GRID));
      const gy1 = Math.min(GRID - 1, Math.ceil((evalRes.maxY / 100) * GRID));

      for (const poly of evalRes.subpaths) {
        if (poly.length < 3) continue;
        for (let gy = gy0; gy <= gy1; gy++) {
          const py = ((gy + 0.5) / GRID) * 100;
          for (let gx = gx0; gx <= gx1; gx++) {
            const px = ((gx + 0.5) / GRID) * 100;
            if (pointInPoly(px, py, poly)) {
              markCell(gx, gy);
            }
          }
        }
      }
    }

    if (hasStroke || !hasFill) {
      const brushRadius = Math.max(0, Math.round(strokeWidth / 4));
      for (const poly of evalRes.subpaths) {
        for (let i = 1; i < poly.length; i++) {
          const a = poly[i - 1], b = poly[i];
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          const steps = Math.max(1, Math.ceil(dist / 2));
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const px = a.x + (b.x - a.x) * t;
            const py = a.y + (b.y - a.y) * t;
            const gx = Math.floor((px / 100) * GRID);
            const gy = Math.floor((py / 100) * GRID);
            for (let oy = -brushRadius; oy <= brushRadius; oy++) {
              for (let ox = -brushRadius; ox <= brushRadius; ox++) {
                markCell(gx + ox, gy + oy);
              }
            }
          }
        }
      }
    }
  }

  let inked = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === 1) inked += 1;
  }

  return {
    inkCoverage: inked / (GRID * GRID),
    minX,
    minY,
    maxX,
    maxY,
  };
}

function validateFill(rawFill: unknown): string | CustomArtLinearGradient | undefined | null {
  if (rawFill === undefined || rawFill === null || rawFill === '') return undefined;
  if (typeof rawFill === 'string') {
    const clean = rawFill.trim();
    if (UNSAFE_TEXT_RE.test(clean) || !HEX_COLOR_RE.test(clean)) return null;
    return clean;
  }
  if (typeof rawFill === 'object' && !Array.isArray(rawFill)) {
    const obj = rawFill as Record<string, unknown>;
    if (obj.type !== 'linear') return null;
    const x1 = Number(obj.x1 ?? 0), y1 = Number(obj.y1 ?? 0);
    const x2 = Number(obj.x2 ?? 100), y2 = Number(obj.y2 ?? 100);
    if (![x1, y1, x2, y2].every((v) => Number.isFinite(v) && v >= -10 && v <= 110)) return null;
    if (!Array.isArray(obj.stops) || obj.stops.length !== 2) return null;
    const s0 = typeof obj.stops[0] === 'string' ? obj.stops[0].trim() : '';
    const s1 = typeof obj.stops[1] === 'string' ? obj.stops[1].trim() : '';
    if (!HEX_COLOR_RE.test(s0) || !HEX_COLOR_RE.test(s1)) return null;
    return { type: 'linear', x1, y1, x2, y2, stops: [s0, s1] };
  }
  return null;
}

/**
 * Strictly validates a custom vector art spec before storing or passing to the sandbox.
 */
export function validateCustomArtSpec(
  rawSpec: unknown,
  fallbackSubject?: string
): CustomArtValidationOutcome {
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
    return { ok: false, reason: 'spec is not an object' };
  }

  const obj = rawSpec as Record<string, unknown>;
  const rawStr = JSON.stringify(obj);
  if (rawStr.length > 24_000 || UNSAFE_TEXT_RE.test(rawStr)) {
    return { ok: false, reason: 'spec contains disallowed URL/script/size content' };
  }

  const rawLayers = obj.layers;
  if (!Array.isArray(rawLayers) || rawLayers.length === 0 || rawLayers.length > 16) {
    return { ok: false, reason: `layers count must be 1..16 (got ${Array.isArray(rawLayers) ? rawLayers.length : 0})` };
  }

  const layers: CustomArtLayer[] = [];
  const evalList: Array<{ evalRes: ParsedPathEvaluation; hasFill: boolean; hasStroke: boolean; strokeWidth: number }> = [];

  for (let i = 0; i < rawLayers.length; i++) {
    const lRaw = rawLayers[i];
    if (!lRaw || typeof lRaw !== 'object' || Array.isArray(lRaw)) {
      return { ok: false, reason: `layer[${i}] is not an object` };
    }
    const lo = lRaw as Record<string, unknown>;
    const pathEval = parseAndSampleSvgPath(String(lo.path ?? ''));
    if (!pathEval.ok) {
      return { ok: false, reason: `layer[${i}]: ${pathEval.reason}` };
    }

    const fill = validateFill(lo.fill);
    if (fill === null) {
      return { ok: false, reason: `layer[${i}] has invalid fill` };
    }

    let stroke: string | undefined;
    if (lo.stroke !== undefined && lo.stroke !== null && lo.stroke !== '') {
      if (typeof lo.stroke !== 'string' || !HEX_COLOR_RE.test(lo.stroke.trim())) {
        return { ok: false, reason: `layer[${i}] has invalid stroke hex color` };
      }
      stroke = lo.stroke.trim();
    }

    if (!fill && !stroke) {
      return { ok: false, reason: `layer[${i}] must specify fill or stroke` };
    }

    let strokeWidth: number | undefined;
    if (lo.strokeWidth !== undefined) {
      const sw = Number(lo.strokeWidth);
      if (!Number.isFinite(sw) || sw < 0 || sw > 12) {
        return { ok: false, reason: `layer[${i}] strokeWidth out of range 0..12` };
      }
      strokeWidth = sw;
    }

    let opacity: number | undefined;
    if (lo.opacity !== undefined) {
      const op = Number(lo.opacity);
      if (!Number.isFinite(op) || op < 0.05 || op > 1) {
        return { ok: false, reason: `layer[${i}] opacity out of range 0.05..1` };
      }
      opacity = op;
    }

    layers.push({
      path: String(lo.path).trim(),
      ...(fill !== undefined ? { fill } : {}),
      ...(stroke !== undefined ? { stroke } : {}),
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
    });

    evalList.push({
      evalRes: pathEval,
      hasFill: Boolean(fill),
      hasStroke: Boolean(stroke),
      strokeWidth: strokeWidth ?? 2,
    });
  }

  const metrics = measureCustomLayersInkAndBounds(evalList);
  const bw = metrics.maxX - metrics.minX;
  const bh = metrics.maxY - metrics.minY;
  if (bw < 12 || bh < 12) {
    return {
      ok: false,
      reason: `bounding box too small (${bw.toFixed(1)}x${bh.toFixed(1)})`,
      inkCoverage: metrics.inkCoverage,
      bounds: { minX: metrics.minX, minY: metrics.minY, maxX: metrics.maxX, maxY: metrics.maxY },
    };
  }
  if (metrics.inkCoverage < 0.02 || metrics.inkCoverage > 0.96) {
    return {
      ok: false,
      reason: `ink coverage ${(metrics.inkCoverage * 100).toFixed(1)}% outside acceptable 2%..96% range`,
      inkCoverage: metrics.inkCoverage,
      bounds: { minX: metrics.minX, minY: metrics.minY, maxX: metrics.maxX, maxY: metrics.maxY },
    };
  }

  const rawAnchors = obj.anchors;
  const anchors: Record<string, { x: number; y: number }> = { center: { x: 50, y: 50 } };
  if (rawAnchors && typeof rawAnchors === 'object' && !Array.isArray(rawAnchors)) {
    const entries = Object.entries(rawAnchors as Record<string, unknown>).slice(0, 10);
    for (const [k, pt] of entries) {
      const cleanKey = k.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      if (!cleanKey) continue;
      if (Array.isArray(pt) && pt.length >= 2) {
        const ax = Number(pt[0]), ay = Number(pt[1]);
        if (Number.isFinite(ax) && Number.isFinite(ay)) {
          anchors[cleanKey] = {
            x: Math.max(0, Math.min(100, ax)),
            y: Math.max(0, Math.min(100, ay)),
          };
        }
      } else if (pt && typeof pt === 'object') {
        const po = pt as Record<string, unknown>;
        const ax = Number(po.x), ay = Number(po.y);
        if (Number.isFinite(ax) && Number.isFinite(ay)) {
          anchors[cleanKey] = {
            x: Math.max(0, Math.min(100, ax)),
            y: Math.max(0, Math.min(100, ay)),
          };
        }
      }
    }
  }

  const rawAspect = typeof obj.aspect === 'number' && Number.isFinite(obj.aspect)
    ? Math.max(0.35, Math.min(2.8, Number(obj.aspect.toFixed(2))))
    : 1;
  const subject =
    typeof obj.subject === 'string' && obj.subject.trim()
      ? obj.subject.trim().slice(0, 120)
      : fallbackSubject?.slice(0, 120);
  const candidateId =
    typeof obj.id === 'string' && obj.id.trim()
      ? slugifyCustomArtId(obj.id.replace(/^custom-/, ''))
      : slugifyCustomArtId(subject || 'hero');

  return {
    ok: true,
    inkCoverage: metrics.inkCoverage,
    bounds: { minX: metrics.minX, minY: metrics.minY, maxX: metrics.maxX, maxY: metrics.maxY },
    spec: {
      id: candidateId,
      ...(subject ? { subject } : {}),
      aspect: rawAspect,
      layers,
      anchors,
    },
  };
}

export interface CustomHeroResolutionResult {
  customSpecs: Record<string, CustomVectorArtSpec>;
  updatedArtIds: Map<string, string>; // key `${sceneId}:${index}` -> resolved artId
  fallbacksUsed: number;
  notes: string[];
  callTokens: number;
  callTimeMs: number;
}

/**
 * Best-mode batched custom vector generator.
 * Collects up to 3 unique uncatalogued hero items (`artId === null && role === 'hero'`),
 * checks IndexedDB cache by `(subject + look/style)`, and performs at most ONE batched
 * Gemini call for cache misses. Falls back cleanly to best-matching catalog subjects on failure.
 */
export async function resolveCustomHeroArt<
  TScene extends { id: string; art?: SceneArtEntry[] }
>(params: {
  scenes: TScene[];
  palette: string[];
  styleKey: string;
  model?: string;
  availableModels?: GeminiModel[];
  signal?: AbortSignal;
  suppressSwitchToast?: boolean;
  deadline: GlobalDeadline;
  report?: ReportAccumulator;
  provider: LlmProvider;
  transport?: GeminiStreamTransport;
  candidateCount?: number;
  onStatus?: (event: import('@/lib/llm/provider').LlmStatusEvent) => void;
}): Promise<CustomHeroResolutionResult> {
  const customSpecs: Record<string, CustomVectorArtSpec> = {};
  const updatedArtIds = new Map<string, string>();
  const notes: string[] = [];
  let fallbacksUsed = 0;
  let callTokens = 0;
  let callTimeMs = 0;

  interface HeroTarget {
    key: string;
    subject: string;
    normSubject: string;
    sceneId: string;
    artIndex: number;
    entry: SceneArtEntry;
  }

  const allUncatalogued: HeroTarget[] = [];
  for (const sc of params.scenes) {
    if (!Array.isArray(sc.art)) continue;
    sc.art.forEach((a, idx) => {
      if (a && a.role === 'hero' && (a.artId === null || a.artId === undefined)) {
        const subject = (a.subject || '').trim();
        if (!subject) return;
        allUncatalogued.push({
          key: `${sc.id}:${idx}`,
          subject,
          normSubject: subject.toLowerCase(),
          sceneId: sc.id,
          artIndex: idx,
          entry: a,
        });
      }
    });
  }

  if (allUncatalogued.length === 0) {
    return { customSpecs, updatedArtIds, fallbacksUsed, notes, callTokens, callTimeMs };
  }

  // Deduplicate by normalized subject up to max 3 custom specs; map extra items to catalog fallback
  const uniqueSubjects = new Map<string, { specId: string; subject: string; targets: HeroTarget[] }>();
  const overflowTargets: HeroTarget[] = [];

  for (const t of allUncatalogued) {
    const directCatalog = resolveCatalogArtId(t.subject);
    if (directCatalog) {
      t.entry.artId = directCatalog;
      updatedArtIds.set(t.key, directCatalog);
      notes.push(`Matched "${t.subject}" directly to catalog "${directCatalog}"`);
      continue;
    }

    const existing = uniqueSubjects.get(t.normSubject);
    if (existing) {
      existing.targets.push(t);
    } else if (uniqueSubjects.size < 3) {
      uniqueSubjects.set(t.normSubject, {
        specId: slugifyCustomArtId(t.subject),
        subject: t.subject,
        targets: [t],
      });
    } else {
      overflowTargets.push(t);
    }
  }

  for (const extra of overflowTargets) {
    const fb = findBestCatalogMatchForSubject(extra.subject);
    extra.entry.artId = fb.id;
    updatedArtIds.set(extra.key, fb.id);
    fallbacksUsed += 1;
    notes.push(`Custom cap (>3): "${extra.subject}" -> catalog "${fb.id}"`);
  }

  if (uniqueSubjects.size === 0) {
    return { customSpecs, updatedArtIds, fallbacksUsed, notes, callTokens, callTimeMs };
  }

  // Check IndexedDB cache first
  const misses: Array<{ specId: string; subject: string; normSubject: string; targets: HeroTarget[] }> = [];
  for (const [normSubject, group] of uniqueSubjects.entries()) {
    const cacheKey = hashSubjectAndStyle(group.subject, params.styleKey);
    const cached = await loadCachedValue<CustomVectorArtSpec>(cacheKey).catch(() => null);
    if (cached) {
      const check = validateCustomArtSpec(cached, group.subject);
      if (check.ok && check.spec) {
        customSpecs[check.spec.id] = check.spec;
        for (const t of group.targets) {
          t.entry.artId = check.spec.id;
          updatedArtIds.set(t.key, check.spec.id);
        }
        notes.push(`Cache hit "${group.subject}" -> ${check.spec.id}`);
        continue;
      }
    }
    misses.push({ ...group, normSubject });
  }

  if (misses.length === 0) {
    return { customSpecs, updatedArtIds, fallbacksUsed, notes, callTokens, callTimeMs };
  }

  const applyFallbackGroup = (group: { subject: string; targets: HeroTarget[] }, why: string) => {
    const fb = findBestCatalogMatchForSubject(group.subject);
    for (const t of group.targets) {
      t.entry.artId = fb.id;
      updatedArtIds.set(t.key, fb.id);
    }
    fallbacksUsed += 1;
    notes.push(`Fallback "${group.subject}" -> "${fb.id}" (${why})`);
  };

  if (params.deadline.isExpired(8000)) {
    for (const m of misses) {
      applyFallbackGroup(m, 'insufficient deadline remaining');
    }
    return { customSpecs, updatedArtIds, fallbacksUsed, notes, callTokens, callTimeMs };
  }

  // ONE batched Gemini call for up to 3 uncatalogued hero subjects
  const t0 = performance.now();
  try {
    const reqList = misses.map((m) => ({
      id: m.specId,
      subject: m.subject,
    }));
    const safePal = params.palette.slice(0, 6);
    const systemInstruction = `You design crisp flat/semi-flat vector illustrations on a 0..100 coordinate canvas.
Return ONLY valid JSON matching the schema. NEVER output URLs, HTML, SVG tags, JS expressions, or coordinates outside 4..96.`;
    const prompt = `Design clean, immediately recognizable layered vector illustrations for up to ${misses.length} hero subject(s).
Visual style: ${params.styleKey}.
Preferred palette hexes: ${safePal.join(', ')}.

Strict rules per item:
- Coordinate space: 0..100 box (keep points inside 6..94, leave room for crisp shapes, >= 5% ink coverage).
- aspect: width/height ratio (0.6..1.6).
- layers: 2 to 12 layers ordered back-to-front. Each layer:
  { "path": SVG "d" commands [M,L,H,V,C,S,Q,T,Z] <= 900 chars, "fill": hex OR { "type":"linear","x1":0,"y1":0,"x2":100,"y2":100,"stops":[hex1,hex2] }, "stroke": optional hex, "strokeWidth": 0..5, "opacity": 0.2..1 }.
- anchors: named points { "center": { "x": 50, "y": 50 }, ... } inside 0..100.

Items to illustrate:
${JSON.stringify(reqList)}

Return JSON: { "specs": [ { "id": string, "subject": string, "aspect": number, "layers": [...], "anchors": {...} } ] }.`;

    const customArtCap = computeCustomArtMaxOutputTokens({
      itemCount: misses.length,
      modelId: params.model,
      availableModels: params.availableModels,
    });
    const callRes = await executeStreamTextCall({
      label: 'code-video-custom-art',
      stage: 'Planning video',
      prompt,
      systemInstruction,
      model: params.model,
      maxOutputTokens: customArtCap,
      temperature: 0.45,
      responseMimeType: 'application/json',
      signal: params.signal,
      suppressSwitchToast: params.suppressSwitchToast,
      deadline: params.deadline,
      report: params.report,
      provider: params.provider,
      transport: params.transport,
      candidateCount: params.candidateCount,
      onStatus: params.onStatus,
      callTimeoutMs: 32_000,
      firstTokenTimeoutMs: 22_000,
      idleTimeoutMs: 18_000,
    });

    callTimeMs = Math.round(performance.now() - t0);
    callTokens =
      callRes.res.usage.total ||
      callRes.res.usage.prompt + callRes.res.usage.output + callRes.res.usage.thoughts;
    params.report?.recordCall(
      callRes.res,
      'code-video-custom-art',
      callRes.startAbsMs,
      false,
      'Planning video',
      customArtCap
    );

    let parsed: Record<string, unknown> | null = null;
    try {
      const jsonText = extractJsonObjectText(callRes.res.text);
      parsed = JSON.parse(jsonText) as Record<string, unknown>;
    } catch (parseErr) {
      const parseMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
      params.report?.markLastTimelineItemParseFailure({
        jsonErrorPosition: extractJsonErrorPosition(parseMsg),
        responseFailureKind:
          callRes.res.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
        error: parseMsg,
      });
    }

    if (
      (!parsed || callRes.res.finishReason === 'MAX_TOKENS') &&
      !params.deadline.isExpired(4000)
    ) {
      const usedArtModel = callRes.res.modelUsed || params.model;
      const customArtRetryCap = computeCustomArtMaxOutputTokens({
        itemCount: misses.length,
        modelId: usedArtModel,
        availableModels: params.availableModels,
        retry: true,
      });
      const retryCall = await executeStreamTextCall({
        label: 'code-video-custom-art-retry',
        stage: 'Planning video',
        prompt: `${prompt}\n\nIMPORTANT: Keep layers <= 8 per item and short SVG paths so JSON finishes cleanly.`,
        systemInstruction,
        model: usedArtModel,
        maxOutputTokens: customArtRetryCap,
        temperature: 0.25,
        responseMimeType: 'application/json',
        signal: params.signal,
        suppressSwitchToast: params.suppressSwitchToast,
        backupEnabled: false,
        deadline: params.deadline,
        report: params.report,
        provider: params.provider,
        transport: params.transport,
        candidateCount: 1,
        onStatus: params.onStatus,
        callTimeoutMs: 32_000,
        firstTokenTimeoutMs: 22_000,
        idleTimeoutMs: 18_000,
      });
      callTimeMs = Math.round(performance.now() - t0);
      callTokens +=
        retryCall.res.usage.total ||
        retryCall.res.usage.prompt + retryCall.res.usage.output + retryCall.res.usage.thoughts;
      params.report?.recordCall(
        retryCall.res,
        'code-video-custom-art-retry',
        retryCall.startAbsMs,
        false,
        'Planning video',
        customArtRetryCap
      );
      const retryText = extractJsonObjectText(retryCall.res.text);
      parsed = JSON.parse(retryText) as Record<string, unknown>;
    }

    const specsRaw =
      parsed && Array.isArray(parsed.specs)
        ? parsed.specs
        : Array.isArray(parsed)
          ? (parsed as unknown[])
          : [];

    const byIdOrSubj = new Map<string, unknown>();
    for (const s of specsRaw) {
      if (s && typeof s === 'object') {
        const so = s as Record<string, unknown>;
        if (typeof so.id === 'string') byIdOrSubj.set(so.id.trim().toLowerCase(), so);
        if (typeof so.subject === 'string') byIdOrSubj.set(so.subject.trim().toLowerCase(), so);
      }
    }

    for (let i = 0; i < misses.length; i++) {
      const m = misses[i];
      const candidate =
        byIdOrSubj.get(m.specId.toLowerCase()) ??
        byIdOrSubj.get(m.normSubject) ??
        specsRaw[i];
      const outcome = validateCustomArtSpec(candidate, m.subject);
      if (outcome.ok && outcome.spec) {
        // Keep stable canonical custom ID matching planned specId if unique
        const finalId = customSpecs[m.specId] ? outcome.spec.id : m.specId;
        const storedSpec: CustomVectorArtSpec = { ...outcome.spec, id: finalId };
        customSpecs[finalId] = storedSpec;
        for (const t of m.targets) {
          t.entry.artId = finalId;
          updatedArtIds.set(t.key, finalId);
        }
        notes.push(
          `Custom spec "${storedSpec.id}" valid (layers=${storedSpec.layers.length}, ink=${Math.round((outcome.inkCoverage ?? 0) * 100)}%)`
        );
        const cacheKey = hashSubjectAndStyle(m.subject, params.styleKey);
        await saveCachedValue(cacheKey, storedSpec).catch(() => undefined);
      } else {
        applyFallbackGroup(m, outcome.reason || 'invalid custom vector spec');
      }
    }
  } catch (err) {
    callTimeMs = Math.round(performance.now() - t0);
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (err instanceof DeadlineExceededError) {
      params.report?.addWarning('Custom hero vector generation skipped due to deadline.');
    }
    const reason = err instanceof Error ? err.message : String(err);
    for (const m of misses) {
      applyFallbackGroup(m, reason.slice(0, 80));
    }
  }

  return { customSpecs, updatedArtIds, fallbacksUsed, notes, callTokens, callTimeMs };
}
