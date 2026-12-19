import type { ShadowRes } from '../shortkit/engine/types.ts';
import type { PerfEntry, StoryResId } from './perfHistory.ts';

export type DeviceTier = 'low' | 'mid' | 'high';

export interface DeviceTierInput {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  lowEndMode?: boolean;
  history?: readonly PerfEntry[];
}

export interface TierSettings {
  tier: DeviceTier;
  resId: StoryResId;
  gentle: boolean;
  previewScale: number;
  shadow: ShadowRes;
  maxRes: StoryResId;
}

const TIER_ORDER: readonly DeviceTier[] = ['low', 'mid', 'high'];

function tierIndex(t: DeviceTier): number {
  return TIER_ORDER.indexOf(t);
}

function clampTier(idx: number): DeviceTier {
  const clamped = Math.max(0, Math.min(TIER_ORDER.length - 1, idx));
  return TIER_ORDER[clamped];
}

function isSevereFailure(e: PerfEntry): boolean {
  return (
    !e.ok &&
    (e.reason === 'context_lost' || e.reason === 'budget' || e.reason === 'interrupted')
  );
}

/**
 * Pure device-tier detection following JEXRA V3 rules:
 * - lowEndMode || memory <= 3 || cores <= 4  => 'low'
 * - memory >= 8 && cores >= 8                 => 'high'
 * - else                                      => 'mid'
 *
 * History adjustment:
 * - Most recent export failed severely (context_lost/budget/interrupted) => demote 1 tier
 * - Two consecutive clean exports (ok) => promote at most 1 tier, capped at 'mid'
 *   unless hardware itself is 'high'.
 */
export function detectTier(input: DeviceTierInput): DeviceTier {
  const memory =
    typeof input.deviceMemory === 'number' && Number.isFinite(input.deviceMemory)
      ? input.deviceMemory
      : undefined;
  const cores =
    typeof input.hardwareConcurrency === 'number' && Number.isFinite(input.hardwareConcurrency)
      ? input.hardwareConcurrency
      : undefined;

  let hwTier: DeviceTier;
  if (
    Boolean(input.lowEndMode) ||
    (memory !== undefined && memory <= 3) ||
    (cores !== undefined && cores <= 4)
  ) {
    hwTier = 'low';
  } else if (memory !== undefined && memory >= 8 && cores !== undefined && cores >= 8) {
    hwTier = 'high';
  } else {
    hwTier = 'mid';
  }

  const history = input.history ?? [];
  if (history.length === 0) return hwTier;

  let idx = tierIndex(hwTier);
  const last = history[history.length - 1];
  const prev = history.length >= 2 ? history[history.length - 2] : undefined;

  if (last && isSevereFailure(last)) {
    idx = Math.max(0, idx - 1);
  } else if (last && prev && last.ok && prev.ok) {
    const promotedCap = hwTier === 'high' ? tierIndex('high') : tierIndex('mid');
    idx = Math.min(promotedCap, idx + 1);
  }

  return clampTier(idx);
}

export function settingsForTier(tier: DeviceTier): TierSettings {
  switch (tier) {
    case 'low':
      return {
        tier: 'low',
        resId: '360p',
        gentle: true,
        previewScale: 0.4,
        shadow: 1024,
        maxRes: '540p',
      };
    case 'high':
      return {
        tier: 'high',
        resId: '720p',
        gentle: false,
        previewScale: 0.5,
        shadow: 2048,
        maxRes: '720p',
      };
    case 'mid':
    default:
      return {
        tier: 'mid',
        resId: '540p',
        gentle: true,
        previewScale: 0.5,
        shadow: 2048,
        maxRes: '720p',
      };
  }
}

export function capResToMax(resId: StoryResId, maxRes: StoryResId): StoryResId {
  const rank: Record<StoryResId, number> = { '360p': 0, '540p': 1, '720p': 2 };
  return rank[resId] > rank[maxRes] ? maxRes : resId;
}

export interface LighterSetting {
  resId: StoryResId;
  gentle: boolean;
  label: string;
}

/**
 * Fallback ladder: 720p -> 540p -> 360p, and gentle ON.
 * Returns null if already at the lightest setting (360p + gentle).
 */
export function nextLighterSetting(
  currentResId: StoryResId,
  currentGentle: boolean
): LighterSetting | null {
  if (currentResId === '720p') {
    return { resId: '540p', gentle: true, label: 'Try 540p with Gentle mode' };
  }
  if (currentResId === '540p') {
    return { resId: '360p', gentle: true, label: 'Try 360p with Gentle mode' };
  }
  if (!currentGentle) {
    return { resId: '360p', gentle: true, label: 'Try 360p with Gentle mode' };
  }
  return null;
}

export function estimateExportSeconds(frames: number, medianMsPerFrame: number | null): number | null {
  if (!Number.isFinite(frames) || frames <= 0) return null;
  if (medianMsPerFrame === null || !Number.isFinite(medianMsPerFrame) || medianMsPerFrame <= 0) {
    return null;
  }
  return Math.max(1, Math.round((frames * medianMsPerFrame) / 1000));
}

export function formatEtaHint(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) return `Usually ~${seconds} s on this device`;
  const mins = Math.max(1, Math.round(seconds / 60));
  return `Usually ~${mins} min on this device`;
}

export function readBrowserTierInput(
  lowEndMode: boolean,
  history?: readonly PerfEntry[]
): DeviceTierInput {
  if (typeof navigator === 'undefined') {
    return { lowEndMode, history };
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    lowEndMode,
    history,
  };
}
