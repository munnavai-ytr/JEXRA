import { parsePlanJson } from '@/lib/engine/plan';
import type { PlanLlm } from '@/lib/engine/plan';
import type { FixContext } from './fixContext';
import {
  buildEditRepairPrompts,
  buildEditRoutePrompts,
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

export const ROUTE_MAX_TOKENS = 900;
export const ROUTE_TEMPERATURE = 0.2;

export interface RouteEditHost {
  llm: PlanLlm;
  signal?: AbortSignal;
}

export interface RouteEditOptions {
  allowClarify?: boolean;
  clarifyAnswer?: string;
  fixContext?: FixContext;
}

export interface RouteEditResult {
  intent: EditIntent;
  calls: number;
  precheckBlocked: boolean;
}

const FALLBACK_UNSUPPORTED_REASON =
  'Could not understand that change reliably. Try picking a scene or describing a single change.';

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
  allowClarify: boolean
): { ok: true; intent: EditIntent } | { ok: false; issues: string[] } {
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

  if (!allowClarify && clean.action === 'clarify') {
    issues.push('clarify is not allowed after clarification; choose one concrete action.');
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
    return { ok: false, issues };
  }

  return { ok: true, intent: clean };
}

export async function routeEdit(
  request: string,
  context: EditContext,
  host: RouteEditHost,
  options: RouteEditOptions = {}
): Promise<RouteEditResult> {
  const trimmed = request.trim().slice(0, EDIT_LIMITS.maxRequestChars);
  const allowClarify = options.allowClarify ?? true;
  const clarifyAnswer = options.clarifyAnswer?.trim();

  if (!trimmed) {
    return {
      intent: buildUnsupportedIntent('Describe what you want to change first.', trimmed),
      calls: 0,
      precheckBlocked: true,
    };
  }

  const preBlocked =
    detectUnsupportedEditRequest(trimmed) ??
    (clarifyAnswer ? detectUnsupportedEditRequest(clarifyAnswer) : null);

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
    clarifyAnswer,
    fixContext: options.fixContext,
  });

  const first = await host.llm.complete({
    system: prompt.system,
    user: prompt.user,
    maxTokens: ROUTE_MAX_TOKENS,
    temperature: ROUTE_TEMPERATURE,
    json: true,
    signal: host.signal,
  });

  if (!first.truncated) {
    const checked = evaluateRouteReply(first.text, validBeatIds, validSceneIds, allowClarify);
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

    const repairPrompt = buildEditRepairPrompts({
      request: trimmed,
      context,
      allowClarify,
      badReply: first.text,
      issues: checked.issues,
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
      const rechecked = evaluateRouteReply(repaired.text, validBeatIds, validSceneIds, allowClarify);
      if (rechecked.ok) {
        return { intent: rechecked.intent, calls: 2, precheckBlocked: false };
      }
    }
    return {
      intent: buildUnsupportedIntent(FALLBACK_UNSUPPORTED_REASON, trimmed),
      calls: 2,
      precheckBlocked: false,
    };
  }

  // First response was truncated -> attempt at most 1 repair
  const repairPrompt = buildEditRepairPrompts({
    request: trimmed,
    context,
    allowClarify,
    badReply: first.text,
    issues: ['Response was truncated before valid JSON completed.'],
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
    const rechecked = evaluateRouteReply(repaired.text, validBeatIds, validSceneIds, allowClarify);
    if (rechecked.ok) {
      return { intent: rechecked.intent, calls: 2, precheckBlocked: false };
    }
  }

  return {
    intent: buildUnsupportedIntent(FALLBACK_UNSUPPORTED_REASON, trimmed),
    calls: 2,
    precheckBlocked: false,
  };
}
