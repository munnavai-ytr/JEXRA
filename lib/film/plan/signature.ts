// Pure, Three.js-free plan signature & staleness helpers shared by reducerHelpers and lib/film/plan.
import type {
  FilmCharacter,
  FilmDraft,
  FilmPlan,
  FilmScene,
  ScriptAnalysis,
  TimingResult,
} from '../types.ts';

function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  let h2 = 0x9e3779b9;
  for (let i = input.length - 1; i >= 0; i -= 1) {
    h2 ^= input.charCodeAt(i);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const combined = (h1 & 0x1fffff) * 0x100000000 + (h2 >>> 0);
  return `${combined.toString(36)}-${input.length.toString(36)}`;
}

function round005(n: number): string {
  return (Math.round(n * 20) / 20).toFixed(2);
}

/** Computes timeline offsetSec & totalSec matching buildTimeline() without importing engine/Three.js. */
export function computeTimelineWindow(
  timing?: TimingResult,
  voiceBounds?: { speechStart?: number; speechEnd?: number; voiceDurationSec?: number }
): { offsetSec: number; totalSec: number } {
  const sentences = timing?.sentences ?? [];
  const firstSentStart = sentences.length > 0 ? sentences[0].start : 0;
  const lastSentEnd = sentences.length > 0 ? sentences[sentences.length - 1].end : 6;
  const speechStart = voiceBounds?.speechStart ?? firstSentStart;
  const speechEnd = voiceBounds?.speechEnd ?? lastSentEnd;
  const voiceDuration = voiceBounds?.voiceDurationSec ?? Math.max(speechEnd, lastSentEnd);

  const offsetSec = Math.round(Math.max(0, speechStart - 0.4) * 1000) / 1000;
  const rawEnd = Math.min(Math.max(voiceDuration, speechEnd), speechEnd + 0.6);
  const rawTotal = Math.max(0.1, rawEnd - offsetSec);
  let totalSec = Math.round(Math.ceil(rawTotal * 10 - 1e-9) / 10 * 10) / 10;
  if (totalSec > 61) totalSec = 61;
  if (totalSec < 4.5) totalSec = 4.5;
  return { offsetSec, totalSec };
}

/**
 * Computes a deterministic signature of script hash, scene bounds/set/hour, character looks/roles,
 * sentence start/end times rounded to 0.05 s, and timeline offsetSec/totalSec.
 */
export function computePlanBasedOn(
  analysis: Pick<ScriptAnalysis, 'scriptHash'>,
  scenes: ReadonlyArray<Pick<FilmScene, 'id' | 'start' | 'end' | 'setId' | 'hour' | 'characterIds' | 'extras'>>,
  characters: ReadonlyArray<Pick<FilmCharacter, 'id' | 'lookId' | 'role'>>,
  timing?: Pick<TimingResult, 'sentences'>,
  timeline?: { offsetSec: number; totalSec: number }
): string {
  const scSig = scenes
    .map(
      (s) =>
        `${s.id}:${s.start.toFixed(1)}-${s.end.toFixed(1)}:${s.setId}:${s.hour}:${s.characterIds.join(',')}:${s.extras
          .map((e) => `${e.label}x${e.count}`)
          .join(',')}`
    )
    .join('|');
  const chSig = characters
    .map((c) => `${c.id}:${c.lookId}:${c.role}`)
    .sort()
    .join('|');
  const sentSig = timing
    ? timing.sentences.map((s) => `${s.id}:${round005(s.start)}-${round005(s.end)}`).join('|')
    : '';
  const tlSig = timeline
    ? `${timeline.offsetSec.toFixed(2)}:${timeline.totalSec.toFixed(2)}`
    : '';
  return hashString(`${analysis.scriptHash}::${scSig}::${chSig}::${sentSig}::${tlSig}`);
}

/** Convenience helper computing the expected `basedOn` directly from a FilmDraft. */
export function computeDraftPlanBasedOn(
  draft: Pick<FilmDraft, 'analysis' | 'timing' | 'voiceAnalysis' | 'voice'>
): string | null {
  if (!draft.analysis) return null;
  const tl = draft.timing
    ? computeTimelineWindow(draft.timing, {
        speechStart: draft.voiceAnalysis?.speechStart,
        speechEnd: draft.voiceAnalysis?.speechEnd,
        voiceDurationSec: draft.voiceAnalysis?.durationSec ?? draft.voice?.durationSec,
      })
    : undefined;
  return computePlanBasedOn(
    draft.analysis,
    draft.analysis.scenes,
    draft.analysis.characters,
    draft.timing,
    tl
  );
}

/** Per-scene hash used to detect single-scene location/hour edits. */
export function computeScenePlanHash(
  scene: Pick<FilmScene, 'id' | 'start' | 'end' | 'setId' | 'hour' | 'characterIds' | 'extras'>,
  characters: ReadonlyArray<Pick<FilmCharacter, 'id' | 'lookId' | 'role'>>,
  scriptHash: string
): string {
  const chSig = characters
    .filter((c) => scene.characterIds.includes(c.id))
    .map((c) => `${c.id}:${c.lookId}:${c.role}`)
    .sort()
    .join(',');
  return hashString(
    `${scriptHash}:${scene.id}:${scene.start.toFixed(1)}-${scene.end.toFixed(1)}:${scene.setId}:${scene.hour}:${chSig}`
  );
}

/** Hash of the underlying analysis scene(s) contributing to a planned scene (including merged/split IDs). */
export function computeSourceSceneHash(
  sourceSceneIds: ReadonlyArray<string>,
  analysis: Pick<ScriptAnalysis, 'scriptHash' | 'scenes' | 'characters'>
): string {
  const byId = new Map(analysis.scenes.map((s) => [s.id, s]));
  const ids = Array.from(new Set(sourceSceneIds)).sort();
  const parts = ids.map((id) => {
    const s = byId.get(id);
    if (!s) return `${id}:missing`;
    const chSig = analysis.characters
      .filter((c) => s.characterIds.includes(c.id))
      .map((c) => `${c.id}:${c.lookId}:${c.role}`)
      .sort()
      .join(',');
    return `${s.id}:${s.start.toFixed(1)}-${s.end.toFixed(1)}:${s.setId}:${s.hour}:${chSig}`;
  });
  return hashString(`${analysis.scriptHash}::src::${parts.join('|')}`);
}

/** True when script, sentence timing (0.05 s), timeline window, scene set/hour/bounds, or character looks/roles changed. */
export function isPlanStale(
  plan: FilmPlan | undefined,
  draft: Pick<FilmDraft, 'analysis' | 'timing' | 'voiceAnalysis' | 'voice'>
): boolean {
  if (!plan || !draft.analysis) return false;
  const expected = computeDraftPlanBasedOn(draft);
  return expected !== null && plan.basedOn !== expected;
}

export interface AutoPlanDecisionInput {
  step: FilmDraft['step'];
  hydrated: boolean;
  aiHydrated: boolean;
  aiReady: boolean;
  planning: boolean;
  inFlight: boolean;
  hasPlanError: boolean;
  replanConfirmOpen: boolean;
  hasAnalysis: boolean;
  hasTiming: boolean;
  expectedBasedOn: string | null;
  existingPlan?: Pick<FilmPlan, 'basedOn' | 'edited'>;
  lastAutoPlannedBasedOn: string | null;
}

/** Pure decision guard for auto-starting planning on entering the Plan step (StrictMode-safe). */
export function evaluateAutoPlan(input: AutoPlanDecisionInput): 'skip' | 'confirm' | 'start' {
  if (input.step !== 'plan') return 'skip';
  if (!input.hydrated || !input.aiHydrated) return 'skip';
  if (input.planning || input.inFlight || input.hasPlanError || input.replanConfirmOpen) {
    return 'skip';
  }
  if (!input.hasAnalysis || !input.hasTiming || !input.expectedBasedOn) return 'skip';
  if (input.existingPlan && input.existingPlan.basedOn === input.expectedBasedOn) {
    return 'skip';
  }
  if (input.lastAutoPlannedBasedOn === input.expectedBasedOn) {
    return 'skip';
  }
  if (input.existingPlan && input.existingPlan.edited) {
    return 'confirm';
  }
  if (!input.aiReady) return 'skip';
  return 'start';
}
