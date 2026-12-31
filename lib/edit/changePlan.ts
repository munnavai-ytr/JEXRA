import { buildNarrationScript, clampVoiceSpeed, estimateCredits } from '@/lib/connections/elevenlabs/cost';
import { createRegistry, registerCoreModules, type ModuleRegistry, type VideoSpec } from '@/lib/engine';
import { estimateSpeechSeconds, type VideoPlan } from '@/lib/engine/plan';
import type { VoiceChoiceMode } from '@/lib/newProject/voiceChoice';
import {
  AI_ACCESS,
  getBlockedActionArea,
  type AiAccessConfig,
} from './aiAccess';
import { getEditMessages } from './messages';
import { findNarrationSafetyIssue } from './safety';
import { applyCaptionOps } from './captionOps';
import { isNoopChange } from './noop';
import { applyPatchOps, describePatchOp } from './patchOps';
import { EDIT_LIMITS, type EditIntent } from './types';

export type ChangeStepKind =
  | 'patch_spec'
  | 'redo_scene'
  | 'rewrite_narration'
  | 'update_voice'
  | 'update_captions'
  | 'revise_plan'
  | 'rebuild_video';

export interface ChangeExecutionStep {
  kind: ChangeStepKind;
  label: string;
  beatId?: string;
  mode?: 'amend' | 'rebuild';
}

export interface ChangePlan {
  title: string;
  summaryLine: string;
  steps: string[];
  executionSteps: ChangeExecutionStep[];
  firstChangedBeatId?: string;
  aiCallsRange: [number, number];
  aiCallsText: string;
  voiceCreditsCount: number;
  voiceCostText: string;
  warnings: string[];
  touchedSceneCount?: number;
  blocked: boolean;
  blockedReason?: string;
}

export interface BuildChangePlanState {
  plan: VideoPlan;
  spec: VideoSpec;
  voiceMode: VoiceChoiceMode;
  elevenConnected: boolean;
  elevenMaxChars?: number;
  aiVoiceSpeed: number;
  currentVoiceId?: string;
  currentVoiceName?: string;
  skipReviseForPlanChange?: boolean;
  registry?: ModuleRegistry;
  aiAccess?: AiAccessConfig;
}

function formatAiCallsText(minCalls: number, maxCalls: number): string {
  if (minCalls === 0 && maxCalls === 0) return '0 AI calls (free)';
  if (minCalls === maxCalls) {
    return minCalls === 1 ? 'About 1 AI call' : `About ${minCalls} AI calls`;
  }
  return `About ${minCalls}–${maxCalls} AI calls`;
}

function sceneLabel(plan: VideoPlan, beatId: string): string {
  const idx = plan.beats.findIndex((b) => b.id === beatId);
  const beat = idx >= 0 ? plan.beats[idx] : undefined;
  const num = idx >= 0 ? idx + 1 : 1;
  return beat ? `scene ${num} (${beat.title})` : `scene ${beatId}`;
}

export function buildChangePlan(
  intent: EditIntent,
  state: BuildChangePlanState
): ChangePlan {
  const beatById = new Map(state.plan.beats.map((b, i) => [b.id, { beat: b, index: i }]));
  const totalScenes = state.plan.beats.length;
  const warnings: string[] = [];

  const msgs = getEditMessages(state.plan.language);

  const blockedArea = getBlockedActionArea(intent.action, state.aiAccess ?? AI_ACCESS);
  if (blockedArea) {
    const reason = msgs.couldntUnderstand;
    return {
      title: "I can't do that one",
      summaryLine: intent.summary || reason,
      steps: [],
      executionSteps: [],
      aiCallsRange: [0, 0],
      aiCallsText: formatAiCallsText(0, 0),
      voiceCreditsCount: 0,
      voiceCostText: 'No credits used',
      warnings: [],
      blocked: true,
      blockedReason: reason,
    };
  }

  if (intent.action === 'unsupported') {
    const reason = intent.reason?.trim() || msgs.couldntDoThat;
    return {
      title: "I can't do that one",
      summaryLine: intent.summary || reason,
      steps: [],
      executionSteps: [],
      aiCallsRange: [0, 0],
      aiCallsText: formatAiCallsText(0, 0),
      voiceCreditsCount: 0,
      voiceCostText: 'No credits used',
      warnings: [],
      blocked: true,
      blockedReason: reason,
    };
  }

  if (intent.action === 'clarify') {
    return {
      title: 'Quick question',
      summaryLine: intent.summary || 'Pick what you meant',
      steps: [],
      executionSteps: [],
      aiCallsRange: [0, 0],
      aiCallsText: formatAiCallsText(0, 0),
      voiceCreditsCount: 0,
      voiceCostText: 'No credits used yet',
      warnings: [],
      blocked: false,
    };
  }

  if (intent.action === 'patch_spec') {
    const ops = intent.ops ?? [];
    if (ops.length === 0) {
      return {
        title: 'Nothing changed',
        summaryLine: intent.summary || 'No direct edits to apply',
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: 'No rebuild · free',
        voiceCreditsCount: 0,
        voiceCostText: 'free',
        warnings: [],
        blocked: true,
        blockedReason: 'No valid direct edits were found for that request.',
      };
    }

    let reg = state.registry;
    if (!reg) {
      reg = createRegistry();
      registerCoreModules(reg);
    }
    const preview = applyPatchOps(state.spec, ops, reg);
    if (!preview.ok) {
      return {
        title: "Can't apply this edit",
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: 'No rebuild · free',
        voiceCreditsCount: 0,
        voiceCostText: 'free',
        warnings: [],
        blocked: true,
        blockedReason: preview.error || 'That edit could not be applied to this scene.',
      };
    }

    if (isNoopChange({ spec: state.spec }, { spec: preview.spec })) {
      return {
        title: 'Nothing changed',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: 'No rebuild · free',
        voiceCreditsCount: 0,
        voiceCostText: 'free',
        warnings: [],
        blocked: true,
        blockedReason: 'Nothing changed — the scene already matches that setting.',
      };
    }

    const fallbackSteps = ops.map((op) => describePatchOp(op, state.spec, state.plan)).slice(0, 4);
    if (ops.length > 4) {
      fallbackSteps[3] = `${fallbackSteps[3]} (+${ops.length - 4} more)`;
    }
    const stepLines =
      intent.plan && intent.plan.length > 0 ? intent.plan : fallbackSteps;
    const patchWarnings = [...preview.warnings];
    if (preview.skipped.length > 0) {
      patchWarnings.unshift(
        `${preview.skipped.length} edit${preview.skipped.length === 1 ? '' : 's'} skipped: ${preview.skipped[0].reason}`
      );
    }

    const firstSceneId = preview.touchedSceneIds[0];
    const firstScene = firstSceneId
      ? state.spec.scenes.find((s) => s.id === firstSceneId)
      : undefined;
    const firstChangedBeatId =
      firstScene?.beatId ??
      (firstSceneId && beatById.has(firstSceneId) ? firstSceneId : undefined);

    return {
      title: preview.applied.length === 1 ? preview.applied[0] : `Apply ${preview.applied.length} direct edits`,
      summaryLine: intent.summary,
      steps: stepLines,
      executionSteps: [
        {
          kind: 'patch_spec',
          ...(firstChangedBeatId ? { beatId: firstChangedBeatId } : {}),
          label: 'Applying edits…',
        },
      ],
      ...(firstChangedBeatId ? { firstChangedBeatId } : {}),
      aiCallsRange: [0, 0],
      aiCallsText: 'No rebuild · free',
      voiceCreditsCount: 0,
      voiceCostText: 'free',
      warnings: patchWarnings.slice(0, 4),
      touchedSceneCount: preview.touchedSceneIds.length,
      blocked: false,
    };
  }

  if (intent.action === 'redo_scenes') {
    const seen = new Set<string>();
    const validIds = intent.sceneIds.filter((id) => {
      if (seen.has(id) || !beatById.has(id)) return false;
      seen.add(id);
      return true;
    });
    const orderedIds = state.plan.beats
      .filter((b) => seen.has(b.id))
      .map((b) => b.id)
      .slice(0, EDIT_LIMITS.maxSceneIds);

    if (orderedIds.length === 0 || validIds.length === 0) {
      return {
        title: "Can't find that scene",
        summaryLine: intent.summary || 'Scene not found',
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'No credits used',
        warnings: [],
        blocked: true,
        blockedReason: 'Could not match that request to a scene in this video.',
      };
    }

    const isAmend =
      intent.mode === 'amend' ||
      (intent.mode !== 'rebuild' && Boolean(intent.instruction.trim()));
    const stepMode: 'amend' | 'rebuild' = isAmend ? 'amend' : 'rebuild';

    if (orderedIds.length > 3) {
      warnings.push(
        isAmend
          ? `This will change ${orderedIds.length} scenes.`
          : `This will rebuild ${orderedIds.length} scenes.`
      );
    }

    const executionSteps: ChangeExecutionStep[] = orderedIds.map((id) => {
      const idx = beatById.get(id)?.index ?? 0;
      const num = idx + 1;
      return {
        kind: 'redo_scene',
        beatId: id,
        mode: stepMode,
        label: isAmend ? `Changing scene ${num}…` : `Rebuild ${sceneLabel(state.plan, id)}`,
      };
    });

    const steps =
      orderedIds.length <= 3
        ? orderedIds.map((id) =>
            isAmend
              ? `Change ${sceneLabel(state.plan, id)}`
              : `Rebuild ${sceneLabel(state.plan, id)}`
          )
        : [
            `${isAmend ? 'Change' : 'Rebuild'} ${orderedIds.length} scenes (${orderedIds
              .map((id) => `#${(beatById.get(id)?.index ?? 0) + 1}`)
              .join(', ')})`,
          ];

    const minCalls = orderedIds.length;
    const maxCalls = orderedIds.length * 2;

    const title = isAmend
      ? orderedIds.length === 1
        ? 'Change 1 scene'
        : `Change ${orderedIds.length} scenes`
      : orderedIds.length === 1
        ? 'Redo 1 scene'
        : `Redo ${orderedIds.length} scenes`;

    return {
      title,
      summaryLine: intent.summary,
      steps: (intent.plan && intent.plan.length > 0 ? intent.plan : steps.slice(0, 4)),
      executionSteps,
      firstChangedBeatId: orderedIds[0],
      aiCallsRange: [minCalls, maxCalls],
      aiCallsText: formatAiCallsText(minCalls, maxCalls),
      voiceCreditsCount: 0,
      voiceCostText:
        state.voiceMode === 'ai' ? 'Free (voice already generated)' : 'No AI voice used',
      warnings,
      touchedSceneCount: orderedIds.length,
      blocked: false,
    };
  }

  if (intent.action === 'global_look') {
    const targets = state.plan.beats.slice(0, EDIT_LIMITS.maxSceneIds);
    if (targets.length === 0) {
      return {
        title: 'No scenes to update',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'No credits used',
        warnings: [],
        blocked: true,
        blockedReason: 'There are no scenes in this video yet.',
      };
    }

    if (targets.length > 3) {
      warnings.push(`This will rebuild ${targets.length} scenes.`);
    }

    const executionSteps: ChangeExecutionStep[] = targets.map((b, idx) => ({
      kind: 'redo_scene',
      beatId: b.id,
      label: `Update look for scene ${idx + 1} (${b.title})`,
    }));

    const minCalls = targets.length;
    const maxCalls = targets.length * 2;

    return {
      title: 'Update look across scenes',
      summaryLine: intent.summary,
      steps:
        intent.plan && intent.plan.length > 0
          ? intent.plan
          : [
              `Apply the new visual look across ${targets.length} scene${targets.length === 1 ? '' : 's'}`,
              'Keep existing voice, captions, and pacing unchanged',
            ],
      executionSteps,
      firstChangedBeatId: targets[0].id,
      aiCallsRange: [minCalls, maxCalls],
      aiCallsText: formatAiCallsText(minCalls, maxCalls),
      voiceCreditsCount: 0,
      voiceCostText:
        state.voiceMode === 'ai' ? 'Free (voice already generated)' : 'No AI voice used',
      warnings,
      touchedSceneCount: targets.length,
      blocked: false,
    };
  }

  if (intent.action === 'rewrite_narration') {
    const switchingToAi = state.voiceMode === 'upload' && Boolean(intent.switchToAiVoice);
    if (state.voiceMode === 'upload' && !switchingToAi) {
      return {
        title: 'Own voice cannot be rewritten by AI',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'No credits used',
        warnings: [],
        blocked: true,
        blockedReason:
          "Your own voice can't be rewritten cleanly — tell me if you want to switch to an AI voice for the new script.",
      };
    }

    const effectiveVoiceMode: VoiceChoiceMode = switchingToAi ? 'ai' : state.voiceMode;
    const targetLanguage = intent.language?.trim() || state.plan.language;

    const patches = intent.narration ?? [];
    if (patches.length === 0) {
      return {
        title: 'No lines to change',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'No credits used',
        warnings: [],
        blocked: true,
        blockedReason: 'Could not find which scene narration to update.',
      };
    }

    const askedForShorter =
      /\b(?:shorter|short|shorten|trim)\b|কমাও|ছোট/i.test(intent.instruction);
    let hasMuchShorterLine = false;

    const patchMap = new Map<string, string>();
    for (const patch of patches) {
      const info = beatById.get(patch.beatId);
      if (!info) {
        return {
          title: 'Unknown scene',
          summaryLine: intent.summary,
          steps: [],
          executionSteps: [],
          aiCallsRange: [0, 0],
          aiCallsText: formatAiCallsText(0, 0),
          voiceCreditsCount: 0,
          voiceCostText: 'No credits used',
          warnings: [],
          blocked: true,
          blockedReason: `Scene "${patch.beatId}" was not found in this video.`,
        };
      }
      const cleanText = patch.text.trim();
      const safetyIssue = findNarrationSafetyIssue(cleanText);
      if (safetyIssue) {
        return {
          title: 'Line uses an unsupported element',
          summaryLine: intent.summary,
          steps: [],
          executionSteps: [],
          aiCallsRange: [0, 0],
          aiCallsText: formatAiCallsText(0, 0),
          voiceCreditsCount: 0,
          voiceCostText: 'No credits used',
          warnings: [],
          blocked: true,
          blockedReason: safetyIssue,
        };
      }
      if (cleanText.length > 320) {
        return {
          title: 'Rewritten line is too long',
          summaryLine: intent.summary,
          steps: [],
          executionSteps: [],
          aiCallsRange: [0, 0],
          aiCallsText: formatAiCallsText(0, 0),
          voiceCreditsCount: 0,
          voiceCostText: 'No credits used',
          warnings: [],
          blocked: true,
          blockedReason: `Scene ${info.index + 1}'s new line is over 320 characters. Make it shorter.`,
        };
      }
      patchMap.set(patch.beatId, cleanText);

      const origLen = info.beat.narration.trim().length;
      if (!askedForShorter && origLen > 0 && cleanText.length < origLen * 0.4) {
        hasMuchShorterLine = true;
      }

      const oldSec = estimateSpeechSeconds(info.beat.narration, state.plan.language);
      const newSec = estimateSpeechSeconds(cleanText, targetLanguage);
      if (oldSec >= 1.5 && newSec > oldSec * 1.2) {
        warnings.push(
          `Scene ${info.index + 1} line grows from ~${oldSec.toFixed(1)}s to ~${newSec.toFixed(1)}s; scene timing will adjust.`
        );
      }
    }

    if (hasMuchShorterLine) {
      warnings.push('Some lines became much shorter than the original.');
    }

    const updatedBeats = state.plan.beats.map((b) =>
      patchMap.has(b.id) ? { ...b, narration: patchMap.get(b.id)! } : b
    );
    const totalEstimatedSpeech = updatedBeats.reduce(
      (sum, b) => sum + estimateSpeechSeconds(b.narration, targetLanguage),
      0
    );
    if (totalEstimatedSpeech > 58) {
      return {
        title: 'Narration would be too long',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'No credits used',
        warnings: [],
        blocked: true,
        blockedReason: 'The updated narration would push this video over the 60 s limit.',
      };
    }

    const oldScript = buildNarrationScript(state.plan.beats);
    const newScript = buildNarrationScript(updatedBeats);
    const firstChangedBeatId = state.plan.beats.find((b) => patchMap.has(b.id))?.id;

    if (effectiveVoiceMode === 'ai') {
      if (!state.elevenConnected) {
        return {
          title: 'Connect ElevenLabs first',
          summaryLine: intent.summary,
          steps: [],
          executionSteps: [],
          aiCallsRange: [0, 0],
          aiCallsText: formatAiCallsText(0, 0),
          voiceCreditsCount: 0,
          voiceCostText: 'ElevenLabs not connected',
          warnings: [],
          blocked: true,
          blockedReason: 'Connect ElevenLabs in Settings before updating AI narration.',
        };
      }

      const creditEst = estimateCredits(newScript, state.elevenMaxChars);
      if (creditEst.overLimit) {
        return {
          title: 'Script exceeds character limit',
          summaryLine: intent.summary,
          steps: [],
          executionSteps: [],
          aiCallsRange: [0, 0],
          aiCallsText: formatAiCallsText(0, 0),
          voiceCreditsCount: 0,
          voiceCostText: 'Over limit',
          warnings: [],
          blocked: true,
          blockedReason: `Full narration is ${creditEst.chars} characters (limit ${creditEst.maxChars}).`,
        };
      }

      const voiceAlreadyMatches =
        !switchingToAi &&
        targetLanguage === state.plan.language &&
        newScript === oldScript &&
        Boolean(state.spec.audio.voice);

      const lineBullets = Array.from(patchMap.keys())
        .slice(0, 2)
        .map((id) => `Update wording in ${sceneLabel(state.plan, id)}`);
      if (patchMap.size > 2) {
        lineBullets.push(`Update wording in ${patchMap.size - 2} more scene(s)`);
      }

      const fallbackSteps = [
        ...lineBullets,
        switchingToAi
          ? 'Switch to AI voice and re-sync captions'
          : voiceAlreadyMatches
            ? 'Reuse existing AI voice & sync captions'
            : 'Regenerate AI voice and re-sync captions',
      ].slice(0, 4);

      return {
        title: 'Update narration & voice',
        summaryLine: intent.summary,
        steps:
          intent.plan && intent.plan.length > 0 ? intent.plan : fallbackSteps,
        executionSteps: [
          {
            kind: 'rewrite_narration',
            beatId: firstChangedBeatId,
            label: 'Updating narration text…',
          },
          {
            kind: 'update_voice',
            beatId: firstChangedBeatId,
            label: 'Regenerating AI voice…',
          },
        ],
        firstChangedBeatId,
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: voiceAlreadyMatches ? 0 : creditEst.chars,
        voiceCostText: voiceAlreadyMatches
          ? 'Free (voice already generated)'
          : `Uses ElevenLabs credits (${creditEst.label})`,
        warnings,
        touchedSceneCount: 0,
        blocked: false,
      };
    }

    // voiceMode === 'none'
    const fallbackNoneSteps = [
      `Update wording in ${patchMap.size} scene${patchMap.size === 1 ? '' : 's'}`,
      'Re-time on-screen captions cleanly',
    ];
    return {
      title: 'Update captions',
      summaryLine: intent.summary,
      steps:
        intent.plan && intent.plan.length > 0 ? intent.plan : fallbackNoneSteps,
      executionSteps: [
        {
          kind: 'rewrite_narration',
          beatId: firstChangedBeatId,
          label: 'Updating caption text…',
        },
      ],
      firstChangedBeatId,
      aiCallsRange: [0, 0],
      aiCallsText: formatAiCallsText(0, 0),
      voiceCreditsCount: 0,
      voiceCostText: 'No AI voice used',
      warnings,
      touchedSceneCount: 0,
      blocked: false,
    };
  }

  if (intent.action === 'voice_settings') {
    if (state.voiceMode !== 'ai') {
      return {
        title: 'AI voice settings unavailable',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'No credits used',
        warnings: [],
        blocked: true,
        blockedReason:
          state.voiceMode === 'upload'
            ? 'AI voice speed and voice presets only apply when using an AI voice.'
            : "This video doesn't have an AI voice track to adjust yet.",
      };
    }

    if (!state.elevenConnected) {
      return {
        title: 'Connect ElevenLabs first',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'ElevenLabs not connected',
        warnings: [],
        blocked: true,
        blockedReason: 'Connect ElevenLabs in Settings before changing AI voice settings.',
      };
    }

    const nextSpeed = clampVoiceSpeed(intent.voice?.speed ?? state.aiVoiceSpeed);
    const nextVoiceId = intent.voice?.voiceId ?? state.currentVoiceId;
    const sameAsCurrent =
      !intent.voice?.regenerate &&
      nextSpeed === clampVoiceSpeed(state.aiVoiceSpeed) &&
      (!nextVoiceId || nextVoiceId === state.currentVoiceId) &&
      Boolean(state.spec.audio.voice);

    const script = buildNarrationScript(state.plan.beats);
    const creditEst = estimateCredits(script, state.elevenMaxChars);

    if (!sameAsCurrent && creditEst.overLimit) {
      return {
        title: 'Script exceeds character limit',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'Over limit',
        warnings: [],
        blocked: true,
        blockedReason: `Narration is ${creditEst.chars} characters (limit ${creditEst.maxChars}).`,
      };
    }

    const stepDetails: string[] = [];
    if (nextSpeed !== clampVoiceSpeed(state.aiVoiceSpeed)) {
      stepDetails.push(`Set AI voice speed to ${nextSpeed}x`);
    } else if (intent.voice?.voiceId && intent.voice.voiceId !== state.currentVoiceId) {
      stepDetails.push('Switch to the requested ElevenLabs voice');
    } else {
      stepDetails.push('Regenerate AI voice narration');
    }
    stepDetails.push('Re-sync scenes and word captions to the new timing');

    return {
      title: 'Update AI voice',
      summaryLine: intent.summary,
      steps: intent.plan && intent.plan.length > 0 ? intent.plan : stepDetails,
      executionSteps: [
        {
          kind: 'update_voice',
          label: sameAsCurrent ? 'Checking voice timing…' : 'Generating AI voice…',
        },
      ],
      aiCallsRange: [0, 0],
      aiCallsText: formatAiCallsText(0, 0),
      voiceCreditsCount: sameAsCurrent ? 0 : creditEst.chars,
      voiceCostText: sameAsCurrent
        ? 'Free (voice already generated)'
        : `Uses ElevenLabs credits (${creditEst.label})`,
      warnings,
      touchedSceneCount: 0,
      blocked: false,
    };
  }

  if (intent.action === 'caption_edit' || intent.action === 'caption_add') {
    const ops = intent.captions ?? [];
    if (ops.length === 0) {
      return {
        title: 'No caption changes',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'free',
        warnings: [],
        blocked: true,
        blockedReason: 'Could not find which caption to update.',
      };
    }

    const totalDur = state.spec.scenes.reduce((sum, s) => sum + s.dur, 0);
    const preview = applyCaptionOps(state.spec.captions, ops, {
      durationSec: totalDur > 0 ? totalDur : state.spec.meta.durationSec,
    });
    if (!preview.ok) {
      return {
        title: preview.overlap ? 'Caption overlaps existing text' : "Can't update captions",
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'free',
        warnings: [],
        blocked: true,
        blockedReason: preview.error || 'Caption change could not be validated.',
      };
    }

    const allRedundant =
      (preview.redundantCount ?? 0) >= (preview.totalCount ?? ops.length) &&
      isNoopChange(
        { spec: state.spec },
        { spec: { ...state.spec, captions: preview.captions } }
      );
    if (allRedundant) {
      return {
        title: 'Nothing changed',
        summaryLine: intent.summary,
        steps: [],
        executionSteps: [],
        aiCallsRange: [0, 0],
        aiCallsText: formatAiCallsText(0, 0),
        voiceCreditsCount: 0,
        voiceCostText: 'free',
        warnings: [],
        blocked: true,
        blockedReason: preview.redundantReason
          ? `Nothing changed — ${preview.redundantReason}.`
          : 'Nothing changed — those captions already match.',
      };
    }

    if ((preview.redundantCount ?? 0) > 0) {
      warnings.push('Some edits already match the current captions.');
    }

    if (state.voiceMode !== 'none') {
      warnings.push('If you re-sync or regenerate voice later, manual caption edits may reset.');
    }

    return {
      title: intent.action === 'caption_add' ? 'Add caption' : 'Update captions',
      summaryLine: intent.summary,
      steps: [
        ops.length === 1
          ? 'Apply 1 caption update directly'
          : `Apply ${ops.length} caption updates directly`,
        'Keep voice audio and 3D scenes untouched',
      ],
      executionSteps: [
        {
          kind: 'update_captions',
          label: 'Updating captions…',
        },
      ],
      aiCallsRange: [0, 0],
      aiCallsText: formatAiCallsText(0, 0),
      voiceCreditsCount: 0,
      voiceCostText: 'free',
      warnings,
      blocked: false,
    };
  }

  // plan_change
  const skipRevise = Boolean(state.skipReviseForPlanChange);
  const steps: string[] = [];
  const executionSteps: ChangeExecutionStep[] = [];
  if (!skipRevise) {
    steps.push('Revise the video plan to match your request');
    executionSteps.push({
      kind: 'revise_plan',
      label: 'Revising the plan…',
    });
  }
  steps.push(`Rebuild all ${totalScenes} scenes from the plan`);
  executionSteps.push({
    kind: 'rebuild_video',
    label: `Rebuilding ${totalScenes} scenes…`,
  });

  let voiceCreditsCount = 0;
  let voiceCostText = 'No AI voice used';
  if (state.voiceMode === 'ai') {
    const script = buildNarrationScript(state.plan.beats);
    const creditEst = estimateCredits(script, state.elevenMaxChars);
    voiceCreditsCount = creditEst.chars;
    voiceCostText = state.elevenConnected
      ? `Uses ElevenLabs credits (${creditEst.label})`
      : 'Connect ElevenLabs to re-add AI voice';
    steps.push('Regenerate AI voice and captions');
  } else if (state.voiceMode === 'upload') {
    steps.push('Re-sync your voice recording to the new scenes');
    voiceCostText = 'Free (uses your uploaded voice)';
  }

  const minCalls = skipRevise ? Math.max(1, Math.ceil(totalScenes / 3)) : Math.max(2, totalScenes + 1);
  const maxCalls = skipRevise ? Math.max(2, totalScenes * 2 + 1) : Math.max(4, totalScenes * 2 + 2);
  warnings.push('This rebuilds the whole video.');

  return {
    title: skipRevise ? 'Regenerate all scenes' : 'Update plan & rebuild video',
    summaryLine: intent.summary,
    steps: intent.plan && intent.plan.length > 0 ? intent.plan : steps.slice(0, 4),
    executionSteps,
    aiCallsRange: [minCalls, maxCalls],
    aiCallsText: formatAiCallsText(minCalls, maxCalls),
    voiceCreditsCount,
    voiceCostText,
    warnings,
    touchedSceneCount: totalScenes,
    blocked: false,
  };
}
