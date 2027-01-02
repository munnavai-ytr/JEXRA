import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { cleanCaptionLook } from './captionOps';

/**
 * Deterministic canonical JSON serialization:
 * - Object keys sorted lexicographically
 * - `undefined` object entries omitted
 * - `ignoredKeys` skipped at any level when provided
 */
export function canonicalStableJson(
  value: unknown,
  ignoredKeys?: ReadonlySet<string>
): string {
  const serialize = (val: unknown): unknown => {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return null;
      return Object.is(val, -0) ? 0 : Math.round(val * 10000) / 10000;
    }
    if (typeof val === 'boolean' || typeof val === 'string') return val;
    if (Array.isArray(val)) {
      return val.map((item) => serialize(item));
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(obj).sort()) {
        if (ignoredKeys?.has(key)) continue;
        const entry = obj[key];
        if (entry === undefined) continue;
        sorted[key] = serialize(entry);
      }
      return sorted;
    }
    return String(val);
  };
  return JSON.stringify(serialize(value));
}

function normalizeSpecForCompare(spec: VideoSpec): unknown {
  return {
    v: spec.v,
    meta: {
      title: spec.meta.title,
      aspect: spec.meta.aspect,
      width: spec.meta.width,
      height: spec.meta.height,
      fps: spec.meta.fps,
      durationSec: spec.meta.durationSec,
      seed: spec.meta.seed,
    },
    palette: spec.palette,
    scenes: spec.scenes,
    captions: {
      mode: spec.captions.mode,
      stylePreset: spec.captions.stylePreset ?? 'default',
      phraseStyle: spec.captions.phraseStyle ?? '',
      words: spec.captions.words ?? [],
      look: cleanCaptionLook(spec.captions.look) ?? {},
      lookBeforeStyle: spec.captions.lookBeforeStyle ?? null,
    },
    audio: spec.audio.voice
      ? {
          voice: {
            assetId: spec.audio.voice.assetId,
            gain: spec.audio.voice.gain,
            offsetSec: spec.audio.voice.offsetSec,
            fadeInSec: spec.audio.voice.fadeInSec ?? 0,
            fadeOutSec: spec.audio.voice.fadeOutSec ?? 0,
          },
        }
      : {},
    assets: spec.assets ?? {},
  };
}

function normalizePlanForCompare(plan: VideoPlan): unknown {
  return {
    v: plan.v,
    language: plan.language,
    title: plan.title,
    logline: plan.logline,
    format: plan.format,
    tone: plan.tone,
    style: plan.style,
    beats: plan.beats,
    needs: plan.needs,
  };
}

export interface ComparableVideoState {
  spec: VideoSpec;
  plan?: VideoPlan;
}

/**
 * Pure honest no-op detector: returns true when `before` and `after` represent
 * the exact same video content (ignoring volatile ids/timestamps).
 */
export function isNoopChange(
  before: ComparableVideoState,
  after: ComparableVideoState
): boolean {
  const beforeSpec = canonicalStableJson(normalizeSpecForCompare(before.spec));
  const afterSpec = canonicalStableJson(normalizeSpecForCompare(after.spec));
  if (beforeSpec !== afterSpec) return false;

  if (before.plan && after.plan) {
    const beforePlan = canonicalStableJson(normalizePlanForCompare(before.plan));
    const afterPlan = canonicalStableJson(normalizePlanForCompare(after.plan));
    if (beforePlan !== afterPlan) return false;
  }

  return true;
}
