import { lintPlan } from './lint';
import { normalizePlan } from './normalize';
import { parsePlanJson } from './parse';
import { buildPlanPrompts, buildRepairPrompts, buildRevisePrompts } from './prompts';
import { checkScriptCoverage } from './script';
import {
  DurationPref,
  PLAN_LIMITS,
  PlanError,
  PlanHost,
  PlanResult,
  PlanVoice,
  VideoPlan,
  VideoPlanSchema,
} from './types';

export const PLAN_MAX_TOKENS = 4500;
export const PLAN_TEMPERATURE = 0.7;
export const REVISE_TEMPERATURE = 0.4;
export const REPAIR_TEMPERATURE = 0.4;

function hasUsableRawBeats(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj.beats) || obj.beats.length === 0) return false;
  return obj.beats.some((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const b = entry as Record<string, unknown>;
    const narration = typeof b.narration === 'string' ? b.narration.trim() : '';
    const visuals = typeof b.visuals === 'string' ? b.visuals.trim() : '';
    return narration.length > 0 || visuals.length > 0;
  });
}

function collectZodIssues(value: unknown): string[] {
  const parsed = VideoPlanSchema.safeParse(value);
  if (parsed.success) return [];
  return parsed.error.issues.slice(0, 8).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `${path}: ${issue.message}`;
  });
}

interface EvaluationResult {
  ok: boolean;
  needsRepair: boolean;
  repairIssues: string[];
  parsedValue?: unknown;
  plan?: VideoPlan;
  fixed: string[];
  warnings: string[];
}

interface PlannerNormContext {
  idea?: string;
  durationPref?: DurationPref;
  language?: string;
  narrationScript?: string;
  targetDurationSec?: number;
  voiceMode?: PlanVoice;
}

function evaluateReply(
  rawText: string,
  normCtx: PlannerNormContext,
  allowSoftWarnings: boolean
): EvaluationResult {
  const parsed = parsePlanJson(rawText);
  if (!parsed.ok) {
    return {
      ok: false,
      needsRepair: true,
      repairIssues: [`Invalid JSON: ${parsed.error}`],
      fixed: [],
      warnings: [],
    };
  }

  if (!hasUsableRawBeats(parsed.value)) {
    return {
      ok: false,
      needsRepair: true,
      repairIssues: ['beats: must contain at least 2 usable beats with visuals or narration'],
      parsedValue: parsed.value,
      fixed: [],
      warnings: [],
    };
  }

  let normalized;
  try {
    normalized = normalizePlan(parsed.value, normCtx);
  } catch {
    const zodIssues = collectZodIssues(parsed.value);
    return {
      ok: false,
      needsRepair: true,
      repairIssues: zodIssues.length > 0 ? zodIssues : ['Plan did not match the required schema'],
      parsedValue: parsed.value,
      fixed: [],
      warnings: [],
    };
  }

  const schemaIssues = collectZodIssues(normalized.plan);
  if (schemaIssues.length > 0) {
    return {
      ok: false,
      needsRepair: true,
      repairIssues: schemaIssues,
      parsedValue: parsed.value,
      fixed: normalized.fixed,
      warnings: normalized.warnings,
    };
  }

  const lintWarnings = lintPlan(normalized.plan);
  const textViolations = lintWarnings.filter((w) => w.code === 'on_screen_text');
  const scriptTrimmed = normCtx.narrationScript?.trim() ?? '';
  const scriptCov = scriptTrimmed
    ? checkScriptCoverage(scriptTrimmed, normalized.plan.beats)
    : null;
  const scriptAdjusted = Boolean(scriptCov && !scriptCov.ok);

  const mergedWarnings = Array.from(
    new Set([
      ...normalized.warnings,
      ...lintWarnings.map((w) => w.message),
      ...(allowSoftWarnings && scriptAdjusted ? ['Script was adjusted slightly'] : []),
    ])
  );

  if (!allowSoftWarnings && (textViolations.length > 0 || scriptAdjusted)) {
    const issues = [
      ...textViolations.map((w) => `${w.beatId ?? 'style'}: ${w.message}`),
      ...(scriptAdjusted && scriptCov
        ? [
            `beats[].narration: keep the user's exact script words in order (${scriptCov.missingWordsPct}% missing, ${scriptCov.extraWordsPct}% extra; target <= 3%).`,
          ]
        : []),
    ];
    return {
      ok: true,
      needsRepair: true,
      repairIssues: issues,
      parsedValue: normalized.plan,
      plan: normalized.plan,
      fixed: normalized.fixed,
      warnings: Array.from(
        new Set([
          ...normalized.warnings,
          ...lintWarnings.map((w) => w.message),
          ...(scriptAdjusted ? ['Script was adjusted slightly'] : []),
        ])
      ),
    };
  }

  return {
    ok: true,
    needsRepair: false,
    repairIssues: [],
    parsedValue: normalized.plan,
    plan: normalized.plan,
    fixed: normalized.fixed,
    warnings: mergedWarnings,
  };
}

async function runWithSingleRepair(
  initialPrompts: { system: string; user: string },
  temperature: number,
  normCtx: PlannerNormContext,
  host: PlanHost
): Promise<PlanResult> {
  host.onStage?.('thinking');
  const first = await host.llm.complete({
    system: initialPrompts.system,
    user: initialPrompts.user,
    maxTokens: PLAN_MAX_TOKENS,
    temperature,
    json: true,
    signal: host.signal,
  });

  if (first.truncated) {
    throw new PlanError('truncated');
  }

  host.onStage?.('checking');
  const eval1 = evaluateReply(first.text, normCtx, false);

  if (!eval1.needsRepair && eval1.plan) {
    host.onStage?.('done');
    return {
      plan: eval1.plan,
      fixed: eval1.fixed,
      warnings: eval1.warnings,
      calls: 1,
    };
  }

  // At most one repair call.
  host.onStage?.('repairing');
  const repairPrompts = buildRepairPrompts({
    previousText: first.text,
    parsedValue: eval1.parsedValue,
    issues: eval1.repairIssues,
    idea: normCtx.idea,
    durationPref: normCtx.durationPref,
  });

  const second = await host.llm.complete({
    system: repairPrompts.system,
    user: repairPrompts.user,
    maxTokens: PLAN_MAX_TOKENS,
    temperature: REPAIR_TEMPERATURE,
    json: true,
    signal: host.signal,
  });

  if (second.truncated) {
    throw new PlanError('truncated');
  }

  host.onStage?.('checking');
  const eval2 = evaluateReply(second.text, normCtx, true);

  if (!eval2.ok || !eval2.plan) {
    // If first reply was already schema-valid (only flagged on-screen text), fail gracefully only if both bad.
    if (eval1.ok && eval1.plan) {
      host.onStage?.('done');
      return {
        plan: eval1.plan,
        fixed: eval1.fixed,
        warnings: eval1.warnings,
        calls: 2,
      };
    }
    throw new PlanError('invalid');
  }

  host.onStage?.('done');
  return {
    plan: eval2.plan,
    fixed: eval2.fixed,
    warnings: eval2.warnings,
    calls: 2,
  };
}

export async function planVideo(
  input: {
    idea: string;
    durationPref: DurationPref;
    language?: string;
    packGuides?: string[];
    narrationScript?: string;
    targetDurationSec?: number;
    voiceMode?: PlanVoice;
  },
  host: PlanHost
): Promise<PlanResult> {
  const idea = input.idea.trim();
  if (!idea) {
    throw new PlanError('empty_idea');
  }
  const clippedIdea = idea.slice(0, PLAN_LIMITS.ideaMaxChars);
  const clippedScript = input.narrationScript?.trim()
    ? input.narrationScript.trim().slice(0, PLAN_LIMITS.narrationScriptMaxChars)
    : undefined;

  const prompts = buildPlanPrompts({
    idea: clippedIdea,
    durationPref: input.durationPref,
    language: input.language,
    packGuides: input.packGuides,
    ...(clippedScript ? { narrationScript: clippedScript } : {}),
    ...(input.targetDurationSec !== undefined
      ? { targetDurationSec: input.targetDurationSec }
      : {}),
  });

  return runWithSingleRepair(
    prompts,
    PLAN_TEMPERATURE,
    {
      idea: clippedIdea,
      durationPref: input.durationPref,
      language: input.language,
      narrationScript: clippedScript,
      targetDurationSec: input.targetDurationSec,
      voiceMode: input.voiceMode,
    },
    host
  );
}

export async function revisePlan(
  input: {
    plan: VideoPlan;
    instruction: string;
    packGuides?: string[];
  },
  host: PlanHost
): Promise<PlanResult> {
  const instruction = input.instruction.trim();
  if (!instruction) {
    throw new PlanError('empty_idea', 'Describe what you want to change.');
  }
  const prompts = buildRevisePrompts({
    plan: input.plan,
    instruction,
    packGuides: input.packGuides,
  });

  return runWithSingleRepair(
    prompts,
    REVISE_TEMPERATURE,
    {
      language: input.plan.language,
      durationPref: 'auto',
    },
    host
  );
}
