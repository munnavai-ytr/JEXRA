import { parsePlanJson } from '@/lib/engine/plan/parse';
import { lintPack } from '../lint';
import type { PackV1 } from '../types';
import { buildTrainPrompts, buildTrainRepairPrompts } from './prompts';
import { findVerbatimCopy, type DraftTextEntry } from './similarity';
import { uniquePackId } from './slug';
import {
  PackDraftSchema,
  TrainError,
  TrainInputSchema,
  type PackDraft,
  type TrainHost,
  type TrainInput,
  type TrainResult,
} from './types';

function collectDraftTexts(draft: PackDraft): DraftTextEntry[] {
  const entries: DraftTextEntry[] = [
    { field: 'name', text: draft.name },
    { field: 'summary', text: draft.summary },
    { field: 'whenToUse', text: draft.whenToUse },
    { field: 'plan.guide', text: draft.plan.guide },
    { field: 'sampleIdea', text: draft.sampleIdea },
  ];
  draft.director.guides.forEach((guide, idx) => {
    entries.push({ field: `director.guides[${idx}]`, text: guide });
  });
  draft.director.avoid.forEach((item, idx) => {
    entries.push({ field: `director.avoid[${idx}]`, text: item });
  });
  draft.learned.forEach((item, idx) => {
    entries.push({ field: `learned[${idx}]`, text: item });
  });
  return entries;
}

function collectReferenceTexts(input: TrainInput): string[] {
  const refs = input.references.map((r) => r.notes).filter((n) => n.trim().length > 0);
  if (input.videoDigest && input.videoDigest.trim().length > 0) {
    refs.push(input.videoDigest);
  }
  return refs;
}

function assemblePack(draft: PackDraft, id: string): PackV1 {
  return {
    v: 1,
    id,
    rev: 1,
    name: draft.name,
    summary: draft.summary,
    whenToUse: draft.whenToUse,
    defaults: draft.defaults,
    plan: draft.plan,
    director: draft.director,
  };
}

function formatZodIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string[] {
  return issues.slice(0, 8).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `${path}: ${issue.message}`;
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const err = new Error('Training cancelled.');
  err.name = 'AbortError';
  throw err;
}

type ValidateOutcome =
  | { ok: true; draft: PackDraft; pack: PackV1; warnings: string[] }
  | {
      ok: false;
      kind: 'invalid' | 'truncated' | 'too_similar';
      issues: string[];
      field?: string;
    };

function validateResponse(
  rawText: string,
  truncated: boolean,
  input: TrainInput,
  knownModuleIds: readonly string[],
  existingIds: Iterable<string>
): ValidateOutcome {
  if (truncated) {
    return {
      ok: false,
      kind: 'truncated',
      issues: ['Output was truncated before the JSON object closed. Shorten the guides and return complete JSON.'],
    };
  }

  const parsed = parsePlanJson(rawText);
  if (!parsed.ok) {
    return {
      ok: false,
      kind: 'invalid',
      issues: ['Response was not a single valid JSON object matching the required schema.'],
    };
  }

  const schemaResult = PackDraftSchema.safeParse(parsed.value);
  if (!schemaResult.success) {
    return {
      ok: false,
      kind: 'invalid',
      issues: formatZodIssues(schemaResult.error.issues),
    };
  }

  const draft = schemaResult.data;
  const id = uniquePackId(draft.name, existingIds);
  const pack = assemblePack(draft, id);

  const lintResult = lintPack(pack, knownModuleIds);
  if (lintResult.errors.length > 0) {
    return {
      ok: false,
      kind: 'invalid',
      issues: lintResult.errors.slice(0, 8),
    };
  }

  const copyHit = findVerbatimCopy(
    collectDraftTexts(draft),
    collectReferenceTexts(input),
    8
  );
  if (copyHit) {
    return {
      ok: false,
      kind: 'too_similar',
      field: copyHit.field,
      issues: [
        `Field "${copyHit.field}" copies too many consecutive words from the reference text. Rewrite it in your own words to capture only the general pattern.`,
      ],
    };
  }

  return {
    ok: true,
    draft,
    pack,
    warnings: lintResult.warnings,
  };
}

/**
 * Distills a user description (plus optional references, video digest, or refinement feedback)
 * into a validated PackDraft + PackV1. Makes 1 LLM call plus at most 1 targeted repair call.
 */
export async function trainPack(
  rawInput: TrainInput,
  host: TrainHost,
  existingIds: Iterable<string> = []
): Promise<TrainResult> {
  if (!rawInput.description || rawInput.description.trim().length === 0) {
    throw new TrainError('empty');
  }

  const inputCheck = TrainInputSchema.safeParse(rawInput);
  if (!inputCheck.success) {
    throw new TrainError(
      'empty',
      inputCheck.error.issues[0]?.message ?? 'Please check your description and notes.'
    );
  }

  const input = inputCheck.data;
  const knownModuleIds = host.registry.list().map((def) => def.id);
  const existingList = Array.from(existingIds);

  throwIfAborted(host.signal);
  host.onStage?.('studying');

  const initialPrompts = buildTrainPrompts(input, host.registry);
  let calls = 1;
  const firstRes = await host.llm.complete({
    system: initialPrompts.system,
    user: initialPrompts.user,
    maxTokens: 3500,
    temperature: 0.5,
    json: true,
    signal: host.signal,
  });

  throwIfAborted(host.signal);
  host.onStage?.('checking');

  const firstOutcome = validateResponse(
    firstRes.text,
    Boolean(firstRes.truncated),
    input,
    knownModuleIds,
    existingList
  );
  if (firstOutcome.ok) {
    host.onStage?.('done');
    return {
      draft: firstOutcome.draft,
      pack: firstOutcome.pack,
      warnings: firstOutcome.warnings,
      calls,
    };
  }

  // One targeted repair attempt. Never retry identically.
  throwIfAborted(host.signal);
  host.onStage?.('repairing');

  const repairPrompts = buildTrainRepairPrompts(
    input,
    host.registry,
    firstOutcome.issues,
    { truncated: firstOutcome.kind === 'truncated' }
  );
  calls += 1;
  const secondRes = await host.llm.complete({
    system: repairPrompts.system,
    user: repairPrompts.user,
    maxTokens: 3500,
    temperature: 0.4,
    json: true,
    signal: host.signal,
  });

  throwIfAborted(host.signal);
  host.onStage?.('checking');

  const secondOutcome = validateResponse(
    secondRes.text,
    Boolean(secondRes.truncated),
    input,
    knownModuleIds,
    existingList
  );
  if (secondOutcome.ok) {
    host.onStage?.('done');
    return {
      draft: secondOutcome.draft,
      pack: secondOutcome.pack,
      warnings: secondOutcome.warnings,
      calls,
    };
  }

  if (secondOutcome.kind === 'too_similar') {
    throw new TrainError(
      'too_similar',
      `The result was too close to your reference text (${secondOutcome.field ?? 'draft'}) — try again or shorten the reference.`,
      secondOutcome.field
    );
  }
  if (secondOutcome.kind === 'truncated') {
    throw new TrainError('truncated');
  }
  throw new TrainError('invalid');
}
