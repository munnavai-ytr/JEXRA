import { parsePlanJson } from '../plan/parse';
import type { Beat, PlanPacing, VideoPlan } from '../plan/types';
import {
  ENGINE_SPEC_VERSION,
  SPEC_BOUNDS,
  type Scene,
  type TransitionIn,
  type VideoSpec,
} from '../spec/types';
import { layoutScenes, skeletonFromPlan } from '../timeline/timeline';
import { hashString, roundNum } from '../util/rng';
import { summarizeIssues, validateSpec } from '../validate/validate';
import { estimateCaptionWords } from './captions';
import { fallbackScene } from './fallback';
import { lintDirectedScene } from './lint';
import {
  buildDirectorPrompts,
  buildDirectorRedoPrompts,
  buildDirectorRepairPrompts,
  MAX_CONTINUITY_NOTE_CHARS,
} from './prompts';
import type {
  DirectedScene,
  DirectorHost,
  DirectorLintIssue,
  DirectorOptions,
  DirectorResult,
  DirectorSceneReport,
  RedoSceneResult,
} from './types';

const DEFAULT_CHUNK_SIZE = 3;
const DEFAULT_TEMPERATURE = 0.6;
const DEFAULT_MAX_TOKENS = 6000;
const ALLOWED_SCENE_KEYS = new Set([
  'background',
  'camera',
  'nodes',
  'effects',
  'transitionIn',
]);

function makeAbortError(): Error {
  const err = new Error('Director aborted');
  err.name = 'AbortError';
  return err;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw makeAbortError();
  }
}

function isAbortLike(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function defaultSeedFromPlan(plan: VideoPlan): number {
  const key = `${plan.title}|${plan.beats.map((b) => `${b.id}:${b.seconds}`).join(',')}`;
  const h = hashString(key);
  return (h % 999_999) + 1;
}

function defaultTransitionFor(
  sceneIndex: number,
  pacing: PlanPacing,
  prevDur: number,
  curDur: number
): TransitionIn | undefined {
  if (sceneIndex <= 0) return undefined;

  let type: TransitionIn['type'];
  let baseDur = 0.45;
  let dir: TransitionIn['dir'] | undefined;

  if (pacing === 'slow') {
    type = 'fade';
    baseDur = 0.55;
  } else if (pacing === 'medium') {
    type = sceneIndex % 2 === 1 ? 'fade' : 'slide';
    baseDur = type === 'fade' ? 0.45 : 0.4;
    if (type === 'slide') dir = sceneIndex % 4 === 0 ? 'r' : 'l';
  } else {
    const cycle = sceneIndex % 3;
    if (cycle === 1) {
      type = 'slide';
      baseDur = 0.35;
      dir = sceneIndex % 2 === 1 ? 'l' : 'r';
    } else if (cycle === 2) {
      type = 'zoom';
      baseDur = 0.35;
    } else {
      type = 'cut';
      baseDur = 0;
    }
  }

  if (type === 'cut') {
    return { type: 'cut', dur: 0 };
  }

  const maxAllowed = Math.max(0, roundNum(0.3 * Math.min(prevDur, curDur), 2));
  const dur = Math.min(0.6, maxAllowed, Math.max(0.15, Math.min(0.6, baseDur)));
  const clampedDur = roundNum(Math.min(dur, maxAllowed), 2);
  if (clampedDur <= 0.05) {
    return { type: 'cut', dur: 0 };
  }
  return dir ? { type, dur: clampedDur, dir } : { type, dur: clampedDur };
}

function capTransitionDur(tr: TransitionIn | undefined, prevDur: number, curDur: number): TransitionIn | undefined {
  if (!tr) return undefined;
  if (tr.type === 'cut') return { type: 'cut', dur: 0 };
  const maxAllowed = Math.max(0, roundNum(0.3 * Math.min(prevDur, curDur), 2));
  if (maxAllowed <= 0.05) return { type: 'cut', dur: 0 };
  const dur = roundNum(Math.min(0.6, Math.max(0.05, tr.dur), maxAllowed), 2);
  return tr.dir ? { type: tr.type, dur, dir: tr.dir } : { type: tr.type, dur };
}

function extractRawSceneCandidates(
  parsed: unknown,
  expectedBeats: readonly Beat[]
): Map<string, { raw: Record<string, unknown>; notes?: string }> {
  const result = new Map<string, { raw: Record<string, unknown>; notes?: string }>();
  if (!parsed) return result;

  let list: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (isRecord(parsed) && Array.isArray(parsed.scenes)) {
    list = parsed.scenes;
  } else if (isRecord(parsed) && (parsed.nodes || parsed.camera)) {
    list = [parsed];
  }

  if (!list || list.length === 0) return result;

  const expectedIds = new Set(expectedBeats.map((b) => b.id));
  const unmatched: Array<{ raw: Record<string, unknown>; notes?: string }> = [];

  for (const item of list) {
    if (!isRecord(item)) continue;
    const rawNotes = typeof item.notes === 'string'
      ? item.notes.trim().slice(0, MAX_CONTINUITY_NOTE_CHARS)
      : undefined;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if (ALLOWED_SCENE_KEYS.has(k)) {
        clean[k] = v;
      }
    }

    const beatId = typeof item.beatId === 'string' ? item.beatId.trim() : '';
    if (beatId && expectedIds.has(beatId) && !result.has(beatId)) {
      result.set(beatId, { raw: clean, ...(rawNotes ? { notes: rawNotes } : {}) });
    } else {
      unmatched.push({ raw: clean, ...(rawNotes ? { notes: rawNotes } : {}) });
    }
  }

  // Fallback: match remaining unmatched objects by array order.
  let uIdx = 0;
  for (const b of expectedBeats) {
    if (!result.has(b.id) && uIdx < unmatched.length) {
      result.set(b.id, unmatched[uIdx]);
      uIdx += 1;
    }
  }

  return result;
}

function isNonTrivialFix(msg: string): boolean {
  const lower = msg.toLowerCase();
  if (lower.includes('aligned') && lower.includes('start')) return false;
  if (lower.includes('meta.durationsec')) return false;
  return true;
}

export function validateAndLintSingleScene(input: {
  rawScene: Record<string, unknown>;
  skeletonSpec: VideoSpec;
  sceneSlot: Scene;
  beat: Beat;
  registry: DirectorHost['registry'];
}): {
  ok: boolean;
  scene?: Scene;
  fixed: string[];
  warnings: string[];
  lintIssues: DirectorLintIssue[];
  lintErrors: DirectorLintIssue[];
  lintWarnings: DirectorLintIssue[];
} {
  const forcedDur = roundNum(
    Math.max(SPEC_BOUNDS.sceneDurMin, Math.min(SPEC_BOUNDS.sceneDurMax, input.beat.seconds)),
    2
  );

  const candidateScene: Record<string, unknown> = {
    ...input.rawScene,
    id: input.sceneSlot.id,
    beatId: input.beat.id,
    start: 0,
    dur: forcedDur,
  };

  const tempSpec: Record<string, unknown> = {
    v: ENGINE_SPEC_VERSION,
    meta: {
      ...input.skeletonSpec.meta,
      durationSec: Math.max(SPEC_BOUNDS.totalDurMin, forcedDur),
    },
    palette: input.skeletonSpec.palette,
    scenes: [candidateScene],
    captions: { mode: 'words', words: [] },
    audio: {},
  };

  const val = validateSpec(tempSpec, input.registry);
  if (!val.ok || !val.spec || val.spec.scenes.length === 0) {
    return {
      ok: false,
      fixed: val.fixed,
      warnings: summarizeIssues(val.issues),
      lintIssues: [],
      lintErrors: [{ code: 'NO_SUBJECT', severity: 'error', message: 'Scene failed schema validation.' }],
      lintWarnings: [],
    };
  }

  const scene = {
    ...val.spec.scenes[0],
    id: input.sceneSlot.id,
    beatId: input.beat.id,
    start: input.sceneSlot.start,
    dur: forcedDur,
  };

  const lintIssues = lintDirectedScene(val.spec, input.registry, 0);
  const lintErrors = lintIssues.filter((i) => i.severity === 'error');
  const lintWarnings = lintIssues.filter((i) => i.severity === 'warn');

  return {
    ok: true,
    scene,
    fixed: val.fixed.filter(isNonTrivialFix),
    warnings: summarizeIssues(val.issues),
    lintIssues,
    lintErrors,
    lintWarnings,
  };
}

function finalizeSpecFromScenes(input: {
  plan: VideoPlan;
  skeleton: VideoSpec;
  orderedScenes: Scene[];
  registry: DirectorHost['registry'];
}): {
  spec: VideoSpec;
  fixed: string[];
  warnings: string[];
  allLintWarnings: DirectorLintIssue[];
} {
  const withTransitions = input.orderedScenes.map((sc, i) => {
    const prevDur = i > 0 ? input.orderedScenes[i - 1].dur : sc.dur;
    const transitionIn = sc.transitionIn
      ? capTransitionDur(sc.transitionIn, prevDur, sc.dur)
      : defaultTransitionFor(i, input.plan.style.pacing, prevDur, sc.dur);

    const out: Scene = {
      ...sc,
      id: `s${i + 1}`,
      beatId: input.plan.beats[i]?.id ?? sc.beatId,
    };
    if (transitionIn) {
      out.transitionIn = transitionIn;
    } else {
      delete out.transitionIn;
    }
    return out;
  });

  const laidOut = layoutScenes(withTransitions);
  const captionWords = estimateCaptionWords(input.plan);

  const assembled: VideoSpec = {
    ...input.skeleton,
    meta: {
      ...input.skeleton.meta,
      durationSec: Math.max(SPEC_BOUNDS.totalDurMin, Math.min(SPEC_BOUNDS.totalDurMax, laidOut.totalDuration)),
    },
    scenes: laidOut.scenes,
    captions: {
      mode: 'words',
      words: captionWords,
    },
    audio: {},
  };

  const validated = validateSpec(assembled, input.registry);
  if (validated.ok && validated.spec) {
    const allLintWarnings: DirectorLintIssue[] = [];
    for (let i = 0; i < validated.spec.scenes.length; i += 1) {
      const issues = lintDirectedScene(validated.spec, input.registry, i);
      for (const issue of issues) {
        if (issue.severity === 'warn') allLintWarnings.push(issue);
      }
    }
    return {
      spec: validated.spec,
      fixed: validated.fixed,
      warnings: summarizeIssues(validated.issues),
      allLintWarnings,
    };
  }

  return {
    spec: assembled,
    fixed: validated.fixed,
    warnings: summarizeIssues(validated.issues),
    allLintWarnings: [],
  };
}

/**
 * Turns a confirmed VideoPlan into a validated, frame-ready VideoSpec using
 * chunked LLM calls with adaptive retry, composition linting, and deterministic fallback.
 */
export async function directVideo(
  plan: VideoPlan,
  host: DirectorHost,
  opts: DirectorOptions = {}
): Promise<DirectorResult> {
  assertNotAborted(host.signal);

  const seed = opts.seed ?? defaultSeedFromPlan(plan);
  const fps = opts.fps === 24 ? 24 : 30;
  const chunkSize = Math.max(1, Math.min(5, Math.trunc(opts.chunkSize ?? DEFAULT_CHUNK_SIZE)));
  const maxCalls = Math.max(1, Math.trunc(opts.maxCalls ?? plan.beats.length * 2 + 2));
  const temperature = opts.temperature ?? DEFAULT_TEMPERATURE;
  const maxTokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS;

  const skeleton = skeletonFromPlan(plan, { seed, fps });
  const beats = plan.beats.slice(0, skeleton.scenes.length);

  let callsUsed = 0;
  const directedScenes: Record<string, DirectedScene> = {};
  const sceneReports: DirectorSceneReport[] = new Array(beats.length);
  const orderedScenes: Scene[] = new Array(beats.length);
  const fallbackBeatIds: string[] = [];
  const continuityNotes: string[] = [];
  const aggregatedFixed: string[] = [];
  const aggregatedWarnings: string[] = [];

  const emit = (
    sceneIndex: number,
    beatId: string,
    stage: 'waiting' | 'designing' | 'repairing' | 'fallback' | 'done',
    retryNotice?: string
  ) => {
    host.onProgress?.({
      sceneIndex,
      beatId,
      stage,
      callsUsed,
      maxCalls,
      ...(retryNotice ? { retryNotice } : {}),
    });
  };

  const commitScene = (
    index: number,
    beat: Beat,
    scene: Scene,
    source: DirectorSceneReport['source'],
    reportData: {
      fixed: string[];
      warnings: string[];
      lintWarnings: DirectorLintIssue[];
      lintErrors: DirectorLintIssue[];
      notes?: string;
    }
  ) => {
    const cleanScene: Scene = {
      ...scene,
      id: skeleton.scenes[index].id,
      beatId: beat.id,
      start: skeleton.scenes[index].start,
      dur: skeleton.scenes[index].dur,
    };
    orderedScenes[index] = cleanScene;

    const directed: DirectedScene = {
      beatId: beat.id,
      scene: cleanScene,
      ...(reportData.notes ? { notes: reportData.notes } : {}),
    };
    directedScenes[beat.id] = directed;

    if (reportData.notes) {
      continuityNotes.push(`${beat.id}: ${reportData.notes}`);
    }
    if (source === 'fallback') {
      fallbackBeatIds.push(beat.id);
    }

    sceneReports[index] = {
      beatId: beat.id,
      sceneId: cleanScene.id,
      source,
      lintWarnings: reportData.lintWarnings,
      lintErrors: reportData.lintErrors,
      fixed: reportData.fixed,
      warnings: reportData.warnings,
      ...(reportData.notes ? { notes: reportData.notes } : {}),
    };

    for (const f of reportData.fixed) aggregatedFixed.push(`${beat.id}: ${f}`);
    for (const w of reportData.warnings) aggregatedWarnings.push(`${beat.id}: ${w}`);

    emit(index, beat.id, source === 'fallback' ? 'fallback' : 'done');
    opts.onSceneDone?.(directed, index);
  };

  const applyFallback = (index: number, beat: Beat, reason: string) => {
    const fb = fallbackScene(beat, index, plan, seed);
    const val = validateAndLintSingleScene({
      rawScene: fb as unknown as Record<string, unknown>,
      skeletonSpec: skeleton,
      sceneSlot: skeleton.scenes[index],
      beat,
      registry: host.registry,
    });
    commitScene(index, beat, val.scene ?? fb, 'fallback', {
      fixed: val.fixed,
      warnings: [reason, ...val.warnings],
      lintWarnings: val.lintWarnings,
      lintErrors: val.lintErrors,
    });
  };

  const FATAL_LLM_KINDS = new Set([
    'auth',
    'credits',
    'quota_day',
    'rate',
    'overloaded',
    'server',
    'timeout',
    'network',
    'cors',
    'model',
    'context',
    'blocked',
    'abort',
  ]);

  const isOutageOrFatalError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { name?: unknown; kind?: unknown };
    return (
      rec.name === 'LlmError' &&
      typeof rec.kind === 'string' &&
      FATAL_LLM_KINDS.has(rec.kind)
    );
  };

  // Helper to run one repair call for a single scene
  const repairOneScene = async (
    index: number,
    beat: Beat,
    badSceneRaw: unknown,
    lintIssues: DirectorLintIssue[],
    validatorFixes: string[]
  ): Promise<boolean> => {
    if (callsUsed >= maxCalls) return false;
    assertNotAborted(host.signal);

    emit(index, beat.id, 'repairing', 'Refining scene framing...');
    const { system, user } = buildDirectorRepairPrompts({
      beat,
      plan,
      spec: skeleton,
      badSceneJson: JSON.stringify(badSceneRaw),
      lintIssues,
      validatorFixes,
      registry: host.registry,
    });

    callsUsed += 1;
    let replyText = '';
    try {
      const reply = await host.llm.complete({
        system,
        user,
        json: true,
        temperature: Math.max(0.2, temperature - 0.15),
        maxTokens,
        signal: host.signal,
      });
      replyText = reply.text;
    } catch (err) {
      if (isAbortLike(err) || host.signal?.aborted) throw makeAbortError();
      if (isOutageOrFatalError(err)) throw err;
      return false;
    }

    assertNotAborted(host.signal);
    const parsedRes = parsePlanJson(replyText);
    const candidates = extractRawSceneCandidates(parsedRes.ok ? parsedRes.value : null, [beat]);
    const hit = candidates.get(beat.id);
    if (!hit) return false;

    const checked = validateAndLintSingleScene({
      rawScene: hit.raw,
      skeletonSpec: skeleton,
      sceneSlot: skeleton.scenes[index],
      beat,
      registry: host.registry,
    });

    if (!checked.ok || !checked.scene || checked.lintErrors.length > 0) {
      return false;
    }

    commitScene(index, beat, checked.scene, 'repaired', {
      fixed: checked.fixed,
      warnings: checked.warnings,
      lintWarnings: checked.lintWarnings,
      lintErrors: [],
      notes: hit.notes,
    });
    return true;
  };

  // First process resumed scenes & build list of pending beat indices
  const pendingIndices: number[] = [];
  for (let i = 0; i < beats.length; i += 1) {
    const beat = beats[i];
    const resumed = opts.resume?.[beat.id];
    if (resumed) {
      const checked = validateAndLintSingleScene({
        rawScene: resumed.scene as unknown as Record<string, unknown>,
        skeletonSpec: skeleton,
        sceneSlot: skeleton.scenes[i],
        beat,
        registry: host.registry,
      });
      if (checked.ok && checked.scene && checked.lintErrors.length === 0) {
        commitScene(i, beat, checked.scene, 'resumed', {
          fixed: checked.fixed,
          warnings: checked.warnings,
          lintWarnings: checked.lintWarnings,
          lintErrors: [],
          notes: resumed.notes,
        });
        continue;
      }
    }
    pendingIndices.push(i);
    emit(i, beat.id, 'waiting');
  }

  // Design pending scenes in chunks
  for (let p = 0; p < pendingIndices.length; p += chunkSize) {
    assertNotAborted(host.signal);
    const chunkIndices = pendingIndices.slice(p, p + chunkSize);
    const chunkBeats = chunkIndices.map((idx) => beats[idx]);

    if (callsUsed >= maxCalls) {
      for (const idx of chunkIndices) {
        applyFallback(idx, beats[idx], 'Call limit reached; used simple scene.');
      }
      continue;
    }

    for (const idx of chunkIndices) {
      emit(idx, beats[idx].id, 'designing');
    }

    const { system, user } = buildDirectorPrompts({
      plan,
      spec: skeleton,
      chunkBeats,
      allBeats: beats,
      continuityNotes,
      extraPromptSections: opts.extraPromptSections,
      registry: host.registry,
    });

    callsUsed += 1;
    let replyText = '';
    let truncated = false;
    let callError: unknown = null;

    try {
      const reply = await host.llm.complete({
        system,
        user,
        json: true,
        temperature,
        maxTokens,
        signal: host.signal,
      });
      replyText = reply.text;
      truncated = Boolean(reply.truncated);
    } catch (err) {
      if (isAbortLike(err) || host.signal?.aborted) throw makeAbortError();
      callError = err;
    }

    assertNotAborted(host.signal);

    // If the whole chunk threw a network/rate/auth error and no partial results exist, bubble up so UI shows PlanErrorCard
    if (callError) {
      throw callError;
    }

    const parsedRes = truncated ? null : parsePlanJson(replyText);
    const candidates =
      parsedRes && parsedRes.ok ? extractRawSceneCandidates(parsedRes.value, chunkBeats) : new Map();

    // Process each scene in chunk
    const missingForRetry: number[] = [];
    for (const idx of chunkIndices) {
      const beat = beats[idx];
      const hit = candidates.get(beat.id);
      if (!hit) {
        missingForRetry.push(idx);
        continue;
      }

      const checked = validateAndLintSingleScene({
        rawScene: hit.raw,
        skeletonSpec: skeleton,
        sceneSlot: skeleton.scenes[idx],
        beat,
        registry: host.registry,
      });

      if (!checked.ok || !checked.scene || checked.lintErrors.length > 0) {
        const repaired = await repairOneScene(
          idx,
          beat,
          checked.scene ?? hit.raw,
          checked.lintIssues,
          checked.fixed
        );
        if (!repaired) {
          applyFallback(idx, beat, 'AI scene had framing errors; used simple scene.');
        }
        continue;
      }

      commitScene(idx, beat, checked.scene, 'ai', {
        fixed: checked.fixed,
        warnings: checked.warnings,
        lintWarnings: checked.lintWarnings,
        lintErrors: [],
        notes: hit.notes,
      });
    }

    // Adaptive per-scene retry for truncated/unparsable/missing chunk entries
    for (const idx of missingForRetry) {
      assertNotAborted(host.signal);
      const beat = beats[idx];
      if (callsUsed >= maxCalls) {
        applyFallback(idx, beat, 'Call limit reached; used simple scene.');
        continue;
      }

      emit(idx, beat.id, 'repairing', truncated ? 'Reply cut short — retrying this scene...' : 'Retrying missing scene...');
      const singlePrompts = buildDirectorPrompts({
        plan,
        spec: skeleton,
        chunkBeats: [beat],
        allBeats: beats,
        continuityNotes,
        extraPromptSections: opts.extraPromptSections,
        registry: host.registry,
      });

      callsUsed += 1;
      let retryText = '';
      let retryTruncated = false;
      try {
        const reply = await host.llm.complete({
          system: singlePrompts.system,
          user: singlePrompts.user,
          json: true,
          temperature,
          maxTokens,
          signal: host.signal,
        });
        retryText = reply.text;
        retryTruncated = Boolean(reply.truncated);
      } catch (err) {
        if (isAbortLike(err) || host.signal?.aborted) throw makeAbortError();
        if (isOutageOrFatalError(err)) throw err;
        applyFallback(idx, beat, 'Retry failed; used simple scene.');
        continue;
      }

      assertNotAborted(host.signal);
      const retryParsedRes = retryTruncated ? null : parsePlanJson(retryText);
      const retryHit = extractRawSceneCandidates(
        retryParsedRes && retryParsedRes.ok ? retryParsedRes.value : null,
        [beat]
      ).get(beat.id);
      if (!retryHit) {
        applyFallback(idx, beat, 'AI output was unreadable; used simple scene.');
        continue;
      }

      const checked = validateAndLintSingleScene({
        rawScene: retryHit.raw,
        skeletonSpec: skeleton,
        sceneSlot: skeleton.scenes[idx],
        beat,
        registry: host.registry,
      });

      if (!checked.ok || !checked.scene || checked.lintErrors.length > 0) {
        const repaired = await repairOneScene(
          idx,
          beat,
          checked.scene ?? retryHit.raw,
          checked.lintIssues,
          checked.fixed
        );
        if (!repaired) {
          applyFallback(idx, beat, 'AI scene had framing errors; used simple scene.');
        }
        continue;
      }

      commitScene(idx, beat, checked.scene, 'repaired', {
        fixed: checked.fixed,
        warnings: checked.warnings,
        lintWarnings: checked.lintWarnings,
        lintErrors: [],
        notes: retryHit.notes,
      });
    }
  }

  const finalized = finalizeSpecFromScenes({
    plan,
    skeleton,
    orderedScenes,
    registry: host.registry,
  });

  return {
    spec: finalized.spec,
    callsUsed,
    maxCalls,
    fixed: Array.from(new Set([...aggregatedFixed, ...finalized.fixed])),
    warnings: Array.from(new Set([...aggregatedWarnings, ...finalized.warnings])),
    lintWarnings: finalized.allLintWarnings,
    sceneReports,
    fallbackBeatIds,
    directedScenes,
  };
}

/**
 * Regenerates a single scene inside an existing VideoSpec, keeping every other scene untouched.
 */
export async function redoScene(
  spec: VideoSpec,
  plan: VideoPlan,
  beatId: string,
  host: DirectorHost,
  opts: DirectorOptions = {}
): Promise<RedoSceneResult> {
  assertNotAborted(host.signal);

  const sceneIndex = spec.scenes.findIndex((s) => s.beatId === beatId);
  const beatIndex = plan.beats.findIndex((b) => b.id === beatId);
  if (sceneIndex === -1 || beatIndex === -1) {
    throw new Error(`Beat "${beatId}" not found in spec or plan.`);
  }

  const beat = plan.beats[beatIndex];
  const currentScene = spec.scenes[sceneIndex];
  const temperature = opts.temperature ?? DEFAULT_TEMPERATURE;
  const maxTokens = opts.maxTokens ?? DEFAULT_MAX_TOKENS;
  const maxCalls = Math.max(1, Math.trunc(opts.maxCalls ?? 2));
  const seed = opts.seed ?? spec.meta.seed;

  let callsUsed = 0;

  const { system, user } = buildDirectorRedoPrompts({
    beat,
    plan,
    spec,
    currentScene,
    instruction: opts.instruction,
    continuityNotes: [],
    extraPromptSections: opts.extraPromptSections,
    registry: host.registry,
  });

  let nextScene: Scene | null = null;
  let source: DirectorSceneReport['source'] = 'ai';
  let fixed: string[] = [];
  let warnings: string[] = [];
  let lintWarnings: DirectorLintIssue[] = [];
  let lintErrors: DirectorLintIssue[] = [];
  let notes: string | undefined;

  callsUsed += 1;
  const reply = await host.llm.complete({
    system,
    user,
    json: true,
    temperature,
    maxTokens,
    signal: host.signal,
  });

  assertNotAborted(host.signal);
  const parsedRes = reply.truncated ? null : parsePlanJson(reply.text);
  const hit = extractRawSceneCandidates(parsedRes && parsedRes.ok ? parsedRes.value : null, [beat]).get(beat.id);

  if (hit) {
    const checked = validateAndLintSingleScene({
      rawScene: hit.raw,
      skeletonSpec: spec,
      sceneSlot: currentScene,
      beat,
      registry: host.registry,
    });
    if (checked.ok && checked.scene && checked.lintErrors.length === 0) {
      nextScene = checked.scene;
      fixed = checked.fixed;
      warnings = checked.warnings;
      lintWarnings = checked.lintWarnings;
      notes = hit.notes;
    } else if (callsUsed < maxCalls) {
      const repPrompts = buildDirectorRepairPrompts({
        beat,
        plan,
        spec,
        badSceneJson: JSON.stringify(checked.scene ?? hit.raw),
        lintIssues: checked.lintIssues,
        validatorFixes: checked.fixed,
        registry: host.registry,
      });
      callsUsed += 1;
      const repReply = await host.llm.complete({
        system: repPrompts.system,
        user: repPrompts.user,
        json: true,
        temperature: Math.max(0.2, temperature - 0.15),
        maxTokens,
        signal: host.signal,
      });
      assertNotAborted(host.signal);
      const repParsedRes = repReply.truncated ? null : parsePlanJson(repReply.text);
      const repHit = extractRawSceneCandidates(
        repParsedRes && repParsedRes.ok ? repParsedRes.value : null,
        [beat]
      ).get(beat.id);
      if (repHit) {
        const repChecked = validateAndLintSingleScene({
          rawScene: repHit.raw,
          skeletonSpec: spec,
          sceneSlot: currentScene,
          beat,
          registry: host.registry,
        });
        if (repChecked.ok && repChecked.scene && repChecked.lintErrors.length === 0) {
          nextScene = repChecked.scene;
          source = 'repaired';
          fixed = repChecked.fixed;
          warnings = repChecked.warnings;
          lintWarnings = repChecked.lintWarnings;
          notes = repHit.notes;
        }
      }
    }
  }

  if (!nextScene) {
    if (opts.onFailure === 'keep') {
      const unchangedWarning = 'Could not safely rebuild this scene, so nothing was changed.';
      const directedScene: DirectedScene = {
        beatId: beat.id,
        scene: currentScene,
      };
      const sceneReport: DirectorSceneReport = {
        beatId: beat.id,
        sceneId: currentScene.id,
        source: 'unchanged',
        lintWarnings: [],
        lintErrors,
        fixed: [],
        warnings: [unchangedWarning],
      };
      return {
        spec,
        callsUsed,
        fixed: [],
        warnings: [unchangedWarning],
        lintWarnings: [],
        sceneReport,
        directedScene,
      };
    }
    nextScene = fallbackScene(beat, sceneIndex, plan, seed + 17);
    source = 'fallback';
    warnings = ['Redo output had errors; used simple scene.'];
  }

  const replacedScenes = spec.scenes.map((sc, idx) =>
    idx === sceneIndex
      ? {
          ...nextScene!,
          id: currentScene.id,
          beatId: currentScene.beatId,
          start: currentScene.start,
          dur: currentScene.dur,
          transitionIn: nextScene!.transitionIn ?? currentScene.transitionIn,
        }
      : sc
  );

  const assembled: VideoSpec = {
    ...spec,
    scenes: layoutScenes(replacedScenes).scenes,
  };
  const val = validateSpec(assembled, host.registry);
  const finalSpec = val.ok && val.spec ? val.spec : assembled;

  const finalScene = finalSpec.scenes[sceneIndex];
  const directedScene: DirectedScene = {
    beatId: beat.id,
    scene: finalScene,
    ...(notes ? { notes } : {}),
  };

  const sceneReport: DirectorSceneReport = {
    beatId: beat.id,
    sceneId: finalScene.id,
    source,
    lintWarnings,
    lintErrors,
    fixed,
    warnings,
    ...(notes ? { notes } : {}),
  };

  return {
    spec: finalSpec,
    callsUsed,
    fixed: Array.from(new Set([...fixed, ...val.fixed])),
    warnings: Array.from(new Set([...warnings, ...summarizeIssues(val.issues)])),
    lintWarnings,
    sceneReport,
    directedScene,
  };
}
