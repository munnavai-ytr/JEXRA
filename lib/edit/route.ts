import { parsePlanJson } from '@/lib/engine/plan';
import type { PlanLlm } from '@/lib/engine/plan';
import {
  AI_ACCESS,
  getBlockedActionArea,
  type AiAccessConfig,
  type BlockedAiEditArea,
} from './aiAccess';
import type { FixContext } from './fixContext';
import {
  buildEditRepairPrompts,
  buildEditRoutePrompts,
  type ClarifyTurn,
  type EditContext,
} from './prompts';
import {
  detectUnsupportedEditRequest,
  findNarrationSafetyIssue,
  sanitizeEditIntent,
} from './safety';
import {
  EDIT_LIMITS,
  EditIntentSchema,
  type EditIntent,
  validateEditIntentIds,
} from './types';

export const ROUTE_MAX_TOKENS = 2200;
export const ROUTE_TEMPERATURE = 0.2;
export const DEFAULT_MAX_CLARIFY_ROUNDS = 3;

export interface RouteEditHost {
  llm: PlanLlm;
  signal?: AbortSignal;
}

export interface RouteEditOptions {
  allowClarify?: boolean;
  clarifyAnswer?: string;
  clarifyHistory?: readonly ClarifyTurn[];
  maxClarifyRounds?: number;
  fixContext?: FixContext;
  access?: AiAccessConfig;
}

export interface RouteEditResult {
  intent: EditIntent;
  calls: number;
  precheckBlocked: boolean;
}

const FALLBACK_UNSUPPORTED_REASON =
  "I couldn't work out that change. Tell me which scene and what you want different, or pick the area on the video.";

function buildUnsupportedIntent(reason: string, request: string): EditIntent {
  const cleanReason = reason.slice(0, EDIT_LIMITS.maxReasonChars);
  return {
    action: 'unsupported',
    sceneIds: [],
    instruction: request.trim().slice(0, EDIT_LIMITS.maxInstructionChars),
    reason: cleanReason,
    summary: cleanReason.slice(0, EDIT_LIMITS.maxSummaryChars),
  };
}

function evaluateRouteReply(
  rawText: string,
  validBeatIds: ReadonlySet<string>,
  validSceneIds: ReadonlySet<string>,
  allowClarify: boolean,
  access: AiAccessConfig
):
  | { ok: true; intent: EditIntent }
  | { ok: false; issues: string[]; blockedArea?: BlockedAiEditArea } {
  const parsed = parsePlanJson(rawText);
  if (!parsed.ok) {
    return { ok: false, issues: [parsed.error] };
  }

  const zodRes = EditIntentSchema.safeParse(parsed.value);
  if (!zodRes.success) {
    const issues = zodRes.error.issues
      .slice(0, 6)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`);
    return { ok: false, issues };
  }

  const clean = sanitizeEditIntent(zodRes.data);
  const issues = validateEditIntentIds(clean, validBeatIds, validSceneIds);
  const blockedArea = getBlockedActionArea(clean.action, access) ?? undefined;
  if (blockedArea) {
    issues.push(
      `Action "${clean.action}" is not supported directly; use patch_spec (set_caption_style / set_caption_look) for caption appearance or rewrite_narration for caption wording.`
    );
  }

  if (!allowClarify && clean.action === 'clarify') {
    issues.push('clarify is not allowed after reaching the question limit; choose one concrete action.');
  }

  if (clean.action !== 'unsupported') {
    const instrIssue = findNarrationSafetyIssue(clean.instruction);
    if (instrIssue) {
      issues.push(instrIssue);
    }
    if (clean.narration) {
      for (const patch of clean.narration) {
        const lineIssue = findNarrationSafetyIssue(patch.text);
        if (lineIssue) {
          issues.push(`narration(${patch.beatId}): ${lineIssue}`);
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues, ...(blockedArea ? { blockedArea } : {}) };
  }

  return { ok: true, intent: clean };
}

export async function routeEdit(
  request: string,
  context: EditContext,
  host: RouteEditHost,
  options: RouteEditOptions = {}
): Promise<RouteEditResult> {
  const access = options.access ?? AI_ACCESS;
  const trimmed = request.trim().slice(0, EDIT_LIMITS.maxRequestChars);
  const history: ClarifyTurn[] =
    options.clarifyHistory && options.clarifyHistory.length > 0
      ? options.clarifyHistory
          .map((t) => ({ question: t.question.trim(), answer: t.answer.trim() }))
          .filter((t) => t.answer.length > 0)
      : options.clarifyAnswer?.trim()
        ? [{ question: '', answer: options.clarifyAnswer.trim() }]
        : [];
  const maxRounds = Math.max(1, Math.trunc(options.maxClarifyRounds ?? DEFAULT_MAX_CLARIFY_ROUNDS));
  const allowClarify = options.allowClarify ?? history.length < maxRounds;

  if (!trimmed) {
    return {
      intent: buildUnsupportedIntent('Tell me what you would like to change first.', trimmed),
      calls: 0,
      precheckBlocked: true,
    };
  }

  let preBlocked = detectUnsupportedEditRequest(trimmed);
  if (!preBlocked) {
    for (const turn of history) {
      preBlocked = detectUnsupportedEditRequest(turn.answer);
      if (preBlocked) break;
    }
  }

  if (preBlocked) {
    return {
      intent: buildUnsupportedIntent(preBlocked, trimmed),
      calls: 0,
      precheckBlocked: true,
    };
  }

  const validBeatIds = new Set(context.beats.map((b) => b.id));
  const validSceneIds = new Set((context.focusNodes ?? []).map((f) => f.sceneId));
  const prompt = buildEditRoutePrompts({
    request: trimmed,
    context,
    allowClarify,
    clarifyHistory: history,
    fixContext: options.fixContext,
    access,
  });

  const first = await host.llm.complete({
    system: prompt.system,
    user: prompt.user,
    maxTokens: ROUTE_MAX_TOKENS,
    temperature: ROUTE_TEMPERATURE,
    json: true,
    signal: host.signal,
  });

  let repairIssues: string[];
  let firstBlockedArea: BlockedAiEditArea | undefined;

  if (!first.truncated) {
    const checked = evaluateRouteReply(
      first.text,
      validBeatIds,
      validSceneIds,
      allowClarify,
      access
    );
    if (checked.ok) {
      return { intent: checked.intent, calls: 1, precheckBlocked: false };
    }
    if (host.signal?.aborted) {
      return {
        intent: buildUnsupportedIntent('Canceled.', trimmed),
        calls: 1,
        precheckBlocked: false,
      };
    }
    repairIssues = checked.issues;
    firstBlockedArea = checked.blockedArea;
  } else {
    repairIssues = ['Response was truncated before valid JSON completed.'];
  }

  const repairPrompt = buildEditRepairPrompts({
    request: trimmed,
    context,
    allowClarify,
    badReply: first.text,
    issues: repairIssues,
    clarifyHistory: history,
    access,
  });
  const repaired = await host.llm.complete({
    system: repairPrompt.system,
    user: repairPrompt.user,
    maxTokens: ROUTE_MAX_TOKENS,
    temperature: ROUTE_TEMPERATURE,
    json: true,
    signal: host.signal,
  });

  if (!repaired.truncated) {
    const rechecked = evaluateRouteReply(
      repaired.text,
      validBeatIds,
      validSceneIds,
      allowClarify,
      access
    );
    if (rechecked.ok) {
      return { intent: rechecked.intent, calls: 2, precheckBlocked: false };
    }
    if (rechecked.blockedArea) {
      return {
        intent: buildUnsupportedIntent(
          'Tell me whether you want to change caption look or rewrite the wording.',
          trimmed
        ),
        calls: 2,
        precheckBlocked: false,
      };
    }
  }

  if (firstBlockedArea) {
    return {
      intent: buildUnsupportedIntent(
        'Tell me whether you want to change caption look or rewrite the wording.',
        trimmed
      ),
      calls: 2,
      precheckBlocked: false,
    };
  }

  return {
    intent: buildUnsupportedIntent(FALLBACK_UNSUPPORTED_REASON, trimmed),
    calls: 2,
    precheckBlocked: false,
  };
}
