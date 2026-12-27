'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Film,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { createRegistry, registerCoreModules, type VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type { StoredBuildMeta } from '@/lib/newProject/projectVideo';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { TrainPackSheet } from '@/components/settings/packs/TrainPackSheet';
import { digestProjectForTraining } from '@/lib/packs/train/digest';
import type {
  ElevenLabsConnectionMeta,
  SavedVoicePref,
} from '@/lib/connections/useConnectionsStore';
import { shouldSleepPreview } from '@/lib/gfx/previewSleep';
import { readPreviewSleepEnabled } from '@/lib/gfx/previewSleepPref';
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
  lastSyncNote: string | null;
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
  onRedoScene: (beatId: string, instruction: string) => void;
  onEditPlan: () => void;
  onRegenerateAll: () => void;
  onNewIdea: () => void;
  projectScopeId?: string;
}

export function PreviewStep({
  plan,
  spec,
  buildMeta,
  activeModel,
  redoing,
  lastSyncNote,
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
  onRedoScene,
  onEditPlan,
  onRegenerateAll,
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
  const [reportOpen, setReportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [redoSheetOpen, setRedoSheetOpen] = useState(false);
  const [redoInstruction, setRedoInstruction] = useState('');
  const [editWarnOpen, setEditWarnOpen] = useState(false);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [voiceCardSheetOpen, setVoiceCardSheetOpen] = useState(false);
  const [trainSheetOpen, setTrainSheetOpen] = useState(false);
  const [previewSleepEnabled, setPreviewSleepEnabled] = useState<boolean>(() =>
    readPreviewSleepEnabled()
  );

  useEffect(() => {
    const syncPref = () => setPreviewSleepEnabled(readPreviewSleepEnabled());
    window.addEventListener('jexra:previewsleep', syncPref);
    return () => window.removeEventListener('jexra:previewsleep', syncPref);
  }, []);

  const videoDigest = useMemo(
    () => (trainSheetOpen ? digestProjectForTraining(plan, spec) : undefined),
    [trainSheetOpen, plan, spec]
  );
  const busy = redoing || exporting;
  const shouldPausePreview =
    exporting ||
    voiceProcessingStage !== null ||
    redoSheetOpen ||
    editWarnOpen ||
    regenConfirmOpen ||
    voiceCardSheetOpen ||
    trainSheetOpen;
  const shouldSleep = shouldSleepPreview({
    aiVoiceBusy: voiceProcessingStage === 'generating',
    voiceReading:
      voiceProcessingStage === 'reading' || voiceProcessingStage === 'matching',
    voicePickerOpen: voiceCardSheetOpen,
    exporting,
    userEnabled: previewSleepEnabled,
  });

  const safeSceneIdx = Math.min(selectedSceneIndex, Math.max(0, spec.scenes.length - 1));
  const selectedScene = spec.scenes[safeSceneIdx];
  const selectedBeat =
    plan.beats.find((b) => b.id === selectedScene?.beatId) ?? plan.beats[safeSceneIdx];
  const fallbackSet = useMemo(
    () => new Set(buildMeta?.fallbackBeatIds ?? []),
    [buildMeta?.fallbackBeatIds]
  );

  const minCalls = Math.max(1, Math.ceil(plan.beats.length / 3));
  const maxCalls = plan.beats.length * 2 + 2;

  const handleSelectScene = (idx: number) => {
    const target = spec.scenes[idx];
    if (!target) return;
    setSelectedSceneIndex(idx);
    setSeekTo((prev) => ({ t: target.start, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  const handleSubmitRedo = () => {
    if (!selectedBeat) return;
    setRedoSheetOpen(false);
    onRedoScene(selectedBeat.id, redoInstruction.trim());
    setRedoInstruction('');
  };

  return (
    <div
      className={`space-y-4 ${
        voiceProcessingStage !== null || exporting ? 'jx-no-anchor' : ''
      }`}
    >
      {/* Player */}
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
      />

      {/* Caption timing notice (hidden once voice is attached) */}
      {(!spec.audio.voice || lastSyncNote) && (
        <p className="text-center text-[11px] text-[var(--jx-text-3)] px-2">
          {!spec.audio.voice ? 'Caption timing is estimated until a voice is added.' : ''}
          {!spec.audio.voice && lastSyncNote ? ' · ' : ''}
          {lastSyncNote ?? ''}
        </p>
      )}

      {/* Voice upload, AI voice & sync card */}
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
        disabled={busy}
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

      {/* In-browser MP4 Export card */}
      <ExportCard
        plan={plan}
        spec={spec}
        registry={registry}
        projectScopeId={projectScopeId}
        voiceMissing={voiceMissing}
        disabled={redoing || voiceProcessingStage !== null}
        onExportingChange={setExporting}
      />

      {/* Scene jump strip */}
      <section aria-label="Scenes" className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Scenes ({spec.scenes.length})
          </h2>
          <span className="text-[11px] font-mono text-[var(--jx-text-3)]">
            {spec.meta.durationSec.toFixed(1)}s · 9:16
          </span>
        </div>
        <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
          {spec.scenes.map((scene, idx) => {
            const beat = plan.beats.find((b) => b.id === scene.beatId) ?? plan.beats[idx];
            const active = idx === safeSceneIdx;
            const isFallback = Boolean(scene.beatId && fallbackSet.has(scene.beatId));
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => handleSelectScene(idx)}
                className={`min-h-[48px] min-w-[128px] max-w-[164px] shrink-0 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-text)]'
                    : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono">
                  <span className={active ? 'text-[var(--jx-accent)] font-semibold' : 'text-[var(--jx-text-3)]'}>
                    #{idx + 1}
                  </span>
                  <span className="text-[var(--jx-text-3)]">{scene.dur.toFixed(1)}s</span>
                </div>
                <p className="text-xs font-semibold truncate mt-0.5 text-[var(--jx-text)]">
                  {beat?.title ?? scene.id}
                </p>
                {isFallback && (
                  <p className="text-[10px] font-medium text-amber-600 dark:text-amber-400 mt-0.5 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>simple scene</span>
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Primary scene & project actions */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy || !selectedBeat}
            onClick={() => setRedoSheetOpen(true)}
            className="min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            <span>{redoing ? 'Redoing scene…' : `Redo scene ${safeSceneIdx + 1}`}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => setRegenConfirmOpen(true)}
            className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Regenerate all</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditWarnOpen(true)}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Edit plan</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onNewIdea}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New idea</span>
          </button>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => setTrainSheetOpen(true)}
          className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <Layers className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
          <span>Save this style as a video type</span>
        </button>
      </section>

      {/* Collapsible Build Report */}
      {buildMeta && (
        <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
          <button
            type="button"
            aria-expanded={reportOpen}
            onClick={() => setReportOpen((v) => !v)}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left text-xs font-semibold text-[var(--jx-text)]"
          >
            <span>
              Build report ({buildMeta.callsUsed} call{buildMeta.callsUsed === 1 ? '' : 's'}
              {buildMeta.fallbackBeatIds.length > 0
                ? ` · ${buildMeta.fallbackBeatIds.length} simple`
                : ''}
              )
            </span>
            {reportOpen ? (
              <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
            )}
          </button>

          {reportOpen && (
            <div className="px-4 pb-4 pt-1 border-t border-[var(--jx-border)] space-y-3 text-xs text-[var(--jx-text-2)]">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                <div className="rounded-lg bg-[var(--jx-surface-2)] p-2">
                  <p className="text-[10px] font-sans uppercase text-[var(--jx-text-3)]">Calls</p>
                  <p className="text-[var(--jx-text)]">{buildMeta.callsUsed} / {buildMeta.maxCalls}</p>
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
          )}
        </section>
      )}

      {/* Redo Scene Bottom Sheet */}
      <BottomSheetFrame
        open={redoSheetOpen}
        title={`Redo scene ${safeSceneIdx + 1}`}
        subtitle={selectedBeat?.title}
        busy={redoing}
        maxWidthClass="max-w-md"
        onClose={() => setRedoSheetOpen(false)}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setRedoSheetOpen(false)}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSubmitRedo}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold"
            >
              Redo (1–2 calls)
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <label htmlFor="jx-redo-instruction" className="block text-xs font-medium text-[var(--jx-text-2)]">
            Optional note for the AI Director (max 300 chars)
          </label>
          <input
            id="jx-redo-instruction"
            type="text"
            maxLength={300}
            value={redoInstruction}
            onChange={(e) => setRedoInstruction(e.target.value)}
            placeholder="Closer camera, warmer glow, more orbiting shapes..."
            className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          <p className="text-[11px] text-[var(--jx-text-3)]">
            Only this scene is replaced. Other scenes stay unchanged.
          </p>
        </div>
      </BottomSheetFrame>

      {/* Edit plan warning */}
      <ConfirmBottomSheet
        open={editWarnOpen}
        title="Edit the plan?"
        description="Changing the plan won't delete your preview right now, but rebuilding the video with your updated plan will use AI calls again."
        confirmLabel="Go to plan"
        onCancel={() => setEditWarnOpen(false)}
        onConfirm={() => {
          setEditWarnOpen(false);
          onEditPlan();
        }}
      />

      {/* Regenerate all confirm */}
      <ConfirmBottomSheet
        open={regenConfirmOpen}
        title="Regenerate entire video?"
        description={`This replaces all ${spec.scenes.length} scenes using an estimated ${minCalls}–${maxCalls} AI calls${activeModel ? ` on ${activeModel}` : ''}.`}
        confirmLabel="Regenerate all"
        destructive
        onCancel={() => setRegenConfirmOpen(false)}
        onConfirm={() => {
          setRegenConfirmOpen(false);
          onRegenerateAll();
        }}
      />

      <TrainPackSheet
        open={trainSheetOpen}
        prefillDigest={videoDigest}
        prefillTitle={plan.title}
        onClose={() => setTrainSheetOpen(false)}
      />
    </div>
  );
}
