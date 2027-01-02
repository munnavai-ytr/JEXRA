import { z } from 'zod';

export const MAX_CHANGE_LOG_ENTRIES = 30;
export const MAX_CHANGE_TITLE_CHARS = 60;
export const MAX_CHANGE_REQUEST_CHARS = 120;

export const ChangeLogKindSchema = z.enum(['look', 'voice', 'caption', 'timing', 'plan']);
export type ChangeLogKind = z.infer<typeof ChangeLogKindSchema>;

export const ChangeLogRangeSchema = z
  .object({
    t0: z.number().finite().min(0),
    t1: z.number().finite().min(0),
    sceneIndex: z.number().int().min(0).optional(),
  })
  .strict();

export const ChangeLogEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    atIso: z.string().min(1).max(40),
    kind: ChangeLogKindSchema,
    title: z.string().min(1).max(MAX_CHANGE_TITLE_CHARS),
    request: z.string().max(MAX_CHANGE_REQUEST_CHARS),
    range: ChangeLogRangeSchema.optional(),
  })
  .strict();

export type ChangeLogEntry = z.infer<typeof ChangeLogEntrySchema>;

export const ChangeLogArraySchema = z.array(ChangeLogEntrySchema).max(MAX_CHANGE_LOG_ENTRIES);

function clipText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function createChangeLogEntry(input: {
  id: string;
  atIso: string;
  kind: ChangeLogKind;
  title: string;
  request: string;
  range?: { t0: number; t1: number; sceneIndex?: number };
}): ChangeLogEntry {
  const title = clipText(input.title || 'Updated video', MAX_CHANGE_TITLE_CHARS);
  const request = clipText(input.request || '', MAX_CHANGE_REQUEST_CHARS);
  const range =
    input.range && Number.isFinite(input.range.t0) && Number.isFinite(input.range.t1)
      ? {
          t0: Math.max(0, Math.round(input.range.t0 * 100) / 100),
          t1: Math.max(
            Math.max(0, Math.round(input.range.t0 * 100) / 100) + 0.1,
            Math.round(input.range.t1 * 100) / 100
          ),
          ...(input.range.sceneIndex !== undefined && Number.isFinite(input.range.sceneIndex)
            ? { sceneIndex: Math.max(0, Math.trunc(input.range.sceneIndex)) }
            : {}),
        }
      : undefined;

  return {
    id: input.id.slice(0, 64),
    atIso: input.atIso.slice(0, 40),
    kind: input.kind,
    title,
    request,
    ...(range ? { range } : {}),
  };
}

export function appendChangeLogEntry(
  log: readonly ChangeLogEntry[] | undefined,
  entry: ChangeLogEntry,
  maxEntries = MAX_CHANGE_LOG_ENTRIES
): ChangeLogEntry[] {
  const clean = log ? [...log] : [];
  clean.push(entry);
  if (clean.length <= maxEntries) return clean;
  return clean.slice(clean.length - maxEntries);
}

export function parseStoredChangeLog(raw: unknown): ChangeLogEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid: ChangeLogEntry[] = [];
  for (const item of raw) {
    const parsed = ChangeLogEntrySchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    }
  }
  if (valid.length === 0) return undefined;
  return valid.slice(-MAX_CHANGE_LOG_ENTRIES);
}

export interface SeekBarMarker {
  id: string;
  entry: ChangeLogEntry;
  leftPct: number;
  widthPct: number;
  anchorPct: number;
  ariaLabel: string;
}

export function buildSeekBarMarkers(
  log: readonly ChangeLogEntry[] | undefined,
  durationSec: number
): SeekBarMarker[] {
  if (!log || log.length === 0 || !Number.isFinite(durationSec) || durationSec <= 0) {
    return [];
  }
  const markers: SeekBarMarker[] = [];
  for (const entry of log.slice(-MAX_CHANGE_LOG_ENTRIES)) {
    if (!entry.range) continue;
    const clampedT0 = Math.max(0, Math.min(durationSec, entry.range.t0));
    const clampedT1 = Math.max(clampedT0, Math.min(durationSec, entry.range.t1));
    const leftPct = Math.max(0, Math.min(100, (clampedT0 / durationSec) * 100));
    const rawWidthPct = ((clampedT1 - clampedT0) / durationSec) * 100;
    const widthPct = Math.max(1.5, Math.min(100 - leftPct, rawWidthPct));
    const sceneLabel =
      entry.range.sceneIndex !== undefined ? `, Scene ${entry.range.sceneIndex + 1}` : '';
    markers.push({
      id: entry.id,
      entry,
      leftPct: Math.round(leftPct * 100) / 100,
      widthPct: Math.round(widthPct * 100) / 100,
      anchorPct: Math.round(leftPct * 100) / 100,
      ariaLabel: `Edit mark: ${entry.title}${sceneLabel}`,
    });
  }
  return markers;
}

export function hasWholeVideoVoiceChange(log: readonly ChangeLogEntry[] | undefined): boolean {
  if (!log || log.length === 0) return false;
  return log.some((entry) => entry.kind === 'voice');
}

export function changeKindLabel(kind: ChangeLogKind): string {
  switch (kind) {
    case 'look':
      return 'Look';
    case 'voice':
      return 'Voice';
    case 'caption':
      return 'Caption';
    case 'timing':
      return 'Timing';
    case 'plan':
      return 'Plan';
  }
}
