// CHECKER · CAMERA, without rendering: measures a camera path frame by frame and says PASS / FAIL with its number.
// It only WARNS: it never changes your camera. Feed it the same pure function your scene uses (camera = f(frame)).
//   import { checkCamera } from "../../checkers/camera_check";
//   const r = checkCamera({ frames: 300, shot: (F) => ({ pos, target, fov, roll }), cuts: [120] });  console.log(r.lines.join("\n"));
// What it measures (at the output height, 1920 px by default):
//  · NaN       : any non-finite number in the path.
//  · CUTS      : jumps from one frame to the next (position > jumpMetres or view > jumpDegrees) outside the declared fast sweeps.
//                They must be exactly the cuts you declared, and no more than maxCuts.
//  · STILL     : % of frames whose on-screen motion (view turn + parallax of the position at the distance of the target + zoom) is < stillPx px/f.
//                A camera that stands still looks dead; keep it ≤ maxStillPct and report the longest still run.
//  · ROLL      : |roll| ≤ maxRoll degrees and no change faster than maxRollStep degrees per frame.
//  · FIELD     : the vertical field of view never above maxFov (wider looks like a fish-eye; use it on purpose, not by accident).
//  · WIDE      : (optional) share of frames with a very wide lens (wideFov range), if your style asks for a minimum.
//  · LOOP      : (optional) the last frame flows into the first one with no jump (for looping shorts).
//  · PACE      : median on-screen motion per shot (between cuts), in px/f, to compare shots with each other.

export type V3 = [number, number, number];
export type CamFrame = { pos: V3; target: V3; fov: number; roll?: number };
export type CameraLimits = { maxCuts: number; jumpMetres: number; jumpDegrees: number; stillPx: number; maxStillPct: number; maxRoll: number; maxRollStep: number; maxFov: number;
  wideFov?: [number, number]; minWidePct?: number; loop?: boolean };
export type CameraSpec = {
  /** number of frames (the path is sampled at 0 … frames) */ frames: number;
  /** output height in px (motion is measured in px of this height) */ height?: number;
  shot: (F: number) => CamFrame;
  /** frames where a cut is declared (the jump between F-1 and F is allowed) */ cuts?: number[];
  /** declared fast sweeps (whip pans): jumps inside (f0, f1] are allowed */ sweeps?: { f0: number; f1: number }[];
  limits?: Partial<CameraLimits>;
};
export const CAMERA_DEFAULTS: CameraLimits = { maxCuts: 12, jumpMetres: 3, jumpDegrees: 20, stillPx: 0.5, maxStillPct: 8, maxRoll: 18, maxRollStep: 2, maxFov: 112 };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
const dir = (t: CamFrame): V3 => { const d = sub(t.target, t.pos), l = len(d) || 1; return [d[0] / l, d[1] / l, d[2] / l]; };
const ang = (a: V3, b: V3) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
const ok = (b: boolean) => (b ? "PASS" : "FAIL"), n1 = (x: number) => x.toFixed(1);

/** on-screen motion between two frames, in px/f: view turn + lateral parallax at the target distance + zoom (fov change and dolly towards the target) */
export function screenMotion(a: CamFrame, b: CamFrame, height = 1920) {
  const pxDeg = height / b.fov, turn = ang(dir(a), dir(b)) * pxDeg;
  const d = len(sub(b.target, b.pos)), v = dir(b), p = sub(b.pos, a.pos), fr = p[0] * v[0] + p[1] * v[1] + p[2] * v[2];
  const per = len([p[0] - fr * v[0], p[1] - fr * v[1], p[2] - fr * v[2]]);
  const lateral = (per / Math.max(0.3, d)) * (180 / Math.PI) * pxDeg * 0.5, zoom = (Math.abs(b.fov - a.fov) / b.fov + Math.abs(fr) / Math.max(0.3, d)) * (height / 4);
  return turn + lateral + zoom;
}

export function checkCamera(spec: CameraSpec): { lines: string[]; pass: boolean } {
  const L = { ...CAMERA_DEFAULTS, ...spec.limits }, N = spec.frames, H = spec.height ?? 1920, cuts = spec.cuts ?? [], sweeps = spec.sweeps ?? [];
  const T: CamFrame[] = []; for (let F = 0; F <= N; F++) T.push(spec.shot(F));
  const out: string[] = [], verdicts: boolean[] = [], line = (s: string, pass?: boolean) => { out.push(pass === undefined ? s : `${s} → ${ok(pass)}`); if (pass !== undefined) verdicts.push(pass); };

  const nan = T.findIndex((t) => ![...t.pos, ...t.target, t.fov, t.roll ?? 0].every(Number.isFinite));
  line(`NaN: ${nan < 0 ? "none" : `at f${nan}`}`, nan < 0);
  if (nan >= 0) return { lines: out, pass: false };

  // ---- cuts ----
  const inSweep = (F: number) => sweeps.some((s) => F > s.f0 && F <= s.f1);
  const jumps: number[] = [];
  for (let F = 1; F < N; F++) { if (inSweep(F)) continue; const a = T[F - 1], b = T[F]; if (len(sub(b.pos, a.pos)) > L.jumpMetres || ang(dir(a), dir(b)) > L.jumpDegrees) jumps.push(F); }
  const same = jumps.length === cuts.length && jumps.every((f) => cuts.includes(f));
  line(`CUTS: ${jumps.length} jumps measured (${jumps.join(" ") || "-"}); declared ${cuts.length} (${cuts.join(" ") || "-"}); limit ${L.maxCuts}`, jumps.length <= L.maxCuts && same);

  // ---- still ----
  const px: number[] = []; for (let F = 1; F < N; F++) if (!jumps.includes(F)) px.push(screenMotion(T[F - 1], T[F], H));
  const still = px.filter((x) => x < L.stillPx).length, pct = (100 * still) / Math.max(1, px.length), sorted = [...px].sort((a, b) => a - b);
  line(`STILL: ${n1(pct)} % of frames < ${L.stillPx} px/f (limit ${L.maxStillPct} %); median ${n1(sorted[sorted.length >> 1] ?? 0)} px/f, p90 ${n1(sorted[Math.floor(sorted.length * 0.9)] ?? 0)}`, pct <= L.maxStillPct);
  let run = 0, worst = 0, where = 0; for (let F = 1; F < N; F++) { if (jumps.includes(F)) { run = 0; continue; } if (screenMotion(T[F - 1], T[F], H) < L.stillPx) { run++; if (run > worst) { worst = run; where = F; } } else run = 0; }
  line(`   longest still run: ${worst} f${worst ? ` (ends at f${where})` : ""}`);

  // ---- roll ----
  let rMax = 0, dMax = 0, dF = 0; for (let F = 0; F < N; F++) { const r = T[F].roll ?? 0; rMax = Math.max(rMax, Math.abs(r)); if (F && !jumps.includes(F)) { const d = Math.abs(r - (T[F - 1].roll ?? 0)); if (d > dMax) { dMax = d; dF = F; } } }
  line(`ROLL: max ${n1(rMax)}° (≤ ${L.maxRoll}) · fastest change ${dMax.toFixed(2)}°/f at f${dF} (≤ ${L.maxRollStep})`, rMax <= L.maxRoll && dMax <= L.maxRollStep);

  // ---- field of view ----
  const fovMax = Math.max(...T.slice(0, N).map((t) => t.fov)), fovMin = Math.min(...T.slice(0, N).map((t) => t.fov));
  line(`FIELD: ${n1(fovMin)}°-${n1(fovMax)}° vertical (limit ${L.maxFov})`, fovMax <= L.maxFov + 0.01);
  if (L.wideFov && L.minWidePct !== undefined) { const [a, b] = L.wideFov, w = (100 * T.slice(0, N).filter((t) => t.fov >= a && t.fov <= b).length) / N;
    line(`WIDE: ${n1(w)} % of frames with a ${a}-${b}° lens (goal ≥ ${L.minWidePct} %)`, w >= L.minWidePct); }

  // ---- loop ----
  if (L.loop) { const gap = len(sub(T[N].pos, T[0].pos)) + ang(dir(T[N]), dir(T[0])) / 100; line(`LOOP: camera(${N}) vs camera(0) differ by ${gap.toFixed(4)}`, gap < 1e-3); }

  // ---- pace per shot ----
  const edges = [0, ...jumps, N], pace: string[] = [];
  for (let i = 0; i < edges.length - 1; i++) { const v: number[] = []; for (let F = edges[i] + 1; F < edges[i + 1]; F++) v.push(screenMotion(T[F - 1], T[F], H)); v.sort((a, b) => a - b); pace.push(`f${edges[i]}-${edges[i + 1]}: ${n1(v[v.length >> 1] ?? 0)}`); }
  line(`PACE (median px/f per shot): ${pace.join(" · ")}`);
  return { lines: out, pass: verdicts.every(Boolean) };
}
