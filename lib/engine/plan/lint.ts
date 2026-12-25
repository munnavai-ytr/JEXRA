import { estimateSpeechSeconds, PLAN_LIMITS, PlanLintWarning, VideoPlan } from './types';

const ON_SCREEN_TEXT_PATTERNS: readonly RegExp[] = [
  /\btitle\s+cards?\b/i,
  /\btext\s+overlays?\b/i,
  /\bon[- ]screen\s+texts?\b/i,
  /\blabels?\s+reading\b/i,
  /\bcaptions?\s+reading\b/i,
  /\bsubtitles?\b/i,
  /\blower\s+thirds?\b/i,
  /\bheadline\s+text\b/i,
  /\btext\s+saying\b/i,
  /\bwords?\s+appear(?:s|ing)?\b/i,
  /\bbanner\s+text\b/i,
  /\bfloating\s+text\b/i,
];

function containsOnScreenTextPhrase(text: string | undefined): string | null {
  if (!text) return null;
  for (const pat of ON_SCREEN_TEXT_PATTERNS) {
    const match = text.match(pat);
    if (match) return match[0];
  }
  return null;
}

export function lintPlan(plan: VideoPlan): PlanLintWarning[] {
  const warnings: PlanLintWarning[] = [];

  // 1. On-screen text checks (only spoken captions are allowed later by the engine).
  const lookHit = containsOnScreenTextPhrase(plan.style.look);
  if (lookHit) {
    warnings.push({
      code: 'on_screen_text',
      message: `Style look mentions on-screen text ("${lookHit}"). Remove it — only spoken captions are added later.`,
    });
  }

  for (const beat of plan.beats) {
    const visualHit = containsOnScreenTextPhrase(beat.visuals);
    if (visualHit) {
      warnings.push({
        code: 'on_screen_text',
        beatId: beat.id,
        message: `Beat ${beat.id.toUpperCase()} visuals mention on-screen text ("${visualHit}"). Use visuals and action instead.`,
      });
    }
    const cameraHit = containsOnScreenTextPhrase(beat.camera);
    if (cameraHit) {
      warnings.push({
        code: 'on_screen_text',
        beatId: beat.id,
        message: `Beat ${beat.id.toUpperCase()} camera mentions on-screen text ("${cameraHit}").`,
      });
    }
  }

  // 2. Hook check on beat 1.
  const firstBeat = plan.beats[0];
  if (firstBeat) {
    const hookSpeech = firstBeat.narration
      ? estimateSpeechSeconds(firstBeat.narration, plan.language)
      : 0;
    if (hookSpeech > 4.5) {
      warnings.push({
        code: 'no_hook',
        beatId: firstBeat.id,
        message: 'Beat 1 narration is long for a hook — aim for 3s or less to grab attention early.',
      });
    } else if (!firstBeat.narration.trim() && firstBeat.visuals.trim().length < 18) {
      warnings.push({
        code: 'no_hook',
        beatId: firstBeat.id,
        message: 'Beat 1 lacks a strong opening hook or striking visual.',
      });
    }
  }

  // 3. Payoff / closing beat check.
  const lastBeat = plan.beats[plan.beats.length - 1];
  if (lastBeat) {
    if (!lastBeat.narration.trim() && lastBeat.visuals.trim().length < 20) {
      warnings.push({
        code: 'no_payoff',
        beatId: lastBeat.id,
        message: 'The final beat feels incomplete — add a clear payoff or closing moment.',
      });
    }
  }

  // 4. Pacing variety check (flag when 3+ beats all share the exact same length).
  if (plan.beats.length >= 3) {
    const uniqueLengths = new Set(plan.beats.map((b) => b.seconds));
    if (uniqueLengths.size === 1) {
      warnings.push({
        code: 'uniform_pacing',
        message: `All ${plan.beats.length} beats are the exact same length (${plan.beats[0].seconds}s). Varying beat lengths improves pacing.`,
      });
    }
  }

  // 5. Narration/seconds mismatch > 40%.
  for (let i = 0; i < plan.beats.length; i += 1) {
    const beat = plan.beats[i];
    if (!beat.narration.trim()) continue;
    const est = estimateSpeechSeconds(beat.narration, plan.language);
    const ratioDiff = Math.abs(est - beat.seconds) / Math.max(0.1, beat.seconds);
    if (ratioDiff > 0.4) {
      warnings.push({
        code: 'narration_mismatch',
        beatId: beat.id,
        message:
          est > beat.seconds
            ? `Beat ${i + 1} narration (~${est}s) is longer than its ${beat.seconds}s slot.`
            : `Beat ${i + 1} narration (~${est}s) is much shorter than its ${beat.seconds}s slot.`,
      });
    }
  }

  // 6. Characters flag without explanation.
  if (plan.needs.characters && !plan.needs.charactersNote?.trim()) {
    warnings.push({
      code: 'characters_note_missing',
      message: 'Characters are enabled, but no note explains who or what is needed.',
    });
  }

  return warnings;
}

export function getBlockingPlanErrors(plan: VideoPlan): string[] {
  const errors: string[] = [];
  const totalSec = Math.round(plan.beats.reduce((s, b) => s + b.seconds, 0) * 10) / 10;

  if (plan.beats.length < PLAN_LIMITS.minBeats) {
    errors.push(`Add at least ${PLAN_LIMITS.minBeats} beats.`);
  }
  if (plan.beats.length > PLAN_LIMITS.maxBeats) {
    errors.push(`Keep the plan at ${PLAN_LIMITS.maxBeats} beats or fewer.`);
  }
  if (totalSec > PLAN_LIMITS.maxSeconds) {
    errors.push(`Total length (${totalSec}s) exceeds the ${PLAN_LIMITS.maxSeconds}s limit.`);
  }
  if (totalSec < PLAN_LIMITS.minSeconds) {
    errors.push(`Total length (${totalSec}s) is below the ${PLAN_LIMITS.minSeconds}s minimum.`);
  }
  if (
    plan.needs.voice !== 'none' &&
    plan.beats.every((b) => b.narration.trim().length === 0)
  ) {
    errors.push('Every beat has empty narration. Add narration or switch Voice to None.');
  }

  return errors;
}
