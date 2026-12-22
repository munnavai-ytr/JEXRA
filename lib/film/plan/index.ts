// Orchestrates scene planning: LLM director (streamed, <=2 repair rounds, basic fallback) + concurrency pool.
import type { ChatClient, ChatProgress } from '../../ai/types.ts';
import { LlmError, type LlmErrorKind } from '../../shortkit/llm/openrouter.ts';
import { compileSpec } from '../../shortkit/spec/compile.ts';
import { validateSpec } from '../../shortkit/spec/validate.ts';
import {
  FILM_PLAN_LIMITS,
  type FilmCharacter,
  type FilmDraft,
  type FilmPlan,
  type FilmScene,
  type Lang,
  type ScenePlan,
  type ScriptAnalysis,
  type TimingResult,
} from '../types.ts';
import { collectPlanWorldSnapshots } from '../worlds/ensureWorlds.ts';
import { assembleSpec } from './assemble.ts';
import { basicDirect } from './basic.ts';
import { buildSceneCast } from './cast.ts';
import { buildDirectorMessages } from './prompt.ts';
import { parseDirectorOutput } from './schema.ts';
import {
  computeDraftPlanBasedOn,
  computePlanBasedOn,
  computeScenePlanHash,
  computeSourceSceneHash,
  computeTimelineWindow,
  evaluateAutoPlan,
  isPlanStale,
  type AutoPlanDecisionInput,
} from './signature.ts';
import { buildSkeleton } from './skeleton.ts';
import { buildTimeline, type TimelineResult, type TimelineScene } from './timeline.ts';

export {
  computeDraftPlanBasedOn,
  computePlanBasedOn,
  computeScenePlanHash,
  computeSourceSceneHash,
  computeTimelineWindow,
  evaluateAutoPlan,
  isPlanStale,
  type AutoPlanDecisionInput,
};

export const PLAN_MAX_TOKENS = 6_000;
const TRUNCATED_TOKEN_STEPS = [6_000, 9_000, 12_000] as const;
const MAX_REPAIR_ROUNDS = 2;

const FATAL_ERROR_KINDS = new Set<LlmErrorKind>([
  'auth',
  'credits',
  'rate',
  'timeout',
  'network',
  'cors',
  'server',
  'abort',
]);

/** Fatal transport/account errors fail fast without entering repair loops. */
export function isTransportPlanError(err: unknown): err is LlmError {
  if (!(err instanceof LlmError)) return false;
  if (FATAL_ERROR_KINDS.has(err.kind)) return true;
  // Real HTTP model-unavailable errors are fatal; statusless 'model' means empty model output (repairable).
  if (err.kind === 'model' && err.status !== undefined) return true;
  return false;
}

/** Repairable output errors (truncated, parse, empty-content model error) retry & fall back to basic. */
export function isRepairablePlanError(err: unknown): err is LlmError {
  if (!(err instanceof LlmError)) return false;
  if (err.kind === 'truncated' || err.kind === 'parse') return true;
  if (err.kind === 'model' && err.status === undefined) return true;
  return false;
}

/** Merges a single completed ScenePlan into the current plan, preserving edited scenes when requested. */
export function mergeScenePlanInto(
  currentPlan: FilmPlan,
  incomingScene: ScenePlan,
  opts?: { preserveEdited?: boolean }
): FilmPlan {
  const preserveEdited = opts?.preserveEdited ?? true;
  const exists = currentPlan.scenes.some((s) => s.sceneId === incomingScene.sceneId);
  if (!exists) return currentPlan;
  const nextScenes = currentPlan.scenes.map((sc) => {
    if (sc.sceneId !== incomingScene.sceneId) return sc;
    if (preserveEdited && sc.edited) return sc;
    return incomingScene;
  });
  const usedSetIds = nextScenes
    .map((sc) => sc.spec?.setId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  const worlds = collectPlanWorldSnapshots(usedSetIds, currentPlan.worlds);
  return {
    ...currentPlan,
    scenes: nextScenes,
    ...(worlds.length > 0 ? { worlds } : {}),
    edited: nextScenes.some((s) => s.edited),
  };
}

export function mapPlanErrorMessage(err: unknown): string {
  if (err instanceof LlmError) {
    switch (err.kind) {
      case 'auth':
        return 'Your API key was rejected. Check or replace your key, then try again.';
      case 'credits':
        return 'This API key has no credits or quota left. Top up or switch keys.';
      case 'rate':
        return 'Too many requests right now. Wait a moment and try again.';
      case 'timeout':
        return 'This model took too long to respond. Try again or pick a faster model.';
      case 'cors':
        return 'This provider blocked direct browser access. Switch to OpenRouter, Gemini, or Groq.';
      case 'network':
        return 'Could not reach the AI provider. Check your connection or use a basic camera plan.';
      case 'model':
        return 'This model is unavailable for your key. Choose another model and try again.';
      case 'server':
        return 'The AI provider had a temporary server issue. Try again shortly.';
      case 'abort':
        return 'Planning canceled.';
      default:
        return 'Could not finish planning. Try again or use a basic camera plan.';
    }
  }
  return 'Could not finish planning. Try again or use a basic camera plan.';
}

export interface PlanSceneInput {
  client?: Pick<ChatClient, 'chat'> & { providerId?: string };
  model?: string;
  providerId?: string;
  timelineScene: TimelineScene;
  sceneIndex: number;
  allScenes: FilmScene[];
  analysis: ScriptAnalysis;
  timing: TimingResult;
  characters: FilmCharacter[];
  timeline: TimelineResult;
  language: Lang;
  note?: string;
  signal?: AbortSignal;
  onProgress?: (p: ChatProgress) => void;
}

function makeErrorScenePlan(params: {
  timelineScene: TimelineScene;
  planHash: string;
  sourceHash: string;
  sourceSceneIds: string[];
  issue: string;
  skeleton?: ReturnType<typeof buildSkeleton>['shots'];
  words?: ReturnType<typeof buildSkeleton>['words'];
  cast?: ReturnType<typeof buildSceneCast>['cast'];
  note?: string;
}): ScenePlan {
  return {
    sceneId: params.timelineScene.sceneId,
    start: params.timelineScene.start,
    end: params.timelineScene.end,
    seconds: params.timelineScene.seconds,
    status: 'error',
    directedBy: 'basic',
    ...(params.note ? { note: params.note.slice(0, FILM_PLAN_LIMITS.maxNoteChars) } : {}),
    skeleton: params.skeleton ?? [],
    cast: params.cast ?? [],
    words: params.words ?? [],
    warnings: 0,
    issues: [params.issue],
    edited: false,
    planHash: params.planHash,
    sourceHash: params.sourceHash,
    sourceSceneIds: params.sourceSceneIds,
  };
}

function buildBasicScenePlan(params: {
  timelineScene: TimelineScene;
  skeleton: ReturnType<typeof buildSkeleton>['shots'];
  words: ReturnType<typeof buildSkeleton>['words'];
  cast: ReturnType<typeof buildSceneCast>['cast'];
  language: Lang;
  planHash: string;
  sourceHash: string;
  sourceSceneIds: string[];
  note?: string;
  issues?: string[];
  model?: string;
  providerId?: string;
}): ScenePlan {
  const {
    timelineScene,
    skeleton,
    words,
    cast,
    language,
    planHash,
    sourceHash,
    sourceSceneIds,
    note,
    issues,
    model,
    providerId,
  } = params;
  const spec = basicDirect({
    sceneId: timelineScene.sceneId,
    title: timelineScene.source.title,
    skeleton,
    cast,
    setId: timelineScene.source.setId,
    hour: timelineScene.source.hour,
    language,
    seconds: timelineScene.seconds,
  });

  const valIssues = validateSpec(spec, { voiceSynced: true });
  const errors = valIssues.filter((i) => i.severity === 'error');
  const warnings = valIssues.filter((i) => i.severity === 'warning').length;

  let compileOk = errors.length === 0;
  let finalIssues = issues ? [...issues] : [];
  if (compileOk) {
    try {
      compileSpec(spec, { voice: { words } });
    } catch (err) {
      compileOk = false;
      finalIssues = [
        ...finalIssues,
        err instanceof Error ? err.message : 'Basic camera plan failed to compile.',
      ];
    }
  } else {
    finalIssues = [...finalIssues, errors[0].message];
  }

  return {
    sceneId: timelineScene.sceneId,
    start: timelineScene.start,
    end: timelineScene.end,
    seconds: timelineScene.seconds,
    status: compileOk ? 'basic' : 'error',
    directedBy: 'basic',
    ...(model ? { model } : {}),
    ...(providerId ? { providerId } : {}),
    ...(note ? { note: note.slice(0, FILM_PLAN_LIMITS.maxNoteChars) } : {}),
    skeleton,
    cast,
    ...(compileOk ? { spec } : {}),
    words,
    warnings,
    ...(finalIssues.length > 0 ? { issues: finalIssues } : {}),
    edited: false,
    planHash,
    sourceHash,
    sourceSceneIds,
  };
}

/** Returns ONLY matching sentences for this scene; returns [] if none match (never leaks all sentences). */
export function sentencesForTimelineScene(timing: TimingResult, scene: TimelineScene) {
  const idSet = new Set(scene.sentenceIds);
  if (idSet.size === 0) return [];
  return timing.sentences.filter((s) => idSet.has(s.id));
}

function sceneHashesForTimeline(
  timelineScene: TimelineScene,
  analysis: ScriptAnalysis,
  characters: FilmCharacter[]
) {
  const planHash = computeScenePlanHash(timelineScene.source, characters, analysis.scriptHash);
  const sourceSceneIds =
    timelineScene.sourceSceneIds.length > 0
      ? timelineScene.sourceSceneIds
      : [timelineScene.sceneId];
  const sourceHash = computeSourceSceneHash(sourceSceneIds, {
    scriptHash: analysis.scriptHash,
    scenes: analysis.scenes,
    characters,
  });
  return { planHash, sourceHash, sourceSceneIds };
}

/** Rebuilds a single scene using the offline deterministic basic director. */
export function rebuildBasicScene(
  input: Omit<PlanSceneInput, 'client' | 'model' | 'providerId' | 'onProgress' | 'signal'>
): ScenePlan {
  const { timelineScene, sceneIndex, allScenes, analysis, timing, characters, timeline, language, note } =
    input;
  const { planHash, sourceHash, sourceSceneIds } = sceneHashesForTimeline(
    timelineScene,
    analysis,
    characters
  );

  if (timelineScene.seconds > FILM_PLAN_LIMITS.maxSceneSec) {
    return makeErrorScenePlan({
      timelineScene,
      planHash,
      sourceHash,
      sourceSceneIds,
      note,
      issue: 'Scene too long — split your script',
    });
  }

  const sents = sentencesForTimelineScene(timing, timelineScene);
  if (sents.length === 0) {
    return makeErrorScenePlan({
      timelineScene,
      planHash,
      sourceHash,
      sourceSceneIds,
      note,
      issue: 'No script lines matched this scene — update your script or scenes.',
    });
  }

  const { shots: skeleton, words } = buildSkeleton({
    sceneStart: timelineScene.start,
    sceneEnd: timelineScene.end,
    sentences: sents,
    tags: analysis.sentenceTags,
    characters,
    offsetSec: timeline.offsetSec,
  });
  const { cast } = buildSceneCast(timelineScene.source, characters, allScenes, sceneIndex);

  return buildBasicScenePlan({
    timelineScene,
    skeleton,
    words,
    cast,
    language,
    planHash,
    sourceHash,
    sourceSceneIds,
    note,
  });
}

/**
 * Plans one scene with the LLM director:
 * - streams via client.chat({ stream: true, allowTruncated: false, maxTokens: 6000 -> 9000 -> 12000 on truncation })
 * - fatal transport errors (auth, credits, rate, timeout, network, cors, server, abort, model w/ HTTP status) throw immediately
 * - truncated, parse, empty-content model errors, and schema/validation/compile failures get up to 2 repair rounds, then fall back to basicDirect
 */
export async function planScene(input: PlanSceneInput): Promise<ScenePlan> {
  const {
    client,
    model,
    providerId,
    timelineScene,
    sceneIndex,
    allScenes,
    analysis,
    timing,
    characters,
    timeline,
    language,
    note,
    signal,
    onProgress,
  } = input;

  if (signal?.aborted) {
    throw new LlmError('abort', 'Planning canceled.');
  }

  const { planHash, sourceHash, sourceSceneIds } = sceneHashesForTimeline(
    timelineScene,
    analysis,
    characters
  );

  if (timelineScene.seconds > FILM_PLAN_LIMITS.maxSceneSec) {
    return makeErrorScenePlan({
      timelineScene,
      planHash,
      sourceHash,
      sourceSceneIds,
      note,
      issue: 'Scene too long — split your script',
    });
  }

  const sents = sentencesForTimelineScene(timing, timelineScene);
  if (sents.length === 0) {
    return makeErrorScenePlan({
      timelineScene,
      planHash,
      sourceHash,
      sourceSceneIds,
      note,
      issue: 'No script lines matched this scene — update your script or scenes.',
    });
  }

  const { shots: skeleton, words } = buildSkeleton({
    sceneStart: timelineScene.start,
    sceneEnd: timelineScene.end,
    sentences: sents,
    tags: analysis.sentenceTags,
    characters,
    offsetSec: timeline.offsetSec,
  });
  const { cast } = buildSceneCast(timelineScene.source, characters, allScenes, sceneIndex);

  if (!client || !model) {
    return buildBasicScenePlan({
      timelineScene,
      skeleton,
      words,
      cast,
      language,
      planHash,
      sourceHash,
      sourceSceneIds,
      note,
    });
  }

  const cleanNote = note?.trim().slice(0, FILM_PLAN_LIMITS.maxNoteChars);
  let repair: { previousRaw: string; issues: string[] } | undefined;
  let lastReason = 'AI plan had problems — used a basic camera plan.';
  let lastErrorKind: LlmErrorKind | null = null;
  let maxTokens: number = PLAN_MAX_TOKENS;

  for (let attempt = 0; attempt <= MAX_REPAIR_ROUNDS; attempt += 1) {
    if (signal?.aborted) {
      throw new LlmError('abort', 'Planning canceled.');
    }

    const messages = buildDirectorMessages({
      scene: timelineScene.source,
      skeleton,
      cast,
      characters,
      setId: timelineScene.source.setId,
      hour: timelineScene.source.hour,
      language,
      isFirstSceneOfVideo: sceneIndex === 0,
      note: cleanNote,
      repair,
    });

    let rawContent = '';
    try {
      const res = await client.chat({
        model,
        messages,
        stream: true,
        allowTruncated: false,
        maxTokens,
        temperature: attempt === 0 ? 0.3 : 0,
        signal,
        onProgress,
      });
      rawContent = res.content;
    } catch (err) {
      // Fatal transport errors MUST throw unchanged without entering repair loop
      if (isTransportPlanError(err)) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/abort/i.test(msg)) {
        throw new LlmError('abort', 'Planning canceled.');
      }
      if (isRepairablePlanError(err)) {
        lastErrorKind = err.kind;
        if (err.kind === 'truncated') {
          const nextStep = TRUNCATED_TOKEN_STEPS[Math.min(attempt + 1, TRUNCATED_TOKEN_STEPS.length - 1)];
          maxTokens = Math.max(maxTokens, nextStep);
          lastReason = 'The AI plan was cut short';
          repair = {
            previousRaw: '',
            issues: ['Previous response was cut short. Return ONLY a compact JSON object with no extra commentary.'],
          };
        } else {
          lastReason = err.kind === 'model' ? 'The AI returned an empty response' : err.message;
          repair = {
            previousRaw: '',
            issues: ['Previous response was empty or malformed. Return ONLY the valid JSON object.'],
          };
        }
        continue;
      }
      throw err;
    }

    const parsed = parseDirectorOutput(rawContent);
    if (!parsed.ok) {
      lastErrorKind = 'parse';
      lastReason = parsed.error;
      repair = { previousRaw: rawContent, issues: [parsed.error] };
      continue;
    }

    const assembled = assembleSpec({
      sceneId: timelineScene.sceneId,
      title: timelineScene.source.title,
      seconds: timelineScene.seconds,
      skeleton,
      cast,
      director: parsed.data,
      setId: timelineScene.source.setId,
      hour: timelineScene.source.hour,
      language,
    });

    const valIssues = validateSpec(assembled.spec, { voiceSynced: true });
    const errors = valIssues.filter((i) => i.severity === 'error');
    const warnings = valIssues.filter((i) => i.severity === 'warning').length;

    if (errors.length > 0) {
      lastErrorKind = null;
      const msgs = errors.slice(0, 8).map((e) => `${e.path}: ${e.message}`);
      lastReason = msgs[0];
      repair = { previousRaw: rawContent, issues: msgs };
      continue;
    }

    try {
      compileSpec(assembled.spec, { voice: { words } });
    } catch (err) {
      lastErrorKind = null;
      const msg = err instanceof Error ? err.message : 'Compiled camera check failed.';
      lastReason = msg;
      repair = { previousRaw: rawContent, issues: [msg] };
      continue;
    }

    return {
      sceneId: timelineScene.sceneId,
      start: timelineScene.start,
      end: timelineScene.end,
      seconds: timelineScene.seconds,
      status: 'ready',
      directedBy: 'llm',
      model,
      providerId: providerId ?? client.providerId,
      ...(cleanNote ? { note: cleanNote } : {}),
      skeleton,
      cast,
      spec: assembled.spec,
      words,
      warnings,
      ...(assembled.fixed.length > 0 ? { issues: assembled.fixed.slice(0, 6) } : {}),
      edited: false,
      planHash,
      sourceHash,
      sourceSceneIds,
    };
  }

  const fallbackIssue =
    lastErrorKind === 'truncated'
      ? 'The AI plan was cut short — used a basic camera plan'
      : `AI plan had problems — used a basic camera plan (${lastReason.slice(0, 120)}).`;

  return buildBasicScenePlan({
    timelineScene,
    skeleton,
    words,
    cast,
    language,
    planHash,
    sourceHash,
    sourceSceneIds,
    note: cleanNote,
    model,
    providerId: providerId ?? client.providerId,
    issues: [fallbackIssue],
  });
}

export async function replanScene(input: PlanSceneInput): Promise<ScenePlan> {
  return planScene(input);
}

export function createInitialPlan(draft: FilmDraft): FilmPlan | null {
  if (!draft.analysis || !draft.timing) return null;
  const analysis = draft.analysis;
  const timing = draft.timing;
  const timeline = buildTimeline(timing, analysis, analysis.scenes, {
    speechStart: draft.voiceAnalysis?.speechStart,
    speechEnd: draft.voiceAnalysis?.speechEnd,
    voiceDurationSec: draft.voiceAnalysis?.durationSec ?? draft.voice?.durationSec,
  });

  const scenes: ScenePlan[] = timeline.scenes.map((ts, idx) => {
    const { planHash, sourceHash, sourceSceneIds } = sceneHashesForTimeline(
      ts,
      analysis,
      analysis.characters
    );
    if (ts.seconds > FILM_PLAN_LIMITS.maxSceneSec) {
      return makeErrorScenePlan({
        timelineScene: ts,
        planHash,
        sourceHash,
        sourceSceneIds,
        issue: 'Scene too long — split your script',
      });
    }
    const sents = sentencesForTimelineScene(timing, ts);
    if (sents.length === 0) {
      return makeErrorScenePlan({
        timelineScene: ts,
        planHash,
        sourceHash,
        sourceSceneIds,
        issue: 'No script lines matched this scene — update your script or scenes.',
      });
    }
    const { shots: skeleton, words } = buildSkeleton({
      sceneStart: ts.start,
      sceneEnd: ts.end,
      sentences: sents,
      tags: analysis.sentenceTags,
      characters: analysis.characters,
      offsetSec: timeline.offsetSec,
    });
    const { cast } = buildSceneCast(ts.source, analysis.characters, analysis.scenes, idx);
    return {
      sceneId: ts.sceneId,
      start: ts.start,
      end: ts.end,
      seconds: ts.seconds,
      status: 'pending',
      directedBy: 'basic',
      skeleton,
      cast,
      words,
      warnings: 0,
      edited: false,
      planHash,
      sourceHash,
      sourceSceneIds,
    };
  });

  const worlds = collectPlanWorldSnapshots(
    timeline.scenes.map((ts) => ts.source.setId),
    draft.plan?.worlds
  );
  return {
    version: 1,
    createdAt: Date.now(),
    timeline: { offsetSec: timeline.offsetSec, totalSec: timeline.totalSec },
    scenes,
    ...(worlds.length > 0 ? { worlds } : {}),
    basedOn: computePlanBasedOn(analysis, analysis.scenes, analysis.characters, timing, {
      offsetSec: timeline.offsetSec,
      totalSec: timeline.totalSec,
    }),
    edited: false,
  };
}

export interface PlanAllInput {
  draft: FilmDraft;
  client?: Pick<ChatClient, 'chat'> & { providerId?: string };
  model?: string;
  providerId?: string;
  existingPlan?: FilmPlan;
  basicOnly?: boolean;
  concurrency?: number;
  signal?: AbortSignal;
  sleepMs?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onSceneStart?: (sceneId: string, idx: number) => void;
  onSceneDone?: (scenePlan: ScenePlan, idx: number, partialPlan: FilmPlan) => void;
  onProgress?: (sceneId: string, p: ChatProgress) => void;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LlmError('abort', 'Planning canceled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmError('abort', 'Planning canceled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Plans all scenes in a FilmDraft using a small pool (default concurrency = 2).
 * - Keeps already-'ready' scenes (and edited 'basic' scenes) from existingPlan when their hash still matches (unless basicOnly).
 * - On a 'rate' error, drops concurrency to 1 and retries that scene once after retryAfter (capped 20 s).
 * - Emits partial progress after each scene finishes so work survives cancellation or errors.
 * - Any fatal transport error stops scheduling new scenes and throws upward cleanly.
 */
export async function planAll(input: PlanAllInput): Promise<FilmPlan> {
  const {
    draft,
    client,
    model,
    providerId,
    existingPlan,
    basicOnly = false,
    signal,
    onSceneStart,
    onSceneDone,
    onProgress,
  } = input;
  const sleep = input.sleepMs ?? defaultSleep;

  if (!draft.analysis || !draft.timing) {
    throw new Error('Cannot plan without script analysis and timing.');
  }

  const analysis = draft.analysis;
  const timing = draft.timing;
  const timeline = buildTimeline(timing, analysis, analysis.scenes, {
    speechStart: draft.voiceAnalysis?.speechStart,
    speechEnd: draft.voiceAnalysis?.speechEnd,
    voiceDurationSec: draft.voiceAnalysis?.durationSec ?? draft.voice?.durationSec,
  });

  const basedOn = computePlanBasedOn(analysis, analysis.scenes, analysis.characters, timing, {
    offsetSec: timeline.offsetSec,
    totalSec: timeline.totalSec,
  });
  const existingById = new Map((existingPlan?.scenes ?? []).map((s) => [s.sceneId, s]));

  // Prepare result slots, preserving already-ready scenes and user-edited basic scenes
  const results: ScenePlan[] = timeline.scenes.map((ts, idx) => {
    const { planHash, sourceHash, sourceSceneIds } = sceneHashesForTimeline(
      ts,
      analysis,
      analysis.characters
    );
    const prev = existingById.get(ts.sceneId);
    const canPreserve =
      !basicOnly &&
      prev &&
      prev.spec &&
      prev.planHash === planHash &&
      (prev.status === 'ready' || (prev.status === 'basic' && prev.edited));
    if (canPreserve) {
      return {
        ...prev,
        sourceHash: prev.sourceHash ?? sourceHash,
        sourceSceneIds: prev.sourceSceneIds ?? sourceSceneIds,
      };
    }

    if (ts.seconds > FILM_PLAN_LIMITS.maxSceneSec) {
      return makeErrorScenePlan({
        timelineScene: ts,
        planHash,
        sourceHash,
        sourceSceneIds,
        issue: 'Scene too long — split your script',
      });
    }

    const sents = sentencesForTimelineScene(timing, ts);
    if (sents.length === 0) {
      return makeErrorScenePlan({
        timelineScene: ts,
        planHash,
        sourceHash,
        sourceSceneIds,
        issue: 'No script lines matched this scene — update your script or scenes.',
      });
    }

    const { shots: skeleton, words } = buildSkeleton({
      sceneStart: ts.start,
      sceneEnd: ts.end,
      sentences: sents,
      tags: analysis.sentenceTags,
      characters: analysis.characters,
      offsetSec: timeline.offsetSec,
    });
    const { cast } = buildSceneCast(ts.source, analysis.characters, analysis.scenes, idx);
    return {
      sceneId: ts.sceneId,
      start: ts.start,
      end: ts.end,
      seconds: ts.seconds,
      status: 'pending',
      directedBy: 'basic',
      skeleton,
      cast,
      words,
      warnings: 0,
      edited: false,
      planHash,
      sourceHash,
      sourceSceneIds,
    };
  });

  const makeSnapshot = (): FilmPlan => {
    const usedIds = timeline.scenes.map((ts) => ts.source.setId);
    for (const r of results) {
      if (r.spec?.setId) usedIds.push(r.spec.setId);
    }
    const worlds = collectPlanWorldSnapshots(usedIds, existingPlan?.worlds);
    return {
      version: 1,
      createdAt: existingPlan?.createdAt ?? Date.now(),
      timeline: { offsetSec: timeline.offsetSec, totalSec: timeline.totalSec },
      scenes: results.map((r) => ({ ...r })),
      ...(worlds.length > 0 ? { worlds } : {}),
      basedOn,
      edited: !basicOnly && results.some((r) => r.edited),
    };
  };

  const pendingIndices = results
    .map((r, i) => (r.status === 'pending' ? i : -1))
    .filter((i) => i >= 0);

  if (basicOnly || !client || !model) {
    for (const idx of pendingIndices) {
      const ts = timeline.scenes[idx];
      onSceneStart?.(ts.sceneId, idx);
      const sp = rebuildBasicScene({
        timelineScene: ts,
        sceneIndex: idx,
        allScenes: analysis.scenes,
        analysis,
        timing,
        characters: analysis.characters,
        timeline,
        language: draft.language,
      });
      results[idx] = sp;
      onSceneDone?.(sp, idx, makeSnapshot());
    }
    return makeSnapshot();
  }

  let activeLimit = Math.max(1, Math.min(2, input.concurrency ?? 2));
  let queuePos = 0;
  let fatalError: unknown = null;
  const rateRetried = new Set<number>();

  async function runOne(idx: number): Promise<void> {
    const ts = timeline.scenes[idx];
    onSceneStart?.(ts.sceneId, idx);
    try {
      const sp = await planScene({
        client,
        model,
        providerId,
        timelineScene: ts,
        sceneIndex: idx,
        allScenes: analysis.scenes,
        analysis,
        timing,
        characters: analysis.characters,
        timeline,
        language: draft.language,
        signal,
        onProgress: (p) => onProgress?.(ts.sceneId, p),
      });
      results[idx] = sp;
      onSceneDone?.(sp, idx, makeSnapshot());
    } catch (err) {
      if (err instanceof LlmError && err.kind === 'rate' && !rateRetried.has(idx) && !signal?.aborted) {
        rateRetried.add(idx);
        activeLimit = 1;
        const waitMs = Math.min(20_000, Math.max(1_000, (err.retryAfterSec ?? 5) * 1000));
        await sleep(waitMs, signal);
        const sp = await planScene({
          client,
          model,
          providerId,
          timelineScene: ts,
          sceneIndex: idx,
          allScenes: analysis.scenes,
          analysis,
          timing,
          characters: analysis.characters,
          timeline,
          language: draft.language,
          signal,
          onProgress: (p) => onProgress?.(ts.sceneId, p),
        });
        results[idx] = sp;
        onSceneDone?.(sp, idx, makeSnapshot());
        return;
      }
      throw err;
    }
  }

  await new Promise<void>((resolve, reject) => {
    let inFlight = 0;
    let settled = false;

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      if (err !== undefined) reject(err);
      else resolve();
    };

    const pump = () => {
      if (fatalError !== null) {
        if (inFlight === 0) finish(fatalError);
        return;
      }
      if (signal?.aborted) {
        if (inFlight === 0) finish(new LlmError('abort', 'Planning canceled.'));
        return;
      }
      while (inFlight < activeLimit && queuePos < pendingIndices.length) {
        const nextIdx = pendingIndices[queuePos];
        queuePos += 1;
        inFlight += 1;
        runOne(nextIdx)
          .then(() => {
            inFlight -= 1;
            pump();
          })
          .catch((err) => {
            inFlight -= 1;
            if (fatalError === null) fatalError = err;
            pump();
          });
      }
      if (inFlight === 0 && queuePos >= pendingIndices.length) {
        finish();
      }
    };

    pump();
  });

  return makeSnapshot();
}
