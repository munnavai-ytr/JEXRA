import { parsePlanJson } from '@/lib/engine/plan';
import type { PlanLlm } from '@/lib/engine/plan';
import {
  AI_ACCESS,
  getBlockedActionArea,
  type AiAccessConfig,
} from './aiAccess';
import type { RecentChatTurn } from './chatLog';
import type { FixContext } from './fixContext';
import { getEditMessages } from './messages';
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

export const ROUTE_MAX_TOKENS = 4000;
export const ROUTE_TEMPERATURE = 0.2;
export const DEFAULT_MAX_CLARIFY_ROUNDS = 3;

export const DUPLICATE_CLARIFY_REPAIR_MSG =
  'You already asked this. Do not ask again. Choose the best reasonable default and act.';

const QUESTION_FILLER_TOKENS = new Set([
  // English question boilerplate
  'a',
  'an',
  'the',
  'do',
  'does',
  'did',
  'you',
  'your',
  'i',
  'we',
  'me',
  'mean',
  'meaning',
  'want',
  'would',
  'could',
  'should',
  'can',
  'will',
  'like',
  'prefer',
  'please',
  'tell',
  'say',
  'is',
  'are',
  'was',
  'were',
  'be',
  'to',
  'of',
  'in',
  'on',
  'for',
  'about',
  'this',
  'that',
  'it',
  'or',
  // Bangla question boilerplate
  'আপনি',
  'আপনার',
  'তুমি',
  'তোমার',
  'চান',
  'চাচ্ছেন',
  'চাইছেন',
  'বোঝাতে',
  'বলুন',
  'বলেন',
  'বলছেন',
  'হবে',
  'করে',
  'করতে',
  'করবেন',
  'কি',
  'কী',
  'নাকি',
  'একটু',
  'দয়া',
  'জন্য',
  'নিয়ে',
]);

const PROPOSAL_STATUS_SUFFIX_RE = /\((?:applied|cancelled|pending|failed|superseded)\)$/i;
const QUESTION_HINT_RE =
  /[?\u061F]|^(?:which|what|who|where|when|how|do|does|did|would|could|should|are|is|কোন|কি|কী)\b/iu;

export function tokenizeQuestionForMatch(text: string): Set<string> {
  const norm = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return new Set();
  const allTokens = norm.split(' ').filter(Boolean);
  const contentTokens = allTokens.filter((t) => !QUESTION_FILLER_TOKENS.has(t));
  return new Set(contentTokens.length > 0 ? contentTokens : allTokens);
}

function normalizeOptionSet(options?: readonly string[]): Set<string> {
  const out = new Set<string>();
  if (!options) return out;
  for (const opt of options) {
    const clean = opt
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean) out.add(clean);
  }
  return out;
}

function areSetsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

export function areClarifyQuestionsDuplicate(
  nextQuestion: string,
  nextOptions: readonly string[] | undefined,
  prevQuestion: string,
  prevOptions?: readonly string[]
): boolean {
  const nextOptSet = normalizeOptionSet(nextOptions);
  const prevOptSet = normalizeOptionSet(prevOptions);
  if (areSetsEqual(nextOptSet, prevOptSet)) {
    return true;
  }

  const nextTokens = tokenizeQuestionForMatch(nextQuestion);
  const prevTokens = tokenizeQuestionForMatch(prevQuestion);
  return jaccardSimilarity(nextTokens, prevTokens) >= 0.6;
}

export function isDuplicateClarifyQuestion(
  question: string,
  options: readonly string[] | undefined,
  clarifyHistory: readonly ClarifyTurn[],
  recentTurns?: readonly RecentChatTurn[]
): boolean {
  for (const turn of clarifyHistory) {
    if (
      (turn.question || (turn.options && turn.options.length > 0)) &&
      areClarifyQuestionsDuplicate(question, options, turn.question, turn.options)
    ) {
      return true;
    }
  }

  if (recentTurns) {
    for (const turn of recentTurns) {
      if (turn.role !== 'ai') continue;
      const clean = turn.text.trim();
      if (!clean || PROPOSAL_STATUS_SUFFIX_RE.test(clean)) continue;
      if (!QUESTION_HINT_RE.test(clean)) continue;
      if (areClarifyQuestionsDuplicate(question, options, clean)) {
        return true;
      }
    }
  }

  return false;
}

export interface RouteEditHost {
  llm: PlanLlm;
  signal?: AbortSignal;
}

export interface RouteEditOptions {
  allowClarify?: boolean;
  clarifyAnswer?: string;
  clarifyHistory?: readonly ClarifyTurn[];
  recentTurns?: readonly RecentChatTurn[];
  maxClarifyRounds?: number;
  fixContext?: FixContext;
  access?: AiAccessConfig;
}

export interface RouteEditResult {
  intent: EditIntent;
  calls: number;
  precheckBlocked: boolean;
}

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
  if (getBlockedActionArea(clean.action, access)) {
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
  const access = options.access ?? AI_ACCESS;
  const msgs = getEditMessages(context.language);
  const trimmed = request.trim().slice(0, EDIT_LIMITS.maxRequestChars);
  const history: ClarifyTurn[] =
    options.clarifyHistory && options.clarifyHistory.length > 0
      ? options.clarifyHistory
          .map((t) => ({
            question: t.question.trim(),
            answer: t.answer.trim(),
            ...(t.options && t.options.length > 0 ? { options: t.options } : {}),
          }))
          .filter((t) => t.answer.length > 0)
      : options.clarifyAnswer?.trim()
        ? [{ question: '', answer: options.clarifyAnswer.trim() }]
        : [];
  const maxRounds = Math.max(1, Math.trunc(options.maxClarifyRounds ?? DEFAULT_MAX_CLARIFY_ROUNDS));
  const allowClarify = (options.allowClarify ?? true) && history.length < maxRounds;

  if (!trimmed) {
    return {
      intent: buildUnsupportedIntent(msgs.emptyRequest, trimmed),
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
    recentTurns: options.recentTurns,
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
  let repairAllowClarify = allowClarify;

  if (!first.truncated) {
    const checked = evaluateRouteReply(
      first.text,
      validBeatIds,
      validSceneIds,
      allowClarify,
      access
    );
    if (checked.ok) {
      if (
        checked.intent.action === 'clarify' &&
        isDuplicateClarifyQuestion(
          checked.intent.question ?? '',
          checked.intent.options,
          history,
          options.recentTurns
        )
      ) {
        repairAllowClarify = false;
        repairIssues = [DUPLICATE_CLARIFY_REPAIR_MSG];
      } else {
        return { intent: checked.intent, calls: 1, precheckBlocked: false };
      }
    } else {
      if (host.signal?.aborted) {
        return {
          intent: buildUnsupportedIntent(msgs.canceled, trimmed),
          calls: 1,
          precheckBlocked: false,
        };
      }
      repairIssues = checked.issues;
    }
  } else {
    repairIssues = ['Response was truncated before valid JSON completed.'];
  }

  const repairPrompt = buildEditRepairPrompts({
    request: trimmed,
    context,
    allowClarify: repairAllowClarify,
    badReply: first.text,
    issues: repairIssues,
    clarifyHistory: history,
    recentTurns: options.recentTurns,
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
      repairAllowClarify,
      access
    );
    if (rechecked.ok) {
      const duplicateSecond =
        rechecked.intent.action === 'clarify' &&
        isDuplicateClarifyQuestion(
          rechecked.intent.question ?? '',
          rechecked.intent.options,
          history,
          options.recentTurns
        );
      if (!duplicateSecond) {
        return { intent: rechecked.intent, calls: 2, precheckBlocked: false };
      }
    }
  }

  return {
    intent: buildUnsupportedIntent(msgs.couldntUnderstand, trimmed),
    calls: 2,
    precheckBlocked: false,
  };
}
