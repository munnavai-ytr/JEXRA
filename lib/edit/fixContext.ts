import type { CaptionWord } from '@/lib/engine';

export type FixCategory =
  | 'looks_wrong'
  | 'voice_pronunciation'
  | 'caption_wrong'
  | 'timing_pacing'
  | 'other';

export interface FixPickInfo {
  nodeId: string;
  label: string;
  nx: number;
  ny: number;
}

export type ActivePick = FixPickInfo;

export interface FixRegion {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FixContext {
  sceneIndex: number;
  timeSec: number;
  category: FixCategory;
  note: string;
  pick?: FixPickInfo;
  picks?: FixPickInfo[];
  region?: FixRegion;
  nearbyCaption?: string;
}

export const FIX_CATEGORY_OPTIONS: ReadonlyArray<{ id: FixCategory; label: string }> = [
  { id: 'looks_wrong', label: 'Looks wrong' },
  { id: 'voice_pronunciation', label: 'Voice / word sound' },
  { id: 'caption_wrong', label: 'Caption text' },
  { id: 'timing_pacing', label: 'Timing / pacing' },
  { id: 'other', label: 'Other' },
];

export const MAX_FIX_CONTEXT_CHARS = 600;

export function defaultActionForFixCategory(
  category: FixCategory
): 'redo_scenes' | 'voice_settings' | 'caption_edit' | 'clarify' {
  switch (category) {
    case 'looks_wrong':
      return 'redo_scenes';
    case 'voice_pronunciation':
      return 'voice_settings';
    case 'caption_wrong':
      return 'caption_edit';
    case 'timing_pacing':
    case 'other':
      return 'clarify';
  }
}

export function neutralizeFixText(raw: string): string {
  return raw
    .replace(/<\/?\s*FIX_CONTEXT[^>]*>/gi, '')
    .replace(/\[\/?\s*FIX_CONTEXT\s*\]/gi, '')
    .replace(/<\/?(?:UNTRUSTED_EDIT_REQUEST|PROJECT_CONTEXT|CLARIFY_ANSWERS?|REPAIR_ERRORS)[^>]*>/gi, '')
    .replace(/```+/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatFixClock(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function findNearbyCaptionAt(
  words: readonly CaptionWord[] | undefined,
  timeSec: number,
  windowSec = 1.2
): string | undefined {
  if (!words || words.length === 0 || !Number.isFinite(timeSec)) return undefined;
  const matches = words.filter(
    (w) => w.t1 >= timeSec - windowSec && w.t0 <= timeSec + windowSec
  );
  if (matches.length === 0) return undefined;
  const joined = matches
    .slice(0, 12)
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(' ');
  const clean = neutralizeFixText(joined).slice(0, 120);
  return clean || undefined;
}

function sanitizeFixPick(raw: FixPickInfo): FixPickInfo | undefined {
  const nodeId = neutralizeFixText(raw.nodeId).slice(0, 48);
  if (!nodeId) return undefined;
  return {
    nodeId,
    label: neutralizeFixText(raw.label).slice(0, 60) || nodeId,
    nx: Math.max(0, Math.min(1, Math.round(raw.nx * 1000) / 1000)),
    ny: Math.max(0, Math.min(1, Math.round(raw.ny * 1000) / 1000)),
  };
}

function sanitizeFixRegion(raw: FixRegion): FixRegion {
  const clampPct = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;
  const a = clampPct(raw.x0);
  const b = clampPct(raw.x1);
  const c = clampPct(raw.y0);
  const d = clampPct(raw.y1);
  return {
    x0: Math.min(a, b),
    y0: Math.min(c, d),
    x1: Math.max(a, b),
    y1: Math.max(c, d),
  };
}

export function buildFixContext(input: {
  sceneIndex: number;
  timeSec: number;
  category: FixCategory;
  note: string;
  pick?: FixPickInfo;
  picks?: readonly FixPickInfo[];
  region?: FixRegion;
  nearbyCaption?: string;
}): FixContext {
  const sceneIndex = Number.isFinite(input.sceneIndex) ? Math.max(0, Math.trunc(input.sceneIndex)) : 0;
  const timeSec = Number.isFinite(input.timeSec)
    ? Math.max(0, Math.round(input.timeSec * 100) / 100)
    : 0;
  const note = neutralizeFixText(input.note).slice(0, 260);
  const pick = input.pick ? sanitizeFixPick(input.pick) : undefined;
  const picks = input.picks
    ? input.picks
        .map((p) => sanitizeFixPick(p))
        .filter((p): p is FixPickInfo => Boolean(p))
        .slice(0, 12)
    : undefined;
  const region = input.region ? sanitizeFixRegion(input.region) : undefined;
  const nearbyCaption = input.nearbyCaption
    ? neutralizeFixText(input.nearbyCaption).slice(0, 120)
    : undefined;

  return {
    sceneIndex,
    timeSec,
    category: input.category,
    note,
    ...(pick ? { pick } : {}),
    ...(picks && picks.length > 0 ? { picks } : {}),
    ...(region ? { region } : {}),
    ...(nearbyCaption ? { nearbyCaption } : {}),
  };
}

export function formatFixContextBlock(ctx: FixContext): string {
  const catLabel =
    FIX_CATEGORY_OPTIONS.find((c) => c.id === ctx.category)?.label ?? ctx.category;
  const lines = [
    `Scene ${ctx.sceneIndex + 1} at ${formatFixClock(ctx.timeSec)} (${ctx.timeSec.toFixed(1)}s)`,
    `Issue type: ${neutralizeFixText(catLabel)}`,
  ];
  if (ctx.picks && ctx.picks.length > 0) {
    const listed = ctx.picks
      .slice(0, 12)
      .map((p) => `${neutralizeFixText(p.label)} [id=${neutralizeFixText(p.nodeId)}]`)
      .join(', ');
    lines.push(`Picked objects: ${listed}`);
  } else if (ctx.pick) {
    lines.push(
      `Picked object: ${neutralizeFixText(ctx.pick.label)} [id=${neutralizeFixText(ctx.pick.nodeId)}] at (${ctx.pick.nx.toFixed(2)}, ${ctx.pick.ny.toFixed(2)})`
    );
  }
  if (ctx.region) {
    lines.push(
      `Selected region: x ${ctx.region.x0}-${ctx.region.x1}%, y ${ctx.region.y0}-${ctx.region.y1}%`
    );
  }
  if (ctx.nearbyCaption) {
    lines.push(`Nearby caption: "${neutralizeFixText(ctx.nearbyCaption)}"`);
  }
  if (ctx.note) {
    lines.push(`User note: ${neutralizeFixText(ctx.note)}`);
  }
  const joined = lines.join('\n');
  return joined.length <= MAX_FIX_CONTEXT_CHARS
    ? joined
    : joined.slice(0, MAX_FIX_CONTEXT_CHARS);
}

export function formatFixRequestText(ctx: FixContext): string {
  const catLabel =
    FIX_CATEGORY_OPTIONS.find((c) => c.id === ctx.category)?.label ?? 'Issue';
  const parts: string[] = [`Fix Scene ${ctx.sceneIndex + 1} at ${formatFixClock(ctx.timeSec)} (${catLabel})`];
  if (ctx.picks && ctx.picks.length > 0) {
    const cleanLabels = ctx.picks.map((p) => neutralizeFixText(p.label)).filter(Boolean);
    if (cleanLabels.length > 2) {
      parts.push(`on ${cleanLabels[0]}, ${cleanLabels[1]} +${cleanLabels.length - 2}`);
    } else if (cleanLabels.length > 0) {
      parts.push(`on ${cleanLabels.join(', ')}`);
    }
  } else if (ctx.pick?.label) {
    parts.push(`on ${neutralizeFixText(ctx.pick.label)}`);
  }
  const note = neutralizeFixText(ctx.note);
  if (note) {
    parts.push(`— ${note}`);
  }
  return parts.join(' ').slice(0, 480);
}
