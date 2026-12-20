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
import { assembleSpec } from './assemble.ts';
import { basicDirect } from './basic.ts';
import { buildSceneCast } from './cast.ts';
import { buildDirectorMessages } from './prompt.ts';
import { parseDirectorOutput } from './schema.ts';
import { buildSkeleton } from './skeleton.ts';
import { buildTimeline, type TimelineResult, type TimelineScene } from './timeline.ts';

export const PLAN_MAX_TOKENS = 6_000;
const MAX_REPAIR_ROUNDS = 2;

const TRANSPORT_ERROR_KINDS = new Set<LlmErrorKind>([
  'timeout',
  'network',
  'auth',
  'credits',
  'rate',
  'cors',
  'server',
  'abort',
  'model',
]);

export function isTransportPlanError(err: unknown): err is LlmError {
  return err instanceof LlmError && TRANSPORT_ERROR_KINDS.has(err.kind);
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

/** Computes a deterministic signature of script hash, scene bounds/set/hour, and character looks/roles. */
export function computePlanBasedOn(
  analysis: Pick<ScriptAnalysis, 'scriptHash'>,
  scenes: ReadonlyArray<Pick<FilmScene, 'id' | 'start' | 'end' | 'setId' | 'hour' | 'characterIds' | 'extras'>>,
  characters: ReadonlyArray<Pick<FilmCharacter, 'id' | 'lookId' | 'role'>>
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
  return hashString(`${analysis.scriptHash}::${scSig}::${chSig}`);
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

/** True when script, timing, scene set/hour/bounds, or character looks/roles changed since plan creation. */
export function isPlanStale(plan: FilmPlan | undefined, draft: Pick<FilmDraft, 'analysis'>): boolean {
  if (!plan || !draft.analysis) return false;
  const expected = computePlanBasedOn(
    draft.analysis,
    draft.analysis.scenes,
    draft.analysis.characters
  );
  return plan.basedOn !== expected;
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

function buildBasicScenePlan(params: {
  timelineScene: TimelineScene;
  skeleton: ReturnType<typeof buildSkeleton>['shots'];
  words: ReturnType<typeof buildSkeleton>['words'];
  cast: ReturnType<typeof buildSceneCast>['cast'];
  language: Lang;
  planHash: string;
  note?: string;
  issues?: string[];
  model?: string;
  providerId?: string;
}): ScenePlan {
  const { timelineScene, skeleton, words, cast, language, planHash, note, issues, model, providerId } =
    params;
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
  };
}

function sentencesForTimelineScene(timing: TimingResult, scene: TimelineScene) {
  const idSet = new Set(scene.sentenceIds);
  const picked = timing.sentences.filter((s) => idSet.has(s.id));
  if (picked.length > 0) return picked;
  return timing.sentences;
}

/** Rebuilds a single scene using the offline deterministic basic director. */
export function rebuildBasicScene(
  input: Omit<PlanSceneInput, 'client' | 'model' | 'providerId' | 'onProgress' | 'signal'>
): ScenePlan {
  const { timelineScene, sceneIndex, allScenes, analysis, timing, characters, timeline, language, note } =
    input;
  const sents = sentencesForTimelineScene(timing, timelineScene);
  const { shots: skeleton, words } = buildSkeleton({
    sceneStart: timelineScene.start,
    sceneEnd: timelineScene.end,
    sentences: sents,
    tags: analysis.sentenceTags,
    characters,
    offsetSec: timeline.offsetSec,
  });
  const { cast } = buildSceneCast(timelineScene.source, characters, allScenes, sceneIndex);
  const planHash = computeScenePlanHash(timelineScene.source, characters, analysis.scriptHash);

  return buildBasicScenePlan({
    timelineScene,
    skeleton,
    words,
    cast,
    language,
    planHash,
    note,
  });
}

/**
 * Plans one scene with the LLM director:
 * - streams via client.chat({ stream: true, maxTokens: 6000 })
 * - transport errors throw immediately (no repair loop)
 * - JSON/schema/validation/compile failures get up to 2 repair rounds, then fall back to basicDirect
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

  const sents = sentencesForTimelineScene(timing, timelineScene);
  const { shots: skeleton, words } = buildSkeleton({
    sceneStart: timelineScene.start,
    sceneEnd: timelineScene.end,
    sentences: sents,
    tags: analysis.sentenceTags,
    characters,
    offsetSec: timeline.offsetSec,
  });
  const { cast } = buildSceneCast(timelineScene.source, characters, allScenes, sceneIndex);
  const planHash = computeScenePlanHash(timelineScene.source, characters, analysis.scriptHash);

  if (!client || !model) {
    return buildBasicScenePlan({
      timelineScene,
      skeleton,
      words,
      cast,
      language,
      planHash,
      note,
    });
  }

  const cleanNote = note?.trim().slice(0, FILM_PLAN_LIMITS.maxNoteChars);
  let repair: { previousRaw: string; issues: string[] } | undefined;
  let lastReason = 'AI plan had problems — used a basic camera plan.';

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
        maxTokens: PLAN_MAX_TOKENS,
        temperature: attempt === 0 ? 0.3 : 0,
        signal,
        onProgress,
      });
      rawContent = res.content;
    } catch (err) {
      // Transport errors MUST throw unchanged without entering repair loop
      if (isTransportPlanError(err)) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/abort/i.test(msg)) {
        throw new LlmError('abort', 'Planning canceled.');
      }
      throw err;
    }

    const parsed = parseDirectorOutput(rawContent);
    if (!parsed.ok) {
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
      const msgs = errors.slice(0, 8).map((e) => `${e.path}: ${e.message}`);
      lastReason = msgs[0];
      repair = { previousRaw: rawContent, issues: msgs };
      continue;
    }

    try {
      compileSpec(assembled.spec, { voice: { words } });
    } catch (err) {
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
    };
  }

  return buildBasicScenePlan({
    timelineScene,
    skeleton,
    words,
    cast,
    language,
    planHash,
    note: cleanNote,
    model,
    providerId: providerId ?? client.providerId,
    issues: [`AI plan had problems — used a basic camera plan (${lastReason.slice(0, 120)}).`],
  });
}

export async function replanScene(input: PlanSceneInput): Promise<ScenePlan> {
  return planScene(input);
}

export function createInitialPlan(draft: FilmDraft): FilmPlan | null {
  if (!draft.analysis || !draft.timing) return null;
  const timeline = buildTimeline(draft.timing, draft.analysis, draft.analysis.scenes, {
    speechStart: draft.voiceAnalysis?.speechStart,
    speechEnd: draft.voiceAnalysis?.speechEnd,
    voiceDurationSec: draft.voiceAnalysis?.durationSec ?? draft.voice?.durationSec,
  });

  const scenes: ScenePlan[] = timeline.scenes.map((ts, idx) => {
    const sents = sentencesForTimelineScene(draft.timing!, ts);
    const { shots: skeleton, words } = buildSkeleton({
      sceneStart: ts.start,
      sceneEnd: ts.end,
      sentences: sents,
      tags: draft.analysis!.sentenceTags,
      characters: draft.analysis!.characters,
      offsetSec: timeline.offsetSec,
    });
    const { cast } = buildSceneCast(
      ts.source,
      draft.analysis!.characters,
      draft.analysis!.scenes,
      idx
    );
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
      planHash: computeScenePlanHash(ts.source, draft.analysis!.characters, draft.analysis!.scriptHash),
    };
  });

  return {
    version: 1,
    createdAt: Date.now(),
    timeline: { offsetSec: timeline.offsetSec, totalSec: timeline.totalSec },
    scenes,
    basedOn: computePlanBasedOn(draft.analysis, draft.analysis.scenes, draft.analysis.characters),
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
 * - Keeps already-'ready' scenes from existingPlan when their hash still matches (unless basicOnly).
 * - On a 'rate' error, drops concurrency to 1 and retries that scene once after retryAfter (capped 20 s).
 * - Emits partial progress after each scene finishes so work survives cancellation or errors.
 * - Any transport error stops scheduling new scenes and throws upward cleanly.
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

  const basedOn = computePlanBasedOn(analysis, analysis.scenes, analysis.characters);
  const existingById = new Map((existingPlan?.scenes ?? []).map((s) => [s.sceneId, s]));

  // Prepare result slots, preserving already-ready matching scenes
  const results: ScenePlan[] = timeline.scenes.map((ts, idx) => {
    const hash = computeScenePlanHash(ts.source, analysis.characters, analysis.scriptHash);
    const prev = existingById.get(ts.sceneId);
    if (!basicOnly && prev && prev.status === 'ready' && prev.planHash === hash && prev.spec) {
      return prev;
    }
    const sents = sentencesForTimelineScene(timing, ts);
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
      planHash: hash,
    };
  });

  const makeSnapshot = (): FilmPlan => ({
    version: 1,
    createdAt: existingPlan?.createdAt ?? Date.now(),
    timeline: { offsetSec: timeline.offsetSec, totalSec: timeline.totalSec },
    scenes: results.map((r) => ({ ...r })),
    basedOn,
    edited: !basicOnly && results.some((r) => r.edited),
  });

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
