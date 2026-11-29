// Deterministic 3-layer Vector Set & Props Engine (worker-safe, cached offscreen bitmaps)

export const SET_NAMES = [
  'town-square',
  'room',
  'street',
  'garden',
  'desert',
  'office',
  'night-city',
  'studio',
] as const;
export type SetName = (typeof SET_NAMES)[number];

export const SET_PROP_NAMES = [
  'table',
  'tree',
  'palm',
  'lamp',
  'door',
  'bench',
  'book',
  'cart',
  'sign',
] as const;
export type SetPropName = (typeof SET_PROP_NAMES)[number];

export interface SetPropInstance {
  kind: SetPropName;
  x: number;
  scale?: number;
}

export interface SetConfig {
  name: SetName;
  sky?: string;
  ground?: string;
  accent?: string;
  accent2?: string;
  outline?: boolean;
  seed?: number;
  props?: SetPropInstance[];
}

export type AnySetCanvas = HTMLCanvasElement | OffscreenCanvas;
export type AnySetContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface CachedSetBitmaps {
  far: AnySetCanvas;
  mid: AnySetCanvas;
  near: AnySetCanvas;
  bleedPx: number;
}

export function sanitizeSetName(val: unknown): SetName {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase() as SetName;
    if (SET_NAMES.includes(clean)) return clean;
  }
  return 'town-square';
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.trim().replace('#', '');
  let r = 80;
  let g = 90;
  let b = 110;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return hex;
  const adj = (c: number) =>
    factor < 0
      ? Math.max(0, Math.round(c * (1 + factor)))
      : Math.min(255, Math.round(c + (255 - c) * factor));
  return `rgb(${adj(r)}, ${adj(g)}, ${adj(b)})`;
}

function createSurface(width: number, height: number): {
  canvas: AnySetCanvas;
  ctx: AnySetContext | null;
} | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, ctx: canvas.getContext('2d') };
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, ctx: canvas.getContext('2d') };
  }
  return null;
}

function rrect(ctx: AnySetContext, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(Math.max(0, r), Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad);
  } else {
    ctx.rect(x, y, w, h);
  }
}

export function drawSetProp(
  ctx: AnySetContext,
  kind: SetPropName,
  x: number,
  groundY: number,
  unit: number,
  accent: string,
  accent2: string,
  outline: boolean
): void {
  ctx.save();
  ctx.translate(x, groundY);
  const strokeCol = '#1C1917';
  const lw = Math.max(1.2, 2.2 * unit);

  const finishStroke = () => {
    if (outline) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  };

  switch (kind) {
    case 'table': {
      const tw = 110 * unit;
      const th = 52 * unit;
      ctx.fillStyle = '#8B5A3C';
      rrect(ctx, -tw / 2, -th, tw, 12 * unit, 4 * unit);
      ctx.fill();
      finishStroke();
      ctx.fillStyle = '#6B4229';
      ctx.fillRect(-tw * 0.42, -th + 11 * unit, 9 * unit, th - 11 * unit);
      ctx.fillRect(tw * 0.42 - 9 * unit, -th + 11 * unit, 9 * unit, th - 11 * unit);
      break;
    }
    case 'bench': {
      const bw = 126 * unit;
      ctx.fillStyle = '#5C4033';
      ctx.fillRect(-bw * 0.4, -28 * unit, 8 * unit, 28 * unit);
      ctx.fillRect(bw * 0.4 - 8 * unit, -28 * unit, 8 * unit, 28 * unit);
      ctx.fillStyle = '#9C6B49';
      rrect(ctx, -bw / 2, -32 * unit, bw, 10 * unit, 3 * unit);
      ctx.fill();
      finishStroke();
      rrect(ctx, -bw / 2, -52 * unit, bw, 12 * unit, 3 * unit);
      ctx.fill();
      finishStroke();
      break;
    }
    case 'tree': {
      ctx.fillStyle = '#6D4C3D';
      rrect(ctx, -10 * unit, -96 * unit, 20 * unit, 96 * unit, 4 * unit);
      ctx.fill();
      ctx.fillStyle = '#3B7A57';
      ctx.beginPath();
      ctx.arc(0, -120 * unit, 46 * unit, 0, Math.PI * 2);
      ctx.arc(-32 * unit, -100 * unit, 34 * unit, 0, Math.PI * 2);
      ctx.arc(32 * unit, -100 * unit, 34 * unit, 0, Math.PI * 2);
      ctx.fill();
      finishStroke();
      break;
    }
    case 'palm': {
      ctx.strokeStyle = '#7C5438';
      ctx.lineWidth = 14 * unit;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(14 * unit, -70 * unit, -6 * unit, -138 * unit);
      ctx.stroke();
      ctx.fillStyle = '#4B8F5B';
      for (let i = 0; i < 5; i++) {
        const ang = -Math.PI * 0.85 + i * 0.42;
        ctx.save();
        ctx.translate(-6 * unit, -138 * unit);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.ellipse(32 * unit, 0, 34 * unit, 10 * unit, 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'lamp': {
      ctx.fillStyle = '#27272A';
      ctx.fillRect(-4 * unit, -138 * unit, 8 * unit, 138 * unit);
      rrect(ctx, -13 * unit, -12 * unit, 26 * unit, 12 * unit, 4 * unit);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(0, -144 * unit, 13 * unit, 0, Math.PI * 2);
      ctx.fill();
      finishStroke();
      break;
    }
    case 'door': {
      const dw = 68 * unit;
      const dh = 128 * unit;
      ctx.fillStyle = shadeHex(accent2, -0.2);
      rrect(ctx, -dw / 2, -dh, dw, dh, 26 * unit);
      ctx.fill();
      finishStroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(dw * 0.24, -dh * 0.46, 4.5 * unit, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'book': {
      ctx.fillStyle = accent;
      rrect(ctx, -20 * unit, -14 * unit, 40 * unit, 14 * unit, 3 * unit);
      ctx.fill();
      ctx.fillStyle = accent2;
      rrect(ctx, -16 * unit, -26 * unit, 34 * unit, 12 * unit, 3 * unit);
      ctx.fill();
      break;
    }
    case 'cart': {
      ctx.fillStyle = '#9A633C';
      rrect(ctx, -56 * unit, -64 * unit, 112 * unit, 40 * unit, 6 * unit);
      ctx.fill();
      finishStroke();
      // Awning
      ctx.fillStyle = accent;
      rrect(ctx, -62 * unit, -112 * unit, 124 * unit, 22 * unit, 5 * unit);
      ctx.fill();
      ctx.fillStyle = '#5C3A28';
      ctx.fillRect(-50 * unit, -90 * unit, 6 * unit, 26 * unit);
      ctx.fillRect(44 * unit, -90 * unit, 6 * unit, 26 * unit);
      // Wheels
      ctx.fillStyle = '#27272A';
      ctx.beginPath();
      ctx.arc(-34 * unit, -14 * unit, 14 * unit, 0, Math.PI * 2);
      ctx.arc(34 * unit, -14 * unit, 14 * unit, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'sign': {
      ctx.fillStyle = '#5C4033';
      ctx.fillRect(-4 * unit, -96 * unit, 8 * unit, 96 * unit);
      ctx.fillStyle = accent2;
      rrect(ctx, -38 * unit, -92 * unit, 76 * unit, 34 * unit, 6 * unit);
      ctx.fill();
      finishStroke();
      break;
    }
  }

  ctx.restore();
}

function bakeSetBitmaps(
  cfg: SetConfig,
  width: number,
  height: number,
  paletteColors: string[],
  lowEndMode: boolean
): CachedSetBitmaps | null {
  const bleedPx = lowEndMode ? 0 : Math.round(width * 0.05);
  const fullW = width + bleedPx * 2;
  const farSurf = createSurface(width, height);
  const midSurf = createSurface(fullW, height);
  const nearSurf = createSurface(fullW, height);

  if (!farSurf?.ctx || !midSurf?.ctx || !nearSurf?.ctx) return null;

  const farCtx = farSurf.ctx;
  const midCtx = midSurf.ctx;
  const nearCtx = nearSurf.ctx;

  const setName = sanitizeSetName(cfg.name);
  const skyCol = cfg.sky || paletteColors[0] || '#F9A86A';
  const groundCol = cfg.ground || '#C78652';
  const accent = cfg.accent || paletteColors[1] || '#D94E41';
  const accent2 = cfg.accent2 || paletteColors[2] || '#2A7B76';
  const outline = Boolean(cfg.outline);
  const seed = cfg.seed ?? hashString(`${setName}:${skyCol}:${groundCol}`);
  const rand = mulberry32(seed);

  const shortSide = Math.min(width, height);
  const u = shortSide / 720; // Normalized visual unit
  const groundY = Math.round(height * 0.78);
  const cx = width / 2;

  // =========================================================================
  // 1. FAR LAYER (Sky / Wall / Moon / Sun / Clouds / Horizon mountains)
  // =========================================================================
  const skyGrad = farCtx.createLinearGradient(0, 0, 0, groundY);
  skyGrad.addColorStop(0, skyCol);
  skyGrad.addColorStop(1, shadeHex(skyCol, setName === 'night-city' ? 0.14 : 0.25));
  farCtx.fillStyle = skyGrad;
  farCtx.fillRect(0, 0, width, height);

  if (setName === 'room' || setName === 'office' || setName === 'studio') {
    // Indoor backdrop wall
    const wallTop = shadeHex(skyCol, setName === 'studio' ? 0 : 0.1);
    farCtx.fillStyle = wallTop;
    farCtx.fillRect(0, 0, width, groundY);
    // Baseboard trim
    farCtx.fillStyle = shadeHex(groundCol, -0.2);
    farCtx.fillRect(0, groundY - 12 * u, width, 12 * u);
  } else if (setName === 'night-city') {
    // Stars + crescent moon
    farCtx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    for (let i = 0; i < 36; i++) {
      const sx = rand() * width;
      const sy = rand() * (groundY * 0.65);
      const sr = (0.8 + rand() * 1.8) * u;
      farCtx.beginPath();
      farCtx.arc(sx, sy, sr, 0, Math.PI * 2);
      farCtx.fill();
    }
    farCtx.fillStyle = '#FDE68A';
    farCtx.beginPath();
    farCtx.arc(width * 0.8, height * 0.16, 30 * u, 0, Math.PI * 2);
    farCtx.fill();
  } else {
    // Sun / soft clouds
    farCtx.fillStyle = 'rgba(255, 248, 220, 0.55)';
    farCtx.beginPath();
    farCtx.arc(width * (setName === 'desert' ? 0.72 : 0.24), height * 0.2, 42 * u, 0, Math.PI * 2);
    farCtx.fill();

    // Soft clouds
    farCtx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    for (let c = 0; c < 3; c++) {
      const cloudX = width * (0.18 + c * 0.34) + (rand() - 0.5) * 40 * u;
      const cloudY = height * (0.14 + (c % 2) * 0.08);
      farCtx.beginPath();
      farCtx.arc(cloudX, cloudY, 22 * u, 0, Math.PI * 2);
      farCtx.arc(cloudX + 20 * u, cloudY - 6 * u, 26 * u, 0, Math.PI * 2);
      farCtx.arc(cloudX + 44 * u, cloudY, 20 * u, 0, Math.PI * 2);
      farCtx.fill();
    }
  }

  // Far distant hills/silhouette for outdoor sets
  if (setName === 'garden' || setName === 'town-square' || setName === 'desert' || setName === 'street') {
    farCtx.fillStyle = shadeHex(skyCol, -0.14);
    farCtx.beginPath();
    farCtx.moveTo(0, groundY);
    farCtx.quadraticCurveTo(width * 0.25, groundY - 95 * u, width * 0.52, groundY - 40 * u);
    farCtx.quadraticCurveTo(width * 0.78, groundY - 110 * u, width, groundY - 35 * u);
    farCtx.lineTo(width, groundY);
    farCtx.closePath();
    farCtx.fill();
  }

  // =========================================================================
  // 2. MID LAYER (Center-anchored architecture + ground plane at 78%)
  // =========================================================================
  midCtx.save();
  midCtx.translate(bleedPx, 0);

  // Ground plane
  const groundGrad = midCtx.createLinearGradient(0, groundY, 0, height);
  groundGrad.addColorStop(0, groundCol);
  groundGrad.addColorStop(1, shadeHex(groundCol, -0.25));
  midCtx.fillStyle = groundGrad;
  midCtx.fillRect(-bleedPx, groundY, fullW, height - groundY);

  // Ground horizon divider line
  midCtx.fillStyle = shadeHex(groundCol, -0.32);
  midCtx.fillRect(-bleedPx, groundY, fullW, Math.max(2, 4 * u));

  const mCx = cx; // center reference inside mid layer

  switch (setName) {
    case 'town-square': {
      // Warm clay/stucco town buildings & central archway
      const buildings = [
        { dx: -250 * u, w: 145 * u, h: 220 * u, col: shadeHex(groundCol, 0.25) },
        { dx: -95 * u, w: 175 * u, h: 270 * u, col: shadeHex(skyCol, 0.12) },
        { dx: 85 * u, w: 165 * u, h: 240 * u, col: shadeHex(groundCol, 0.35) },
        { dx: 245 * u, w: 140 * u, h: 205 * u, col: shadeHex(accent2, 0.35) },
      ];
      for (const b of buildings) {
        const bx = mCx + b.dx;
        const by = groundY - b.h;
        midCtx.fillStyle = b.col;
        rrect(midCtx, bx, by, b.w, b.h, 6 * u);
        midCtx.fill();
        if (outline) {
          midCtx.strokeStyle = '#1C1917';
          midCtx.lineWidth = 2 * u;
          midCtx.stroke();
        }
        // Roof dome / parapet
        midCtx.fillStyle = shadeHex(accent, -0.1);
        rrect(midCtx, bx - 4 * u, by - 12 * u, b.w + 8 * u, 14 * u, 4 * u);
        midCtx.fill();
        // Arched windows
        midCtx.fillStyle = shadeHex(b.col, -0.35);
        for (let wy = by + 34 * u; wy < groundY - 75 * u; wy += 62 * u) {
          for (let wx = bx + 26 * u; wx < bx + b.w - 30 * u; wx += 54 * u) {
            rrect(midCtx, wx, wy, 24 * u, 36 * u, 12 * u);
            midCtx.fill();
          }
        }
      }
      // Market awning stall at center-left
      drawSetProp(midCtx, 'cart', mCx - 170 * u, groundY, u * 0.85, accent, accent2, outline);
      // Cobblestones on ground
      midCtx.fillStyle = 'rgba(0, 0, 0, 0.08)';
      for (let i = 0; i < 14; i++) {
        const sx = (i - 7) * 62 * u + mCx;
        const sy = groundY + (18 + (i % 3) * 26) * u;
        midCtx.beginPath();
        midCtx.ellipse(sx, sy, 18 * u, 6 * u, 0, 0, Math.PI * 2);
        midCtx.fill();
      }
      break;
    }

    case 'room': {
      // Cozy window + bookshelf + warm rug
      const winW = 148 * u;
      const winH = 162 * u;
      const winX = mCx - winW / 2 - 90 * u;
      const winY = groundY - 295 * u;
      midCtx.fillStyle = '#BAE6FD';
      rrect(midCtx, winX, winY, winW, winH, 8 * u);
      midCtx.fill();
      midCtx.strokeStyle = '#6D4C3D';
      midCtx.lineWidth = 6 * u;
      midCtx.stroke();
      // Window crossbars
      midCtx.beginPath();
      midCtx.moveTo(winX + winW / 2, winY);
      midCtx.lineTo(winX + winW / 2, winY + winH);
      midCtx.moveTo(winX, winY + winH / 2);
      midCtx.lineTo(winX + winW, winY + winH / 2);
      midCtx.stroke();

      // Bookshelf on right
      const shW = 128 * u;
      const shH = 225 * u;
      const shX = mCx + 80 * u;
      const shY = groundY - shH;
      midCtx.fillStyle = '#7C5438';
      rrect(midCtx, shX, shY, shW, shH, 6 * u);
      midCtx.fill();
      midCtx.fillStyle = '#4B3222';
      for (let r = 0; r < 3; r++) {
        const ry = shY + 18 * u + r * 66 * u;
        midCtx.fillRect(shX + 10 * u, ry, shW - 20 * u, 48 * u);
        // Little books
        const cols = [accent, accent2, '#F5C451', '#E2E8F0'];
        for (let b = 0; b < 5; b++) {
          midCtx.fillStyle = cols[(r + b) % cols.length];
          midCtx.fillRect(shX + 16 * u + b * 17 * u, ry + 10 * u, 13 * u, 38 * u);
        }
        midCtx.fillStyle = '#4B3222';
      }
      // Rug on floor
      midCtx.fillStyle = shadeHex(accent, 0.1);
      midCtx.beginPath();
      midCtx.ellipse(mCx, groundY + 42 * u, 170 * u, 24 * u, 0, 0, Math.PI * 2);
      midCtx.fill();
      break;
    }

    case 'street': {
      // Sidewalk curb + shopfronts + streetlamps
      midCtx.fillStyle = shadeHex(groundCol, 0.22);
      midCtx.fillRect(-bleedPx, groundY - 14 * u, fullW, 14 * u);
      const shops = [
        { dx: -255 * u, w: 150 * u, h: 215 * u, col: shadeHex(accent2, 0.3) },
        { dx: -90 * u, w: 175 * u, h: 245 * u, col: shadeHex(skyCol, -0.15) },
        { dx: 100 * u, w: 165 * u, h: 225 * u, col: shadeHex(accent, 0.35) },
      ];
      for (const s of shops) {
        const sx = mCx + s.dx;
        const sy = groundY - 14 * u - s.h;
        midCtx.fillStyle = s.col;
        rrect(midCtx, sx, sy, s.w, s.h, 4 * u);
        midCtx.fill();
        midCtx.fillStyle = accent;
        rrect(midCtx, sx + 12 * u, sy + s.h - 92 * u, s.w - 24 * u, 18 * u, 4 * u);
        midCtx.fill();
        midCtx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        rrect(midCtx, sx + 18 * u, sy + s.h - 68 * u, s.w - 36 * u, 56 * u, 4 * u);
        midCtx.fill();
      }
      drawSetProp(midCtx, 'lamp', mCx - 115 * u, groundY, u * 0.9, '#FDE68A', accent2, outline);
      drawSetProp(midCtx, 'lamp', mCx + 150 * u, groundY, u * 0.9, '#FDE68A', accent2, outline);
      break;
    }

    case 'garden': {
      // Rolling park hedge + trees + bench + path
      midCtx.fillStyle = '#4B8F5B';
      for (let i = -3; i <= 3; i++) {
        midCtx.beginPath();
        midCtx.arc(mCx + i * 110 * u, groundY, 64 * u, Math.PI, Math.PI * 2);
        midCtx.fill();
      }
      drawSetProp(midCtx, 'tree', mCx - 165 * u, groundY, u * 1.05, accent, accent2, outline);
      drawSetProp(midCtx, 'tree', mCx + 175 * u, groundY, u * 0.95, accent, accent2, outline);
      drawSetProp(midCtx, 'bench', mCx, groundY, u * 0.9, accent, accent2, outline);
      // Park path
      midCtx.fillStyle = 'rgba(255, 245, 225, 0.35)';
      midCtx.beginPath();
      midCtx.ellipse(mCx, groundY + 46 * u, 210 * u, 28 * u, 0, 0, Math.PI * 2);
      midCtx.fill();
      break;
    }

    case 'desert': {
      // Layered sand dunes + palm trees
      midCtx.fillStyle = shadeHex(groundCol, 0.14);
      midCtx.beginPath();
      midCtx.moveTo(-bleedPx, groundY);
      midCtx.quadraticCurveTo(mCx - 140 * u, groundY - 90 * u, mCx + 60 * u, groundY);
      midCtx.quadraticCurveTo(mCx + 220 * u, groundY - 75 * u, fullW, groundY);
      midCtx.closePath();
      midCtx.fill();

      drawSetProp(midCtx, 'palm', mCx - 155 * u, groundY, u * 1.05, accent, accent2, outline);
      drawSetProp(midCtx, 'palm', mCx + 170 * u, groundY, u * 0.85, accent, accent2, outline);
      break;
    }

    case 'office': {
      // Large modern glass window + potted plant + desk silhouette
      const winW = 280 * u;
      const winH = 190 * u;
      midCtx.fillStyle = '#DCE9FF';
      rrect(midCtx, mCx - winW / 2, groundY - 310 * u, winW, winH, 10 * u);
      midCtx.fill();
      midCtx.strokeStyle = '#475569';
      midCtx.lineWidth = 5 * u;
      midCtx.stroke();
      midCtx.beginPath();
      midCtx.moveTo(mCx, groundY - 310 * u);
      midCtx.lineTo(mCx, groundY - 120 * u);
      midCtx.stroke();

      drawSetProp(midCtx, 'table', mCx + 145 * u, groundY, u * 0.9, accent, accent2, outline);
      // Whiteboard panel on wall
      midCtx.fillStyle = '#FFFFFF';
      rrect(midCtx, mCx - 240 * u, groundY - 260 * u, 86 * u, 64 * u, 6 * u);
      midCtx.fill();
      break;
    }

    case 'night-city': {
      // Glowing skyline silhouettes with lit window dots
      const towers = [
        { dx: -280 * u, w: 96 * u, h: 255 * u },
        { dx: -175 * u, w: 112 * u, h: 315 * u },
        { dx: -52 * u, w: 120 * u, h: 270 * u },
        { dx: 78 * u, w: 108 * u, h: 335 * u },
        { dx: 196 * u, w: 104 * u, h: 240 * u },
      ];
      for (let ti = 0; ti < towers.length; ti++) {
        const t = towers[ti];
        const tx = mCx + t.dx;
        const ty = groundY - t.h;
        midCtx.fillStyle = ti % 2 === 0 ? '#18223A' : '#202D4B';
        rrect(midCtx, tx, ty, t.w, t.h, 4 * u);
        midCtx.fill();
        midCtx.fillStyle = 'rgba(250, 204, 21, 0.65)';
        for (let wy = ty + 24 * u; wy < groundY - 30 * u; wy += 28 * u) {
          for (let wx = tx + 16 * u; wx < tx + t.w - 18 * u; wx += 24 * u) {
            if (((Math.round(wx + wy) + ti) % 3) !== 0) {
              midCtx.fillRect(wx, wy, 10 * u, 14 * u);
            }
          }
        }
      }
      drawSetProp(midCtx, 'lamp', mCx - 180 * u, groundY, u * 0.95, '#FDE047', accent2, outline);
      break;
    }

    case 'studio': {
      // Minimal cyclorama spotlight & subtle stage floor ring
      const spot = midCtx.createRadialGradient(mCx, groundY - 120 * u, 20 * u, mCx, groundY - 80 * u, 300 * u);
      spot.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
      spot.addColorStop(1, 'rgba(255, 255, 255, 0)');
      midCtx.fillStyle = spot;
      midCtx.fillRect(-bleedPx, 0, fullW, groundY);
      midCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      midCtx.beginPath();
      midCtx.ellipse(mCx, groundY + 34 * u, 200 * u, 22 * u, 0, 0, Math.PI * 2);
      midCtx.fill();
      break;
    }
  }

  // Optional custom props passed in config
  if (cfg.props && cfg.props.length > 0) {
    for (const p of cfg.props) {
      drawSetProp(
        midCtx,
        p.kind,
        p.x * width,
        groundY,
        u * (p.scale ?? 1),
        accent,
        accent2,
        outline
      );
    }
  }

  midCtx.restore();

  // =========================================================================
  // 3. NEAR LAYER (Foreground soft framing foliage / corner silhouettes)
  // =========================================================================
  nearCtx.save();
  nearCtx.translate(bleedPx, 0);
  if (setName === 'garden' || setName === 'town-square' || setName === 'street') {
    nearCtx.fillStyle = shadeHex(groundCol, -0.35);
    nearCtx.globalAlpha = 0.45;
    nearCtx.beginPath();
    nearCtx.arc(-8 * u, height - 12 * u, 52 * u, 0, Math.PI * 2);
    nearCtx.arc(width + 8 * u, height - 14 * u, 54 * u, 0, Math.PI * 2);
    nearCtx.fill();
  }
  nearCtx.restore();

  return {
    far: farSurf.canvas,
    mid: midSurf.canvas,
    near: nearSurf.canvas,
    bleedPx,
  };
}

export function renderSetBackground(
  ctx: AnySetContext,
  cacheMap: Map<string, CachedSetBitmaps>,
  cfg: SetConfig,
  localTime: number,
  width: number,
  height: number,
  paletteColors: string[],
  lowEndMode: boolean,
  driftEnabled = true
): void {
  const propsSig = (cfg.props ?? []).map((p) => `${p.kind}@${p.x.toFixed(2)}`).join(',');
  const key = `${cfg.name}|${cfg.sky ?? ''}|${cfg.ground ?? ''}|${cfg.accent ?? ''}|${cfg.accent2 ?? ''}|${cfg.outline ? 1 : 0}|${cfg.seed ?? 0}|${propsSig}|${width}x${height}|${lowEndMode ? 1 : 0}`;

  let bitmaps = cacheMap.get(key);
  if (!bitmaps) {
    const baked = bakeSetBitmaps(cfg, width, height, paletteColors, lowEndMode);
    if (!baked) return;
    if (cacheMap.size > 24) {
      cacheMap.clear();
    }
    cacheMap.set(key, baked);
    bitmaps = baked;
  }

  ctx.drawImage(bitmaps.far, 0, 0, width, height);

  const shiftMid =
    !lowEndMode && driftEnabled && bitmaps.bleedPx > 0
      ? Math.sin(localTime * 0.35) * bitmaps.bleedPx * 0.45
      : 0;
  const shiftNear =
    !lowEndMode && driftEnabled && bitmaps.bleedPx > 0
      ? Math.sin(localTime * 0.35) * bitmaps.bleedPx * 0.85
      : 0;

  ctx.drawImage(bitmaps.mid, -bitmaps.bleedPx + shiftMid, 0);
  ctx.drawImage(bitmaps.near, -bitmaps.bleedPx + shiftNear, 0);
}
