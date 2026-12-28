'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import dynamic from 'next/dynamic';
import { Film, X } from 'lucide-react';
import type { FrameState, ModuleRegistry, VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  changeKindLabel,
  type ChangeLogEntry,
  type EditSuggestionChip,
  type FixContext,
  type SeekBarMarker,
} from '@/lib/edit';
import type { ExportTier } from '@/lib/export';
import { AiEditBar } from '@/components/new/AiEditBar';
import { FixMistakePanel, type ActivePick } from '@/components/new/FixMistakePanel';
import { EditorTimeline, type EditorTimelineHandle } from './EditorTimeline';
import { EditorToolbar } from './EditorToolbar';
import { EditorTopBar } from './EditorTopBar';

const VideoPreviewPlayer = dynamic(
  () => import('@/components/engine/VideoPreviewPlayer').then((m) => m.VideoPreviewPlayer),
  {
    ssr: false,
    loading: () => (
      <div className="w-full flex justify-center">
        <div
          className="w-full aspect-[9/16] rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]"
          style={{
            maxHeight: 'min(42dvh, 360px)',
            maxWidth: 'calc(min(42dvh, 360px) * 9 / 16)',
          }}
        >
          <Film className="w-5 h-5 text-[var(--jx-accent)]" />
          <span>Loading editor preview…</span>
        </div>
      </div>
    ),
  }
);

interface EditorScreenProps {
  plan: VideoPlan;
  spec: VideoSpec;
  registry: ModuleRegistry;
  changeLog?: ChangeLogEntry[];
  voiceUrl: string | null;
  voicePeaks: Float32Array | null;
  voiceMissing: boolean;
  durationSec: number;
  initialTimeSec: number;
  seekTo?: { t: number; nonce: number };
  forcePause: boolean;
  sleep: boolean;
  minimalControls: boolean;
  markers: readonly SeekBarMarker[];
  showVoiceChangedChip: boolean;
  undoCount: number;
  lastUndoLabel?: string;
  exportQuality: ExportTier;
  busy: boolean;
  disabledEditReason?: string;
  fixMode: boolean;
  activePick: ActivePick | null;
  activeSceneIndex: number;
  nearbyCaption?: string;
  currentTimeSec: number;
  aiEditInput: string;
  aiEditInputRef?: RefObject<HTMLInputElement | null>;
  suggestionChips: EditSuggestionChip[];
  onClose: (latestTimeSec: number) => void;
  onUndo: () => void;
  onOpenExport: () => void;
  onOpenCaptions: () => void;
  onOpenVoice: () => void;
  onEnterFix: () => void;
  onExitFix: () => void;
  onPick: VideoPickHandler;
  onClearPick: () => void;
  onSendFixMistake: (ctx: FixContext) => void;
  onSeekTime: (t: number) => void;
  onTimeChange: (t: number) => void;
  onMarkerClick: (marker: SeekBarMarker) => void;
  onOpenReport: () => void;
  onAiEditInputChange: (val: string) => void;
  onAskAiEdit: (text: string) => void;
}

type VideoPickHandler = NonNullable<
  Parameters<typeof import('@/components/engine/VideoPreviewPlayer').VideoPreviewPlayer>[0]['onPick']
>;

export function EditorScreen({
  plan,
  spec,
  registry,
  changeLog,
  voiceUrl,
  voicePeaks,
  voiceMissing,
  durationSec,
  initialTimeSec,
  seekTo,
  forcePause,
  sleep,
  minimalControls,
  markers,
  showVoiceChangedChip,
  undoCount,
  lastUndoLabel,
  exportQuality,
  busy,
  disabledEditReason,
  fixMode,
  activePick,
  activeSceneIndex,
  nearbyCaption,
  currentTimeSec,
  aiEditInput,
  aiEditInputRef,
  suggestionChips,
  onClose,
  onUndo,
  onOpenExport,
  onOpenCaptions,
  onOpenVoice,
  onEnterFix,
  onExitFix,
  onPick,
  onClearPick,
  onSendFixMistake,
  onSeekTime,
  onTimeChange,
  onMarkerClick,
  onOpenReport,
  onAiEditInputChange,
  onAskAiEdit,
}: EditorScreenProps) {
  const timelineRef = useRef<EditorTimelineHandle | null>(null);
  const liveTimeRef = useRef<number>(initialTimeSec);
  const [selectedSceneIndex, setSelectedSceneIndex] = useState(activeSceneIndex);
  const [activeMarker, setActiveMarker] = useState<SeekBarMarker | null>(null);

  // Sync body scroll lock while full-screen editor overlay is mounted
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const handleFrame = useCallback((frame: FrameState) => {
    const t = frame.t;
    liveTimeRef.current = t;
    timelineRef.current?.updatePlayhead(t);
  }, []);

  const handlePlayerTimeChange = useCallback(
    (t: number) => {
      liveTimeRef.current = t;
      timelineRef.current?.updatePlayhead(t);
      onTimeChange(t);
    },
    [onTimeChange]
  );

  const handleTimelineSeek = useCallback(
    (t: number) => {
      liveTimeRef.current = t;
      onSeekTime(t);
      onTimeChange(t);
    },
    [onSeekTime, onTimeChange]
  );

  const handleSelectScene = useCallback(
    (idx: number, startSec: number) => {
      setSelectedSceneIndex(idx);
      liveTimeRef.current = startSec;
      onSeekTime(startSec);
      onTimeChange(startSec);
    },
    [onSeekTime, onTimeChange]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Video editor"
      className="fixed inset-0 z-40 bg-[var(--jx-page)] flex flex-col overflow-hidden"
    >
      <EditorTopBar
        title={plan.title}
        undoCount={undoCount}
        lastUndoLabel={lastUndoLabel}
        exportQuality={exportQuality}
        busy={busy}
        onClose={() => onClose(liveTimeRef.current)}
        onUndo={onUndo}
        onOpenExport={onOpenExport}
      />

      {/* Centered 9:16 canvas with existing VideoPreviewPlayer controls & sleep rules */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 flex flex-col items-center justify-center">
        <div className="w-full max-w-[340px]">
          <VideoPreviewPlayer
            spec={spec}
            registry={registry}
            quality="medium"
            seekTo={seekTo}
            voiceUrl={voiceMissing ? null : voiceUrl}
            voiceGain={spec.audio.voice?.gain ?? 1}
            voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
            forcePause={forcePause}
            sleep={sleep}
            minimalControls={minimalControls}
            fixMode={fixMode}
            pickMarker={activePick}
            onPick={onPick}
            markers={markers}
            showVoiceChangedChip={showVoiceChangedChip}
            onMarkerClick={(m) => {
              setActiveMarker(m);
              onMarkerClick(m);
            }}
            onFrame={handleFrame}
            onTimeChange={handlePlayerTimeChange}
          />
        </div>

        {activeMarker && (
          <div className="mt-2 w-full max-w-md rounded-xl bg-[var(--jx-surface)] border border-rose-500/30 px-3 py-2 flex items-start justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="font-semibold text-[var(--jx-text)] truncate">
                {activeMarker.entry.title}{' '}
                <span className="text-[10px] font-medium text-rose-500">
                  {changeKindLabel(activeMarker.entry.kind)}
                </span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveMarker(null);
                  onOpenReport();
                }}
                className="text-[11px] font-semibold text-[var(--jx-accent)] pt-0.5"
              >
                Show in report
              </button>
            </div>
            <button
              type="button"
              onClick={() => setActiveMarker(null)}
              aria-label="Dismiss edit mark"
              className="p-1 text-[var(--jx-text-3)] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 3-track timeline with amber playhead & red edit marks */}
      <EditorTimeline
        ref={timelineRef}
        spec={spec}
        plan={plan}
        changeLog={changeLog}
        voicePeaks={voicePeaks}
        voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
        durationSec={durationSec}
        selectedSceneIndex={selectedSceneIndex}
        initialTimeSec={initialTimeSec}
        onSeek={handleTimelineSeek}
        onSelectScene={handleSelectScene}
        onMarkerClick={(mark) => {
          const found = markers.find((m) => m.id === mark.id);
          if (found) {
            setActiveMarker(found);
            onMarkerClick(found);
          }
        }}
      />

      {/* Bottom slot: Fix mode panel OR temporary AI Edit bar + 3-tool toolbar */}
      {fixMode ? (
        <div
          className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-3 pt-2"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          <FixMistakePanel
            sceneIndex={activeSceneIndex}
            timeSec={currentTimeSec}
            nearbyCaption={nearbyCaption}
            pick={activePick}
            disabled={busy}
            onClearPick={onClearPick}
            onClose={onExitFix}
            onSend={onSendFixMistake}
          />
        </div>
      ) : (
        <>
          <div
            data-slot="ai-edit-bar"
            className="shrink-0 bg-[var(--jx-page)] px-2.5 py-2 border-t border-[var(--jx-border)]"
          >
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
          <EditorToolbar
            disabled={busy}
            fixActive={fixMode}
            onOpenCaptions={onOpenCaptions}
            onOpenVoice={onOpenVoice}
            onOpenFix={onEnterFix}
          />
        </>
      )}
    </div>
  );
}
