import { hexToHsl, hslToHex, mixHex, shiftHexLightness } from '../color';
import type { MaterialDef, PrimNode, PropNode, V2, V3, WorldNode, WorldPattern } from '../types';
import type { GenCtx } from './types';

export function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Deterministic subtle hue/sat/lightness variation keeping a color inside its palette family. */
export function varyHex(hex: string, ctx: GenCtx, i: number, hueDeg = 14, lightAmt = 0.08, satAmt = 0.08): string {
  const [h, s, l] = hexToHsl(hex);
  const dh = (ctx.rand(i, 11) - 0.5) * 2 * hueDeg;
  const ds = (ctx.rand(i, 12) - 0.5) * 2 * satAmt;
  const dl = (ctx.rand(i, 13) - 0.5) * 2 * lightAmt;
  return hslToHex([(h + dh + 360) % 360, clampNum(s + ds, 0.04, 0.88), clampNum(l + dl, 0.1, 0.92)]);
}

export function pick<T>(arr: readonly T[], r: number): T {
  const idx = Math.floor(clampNum(r, 0, 0.99999) * arr.length);
  return arr[idx];
}

export function blendHex(a: string, b: string, t: number): string {
  return mixHex(a, b, clampNum(t, 0, 1));
}

export function propNode(
  prop: string,
  pos: V3,
  opts?: { rot?: V3; scale?: number; tint?: number; tag?: string }
): PropNode {
  const n: PropNode = {
    t: 'prop',
    prop,
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.scale !== undefined) n.scale = round3(opts.scale);
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  return n;
}

export function wedge(
  mat: string,
  size: V3,
  pos: V3,
  opts?: { rot?: V3; tint?: number; tag?: string; solid?: boolean; cast?: boolean }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'wedge',
    size: [round3(Math.max(0.02, size[0])), round3(Math.max(0.01, size[1])), round3(Math.max(0.02, size[2]))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  if (opts?.cast !== undefined) n.cast = opts.cast;
  return n;
}

/** Deterministic small micro-detail helper (bolts/knobs/pebbles/cups/trim studs). */
export function microStud(mat: string, s: number, pos: V3, opts?: { tint?: number }): PrimNode {
  return rbox(mat, [s, s, s], pos, {
    round: s * 0.25,
    tint: opts?.tint,
    solid: false,
    cast: false,
    ink: false,
  });
}

export function flatMat(
  ctx: GenCtx,
  localId: string,
  color: string,
  opts?: {
    rough?: number;
    role?: string;
    color2?: string;
    opacity?: number;
    emissive?: MaterialDef['emissive'];
    sway?: MaterialDef['sway'];
  }
): string {
  const def: MaterialDef = {
    color,
    pattern: 'none',
    rough: opts?.rough ?? 0.78,
  };
  if (opts?.color2) def.color2 = opts.color2;
  else def.color2 = shiftHexLightness(color, -0.11);
  if (opts?.role) def.role = opts.role;
  if (opts?.opacity !== undefined && opts.opacity < 0.999) def.opacity = opts.opacity;
  if (opts?.emissive) def.emissive = opts.emissive;
  if (opts?.sway) def.sway = opts.sway;
  return ctx.mat(localId, def);
}

export function patMat(
  ctx: GenCtx,
  localId: string,
  color: string,
  pattern: WorldPattern,
  opts?: {
    rough?: number;
    scale?: number;
    role?: string;
    color2?: string;
    seed?: number;
  }
): string {
  const def: MaterialDef = {
    color,
    color2: opts?.color2 ?? shiftHexLightness(color, -0.12),
    pattern,
    scale: opts?.scale ?? 2.2,
    rough: opts?.rough ?? 0.88,
  };
  if (opts?.role) def.role = opts.role;
  if (opts?.seed !== undefined) def.seed = opts.seed;
  return ctx.mat(localId, def);
}

export function rbox(
  mat: string,
  size: V3,
  pos: V3,
  opts?: {
    round?: number;
    rot?: V3;
    tint?: number;
    tag?: string;
    color2Mix?: number;
    solid?: boolean;
    cast?: boolean;
    receive?: boolean;
    ink?: boolean;
  }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'rbox',
    size: [round3(Math.max(0.02, size[0])), round3(Math.max(0.005, size[1])), round3(Math.max(0.02, size[2]))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
    round: opts?.round ?? round3(Math.min(size[0], size[1], size[2], 0.25) * 0.16),
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  if (opts?.cast !== undefined) n.cast = opts.cast;
  if (opts?.receive !== undefined) n.receive = opts.receive;
  if (opts?.ink !== undefined) n.ink = opts.ink;
  return n;
}

export function box(
  mat: string,
  size: V3,
  pos: V3,
  opts?: {
    rot?: V3;
    tint?: number;
    tag?: string;
    color2Mix?: number;
    solid?: boolean;
    cast?: boolean;
    receive?: boolean;
    ink?: boolean;
  }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'box',
    size: [round3(Math.max(0.02, size[0])), round3(Math.max(0.005, size[1])), round3(Math.max(0.02, size[2]))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  if (opts?.cast !== undefined) n.cast = opts.cast;
  if (opts?.receive !== undefined) n.receive = opts.receive;
  if (opts?.ink !== undefined) n.ink = opts.ink;
  return n;
}

export function cyl(
  mat: string,
  rBottom: number,
  h: number,
  rTop: number,
  pos: V3,
  opts?: {
    rot?: V3;
    tint?: number;
    tag?: string;
    color2Mix?: number;
    solid?: boolean;
    cast?: boolean;
    ink?: boolean;
  }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'cyl',
    size: [round3(Math.max(0.02, rBottom)), round3(Math.max(0.01, h)), round3(Math.max(0.02, rTop))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  if (opts?.cast !== undefined) n.cast = opts.cast;
  if (opts?.ink !== undefined) n.ink = opts.ink;
  return n;
}

export function cone(
  mat: string,
  r: number,
  h: number,
  pos: V3,
  opts?: { rot?: V3; tint?: number; tag?: string; color2Mix?: number; solid?: boolean }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'cone',
    size: [round3(Math.max(0.02, r)), round3(Math.max(0.02, h)), round3(Math.max(0.02, r))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  return n;
}

export function ball(
  mat: string,
  rx: number,
  ry: number,
  rz: number,
  pos: V3,
  opts?: { rot?: V3; tint?: number; tag?: string; color2Mix?: number; solid?: boolean }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'ball',
    size: [round3(Math.max(0.02, rx)), round3(Math.max(0.02, ry)), round3(Math.max(0.02, rz))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  return n;
}

export function capsule(
  mat: string,
  r: number,
  len: number,
  pos: V3,
  opts?: { rot?: V3; tint?: number; tag?: string; color2Mix?: number; solid?: boolean }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'capsule',
    size: [round3(Math.max(0.02, r)), round3(Math.max(0.02, len)), round3(Math.max(0.02, r))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  return n;
}

export function torus(
  mat: string,
  majorR: number,
  tubeR: number,
  pos: V3,
  opts?: { rot?: V3; tint?: number; tag?: string; solid?: boolean }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'torus',
    size: [round3(Math.max(0.03, majorR)), round3(Math.max(0.02, tubeR)), round3(Math.max(0.02, tubeR))],
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  return n;
}

export function lathe(
  mat: string,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  profile: V2[],
  pos: V3,
  opts?: { rot?: V3; tint?: number; tag?: string; color2Mix?: number; solid?: boolean }
): PrimNode {
  const n: PrimNode = {
    t: 'prim',
    shape: 'lathe',
    size: [round3(Math.max(0.02, scaleX)), round3(Math.max(0.02, scaleY)), round3(Math.max(0.02, scaleZ))],
    profile,
    pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    mat,
  };
  if (opts?.rot) n.rot = opts.rot;
  if (opts?.tint !== undefined && Math.abs(opts.tint) > 1e-4) n.tint = round3(clampNum(opts.tint, -0.12, 0.12));
  if (opts?.tag) n.tag = opts.tag;
  if (opts?.color2Mix !== undefined) n.color2Mix = opts.color2Mix;
  if (opts?.solid !== undefined) n.solid = opts.solid;
  return n;
}

export function windowUnit(
  trimMat: string,
  glassMat: string,
  w: number,
  h: number,
  pos: V3,
  rotY = 0,
  opts?: { shutterMat?: string; flowerBox?: boolean; foliageMat?: string; accentMat?: string }
): WorldNode[] {
  const out: WorldNode[] = [];
  const sin = Math.sin(rotY);
  const cos = Math.cos(rotY);
  const at = (lx: number, ly: number, lz: number): V3 => [
    round3(pos[0] + lx * cos + lz * sin),
    round3(pos[1] + ly),
    round3(pos[2] - lx * sin + lz * cos),
  ];
  const r: V3 = [0, rotY, 0];

  // Recessed glass pane
  out.push(rbox(glassMat, [w - 0.1, h - 0.1, 0.06], at(0, 0, -0.01), { rot: r, round: 0.01, solid: false, cast: false }));
  // Frame bars (top, bottom sill, left, right, mullion cross)
  out.push(rbox(trimMat, [w + 0.08, 0.08, 0.1], at(0, h * 0.5, 0.02), { rot: r, tag: 'window', solid: false }));
  out.push(rbox(trimMat, [w + 0.14, 0.09, 0.16], at(0, -h * 0.5, 0.05), { rot: r, solid: false }));
  out.push(rbox(trimMat, [0.08, h + 0.04, 0.1], at(-w * 0.5, 0, 0.02), { rot: r, solid: false }));
  out.push(rbox(trimMat, [0.08, h + 0.04, 0.1], at(w * 0.5, 0, 0.02), { rot: r, solid: false }));
  out.push(box(trimMat, [w - 0.08, 0.04, 0.05], at(0, 0.04, 0.02), { rot: r, solid: false, cast: false }));
  out.push(box(trimMat, [0.04, h - 0.08, 0.05], at(0, 0, 0.02), { rot: r, solid: false, cast: false }));

  if (opts?.shutterMat) {
    const sw = Math.max(0.22, w * 0.34);
    out.push(rbox(opts.shutterMat, [sw, h, 0.06], at(-w * 0.5 - sw * 0.5 - 0.05, 0, 0.03), { rot: r, round: 0.015, solid: false }));
    out.push(rbox(opts.shutterMat, [sw, h, 0.06], at(w * 0.5 + sw * 0.5 + 0.05, 0, 0.03), { rot: r, round: 0.015, solid: false }));
  }
  if (opts?.flowerBox && opts.foliageMat) {
    out.push(rbox(trimMat, [w + 0.04, 0.16, 0.22], at(0, -h * 0.5 - 0.08, 0.15), { rot: r, tint: -0.08, solid: false }));
    out.push(rbox(opts.foliageMat, [w - 0.06, 0.16, 0.18], at(0, -h * 0.5 + 0.05, 0.15), { rot: r, round: 0.06, solid: false }));
    if (opts.accentMat) {
      out.push(rbox(opts.accentMat, [0.1, 0.1, 0.1], at(-w * 0.25, -h * 0.5 + 0.14, 0.16), { rot: r, round: 0.04, solid: false, cast: false }));
      out.push(rbox(opts.accentMat, [0.1, 0.1, 0.1], at(w * 0.2, -h * 0.5 + 0.13, 0.15), { rot: r, round: 0.04, tint: 0.08, solid: false, cast: false }));
    }
  }
  return out;
}

export function doorUnit(
  doorMat: string,
  trimMat: string,
  metalMat: string,
  glassMat: string,
  pos: V3,
  opts?: { width?: number; height?: number; rotY?: number; stepMat?: string; hasWindow?: boolean }
): WorldNode[] {
  const w = opts?.width ?? 0.96;
  const h = opts?.height ?? 2.08;
  const rotY = opts?.rotY ?? 0;
  const sin = Math.sin(rotY);
  const cos = Math.cos(rotY);
  const at = (lx: number, ly: number, lz: number): V3 => [
    round3(pos[0] + lx * cos + lz * sin),
    round3(pos[1] + ly),
    round3(pos[2] - lx * sin + lz * cos),
  ];
  const r: V3 = [0, rotY, 0];

  const out: WorldNode[] = [
    // Main door slab
    rbox(doorMat, [w, h, 0.09], at(0, h * 0.5, 0), { rot: r, tag: 'door', round: 0.02, solid: false }),
    // Raised panels
    rbox(doorMat, [w * 0.68, h * 0.28, 0.04], at(0, h * 0.26, 0.045), { rot: r, tint: -0.07, round: 0.015, solid: false, cast: false }),
    rbox(opts?.hasWindow ? glassMat : doorMat, [w * 0.62, h * 0.28, 0.04], at(0, h * 0.68, 0.045), {
      rot: r,
      tint: opts?.hasWindow ? 0 : -0.07,
      round: 0.015,
      solid: false,
      cast: false,
    }),
    // Frame lintel & jambs
    rbox(trimMat, [w + 0.2, 0.12, 0.14], at(0, h + 0.05, 0.02), { rot: r, round: 0.02, solid: false }),
    rbox(trimMat, [0.1, h + 0.02, 0.14], at(-w * 0.5 - 0.05, h * 0.5, 0.02), { rot: r, round: 0.02, solid: false }),
    rbox(trimMat, [0.1, h + 0.02, 0.14], at(w * 0.5 + 0.05, h * 0.5, 0.02), { rot: r, round: 0.02, solid: false }),
    // Handle
    rbox(metalMat, [0.06, 0.14, 0.1], at(w * 0.34, h * 0.46, 0.075), { rot: r, round: 0.02, solid: false, cast: false }),
  ];

  if (opts?.stepMat) {
    out.push(rbox(opts.stepMat, [w + 0.48, 0.16, 0.56], at(0, 0.08, 0.3), { rot: r, round: 0.025, solid: true }));
  }
  return out;
}
