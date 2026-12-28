'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Film,
  Layers,
  Mic,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
  Wrench,
} from 'lucide-react';
import { createRegistry, registerCoreModules, type VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { buildEditSuggestionChips } from '@/lib/edit';
import type { StoredBuildMeta } from '@/lib/newProject/projectVideo';
import {
  previewMenuItems,
  type PreviewMenuItem,
  type PreviewMenuItemId,
} from '@/lib/newProject/previewMenu';
import type { PostBuildVoiceState } from '@/lib/newProject/postBuildVoice';
import { fromPlanVoice } from '@/lib/newProject/voiceChoice';
import { isElevenMetaConnected } from '@/lib/connections/useConnectionsStore';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { TrainPackSheet } from '@/components/settings/packs/TrainPackSheet';
import { digestProjectForTraining } from '@/lib/packs/train/digest';
import type {
  ElevenLabsConnectionMeta,
  SavedVoicePref,
} from '@/lib/connections/useConnectionsStore';
import { readAdvancedPreviewEnabled } from '@/lib/gfx/advancedPreviewPref';
import { shouldSleepPreview } from '@/lib/gfx/previewSleep';
import { readPreviewSleepEnabled } from '@/lib/gfx/previewSleepPref';
import { AiEditBar } from './AiEditBar';
import { ChangeSheet, type ChangeSheetState } from './ChangeSheet';
import { ExportCard } from './ExportCard';
import {
  VoiceCard,
  type AiVoiceErrorState,
  type GenerateAiVoiceRequest,
  type VoiceErrorState,
  type VoiceProcessingStage,
} from './VoiceCard';

const VideoPreviewPlayer = dynamic(
  () => import('@/components/engine/VideoPreviewPlayer').then((m) => m.VideoPreviewPlayer),
  {
    ssr: false,
    loading: () => (
      <div className="w-full flex justify-center">
        <div
          className="w-full aspect-[9/16] rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]"
          style={{
            maxHeight: 'min(72dvh, 640px)',
            maxWidth: 'calc(min(72dvh, 640px) * 9 / 16)',
          }}
        >
          <Film className="w-5 h-5 text-[var(--jx-accent)]" />
          <span>Loading 3D preview…</span>
        </div>
      </div>
    ),
  }
);

interface PreviewStepProps {
  plan: VideoPlan;
  spec: VideoSpec;
  buildMeta?: StoredBuildMeta;
  activeModel: string | null;
  redoing: boolean;
  postBuildVoice: PostBuildVoiceState;
  voiceUrl: string | null;
  voicePeaks: Float32Array | null;
  voiceMissing: boolean;
  voiceProcessingStage: VoiceProcessingStage;
  voiceError: VoiceErrorState | null;
  elevenMeta: ElevenLabsConnectionMeta;
  aiVoiceError: AiVoiceErrorState | null;
  aiVoiceReused: boolean;
  aiOverDurationSec: number | null;
  catalogRefreshing: boolean;
  aiEditInput: string;
  changeSheet: ChangeSheetState | null;
  undoCount: number;
  lastUndoLabel?: string;
  previewSeekBeatId?: string;
  previewSeekNonce?: number;
  onAiEditInputChange: (val: string) => void;
  onAskAiEdit: (requestText: string) => void;
  onCloseChangeSheet: () => void;
  onCancelChangeSheet: () => void;
  onClarifyAnswer: (answer: string) => void;
  onApplyChangeSheet: () => void;
  onRetryChangeSheet: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
  onUndoLastChange: () => void;
  onOpenChangeSheetForRedo: (beatId: string, instruction: string) => void;
  onOpenChangeSheetForRegenerateAll: () => void;
  onRetryPostBuildVoice: () => void;
  onDismissPostBuildVoice: () => void;
  onAttachVoice: (file: File) => void;
  onResyncVoice: () => void;
  onVoiceSyncChange: (offsetSec: number, gain: number) => void;
  onRemoveVoice: () => void;
  onClearVoiceError: () => void;
  onConnectElevenLabs: () => void;
  onRefreshElevenCatalog: () => void;
  onSelectVoiceForLanguage: (languageCode: string, voice: SavedVoicePref) => void;
  onGenerateAiVoice: (req: GenerateAiVoiceRequest) => void;
  onCancelAiVoice: () => void;
  onClearAiVoiceError: () => void;
  onEditPlan: () => void;
  onNewIdea: () => void;
  projectScopeId?: string;
}

function renderMenuIcon(id: PreviewMenuItemId) {
  switch (id) {
    case 'undo_last':
      return <Undo2 className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'edit_plan':
      return <Pencil className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'redo_scene':
      return <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'regenerate_all':
      return <RefreshCw className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'voice_settings':
      return <Mic className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'save_style':
      return <Layers className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'build_report':
      return <Wrench className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'new_idea':
      return <Plus className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
  }
}

export function PreviewStep({
  plan,
  spec,
  buildMeta,
  activeModel,
  redoing,
  postBuildVoice,
  voiceUrl,
  voicePeaks,
  voiceMissing,
  voiceProcessingStage,
  voiceError,
  elevenMeta,
  aiVoiceError,
  aiVoiceReused,
  aiOverDurationSec,
  catalogRefreshing,
  aiEditInput,
  changeSheet,
  undoCount,
  lastUndoLabel,
  previewSeekBeatId,
  previewSeekNonce,
  onAiEditInputChange,
  onAskAiEdit,
  onCloseChangeSheet,
  onCancelChangeSheet,
  onClarifyAnswer,
  onApplyChangeSheet,
  onRetryChangeSheet,
  onOpenModelPicker,
  onSwitchModel,
  onUndoLastChange,
  onOpenChangeSheetForRedo,
  onOpenChangeSheetForRegenerateAll,
  onRetryPostBuildVoice,
  onDismissPostBuildVoice,
  onAttachVoice,
  onResyncVoice,
  onVoiceSyncChange,
  onRemoveVoice,
  onClearVoiceError,
  onConnectElevenLabs,
  onRefreshElevenCatalog,
  onSelectVoiceForLanguage,
  onGenerateAiVoice,
  onCancelAiVoice,
  onClearAiVoiceError,
  onEditPlan,
  onNewIdea,
  projectScopeId = 'draft',
}: PreviewStepProps) {
  const registry = useMemo(() => {
    const r = createRegistry();
    registerCoreModules(r);
    return r;
  }, []);

  const [selectedSceneIndex, setSelectedSceneIndex] = useState(0);
  const [seekTo, setSeekTo] = useState<{ t: number; nonce: number } | undefined>(undefined);
  const [exporting, setExporting] = useState(false);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState<PreviewMenuItemId | null>(null);
  const [redoInstruction, setRedoInstruction] = useState('');
  const [voiceCardSheetOpen, setVoiceCardSheetOpen] = useState(false);
  const [trainSheetOpen, setTrainSheetOpen] = useState(false);
  const aiEditInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledSeekNonceRef = useRef<number>(0);

  const [previewSleepEnabled, setPreviewSleepEnabled] = useState<boolean>(() =>
    readPreviewSleepEnabled()
  );
  const [advancedPreview, setAdvancedPreview] = useState<boolean>(() =>
    readAdvancedPreviewEnabled()
  );

  useEffect(() => {
    const syncSleepPref = () => setPreviewSleepEnabled(readPreviewSleepEnabled());
    const syncAdvPref = () => setAdvancedPreview(readAdvancedPreviewEnabled());
    window.addEventListener('jexra:previewsleep', syncSleepPref);
    window.addEventListener('jexra:advancedpreview', syncAdvPref);
    return () => {
      window.removeEventListener('jexra:previewsleep', syncSleepPref);
      window.removeEventListener('jexra:advancedpreview', syncAdvPref);
    };
  }, []);

  // Seek preview player cleanly to the first changed beat after AI change or Undo
  useEffect(() => {
    if (!previewSeekNonce || previewSeekNonce === lastHandledSeekNonceRef.current) return;
    lastHandledSeekNonceRef.current = previewSeekNonce;
    const idx = previewSeekBeatId
      ? spec.scenes.findIndex((sc) => sc.beatId === previewSeekBeatId)
      : 0;
    const resolvedIdx = idx >= 0 ? idx : 0;
    const targetScene = spec.scenes[resolvedIdx];
    if (!targetScene) return;
    Promise.resolve().then(() => {
      setSelectedSceneIndex(resolvedIdx);
      setSeekTo((prev) => ({ t: targetScene.start, nonce: (prev?.nonce ?? 0) + 1 }));
    });
  }, [previewSeekNonce, previewSeekBeatId, spec.scenes]);

  const videoDigest = useMemo(
    () => (trainSheetOpen ? digestProjectForTraining(plan, spec) : undefined),
    [trainSheetOpen, plan, spec]
  );

  const voiceMode = fromPlanVoice(plan.needs.voice);
  const elevenConnected = isElevenMetaConnected(elevenMeta);
  const suggestionChips = useMemo(
    () =>
      buildEditSuggestionChips({
        plan,
        voiceMode,
        elevenConnected,
      }),
    [plan, voiceMode, elevenConnected]
  );

  const applyingChange = changeSheet !== null;
  const busy = redoing || exporting || voiceProcessingStage !== null || applyingChange;

  const applyingVoiceInChangeSheet =
    changeSheet?.phase === 'applying' &&
    changeSheet.steps[changeSheet.activeStepIndex]?.kind === 'update_voice';

  const shouldPausePreview =
    exporting ||
    voiceProcessingStage !== null ||
    moreMenuOpen ||
    activeSheet !== null ||
    voiceCardSheetOpen ||
    trainSheetOpen ||
    changeSheet !== null;

  const shouldSleep = shouldSleepPreview({
    aiVoiceBusy: voiceProcessingStage === 'generating' || applyingVoiceInChangeSheet,
    voiceReading:
      voiceProcessingStage === 'reading' || voiceProcessingStage === 'matching',
    voicePickerOpen: activeSheet === 'voice_settings' || voiceCardSheetOpen,
    exporting,
    userEnabled: previewSleepEnabled,
  });

  const disabledEditReason = useMemo(() => {
    if (exporting) return 'Waiting for video export to finish…';
    if (voiceProcessingStage !== null) return 'Voice update in progress…';
    if (redoing || applyingChange) return 'Applying edit…';
    return undefined;
  }, [exporting, voiceProcessingStage, redoing, applyingChange]);

  const safeSceneIdx = Math.min(selectedSceneIndex, Math.max(0, spec.scenes.length - 1));
  const selectedScene = spec.scenes[safeSceneIdx];
  const selectedBeat =
    plan.beats.find((b) => b.id === selectedScene?.beatId) ?? plan.beats[safeSceneIdx];
  const fallbackSet = useMemo(
    () => new Set(buildMeta?.fallbackBeatIds ?? []),
    [buildMeta?.fallbackBeatIds]
  );

  const menuItems = useMemo<PreviewMenuItem[]>(
    () =>
      previewMenuItems({
        busy,
        hasBuildMeta: Boolean(buildMeta),
        sceneCount: spec.scenes.length,
        activeModel,
        callsUsed: buildMeta?.callsUsed,
        fallbackCount: buildMeta?.fallbackBeatIds.length,
        hasVoice: Boolean(spec.audio.voice) && !voiceMissing,
        hasUndo: undoCount > 0,
        lastUndoLabel,
      }),
    [
      busy,
      buildMeta,
      spec.scenes.length,
      activeModel,
      spec.audio.voice,
      voiceMissing,
      undoCount,
      lastUndoLabel,
    ]
  );

  const menuItemById = useMemo(() => {
    const map = new Map<PreviewMenuItemId, PreviewMenuItem>();
    for (const item of menuItems) map.set(item.id, item);
    return map;
  }, [menuItems]);

  const handleSelectScene = (idx: number) => {
    const target = spec.scenes[idx];
    if (!target) return;
    setSelectedSceneIndex(idx);
    setSeekTo((prev) => ({ t: target.start, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const handleSubmitRedo = () => {
    if (!selectedBeat) return;
    const note = redoInstruction.trim();
    setActiveSheet(null);
    setRedoInstruction('');
    onOpenChangeSheetForRedo(selectedBeat.id, note);
  };

  const openMenuAction = (id: PreviewMenuItemId) => {
    setMoreMenuOpen(false);
    if (id === 'regenerate_all') {
      onOpenChangeSheetForRegenerateAll();
      return;
    }
    setActiveSheet(id);
  };

  const handleEditMyRequest = (requestText: string) => {
    onCloseChangeSheet();
    onAiEditInputChange(requestText);
    window.requestAnimationFrame(() => {
      aiEditInputRef.current?.focus();
    });
  };

  const undoItem = menuItemById.get('undo_last');
  const editItem = menuItemById.get('edit_plan')!;
  const redoItem = menuItemById.get('redo_scene')!;
  const voiceSettingsItem = menuItemById.get('voice_settings')!;
  const saveStyleItem = menuItemById.get('save_style')!;
  const reportItem = menuItemById.get('build_report')!;
  const newIdeaItem = menuItemById.get('new_idea')!;

  return (
    <div
      className={`space-y-4 ${
        voiceProcessingStage !== null || exporting ? 'jx-no-anchor' : ''
      }`}
    >
      {/* Top Preview bar: title + ⋯ More */}
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-display font-bold text-[var(--jx-text)] truncate">
            {plan.title}
          </h2>
          {redoing && (
            <p className="text-[11px] text-[var(--jx-accent)] font-medium">
              Updating scene…
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="More options"
          onClick={() => setMoreMenuOpen(true)}
          className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <MoreHorizontal className="w-4 h-4" />
          <span>More</span>
        </button>
      </div>

      {/* Clean video player */}
      <VideoPreviewPlayer
        spec={spec}
        registry={registry}
        quality="medium"
        seekTo={seekTo}
        voiceUrl={voiceMissing ? null : voiceUrl}
        voiceGain={spec.audio.voice?.gain ?? 1}
        voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
        forcePause={shouldPausePreview}
        sleep={shouldSleep}
        minimalControls={!advancedPreview}
      />

      {/* Calm banner when post-build automatic voice failed */}
      {postBuildVoice.stage === 'failed' && postBuildVoice.reason && (
        <section
          role="alert"
          className="rounded-[18px] bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs text-[var(--jx-text)] leading-relaxed">
              Voice wasn&apos;t added — {postBuildVoice.reason}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onRetryPostBuildVoice}
              className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Try again</span>
            </button>
            <button
              type="button"
              onClick={onDismissPostBuildVoice}
              className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
            >
              Continue without voice
            </button>
          </div>
        </section>
      )}

      {/* Ask AI to change anything bar */}
      <div data-slot="ai-edit-bar">
        <AiEditBar
          value={aiEditInput}
          chips={suggestionChips}
          disabled={busy}
          disabledReason={disabledEditReason}
          inputRef={aiEditInputRef}
          onChange={onAiEditInputChange}
          onSubmit={onAskAiEdit}
        />
      </div>

      {/* Simple Export (1080p / 720p) */}
      <ExportCard
        plan={plan}
        spec={spec}
        registry={registry}
        projectScopeId={projectScopeId}
        voiceMissing={voiceMissing}
        disabled={redoing || voiceProcessingStage !== null || applyingChange}
        advancedDetails={advancedPreview}
        onExportingChange={setExporting}
      />

      {/* ⋯ More Menu Sheet */}
      <BottomSheetFrame
        open={moreMenuOpen}
        title="More actions"
        subtitle="Tools and edits for this video"
        maxWidthClass="max-w-md"
        onClose={() => setMoreMenuOpen(false)}
        footer={
          <button
            type="button"
            onClick={() => setMoreMenuOpen(false)}
            className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
          >
            Close
          </button>
        }
      >
        <div className="space-y-2">
          {menuItems
            .filter((item) => item.visible)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!item.enabled}
                onClick={() => openMenuAction(item.id)}
                className="w-full min-h-[54px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors hover:border-[var(--jx-accent)]/40 disabled:opacity-45"
              >
                {renderMenuIcon(item.id)}
                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm font-semibold text-[var(--jx-text)] truncate">
                    {item.label}
                  </p>
                  <p className="text-[11px] text-[var(--jx-text-3)] truncate">
                    {item.subtitle}
                  </p>
                </div>
              </button>
            ))}
        </div>
      </BottomSheetFrame>

      {/* 0. Undo last change sheet */}
      {undoItem && (
        <BottomSheetFrame
          open={activeSheet === 'undo_last'}
          title={undoItem.label}
          subtitle={lastUndoLabel ? `Undo: ${lastUndoLabel}` : undefined}
          maxWidthClass="max-w-md"
          onClose={() => setActiveSheet(null)}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveSheet(null);
                  onUndoLastChange();
                }}
                className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
              >
                {undoItem.confirmLabel}
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                What I&apos;ll do
              </p>
              <p className="text-xs sm:text-sm text-[var(--jx-text)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 leading-relaxed">
                {undoItem.summary}
              </p>
            </div>
            <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
              Cost: {undoItem.costLine}
            </p>
          </div>
        </BottomSheetFrame>
      )}

      {/* 1. Edit plan sheet */}
      <BottomSheetFrame
        open={activeSheet === 'edit_plan'}
        title={editItem.label}
        maxWidthClass="max-w-md"
        onClose={() => setActiveSheet(null)}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSheet(null);
                onEditPlan();
              }}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
            >
              {editItem.confirmLabel}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              What I&apos;ll do
            </p>
            <p className="text-xs sm:text-sm text-[var(--jx-text)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 leading-relaxed">
              {editItem.summary}
            </p>
          </div>
          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
            Cost: {editItem.costLine}
          </p>
        </div>
      </BottomSheetFrame>

      {/* 2. Redo a scene picker sheet (hands off to ChangeSheet for confirmation & execution) */}
      <BottomSheetFrame
        open={activeSheet === 'redo_scene'}
        title={redoItem.label}
        subtitle={redoItem.summary}
        busy={redoing}
        maxWidthClass="max-w-md"
        onClose={() => setActiveSheet(null)}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={redoing || !selectedBeat}
              onClick={handleSubmitRedo}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold disabled:opacity-50"
            >
              Review change
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              Pick scene ({spec.scenes.length})
            </p>
            <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
              {spec.scenes.map((scene, idx) => {
                const beat = plan.beats.find((b) => b.id === scene.beatId) ?? plan.beats[idx];
                const active = idx === safeSceneIdx;
                const isFallback = Boolean(scene.beatId && fallbackSet.has(scene.beatId));
                return (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => handleSelectScene(idx)}
                    className={`w-full min-h-[44px] rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                      active
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-text)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0">
                        #{idx + 1}
                      </span>
                      <span className="text-xs font-semibold truncate">
                        {beat?.title ?? scene.id}
                      </span>
                      {isFallback && (
                        <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0">
                          simple
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0">
                      {scene.dur.toFixed(1)}s
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="jx-redo-instruction"
              className="block text-xs font-medium text-[var(--jx-text-2)]"
            >
              Optional note for the AI Director (max 300 chars)
            </label>
            <input
              id="jx-redo-instruction"
              type="text"
              maxLength={300}
              value={redoInstruction}
              onChange={(e) => setRedoInstruction(e.target.value)}
              placeholder="Closer camera, warmer glow, more orbiting shapes..."
              className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs sm:text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
            Cost: {redoItem.costLine}
          </p>
        </div>
      </BottomSheetFrame>

      {/* 4. Voice settings sheet (wraps existing VoiceCard cleanly) */}
      <BottomSheetFrame
        open={activeSheet === 'voice_settings'}
        title={voiceSettingsItem.label}
        subtitle={voiceSettingsItem.summary}
        maxWidthClass="max-w-md"
        onClose={() => {
          setVoiceCardSheetOpen(false);
          setActiveSheet(null);
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              setVoiceCardSheetOpen(false);
              setActiveSheet(null);
            }}
            className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
          >
            {voiceSettingsItem.confirmLabel}
          </button>
        }
      >
        <div className="space-y-3">
          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2">
            Cost: {voiceSettingsItem.costLine}
          </p>
          <VoiceCard
            plan={plan}
            spec={spec}
            fileName={buildMeta?.voiceFileName}
            voiceSource={buildMeta?.voiceSource}
            voiceModelId={buildMeta?.voiceModelId}
            voiceLanguage={buildMeta?.voiceLanguage}
            confidence={buildMeta?.voiceConfidence}
            peaks={voicePeaks}
            voiceMissing={voiceMissing}
            processingStage={voiceProcessingStage}
            error={voiceError}
            elevenMeta={elevenMeta}
            aiVoiceError={aiVoiceError}
            aiVoiceReused={aiVoiceReused}
            aiOverDurationSec={aiOverDurationSec}
            catalogRefreshing={catalogRefreshing}
            disabled={redoing || exporting || applyingChange}
            onAttachFile={onAttachVoice}
            onResync={onResyncVoice}
            onSyncChange={onVoiceSyncChange}
            onRemove={onRemoveVoice}
            onClearError={onClearVoiceError}
            onConnectElevenLabs={onConnectElevenLabs}
            onRefreshElevenCatalog={onRefreshElevenCatalog}
            onSelectVoiceForLanguage={onSelectVoiceForLanguage}
            onGenerateAiVoice={onGenerateAiVoice}
            onCancelAiVoice={onCancelAiVoice}
            onClearAiVoiceError={onClearAiVoiceError}
            onSheetOpenChange={setVoiceCardSheetOpen}
          />
        </div>
      </BottomSheetFrame>

      {/* 5. Save this style as a video type sheet */}
      <BottomSheetFrame
        open={activeSheet === 'save_style'}
        title={saveStyleItem.label}
        maxWidthClass="max-w-md"
        onClose={() => setActiveSheet(null)}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSheet(null);
                setTrainSheetOpen(true);
              }}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
            >
              {saveStyleItem.confirmLabel}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              What I&apos;ll do
            </p>
            <p className="text-xs sm:text-sm text-[var(--jx-text)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 leading-relaxed">
              {saveStyleItem.summary}
            </p>
          </div>
          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
            Cost: {saveStyleItem.costLine}
          </p>
        </div>
      </BottomSheetFrame>

      {/* 6. Build report sheet */}
      {buildMeta && (
        <BottomSheetFrame
          open={activeSheet === 'build_report'}
          title={reportItem.label}
          subtitle={reportItem.summary}
          maxWidthClass="max-w-md"
          onClose={() => setActiveSheet(null)}
          footer={
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)]"
            >
              {reportItem.confirmLabel}
            </button>
          }
        >
          <div className="space-y-3 text-xs text-[var(--jx-text-2)]">
            <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2">
              Cost: {reportItem.costLine}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
              <div className="rounded-lg bg-[var(--jx-surface-2)] p-2">
                <p className="text-[10px] font-sans uppercase text-[var(--jx-text-3)]">Calls</p>
                <p className="text-[var(--jx-text)]">
                  {buildMeta.callsUsed} / {buildMeta.maxCalls}
                </p>
              </div>
              <div className="rounded-lg bg-[var(--jx-surface-2)] p-2">
                <p className="text-[10px] font-sans uppercase text-[var(--jx-text-3)]">Fixes</p>
                <p className="text-[var(--jx-text)]">{buildMeta.fixed.length}</p>
              </div>
              <div className="rounded-lg bg-[var(--jx-surface-2)] p-2">
                <p className="text-[10px] font-sans uppercase text-[var(--jx-text-3)]">Lint</p>
                <p className="text-[var(--jx-text)]">{buildMeta.lintWarnings.length}</p>
              </div>
              <div className="rounded-lg bg-[var(--jx-surface-2)] p-2">
                <p className="text-[10px] font-sans uppercase text-[var(--jx-text-3)]">Simple</p>
                <p className="text-[var(--jx-text)]">{buildMeta.fallbackBeatIds.length}</p>
              </div>
            </div>

            {buildMeta.model && (
              <p className="text-[11px] font-mono text-[var(--jx-text-3)]">
                Model: {buildMeta.model} · Prompt v{buildMeta.promptVersion}
              </p>
            )}

            {buildMeta.fallbackBeatIds.length > 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Fallback simple scene used for: {buildMeta.fallbackBeatIds.join(', ')}
              </p>
            )}

            {buildMeta.lintWarnings.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  Framing notes
                </p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {buildMeta.lintWarnings.slice(0, 8).map((w, i) => (
                    <li key={`${w.code}-${w.nodeId ?? i}`}>
                      [{w.code}] {w.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {buildMeta.fixed.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  Auto-fixes
                </p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {buildMeta.fixed.slice(0, 8).map((f, i) => (
                    <li key={`${f}-${i}`}>{f}</li>
                  ))}
                </ul>
              </div>
            )}

            {buildMeta.warnings.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  Warnings
                </p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {buildMeta.warnings.slice(0, 8).map((w, i) => (
                    <li key={`${w}-${i}`}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </BottomSheetFrame>
      )}

      {/* 7. New idea sheet */}
      <BottomSheetFrame
        open={activeSheet === 'new_idea'}
        title={newIdeaItem.label}
        maxWidthClass="max-w-md"
        onClose={() => setActiveSheet(null)}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSheet(null);
                onNewIdea();
              }}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
            >
              {newIdeaItem.confirmLabel}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              What I&apos;ll do
            </p>
            <p className="text-xs sm:text-sm text-[var(--jx-text)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 leading-relaxed">
              {newIdeaItem.summary}
            </p>
          </div>
          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
            Cost: {newIdeaItem.costLine}
          </p>
        </div>
      </BottomSheetFrame>

      {/* Unified ChangeSheet for AI edit bar, Redo a scene, and Regenerate all */}
      <ChangeSheet
        state={changeSheet}
        onClose={onCloseChangeSheet}
        onCancelActive={onCancelChangeSheet}
        onEditRequest={handleEditMyRequest}
        onClarifyAnswer={onClarifyAnswer}
        onApply={onApplyChangeSheet}
        onRetry={onRetryChangeSheet}
        onOpenModelPicker={onOpenModelPicker}
        onSwitchModel={onSwitchModel}
      />

      {/* Train pack sheet (opened from Save this style confirmation) */}
      <TrainPackSheet
        open={trainSheetOpen}
        prefillDigest={videoDigest}
        prefillTitle={plan.title}
        onClose={() => setTrainSheetOpen(false)}
      />
    </div>
  );
}
