'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileText, Sparkles } from 'lucide-react';
import {
  alignFromCharTimings,
  alignNarration,
  amendScene,
  buildEnvelope,
  clearVoice,
  createRegistry,
  detectSpeech,
  DIRECTOR_PROMPT_VERSION,
  directVideo,
  estimateCaptionWords,
  redoScene,
  registerCoreModules,
  retimeSpec,
  updateVoiceFade,
  updateVoiceSync,
  validateSpec,
  type CaptionWord,
  type DirectedScene,
  type DirectorStage,
  type ElevenCharAlignment,
  type VideoSpec,
  type VoiceRejectReason,
} from '@/lib/engine';
import { decodeVoiceFile, decodeVoicePeaks } from '@/lib/audio/decode';
import { deleteVoice, getVoice, migrateVoiceScope, putVoice } from '@/lib/audio/voiceStore';

const VOICE_SAVE_ERROR_TITLE =
  'Voice could not be saved on this device. Free some storage and try again.';
import {
  getCachedAiVoice,
  putCachedAiVoice,
} from '@/lib/connections/browser/aiVoiceCache';
import { ensureFreshCredentials } from '@/lib/connections/elevenlabs/oauth/browser/tokenStore';
import {
  listModels,
  listVoices,
  textToSpeechWithTimestamps,
} from '@/lib/connections/elevenlabs/browser/api';
import { buildNarrationScript, clampVoiceSpeed } from '@/lib/connections/elevenlabs/cost';
import { ConnectionError } from '@/lib/connections/elevenlabs/errors';
import { detectLanguage } from '@/lib/connections/elevenlabs/language';
import { pickTtsModel } from '@/lib/connections/elevenlabs/models';
import {
  appendChangeLogEntry,
  appendClarifyAnswerTurn,
  applyCaptionOps,
  applyPatchOps,
  beginAiActivityRun,
  buildChangePlan,
  buildEditContext,
  clearEditRedoStack,
  computeEditHistoryKey,
  createChangeLogEntry,
  createEditHistoryBuffer,
  DEFAULT_MAX_CLARIFY_ROUNDS,
  EDIT_LIMITS,
  endAiActivityRun,
  formatAmendBatchSummary,
  formatAmendSceneMessage,
  generateEditIdeas,
  getEditMessages,
  getPreservedAssetIdsFromHistory,
  isNoopChange,
  needsApproval,
  popLastEditRedoSnapshot,
  popLastEditSnapshot,
  preserveManualSettingsAfterAiEdit,
  publishLlmActivity,
  pushEditRedoSnapshot,
  pushEditSnapshot,
  routeEdit,
  setAiActivityStage,
  shouldCoalesceUndo,
  type CaptionEditOp,
  type ChangeLogEntry,
  type ChangeLogKind,
  type ChangePlan,
  type ClarifyTurn,
  type EditCaptionOp,
  type EditChatEvent,
  type EditHistoryBuffer,
  type EditIntent,
  type EditSnapshot,
  type EditSnapshotInput,
  type FixContext,
  type RecentChatTurn,
} from '@/lib/edit';
import {
  applyClipOp,
  type ClipOp,
  type ClipOpResult,
} from '@/lib/editor/clipOps';
import {
  applyVoiceClipOp,
  setVoiceClipFade,
  setVoiceClipGain,
  type VoiceClipOp,
  type VoiceClipOpResult,
} from '@/lib/editor/voiceClipOps';
import {
  applyWholeVideoSpeed,
  setAudioClipSpeed,
  setVideoClipSpeed,
  type SpeedOpResult,
} from '@/lib/editor/speedOps';
import { getSpecDurationSec } from '@/lib/editor/timeline';
import {
  buildConnectSettingsUrl,
  buildNewProjectResumeUrl,
  buildNewProjectReturnUrl,
} from '@/lib/connections/redirect';
import {
  installConnectionsWindowSync,
  isElevenMetaConnected,
  useConnectionsStore,
} from '@/lib/connections/useConnectionsStore';
import {
  diffPlans,
  getBlockingPlanErrors,
  normalizePlan,
  planVideo,
  revisePlan,
  type DurationPref,
  type VideoPlan,
} from '@/lib/engine/plan';
import { useAiStore } from '@/lib/ai/useAiStore';
import { makePackSnapshot } from '@/lib/packs/compose';
import { usePacksStore } from '@/lib/packs/usePacksStore';
import type { PackSnapshot } from '@/lib/packs/types';
import {
  clearPersistedDraft,
  composeReviseInstruction,
  INITIAL_NEW_PROJECT_STATE,
  newProjectReducer,
  PersistedDraft,
  readPersistedDraft,
  writePersistedDraft,
} from '@/lib/newProject/draftReducer';
import {
  createPostBuildVoiceState,
  postBuildVoiceReducer,
} from '@/lib/newProject/postBuildVoice';
import { buildPlanProjectPayload, readPlanFromProject } from '@/lib/newProject/projectPlan';
import {
  buildVideoProjectPayload,
  readVideoFromProject,
  type StoredBuildMeta,
} from '@/lib/newProject/projectVideo';
import {
  fromPlanVoice,
  lengthFromVoice,
  toPlanVoice,
  type VoiceChoiceMode,
} from '@/lib/newProject/voiceChoice';
import {
  readRememberedVoiceChoice,
  writeRememberedVoiceChoice,
} from '@/lib/newProject/voiceChoicePref';
import { createPlanLlmAdapter, mapLlmErrorToUiError } from '@/lib/planLlmAdapter';
import type { ProjectRecord } from '@/lib/types';
import { fetchAndMergeUserProjects, saveProjectWithLocalMirror } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { KeyPickerSheet } from '@/components/ai/KeyPickerSheet';
import { ModelPickerSheet } from '@/components/ai/ModelPickerSheet';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { BuildStep } from './BuildStep';
import { ConfirmPlanSheet } from './ConfirmPlanSheet';
import { IdeaStep } from './IdeaStep';
import { PlanErrorCard, type PlanErrorCardData } from './PlanErrorCard';
import { PlanningCard } from './PlanningCard';
import { PlanStep } from './PlanStep';
import { PlanStepper } from './PlanStepper';
import { PreviewStep } from './PreviewStep';
import type { ChangeSheetState } from './ChangeSheet';
import type {
  AiVoiceErrorState,
  GenerateAiVoiceRequest,
  VoiceErrorState,
  VoiceProcessingStage,
} from './VoiceCard';

function isAbortLike(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

function formatVoiceRejectText(reason: VoiceRejectReason, durationSec?: number): string {
  switch (reason) {
    case 'too_long': {
      const secs = durationSec !== undefined ? durationSec.toFixed(1) : '60+';
      return `Your voice is ${secs} s. JEXRA videos are up to 60 s right now — trim it and add again.`;
    }
    case 'too_short':
    case 'silent':
      return "We couldn't hear speech in this file.";
    case 'too_big':
      return 'This file is over 25 MB. Trim or compress it and try again.';
    case 'unsupported':
    default:
      return "This audio format isn't supported on this device. Try m4a, mp3 or wav.";
  }
}

type ActiveEditContext = {
  requestText?: string;
  clarifyHistory?: ClarifyTurn[];
  fixContext?: FixContext;
  recentTurns?: RecentChatTurn[];
  replaceExistingOnAdd?: boolean;
  intent: EditIntent;
  plan: ChangePlan;
  destructive?: boolean;
  skipRevise?: boolean;
  quiet?: boolean;
  showToast?: boolean;
  seek?: boolean;
  coalesceKey?: string;
  undoLabel?: string;
  costLine?: string;
  autoApplied?: boolean;
  snapshotPushed: boolean;
  completedSteps: number;
};

function computeSceneRange(
  plan: VideoPlan,
  spec: VideoSpec,
  beatId?: string
): { t0: number; t1: number; sceneIndex: number } | undefined {
  if (!beatId) return undefined;
  const idx = plan.beats.findIndex((b) => b.id === beatId);
  if (idx < 0 || !spec.scenes[idx]) return undefined;
  let t0 = 0;
  for (let i = 0; i < idx; i += 1) {
    t0 += spec.scenes[i]?.dur ?? 0;
  }
  const dur = Math.max(0.1, spec.scenes[idx]?.dur ?? 0.5);
  return { t0, t1: t0 + dur, sceneIndex: idx };
}

function deriveChangeLogMeta(
  intent: EditIntent,
  changePlan: ChangePlan,
  videoPlan: VideoPlan,
  spec: VideoSpec,
  fixContext?: FixContext,
  firstCaptionTime?: number
): {
  kind: ChangeLogKind;
  range?: { t0: number; t1: number; sceneIndex?: number };
} {
  const totalDur = spec.scenes.reduce((sum, s) => sum + s.dur, 0);
  if (intent.action === 'voice_settings') {
    return { kind: 'voice' };
  }
  if (intent.action === 'caption_edit' || intent.action === 'caption_add') {
    if (firstCaptionTime !== undefined && totalDur > 0) {
      const t0 = Math.max(0, Math.min(totalDur, firstCaptionTime));
      const t1 = Math.min(totalDur, Math.max(t0 + 0.5, t0 + 1.8));
      return {
        kind: 'caption',
        range: {
          t0,
          t1,
          ...(fixContext ? { sceneIndex: fixContext.sceneIndex } : {}),
        },
      };
    }
    if (fixContext) {
      const t0 = Math.max(0, Math.min(totalDur || fixContext.timeSec + 1, fixContext.timeSec));
      return {
        kind: 'caption',
        range: {
          t0,
          t1: Math.min(totalDur || t0 + 1.5, t0 + 1.5),
          sceneIndex: fixContext.sceneIndex,
        },
      };
    }
    return { kind: 'caption' };
  }
  if (intent.action === 'rewrite_narration') {
    const firstId = changePlan.firstChangedBeatId ?? intent.narration?.[0]?.beatId;
    return { kind: 'voice', range: computeSceneRange(videoPlan, spec, firstId) };
  }
  if (intent.action === 'patch_spec' && intent.ops && intent.ops.length > 0) {
    const allCaptions = intent.ops.every(
      (o) => o.op === 'set_caption_style' || o.op === 'set_caption_look'
    );
    if (allCaptions) return { kind: 'caption' };
    const allVoice = intent.ops.every(
      (o) => o.op === 'set_voice_volume' || o.op === 'set_voice_fade'
    );
    if (allVoice) return { kind: 'voice' };
  }
  if (intent.action === 'plan_change') {
    return { kind: 'plan' };
  }
  const firstId =
    changePlan.firstChangedBeatId ??
    intent.sceneIds[0] ??
    (intent.ops?.[0]?.sceneId && intent.ops[0].sceneId !== 'all'
      ? intent.ops[0].sceneId
      : undefined) ??
    (fixContext ? videoPlan.beats[fixContext.sceneIndex]?.id : undefined);
  return {
    kind: 'look',
    range: computeSceneRange(videoPlan, spec, firstId),
  };
}

async function runChangeSheetSteps(params: {
  ctx: ActiveEditContext;
  startPlan: VideoPlan;
  startSpec: VideoSpec;
  startMeta: StoredBuildMeta | undefined;
  signal: AbortSignal;
  projectId: string;
  confirmedAt: string;
  packSnapshot: PackSnapshot | null;
  durationPref: DurationPref;
  aiVoiceSpeed: number;
  activeModel: string | null;
  registry: ReturnType<typeof createRegistry>;
  activityRunId?: number;
  syncProgress: (
    activeIdx: number,
    completedSteps: number,
    statusDetail?: string,
    retryNotice?: string | null
  ) => void;
  onSpecMetaUpdate: (spec: VideoSpec, meta: StoredBuildMeta | undefined) => void;
  onSpecUpdate: (spec: VideoSpec) => void;
  onPlanUpdate: (plan: VideoPlan) => void;
  onVoiceAttached: (info: {
    baseWords: CaptionWord[];
    loadedVoiceKey: string;
    blobUrl: string;
    peaks: Float32Array;
    reused: boolean;
    targetSpeed: number;
    voiceId?: string;
    languageCode: string;
    resolvedVoiceId: string;
    resolvedVoiceName: string;
    stored?: boolean;
  }) => void;
  changeLog?: ChangeLogEntry[];
  persistVoiceProject: (
    specToSave: VideoSpec,
    metaToSave: StoredBuildMeta | undefined,
    override?: {
      plan: VideoPlan;
      projectId: string;
      confirmedAt: string;
      changeLog?: ChangeLogEntry[];
    }
  ) => Promise<void>;
  resolveAutoAiVoiceRequest: (
    plan: VideoPlan,
    signal?: AbortSignal,
    overrides?: { speed?: number; overrideVoiceId?: string }
  ) => Promise<{ ok: true; req: GenerateAiVoiceRequest } | { ok: false; reason: string }>;
  attachAiVoiceToTarget: (args: {
    spec: VideoSpec;
    plan: VideoPlan;
    scopeId: string;
    prevMeta: StoredBuildMeta | undefined;
    req: GenerateAiVoiceRequest;
    signal: AbortSignal;
    onStage: (stage: 'generating' | 'reading' | 'matching') => void;
  }) => Promise<
    | {
        ok: true;
        spec: VideoSpec;
        meta: StoredBuildMeta;
        peaks: Float32Array;
        baseWords: CaptionWord[];
        assetId: string;
        blob: Blob;
        reused: boolean;
        stored: boolean;
      }
    | {
        ok: false;
        aborted?: boolean;
        reason: string;
        kind: string;
        details?: string;
        overDurationSec?: number;
      }
  >;
  executePostBuildVoice: (args: {
    spec: VideoSpec;
    plan: VideoPlan;
    projectId: string;
    confirmedAt: string;
    meta: StoredBuildMeta;
    signal: AbortSignal;
  }) => Promise<{ aborted: boolean; spec: VideoSpec; meta: StoredBuildMeta }>;
}): Promise<{
  aborted: boolean;
  completedSteps: number;
  lastPlan: VideoPlan;
  lastSpec: VideoSpec;
  lastMeta: StoredBuildMeta | undefined;
  firstCaptionTime?: number;
  changedScenes: number;
  unchangedScenes: number;
  amendMessages: string[];
}> {
  const {
    ctx,
    startPlan,
    startSpec,
    startMeta,
    signal,
    projectId,
    confirmedAt,
    packSnapshot,
    durationPref,
    aiVoiceSpeed,
    activeModel,
    registry,
    activityRunId,
    syncProgress,
    onSpecMetaUpdate,
    onSpecUpdate,
    onPlanUpdate,
    onVoiceAttached,
    changeLog,
    persistVoiceProject,
    resolveAutoAiVoiceRequest,
    attachAiVoiceToTarget,
    executePostBuildVoice,
  } = params;

  const totalSteps = ctx.plan.executionSteps.length;
  let currentPlan = startPlan;
  let currentSpec = startSpec;
  let currentMeta = startMeta;
  let firstCaptionTime: number | undefined;
  let changedScenes = 0;
  let unchangedScenes = 0;
  const amendMessages: string[] = [];
  const startIndex = ctx.completedSteps;
  let sceneAdapterCache: Awaited<ReturnType<typeof createPlanLlmAdapter>> | null = null;

  const getSceneAdapter = async () => {
    if (!sceneAdapterCache) {
      sceneAdapterCache = await createPlanLlmAdapter({
        purpose: 'scene',
        onNotice: (notice) =>
          syncProgress(ctx.completedSteps, ctx.completedSteps, undefined, notice),
        ...(activityRunId !== undefined
          ? { onActivity: (ev) => publishLlmActivity(ev, Date.now()), wantReasoning: true }
          : {}),
      });
    }
    return sceneAdapterCache;
  };

  for (let i = startIndex; i < totalSteps; i += 1) {
    if (signal.aborted) break;
    const step = ctx.plan.executionSteps[i];
    syncProgress(i, i, step.label);

    if (step.kind === 'redo_scene' && step.beatId) {
      const sceneAdapter = await getSceneAdapter();
      const redoStepsTotal = ctx.plan.executionSteps.filter(
        (s) => s.kind === 'redo_scene'
      ).length;
      const sceneOrder = ctx.plan.executionSteps
        .slice(0, i + 1)
        .filter((s) => s.kind === 'redo_scene').length;
      syncProgress(
        i,
        i,
        redoStepsTotal > 1 ? `Scene ${sceneOrder} of ${redoStepsTotal}…` : step.label
      );

      const sceneIndexForMsg = currentPlan.beats.findIndex((b) => b.id === step.beatId);
      const sceneNumber = sceneIndexForMsg >= 0 ? sceneIndexForMsg + 1 : sceneOrder;
      const useAmend = step.mode === 'amend';

      if (useAmend) {
        if (activityRunId !== undefined) {
          setAiActivityStage(activityRunId, 'amending');
        }
        const res = await amendScene(
          currentSpec,
          currentPlan,
          step.beatId,
          {
            llm: sceneAdapter.llm,
            registry,
            signal,
            onProgress: (ev) => {
              if (activityRunId !== undefined) {
                if (ev.stage === 'designing') {
                  setAiActivityStage(activityRunId, 'amending');
                } else if (ev.stage === 'repairing') {
                  setAiActivityStage(activityRunId, 'repairing');
                } else if (ev.stage === 'done') {
                  setAiActivityStage(activityRunId, 'checking');
                }
              }
              syncProgress(
                i,
                i,
                ev.stage === 'repairing'
                  ? `Fixing scene ${sceneNumber}…`
                  : ev.stage === 'done'
                    ? `Checking scene ${sceneNumber}…`
                    : redoStepsTotal > 1
                      ? `Scene ${sceneOrder} of ${redoStepsTotal}…`
                      : step.label,
                ev.retryNotice ?? null
              );
            },
          },
          {
            instruction: ctx.intent.instruction || undefined,
            ...(packSnapshot && packSnapshot.directorSections.length > 0
              ? { extraPromptSections: packSnapshot.directorSections }
              : {}),
          }
        );
        if (signal.aborted) break;

        const msg = formatAmendSceneMessage({
          sceneNumber,
          addedCount: res.addedIds.length,
          removedCount: res.removedIds.length,
          updatedCount: res.updatedIds.length,
          notes: res.notes,
          unchanged: res.status === 'unchanged',
          reason: res.reason,
          language: currentPlan.language,
        });
        amendMessages.push(msg);

        if (res.status === 'unchanged') {
          unchangedScenes += 1;
        } else {
          changedScenes += 1;
          const nextFallbackIds = (currentMeta?.fallbackBeatIds ?? []).filter(
            (id) => id !== step.beatId
          );
          const nextMeta: StoredBuildMeta = {
            callsUsed: (currentMeta?.callsUsed ?? 0) + res.callsUsed,
            maxCalls: (currentMeta?.maxCalls ?? 0) + 2,
            fixed: Array.from(new Set([...(currentMeta?.fixed ?? []), ...res.fixed])),
            warnings: Array.from(new Set([...(currentMeta?.warnings ?? []), ...res.warnings])),
            lintWarnings: res.lintWarnings,
            fallbackBeatIds: nextFallbackIds,
            model: sceneAdapter.model ?? activeModel,
            builtAt: new Date().toISOString(),
            promptVersion: DIRECTOR_PROMPT_VERSION,
            ...(currentMeta?.originalDurations ? { originalDurations: currentMeta.originalDurations } : {}),
            ...(currentMeta?.voiceFileName ? { voiceFileName: currentMeta.voiceFileName } : {}),
            ...(currentMeta?.voiceConfidence !== undefined
              ? { voiceConfidence: currentMeta.voiceConfidence }
              : {}),
            ...(currentMeta?.voiceSource ? { voiceSource: currentMeta.voiceSource } : {}),
            ...(currentMeta?.voiceModelId ? { voiceModelId: currentMeta.voiceModelId } : {}),
            ...(currentMeta?.voiceLanguage ? { voiceLanguage: currentMeta.voiceLanguage } : {}),
          };
          currentSpec = res.spec;
          currentMeta = nextMeta;
          onSpecMetaUpdate(currentSpec, currentMeta);
          await persistVoiceProject(currentSpec, currentMeta, {
            plan: currentPlan,
            projectId,
            confirmedAt,
            changeLog,
          });
        }
      } else {
        if (activityRunId !== undefined) {
          setAiActivityStage(activityRunId, 'redoing');
        }
        const res = await redoScene(
          currentSpec,
          currentPlan,
          step.beatId,
          {
            llm: sceneAdapter.llm,
            registry,
            signal,
          },
          {
            instruction: ctx.intent.instruction || undefined,
            onFailure: 'keep',
            ...(packSnapshot && packSnapshot.directorSections.length > 0
              ? { extraPromptSections: packSnapshot.directorSections }
              : {}),
          }
        );
        if (signal.aborted) break;

        if (res.sceneReport.source === 'unchanged') {
          unchangedScenes += 1;
          amendMessages.push(
            formatAmendSceneMessage({
              sceneNumber,
              unchanged: true,
              reason: res.warnings[0],
              language: currentPlan.language,
            })
          );
        } else {
          changedScenes += 1;
          const nextFallbackIds =
            res.sceneReport.source === 'fallback'
              ? Array.from(new Set([...(currentMeta?.fallbackBeatIds ?? []), step.beatId]))
              : (currentMeta?.fallbackBeatIds ?? []).filter((id) => id !== step.beatId);

          const nextMeta: StoredBuildMeta = {
            callsUsed: (currentMeta?.callsUsed ?? 0) + res.callsUsed,
            maxCalls: (currentMeta?.maxCalls ?? 0) + 2,
            fixed: Array.from(new Set([...(currentMeta?.fixed ?? []), ...res.fixed])),
            warnings: Array.from(new Set([...(currentMeta?.warnings ?? []), ...res.warnings])),
            lintWarnings: res.lintWarnings,
            fallbackBeatIds: nextFallbackIds,
            model: sceneAdapter.model ?? activeModel,
            builtAt: new Date().toISOString(),
            promptVersion: DIRECTOR_PROMPT_VERSION,
            ...(currentMeta?.originalDurations ? { originalDurations: currentMeta.originalDurations } : {}),
            ...(currentMeta?.voiceFileName ? { voiceFileName: currentMeta.voiceFileName } : {}),
            ...(currentMeta?.voiceConfidence !== undefined
              ? { voiceConfidence: currentMeta.voiceConfidence }
              : {}),
            ...(currentMeta?.voiceSource ? { voiceSource: currentMeta.voiceSource } : {}),
            ...(currentMeta?.voiceModelId ? { voiceModelId: currentMeta.voiceModelId } : {}),
            ...(currentMeta?.voiceLanguage ? { voiceLanguage: currentMeta.voiceLanguage } : {}),
          };

          currentSpec = preserveManualSettingsAfterAiEdit(startSpec, res.spec, {
            preserveCaptionWords: true,
          });
          currentMeta = nextMeta;
          onSpecMetaUpdate(currentSpec, currentMeta);
          await persistVoiceProject(currentSpec, currentMeta, {
            plan: currentPlan,
            projectId,
            confirmedAt,
            changeLog,
          });
        }
      }
    } else if (step.kind === 'rewrite_narration') {
      const patchMap = new Map(
        (ctx.intent.narration ?? []).map((p) => [p.beatId, p.text.trim()])
      );
      let nextPlan: VideoPlan = {
        ...currentPlan,
        beats: currentPlan.beats.map((b) =>
          patchMap.has(b.id) ? { ...b, narration: patchMap.get(b.id)! } : b
        ),
      };
      if (ctx.intent.language) {
        nextPlan = { ...nextPlan, language: ctx.intent.language };
      } else {
        const script = buildNarrationScript(nextPlan.beats);
        const detected = detectLanguage(script, nextPlan.language);
        if (detected.detectedFromScript && detected.code !== nextPlan.language) {
          nextPlan = { ...nextPlan, language: detected.code };
        }
      }
      if (ctx.intent.switchToAiVoice && fromPlanVoice(nextPlan.needs.voice) === 'upload') {
        nextPlan = {
          ...nextPlan,
          needs: { ...nextPlan.needs, voice: 'tts' },
        };
      }
      currentPlan = nextPlan;
      onPlanUpdate(nextPlan);

      if (fromPlanVoice(nextPlan.needs.voice) === 'none') {
        const nextWords = estimateCaptionWords(nextPlan);
        const updatedSpec: VideoSpec = {
          ...currentSpec,
          captions: {
            ...currentSpec.captions,
            mode: 'words',
            words: nextWords,
          },
        };
        const validated = validateSpec(updatedSpec, registry);
        currentSpec = preserveManualSettingsAfterAiEdit(
          startSpec,
          validated.spec ?? updatedSpec
        );
        onSpecUpdate(currentSpec);
      }

      await persistVoiceProject(currentSpec, currentMeta, {
        plan: currentPlan,
        projectId,
        confirmedAt,
        changeLog,
      });
    } else if (step.kind === 'patch_spec') {
      const res = applyPatchOps(currentSpec, ctx.intent.ops ?? [], registry);
      if (!res.ok) {
        throw new Error(res.error || 'Could not apply direct scene edits.');
      }
      currentSpec = res.spec;
      onSpecUpdate(currentSpec);
      await persistVoiceProject(currentSpec, currentMeta, {
        plan: currentPlan,
        projectId,
        confirmedAt,
        changeLog,
      });
    } else if (step.kind === 'update_captions') {
      const totalDur = currentSpec.scenes.reduce((sum, s) => sum + s.dur, 0);
      const res = applyCaptionOps(currentSpec.captions, ctx.intent.captions ?? [], {
        durationSec: totalDur,
        replaceExistingOnAdd: ctx.replaceExistingOnAdd,
      });
      if (!res.ok) {
        throw new Error(res.error || 'Could not apply caption changes.');
      }
      if (firstCaptionTime === undefined && res.firstChangedTime !== undefined) {
        firstCaptionTime = res.firstChangedTime;
      }
      const updatedSpec: VideoSpec = {
        ...currentSpec,
        captions: res.captions,
      };
      currentSpec = updatedSpec;
      onSpecUpdate(currentSpec);
      await persistVoiceProject(currentSpec, currentMeta, {
        plan: currentPlan,
        projectId,
        confirmedAt,
        changeLog,
      });
    } else if (step.kind === 'update_voice') {
      const targetSpeed = clampVoiceSpeed(ctx.intent.voice?.speed ?? aiVoiceSpeed);
      const resolved = await resolveAutoAiVoiceRequest(currentPlan, signal, {
        speed: targetSpeed,
        overrideVoiceId: ctx.intent.voice?.voiceId,
      });
      if (signal.aborted) break;
      if (!resolved.ok) {
        throw new Error(resolved.reason);
      }
      const aiRes = await attachAiVoiceToTarget({
        spec: currentSpec,
        plan: currentPlan,
        scopeId: projectId,
        prevMeta: currentMeta,
        req: resolved.req,
        signal,
        onStage: (st) =>
          syncProgress(
            i,
            i,
            st === 'generating'
              ? 'Generating AI voice…'
              : st === 'reading'
                ? 'Reading voice timing…'
                : 'Matching voice & captions…'
          ),
      });
      if (signal.aborted) break;
      if (!aiRes.ok) {
        if (aiRes.aborted) break;
        throw new Error(aiRes.reason);
      }
      onVoiceAttached({
        baseWords: aiRes.baseWords,
        loadedVoiceKey: `${projectId}::${aiRes.assetId}`,
        blobUrl: URL.createObjectURL(aiRes.blob),
        peaks: aiRes.peaks,
        reused: aiRes.reused,
        targetSpeed,
        voiceId: ctx.intent.voice?.voiceId,
        languageCode: resolved.req.languageCode,
        resolvedVoiceId: resolved.req.voiceId,
        resolvedVoiceName: resolved.req.voiceName,
        stored: aiRes.stored,
      });

      const syncedVoiceSpec =
        startSpec.audio.voice?.offsetSec &&
        aiRes.spec.audio.voice &&
        aiRes.spec.audio.voice.offsetSec === 0
          ? updateVoiceSync(aiRes.spec, aiRes.baseWords, {
              offsetSec: startSpec.audio.voice.offsetSec,
              gain: startSpec.audio.voice.gain,
            })
          : aiRes.spec;
      currentSpec = preserveManualSettingsAfterAiEdit(startSpec, syncedVoiceSpec);
      currentMeta = aiRes.meta;
      onSpecMetaUpdate(currentSpec, currentMeta);

      await persistVoiceProject(currentSpec, currentMeta, {
        plan: currentPlan,
        projectId,
        confirmedAt,
        changeLog,
      });
    } else if (step.kind === 'revise_plan') {
      if (activityRunId !== undefined) {
        setAiActivityStage(activityRunId, 'revising');
      }
      const reviseAdapter = await createPlanLlmAdapter({
        purpose: 'revise',
        onNotice: (notice) => syncProgress(i, i, undefined, notice),
        ...(activityRunId !== undefined
          ? { onActivity: (ev) => publishLlmActivity(ev, Date.now()), wantReasoning: true }
          : {}),
      });
      const revised = await revisePlan(
        {
          plan: currentPlan,
          instruction: ctx.intent.instruction,
          ...(packSnapshot && packSnapshot.planGuides.length > 0
            ? { packGuides: packSnapshot.planGuides }
            : {}),
        },
        {
          llm: reviseAdapter.llm,
          signal,
        }
      );
      if (signal.aborted) break;
      currentPlan = normalizePlan(revised.plan, { durationPref }).plan;
      onPlanUpdate(currentPlan);
      await persistVoiceProject(currentSpec, currentMeta, {
        plan: currentPlan,
        projectId,
        confirmedAt,
        changeLog,
      });
    } else if (step.kind === 'rebuild_video') {
      if (activityRunId !== undefined) {
        setAiActivityStage(activityRunId, 'redoing');
      }
      const sceneAdapter = await getSceneAdapter();
      const planForBuild = currentPlan;
      const maxCalls = planForBuild.beats.length * 2 + 2;
      const result = await directVideo(
        planForBuild,
        {
          llm: sceneAdapter.llm,
          registry,
          signal,
          onProgress: (ev) => {
            if (activityRunId !== undefined) {
              if (ev.stage === 'designing') {
                setAiActivityStage(activityRunId, 'redoing');
              } else if (ev.stage === 'repairing') {
                setAiActivityStage(activityRunId, 'repairing');
              } else if (ev.stage === 'done') {
                setAiActivityStage(activityRunId, 'checking');
              }
            }
            const idx = Math.max(
              1,
              planForBuild.beats.findIndex((b) => b.id === ev.beatId) + 1
            );
            syncProgress(
              i,
              i,
              `Scene ${idx} of ${planForBuild.beats.length}…`,
              ev.retryNotice ?? null
            );
          },
        },
        {
          maxCalls,
          ...(packSnapshot && packSnapshot.directorSections.length > 0
            ? { extraPromptSections: packSnapshot.directorSections }
            : {}),
        }
      );
      if (signal.aborted) break;

      const carriedBeforeVoice = preserveManualSettingsAfterAiEdit(
        startSpec,
        startSpec.audio.voice
          ? {
              ...result.spec,
              audio: { ...startSpec.audio },
            }
          : result.spec
      );

      const baseMeta: StoredBuildMeta = {
        callsUsed: result.callsUsed,
        maxCalls: result.maxCalls,
        fixed: result.fixed,
        warnings: result.warnings,
        lintWarnings: result.lintWarnings,
        fallbackBeatIds: result.fallbackBeatIds,
        model: sceneAdapter.model ?? activeModel,
        builtAt: new Date().toISOString(),
        promptVersion: DIRECTOR_PROMPT_VERSION,
        originalDurations: carriedBeforeVoice.scenes.map((s) => s.dur),
      };
      await persistVoiceProject(carriedBeforeVoice, baseMeta, {
        plan: currentPlan,
        projectId,
        confirmedAt,
        changeLog,
      });
      const postVoice = await executePostBuildVoice({
        spec: carriedBeforeVoice,
        plan: currentPlan,
        projectId,
        confirmedAt,
        meta: baseMeta,
        signal,
      });
      if (postVoice.aborted || signal.aborted) break;

      const postWithOffset =
        startSpec.audio.voice?.offsetSec &&
        postVoice.spec.audio.voice &&
        postVoice.spec.audio.voice.offsetSec === 0
          ? updateVoiceSync(postVoice.spec, postVoice.spec.captions.words ?? [], {
              offsetSec: startSpec.audio.voice.offsetSec,
              gain: startSpec.audio.voice.gain,
            })
          : postVoice.spec;
      currentSpec = preserveManualSettingsAfterAiEdit(startSpec, postWithOffset);
      currentMeta = postVoice.meta;
      if (currentSpec !== postVoice.spec) {
        await persistVoiceProject(currentSpec, currentMeta, {
          plan: currentPlan,
          projectId,
          confirmedAt,
          changeLog,
        });
      }
      onSpecMetaUpdate(currentSpec, currentMeta);
    }

    ctx.completedSteps = i + 1;
  }

  return {
    aborted: signal.aborted,
    completedSteps: ctx.completedSteps,
    lastPlan: currentPlan,
    lastSpec: currentSpec,
    lastMeta: currentMeta,
    firstCaptionTime,
    changedScenes,
    unchangedScenes,
    amendMessages,
  };
}

export function NewProjectView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectParam = searchParams.get('project');
  const resumeParam = searchParams.get('resume');

  const user = useAppStore((s) => s.user);
  const addToast = useAppStore((s) => s.addToast);

  const hydrated = useAiStore((s) => s.hydrated);
  const hydrate = useAiStore((s) => s.hydrate);
  const keys = useAiStore((s) => s.keys);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const modelByKey = useAiStore((s) => s.modelByKey);
  const favoriteModels = useAiStore((s) => s.favoriteModels);
  const modelCache = useAiStore((s) => s.modelCache);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setModel = useAiStore((s) => s.setModel);
  const toggleFavorite = useAiStore((s) => s.toggleFavorite);
  const refreshModels = useAiStore((s) => s.refreshModels);

  const connectionsHydrated = useConnectionsStore((s) => s.hydrated);
  const hydrateConnections = useConnectionsStore((s) => s.hydrate);
  const elevenMeta = useConnectionsStore((s) => s.elevenlabs);
  const setElevenLabsCatalog = useConnectionsStore((s) => s.setElevenLabsCatalog);
  const setElevenLabsProblem = useConnectionsStore((s) => s.setElevenLabsProblem);
  const setElevenLabsNeedsReconnect = useConnectionsStore(
    (s) => s.setElevenLabsNeedsReconnect
  );
  const setElevenLabsTokenExpiry = useConnectionsStore(
    (s) => s.setElevenLabsTokenExpiry
  );
  const setPreferredVoiceForLanguage = useConnectionsStore(
    (s) => s.setPreferredVoiceForLanguage
  );

  const packsHydrated = usePacksStore((s) => s.hydrated);
  const hydratePacks = usePacksStore((s) => s.hydrate);
  const allPacks = usePacksStore((s) => s.packs);
  const lastUsedPackId = usePacksStore((s) => s.lastUsedId);
  const setLastUsedPackId = usePacksStore((s) => s.setLastUsed);

  const registry = useMemo(() => {
    const r = createRegistry();
    registerCoreModules(r);
    return r;
  }, []);

  const [state, dispatch] = useReducer(newProjectReducer, INITIAL_NEW_PROJECT_STATE);
  const [postBuildVoice, postBuildVoiceDispatch] = useReducer(
    postBuildVoiceReducer,
    createPostBuildVoiceState('ai')
  );
  const [resumeCandidate, setResumeCandidate] = useState<PersistedDraft | null>(null);
  const [loadingProject, setLoadingProject] = useState(false);

  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelRefreshing, setModelRefreshing] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingConfirm, setSavingConfirm] = useState(false);
  const [regenerateConfirmOpen, setRegenerateConfirmOpen] = useState(false);

  // Draft voice pre-upload & AI speed state (F8a)
  const [draftVoicePeaks, setDraftVoicePeaks] = useState<Float32Array | null>(null);
  const [draftVoiceError, setDraftVoiceError] = useState<string | null>(null);
  const [readingDraftVoice, setReadingDraftVoice] = useState(false);
  const [aiVoiceSpeed, setAiVoiceSpeed] = useState<number>(1);

  // Director build & preview state
  const [builtSpec, setBuiltSpec] = useState<VideoSpec | null>(null);
  const [buildMeta, setBuildMeta] = useState<StoredBuildMeta | undefined>(undefined);
  const [building, setBuilding] = useState(false);
  const [redoing, setRedoing] = useState(false);
  const [aiEditInput, setAiEditInput] = useState('');
  const [changeSheet, setChangeSheet] = useState<ChangeSheetState | null>(null);
  const [editHistory, setEditHistory] = useState<EditHistoryBuffer>(() =>
    createEditHistoryBuffer()
  );
  const [changeLog, setChangeLog] = useState<ChangeLogEntry[]>([]);
  const [previewSeekRequest, setPreviewSeekRequest] = useState<{
    beatId: string;
    nonce: number;
  } | null>(null);
  const [sceneStatuses, setSceneStatuses] = useState<Record<string, DirectorStage>>({});
  const [buildCallsUsed, setBuildCallsUsed] = useState(0);
  const [buildMaxCalls, setBuildMaxCalls] = useState(0);
  const [buildStartedAt, setBuildStartedAt] = useState<number | null>(null);
  const [buildModelName, setBuildModelName] = useState<string | null>(null);
  const [buildRetryNotice, setBuildRetryNotice] = useState<string | null>(null);
  const [buildError, setBuildError] = useState<PlanErrorCardData | null>(null);
  const [planErrorMeta, setPlanErrorMeta] = useState<{
    details?: string;
    lastWorkingModel?: string;
  } | null>(null);
  const [resumeCompletedCount, setResumeCompletedCount] = useState(0);

  // Device-local voice & AI voice state (blobs stay strictly in IndexedDB)
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const [voicePeaks, setVoicePeaks] = useState<Float32Array | null>(null);
  const [voiceMissing, setVoiceMissing] = useState(false);
  const [voiceProcessingStage, setVoiceProcessingStage] =
    useState<VoiceProcessingStage>(null);
  const [voiceError, setVoiceError] = useState<VoiceErrorState | null>(null);
  const [aiVoiceError, setAiVoiceError] = useState<AiVoiceErrorState | null>(null);
  const [aiVoiceReused, setAiVoiceReused] = useState(false);
  const [aiOverDurationSec, setAiOverDurationSec] = useState<number | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);

  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const durationTouchedRef = useRef(false);
  const selectedPackTouchedRef = useRef(false);
  const restoredLastPackRef = useRef(false);
  const appliedRememberedVoiceRef = useRef(false);
  const voiceChoiceTouchedRef = useRef(false);

  const abortRef = useRef<AbortController | null>(null);
  const aiVoiceAbortRef = useRef<AbortController | null>(null);
  const editAbortRef = useRef<AbortController | null>(null);
  const buildingGuardRef = useRef(false);
  const resumeScenesRef = useRef<Record<string, DirectedScene>>({});
  const firstBeatTitleRef = useRef<HTMLInputElement | null>(null);
  const shouldFocusFirstBeatRef = useRef(false);
  const lastLoadedParamRef = useRef<string | null>(null);
  const checkedResumeRef = useRef(false);
  const voiceUrlRef = useRef<string | null>(null);
  const loadedVoiceKeyRef = useRef<string | null>(null);
  const voiceBaseWordsRef = useRef<CaptionWord[]>([]);
  const voiceSaveTimerRef = useRef<number | null>(null);
  const pendingVoiceUndoRef = useRef<{
    label: string;
    spec: VideoSpec;
    plan: VideoPlan;
    buildMeta: StoredBuildMeta | undefined;
    changeLog: ChangeLogEntry[];
    aiVoiceSpeed: number;
  } | null>(null);
  const clipSaveTimerRef = useRef<number | null>(null);
  const pendingClipSaveRef = useRef<{
    spec: VideoSpec;
    meta: StoredBuildMeta | undefined;
    override?: {
      plan: VideoPlan;
      projectId: string;
      confirmedAt: string;
      changeLog?: ChangeLogEntry[];
    };
  } | null>(null);
  const builtSpecRef = useRef<VideoSpec | null>(null);
  const buildMetaRef = useRef<StoredBuildMeta | undefined>(undefined);
  const editHistoryRef = useRef<EditHistoryBuffer>(editHistory);
  const changeLogRef = useRef<ChangeLogEntry[]>(changeLog);
  const seekNonceRef = useRef(0);
  const activeEditRef = useRef<ActiveEditContext | null>(null);
  const hydratedDraftVoiceIdRef = useRef<string | null>(null);
  const editEventListenerRef = useRef<((event: EditChatEvent) => void) | null>(null);
  const lastUndoCoalesceRef = useRef<{ key: string; atMs: number } | null>(null);
  const historyRestoreSeqRef = useRef(0);
  const projectIdRef = useRef<string | undefined>(state.projectId);
  useEffect(() => {
    projectIdRef.current = state.projectId;
  }, [state.projectId]);
  const planRef = useRef<VideoPlan | null>(state.plan);
  useEffect(() => {
    planRef.current = state.plan;
  }, [state.plan]);
  const confirmedAtRef = useRef<string | undefined>(state.confirmedAt);
  useEffect(() => {
    confirmedAtRef.current = state.confirmedAt;
  }, [state.confirmedAt]);
  const aiVoiceSpeedRef = useRef<number>(aiVoiceSpeed);
  useEffect(() => {
    aiVoiceSpeedRef.current = aiVoiceSpeed;
  }, [aiVoiceSpeed]);
  const voiceMissingRef = useRef<boolean>(voiceMissing);
  useEffect(() => {
    voiceMissingRef.current = voiceMissing;
  }, [voiceMissing]);

  const emitEditEvent = useCallback((event: EditChatEvent) => {
    editEventListenerRef.current?.(event);
  }, []);

  const registerEditEventListener = useCallback(
    (listener: ((event: EditChatEvent) => void) | null) => {
      editEventListenerRef.current = listener;
    },
    []
  );

  useEffect(() => {
    builtSpecRef.current = builtSpec;
  }, [builtSpec]);

  useEffect(() => {
    buildMetaRef.current = buildMeta;
  }, [buildMeta]);

  useEffect(() => {
    editHistoryRef.current = editHistory;
  }, [editHistory]);

  useEffect(() => {
    changeLogRef.current = changeLog;
  }, [changeLog]);

  const replaceVoiceUrl = useCallback((nextUrl: string | null) => {
    if (voiceUrlRef.current && voiceUrlRef.current !== nextUrl) {
      try {
        URL.revokeObjectURL(voiceUrlRef.current);
      } catch {
        // ignore revoke errors
      }
    }
    voiceUrlRef.current = nextUrl;
    setVoiceUrl(nextUrl);
  }, []);

  // Hydrate BYOK, Connections & Packs stores on mount
  useEffect(() => {
    if (!hydrated) {
      hydrate();
    }
    if (!connectionsHydrated) {
      hydrateConnections();
    }
    if (!packsHydrated) {
      hydratePacks();
    }
  }, [hydrated, hydrate, connectionsHydrated, hydrateConnections, packsHydrated, hydratePacks]);

  // Sync ElevenLabs connection metadata across windows after OAuth callback completes
  useEffect(() => {
    return installConnectionsWindowSync();
  }, []);

  // Apply device-remembered voice choice on fresh Idea start
  useEffect(() => {
    if (
      appliedRememberedVoiceRef.current ||
      voiceChoiceTouchedRef.current ||
      projectParam ||
      resumeParam === '1'
    ) {
      return;
    }
    appliedRememberedVoiceRef.current = true;
    const remembered = readRememberedVoiceChoice();
    if (remembered !== 'ai') {
      Promise.resolve().then(() => {
        if (voiceChoiceTouchedRef.current) return;
        dispatch({ type: 'SET_VOICE_CHOICE', voiceChoice: remembered });
      });
    }
  }, [projectParam, resumeParam]);

  // Restore last used pack only if it still exists
  useEffect(() => {
    if (!packsHydrated || restoredLastPackRef.current || selectedPackTouchedRef.current) return;
    restoredLastPackRef.current = true;
    if (!lastUsedPackId) return;
    const exists = allPacks.find((item) => item.pack.id === lastUsedPackId);
    if (!exists) return;
    Promise.resolve().then(() => {
      if (selectedPackTouchedRef.current) return;
      setSelectedPackId(exists.pack.id);
    });
  }, [packsHydrated, lastUsedPackId, allPacks]);

  // Abort any in-flight AI call, clear timers, and revoke object URL on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      aiVoiceAbortRef.current?.abort();
      editAbortRef.current?.abort();
      if (voiceSaveTimerRef.current !== null) {
        window.clearTimeout(voiceSaveTimerRef.current);
      }
      if (voiceUrlRef.current) {
        try {
          URL.revokeObjectURL(voiceUrlRef.current);
        } catch {
          // ignore
        }
        voiceUrlRef.current = null;
      }
    };
  }, []);

  // Warn before unloading while planning, revising, building, or redoing
  useEffect(() => {
    if (!state.planning && !state.revising && !building && !redoing) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [state.planning, state.revising, building, redoing]);

  // Focus first beat title after AI produces a plan
  useEffect(() => {
    if (!shouldFocusFirstBeatRef.current || state.step !== 'plan' || !state.plan) return;
    shouldFocusFirstBeatRef.current = false;
    const raf = window.requestAnimationFrame(() => {
      firstBeatTitleRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [state.step, state.plan]);

  // Load saved project when ?project=<id> is provided, or check for local draft resume
  useEffect(() => {
    let active = true;

    if (projectParam) {
      if (lastLoadedParamRef.current === projectParam) return;
      lastLoadedParamRef.current = projectParam;

      Promise.resolve().then(async () => {
        if (!active) return;
        setLoadingProject(true);
        setResumeCandidate(null);
        try {
          const fromStore = useAppStore
            .getState()
            .projects.find((p) => p.id === projectParam);

          let found: ProjectRecord | undefined = fromStore;

          if (!found && user?.id) {
            const merged = await fetchAndMergeUserProjects(user.id);
            found = merged.projects.find((p) => p.id === projectParam);
          }

          if (!found) {
            const { loadLocalProjects } = await import('@/lib/cryptoVault');
            const localList = await loadLocalProjects(user?.id || 'local-device');
            found = localList.find((p) => p.id === projectParam);
          }

          if (!active) return;

          if (!found) {
            addToast({
              type: 'warning',
              title: 'Saved project not found',
            });
            return;
          }

          // Check spec-v1 first
          const storedVideo = readVideoFromProject(found);
          if (storedVideo) {
            setBuiltSpec(storedVideo.spec);
            setBuildMeta(storedVideo.build);
            const clearedHistory = createEditHistoryBuffer();
            editHistoryRef.current = clearedHistory;
            setEditHistory(clearedHistory);
            const restoredLog = storedVideo.changeLog ?? [];
            changeLogRef.current = restoredLog;
            setChangeLog(restoredLog);
            setChangeSheet(null);
            setAiEditInput('');
            resumeScenesRef.current = {};
            setResumeCompletedCount(0);
            const restoredChoice: VoiceChoiceMode =
              storedVideo.voicePlan?.mode ?? fromPlanVoice(storedVideo.plan.needs.voice);
            postBuildVoiceDispatch({ type: 'RESET', mode: restoredChoice });
            dispatch({
              type: 'LOAD_DRAFT',
              draft: {
                projectId: found.id,
                idea: storedVideo.idea,
                durationPref: storedVideo.durationPref,
                voiceChoice: restoredChoice,
                narrationScript: storedVideo.narrationScript ?? '',
                plan: storedVideo.plan,
                history: [],
                answers: {},
                modelUsed: found.model,
                confirmedAt: storedVideo.confirmedAt,
                packSnapshot: storedVideo.pack ?? null,
                updatedAt: Date.now(),
              },
            });
            dispatch({ type: 'ENTER_PREVIEW', projectId: found.id });
            return;
          }

          // Fall back to plan-only (including corrupt spec-v1 gracefully)
          const stored = readPlanFromProject(found);
          if (!stored) {
            addToast({
              type: 'info',
              title: "This project doesn't have an editable plan yet",
            });
            return;
          }

          setBuiltSpec(null);
          setBuildMeta(undefined);
          const restoredChoice: VoiceChoiceMode =
            stored.voicePlan?.mode ?? fromPlanVoice(stored.plan.needs.voice);
          postBuildVoiceDispatch({ type: 'RESET', mode: restoredChoice });
          dispatch({
            type: 'LOAD_DRAFT',
            draft: {
              projectId: found.id,
              idea: stored.idea,
              durationPref: stored.durationPref,
              voiceChoice: restoredChoice,
              narrationScript: stored.narrationScript ?? '',
              plan: stored.plan,
              history: [],
              answers: {},
              modelUsed: found.model,
              confirmedAt: stored.confirmedAt,
              packSnapshot: stored.pack ?? null,
              updatedAt: Date.now(),
            },
          });
        } catch {
          if (active) {
            addToast({
              type: 'error',
              title: 'Could not open saved project',
            });
          }
        } finally {
          if (active) {
            setLoadingProject(false);
          }
        }
      });

      return () => {
        active = false;
      };
    }

    if (checkedResumeRef.current) return;
    checkedResumeRef.current = true;

    Promise.resolve().then(() => {
      if (!active) return;
      const saved = readPersistedDraft();
      if (!saved) return;
      const hasContent = Boolean(
        saved.idea.trim() ||
          saved.plan ||
          saved.narrationScript?.trim() ||
          saved.draftVoiceMeta
      );
      if (!hasContent) return;
      if (resumeParam === '1') {
        voiceChoiceTouchedRef.current = true;
        dispatch({ type: 'LOAD_DRAFT', draft: saved });
        router.replace('/new');
        return;
      }
      if (!saved.confirmedAt) {
        setResumeCandidate(saved);
      }
    });

    return () => {
      active = false;
    };
  }, [projectParam, resumeParam, router, user?.id, addToast]);

  // Hydrate draft voice waveform peaks from IndexedDB when restored after redirect or reload
  const currentDraftScopeId = state.projectId || 'draft';
  const draftMetaAssetId = state.draftVoiceMeta?.assetId ?? null;
  useEffect(() => {
    let active = true;
    if (!draftMetaAssetId) {
      hydratedDraftVoiceIdRef.current = null;
      return;
    }
    const key = `${currentDraftScopeId}::${draftMetaAssetId}`;
    if (hydratedDraftVoiceIdRef.current === key && draftVoicePeaks) {
      return;
    }
    hydratedDraftVoiceIdRef.current = key;

    Promise.resolve().then(async () => {
      let rec = await getVoice(currentDraftScopeId, draftMetaAssetId);
      if (!rec && currentDraftScopeId !== 'draft') {
        rec = await getVoice('draft', draftMetaAssetId);
      }
      if (!active) {
        if (hydratedDraftVoiceIdRef.current === key) {
          hydratedDraftVoiceIdRef.current = null;
        }
        return;
      }
      if (!rec) {
        setDraftVoicePeaks(null);
        hydratedDraftVoiceIdRef.current = null;
        return;
      }
      const peaks = await decodeVoicePeaks(rec.blob);
      if (!active) {
        if (hydratedDraftVoiceIdRef.current === key) {
          hydratedDraftVoiceIdRef.current = null;
        }
        return;
      }
      if (peaks && peaks.length > 0) {
        setDraftVoicePeaks(peaks);
      } else {
        hydratedDraftVoiceIdRef.current = null;
      }
    });

    return () => {
      active = false;
    };
  }, [currentDraftScopeId, draftMetaAssetId, draftVoicePeaks]);

  // Hydrate voice blob from IndexedDB when previewing a project with an attached voice asset
  const attachedVoiceAssetId = builtSpec?.audio.voice?.assetId ?? null;
  const currentVoiceScopeId = state.projectId || 'draft';
  useEffect(() => {
    let active = true;
    if (state.step !== 'preview' || !attachedVoiceAssetId) {
      if (!attachedVoiceAssetId && loadedVoiceKeyRef.current !== null) {
        loadedVoiceKeyRef.current = null;
        Promise.resolve().then(() => {
          if (!active) return;
          replaceVoiceUrl(null);
          setVoicePeaks(null);
          setVoiceMissing(false);
        });
      }
      return () => {
        active = false;
      };
    }

    const key = `${currentVoiceScopeId}::${attachedVoiceAssetId}`;
    if (loadedVoiceKeyRef.current === key) {
      return () => {
        active = false;
      };
    }

    let finished = false;
    Promise.resolve().then(async () => {
      const record = await getVoice(currentVoiceScopeId, attachedVoiceAssetId);
      if (!active) return;
      if (!record) {
        finished = true;
        loadedVoiceKeyRef.current = key;
        replaceVoiceUrl(null);
        setVoicePeaks(null);
        setVoiceMissing(true);
        return;
      }
      const nextUrl = URL.createObjectURL(record.blob);
      replaceVoiceUrl(nextUrl);
      setVoiceMissing(false);
      // Reset baseWords from current spec offset so sync slider starts cleanly
      const specNow = builtSpecRef.current;
      if (specNow?.audio.voice) {
        const off = specNow.audio.voice.offsetSec;
        voiceBaseWordsRef.current = (specNow.captions.words ?? []).map((w) => ({
          t0: Math.max(0, w.t0 - off),
          t1: Math.max(0.001, w.t1 - off),
          text: w.text,
          ...(w.brk === true ? { brk: true } : {}),
          ...(w.phraseStyle ? { phraseStyle: w.phraseStyle } : {}),
        }));
      }
      const peaks = await decodeVoicePeaks(record.blob);
      if (!active) return;
      finished = true;
      if (peaks && peaks.length > 0) {
        loadedVoiceKeyRef.current = key;
        setVoicePeaks(peaks);
      } else {
        loadedVoiceKeyRef.current = null;
        setVoicePeaks(null);
      }
    });

    return () => {
      active = false;
      if (!finished && loadedVoiceKeyRef.current === key) {
        loadedVoiceKeyRef.current = null;
      }
    };
  }, [state.step, attachedVoiceAssetId, currentVoiceScopeId, replaceVoiceUrl]);

  // Debounced auto-save to localStorage (600ms) for idea/plan drafts only
  useEffect(() => {
    if (resumeCandidate || loadingProject || state.step === 'build' || state.step === 'preview') {
      return;
    }
    const hasContent = Boolean(
      state.idea.trim() ||
        state.plan ||
        state.narrationScript.trim() ||
        state.draftVoiceMeta
    );
    if (!hasContent) return;

    const timer = window.setTimeout(() => {
      writePersistedDraft({
        projectId: state.projectId,
        idea: state.idea,
        durationPref: state.durationPref,
        voiceChoice: state.voiceChoice,
        narrationScript: state.narrationScript,
        draftVoiceMeta: state.draftVoiceMeta,
        plan: state.plan,
        history: state.history,
        answers: state.answers,
        modelUsed: state.modelUsed,
        confirmedAt: state.confirmedAt,
        packSnapshot: state.packSnapshot,
        updatedAt: Date.now(),
      });
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    resumeCandidate,
    loadingProject,
    state.step,
    state.projectId,
    state.idea,
    state.durationPref,
    state.voiceChoice,
    state.narrationScript,
    state.draftVoiceMeta,
    state.plan,
    state.history,
    state.answers,
    state.modelUsed,
    state.confirmedAt,
    state.packSnapshot,
  ]);

  const activeKeyMeta = useMemo(
    () => keys.find((k) => k.id === activeKeyId) ?? null,
    [keys, activeKeyId]
  );

  const activeModel = useMemo(() => {
    if (!activeKeyId) return null;
    if (modelByKey[activeKeyId]) return modelByKey[activeKeyId];
    return modelCache[activeKeyId]?.models[0]?.id ?? null;
  }, [activeKeyId, modelByKey, modelCache]);

  const activeModelsList = useMemo(
    () => (activeKeyId ? modelCache[activeKeyId]?.models ?? [] : []),
    [activeKeyId, modelCache]
  );

  const blockingErrors = useMemo(
    () => (state.plan ? getBlockingPlanErrors(state.plan) : []),
    [state.plan]
  );

  const syncProjectRecordToStore = useCallback(
    (record: ProjectRecord, previousId?: string) => {
      if (!user?.id) return;
      const currentProjects = useAppStore.getState().projects;
      useAppStore
        .getState()
        .setProjects([
          record,
          ...currentProjects.filter((p) => p.id !== record.id && p.id !== previousId),
        ]);
    },
    [user?.id]
  );

  const handleRefreshModels = useCallback(async () => {
    if (!activeKeyId) return;
    setModelRefreshing(true);
    setModelError(null);
    try {
      await refreshModels(activeKeyId);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Could not load models.');
    } finally {
      setModelRefreshing(false);
    }
  }, [activeKeyId, refreshModels]);

  const handleOpenModelPicker = useCallback(() => {
    setModelError(null);
    setModelPickerOpen(true);
    if (activeKeyId && activeModelsList.length === 0 && !modelRefreshing) {
      void handleRefreshModels();
    }
  }, [activeKeyId, activeModelsList.length, modelRefreshing, handleRefreshModels]);

  const handleVoiceChoiceChange = useCallback((mode: VoiceChoiceMode) => {
    voiceChoiceTouchedRef.current = true;
    dispatch({ type: 'SET_VOICE_CHOICE', voiceChoice: mode });
    writeRememberedVoiceChoice(mode);
  }, []);

  const handlePickDraftVoiceFile = useCallback(
    async (file: File) => {
      setDraftVoiceError(null);
      setReadingDraftVoice(true);
      try {
        const decoded = await decodeVoiceFile(file);
        if (!decoded.ok) {
          setDraftVoiceError(formatVoiceRejectText(decoded.reason, decoded.durationSec));
          return;
        }
        const env = buildEnvelope(decoded.samplesMono16k, decoded.sampleRate);
        const detection = detectSpeech(env);
        if (detection.segments.length === 0) {
          setDraftVoiceError("We couldn't hear speech in this file.");
          return;
        }

        const scopeId = state.projectId || 'draft';
        const prevAssetId = state.draftVoiceMeta?.assetId;
        const fileName = file.name || 'Voice recording';
        const stored = await putVoice(scopeId, decoded.assetId, file, {
          fileName,
          mime: decoded.mime,
          bytes: decoded.bytes,
          durationSec: decoded.durationSec,
          updatedAt: Date.now(),
        });
        if (!stored) {
          setDraftVoiceError(VOICE_SAVE_ERROR_TITLE);
          addToast({
            type: 'error',
            title: VOICE_SAVE_ERROR_TITLE,
          });
          return;
        }
        if (prevAssetId && prevAssetId !== decoded.assetId) {
          await deleteVoice(scopeId, prevAssetId);
        }

        hydratedDraftVoiceIdRef.current = `${scopeId}::${decoded.assetId}`;
        setDraftVoicePeaks(decoded.peaks);
        dispatch({
          type: 'SET_DRAFT_VOICE_META',
          meta: {
            assetId: decoded.assetId,
            fileName,
            durationSec: decoded.durationSec,
          },
        });
      } catch {
        setDraftVoiceError("Could not read this audio file. Try m4a, mp3 or wav.");
      } finally {
        setReadingDraftVoice(false);
      }
    },
    [state.projectId, state.draftVoiceMeta, addToast]
  );

  const handleRemoveDraftVoiceFile = useCallback(() => {
    const scopeId = state.projectId || 'draft';
    const prevAssetId = state.draftVoiceMeta?.assetId;
    if (prevAssetId) {
      void deleteVoice(scopeId, prevAssetId);
      if (scopeId !== 'draft') {
        void deleteVoice('draft', prevAssetId);
      }
    }
    hydratedDraftVoiceIdRef.current = null;
    setDraftVoicePeaks(null);
    setDraftVoiceError(null);
    dispatch({ type: 'SET_DRAFT_VOICE_META', meta: null });
  }, [state.projectId, state.draftVoiceMeta]);

  const saveDraftAndConnectElevenLabs = useCallback(() => {
    setConfirmOpen(false);
    writePersistedDraft({
      projectId: state.projectId,
      idea: state.idea,
      durationPref: state.durationPref,
      voiceChoice: state.voiceChoice,
      narrationScript: state.narrationScript,
      draftVoiceMeta: state.draftVoiceMeta,
      plan: state.plan,
      history: state.history,
      answers: state.answers,
      modelUsed: state.modelUsed,
      confirmedAt: state.confirmedAt,
      packSnapshot: state.packSnapshot,
      updatedAt: Date.now(),
    });
    router.push(buildConnectSettingsUrl('elevenlabs', buildNewProjectResumeUrl()));
  }, [
    state.projectId,
    state.idea,
    state.durationPref,
    state.voiceChoice,
    state.narrationScript,
    state.draftVoiceMeta,
    state.plan,
    state.history,
    state.answers,
    state.modelUsed,
    state.confirmedAt,
    state.packSnapshot,
    router,
  ]);

  const handleRunPlan = useCallback(async () => {
    const trimmedIdea = state.idea.trim();
    if (trimmedIdea.length < 12) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    dispatch({ type: 'START_PLANNING' });
    setPlanErrorMeta(null);
    setResumeCandidate(null);

    try {
      const adapter = await createPlanLlmAdapter({
        purpose: 'plan',
        onNotice: (notice) => dispatch({ type: 'SET_RETRY_NOTICE', notice }),
      });

      const chosenPack = selectedPackId
        ? allPacks.find((p) => p.pack.id === selectedPackId) ?? null
        : null;
      const packSnapshot: PackSnapshot | null = chosenPack
        ? makePackSnapshot(chosenPack.pack)
        : null;

      const isUpload = state.voiceChoice === 'upload';
      const targetDurationSec =
        isUpload && state.draftVoiceMeta
          ? lengthFromVoice(state.draftVoiceMeta.durationSec)
          : undefined;
      const narrationScript = isUpload ? state.narrationScript.trim() : undefined;

      const result = await planVideo(
        {
          idea: trimmedIdea,
          durationPref: state.durationPref,
          voiceMode: toPlanVoice(state.voiceChoice),
          ...(narrationScript ? { narrationScript } : {}),
          ...(targetDurationSec !== undefined ? { targetDurationSec } : {}),
          ...(packSnapshot && packSnapshot.planGuides.length > 0
            ? { packGuides: packSnapshot.planGuides }
            : {}),
        },
        {
          llm: adapter.llm,
          signal: controller.signal,
          onStage: (stage) => dispatch({ type: 'SET_STAGE', stage }),
        }
      );

      if (controller.signal.aborted) return;

      shouldFocusFirstBeatRef.current = true;
      setPlanErrorMeta(null);
      if (result.warnings.includes('Script was adjusted slightly')) {
        addToast({ type: 'info', title: 'Script was adjusted slightly' });
      }
      dispatch({
        type: 'PLAN_SUCCEEDED',
        plan: result.plan,
        fixed: result.fixed,
        warnings: result.warnings,
        model: adapter.model,
        packSnapshot,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortLike(err)) {
        setPlanErrorMeta(null);
        dispatch({ type: 'PLAN_CANCELED' });
        return;
      }
      const mapped = mapLlmErrorToUiError(err, {
        keyId: activeKeyId,
        currentModel: activeModel,
      });
      setPlanErrorMeta({
        details: mapped.details,
        lastWorkingModel: mapped.lastWorkingModel,
      });
      dispatch({
        type: 'PLAN_FAILED',
        error: { message: mapped.message, action: mapped.action },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [
    state.idea,
    state.durationPref,
    state.voiceChoice,
    state.draftVoiceMeta,
    state.narrationScript,
    selectedPackId,
    allPacks,
    activeKeyId,
    activeModel,
    addToast,
  ]);

  const handleRunRevise = useCallback(async () => {
    if (!state.plan) return;
    const instruction = composeReviseInstruction(
      state.reviseInput,
      state.plan.questions,
      state.answers
    );
    if (!instruction) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const previousPlan = state.plan;
    dispatch({ type: 'START_REVISING' });
    setPlanErrorMeta(null);

    try {
      const adapter = await createPlanLlmAdapter({
        purpose: 'revise',
        onNotice: (notice) => dispatch({ type: 'SET_RETRY_NOTICE', notice }),
      });

      const result = await revisePlan(
        {
          plan: previousPlan,
          instruction,
          ...(state.packSnapshot && state.packSnapshot.planGuides.length > 0
            ? { packGuides: state.packSnapshot.planGuides }
            : {}),
        },
        {
          llm: adapter.llm,
          signal: controller.signal,
          onStage: (stage) => dispatch({ type: 'SET_STAGE', stage }),
        }
      );

      if (controller.signal.aborted) return;

      const changes = diffPlans(previousPlan, result.plan);
      setPlanErrorMeta(null);
      dispatch({
        type: 'REVISE_SUCCEEDED',
        plan: result.plan,
        fixed: result.fixed,
        warnings: result.warnings,
        changes: changes.length > 0 ? changes : ['Refined the plan wording and structure'],
        model: adapter.model,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortLike(err)) {
        setPlanErrorMeta(null);
        dispatch({ type: 'PLAN_CANCELED' });
        return;
      }
      const mapped = mapLlmErrorToUiError(err, {
        keyId: activeKeyId,
        currentModel: activeModel,
      });
      setPlanErrorMeta({
        details: mapped.details,
        lastWorkingModel: mapped.lastWorkingModel,
      });
      dispatch({
        type: 'REVISE_FAILED',
        error: { message: mapped.message, action: mapped.action },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [state.plan, state.reviseInput, state.answers, state.packSnapshot, activeKeyId, activeModel]);

  const persistVoiceProject = useCallback(
    async (
      specToSave: VideoSpec,
      metaToSave: StoredBuildMeta | undefined,
      override?: {
        plan: VideoPlan;
        projectId: string;
        confirmedAt: string;
        changeLog?: ChangeLogEntry[];
      }
    ) => {
      const targetPlan = override?.plan ?? state.plan;
      if (!targetPlan) return;
      const targetProjectId = override?.projectId ?? projectIdRef.current ?? state.projectId;
      const targetConfirmedAt =
        override?.confirmedAt ?? state.confirmedAt ?? new Date().toISOString();
      const targetLog = override?.changeLog ?? changeLogRef.current;
      const ownerId = user?.id || 'local-device';
      const voiceMode = fromPlanVoice(targetPlan.needs.voice);
      const saved = await saveProjectWithLocalMirror(
        ownerId,
        buildVideoProjectPayload({
          id: targetProjectId,
          plan: targetPlan,
          spec: specToSave,
          idea: state.idea,
          durationPref: state.durationPref,
          model: metaToSave?.model ?? activeModel,
          confirmedAt: targetConfirmedAt,
          build: metaToSave,
          pack: state.packSnapshot ?? undefined,
          voicePlan: {
            mode: voiceMode,
            ...(state.narrationScript.trim() ? { hasScript: true } : {}),
          },
          narrationScript: voiceMode === 'upload' ? state.narrationScript : undefined,
          changeLog: targetLog.length > 0 ? targetLog : undefined,
        })
      );
      syncProjectRecordToStore(saved.record, targetProjectId);
      if (saved.record.id !== targetProjectId) {
        const oldScope = targetProjectId || 'draft';
        if (oldScope === 'draft') {
          await migrateVoiceScope('draft', saved.record.id);
        }
        if (loadedVoiceKeyRef.current?.startsWith(`${oldScope}::`)) {
          loadedVoiceKeyRef.current = `${saved.record.id}::${loadedVoiceKeyRef.current.slice(oldScope.length + 2)}`;
        }
        if (hydratedDraftVoiceIdRef.current?.startsWith(`${oldScope}::`)) {
          hydratedDraftVoiceIdRef.current = `${saved.record.id}::${hydratedDraftVoiceIdRef.current.slice(oldScope.length + 2)}`;
        }
        if (projectIdRef.current === targetProjectId) {
          projectIdRef.current = saved.record.id;
          dispatch({ type: 'SET_PROJECT_ID', projectId: saved.record.id });
          if (projectParam && projectParam === targetProjectId) {
            lastLoadedParamRef.current = saved.record.id;
            router.replace(`/new?project=${encodeURIComponent(saved.record.id)}`);
          }
        }
      }
    },
    [
      state.plan,
      state.confirmedAt,
      state.projectId,
      state.idea,
      state.durationPref,
      state.packSnapshot,
      state.narrationScript,
      activeModel,
      user,
      projectParam,
      router,
      syncProjectRecordToStore,
    ]
  );

  const persistVoiceProjectRef = useRef(persistVoiceProject);
  useEffect(() => {
    persistVoiceProjectRef.current = persistVoiceProject;
  }, [persistVoiceProject]);

  useEffect(() => {
    const onProjectMigrated = (event: Event) => {
      const detail = (
        event as CustomEvent<{ oldId: string; newId: string; record: ProjectRecord }>
      ).detail;
      if (!detail || !detail.oldId || !detail.newId || detail.oldId === detail.newId) return;
      if (projectIdRef.current !== detail.oldId) return;

      const oldScope = detail.oldId;
      if (loadedVoiceKeyRef.current?.startsWith(`${oldScope}::`)) {
        loadedVoiceKeyRef.current = `${detail.newId}::${loadedVoiceKeyRef.current.slice(oldScope.length + 2)}`;
      }
      if (hydratedDraftVoiceIdRef.current?.startsWith(`${oldScope}::`)) {
        hydratedDraftVoiceIdRef.current = `${detail.newId}::${hydratedDraftVoiceIdRef.current.slice(oldScope.length + 2)}`;
      }
      projectIdRef.current = detail.newId;
      dispatch({ type: 'SET_PROJECT_ID', projectId: detail.newId });
      syncProjectRecordToStore(detail.record, detail.oldId);
      if (projectParam === detail.oldId) {
        lastLoadedParamRef.current = detail.newId;
        router.replace(`/new?project=${encodeURIComponent(detail.newId)}`);
      }
    };
    window.addEventListener('jexra:project-migrated', onProjectMigrated);
    return () => window.removeEventListener('jexra:project-migrated', onProjectMigrated);
  }, [projectParam, router, syncProjectRecordToStore]);

  const cancelPendingClipPersist = useCallback(() => {
    if (clipSaveTimerRef.current !== null) {
      window.clearTimeout(clipSaveTimerRef.current);
      clipSaveTimerRef.current = null;
    }
    pendingClipSaveRef.current = null;
  }, []);

  const persistVoiceProjectDebounced = useCallback(
    (
      spec: VideoSpec,
      meta: StoredBuildMeta | undefined,
      override?: {
        plan: VideoPlan;
        projectId: string;
        confirmedAt: string;
        changeLog?: ChangeLogEntry[];
      }
    ) => {
      pendingClipSaveRef.current = { spec, meta, override };
      if (clipSaveTimerRef.current !== null) {
        window.clearTimeout(clipSaveTimerRef.current);
      }
      clipSaveTimerRef.current = window.setTimeout(() => {
        clipSaveTimerRef.current = null;
        const pending = pendingClipSaveRef.current;
        pendingClipSaveRef.current = null;
        if (!pending) return;
        persistVoiceProjectRef
          .current(pending.spec, pending.meta, pending.override)
          .catch(() => {
            addToast({
              type: 'error',
              title: 'Could not save changes',
              message: 'Check your connection or storage and try again.',
            });
          });
      }, 400);
    },
    [addToast]
  );

  const flushPendingClipPersist = useCallback(async () => {
    if (clipSaveTimerRef.current !== null) {
      window.clearTimeout(clipSaveTimerRef.current);
      clipSaveTimerRef.current = null;
    }
    const pending = pendingClipSaveRef.current;
    pendingClipSaveRef.current = null;
    if (pending) {
      await persistVoiceProjectRef.current(pending.spec, pending.meta, pending.override);
    }
  }, []);

  useEffect(() => {
    const onPageHide = () => {
      void flushPendingClipPersist();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingClipPersist();
      }
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void flushPendingClipPersist();
    };
  }, [flushPendingClipPersist]);

  // Core voice-attachment helpers used both inside Build (automatic) and Preview (manual / retry)
  const attachUploadedVoiceToTarget = useCallback(
    async (params: {
      spec: VideoSpec;
      plan: VideoPlan;
      scopeId: string;
      prevMeta: StoredBuildMeta | undefined;
      blob: Blob;
      fileName: string;
      signal?: AbortSignal;
      preservePrevAsset?: boolean;
      onStage?: (stage: 'reading' | 'matching') => void;
    }): Promise<
      | {
          ok: true;
          spec: VideoSpec;
          meta: StoredBuildMeta;
          peaks: Float32Array;
          baseWords: CaptionWord[];
          assetId: string;
          stored: boolean;
        }
      | {
          ok: false;
          aborted?: boolean;
          reason: string;
          voiceError: VoiceErrorState;
        }
    > => {
      params.onStage?.('reading');
      const decoded = await decodeVoiceFile(params.blob);
      if (params.signal?.aborted) {
        return {
          ok: false,
          aborted: true,
          reason: 'Canceled.',
          voiceError: { reason: 'unsupported' },
        };
      }
      if (!decoded.ok) {
        return {
          ok: false,
          reason: formatVoiceRejectText(decoded.reason, decoded.durationSec),
          voiceError: { reason: decoded.reason, durationSec: decoded.durationSec },
        };
      }

      params.onStage?.('matching');
      const env = buildEnvelope(decoded.samplesMono16k, decoded.sampleRate);
      const detection = detectSpeech(env);
      if (detection.segments.length === 0) {
        return {
          ok: false,
          reason: "We couldn't hear speech in this file.",
          voiceError: { reason: 'silent', durationSec: decoded.durationSec },
        };
      }

      const alignment = alignNarration({
        beats: params.plan.beats.map((b) => ({ id: b.id, narration: b.narration })),
        segments: detection.segments,
        pauses: detection.pauses,
        speechStart: detection.speechStart,
        speechEnd: detection.speechEnd,
        locale: params.plan.language,
      });

      const originalDurations =
        params.prevMeta?.originalDurations &&
        params.prevMeta.originalDurations.length === params.spec.scenes.length
          ? params.prevMeta.originalDurations
          : params.spec.scenes.map((s) => s.dur);

      const retimed = retimeSpec(params.spec, alignment, {
        assetId: decoded.assetId,
        mime: decoded.mime,
        bytes: decoded.bytes,
        audioDurationSec: decoded.durationSec,
        offsetSec: 0,
        gain: params.spec.audio.voice?.gain ?? 1,
      });

      const validated = validateSpec(retimed.spec, registry);
      const finalSpec = validated.spec ?? retimed.spec;

      const stored = await putVoice(params.scopeId, decoded.assetId, params.blob, {
        fileName: params.fileName,
        mime: decoded.mime,
        bytes: decoded.bytes,
        durationSec: decoded.durationSec,
        updatedAt: Date.now(),
      });

      const prevAssetId = params.spec.audio.voice?.assetId;
      const preservedIds = getPreservedAssetIdsFromHistory(editHistoryRef.current);
      if (
        !params.preservePrevAsset &&
        prevAssetId &&
        prevAssetId !== decoded.assetId &&
        !preservedIds.has(prevAssetId)
      ) {
        await deleteVoice(params.scopeId, prevAssetId);
      }

      const nextMeta: StoredBuildMeta = {
        callsUsed: params.prevMeta?.callsUsed ?? 0,
        maxCalls: params.prevMeta?.maxCalls ?? 0,
        fixed: params.prevMeta?.fixed ?? [],
        warnings: params.prevMeta?.warnings ?? [],
        lintWarnings: params.prevMeta?.lintWarnings ?? [],
        fallbackBeatIds: params.prevMeta?.fallbackBeatIds ?? [],
        model: params.prevMeta?.model ?? activeModel,
        builtAt: params.prevMeta?.builtAt ?? new Date().toISOString(),
        promptVersion: params.prevMeta?.promptVersion ?? DIRECTOR_PROMPT_VERSION,
        originalDurations,
        voiceFileName: params.fileName,
        voiceConfidence: alignment.confidence,
        voiceSource: 'upload',
      };

      return {
        ok: true,
        spec: finalSpec,
        meta: nextMeta,
        peaks: decoded.peaks,
        baseWords: alignment.words,
        assetId: decoded.assetId,
        stored,
      };
    },
    [registry, activeModel]
  );

  const attachAiVoiceToTarget = useCallback(
    async (params: {
      spec: VideoSpec;
      plan: VideoPlan;
      scopeId: string;
      prevMeta: StoredBuildMeta | undefined;
      req: GenerateAiVoiceRequest;
      signal: AbortSignal;
      preservePrevAsset?: boolean;
      onStage: (stage: 'generating' | 'reading' | 'matching') => void;
    }): Promise<
      | {
          ok: true;
          spec: VideoSpec;
          meta: StoredBuildMeta;
          peaks: Float32Array;
          baseWords: CaptionWord[];
          assetId: string;
          blob: Blob;
          reused: boolean;
          stored: boolean;
        }
      | {
          ok: false;
          aborted?: boolean;
          reason: string;
          kind: string;
          details?: string;
          overDurationSec?: number;
        }
    > => {
      try {
        const cacheParams = {
          projectId: params.scopeId,
          script: params.req.script,
          voiceId: params.req.voiceId,
          modelId: params.req.modelId,
          languageCode: params.req.languageCode,
          speed: params.req.speed,
        };

        let audioBlob: Blob;
        let alignment: ElevenCharAlignment | null = null;
        let normalizedAlignment: ElevenCharAlignment | null = null;
        let reused = false;

        const cached = await getCachedAiVoice(cacheParams);
        if (params.signal.aborted) {
          return { ok: false, aborted: true, reason: 'Canceled.', kind: 'abort' };
        }

        if (cached) {
          audioBlob = cached.blob;
          alignment = cached.alignment;
          normalizedAlignment = cached.normalizedAlignment;
          reused = true;
        } else {
          const fresh = await ensureFreshCredentials({
            onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
            onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
          });
          if (!fresh.ok) {
            if (fresh.reason === 'needs_reconnect') {
              setElevenLabsNeedsReconnect(fresh.message);
            } else {
              setElevenLabsProblem({
                message: fresh.message,
                details: fresh.reason,
              });
            }
            return {
              ok: false,
              reason: fresh.message,
              kind: fresh.reason === 'network' ? 'network' : 'auth',
            };
          }

          const onUnauthorizedRefresh = async () => {
            const retried = await ensureFreshCredentials({
              forceRefresh: true,
              onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
              onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
            });
            if (!retried.ok) {
              if (retried.reason === 'needs_reconnect') {
                setElevenLabsNeedsReconnect(retried.message);
              }
              return null;
            }
            return retried.creds;
          };

          params.onStage('generating');
          const tts = await textToSpeechWithTimestamps(
            fresh.creds,
            {
              voiceId: params.req.voiceId,
              text: params.req.script,
              modelId: params.req.modelId,
              languageCode: params.req.languageCode,
              speed: params.req.speed,
            },
            { signal: params.signal, onUnauthorizedRefresh }
          );
          if (params.signal.aborted) {
            return { ok: false, aborted: true, reason: 'Canceled.', kind: 'abort' };
          }

          audioBlob = tts.audioBlob;
          alignment = tts.alignment;
          normalizedAlignment = tts.normalizedAlignment;

          await putCachedAiVoice(cacheParams, {
            blob: audioBlob,
            mime: tts.mime,
            alignment,
            normalizedAlignment,
            voiceId: params.req.voiceId,
            voiceName: params.req.voiceName,
            modelId: params.req.modelId,
            languageCode: params.req.languageCode,
            speed: params.req.speed,
          });
        }

        params.onStage('reading');
        const decoded = await decodeVoiceFile(audioBlob);
        if (params.signal.aborted) {
          return { ok: false, aborted: true, reason: 'Canceled.', kind: 'abort' };
        }
        if (!decoded.ok) {
          if (decoded.reason === 'too_long' && decoded.durationSec !== undefined) {
            return {
              ok: false,
              reason: `AI narration came out to ${decoded.durationSec.toFixed(1)} s (limit is 60 s).`,
              kind: 'unknown',
              overDurationSec: decoded.durationSec,
            };
          }
          return {
            ok: false,
            reason: 'Generated audio could not be decoded on this browser.',
            kind: 'unknown',
          };
        }

        params.onStage('matching');
        const charAligned = alignFromCharTimings({
          beats: params.plan.beats.map((b) => ({ id: b.id, narration: b.narration })),
          text: params.req.script,
          alignment,
          normalizedAlignment,
          audioDurationSec: decoded.durationSec,
          locale: params.req.languageCode,
        });

        const originalDurations =
          params.prevMeta?.originalDurations &&
          params.prevMeta.originalDurations.length === params.spec.scenes.length
            ? params.prevMeta.originalDurations
            : params.spec.scenes.map((s) => s.dur);

        const retimed = retimeSpec(params.spec, charAligned, {
          assetId: decoded.assetId,
          mime: decoded.mime,
          bytes: decoded.bytes,
          audioDurationSec: decoded.durationSec,
          offsetSec: 0,
          gain: params.spec.audio.voice?.gain ?? 1,
        });

        const validated = validateSpec(retimed.spec, registry);
        const finalSpec = validated.spec ?? retimed.spec;

        const fileLabel = `AI voice · ${params.req.voiceName}`;
        const stored = await putVoice(params.scopeId, decoded.assetId, audioBlob, {
          fileName: fileLabel,
          mime: decoded.mime,
          bytes: decoded.bytes,
          durationSec: decoded.durationSec,
          updatedAt: Date.now(),
        });

        const prevAssetId = params.spec.audio.voice?.assetId;
        const preservedIds = getPreservedAssetIdsFromHistory(editHistoryRef.current);
        if (
          !params.preservePrevAsset &&
          prevAssetId &&
          prevAssetId !== decoded.assetId &&
          !preservedIds.has(prevAssetId)
        ) {
          await deleteVoice(params.scopeId, prevAssetId);
        }

        const nextMeta: StoredBuildMeta = {
          callsUsed: params.prevMeta?.callsUsed ?? 0,
          maxCalls: params.prevMeta?.maxCalls ?? 0,
          fixed: params.prevMeta?.fixed ?? [],
          warnings: params.prevMeta?.warnings ?? [],
          lintWarnings: params.prevMeta?.lintWarnings ?? [],
          fallbackBeatIds: params.prevMeta?.fallbackBeatIds ?? [],
          model: params.prevMeta?.model ?? activeModel,
          builtAt: params.prevMeta?.builtAt ?? new Date().toISOString(),
          promptVersion: params.prevMeta?.promptVersion ?? DIRECTOR_PROMPT_VERSION,
          originalDurations,
          voiceFileName: fileLabel,
          voiceConfidence: charAligned.confidence,
          voiceSource: 'ai',
          voiceModelId: params.req.modelId,
          voiceLanguage: params.req.languageCode,
        };

        return {
          ok: true,
          spec: finalSpec,
          meta: nextMeta,
          peaks: decoded.peaks,
          baseWords: charAligned.words,
          assetId: decoded.assetId,
          blob: audioBlob,
          reused,
          stored,
        };
      } catch (err) {
        if (params.signal.aborted) {
          return { ok: false, aborted: true, reason: 'Canceled.', kind: 'abort' };
        }
        const ce =
          err instanceof ConnectionError
            ? err
            : new ConnectionError({
                kind: 'unknown',
                userMessage: 'Could not generate AI voice. Please try again.',
                details: err instanceof Error ? err.message : 'Unknown error',
              });
        if (ce.kind === 'abort') {
          return { ok: false, aborted: true, reason: 'Canceled.', kind: 'abort' };
        }
        if (ce.kind === 'auth' || ce.kind === 'missing_permission') {
          setElevenLabsProblem({ message: ce.userMessage, details: ce.details });
        }
        return {
          ok: false,
          reason: ce.userMessage,
          kind: ce.kind,
          details: ce.details,
        };
      }
    },
    [
      registry,
      activeModel,
      setElevenLabsProblem,
      setElevenLabsNeedsReconnect,
      setElevenLabsTokenExpiry,
    ]
  );

  // Resolves catalog & auto picks ElevenLabs voice + model for Build or Preview retry
  const resolveAutoAiVoiceRequest = useCallback(
    async (
      plan: VideoPlan,
      signal?: AbortSignal,
      overrides?: { speed?: number; overrideVoiceId?: string }
    ): Promise<
      | { ok: true; req: GenerateAiVoiceRequest }
      | { ok: false; reason: string }
    > => {
      const fullScript = buildNarrationScript(plan.beats);
      if (!fullScript.trim()) {
        return { ok: false, reason: 'No narration text found in this plan.' };
      }

      const detected = detectLanguage(fullScript, plan.language);
      let connMeta = useConnectionsStore.getState().elevenlabs;

      if (!isElevenMetaConnected(connMeta)) {
        return { ok: false, reason: 'ElevenLabs is not signed in.' };
      }

      if (connMeta.voicesCache.length === 0 || connMeta.modelsCache.length === 0) {
        const fresh = await ensureFreshCredentials({
          onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
          onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
        });
        if (signal?.aborted) {
          return { ok: false, reason: 'Canceled.' };
        }
        if (!fresh.ok) {
          if (fresh.reason === 'needs_reconnect') {
            setElevenLabsNeedsReconnect(fresh.message);
          }
          return { ok: false, reason: fresh.message };
        }
        const onUnauthorizedRefresh = async () => {
          const retried = await ensureFreshCredentials({
            forceRefresh: true,
            onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
            onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
          });
          return retried.ok ? retried.creds : null;
        };
        try {
          const [models, voices] = await Promise.all([
            listModels(fresh.creds, { onUnauthorizedRefresh }),
            listVoices(fresh.creds, { onUnauthorizedRefresh }),
          ]);
          setElevenLabsCatalog({ models, voices });
          connMeta = useConnectionsStore.getState().elevenlabs;
        } catch (err) {
          const ce = err instanceof ConnectionError ? err : null;
          return {
            ok: false,
            reason: ce?.userMessage ?? 'Could not load ElevenLabs voices.',
          };
        }
      }

      const modelPick = pickTtsModel({
        models: connMeta.modelsCache,
        languageCode: detected.code,
      });
      if (!modelPick.ok) {
        return { ok: false, reason: modelPick.reason };
      }

      const voices = connMeta.voicesCache;
      const requestedVoice = overrides?.overrideVoiceId
        ? voices.find(
            (v) =>
              v.voice_id === overrides.overrideVoiceId ||
              v.name.toLowerCase() === overrides.overrideVoiceId?.toLowerCase()
          )
        : undefined;
      const remembered = connMeta.voiceByLanguage[detected.code.toLowerCase()];
      const activeVoice = requestedVoice
        ? { voiceId: requestedVoice.voice_id, voiceName: requestedVoice.name }
        : remembered
          ? (() => {
              const still = voices.find((v) => v.voice_id === remembered.voiceId);
              return still
                ? { voiceId: still.voice_id, voiceName: still.name }
                : { voiceId: remembered.voiceId, voiceName: remembered.voiceName };
            })()
          : voices.length > 0
            ? { voiceId: voices[0].voice_id, voiceName: voices[0].name }
            : null;

      if (!activeVoice) {
        return { ok: false, reason: 'No ElevenLabs voice is available on this account.' };
      }

      const targetSpeed = clampVoiceSpeed(overrides?.speed ?? aiVoiceSpeed);

      return {
        ok: true,
        req: {
          script: fullScript,
          voiceId: activeVoice.voiceId,
          voiceName: activeVoice.voiceName,
          modelId: modelPick.modelId,
          languageCode: detected.code,
          speed: modelPick.supportsSpeed ? targetSpeed : 1,
        },
      };
    },
    [
      aiVoiceSpeed,
      setElevenLabsCatalog,
      setElevenLabsNeedsReconnect,
      setElevenLabsTokenExpiry,
    ]
  );

  // Automatic voice + caption stage executed inside Build before entering Preview
  const executePostBuildVoice = useCallback(
    async (params: {
      spec: VideoSpec;
      plan: VideoPlan;
      projectId: string;
      confirmedAt: string;
      meta: StoredBuildMeta;
      signal: AbortSignal;
    }): Promise<{
      aborted: boolean;
      spec: VideoSpec;
      meta: StoredBuildMeta;
    }> => {
      const voiceMode = fromPlanVoice(params.plan.needs.voice);

      if (voiceMode === 'none') {
        postBuildVoiceDispatch({ type: 'RESET', mode: 'none' });
        return { aborted: false, spec: params.spec, meta: params.meta };
      }

      postBuildVoiceDispatch({ type: 'START', mode: voiceMode });

      if (voiceMode === 'upload') {
        const assetId = state.draftVoiceMeta?.assetId ?? params.spec.audio.voice?.assetId;
        if (!assetId) {
          postBuildVoiceDispatch({
            type: 'FAIL',
            reason: 'No voice file was uploaded.',
          });
          return { aborted: false, spec: params.spec, meta: params.meta };
        }

        let rec = await getVoice(params.projectId, assetId);
        if (!rec) {
          rec = await getVoice('draft', assetId);
        }
        if (params.signal.aborted) {
          return { aborted: true, spec: params.spec, meta: params.meta };
        }
        if (!rec) {
          postBuildVoiceDispatch({
            type: 'FAIL',
            reason: "Your voice file wasn't found on this device.",
          });
          return { aborted: false, spec: params.spec, meta: params.meta };
        }

        const fileName =
          rec.meta?.fileName ??
          state.draftVoiceMeta?.fileName ??
          params.meta.voiceFileName ??
          'Voice recording';

        const aligned = await attachUploadedVoiceToTarget({
          spec: params.spec,
          plan: params.plan,
          scopeId: params.projectId,
          prevMeta: params.meta,
          blob: rec.blob,
          fileName,
          signal: params.signal,
          onStage: (s) =>
            postBuildVoiceDispatch({
              type: 'STAGE',
              stage: s === 'reading' ? 'aligning' : 'matching',
            }),
        });

        if (aligned.ok) {
          voiceBaseWordsRef.current = aligned.baseWords;
          loadedVoiceKeyRef.current = `${params.projectId}::${aligned.assetId}`;
          const nextUrl = URL.createObjectURL(rec.blob);
          replaceVoiceUrl(nextUrl);
          setVoicePeaks(aligned.peaks);
          setVoiceMissing(false);
          setVoiceError(null);
          setAiVoiceError(null);
          setAiVoiceReused(false);
          setAiOverDurationSec(null);
          await persistVoiceProject(aligned.spec, aligned.meta, {
            plan: params.plan,
            projectId: params.projectId,
            confirmedAt: params.confirmedAt,
          });
          if (!aligned.stored) {
            addToast({ type: 'error', title: VOICE_SAVE_ERROR_TITLE });
          }
          postBuildVoiceDispatch({ type: 'SUCCEED' });
          return { aborted: false, spec: aligned.spec, meta: aligned.meta };
        }

        if (aligned.aborted) {
          return { aborted: true, spec: params.spec, meta: params.meta };
        }

        setVoiceError(aligned.voiceError);
        postBuildVoiceDispatch({ type: 'FAIL', reason: aligned.reason });
        return { aborted: false, spec: params.spec, meta: params.meta };
      }

      // AI voice mode
      const resolved = await resolveAutoAiVoiceRequest(params.plan, params.signal);
      if (params.signal.aborted) {
        return { aborted: true, spec: params.spec, meta: params.meta };
      }
      if (!resolved.ok) {
        postBuildVoiceDispatch({ type: 'FAIL', reason: resolved.reason });
        return { aborted: false, spec: params.spec, meta: params.meta };
      }

      const aiResult = await attachAiVoiceToTarget({
        spec: params.spec,
        plan: params.plan,
        scopeId: params.projectId,
        prevMeta: params.meta,
        req: resolved.req,
        signal: params.signal,
        onStage: (s) =>
          postBuildVoiceDispatch({
            type: 'STAGE',
            stage: s === 'reading' ? 'aligning' : s,
          }),
      });

      if (aiResult.ok) {
        voiceBaseWordsRef.current = aiResult.baseWords;
        loadedVoiceKeyRef.current = `${params.projectId}::${aiResult.assetId}`;
        const nextUrl = URL.createObjectURL(aiResult.blob);
        replaceVoiceUrl(nextUrl);
        setVoicePeaks(aiResult.peaks);
        setVoiceMissing(false);
        setVoiceError(null);
        setAiVoiceError(null);
        setAiVoiceReused(aiResult.reused);
        setAiOverDurationSec(null);
        await persistVoiceProject(aiResult.spec, aiResult.meta, {
          plan: params.plan,
          projectId: params.projectId,
          confirmedAt: params.confirmedAt,
        });
        if (!aiResult.stored) {
          addToast({ type: 'error', title: VOICE_SAVE_ERROR_TITLE });
        }
        postBuildVoiceDispatch({ type: 'SUCCEED' });
        return { aborted: false, spec: aiResult.spec, meta: aiResult.meta };
      }

      if (aiResult.aborted) {
        return { aborted: true, spec: params.spec, meta: params.meta };
      }

      if (aiResult.overDurationSec !== undefined) {
        setAiOverDurationSec(aiResult.overDurationSec);
      } else {
        setAiVoiceError({
          kind: aiResult.kind,
          message: aiResult.reason,
          details: aiResult.details,
        });
      }
      postBuildVoiceDispatch({ type: 'FAIL', reason: aiResult.reason });
      return { aborted: false, spec: params.spec, meta: params.meta };
    },
    [
      state.draftVoiceMeta,
      attachUploadedVoiceToTarget,
      attachAiVoiceToTarget,
      resolveAutoAiVoiceRequest,
      persistVoiceProject,
      replaceVoiceUrl,
      addToast,
    ]
  );

  const runDirectorBuild = useCallback(
    async (input: {
      plan: VideoPlan;
      projectId: string;
      confirmedAt: string;
      fresh: boolean;
      packSnapshot?: PackSnapshot | null;
    }) => {
      if (buildingGuardRef.current) return;
      buildingGuardRef.current = true;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (input.fresh) {
        resumeScenesRef.current = {};
        setResumeCompletedCount(0);
      }

      const initialStatuses: Record<string, DirectorStage> = {};
      for (const beat of input.plan.beats) {
        initialStatuses[beat.id] = resumeScenesRef.current[beat.id] ? 'done' : 'waiting';
      }

      const maxCalls = input.plan.beats.length * 2 + 2;
      const chosenVoiceMode = fromPlanVoice(input.plan.needs.voice);
      postBuildVoiceDispatch({ type: 'RESET', mode: chosenVoiceMode });
      setSceneStatuses(initialStatuses);
      setBuildCallsUsed(0);
      setBuildMaxCalls(maxCalls);
      setBuildStartedAt(Date.now());
      setBuildModelName(activeModel);
      setBuildRetryNotice(null);
      setBuildError(null);
      setBuilding(true);

      try {
        const adapter = await createPlanLlmAdapter({
          purpose: 'scene',
          onNotice: (notice) => setBuildRetryNotice(notice),
        });
        setBuildModelName(adapter.model ?? activeModel);

        const result = await directVideo(
          input.plan,
          {
            llm: adapter.llm,
            registry,
            signal: controller.signal,
            onProgress: (ev) => {
              setBuildCallsUsed(ev.callsUsed);
              setBuildMaxCalls(ev.maxCalls);
              if (ev.retryNotice) {
                setBuildRetryNotice(ev.retryNotice);
              }
              setSceneStatuses((prev) => ({
                ...prev,
                [ev.beatId]: ev.stage,
              }));
            },
          },
          {
            maxCalls,
            resume: input.fresh ? undefined : resumeScenesRef.current,
            ...(input.packSnapshot && input.packSnapshot.directorSections.length > 0
              ? { extraPromptSections: input.packSnapshot.directorSections }
              : {}),
            onSceneDone: (directed) => {
              resumeScenesRef.current = {
                ...resumeScenesRef.current,
                [directed.beatId]: directed,
              };
              setResumeCompletedCount(Object.keys(resumeScenesRef.current).length);
            },
          }
        );

        if (controller.signal.aborted) return;

        const baseMeta: StoredBuildMeta = {
          callsUsed: result.callsUsed,
          maxCalls: result.maxCalls,
          fixed: result.fixed,
          warnings: result.warnings,
          lintWarnings: result.lintWarnings,
          fallbackBeatIds: result.fallbackBeatIds,
          model: adapter.model ?? activeModel,
          builtAt: new Date().toISOString(),
          promptVersion: DIRECTOR_PROMPT_VERSION,
          originalDurations: result.spec.scenes.map((s) => s.dur),
        };

        const ownerId = user?.id || 'local-device';
        const voiceModeForSave = fromPlanVoice(input.plan.needs.voice);
        const videoPayload = buildVideoProjectPayload({
          id: input.projectId,
          plan: input.plan,
          spec: result.spec,
          idea: state.idea,
          durationPref: state.durationPref,
          model: adapter.model ?? activeModel,
          confirmedAt: input.confirmedAt,
          build: baseMeta,
          pack: input.packSnapshot ?? undefined,
          voicePlan: {
            mode: voiceModeForSave,
            ...(state.narrationScript.trim() ? { hasScript: true } : {}),
          },
          narrationScript:
            voiceModeForSave === 'upload' ? state.narrationScript : undefined,
        });
        const saved = await saveProjectWithLocalMirror(ownerId, videoPayload);
        syncProjectRecordToStore(saved.record, input.projectId);

        if (controller.signal.aborted) return;

        // Finish voice + captions cleanly inside Build before opening Preview
        const postVoice = await executePostBuildVoice({
          spec: result.spec,
          plan: input.plan,
          projectId: saved.record.id,
          confirmedAt: input.confirmedAt,
          meta: baseMeta,
          signal: controller.signal,
        });

        if (postVoice.aborted || controller.signal.aborted) {
          return;
        }

        resumeScenesRef.current = {};
        setResumeCompletedCount(0);
        changeLogRef.current = [];
        setChangeLog([]);
        setBuiltSpec(postVoice.spec);
        setBuildMeta(postVoice.meta);
        setBuildRetryNotice(null);
        dispatch({ type: 'ENTER_PREVIEW', projectId: saved.record.id });
        addToast({
          type: 'success',
          title:
            result.fallbackBeatIds.length > 0
              ? 'Video ready (some simple scenes used)'
              : 'Video built and saved',
        });
      } catch (err) {
        if (controller.signal.aborted || isAbortLike(err)) {
          setBuildRetryNotice(null);
          return;
        }
        const mapped = mapLlmErrorToUiError(err, {
          keyId: activeKeyId,
          currentModel: activeModel,
        });
        setBuildError({
          message: mapped.message,
          action: mapped.action,
          details: mapped.details,
          lastWorkingModel: mapped.lastWorkingModel,
        });
        setBuildRetryNotice(null);
      } finally {
        buildingGuardRef.current = false;
        setBuilding(false);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [
      activeKeyId,
      activeModel,
      registry,
      user,
      state.idea,
      state.durationPref,
      state.narrationScript,
      syncProjectRecordToStore,
      executePostBuildVoice,
      addToast,
    ]
  );

  const handleConfirmAndBuild = useCallback(async () => {
    if (!state.plan) return;
    const normalized = normalizePlan(state.plan, { durationPref: state.durationPref }).plan;
    const errors = getBlockingPlanErrors(normalized);
    if (errors.length > 0) return;

    setSavingConfirm(true);

    try {
      const confirmedAt = new Date().toISOString();
      const voiceMode = fromPlanVoice(normalized.needs.voice);
      const payload = buildPlanProjectPayload({
        id: state.projectId,
        plan: normalized,
        idea: state.idea,
        durationPref: state.durationPref,
        model: state.modelUsed ?? activeModel,
        confirmedAt,
        pack: state.packSnapshot ?? undefined,
        voicePlan: {
          mode: voiceMode,
          ...(state.narrationScript.trim() ? { hasScript: true } : {}),
        },
        narrationScript: voiceMode === 'upload' ? state.narrationScript : undefined,
      });

      const ownerId = user?.id || 'local-device';
      const saved = await saveProjectWithLocalMirror(ownerId, payload);
      syncProjectRecordToStore(saved.record, state.projectId);

      // Migrate pre-uploaded draft voice blob from 'draft' scope to real saved.record.id scope
      if (state.draftVoiceMeta && (!state.projectId || state.projectId !== saved.record.id)) {
        const oldScope = state.projectId || 'draft';
        const draftRec = await getVoice(oldScope, state.draftVoiceMeta.assetId);
        if (draftRec) {
          const stored = await putVoice(
            saved.record.id,
            state.draftVoiceMeta.assetId,
            draftRec.blob,
            draftRec.meta
          );
          if (!stored) {
            addToast({ type: 'error', title: VOICE_SAVE_ERROR_TITLE });
          } else if (oldScope === 'draft') {
            await deleteVoice('draft', state.draftVoiceMeta.assetId);
          }
        }
      }

      clearPersistedDraft();
      setConfirmOpen(false);
      dispatch({
        type: 'CONFIRM_SAVED',
        projectId: saved.record.id,
        confirmedAt,
      });

      void runDirectorBuild({
        plan: normalized,
        projectId: saved.record.id,
        confirmedAt,
        fresh: true,
        packSnapshot: state.packSnapshot,
      });
    } catch {
      addToast({
        type: 'error',
        title: 'Could not save plan',
        message: 'Please try again.',
      });
    } finally {
      setSavingConfirm(false);
    }
  }, [
    state.plan,
    state.durationPref,
    state.projectId,
    state.idea,
    state.modelUsed,
    state.packSnapshot,
    state.narrationScript,
    state.draftVoiceMeta,
    activeModel,
    user,
    syncProjectRecordToStore,
    addToast,
    runDirectorBuild,
  ]);

  const handleRetryRemainingBuild = useCallback(() => {
    if (!state.plan || !state.projectId) return;
    const normalized = normalizePlan(state.plan, { durationPref: state.durationPref }).plan;
    void runDirectorBuild({
      plan: normalized,
      projectId: state.projectId,
      confirmedAt: state.confirmedAt ?? new Date().toISOString(),
      fresh: false,
      packSnapshot: state.packSnapshot,
    });
  }, [
    state.plan,
    state.projectId,
    state.durationPref,
    state.confirmedAt,
    state.packSnapshot,
    runDirectorBuild,
  ]);

  const captureCurrentSnapshotInput = useCallback(
    (label: string): EditSnapshotInput | null => {
      const currentPlan = planRef.current ?? state.plan;
      const currentSpec = builtSpecRef.current ?? builtSpec;
      if (!currentPlan || !currentSpec) return null;
      return {
        label,
        plan: currentPlan,
        spec: currentSpec,
        buildMeta: buildMetaRef.current ?? buildMeta,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(currentPlan.needs.voice),
          assetId: currentSpec.audio.voice?.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      };
    },
    [state.plan, builtSpec, buildMeta]
  );

  const restoreEditSnapshot = useCallback(
    (snap: EditSnapshot) => {
      const scopeId = projectIdRef.current || 'draft';
      cancelPendingClipPersist();
      pendingVoiceUndoRef.current = null;
      historyRestoreSeqRef.current += 1;
      const restoreSeq = historyRestoreSeqRef.current;

      builtSpecRef.current = snap.spec;
      buildMetaRef.current = snap.buildMeta;
      planRef.current = snap.plan;
      setBuiltSpec(snap.spec);
      setBuildMeta(snap.buildMeta);
      dispatch({ type: 'SET_PREVIEW_PLAN', plan: snap.plan });
      if (snap.voiceRef) {
        aiVoiceSpeedRef.current = snap.voiceRef.aiVoiceSpeed;
        setAiVoiceSpeed(snap.voiceRef.aiVoiceSpeed);
      }

      const restoredAssetId = snap.spec.audio.voice?.assetId;
      if (restoredAssetId) {
        const off = snap.spec.audio.voice?.offsetSec ?? 0;
        voiceBaseWordsRef.current = (snap.spec.captions.words ?? []).map((w) => ({
          t0: Math.max(0, w.t0 - off),
          t1: Math.max(0.001, w.t1 - off),
          text: w.text,
          ...(w.brk === true ? { brk: true } : {}),
          ...(w.phraseStyle ? { phraseStyle: w.phraseStyle } : {}),
        }));

        const targetKey = `${scopeId}::${restoredAssetId}`;
        const loadedKey = loadedVoiceKeyRef.current;
        const alreadyLoaded =
          Boolean(voiceUrlRef.current) &&
          !voiceMissingRef.current &&
          loadedKey !== null &&
          (loadedKey === targetKey || loadedKey.endsWith(`::${restoredAssetId}`));

        if (alreadyLoaded) {
          loadedVoiceKeyRef.current = targetKey;
        } else {
          loadedVoiceKeyRef.current = targetKey;
          void (async () => {
            const rec = await getVoice(scopeId, restoredAssetId);
            if (restoreSeq !== historyRestoreSeqRef.current) return;
            if (rec) {
              replaceVoiceUrl(URL.createObjectURL(rec.blob));
              voiceMissingRef.current = false;
              setVoiceMissing(false);
              const peaks = await decodeVoicePeaks(rec.blob);
              if (restoreSeq !== historyRestoreSeqRef.current) return;
              if (peaks && peaks.length > 0) {
                loadedVoiceKeyRef.current = targetKey;
                setVoicePeaks(peaks);
              } else {
                setVoicePeaks(null);
              }
            } else {
              loadedVoiceKeyRef.current = null;
              replaceVoiceUrl(null);
              setVoicePeaks(null);
              voiceMissingRef.current = true;
              setVoiceMissing(true);
            }
          })();
        }
      } else {
        loadedVoiceKeyRef.current = null;
        voiceBaseWordsRef.current = [];
        replaceVoiceUrl(null);
        setVoicePeaks(null);
        voiceMissingRef.current = false;
        setVoiceMissing(false);
      }

      const restoredLog = snap.changeLog ?? [];
      changeLogRef.current = restoredLog;
      setChangeLog(restoredLog);

      persistVoiceProjectDebounced(snap.spec, snap.buildMeta, {
        plan: snap.plan,
        projectId: scopeId,
        confirmedAt: confirmedAtRef.current ?? new Date().toISOString(),
        changeLog: restoredLog,
      });
    },
    [cancelPendingClipPersist, replaceVoiceUrl, persistVoiceProjectDebounced]
  );

  const handleUndoLastEdit = useCallback(() => {
    if (redoing) return;
    const popped = popLastEditSnapshot(editHistoryRef.current);
    if (!popped.snapshot) return;

    const snap = popped.snapshot;
    let nextBuffer = popped.buffer;
    const currentInput = captureCurrentSnapshotInput(snap.label);
    if (currentInput) {
      const baseKey = computeEditHistoryKey(snap.spec, snap.plan);
      const redoRes = pushEditRedoSnapshot(nextBuffer, currentInput, baseKey);
      if (redoRes.pushed) {
        nextBuffer = redoRes.buffer;
      }
    }

    lastUndoCoalesceRef.current = null;
    editHistoryRef.current = nextBuffer;
    setEditHistory(nextBuffer);

    restoreEditSnapshot(snap);

    addToast({
      type: 'info',
      title: `Undid: ${snap.label}`,
      groupKey: 'edit-history',
    });
    emitEditEvent({
      type: 'undo',
      label: snap.label,
      remainingUndoCount: nextBuffer.entries.length,
    });
  }, [
    redoing,
    captureCurrentSnapshotInput,
    restoreEditSnapshot,
    addToast,
    emitEditEvent,
  ]);

  const handleRedoLastEdit = useCallback(() => {
    if (redoing) return;
    const topRedo = editHistoryRef.current.redo[0];
    if (!topRedo) return;
    const currentPlan = planRef.current ?? state.plan;
    const currentSpec = builtSpecRef.current ?? builtSpec;
    if (!currentPlan || !currentSpec) return;
    if (topRedo.baseKey !== computeEditHistoryKey(currentSpec, currentPlan)) {
      return;
    }

    const popped = popLastEditRedoSnapshot(editHistoryRef.current);
    if (!popped.entry) return;

    const snap = popped.entry.snapshot;
    let nextBuffer = popped.buffer;
    const currentInput = captureCurrentSnapshotInput(snap.label);
    if (currentInput) {
      const undoRes = pushEditSnapshot(nextBuffer, currentInput);
      if (undoRes.pushed) {
        nextBuffer = undoRes.buffer;
      }
    }

    lastUndoCoalesceRef.current = null;
    editHistoryRef.current = nextBuffer;
    setEditHistory(nextBuffer);

    restoreEditSnapshot(snap);

    addToast({
      type: 'info',
      title: `Redid: ${snap.label}`,
      groupKey: 'edit-history',
    });
  }, [
    redoing,
    state.plan,
    builtSpec,
    captureCurrentSnapshotInput,
    restoreEditSnapshot,
    addToast,
  ]);

  const topRedoEntry = editHistory.redo[0];
  const canRedoEdit = useMemo(() => {
    if (!topRedoEntry || !builtSpec || !state.plan) return false;
    return topRedoEntry.baseKey === computeEditHistoryKey(builtSpec, state.plan);
  }, [topRedoEntry, builtSpec, state.plan]);

  const buildCurrentChangePlanState = useCallback(
    (plan: VideoPlan, spec: VideoSpec, skipReviseForPlanChange?: boolean) => {
      const voiceMode = fromPlanVoice(plan.needs.voice);
      const detected = detectLanguage(buildNarrationScript(plan.beats), plan.language);
      const langVoice = elevenMeta.voiceByLanguage[detected.code.toLowerCase()];
      const modelPick = pickTtsModel({
        models: elevenMeta.modelsCache,
        languageCode: detected.code,
      });
      return {
        plan,
        spec,
        voiceMode,
        elevenConnected: isElevenMetaConnected(elevenMeta),
        elevenMaxChars: modelPick.ok ? modelPick.maxChars : undefined,
        aiVoiceSpeed,
        currentVoiceId: langVoice?.voiceId,
        currentVoiceName: langVoice?.voiceName,
        skipReviseForPlanChange,
        registry,
      };
    },
    [elevenMeta, aiVoiceSpeed, registry]
  );

  const handleApplyChangeSheetRef = useRef<() => Promise<void>>(async () => {});

  const handleAskAiEdit = useCallback(
    async (
      requestText: string,
      clarifyHistoryArg?: ClarifyTurn[],
      fixContext?: FixContext,
      recentTurns?: RecentChatTurn[]
    ) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan) return;
      await flushPendingClipPersist();

      const editMsgs = getEditMessages(currentPlan.language);
      const history = clarifyHistoryArg ?? [];
      const allowClarify = history.length < DEFAULT_MAX_CLARIFY_ROUNDS;

      editAbortRef.current?.abort();
      const controller = new AbortController();
      editAbortRef.current = controller;

      const activityRunId = beginAiActivityRun('routing');
      setChangeSheet({ phase: 'routing', requestText });
      if (history.length === 0) {
        emitEditEvent({ type: 'supersede' });
      }

      try {
        const adapter = await createPlanLlmAdapter({
          purpose: 'revise',
          onActivity: (ev) => publishLlmActivity(ev, Date.now()),
          wantReasoning: true,
          onNotice: (notice) => {
            if (notice && controller.signal.aborted === false) {
              addToast({ type: 'info', title: notice });
            }
          },
        });

        const voiceMode = fromPlanVoice(currentPlan.needs.voice);
        const detected = detectLanguage(
          buildNarrationScript(currentPlan.beats),
          currentPlan.language
        );
        const langVoice = elevenMeta.voiceByLanguage[detected.code.toLowerCase()];
        const availableVoices = (elevenMeta.voicesCache ?? []).map((v) => ({
          id: v.voice_id,
          name: v.name,
        }));
        const context = buildEditContext(
          currentPlan,
          currentSpec,
          {
            mode: voiceMode,
            language: currentPlan.language,
            speed: aiVoiceSpeed,
            voiceName: langVoice?.voiceName,
            availableVoices,
            hasPack: Boolean(state.packSnapshot),
            packName: state.packSnapshot?.name,
          },
          { fixContext, requestText }
        );

        const result = await routeEdit(
          requestText,
          context,
          { llm: adapter.llm, signal: controller.signal },
          {
            allowClarify,
            clarifyHistory: history,
            maxClarifyRounds: DEFAULT_MAX_CLARIFY_ROUNDS,
            fixContext,
            recentTurns,
          }
        );

        if (controller.signal.aborted) return;

        if (result.intent.action === 'clarify' && allowClarify) {
          activeEditRef.current = {
            requestText,
            clarifyHistory: history,
            fixContext,
            recentTurns,
            intent: result.intent,
            plan: {
              title: 'Quick question',
              summaryLine: result.intent.summary,
              steps: [],
              executionSteps: [],
              aiCallsRange: [0, 0],
              aiCallsText: '0 AI calls (free)',
              voiceCreditsCount: 0,
              voiceCostText: 'No credits used yet',
              warnings: [],
              blocked: false,
            },
            snapshotPushed: false,
            completedSteps: 0,
          };
          setChangeSheet({
            phase: 'clarify',
            requestText,
            intent: result.intent,
          });
          emitEditEvent({
            type: 'clarify',
            requestText,
            question: result.intent.question || editMsgs.defaultClarifyQuestion,
            options: result.intent.options ?? [],
            understanding: result.intent.understanding,
          });
          return;
        }

        const plan = buildChangePlan(
          result.intent,
          buildCurrentChangePlanState(currentPlan, currentSpec)
        );
        const destructive = result.intent.action === 'plan_change';
        const aiText = plan.aiCallsText.trim();
        const voiceText = plan.voiceCostText.trim();
        const costLine =
          !voiceText || (voiceText.toLowerCase() === 'free' && aiText.toLowerCase().includes('free'))
            ? aiText || voiceText
            : aiText
              ? `${aiText} · ${voiceText}`
              : voiceText;
        const shouldConfirm = needsApproval(plan);
        const willAutoApply =
          !plan.blocked && result.intent.action !== 'unsupported' && !shouldConfirm;

        activeEditRef.current = {
          requestText,
          clarifyHistory: history,
          fixContext,
          recentTurns,
          intent: result.intent,
          plan,
          destructive,
          costLine,
          autoApplied: willAutoApply,
          snapshotPushed: false,
          completedSteps: 0,
        };

        if (result.intent.action === 'unsupported') {
          setChangeSheet({
            phase: 'confirm',
            requestText,
            intent: result.intent,
            plan,
            destructive,
          });
          emitEditEvent({
            type: 'unsupported',
            reason:
              plan.blockedReason ||
              result.intent.reason ||
              editMsgs.couldntDoThat,
            ideas: result.intent.ideas,
          });
        } else if (plan.blocked) {
          setChangeSheet({
            phase: 'confirm',
            requestText,
            intent: result.intent,
            plan,
            destructive,
          });
          if (plan.title === 'Nothing changed') {
            emitEditEvent({
              type: 'noop',
              reason: plan.blockedReason || 'the video already matches that request.',
              ideas: result.intent.ideas,
            });
          } else {
            emitEditEvent({
              type: 'blocked',
              reason: plan.blockedReason || plan.summaryLine,
              ideas: result.intent.ideas,
            });
          }
        } else if (willAutoApply) {
          await handleApplyChangeSheetRef.current();
        } else {
          setChangeSheet({
            phase: 'confirm',
            requestText,
            intent: result.intent,
            plan,
            destructive,
          });
          emitEditEvent({
            type: 'confirm',
            requestText,
            title: plan.title,
            summary: plan.summaryLine,
            steps: plan.steps,
            costLine,
            warnings: plan.warnings,
            destructive,
            understanding: result.intent.understanding,
            ideas: result.intent.ideas,
          });
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortLike(err)) {
          setChangeSheet(null);
          emitEditEvent({ type: 'cancel', phase: 'routing' });
          return;
        }
        const mapped = mapLlmErrorToUiError(err, {
          keyId: activeKeyId,
          currentModel: activeModel,
        });
        activeEditRef.current = {
          requestText,
          clarifyHistory: history,
          fixContext,
          recentTurns,
          intent: {
            action: 'unsupported',
            sceneIds: [],
            instruction: '',
            summary: 'Retry request',
          },
          plan: {
            title: 'Retry request',
            summaryLine: 'Retry request',
            steps: [],
            executionSteps: [],
            aiCallsRange: [0, 0],
            aiCallsText: '',
            voiceCreditsCount: 0,
            voiceCostText: '',
            warnings: [],
            blocked: true,
          },
          snapshotPushed: false,
          completedSteps: 0,
        };
        setChangeSheet({
          phase: 'error',
          title: 'Could not read that request',
          error: {
            message: mapped.message,
            action: mapped.action,
            details: mapped.details,
            lastWorkingModel: mapped.lastWorkingModel,
          },
          completedSteps: 0,
        });
        emitEditEvent({
          type: 'error',
          message: mapped.message,
          completedSteps: 0,
        });
      } finally {
        endAiActivityRun(activityRunId);
        if (editAbortRef.current === controller) {
          editAbortRef.current = null;
        }
      }
    },
    [
      state.plan,
      state.packSnapshot,
      elevenMeta.voiceByLanguage,
      elevenMeta.voicesCache,
      aiVoiceSpeed,
      activeKeyId,
      activeModel,
      buildCurrentChangePlanState,
      flushPendingClipPersist,
      addToast,
      emitEditEvent,
    ]
  );

  const handleGenerateStarterEditIdeas = useCallback(
    async (signal: AbortSignal): Promise<string[]> => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan || signal.aborted) return [];
      try {
        const adapter = await createPlanLlmAdapter({ purpose: 'revise' });
        if (signal.aborted) return [];
        const voiceMode = fromPlanVoice(currentPlan.needs.voice);
        const detected = detectLanguage(
          buildNarrationScript(currentPlan.beats),
          currentPlan.language
        );
        const langVoice = elevenMeta.voiceByLanguage[detected.code.toLowerCase()];
        const availableVoices = (elevenMeta.voicesCache ?? []).map((v) => ({
          id: v.voice_id,
          name: v.name,
        }));
        const context = buildEditContext(currentPlan, currentSpec, {
          mode: voiceMode,
          language: currentPlan.language,
          speed: aiVoiceSpeed,
          voiceName: langVoice?.voiceName,
          availableVoices,
          hasPack: Boolean(state.packSnapshot),
          packName: state.packSnapshot?.name,
        });
        return await generateEditIdeas({
          context,
          language: currentPlan.language,
          llm: adapter.llm,
          signal,
        });
      } catch {
        return [];
      }
    },
    [
      state.plan,
      state.packSnapshot,
      elevenMeta.voiceByLanguage,
      elevenMeta.voicesCache,
      aiVoiceSpeed,
    ]
  );

  const handleOpenChangeSheetForRedo = useCallback(
    (beatId: string, instruction: string) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan) return;
      void flushPendingClipPersist();

      const intent: EditIntent = {
        action: 'redo_scenes',
        sceneIds: [beatId],
        mode: instruction.trim() ? 'amend' : 'rebuild',
        instruction: instruction || 'Refresh this scene with a stronger shot and motion',
        summary: instruction
          ? `Change scene: ${instruction}`
          : 'Rebuild selected scene cleanly',
      };
      const plan = buildChangePlan(
        intent,
        buildCurrentChangePlanState(currentPlan, currentSpec)
      );
      activeEditRef.current = {
        requestText: instruction || undefined,
        intent,
        plan,
        destructive: false,
        snapshotPushed: false,
        completedSteps: 0,
      };
      setChangeSheet({
        phase: 'confirm',
        requestText: instruction || undefined,
        intent,
        plan,
      });
    },
    [state.plan, buildCurrentChangePlanState, flushPendingClipPersist]
  );

  const handleOpenChangeSheetForRegenerateAll = useCallback(() => {
    const currentSpec = builtSpecRef.current;
    const currentPlan = state.plan;
    if (!currentSpec || !currentPlan) return;
    void flushPendingClipPersist();

    const intent: EditIntent = {
      action: 'plan_change',
      sceneIds: currentPlan.beats.map((b) => b.id).slice(0, EDIT_LIMITS.maxSceneIds),
      instruction: 'Rebuild all scenes from the current plan',
      summary: 'Rebuild all scenes from the current plan',
    };
    const plan = buildChangePlan(
      intent,
      buildCurrentChangePlanState(currentPlan, currentSpec, true)
    );
    activeEditRef.current = {
      intent,
      plan,
      destructive: true,
      skipRevise: true,
      snapshotPushed: false,
      completedSteps: 0,
    };
    setChangeSheet({
      phase: 'confirm',
      intent,
      plan,
      destructive: true,
    });
  }, [state.plan, buildCurrentChangePlanState, flushPendingClipPersist]);

  const handleApplyChangeSheet = useCallback(async () => {
    const ctx = activeEditRef.current;
    const startPlan = state.plan;
    const startSpec = builtSpecRef.current ?? builtSpec;
    if (!ctx || !startPlan || !startSpec || ctx.plan.blocked) return;
    await flushPendingClipPersist();

    if (!ctx.quiet) {
      editAbortRef.current?.abort();
    }
    const controller = new AbortController();
    if (!ctx.quiet) {
      editAbortRef.current = controller;
    }

    const projectId = state.projectId || 'draft';
    const confirmedAt = state.confirmedAt ?? new Date().toISOString();
    const nowMs = Date.now();
    const coalesceHit =
      Boolean(ctx.coalesceKey) &&
      editHistoryRef.current.entries.length > 0 &&
      shouldCoalesceUndo(
        lastUndoCoalesceRef.current?.key,
        lastUndoCoalesceRef.current?.atMs,
        ctx.coalesceKey ?? '',
        nowMs
      );

    if (coalesceHit && ctx.coalesceKey) {
      lastUndoCoalesceRef.current = { key: ctx.coalesceKey, atMs: nowMs };
    } else if (!ctx.snapshotPushed) {
      const snapRes = pushEditSnapshot(editHistoryRef.current, {
        label: ctx.undoLabel ?? ctx.plan.title,
        plan: startPlan,
        spec: startSpec,
        buildMeta: buildMetaRef.current ?? buildMeta,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(startPlan.needs.voice),
          assetId: startSpec.audio.voice?.assetId,
          aiVoiceSpeed,
        },
      });
      if (snapRes.pushed) {
        editHistoryRef.current = snapRes.buffer;
        setEditHistory(snapRes.buffer);
        ctx.snapshotPushed = true;
        lastUndoCoalesceRef.current = ctx.coalesceKey
          ? { key: ctx.coalesceKey, atMs: nowMs }
          : null;
      } else if (snapRes.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }
    }

    const syncProgress = (
      activeIdx: number,
      completedSteps: number,
      statusDetail?: string,
      retryNotice?: string | null
    ) => {
      if (ctx.quiet) return;
      setChangeSheet({
        phase: 'applying',
        title: ctx.plan.title,
        requestText: ctx.requestText,
        steps: ctx.plan.executionSteps,
        activeStepIndex: activeIdx,
        completedSteps,
        statusDetail,
        retryNotice,
      });
    };

    const activityRunId = ctx.quiet ? undefined : beginAiActivityRun(null);

    try {
      if (!ctx.quiet) {
        setRedoing(true);
      }

      const outcome = await runChangeSheetSteps({
        ctx,
        startPlan,
        startSpec,
        startMeta: buildMeta,
        signal: controller.signal,
        projectId,
        confirmedAt,
        packSnapshot: state.packSnapshot,
        durationPref: state.durationPref,
        aiVoiceSpeed,
        activeModel,
        registry,
        activityRunId,
        syncProgress,
        onSpecMetaUpdate: (nextSpec, nextMeta) => {
          builtSpecRef.current = nextSpec;
          buildMetaRef.current = nextMeta;
          setBuiltSpec(nextSpec);
          setBuildMeta(nextMeta);
        },
        onSpecUpdate: (nextSpec) => {
          builtSpecRef.current = nextSpec;
          setBuiltSpec(nextSpec);
        },
        onPlanUpdate: (nextPlan) => {
          dispatch({ type: 'SET_PREVIEW_PLAN', plan: nextPlan });
        },
        onVoiceAttached: (info) => {
          voiceBaseWordsRef.current = info.baseWords;
          loadedVoiceKeyRef.current = info.loadedVoiceKey;
          replaceVoiceUrl(info.blobUrl);
          setVoicePeaks(info.peaks);
          setVoiceMissing(false);
          setVoiceError(null);
          setAiVoiceError(null);
          setAiVoiceReused(info.reused);
          setAiOverDurationSec(null);
          setAiVoiceSpeed(info.targetSpeed);
          if (info.voiceId) {
            setPreferredVoiceForLanguage(info.languageCode, {
              voiceId: info.resolvedVoiceId,
              voiceName: info.resolvedVoiceName,
            });
          }
          if (info.stored === false) {
            addToast({ type: 'error', title: VOICE_SAVE_ERROR_TITLE });
          }
        },
        changeLog: changeLogRef.current,
        persistVoiceProject,
        resolveAutoAiVoiceRequest,
        attachAiVoiceToTarget,
        executePostBuildVoice,
      });

      if (outcome.aborted) {
        if (outcome.completedSteps > 0) {
          const clearedRedo = clearEditRedoStack(editHistoryRef.current);
          if (clearedRedo !== editHistoryRef.current) {
            editHistoryRef.current = clearedRedo;
            setEditHistory(clearedRedo);
          }
        } else if (ctx.snapshotPushed) {
          const rollback = popLastEditSnapshot(editHistoryRef.current);
          editHistoryRef.current = rollback.buffer;
          setEditHistory(rollback.buffer);
          ctx.snapshotPushed = false;
        }
        if (!ctx.quiet) {
          setChangeSheet(null);
        }
        addToast({
          type: 'info',
          title:
            outcome.completedSteps > 0
              ? `Stopped — kept ${outcome.completedSteps} finished step${
                  outcome.completedSteps === 1 ? '' : 's'
                }`
              : 'Change canceled',
          ...(outcome.completedSteps > 0 && ctx.snapshotPushed
            ? {
                actionLabel: 'Undo',
                onAction: () => void handleUndoLastEdit(),
              }
            : {}),
        });
        if (!ctx.quiet) {
          emitEditEvent({
            type: 'cancel',
            phase: 'applying',
            completedSteps: outcome.completedSteps,
          });
        }
        return;
      }

      if (
        outcome.unchangedScenes > 0 &&
        outcome.changedScenes === 0 &&
        isNoopChange(
          { spec: startSpec, plan: startPlan },
          { spec: outcome.lastSpec, plan: outcome.lastPlan }
        )
      ) {
        const batch = formatAmendBatchSummary(
          outcome.amendMessages,
          0,
          outcome.unchangedScenes,
          outcome.lastPlan.language
        );
        if (ctx.snapshotPushed) {
          const rollback = popLastEditSnapshot(editHistoryRef.current);
          editHistoryRef.current = rollback.buffer;
          setEditHistory(rollback.buffer);
          ctx.snapshotPushed = false;
        }
        if (!ctx.quiet) {
          setChangeSheet(null);
          if (ctx.requestText) {
            setAiEditInput(ctx.requestText);
          }
        }
        if (activeEditRef.current === ctx) {
          activeEditRef.current = null;
        }
        if (ctx.showToast !== false) {
          addToast({
            type: 'warning',
            title: 'Not applied',
          });
        }
        if (!ctx.quiet) {
          emitEditEvent({
            type: 'error',
            message: batch.text,
            completedSteps: 0,
            notice: { tone: 'warn', text: batch.text },
          });
        }
        return;
      }

      if (isNoopChange(
        { spec: startSpec, plan: startPlan },
        { spec: outcome.lastSpec, plan: outcome.lastPlan }
      )) {
        if (ctx.snapshotPushed) {
          const rollback = popLastEditSnapshot(editHistoryRef.current);
          editHistoryRef.current = rollback.buffer;
          setEditHistory(rollback.buffer);
          ctx.snapshotPushed = false;
        }
        if (!ctx.quiet) {
          setChangeSheet(null);
          if (ctx.requestText) {
            setAiEditInput(ctx.requestText);
          }
        }
        if (activeEditRef.current === ctx) {
          activeEditRef.current = null;
        }
        if (ctx.showToast !== false) {
          addToast({
            type: 'info',
            title: ctx.quiet
              ? 'Already like that'
              : 'Nothing changed — the video already matches that request.',
          });
        }
        if (!ctx.quiet) {
          emitEditEvent({
            type: 'noop',
            reason: 'Nothing changed — the video already matches that request.',
          });
        }
        return;
      }

      const clearedRedo = clearEditRedoStack(editHistoryRef.current);
      if (clearedRedo !== editHistoryRef.current) {
        editHistoryRef.current = clearedRedo;
        setEditHistory(clearedRedo);
      }

      if (
        (ctx.intent.action === 'caption_edit' || ctx.intent.action === 'caption_add') &&
        outcome.lastSpec.audio.voice
      ) {
        const off = outcome.lastSpec.audio.voice.offsetSec;
        voiceBaseWordsRef.current = (outcome.lastSpec.captions.words ?? []).map((w) => ({
          t0: Math.max(0, w.t0 - off),
          t1: Math.max(0.001, w.t1 - off),
          text: w.text,
          ...(w.brk === true ? { brk: true } : {}),
          ...(w.phraseStyle ? { phraseStyle: w.phraseStyle } : {}),
        }));
      }

      const logMeta = deriveChangeLogMeta(
        ctx.intent,
        ctx.plan,
        outcome.lastPlan,
        outcome.lastSpec,
        ctx.fixContext,
        outcome.firstCaptionTime
      );
      const nextLog = appendChangeLogEntry(
        changeLogRef.current,
        createChangeLogEntry({
          id: `chg_${Date.now()}_${changeLogRef.current.length + 1}`,
          atIso: new Date().toISOString(),
          kind: logMeta.kind,
          title: ctx.plan.title,
          request: ctx.requestText || ctx.intent.summary || ctx.plan.title,
          range: logMeta.range,
        })
      );
      changeLogRef.current = nextLog;
      setChangeLog(nextLog);
      await persistVoiceProject(outcome.lastSpec, outcome.lastMeta, {
        plan: outcome.lastPlan,
        projectId,
        confirmedAt,
        changeLog: nextLog,
      });

      if (!ctx.quiet) {
        setChangeSheet(null);
        setAiEditInput('');
      }
      if (activeEditRef.current === ctx) {
        activeEditRef.current = null;
      }
      const hasBeatTarget = Boolean(ctx.plan.firstChangedBeatId);
      if (
        ctx.seek !== false &&
        !(ctx.intent.action === 'patch_spec' && !hasBeatTarget)
      ) {
        seekNonceRef.current += 1;
        setPreviewSeekRequest({
          beatId: ctx.plan.firstChangedBeatId ?? outcome.lastPlan.beats[0]?.id ?? '',
          nonce: seekNonceRef.current,
        });
      }

      const amendSummary =
        outcome.amendMessages.length > 0
          ? formatAmendBatchSummary(
              outcome.amendMessages,
              outcome.changedScenes,
              outcome.unchangedScenes,
              outcome.lastPlan.language
            )
          : null;

      if (ctx.showToast !== false) {
        addToast({
          type: amendSummary?.status === 'partly_applied' ? 'info' : 'success',
          title:
            amendSummary?.status === 'partly_applied'
              ? `Partly applied — ${ctx.plan.title}`
              : ctx.quiet
                ? `${ctx.requestText || ctx.plan.title}`
                : `Changed — ${ctx.plan.title}`,
          ...(ctx.snapshotPushed
            ? {
                actionLabel: 'Undo',
                onAction: () => void handleUndoLastEdit(),
              }
            : {}),
        });
      }
      if (!ctx.quiet) {
        emitEditEvent({
          type: 'applied',
          title: ctx.plan.title,
          undoable: ctx.snapshotPushed,
          autoApplied: ctx.autoApplied,
          understanding: ctx.intent.understanding,
          summary: ctx.plan.summaryLine,
          steps: ctx.plan.steps,
          costLine: ctx.costLine,
          warnings: ctx.plan.warnings,
          ideas: ctx.intent.ideas,
          ...(amendSummary?.text
            ? {
                notice: {
                  tone: amendSummary.status === 'partly_applied' ? 'warn' : 'info',
                  text: amendSummary.text,
                },
              }
            : {}),
        });
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortLike(err)) {
        if (ctx.completedSteps > 0) {
          const clearedRedo = clearEditRedoStack(editHistoryRef.current);
          if (clearedRedo !== editHistoryRef.current) {
            editHistoryRef.current = clearedRedo;
            setEditHistory(clearedRedo);
          }
        } else if (ctx.snapshotPushed) {
          const rollback = popLastEditSnapshot(editHistoryRef.current);
          editHistoryRef.current = rollback.buffer;
          setEditHistory(rollback.buffer);
          ctx.snapshotPushed = false;
        }
        if (!ctx.quiet) {
          setChangeSheet(null);
          emitEditEvent({
            type: 'cancel',
            phase: 'applying',
            completedSteps: ctx.completedSteps,
          });
        }
        return;
      }
      if (ctx.completedSteps > 0) {
        const clearedRedo = clearEditRedoStack(editHistoryRef.current);
        if (clearedRedo !== editHistoryRef.current) {
          editHistoryRef.current = clearedRedo;
          setEditHistory(clearedRedo);
        }
      } else if (ctx.snapshotPushed) {
        const rollback = popLastEditSnapshot(editHistoryRef.current);
        editHistoryRef.current = rollback.buffer;
        setEditHistory(rollback.buffer);
        ctx.snapshotPushed = false;
      }
      const mapped = mapLlmErrorToUiError(err, {
        keyId: activeKeyId,
        currentModel: activeModel,
      });
      if (ctx.quiet) {
        activeEditRef.current = null;
        addToast({
          type: 'error',
          title: mapped.message,
        });
      } else {
        setChangeSheet({
          phase: 'error',
          title: `Could not finish ${ctx.plan.title.toLowerCase()}`,
          error: {
            message: mapped.message,
            action: mapped.action,
            details: mapped.details,
            lastWorkingModel: mapped.lastWorkingModel,
          },
          completedSteps: ctx.completedSteps,
        });
        emitEditEvent({
          type: 'error',
          message: mapped.message,
          completedSteps: ctx.completedSteps,
        });
      }
    } finally {
      if (activityRunId !== undefined) {
        endAiActivityRun(activityRunId);
      }
      if (!ctx.quiet) {
        setRedoing(false);
      }
      if (editAbortRef.current === controller) {
        editAbortRef.current = null;
      }
    }
  }, [
    state.plan,
    state.projectId,
    state.confirmedAt,
    state.packSnapshot,
    state.durationPref,
    builtSpec,
    buildMeta,
    aiVoiceSpeed,
    activeKeyId,
    activeModel,
    registry,
    flushPendingClipPersist,
    persistVoiceProject,
    resolveAutoAiVoiceRequest,
    attachAiVoiceToTarget,
    replaceVoiceUrl,
    setPreferredVoiceForLanguage,
    executePostBuildVoice,
    handleUndoLastEdit,
    addToast,
    emitEditEvent,
  ]);

  useEffect(() => {
    handleApplyChangeSheetRef.current = handleApplyChangeSheet;
  }, [handleApplyChangeSheet]);

  const handleApplyCaptionOpsQuiet = useCallback(
    (
      ops: EditCaptionOp[],
      summary: string,
      opts?: { showToast?: boolean; coalesceKey?: string; seek?: boolean }
    ) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan || ops.length === 0) return;

      const hasAdd = ops.some((o) => o.op === 'add');
      const intent: EditIntent = {
        action: hasAdd ? 'caption_add' : 'caption_edit',
        sceneIds: [],
        instruction: summary,
        summary,
        captions: ops,
      };
      const plan = buildChangePlan(intent, {
        ...buildCurrentChangePlanState(currentPlan, currentSpec),
        aiAccess: { captions: true, voiceSettings: true },
      });
      activeEditRef.current = {
        requestText: summary,
        intent,
        plan,
        destructive: false,
        quiet: true,
        showToast: opts?.showToast ?? false,
        seek: opts?.seek ?? false,
        coalesceKey: opts?.coalesceKey,
        undoLabel: 'Edit captions',
        snapshotPushed: false,
        completedSteps: 0,
      };
      void handleApplyChangeSheet();
    },
    [state.plan, buildCurrentChangePlanState, handleApplyChangeSheet]
  );

  const handleApplyManualCaptionOps = useCallback(
    (
      ops: CaptionEditOp[],
      summary: string,
      opts?: { showToast?: boolean; coalesceKey?: string; seek?: boolean }
    ) => {
      if (
        redoing ||
        voiceProcessingStage !== null ||
        changeSheet?.phase === 'routing' ||
        changeSheet?.phase === 'applying'
      ) {
        return;
      }
      const startSpec = builtSpecRef.current;
      const startPlan = planRef.current ?? state.plan;
      if (!startSpec || !startPlan || ops.length === 0) return;

      const durationSec = Math.max(
        startSpec.meta.durationSec,
        getSpecDurationSec(startSpec)
      );
      const res = applyCaptionOps(startSpec.captions, ops, { durationSec });
      if (!res.ok) {
        addToast({
          type: 'error',
          title: res.error || 'Could not update captions.',
        });
        return;
      }
      if ((res.redundantCount ?? 0) >= ops.length) {
        return;
      }

      const nextSpec: VideoSpec = {
        ...startSpec,
        captions: res.captions,
      };

      const nowMs = Date.now();
      const coalesceKey = opts?.coalesceKey;
      const coalesceHit =
        Boolean(coalesceKey) &&
        editHistoryRef.current.entries.length > 0 &&
        shouldCoalesceUndo(
          lastUndoCoalesceRef.current?.key,
          lastUndoCoalesceRef.current?.atMs,
          coalesceKey ?? '',
          nowMs
        );

      let pushedUndo = false;
      if (coalesceHit && coalesceKey) {
        lastUndoCoalesceRef.current = { key: coalesceKey, atMs: nowMs };
        const clearedRedo = clearEditRedoStack(editHistoryRef.current);
        if (clearedRedo !== editHistoryRef.current) {
          editHistoryRef.current = clearedRedo;
          setEditHistory(clearedRedo);
        }
      } else {
        const snapRes = pushEditSnapshot(editHistoryRef.current, {
          label: summary || 'Edit captions',
          plan: startPlan,
          spec: startSpec,
          buildMeta: buildMetaRef.current ?? buildMeta,
          changeLog: changeLogRef.current,
          voiceRef: {
            mode: fromPlanVoice(startPlan.needs.voice),
            assetId: startSpec.audio.voice?.assetId,
            aiVoiceSpeed: aiVoiceSpeedRef.current,
          },
        });
        if (snapRes.pushed) {
          editHistoryRef.current = snapRes.buffer;
          setEditHistory(snapRes.buffer);
          pushedUndo = true;
          lastUndoCoalesceRef.current = coalesceKey
            ? { key: coalesceKey, atMs: nowMs }
            : null;
        } else if (snapRes.skippedReason === 'snapshot_too_large') {
          addToast({
            type: 'warning',
            title: 'Undo skipped (project data is over 3 MB)',
          });
        }
      }

      if (nextSpec.audio.voice) {
        const off = nextSpec.audio.voice.offsetSec;
        voiceBaseWordsRef.current = (nextSpec.captions.words ?? []).map((w) => ({
          t0: Math.max(0, w.t0 - off),
          t1: Math.max(0.001, w.t1 - off),
          text: w.text,
          ...(w.brk === true ? { brk: true } : {}),
          ...(w.phraseStyle ? { phraseStyle: w.phraseStyle } : {}),
        }));
      }

      builtSpecRef.current = nextSpec;
      setBuiltSpec(nextSpec);
      persistVoiceProjectDebounced(nextSpec, buildMetaRef.current ?? buildMeta);

      if (opts?.showToast) {
        addToast({
          type: 'success',
          title: summary || 'Updated captions',
          ...(pushedUndo
            ? {
                actionLabel: 'Undo',
                onAction: () => handleUndoLastEdit(),
              }
            : {}),
        });
      }
    },
    [
      redoing,
      voiceProcessingStage,
      changeSheet?.phase,
      state.plan,
      buildMeta,
      persistVoiceProjectDebounced,
      addToast,
      handleUndoLastEdit,
    ]
  );

  const handleApplyClipOps = useCallback(
    (op: ClipOp): ClipOpResult | null => {
      if (
        redoing ||
        voiceProcessingStage !== null ||
        changeSheet?.phase === 'routing' ||
        changeSheet?.phase === 'applying'
      ) {
        return null;
      }
      const startSpec = builtSpecRef.current;
      const startPlan = planRef.current ?? state.plan;
      if (!startSpec || !startPlan) return null;

      const result = applyClipOp(startSpec, op);
      if (!result) return null;

      const snapRes = pushEditSnapshot(editHistoryRef.current, {
        label: result.label,
        plan: startPlan,
        spec: startSpec,
        buildMeta: buildMetaRef.current ?? buildMeta,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(startPlan.needs.voice),
          assetId: startSpec.audio.voice?.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      });
      if (snapRes.pushed) {
        editHistoryRef.current = snapRes.buffer;
        setEditHistory(snapRes.buffer);
        lastUndoCoalesceRef.current = null;
      } else if (snapRes.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }

      builtSpecRef.current = result.spec;
      setBuiltSpec(result.spec);
      persistVoiceProjectDebounced(result.spec, buildMetaRef.current ?? buildMeta);
      return result;
    },
    [
      redoing,
      voiceProcessingStage,
      changeSheet?.phase,
      state.plan,
      buildMeta,
      persistVoiceProjectDebounced,
      addToast,
    ]
  );

  const handleApplyVoiceClipOp = useCallback(
    (
      op: VoiceClipOp,
      maxTimelineSec: number,
      voiceDurationSec?: number
    ): VoiceClipOpResult | null => {
      if (
        redoing ||
        voiceProcessingStage !== null ||
        changeSheet?.phase === 'routing' ||
        changeSheet?.phase === 'applying'
      ) {
        return null;
      }
      const startSpec = builtSpecRef.current;
      const startPlan = planRef.current ?? state.plan;
      if (!startSpec || !startPlan) return null;

      const result = applyVoiceClipOp(startSpec, op, maxTimelineSec, voiceDurationSec);
      if (!result) return null;

      const snapRes = pushEditSnapshot(editHistoryRef.current, {
        label: result.label,
        plan: startPlan,
        spec: startSpec,
        buildMeta: buildMetaRef.current ?? buildMeta,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(startPlan.needs.voice),
          assetId: startSpec.audio.voice?.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      });
      if (snapRes.pushed) {
        editHistoryRef.current = snapRes.buffer;
        setEditHistory(snapRes.buffer);
        lastUndoCoalesceRef.current = null;
      } else if (snapRes.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }

      builtSpecRef.current = result.spec;
      setBuiltSpec(result.spec);
      persistVoiceProjectDebounced(result.spec, buildMetaRef.current ?? buildMeta);
      return result;
    },
    [
      redoing,
      voiceProcessingStage,
      changeSheet?.phase,
      state.plan,
      buildMeta,
      persistVoiceProjectDebounced,
      addToast,
    ]
  );

  const handleApplySpeedOp = useCallback(
    (
      op:
        | { kind: 'video'; clipId: string; speed: number }
        | {
            kind: 'voice';
            voiceClipId: string;
            speed: number;
            changePitch?: boolean;
            voiceDurationSec?: number;
          }
        | {
            kind: 'all';
            speed: number;
            changePitch?: boolean;
            voiceDurationSec?: number;
          }
    ): SpeedOpResult | null => {
      if (
        redoing ||
        voiceProcessingStage !== null ||
        changeSheet?.phase === 'routing' ||
        changeSheet?.phase === 'applying'
      ) {
        return null;
      }
      const startSpec = builtSpecRef.current;
      const startPlan = planRef.current ?? state.plan;
      if (!startSpec || !startPlan) return null;

      let result: SpeedOpResult | null = null;
      if (op.kind === 'video') {
        result = setVideoClipSpeed(startSpec, op.clipId, op.speed);
      } else if (op.kind === 'voice') {
        result = setAudioClipSpeed(
          startSpec,
          op.voiceClipId,
          op.speed,
          op.changePitch,
          op.voiceDurationSec
        );
      } else {
        result = applyWholeVideoSpeed(startSpec, op.speed, {
          changePitch: op.changePitch,
          voiceDurationSec: op.voiceDurationSec,
        });
      }
      if (!result) return null;
      if (!result.ok) return result;

      const snapRes = pushEditSnapshot(editHistoryRef.current, {
        label: result.label,
        plan: startPlan,
        spec: startSpec,
        buildMeta: buildMetaRef.current ?? buildMeta,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(startPlan.needs.voice),
          assetId: startSpec.audio.voice?.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      });
      if (snapRes.pushed) {
        editHistoryRef.current = snapRes.buffer;
        setEditHistory(snapRes.buffer);
        lastUndoCoalesceRef.current = null;
      } else if (snapRes.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }

      builtSpecRef.current = result.spec;
      setBuiltSpec(result.spec);
      persistVoiceProjectDebounced(result.spec, buildMetaRef.current ?? buildMeta);
      return result;
    },
    [
      redoing,
      voiceProcessingStage,
      changeSheet?.phase,
      state.plan,
      buildMeta,
      persistVoiceProjectDebounced,
      addToast,
    ]
  );

  const handleRetryChangeSheet = useCallback(() => {
    const ctx = activeEditRef.current;
    if (!ctx) return;
    if (ctx.plan.executionSteps.length === 0 && ctx.requestText) {
      void handleAskAiEdit(ctx.requestText, ctx.clarifyHistory, ctx.fixContext, ctx.recentTurns);
      return;
    }
    void handleApplyChangeSheet();
  }, [handleAskAiEdit, handleApplyChangeSheet]);

  const handleCancelChangeSheet = useCallback(() => {
    editAbortRef.current?.abort();
  }, []);

  const handleCloseChangeSheet = useCallback(() => {
    editAbortRef.current?.abort();
    editAbortRef.current = null;
    setChangeSheet(null);
    emitEditEvent({ type: 'cancel', phase: 'confirm' });
  }, [emitEditEvent]);

  const handleCancelActive = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    aiVoiceAbortRef.current?.abort();
    aiVoiceAbortRef.current = null;
    editAbortRef.current?.abort();
    editAbortRef.current = null;
    setBuilding(false);
    setBuildRetryNotice(null);
    setVoiceProcessingStage(null);
    postBuildVoiceDispatch({ type: 'RESET' });
    dispatch({ type: 'PLAN_CANCELED' });
  }, []);

  const runVoiceAlignment = useCallback(
    async (blob: Blob, fileName: string) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan) return;

      const scopeId = state.projectId || 'draft';
      setVoiceError(null);
      setVoiceProcessingStage('reading');

      const res = await attachUploadedVoiceToTarget({
        spec: currentSpec,
        plan: currentPlan,
        scopeId,
        prevMeta: buildMetaRef.current,
        blob,
        fileName,
        preservePrevAsset: true,
        onStage: (s) => setVoiceProcessingStage(s),
      });

      if (!res.ok) {
        setVoiceProcessingStage(null);
        setVoiceError(res.voiceError);
        return;
      }

      const prevVoiceSnap = pushEditSnapshot(editHistoryRef.current, {
        label: currentSpec.audio.voice ? 'Replace voice' : 'Add voice',
        plan: currentPlan,
        spec: currentSpec,
        buildMeta: buildMetaRef.current,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(currentPlan.needs.voice),
          assetId: currentSpec.audio.voice?.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      });
      if (prevVoiceSnap.pushed) {
        editHistoryRef.current = prevVoiceSnap.buffer;
        setEditHistory(prevVoiceSnap.buffer);
        lastUndoCoalesceRef.current = null;
      } else if (prevVoiceSnap.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }
      pendingVoiceUndoRef.current = null;

      voiceBaseWordsRef.current = res.baseWords;
      loadedVoiceKeyRef.current = `${scopeId}::${res.assetId}`;
      const nextUrl = URL.createObjectURL(blob);
      replaceVoiceUrl(nextUrl);
      setVoicePeaks(res.peaks);
      setVoiceMissing(false);
      setAiVoiceError(null);
      setAiVoiceReused(false);
      setAiOverDurationSec(null);
      builtSpecRef.current = res.spec;
      buildMetaRef.current = res.meta;
      setBuiltSpec(res.spec);
      setBuildMeta(res.meta);
      setVoiceProcessingStage(null);
      postBuildVoiceDispatch({ type: 'SUCCEED' });

      await persistVoiceProject(res.spec, res.meta);

      addToast({
        type: res.stored ? 'success' : 'error',
        title: res.stored ? 'Voice matched to captions' : VOICE_SAVE_ERROR_TITLE,
      });
    },
    [
      state.plan,
      state.projectId,
      attachUploadedVoiceToTarget,
      replaceVoiceUrl,
      persistVoiceProject,
      addToast,
    ]
  );

  const handleAttachVoice = useCallback(
    (file: File) => {
      void runVoiceAlignment(file, file.name || 'Voice recording');
    },
    [runVoiceAlignment]
  );

  const handleConnectElevenLabsFromPreview = useCallback(() => {
    if (!state.projectId) {
      saveDraftAndConnectElevenLabs();
      return;
    }
    router.push(
      buildConnectSettingsUrl('elevenlabs', buildNewProjectReturnUrl(state.projectId))
    );
  }, [state.projectId, saveDraftAndConnectElevenLabs, router]);

  const handleRefreshElevenCatalog = useCallback(async () => {
    setCatalogRefreshing(true);
    setAiVoiceError(null);
    try {
      const fresh = await ensureFreshCredentials({
        onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
        onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
      });
      if (!fresh.ok) {
        if (fresh.reason === 'needs_reconnect') {
          setElevenLabsNeedsReconnect(fresh.message);
        } else {
          setElevenLabsProblem({
            message: fresh.message,
            details: fresh.reason,
          });
        }
        setAiVoiceError({
          kind: fresh.reason === 'network' ? 'network' : 'auth',
          message: fresh.message,
        });
        return;
      }
      const onUnauthorizedRefresh = async () => {
        const retried = await ensureFreshCredentials({
          forceRefresh: true,
          onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
          onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
        });
        if (!retried.ok) {
          if (retried.reason === 'needs_reconnect') {
            setElevenLabsNeedsReconnect(retried.message);
          }
          return null;
        }
        return retried.creds;
      };
      const [models, voices] = await Promise.all([
        listModels(fresh.creds, { onUnauthorizedRefresh }),
        listVoices(fresh.creds, { onUnauthorizedRefresh }),
      ]);
      setElevenLabsCatalog({ models, voices });
    } catch (err) {
      const ce =
        err instanceof ConnectionError
          ? err
          : new ConnectionError({
              kind: 'unknown',
              userMessage: 'Could not refresh ElevenLabs models and voices.',
              details: err instanceof Error ? err.message : 'Refresh failed',
            });
      if (ce.kind === 'auth' || ce.kind === 'missing_permission') {
        setElevenLabsProblem({ message: ce.userMessage, details: ce.details });
      }
      setAiVoiceError({
        kind: ce.kind,
        message: ce.userMessage,
        details: ce.details,
      });
    } finally {
      setCatalogRefreshing(false);
    }
  }, [
    setElevenLabsCatalog,
    setElevenLabsProblem,
    setElevenLabsNeedsReconnect,
    setElevenLabsTokenExpiry,
  ]);

  const handleCancelAiVoice = useCallback(() => {
    aiVoiceAbortRef.current?.abort();
    aiVoiceAbortRef.current = null;
    setVoiceProcessingStage(null);
  }, []);

  const handleGenerateAiVoice = useCallback(
    async (req: GenerateAiVoiceRequest) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan) return;

      const scopeId = state.projectId || 'draft';

      setVoiceError(null);
      setAiVoiceError(null);
      setAiVoiceReused(false);
      setAiOverDurationSec(null);

      aiVoiceAbortRef.current?.abort();
      const controller = new AbortController();
      aiVoiceAbortRef.current = controller;

      const res = await attachAiVoiceToTarget({
        spec: currentSpec,
        plan: currentPlan,
        scopeId,
        prevMeta: buildMetaRef.current,
        req,
        signal: controller.signal,
        preservePrevAsset: true,
        onStage: (s) => setVoiceProcessingStage(s),
      });

      if (aiVoiceAbortRef.current === controller) {
        aiVoiceAbortRef.current = null;
      }

      if (!res.ok) {
        setVoiceProcessingStage(null);
        if (res.aborted) return;
        if (res.overDurationSec !== undefined) {
          setAiOverDurationSec(res.overDurationSec);
        } else {
          setAiVoiceError({
            kind: res.kind,
            message: res.reason,
            details: res.details,
          });
        }
        return;
      }

      const prevVoiceSnap = pushEditSnapshot(editHistoryRef.current, {
        label: currentSpec.audio.voice ? 'Replace AI voice' : 'Generate AI voice',
        plan: currentPlan,
        spec: currentSpec,
        buildMeta: buildMetaRef.current,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(currentPlan.needs.voice),
          assetId: currentSpec.audio.voice?.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      });
      if (prevVoiceSnap.pushed) {
        editHistoryRef.current = prevVoiceSnap.buffer;
        setEditHistory(prevVoiceSnap.buffer);
        lastUndoCoalesceRef.current = null;
      } else if (prevVoiceSnap.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }
      pendingVoiceUndoRef.current = null;

      voiceBaseWordsRef.current = res.baseWords;
      loadedVoiceKeyRef.current = `${scopeId}::${res.assetId}`;
      const nextUrl = URL.createObjectURL(res.blob);
      replaceVoiceUrl(nextUrl);
      setVoicePeaks(res.peaks);
      setVoiceMissing(false);
      setAiVoiceReused(res.reused);
      builtSpecRef.current = res.spec;
      buildMetaRef.current = res.meta;
      setBuiltSpec(res.spec);
      setBuildMeta(res.meta);
      setVoiceProcessingStage(null);
      postBuildVoiceDispatch({ type: 'SUCCEED' });

      await persistVoiceProject(res.spec, res.meta);

      if (res.stored) {
        addToast({
          type: 'success',
          title: res.reused
            ? 'Reused last AI voice (0 credits)'
            : 'AI voice ready with exact captions',
        });
      } else {
        addToast({
          type: 'error',
          title: VOICE_SAVE_ERROR_TITLE,
        });
      }
    },
    [
      state.plan,
      state.projectId,
      attachAiVoiceToTarget,
      replaceVoiceUrl,
      persistVoiceProject,
      addToast,
    ]
  );

  const handleRetryPostBuildVoice = useCallback(async () => {
    const currentSpec = builtSpecRef.current;
    const currentPlan = state.plan;
    if (!currentSpec || !currentPlan) return;

    const mode = fromPlanVoice(currentPlan.needs.voice);
    if (mode === 'upload') {
      const scopeId = state.projectId || 'draft';
      const assetId = state.draftVoiceMeta?.assetId ?? currentSpec.audio.voice?.assetId;
      if (!assetId) {
        postBuildVoiceDispatch({ type: 'FAIL', reason: 'No uploaded audio file found.' });
        return;
      }
      const rec = (await getVoice(scopeId, assetId)) ?? (await getVoice('draft', assetId));
      if (!rec) {
        postBuildVoiceDispatch({
          type: 'FAIL',
          reason: "Your voice file wasn't found on this device.",
        });
        return;
      }
      postBuildVoiceDispatch({ type: 'RETRY', mode: 'upload' });
      const fileName =
        rec.meta?.fileName ?? state.draftVoiceMeta?.fileName ?? 'Voice recording';
      const aligned = await attachUploadedVoiceToTarget({
        spec: currentSpec,
        plan: currentPlan,
        scopeId,
        prevMeta: buildMetaRef.current,
        blob: rec.blob,
        fileName,
        preservePrevAsset: true,
        onStage: (s) =>
          postBuildVoiceDispatch({
            type: 'STAGE',
            stage: s === 'reading' ? 'aligning' : 'matching',
          }),
      });
      if (aligned.ok) {
        const prevVoiceSnap = pushEditSnapshot(editHistoryRef.current, {
          label: currentSpec.audio.voice ? 'Resync voice' : 'Add voice',
          plan: currentPlan,
          spec: currentSpec,
          buildMeta: buildMetaRef.current,
          changeLog: changeLogRef.current,
          voiceRef: {
            mode: fromPlanVoice(currentPlan.needs.voice),
            assetId: currentSpec.audio.voice?.assetId,
            aiVoiceSpeed: aiVoiceSpeedRef.current,
          },
        });
        if (prevVoiceSnap.pushed) {
          editHistoryRef.current = prevVoiceSnap.buffer;
          setEditHistory(prevVoiceSnap.buffer);
          lastUndoCoalesceRef.current = null;
        }
        pendingVoiceUndoRef.current = null;

        voiceBaseWordsRef.current = aligned.baseWords;
        loadedVoiceKeyRef.current = `${scopeId}::${aligned.assetId}`;
        replaceVoiceUrl(URL.createObjectURL(rec.blob));
        setVoicePeaks(aligned.peaks);
        setVoiceMissing(false);
        builtSpecRef.current = aligned.spec;
        buildMetaRef.current = aligned.meta;
        setBuiltSpec(aligned.spec);
        setBuildMeta(aligned.meta);
        postBuildVoiceDispatch({ type: 'SUCCEED' });
        await persistVoiceProject(aligned.spec, aligned.meta);
        addToast(
          aligned.stored
            ? { type: 'success', title: 'Voice matched to captions' }
            : { type: 'error', title: VOICE_SAVE_ERROR_TITLE }
        );
      } else {
        postBuildVoiceDispatch({ type: 'FAIL', reason: aligned.reason });
      }
      return;
    }

    if (mode === 'ai') {
      postBuildVoiceDispatch({ type: 'RETRY', mode: 'ai' });
      const resolved = await resolveAutoAiVoiceRequest(currentPlan);
      if (!resolved.ok) {
        postBuildVoiceDispatch({ type: 'FAIL', reason: resolved.reason });
        return;
      }
      aiVoiceAbortRef.current?.abort();
      const ctrl = new AbortController();
      aiVoiceAbortRef.current = ctrl;
      const res = await attachAiVoiceToTarget({
        spec: currentSpec,
        plan: currentPlan,
        scopeId: state.projectId || 'draft',
        prevMeta: buildMetaRef.current,
        req: resolved.req,
        signal: ctrl.signal,
        preservePrevAsset: true,
        onStage: (s) =>
          postBuildVoiceDispatch({
            type: 'STAGE',
            stage: s === 'reading' ? 'aligning' : s,
          }),
      });
      if (res.ok) {
        const prevVoiceSnap = pushEditSnapshot(editHistoryRef.current, {
          label: currentSpec.audio.voice ? 'Replace AI voice' : 'Generate AI voice',
          plan: currentPlan,
          spec: currentSpec,
          buildMeta: buildMetaRef.current,
          changeLog: changeLogRef.current,
          voiceRef: {
            mode: fromPlanVoice(currentPlan.needs.voice),
            assetId: currentSpec.audio.voice?.assetId,
            aiVoiceSpeed: aiVoiceSpeedRef.current,
          },
        });
        if (prevVoiceSnap.pushed) {
          editHistoryRef.current = prevVoiceSnap.buffer;
          setEditHistory(prevVoiceSnap.buffer);
          lastUndoCoalesceRef.current = null;
        }
        pendingVoiceUndoRef.current = null;

        const scopeId = state.projectId || 'draft';
        voiceBaseWordsRef.current = res.baseWords;
        loadedVoiceKeyRef.current = `${scopeId}::${res.assetId}`;
        replaceVoiceUrl(URL.createObjectURL(res.blob));
        setVoicePeaks(res.peaks);
        setVoiceMissing(false);
        setAiVoiceReused(res.reused);
        builtSpecRef.current = res.spec;
        buildMetaRef.current = res.meta;
        setBuiltSpec(res.spec);
        setBuildMeta(res.meta);
        postBuildVoiceDispatch({ type: 'SUCCEED' });
        await persistVoiceProject(res.spec, res.meta);
        addToast(
          res.stored
            ? {
                type: 'success',
                title: res.reused ? 'Reused last AI voice' : 'AI voice ready with exact captions',
              }
            : { type: 'error', title: VOICE_SAVE_ERROR_TITLE }
        );
      } else if (!res.aborted) {
        postBuildVoiceDispatch({ type: 'FAIL', reason: res.reason });
      }
    }
  }, [
    state.plan,
    state.projectId,
    state.draftVoiceMeta,
    attachUploadedVoiceToTarget,
    attachAiVoiceToTarget,
    resolveAutoAiVoiceRequest,
    replaceVoiceUrl,
    persistVoiceProject,
    addToast,
  ]);

  const handleResyncVoice = useCallback(async () => {
    const assetId = builtSpecRef.current?.audio.voice?.assetId;
    if (!assetId) return;
    const scopeId = state.projectId || 'draft';
    const record = await getVoice(scopeId, assetId);
    if (!record) {
      replaceVoiceUrl(null);
      setVoicePeaks(null);
      setVoiceMissing(true);
      return;
    }
    const name =
      record.meta?.fileName ?? buildMetaRef.current?.voiceFileName ?? 'Voice recording';
    await runVoiceAlignment(record.blob, name);
  }, [state.projectId, replaceVoiceUrl, runVoiceAlignment]);

  const didVoiceAudioChange = (prev: VideoSpec, next: VideoSpec): boolean => {
    const pv = prev.audio.voice;
    const nv = next.audio.voice;
    if (!pv && !nv) return false;
    if (!pv || !nv) return true;
    if (Math.abs(pv.offsetSec - nv.offsetSec) >= 1e-4) return true;
    if (Math.abs(pv.gain - nv.gain) >= 1e-4) return true;
    if (Math.abs((pv.fadeInSec ?? 0) - (nv.fadeInSec ?? 0)) >= 1e-4) return true;
    if (Math.abs((pv.fadeOutSec ?? 0) - (nv.fadeOutSec ?? 0)) >= 1e-4) return true;
    const pc = prev.edit?.voiceClips;
    const nc = next.edit?.voiceClips;
    if ((pc?.length ?? -1) !== (nc?.length ?? -1)) return true;
    if (pc && nc) {
      for (let i = 0; i < pc.length; i += 1) {
        if (pc[i].id !== nc[i].id) return true;
        if ((pc[i].gain ?? null) !== (nc[i].gain ?? null)) return true;
        if ((pc[i].fadeInSec ?? null) !== (nc[i].fadeInSec ?? null)) return true;
        if ((pc[i].fadeOutSec ?? null) !== (nc[i].fadeOutSec ?? null)) return true;
      }
    }
    return false;
  };

  const handleVoiceSyncChange = useCallback(
    (
      offsetSec: number,
      gain: number,
      persistNow?: boolean,
      scope?: { voiceClipId?: string | null; applyAll?: boolean }
    ) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = planRef.current ?? state.plan;
      if (!currentSpec?.audio.voice) return;

      if (!persistNow && !pendingVoiceUndoRef.current && currentPlan) {
        pendingVoiceUndoRef.current = {
          label: scope?.voiceClipId && !scope.applyAll ? 'Clip volume' : 'Voice sync',
          spec: currentSpec,
          plan: currentPlan,
          buildMeta: buildMetaRef.current,
          changeLog: changeLogRef.current,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        };
      }

      const voiceDur = currentSpec.assets?.[currentSpec.audio.voice.assetId]?.durationSec;
      const offsetChanged = Math.abs(currentSpec.audio.voice.offsetSec - offsetSec) >= 1e-4;
      let updated = offsetChanged
        ? updateVoiceSync(currentSpec, voiceBaseWordsRef.current, {
            offsetSec,
            gain: currentSpec.audio.voice.gain,
          })
        : currentSpec;

      const usePerClip = Boolean(scope?.voiceClipId && !scope.applyAll);
      if (usePerClip) {
        const curClipGain =
          currentSpec.edit?.voiceClips?.find((c) => c.id === scope?.voiceClipId)?.gain ??
          currentSpec.audio.voice.gain;
        if (Math.abs(curClipGain - gain) >= 1e-4) {
          const res = setVoiceClipGain(updated, gain, scope?.voiceClipId, false, voiceDur);
          if (res) updated = res.spec;
        }
      } else {
        const res = setVoiceClipGain(updated, gain, scope?.voiceClipId, true, voiceDur);
        if (res) updated = res.spec;
      }

      builtSpecRef.current = updated;
      setBuiltSpec(updated);

      if (voiceSaveTimerRef.current !== null) {
        window.clearTimeout(voiceSaveTimerRef.current);
        voiceSaveTimerRef.current = null;
      }
      if (persistNow) {
        const pending = pendingVoiceUndoRef.current;
        pendingVoiceUndoRef.current = null;
        const baseSpec = pending?.spec ?? currentSpec;
        const basePlan = pending?.plan ?? currentPlan;
        if (basePlan && didVoiceAudioChange(baseSpec, updated)) {
          const label = offsetChanged
            ? 'Voice sync'
            : usePerClip
              ? 'Clip volume'
              : 'Voice volume';
          const snapRes = pushEditSnapshot(editHistoryRef.current, {
            label,
            plan: basePlan,
            spec: baseSpec,
            buildMeta: pending?.buildMeta ?? buildMetaRef.current,
            changeLog: pending?.changeLog ?? changeLogRef.current,
            voiceRef: {
              mode: fromPlanVoice(basePlan.needs.voice),
              assetId: baseSpec.audio.voice?.assetId,
              aiVoiceSpeed: pending?.aiVoiceSpeed ?? aiVoiceSpeedRef.current,
            },
          });
          if (snapRes.pushed) {
            editHistoryRef.current = snapRes.buffer;
            setEditHistory(snapRes.buffer);
            lastUndoCoalesceRef.current = null;
          } else if (snapRes.skippedReason === 'snapshot_too_large') {
            addToast({
              type: 'warning',
              title: 'Undo skipped (project data is over 3 MB)',
            });
          }
        }
        persistVoiceProject(updated, buildMetaRef.current).catch(() => {
          addToast({ type: 'error', title: 'Could not save changes' });
        });
        return;
      }
      voiceSaveTimerRef.current = window.setTimeout(() => {
        voiceSaveTimerRef.current = null;
        if (builtSpecRef.current) {
          persistVoiceProject(builtSpecRef.current, buildMetaRef.current).catch(() => {
            addToast({ type: 'error', title: 'Could not save changes' });
          });
        }
      }, 450);
    },
    [state.plan, persistVoiceProject, addToast]
  );

  const handleVoiceFadeChange = useCallback(
    (
      fadeInSec: number,
      fadeOutSec: number,
      persistNow?: boolean,
      scope?: { voiceClipId?: string | null; applyAll?: boolean }
    ) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = planRef.current ?? state.plan;
      if (!currentSpec?.audio.voice) return;

      const usePerClip = Boolean(scope?.voiceClipId && !scope.applyAll);
      if (!persistNow && !pendingVoiceUndoRef.current && currentPlan) {
        pendingVoiceUndoRef.current = {
          label: usePerClip ? 'Clip fade' : 'Voice fade',
          spec: currentSpec,
          plan: currentPlan,
          buildMeta: buildMetaRef.current,
          changeLog: changeLogRef.current,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        };
      }

      const voiceDur = currentSpec.assets?.[currentSpec.audio.voice.assetId]?.durationSec;
      const res = setVoiceClipFade(
        currentSpec,
        fadeInSec,
        fadeOutSec,
        scope?.voiceClipId,
        !scope?.voiceClipId ? true : Boolean(scope?.applyAll),
        voiceDur
      );
      const updated = res
        ? res.spec
        : !scope?.voiceClipId
          ? updateVoiceFade(currentSpec, { fadeInSec, fadeOutSec })
          : currentSpec;

      builtSpecRef.current = updated;
      setBuiltSpec(updated);

      if (voiceSaveTimerRef.current !== null) {
        window.clearTimeout(voiceSaveTimerRef.current);
        voiceSaveTimerRef.current = null;
      }
      if (persistNow) {
        const pending = pendingVoiceUndoRef.current;
        pendingVoiceUndoRef.current = null;
        const baseSpec = pending?.spec ?? currentSpec;
        const basePlan = pending?.plan ?? currentPlan;
        if (basePlan && didVoiceAudioChange(baseSpec, updated)) {
          const snapRes = pushEditSnapshot(editHistoryRef.current, {
            label: usePerClip ? 'Clip fade' : 'Voice fade',
            plan: basePlan,
            spec: baseSpec,
            buildMeta: pending?.buildMeta ?? buildMetaRef.current,
            changeLog: pending?.changeLog ?? changeLogRef.current,
            voiceRef: {
              mode: fromPlanVoice(basePlan.needs.voice),
              assetId: baseSpec.audio.voice?.assetId,
              aiVoiceSpeed: pending?.aiVoiceSpeed ?? aiVoiceSpeedRef.current,
            },
          });
          if (snapRes.pushed) {
            editHistoryRef.current = snapRes.buffer;
            setEditHistory(snapRes.buffer);
            lastUndoCoalesceRef.current = null;
          } else if (snapRes.skippedReason === 'snapshot_too_large') {
            addToast({
              type: 'warning',
              title: 'Undo skipped (project data is over 3 MB)',
            });
          }
        }
        persistVoiceProject(updated, buildMetaRef.current).catch(() => {
          addToast({ type: 'error', title: 'Could not save changes' });
        });
        return;
      }
      voiceSaveTimerRef.current = window.setTimeout(() => {
        voiceSaveTimerRef.current = null;
        if (builtSpecRef.current) {
          persistVoiceProject(builtSpecRef.current, buildMetaRef.current).catch(() => {
            addToast({ type: 'error', title: 'Could not save changes' });
          });
        }
      }, 450);
    },
    [state.plan, persistVoiceProject, addToast]
  );

  const handleRemoveVoice = useCallback(async () => {
    const currentSpec = builtSpecRef.current;
    const currentPlan = planRef.current ?? state.plan;
    if (!currentSpec?.audio.voice) return;

    if (voiceSaveTimerRef.current !== null) {
      window.clearTimeout(voiceSaveTimerRef.current);
      voiceSaveTimerRef.current = null;
    }

    if (currentPlan) {
      const prevVoiceSnap = pushEditSnapshot(editHistoryRef.current, {
        label: 'Remove voice',
        plan: currentPlan,
        spec: currentSpec,
        buildMeta: buildMetaRef.current,
        changeLog: changeLogRef.current,
        voiceRef: {
          mode: fromPlanVoice(currentPlan.needs.voice),
          assetId: currentSpec.audio.voice.assetId,
          aiVoiceSpeed: aiVoiceSpeedRef.current,
        },
      });
      if (prevVoiceSnap.pushed) {
        editHistoryRef.current = prevVoiceSnap.buffer;
        setEditHistory(prevVoiceSnap.buffer);
        lastUndoCoalesceRef.current = null;
      } else if (prevVoiceSnap.skippedReason === 'snapshot_too_large') {
        addToast({
          type: 'warning',
          title: 'Undo skipped (project data is over 3 MB)',
        });
      }
    }
    pendingVoiceUndoRef.current = null;

    const assetId = currentSpec.audio.voice.assetId;
    const scopeId = state.projectId || 'draft';
    const preservedIds = getPreservedAssetIdsFromHistory(editHistoryRef.current);
    if (assetId && !preservedIds.has(assetId)) {
      await deleteVoice(scopeId, assetId);
    }

    const prevMeta = buildMetaRef.current;
    const cleared = clearVoice(currentSpec, {
      plan: state.plan ?? undefined,
      originalDurations: prevMeta?.originalDurations,
    });

    const nextMeta: StoredBuildMeta | undefined = prevMeta
      ? {
          callsUsed: prevMeta.callsUsed,
          maxCalls: prevMeta.maxCalls,
          fixed: prevMeta.fixed,
          warnings: prevMeta.warnings,
          lintWarnings: prevMeta.lintWarnings,
          fallbackBeatIds: prevMeta.fallbackBeatIds,
          model: prevMeta.model,
          builtAt: prevMeta.builtAt,
          promptVersion: prevMeta.promptVersion,
          ...(prevMeta.originalDurations ? { originalDurations: prevMeta.originalDurations } : {}),
        }
      : undefined;

    voiceBaseWordsRef.current = [];
    loadedVoiceKeyRef.current = null;
    replaceVoiceUrl(null);
    setVoicePeaks(null);
    setVoiceMissing(false);
    setVoiceError(null);
    setAiVoiceError(null);
    setAiVoiceReused(false);
    setAiOverDurationSec(null);
    builtSpecRef.current = cleared;
    buildMetaRef.current = nextMeta;
    setBuiltSpec(cleared);
    setBuildMeta(nextMeta);

    await persistVoiceProject(cleared, nextMeta);
    addToast({ type: 'info', title: 'Voice removed' });
  }, [state.plan, state.projectId, replaceVoiceUrl, persistVoiceProject, addToast]);

  const handleStartNew = useCallback(() => {
    abortRef.current?.abort();
    aiVoiceAbortRef.current?.abort();
    editAbortRef.current?.abort();
    if (state.draftVoiceMeta?.assetId) {
      void deleteVoice('draft', state.draftVoiceMeta.assetId);
    }
    clearPersistedDraft();
    hydratedDraftVoiceIdRef.current = null;
    setDraftVoicePeaks(null);
    setDraftVoiceError(null);
    setReadingDraftVoice(false);
    resumeScenesRef.current = {};
    voiceBaseWordsRef.current = [];
    loadedVoiceKeyRef.current = null;
    replaceVoiceUrl(null);
    setVoicePeaks(null);
    setVoiceMissing(false);
    setVoiceError(null);
    setVoiceProcessingStage(null);
    postBuildVoiceDispatch({ type: 'RESET', mode: readRememberedVoiceChoice() });
    setResumeCompletedCount(0);
    setBuiltSpec(null);
    setBuildMeta(undefined);
    lastUndoCoalesceRef.current = null;
    const clearedHistory = createEditHistoryBuffer();
    editHistoryRef.current = clearedHistory;
    setEditHistory(clearedHistory);
    changeLogRef.current = [];
    setChangeLog([]);
    setChangeSheet(null);
    setAiEditInput('');
    activeEditRef.current = null;
    setResumeCandidate(null);
    setBuildError(null);
    durationTouchedRef.current = false;
    voiceChoiceTouchedRef.current = false;
    dispatch({ type: 'RESET' });
    const remembered = readRememberedVoiceChoice();
    if (remembered !== 'ai') {
      dispatch({ type: 'SET_VOICE_CHOICE', voiceChoice: remembered });
    }
    if (projectParam) {
      lastLoadedParamRef.current = null;
      router.replace('/new');
    }
  }, [state.draftVoiceMeta, projectParam, router, replaceVoiceUrl]);

  const handleResumeDraft = useCallback(() => {
    if (!resumeCandidate) return;
    voiceChoiceTouchedRef.current = true;
    dispatch({ type: 'LOAD_DRAFT', draft: resumeCandidate });
    setResumeCandidate(null);
  }, [resumeCandidate]);

  const handleRetryFromError = useCallback(() => {
    setPlanErrorMeta(null);
    if (state.step === 'plan' && state.plan) {
      void handleRunRevise();
    } else {
      void handleRunPlan();
    }
  }, [state.step, state.plan, handleRunRevise, handleRunPlan]);

  const handleSwitchModelOneTap = useCallback(
    (modelId: string) => {
      if (!activeKeyId) return;
      setModel(activeKeyId, modelId);
      setPlanErrorMeta(null);
      setBuildError((prev) => (prev ? { ...prev, lastWorkingModel: undefined } : null));
      addToast({ type: 'success', title: `Switched to ${modelId}` });
    },
    [activeKeyId, setModel, addToast]
  );

  const postVoiceStage =
    state.step === 'build' ? postBuildVoice.stage : 'idle';
  const postVoiceMode = fromPlanVoice(state.plan?.needs.voice ?? toPlanVoice(state.voiceChoice));
  const isPostVoiceRunning =
    postVoiceStage === 'generating' ||
    postVoiceStage === 'aligning' ||
    postVoiceStage === 'matching';

  return (
    <div
      className="max-w-3xl mx-auto space-y-5"
      style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
    >
      <header className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--jx-text)] leading-[1.3]">
          New video
        </h1>
        <p className="text-xs sm:text-sm text-[var(--jx-text-2)] leading-[1.5]">
          Turn an idea into a confirmed plan, then build and preview your 3D video.
        </p>
      </header>

      <PlanStepper
        step={state.step}
        hasPlan={Boolean(state.plan)}
        disabled={
          state.planning ||
          state.revising ||
          building ||
          redoing ||
          isPostVoiceRunning
        }
        onBackTo={(nextStep) => dispatch({ type: 'GO_TO_STEP', step: nextStep })}
      />

      {/* Resume local draft prompt */}
      {resumeCandidate && state.step === 'idea' && !state.planning && (
        <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--jx-accent)]/15 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--jx-text)]">Resume draft?</p>
              <p className="text-xs text-[var(--jx-text-2)] truncate">
                {resumeCandidate.plan?.title || resumeCandidate.idea.slice(0, 80)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (resumeCandidate.draftVoiceMeta?.assetId) {
                  void deleteVoice('draft', resumeCandidate.draftVoiceMeta.assetId);
                }
                clearPersistedDraft();
                setResumeCandidate(null);
              }}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
            >
              Start new
            </button>
            <button
              type="button"
              onClick={handleResumeDraft}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold"
            >
              Resume
            </button>
          </div>
        </section>
      )}

      {loadingProject && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center text-sm text-[var(--jx-text-2)]"
        >
          Loading saved project…
        </div>
      )}

      {!loadingProject && state.error && state.step !== 'build' && !state.planning && !state.revising && (
        <PlanErrorCard
          error={{
            ...state.error,
            details: planErrorMeta?.details,
            lastWorkingModel: planErrorMeta?.lastWorkingModel,
          }}
          onRetry={handleRetryFromError}
          onOpenModelPicker={handleOpenModelPicker}
          onSwitchModel={activeKeyId ? handleSwitchModelOneTap : undefined}
          onDismiss={() => {
            setPlanErrorMeta(null);
            dispatch({ type: 'PLAN_CANCELED' });
          }}
        />
      )}

      {/* Step 1: Idea */}
      {!loadingProject && state.step === 'idea' && (
        state.planning ? (
          <PlanningCard
            stage={state.planStage}
            retryNotice={state.retryNotice}
            label="Planning your video"
            onCancel={handleCancelActive}
          />
        ) : (
          <IdeaStep
            idea={state.idea}
            durationPref={state.durationPref}
            packs={allPacks.map((item) => ({ id: item.pack.id, name: item.pack.name }))}
            selectedPackId={selectedPackId}
            voiceChoice={state.voiceChoice}
            narrationScript={state.narrationScript}
            draftVoiceMeta={state.draftVoiceMeta}
            draftVoicePeaks={draftVoicePeaks}
            draftVoiceError={draftVoiceError}
            readingDraftVoice={readingDraftVoice}
            elevenLabsConnected={isElevenMetaConnected(elevenMeta)}
            activeKeyLabel={activeKeyMeta?.label ?? null}
            activeModel={activeModel}
            hasKey={keys.length > 0 && Boolean(activeKeyId)}
            planning={state.planning}
            onIdeaChange={(val) => dispatch({ type: 'SET_IDEA', idea: val })}
            onDurationPrefChange={(pref) => {
              durationTouchedRef.current = true;
              dispatch({ type: 'SET_DURATION_PREF', durationPref: pref });
            }}
            onSelectPackId={(id) => {
              selectedPackTouchedRef.current = true;
              setSelectedPackId(id);
              setLastUsedPackId(id);
              if (id && !durationTouchedRef.current) {
                const chosen = allPacks.find((item) => item.pack.id === id);
                if (chosen?.pack.defaults.durationSec) {
                  dispatch({
                    type: 'SET_DURATION_PREF',
                    durationPref: chosen.pack.defaults.durationSec,
                  });
                }
              }
            }}
            onVoiceChoiceChange={handleVoiceChoiceChange}
            onNarrationScriptChange={(val) =>
              dispatch({ type: 'SET_NARRATION_SCRIPT', script: val })
            }
            onPickDraftVoiceFile={(file) => void handlePickDraftVoiceFile(file)}
            onRemoveDraftVoiceFile={handleRemoveDraftVoiceFile}
            onConnectElevenLabs={saveDraftAndConnectElevenLabs}
            onOpenKeyPicker={() => setKeyPickerOpen(true)}
            onOpenModelPicker={handleOpenModelPicker}
            onPlan={() => void handleRunPlan()}
          />
        )
      )}

      {/* Step 2: Plan */}
      {!loadingProject && state.step === 'plan' && state.plan && (
        <div className="space-y-4">
          {state.confirmedAt && !builtSpec && !state.revising && (
            <section className="rounded-[18px] bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-semibold text-[var(--jx-text)]">Plan confirmed</p>
                <p className="text-xs text-[var(--jx-text-2)]">
                  Ready to turn these {state.plan.beats.length} beats into a 3D video.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                <span>Build video</span>
              </button>
            </section>
          )}
          {state.revising && (
            <PlanningCard
              stage={state.planStage}
              retryNotice={state.retryNotice}
              label="Revising your plan"
              onCancel={handleCancelActive}
            />
          )}
          <PlanStep
            plan={state.plan}
            answers={state.answers}
            reviseInput={state.reviseInput}
            revising={state.revising}
            canUndo={state.history.length > 0}
            lastChanges={state.lastChanges}
            fixedNotes={state.fixedNotes}
            firstBeatTitleRef={firstBeatTitleRef}
            packName={state.packSnapshot?.name ?? null}
            elevenMeta={elevenMeta}
            aiVoiceSpeed={aiVoiceSpeed}
            catalogRefreshing={catalogRefreshing}
            draftVoiceMeta={state.draftVoiceMeta}
            draftVoiceError={draftVoiceError}
            readingDraftVoice={readingDraftVoice}
            narrationScript={state.narrationScript}
            onAiVoiceSpeedChange={setAiVoiceSpeed}
            onRefreshElevenCatalog={() => void handleRefreshElevenCatalog()}
            onSelectVoiceForLanguage={setPreferredVoiceForLanguage}
            onConnectElevenLabs={saveDraftAndConnectElevenLabs}
            onPickDraftVoiceFile={(file) => void handlePickDraftVoiceFile(file)}
            onRemoveDraftVoiceFile={handleRemoveDraftVoiceFile}
            onNarrationScriptChange={(val) =>
              dispatch({ type: 'SET_NARRATION_SCRIPT', script: val })
            }
            onUpdateMeta={(patch) => dispatch({ type: 'UPDATE_PLAN_META', patch })}
            onUpdatePacing={(pacing) => dispatch({ type: 'UPDATE_PACING', pacing })}
            onUpdateVoice={(voice) => {
              voiceChoiceTouchedRef.current = true;
              dispatch({ type: 'UPDATE_VOICE', voice });
              writeRememberedVoiceChoice(fromPlanVoice(voice));
            }}
            onUpdateBeat={(index, patch) => dispatch({ type: 'UPDATE_BEAT', index, patch })}
            onMoveBeat={(index, direction) =>
              dispatch({ type: 'MOVE_BEAT', index, direction })
            }
            onDeleteBeat={(index) => dispatch({ type: 'DELETE_BEAT', index })}
            onAddBeatAfter={(index) => dispatch({ type: 'ADD_BEAT_AFTER', index })}
            onFitTo60={() => dispatch({ type: 'FIT_TO_60' })}
            onSetAnswer={(index, value) => dispatch({ type: 'SET_ANSWER', index, value })}
            onReviseInputChange={(value) => dispatch({ type: 'SET_REVISE_INPUT', value })}
            onRevise={() => void handleRunRevise()}
            onUndo={() => dispatch({ type: 'UNDO_PLAN' })}
            onRequestRegenerate={() => setRegenerateConfirmOpen(true)}
            onBack={() => dispatch({ type: 'GO_TO_STEP', step: 'idea' })}
            onGenerate={() => setConfirmOpen(true)}
          />
        </div>
      )}

      {/* Step 3: Build */}
      {!loadingProject && state.step === 'build' && state.plan && (
        <BuildStep
          plan={state.plan}
          sceneStatuses={sceneStatuses}
          building={building}
          voiceStage={postVoiceStage}
          voiceMode={postVoiceMode}
          callsUsed={buildCallsUsed}
          maxCalls={buildMaxCalls}
          startedAt={buildStartedAt}
          modelName={buildModelName}
          retryNotice={buildRetryNotice}
          error={buildError}
          completedCount={resumeCompletedCount}
          onCancel={handleCancelActive}
          onRetryRemaining={handleRetryRemainingBuild}
          onOpenModelPicker={handleOpenModelPicker}
          onSwitchModel={activeKeyId ? handleSwitchModelOneTap : undefined}
          onBackToPlan={() => {
            setBuildError(null);
            dispatch({ type: 'GO_TO_STEP', step: 'plan' });
          }}
        />
      )}

      {/* Step 4: Preview */}
      {!loadingProject && state.step === 'preview' && state.plan && builtSpec && (
        <PreviewStep
          plan={state.plan}
          spec={builtSpec}
          buildMeta={buildMeta}
          changeLog={changeLog}
          activeModel={activeModel}
          redoing={redoing}
          postBuildVoice={postBuildVoice}
          voiceUrl={voiceUrl}
          voicePeaks={voicePeaks}
          voiceMissing={voiceMissing}
          voiceProcessingStage={voiceProcessingStage}
          voiceError={voiceError}
          elevenMeta={elevenMeta}
          aiVoiceError={aiVoiceError}
          aiVoiceReused={aiVoiceReused}
          aiOverDurationSec={aiOverDurationSec}
          catalogRefreshing={catalogRefreshing}
          aiEditInput={aiEditInput}
          changeSheet={changeSheet}
          undoCount={editHistory.entries.length}
          lastUndoLabel={editHistory.entries[0]?.label}
          redoCount={editHistory.redo.length}
          canRedo={canRedoEdit}
          lastRedoLabel={topRedoEntry?.snapshot.label}
          historyBusy={false}
          previewSeekBeatId={previewSeekRequest?.beatId}
          previewSeekNonce={previewSeekRequest?.nonce}
          onAiEditInputChange={setAiEditInput}
          onAskAiEdit={(text, fixContext, recentTurns) =>
            void handleAskAiEdit(text, undefined, fixContext, recentTurns)
          }
          onApplyCaptionOps={handleApplyManualCaptionOps}
          onApplyClipOps={handleApplyClipOps}
          onApplyVoiceClipOp={handleApplyVoiceClipOp}
          onApplySpeedOp={handleApplySpeedOp}
          onBeforeExport={flushPendingClipPersist}
          onCloseChangeSheet={handleCloseChangeSheet}
          onCancelChangeSheet={handleCancelChangeSheet}
          onClarifyAnswer={(ans, recentTurns) => {
            const ctx = activeEditRef.current;
            const reqText =
              changeSheet?.phase === 'clarify'
                ? changeSheet.requestText
                : ctx?.requestText || aiEditInput.trim();
            if (!reqText) return;
            const prevHistory = ctx?.clarifyHistory ?? [];
            const fallbackQuestion = getEditMessages(state.plan?.language).defaultClarifyQuestion;
            const prevQuestion =
              changeSheet?.phase === 'clarify'
                ? changeSheet.intent.question?.trim() || fallbackQuestion
                : ctx?.intent.question?.trim() || '';
            const prevOptions =
              changeSheet?.phase === 'clarify'
                ? changeSheet.intent.options
                : ctx?.intent.options;
            const nextHistory = appendClarifyAnswerTurn(
              prevHistory,
              prevQuestion,
              ans,
              prevOptions
            );
            void handleAskAiEdit(
              reqText,
              nextHistory,
              ctx?.fixContext,
              recentTurns ?? ctx?.recentTurns
            );
          }}
          onApplyChangeSheet={() => void handleApplyChangeSheet()}
          onRetryChangeSheet={handleRetryChangeSheet}
          onOpenModelPicker={handleOpenModelPicker}
          onSwitchModel={activeKeyId ? handleSwitchModelOneTap : undefined}
          onUndoLastChange={() => void handleUndoLastEdit()}
          onRedo={() => void handleRedoLastEdit()}
          onOpenChangeSheetForRedo={handleOpenChangeSheetForRedo}
          onOpenChangeSheetForRegenerateAll={handleOpenChangeSheetForRegenerateAll}
          onRetryPostBuildVoice={() => void handleRetryPostBuildVoice()}
          onDismissPostBuildVoice={() =>
            postBuildVoiceDispatch({ type: 'CONTINUE_WITHOUT_VOICE' })
          }
          onAttachVoice={handleAttachVoice}
          onResyncVoice={() => void handleResyncVoice()}
          onVoiceSyncChange={handleVoiceSyncChange}
          onVoiceFadeChange={handleVoiceFadeChange}
          onRemoveVoice={() => void handleRemoveVoice()}
          onClearVoiceError={() => setVoiceError(null)}
          onConnectElevenLabs={handleConnectElevenLabsFromPreview}
          onRefreshElevenCatalog={() => void handleRefreshElevenCatalog()}
          onSelectVoiceForLanguage={setPreferredVoiceForLanguage}
          onGenerateAiVoice={(req) => void handleGenerateAiVoice(req)}
          onCancelAiVoice={handleCancelAiVoice}
          onClearAiVoiceError={() => {
            setAiVoiceError(null);
            setAiOverDurationSec(null);
          }}
          onEditPlan={() => dispatch({ type: 'GO_TO_STEP', step: 'plan' })}
          onNewIdea={handleStartNew}
          projectScopeId={currentVoiceScopeId}
          onGenerateStarterEditIdeas={handleGenerateStarterEditIdeas}
          onRegisterEditEventListener={registerEditEventListener}
        />
      )}

      {/* Sheets */}
      {state.plan && (
        <ConfirmPlanSheet
          open={confirmOpen}
          plan={state.plan}
          blockingErrors={blockingErrors}
          saving={savingConfirm}
          activeModel={activeModel}
          elevenLabsConnected={isElevenMetaConnected(elevenMeta)}
          onConnectElevenLabs={saveDraftAndConnectElevenLabs}
          onSwitchToNoVoice={() => {
            voiceChoiceTouchedRef.current = true;
            dispatch({ type: 'UPDATE_VOICE', voice: 'none' });
          }}
          onConfirm={() => void handleConfirmAndBuild()}
          onClose={() => setConfirmOpen(false)}
        />
      )}

      <ConfirmBottomSheet
        open={regenerateConfirmOpen}
        title="Regenerate plan?"
        description="This replaces your current plan and edits with a fresh plan from your idea."
        confirmLabel="Regenerate"
        destructive={true}
        onCancel={() => setRegenerateConfirmOpen(false)}
        onConfirm={() => {
          setRegenerateConfirmOpen(false);
          dispatch({ type: 'GO_TO_STEP', step: 'idea' });
          void handleRunPlan();
        }}
      />

      <KeyPickerSheet
        open={keyPickerOpen}
        keys={keys}
        activeKeyId={activeKeyId}
        modelByKey={modelByKey}
        onSelect={(id) => setActiveKey(id)}
        onManageKeys={() => router.push('/settings')}
        onClose={() => setKeyPickerOpen(false)}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        models={activeModelsList}
        selectedModelId={activeModel}
        favoriteIds={favoriteModels}
        refreshing={modelRefreshing}
        error={modelError}
        onSelect={(modelId) => {
          if (activeKeyId) setModel(activeKeyId, modelId);
        }}
        onToggleFavorite={(modelId) => toggleFavorite(modelId)}
        onRefresh={() => void handleRefreshModels()}
        onClose={() => setModelPickerOpen(false)}
      />
    </div>
  );
}
