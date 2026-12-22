import { findSet, listRegisteredSetIds } from '../shortkit/engine/sets/registry.ts';
import type { SetHour } from '../shortkit/engine/sets/types.ts';
import { compileSpec, type CompileReport } from '../shortkit/spec/compile.ts';
import { SpecError, type SpecIssue } from '../shortkit/spec/issues.ts';
import { normalizeSpec } from '../shortkit/spec/normalize.ts';
import { LIMITS, parseSpec, type ShortSpec } from '../shortkit/spec/schema.ts';
import { validateSpec } from '../shortkit/spec/validate.ts';
import type { DemoStory } from '../shortkit/engine/demos/types.ts';

export interface SpecEvaluation {
  ok: boolean;
  spec: ShortSpec;
  errors: SpecIssue[];
  warnings: SpecIssue[];
  fixed: SpecIssue[];
  report: CompileReport | null;
  story: DemoStory | null;
}

export type EditResult =
  | { ok: true; spec: ShortSpec; evaluation: SpecEvaluation }
  | { ok: false; reason: string };

function cloneSpec(spec: ShortSpec): ShortSpec {
  return {
    ...spec,
    cast: spec.cast.map((c) => ({ ...c })),
    shots: spec.shots.map((s) => ({
      ...s,
      acts: s.acts.map((a) => ({ ...a })),
      ...(s.line ? { line: { ...s.line } } : {}),
    })),
  };
}

export function evaluateSpec(candidate: ShortSpec): SpecEvaluation {
  const parsed = parseSpec(candidate);
  if (!parsed.ok) {
    return {
      ok: false,
      spec: candidate,
      errors: parsed.issues,
      warnings: [],
      fixed: [],
      report: null,
      story: null,
    };
  }

  const { spec: normSpec, fixed } = normalizeSpec(parsed.spec);
  const valIssues = validateSpec(normSpec);
  const errors = valIssues.filter((i) => i.severity === 'error');
  const warnings = valIssues.filter((i) => i.severity === 'warning');

  if (errors.length > 0) {
    return {
      ok: false,
      spec: normSpec,
      errors,
      warnings,
      fixed,
      report: null,
      story: null,
    };
  }

  try {
    const compiled = compileSpec(normSpec);
    return {
      ok: true,
      spec: normSpec,
      errors: [],
      warnings: compiled.report.warnings,
      fixed: compiled.report.fixed,
      report: compiled.report,
      story: compiled.story,
    };
  } catch (err) {
    if (err instanceof SpecError) {
      return {
        ok: false,
        spec: normSpec,
        errors: err.issues.filter((i) => i.severity === 'error'),
        warnings,
        fixed,
        report: null,
        story: null,
      };
    }
    return {
      ok: false,
      spec: normSpec,
      errors: [
        {
          code: 'COMPILE_ERROR',
          severity: 'error',
          path: '(root)',
          message: err instanceof Error ? err.message : 'Unable to compile story.',
        },
      ],
      warnings,
      fixed,
      report: null,
      story: null,
    };
  }
}

export function applyTitleEdit(spec: ShortSpec, rawTitle: string): EditResult {
  const trimmed = rawTitle.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Title cannot be empty.' };
  }
  if (trimmed.length > LIMITS.maxTitle) {
    return { ok: false, reason: `Title must be ${LIMITS.maxTitle} characters or fewer.` };
  }
  const next = cloneSpec(spec);
  next.title = trimmed;
  return { ok: true, spec: next, evaluation: evaluateSpec(next) };
}

export function applyLineEdit(
  spec: ShortSpec,
  shotIndex: number,
  rawText: string
): EditResult {
  if (!Number.isInteger(shotIndex) || shotIndex < 0 || shotIndex >= spec.shots.length) {
    return { ok: false, reason: 'Invalid shot number.' };
  }
  const shot = spec.shots[shotIndex];
  if (!shot.line) {
    return { ok: false, reason: 'This shot does not have a spoken line.' };
  }
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Line text cannot be empty.' };
  }
  if (trimmed.length > LIMITS.maxLineChars) {
    return {
      ok: false,
      reason: `Line must be ${LIMITS.maxLineChars} characters or fewer.`,
    };
  }
  const next = cloneSpec(spec);
  next.shots[shotIndex].line = {
    ...shot.line,
    text: trimmed,
  };
  return { ok: true, spec: next, evaluation: evaluateSpec(next) };
}

export function applyHourChange(spec: ShortSpec, hour: SetHour): EditResult {
  const setDef = findSet(spec.setId);
  if (!setDef) {
    return { ok: false, reason: `Unknown place "${spec.setId}".` };
  }
  if (!setDef.hours.includes(hour)) {
    return {
      ok: false,
      reason: `${setDef.name} only supports: ${setDef.hours.join(', ')}.`,
    };
  }
  const next = cloneSpec(spec);
  next.hour = hour;
  return { ok: true, spec: next, evaluation: evaluateSpec(next) };
}

export function applySetChange(spec: ShortSpec, setId: string): EditResult {
  const setDef = findSet(setId);
  if (!setDef) {
    return { ok: false, reason: `Unknown place "${setId}".` };
  }
  const next = cloneSpec(spec);
  next.setId = setId;
  next.hour = setDef.hours.includes(spec.hour as SetHour)
    ? spec.hour
    : setDef.hours[0];

  const valIssues = validateSpec(next);
  const errors = valIssues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    return {
      ok: false,
      reason: `This script's positions don't fit ${setDef.name}. Regenerate to change place.`,
    };
  }

  return { ok: true, spec: next, evaluation: evaluateSpec(next) };
}

export function getCompatibleSetsForSpec(spec: ShortSpec): string[] {
  return listRegisteredSetIds().filter((setId) => {
    if (setId === spec.setId) return true;
    return applySetChange(spec, setId).ok;
  });
}
