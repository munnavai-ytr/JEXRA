import { lintPlan } from '@/lib/engine/plan/lint';
import type { VideoPlan } from '@/lib/engine/plan/types';
import type { PackV1 } from '../types';

export interface PackScoreCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface PackScoreResult {
  checks: PackScoreCheck[];
}

function roundOne(value: number): number {
  return Math.round(value * 10) / 10;
}

function checkDuration(plan: VideoPlan, pack: PackV1): PackScoreCheck {
  const actual = roundOne(plan.beats.reduce((sum, b) => sum + b.seconds, 0));
  const target = pack.defaults.durationSec;

  if (target === null) {
    return {
      label: 'Duration',
      ok: true,
      detail: `${actual}s total (no fixed target duration in this video type).`,
    };
  }

  const low = roundOne(target * 0.75);
  const high = roundOne(target * 1.25);
  const ok = actual >= low && actual <= high;

  return {
    label: 'Duration',
    ok,
    detail: ok
      ? `${actual}s total (within ${low}–${high}s target range for ${target}s).`
      : `${actual}s total is outside ${low}–${high}s (±25% of ${target}s).`,
  };
}

function checkPacing(plan: VideoPlan, pack: PackV1): PackScoreCheck {
  const total = plan.beats.reduce((sum, b) => sum + b.seconds, 0);
  const avg = plan.beats.length > 0 ? roundOne(total / plan.beats.length) : 0;
  const target = pack.defaults.pacing;

  if (target === null) {
    return {
      label: 'Pacing',
      ok: true,
      detail: `${avg}s per beat on average (no fixed pacing target).`,
    };
  }

  const ok =
    target === 'fast'
      ? avg <= 3
      : target === 'medium'
        ? avg >= 3 && avg <= 5
        : avg >= 5;

  const expected =
    target === 'fast' ? '≤ 3s' : target === 'medium' ? '3–5s' : '≥ 5s';

  return {
    label: 'Pacing',
    ok,
    detail: ok
      ? `${avg}s average beat matches ${target} pacing (${expected}).`
      : `${avg}s average beat does not match ${target} pacing (${expected}).`,
  };
}

function checkStructureShares(plan: VideoPlan, pack: PackV1): PackScoreCheck {
  const structure = pack.plan.structure;
  if (structure.length === 0) {
    return {
      label: 'Structure balance',
      ok: true,
      detail: 'No fixed structure ratios defined for this video type.',
    };
  }

  const totalSec = plan.beats.reduce((sum, b) => sum + b.seconds, 0);
  if (totalSec <= 0 || plan.beats.length === 0) {
    return {
      label: 'Structure balance',
      ok: false,
      detail: 'Plan has no beat duration to compare against structure shares.',
    };
  }

  const roleCount = structure.length;
  const beatCount = plan.beats.length;
  const actualSecByRole = new Array<number>(roleCount).fill(0);

  // Map beats to structure roles in order by comparing each beat's midpoint
  // against the target cumulative share bands.
  const cumulativeTargets: number[] = [];
  let targetRunning = 0;
  for (let r = 0; r < roleCount; r += 1) {
    targetRunning += structure[r].share / 100;
    cumulativeTargets.push(targetRunning);
  }

  let elapsed = 0;
  for (let i = 0; i < beatCount; i += 1) {
    const beatSec = plan.beats[i].seconds;
    const midpoint = (elapsed + beatSec / 2) / totalSec;
    elapsed += beatSec;

    let roleIdx = roleCount - 1;
    for (let r = 0; r < roleCount; r += 1) {
      if (midpoint <= cumulativeTargets[r] + 1e-6) {
        roleIdx = r;
        break;
      }
    }
    actualSecByRole[roleIdx] += beatSec;
  }

  const mismatches: string[] = [];
  const summaryParts: string[] = [];

  for (let r = 0; r < roleCount; r += 1) {
    const targetPct = structure[r].share;
    const actualPct = Math.round((actualSecByRole[r] / totalSec) * 100);
    const diff = Math.abs(actualPct - targetPct);
    summaryParts.push(`${structure[r].role} ${actualPct}%/${targetPct}%`);
    if (diff > 12) {
      mismatches.push(`${structure[r].role} is ${actualPct}% (target ${targetPct}%)`);
    }
  }

  return {
    label: 'Structure balance',
    ok: mismatches.length === 0,
    detail:
      mismatches.length === 0
        ? `Matches within ±12 pts (${summaryParts.join(', ')}).`
        : mismatches.join('; '),
  };
}

/**
 * Pure scorer checking how closely a generated test plan follows a pack.
 */
export function scorePlanAgainstPack(plan: VideoPlan, pack: PackV1): PackScoreResult {
  const lintWarnings = lintPlan(plan);
  const hasNoHook = lintWarnings.some((w) => w.code === 'no_hook');
  const textWarnings = lintWarnings.filter((w) => w.code === 'on_screen_text');

  return {
    checks: [
      checkDuration(plan, pack),
      checkPacing(plan, pack),
      {
        label: 'Opening hook',
        ok: !hasNoHook,
        detail: hasNoHook
          ? 'Beat 1 is too long or lacks a clear opening hook.'
          : 'Beat 1 opens with a tight hook.',
      },
      checkStructureShares(plan, pack),
      {
        label: 'No on-screen text',
        ok: textWarnings.length === 0,
        detail:
          textWarnings.length === 0
            ? 'Visuals stay clean and text-free.'
            : `${textWarnings.length} on-screen text warning${textWarnings.length === 1 ? '' : 's'} found.`,
      },
    ],
  };
}
