// Pure job key, resume calculation, ETA estimation, filename sanitization, and step gating helpers.
import {
  EXPORT_RESOLUTIONS,
  bitrateForResolution,
  estimateFileSizeMb,
  type ExportResolutionId,
} from '../../shortkit/engine/export/mp4Helpers.ts';
import type { DeviceTier } from '../../story/deviceTier.ts';
import {
  medianMsPerFrameForRes,
  type PerfEntry,
  type StoryResId,
} from '../../story/perfHistory.ts';
import { isPlanStale } from '../plan/signature.ts';
import type { FilmDraft, FilmPlan } from '../types.ts';
import { FILM_FPS, computeTotalFrames } from './frames.ts';
import type { FilmExportEstimate } from './types.ts';

function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Deterministic IDB resume job key per draft + plan signature + resolution. */
export function makeFilmJobId(
  draftId: string,
  basedOn: string,
  resolution: ExportResolutionId
): string {
  const safeDraft = draftId.replace(/[^\w.-]/g, '').slice(0, 48) || 'draft';
  const hash = shortHash(basedOn || 'empty');
  return `filmJob:${safeDraft}:${hash}:${resolution}`;
}

/** Computes how many scenes/frames are already finished in a saved job record. */
export function computeResumeProgress(
  completedSegments: ReadonlyArray<number>,
  totalScenes: number
): { doneCount: number; totalScenes: number; remainingIndices: number[] } {
  const doneSet = new Set(
    completedSegments.filter((n) => Number.isInteger(n) && n >= 0 && n < totalScenes)
  );
  const remainingIndices: number[] = [];
  for (let i = 0; i < totalScenes; i += 1) {
    if (!doneSet.has(i)) remainingIndices.push(i);
  }
  return {
    doneCount: doneSet.size,
    totalScenes,
    remainingIndices,
  };
}

const DEFAULT_MS_PER_FRAME: Record<ExportResolutionId, Record<DeviceTier, number>> = {
  '360p': { low: 110, mid: 65, high: 40 },
  '540p': { low: 190, mid: 110, high: 65 },
  '720p': { low: 320, mid: 180, high: 105 },
  '1080p': { low: 600, mid: 340, high: 190 },
};

/** Formats an export estimate duration cleanly ("about 1 min", "about 40 s"). */
export function formatApproxExportTime(seconds: number): string {
  const safe = Math.max(5, Math.round(Number.isFinite(seconds) ? seconds : 60));
  if (safe < 55) return `about ${safe} s`;
  const mins = Math.max(1, Math.round(safe / 60));
  return `about ${mins} min`;
}

/** Estimates export time and approximate file size from perfHistory or safe tier defaults. */
export function estimateExport(
  plan: Pick<FilmPlan, 'timeline'>,
  resolution: ExportResolutionId,
  deviceTier: DeviceTier,
  history: readonly PerfEntry[] = []
): FilmExportEstimate {
  const totalFrames = computeTotalFrames(plan.timeline.totalSec, FILM_FPS);
  const preset = EXPORT_RESOLUTIONS[resolution];
  const bitrate = bitrateForResolution(preset.height, preset.bitrate);
  const estimatedSizeMb = Math.round(estimateFileSizeMb(totalFrames, FILM_FPS, bitrate) * 10) / 10;

  let msPerFrame: number | null = null;
  let usedHistory = false;
  if (resolution === '360p' || resolution === '540p' || resolution === '720p') {
    const histMedian = medianMsPerFrameForRes(history, resolution as StoryResId);
    if (histMedian !== null) {
      msPerFrame = histMedian;
      usedHistory = true;
    }
  }
  if (msPerFrame === null) {
    msPerFrame = DEFAULT_MS_PER_FRAME[resolution][deviceTier];
  }

  // Add modest overhead for scene switches & audio encode (~1.5 s per 10 s of video)
  const overheadSec = Math.max(4, Math.ceil(plan.timeline.totalSec * 0.15));
  const estimatedSec = Math.max(5, Math.round((totalFrames * msPerFrame) / 1000) + overheadSec);

  return {
    resolution,
    totalFrames,
    estimatedSec,
    estimatedSizeMb,
    label: formatApproxExportTime(estimatedSec),
    usedHistory,
  };
}

/** Sanitizes a download filename strictly to `[A-Za-z0-9 ._-]`. Never includes script text. */
export function buildSafeExportFileName(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const raw = `Jexra video ${y}-${m}-${d}.mp4`;
  return raw.replace(/[^A-Za-z0-9 ._-]/g, '').trim() || 'Jexra video.mp4';
}

/** Sanitizes a voice download filename strictly to `[A-Za-z0-9 ._-]` with original extension. */
export function buildSafeVoiceDownloadName(originalName?: string): string {
  const extMatch = originalName?.match(/\.([A-Za-z0-9]{2,5})$/);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.m4a';
  return `Jexra voice${ext}`.replace(/[^A-Za-z0-9 ._-]/g, '');
}

/** Local-only title from the first words of the script (never sent to telemetry). */
export function buildLocalFilmTitle(scriptText: string, maxChars = 48): string {
  const cleaned = scriptText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Film video';
  const words = cleaned.split(' ').slice(0, 6).join(' ');
  const arr = Array.from(words);
  return arr.length > maxChars ? `${arr.slice(0, maxChars - 1).join('').trim()}…` : words;
}

/** Pure gate for entering the Create step from Plan. */
export function canEnterCreateStep(
  draft: Pick<FilmDraft, 'plan' | 'planConfirmed' | 'analysis' | 'timing' | 'voiceAnalysis' | 'voice'>,
  options?: { requireConfirmed?: boolean }
): { ok: boolean; reason: string | null } {
  const plan = draft.plan;
  if (!plan || plan.scenes.length === 0) {
    return { ok: false, reason: 'Add at least one scene' };
  }
  if (!plan.scenes.every((s) => s.status === 'ready' || s.status === 'basic' && Boolean(s.spec))) {
    return { ok: false, reason: `Finish planning all ${plan.scenes.length} scenes` };
  }
  if (!plan.scenes.every((s) => Boolean(s.spec))) {
    return { ok: false, reason: 'Some scenes are missing a camera plan' };
  }
  if (isPlanStale(plan, draft)) {
    return { ok: false, reason: 'Plan needs an update' };
  }
  if (options?.requireConfirmed && !draft.planConfirmed) {
    return { ok: false, reason: 'Confirm your plan first' };
  }
  if (!draft.voice?.assetKey) {
    return { ok: false, reason: 'Add your voice recording first' };
  }
  return { ok: true, reason: null };
}

/** Checks whether a resolution preset is allowed for the current device tier. */
export function resolutionSupportForTier(
  resId: ExportResolutionId,
  deviceTier: DeviceTier
): { supported: boolean; reason: string | null } {
  if (resId === '360p' || resId === '540p') {
    return { supported: true, reason: null };
  }
  if (resId === '720p') {
    if (deviceTier === 'low') {
      return { supported: false, reason: 'Too heavy for low-memory phones — use 360p or 540p' };
    }
    return { supported: true, reason: null };
  }
  // 1080p
  if (deviceTier !== 'high') {
    return { supported: false, reason: 'Requires a high-memory device' };
  }
  return { supported: true, reason: null };
}
