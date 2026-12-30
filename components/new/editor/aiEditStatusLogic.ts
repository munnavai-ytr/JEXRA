export const STILL_WORKING_AFTER_SEC = 20;

export interface StatusStepLike {
  label: string;
}

export interface PickStatusTextParams {
  phase: 'routing' | 'applying';
  statusDetail?: string;
  steps?: readonly StatusStepLike[];
  activeStepIndex?: number;
  completedSteps?: number;
  elapsedSameTextSec?: number;
}

export function pickBaseStatusText({
  phase,
  statusDetail,
  steps = [],
  activeStepIndex = -1,
  completedSteps = 0,
}: Omit<PickStatusTextParams, 'elapsedSameTextSec'>): string {
  if (phase === 'routing') {
    return 'Reading your request';
  }

  const detail = statusDetail?.trim();
  if (detail) {
    return detail;
  }

  if (steps.length > 0) {
    const rawIndex = activeStepIndex >= 0 ? activeStepIndex : completedSteps;
    const safeIndex = Math.max(0, Math.min(steps.length - 1, rawIndex));
    return steps[safeIndex]?.label ?? '';
  }

  return '';
}

export function pickStatusText(params: PickStatusTextParams): string {
  const base = pickBaseStatusText(params);
  if (!base) return '';

  const elapsed = params.elapsedSameTextSec;
  if (
    typeof elapsed === 'number' &&
    Number.isFinite(elapsed) &&
    elapsed >= STILL_WORKING_AFTER_SEC
  ) {
    return `${base} · still working`;
  }

  return base;
}
