import type { ChangePlan } from './changePlan';

export const AUTO_APPLY_FREE_EDITS = true;

export const MAX_AUTO_APPLY_TOUCHED_SCENES = 2;

export function needsApproval(
  plan: ChangePlan,
  opts?: { autoApplyFreeEdits?: boolean }
): boolean {
  const autoApplyEnabled = opts?.autoApplyFreeEdits ?? AUTO_APPLY_FREE_EDITS;
  if (!autoApplyEnabled) return true;
  if (plan.blocked) return true;
  if (plan.aiCallsRange[1] > 0) return true;
  if (plan.voiceCreditsCount > 0) return true;

  const rebuildsOrCosts = plan.executionSteps.some(
    (step) =>
      step.kind === 'redo_scene' ||
      step.kind === 'revise_plan' ||
      step.kind === 'rebuild_video' ||
      step.kind === 'update_voice'
  );
  if (rebuildsOrCosts) return true;

  const touchedScenes = plan.touchedSceneCount ?? 0;
  if (touchedScenes > MAX_AUTO_APPLY_TOUCHED_SCENES) return true;

  return false;
}
