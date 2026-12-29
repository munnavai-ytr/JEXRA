'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Film, Pause, Play, Redo2, Sparkles, Undo2, X } from 'lucide-react';
import type { FrameState, ModuleRegistry, VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  changeKindLabel,
  type ChangeLogEntry,
  type ChatItem,
  type EditSuggestionChip,
  type NormalizedRect,
  type RegionHit,
  type RegionSelection,
  type SeekBarMarker,
} from '@/lib/edit';
import type { ExportTier } from '@/lib/export';
import { formatTime } from '@/lib/editor/timeline';
import type { ChangeSheetState } from '@/components/new/ChangeSheet';
import { AiEditPanel } from './AiEditPanel';
import { EditorTimeline, type EditorTimelineHandle } from './EditorTimeline';
import { EditorToolbar } from './EditorToolbar';
import { EditorTopBar } from './EditorTopBar';
import { SelectionBox } from './SelectionBox';
import { useTimelineThumbnails } from './useTimelineThumbnails';

const VideoPreviewPlayer = dynamic(
  () => import('@/components/engine/VideoPreviewPlayer').then((m) => m.VideoPreviewPlayer),
  {
    ssr: false,
    loading: () => (
      <div
        className="aspect-[9/16] rounded-xl jx-skeleton flex flex-col items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]"
        style={{
          height: '100%',
          maxHeight: '100%',
          maxWidth: '100%',
          width: 'auto',
        }}
      >
        <Film className="w-5 h-5 text-[var(--jx-text-2)]" />
        <span>Loading preview…</span>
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
  redoCount: number;
  canRedo: boolean;
  lastRedoLabel?: string;
  historyBusy?: boolean;
  exportQuality: ExportTier;
  busy: boolean;
  disabledEditReason?: string;
  fixMode: boolean;
  selection: RegionSelection | null;
  activeSceneIndex: number;
  aiEditInput: string;
  suggestionChips: EditSuggestionChip[];
  openAiSheetNonce?: number;
  aiPanelOpen: boolean;
  chatItems: readonly ChatItem[];
  activeChatState: ChangeSheetState | null;
  isAdmin: boolean;
  activeToolSheet?: 'voice' | 'captions' | null;
  anySheetOpen?: boolean;
  aiPending?: boolean;
  onAiPanelOpenChange: (open: boolean) => void;
  onClose: (latestTimeSec: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenExport: () => void;
  onOpenCaptions: () => void;
  onOpenVoice: () => void;
  onEnterFix: () => void;
  onExitFix: () => void;
  onPick: VideoPickHandler;
  onPickRegion: (result: { rect: NormalizedRect; hits: RegionHit[] }) => void;
  onAdjustSelection: (rect: NormalizedRect, hits: RegionHit[]) => void;
  onClearSelection: () => void;
  onSelectAgain: () => void;
  onSeekTime: (t: number) => void;
  onTimeChange: (t: number) => void;
  onMarkerClick: (marker: SeekBarMarker) => void;
  onOpenReport: () => void;
  onAiEditInputChange: (val: string) => void;
  onAskAiEdit: (text: string) => void;
  onClarifyAnswer: (answer: string) => void;
  onApplyProposal: () => void;
  onCancelActive: () => void;
  onCloseChangeSheet: () => void;
  onRetryChangeSheet: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
  onClearChat: () => void;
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
  redoCount,
  canRedo,
  lastRedoLabel,
  historyBusy = false,
  exportQuality,
  busy,
  disabledEditReason,
  fixMode,
  selection,
  activeSceneIndex,
  aiEditInput,
  suggestionChips,
  openAiSheetNonce,
  aiPanelOpen,
  chatItems,
  activeChatState,
  isAdmin,
  activeToolSheet = null,
  anySheetOpen = false,
  aiPending = false,
  onAiPanelOpenChange,
  onClose,
  onUndo,
  onRedo,
  onOpenExport,
  onOpenCaptions,
  onOpenVoice,
  onEnterFix,
  onExitFix,
  onPick,
  onPickRegion,
  onAdjustSelection,
  onClearSelection,
  onSelectAgain,
  onSeekTime,
  onTimeChange,
  onMarkerClick,
  onOpenReport,
  onAiEditInputChange,
  onAskAiEdit,
  onClarifyAnswer,
  onApplyProposal,
  onCancelActive,
  onCloseChangeSheet,
  onRetryChangeSheet,
  onOpenModelPicker,
  onSwitchModel,
  onClearChat,
}: EditorScreenProps) {
  const timelineRef = useRef<EditorTimelineHandle | null>(null);
  const regionSamplerRef = useRef<((rect: NormalizedRect) => RegionHit[]) | null>(null);
  const registerRegionSampler = useCallback(
    (fn: ((rect: NormalizedRect) => RegionHit[]) | null) => {
      regionSamplerRef.current = fn;
    },
    []
  );
  const handleAdjustSelectionCommit = useCallback(
    (rect: NormalizedRect) => {
      if (busy) return;
      const hits = regionSamplerRef.current?.(rect) ?? [];
      onAdjustSelection(rect, hits);
    },
    [busy, onAdjustSelection]
  );
  const currentTimeSpanRef = useRef<HTMLSpanElement | null>(null);
  const liveTimeRef = useRef<number>(initialTimeSec);
  const playingRef = useRef<boolean>(false);
  const frameCaptureRef = useRef<((t: number) => Promise<string | null>) | null>(null);
  const pushedPanelHistoryRef = useRef<boolean>(false);
  const aiPanelOpenRef = useRef<boolean>(aiPanelOpen);

  const [selectedSceneIndex, setSelectedSceneIndex] = useState(activeSceneIndex);
  const [activeMarker, setActiveMarker] = useState<SeekBarMarker | null>(null);
  const [playing, setPlaying] = useState<boolean>(false);
  const [playToggleNonce, setPlayToggleNonce] = useState<number>(0);
  const [timelineForcePause, setTimelineForcePause] = useState<boolean>(false);
  const [timelineInteracting, setTimelineInteracting] = useState<boolean>(false);

  const safeDur = durationSec > 0 ? durationSec : 0;

  useEffect(() => {
    aiPanelOpenRef.current = aiPanelOpen;
  }, [aiPanelOpen]);

  const openAiPanel = useCallback(() => {
    if (!aiPanelOpenRef.current && typeof window !== 'undefined' && !pushedPanelHistoryRef.current) {
      try {
        window.history.pushState({ jxAiPanel: true }, '');
        pushedPanelHistoryRef.current = true;
      } catch {
        // Ignore restricted history APIs
      }
    }
    onAiPanelOpenChange(true);
  }, [onAiPanelOpenChange]);

  const closeAiPanel = useCallback(() => {
    if (typeof window !== 'undefined' && pushedPanelHistoryRef.current) {
      pushedPanelHistoryRef.current = false;
      window.history.back();
    }
    onAiPanelOpenChange(false);
  }, [onAiPanelOpenChange]);

  useEffect(() => {
    const onPopState = () => {
      if (aiPanelOpenRef.current) {
        pushedPanelHistoryRef.current = false;
        onAiPanelOpenChange(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [onAiPanelOpenChange]);

  const { thumbs, enabled: thumbsEnabled, progressState: thumbProgress } =
    useTimelineThumbnails({
      spec,
      active: true,
      sleep,
      playing,
      busy:
        busy ||
        fixMode ||
        aiPanelOpen ||
        activeToolSheet !== null ||
        anySheetOpen,
      interacting: timelineInteracting,
      captureFrameRef: frameCaptureRef,
      restoreTimeRef: liveTimeRef,
      onRestoreTime: onSeekTime,
    });

  const lastAiNonceRef = useRef<number | undefined>(openAiSheetNonce);
  useEffect(() => {
    if (openAiSheetNonce === undefined) return;
    if (lastAiNonceRef.current === openAiSheetNonce) return;
    lastAiNonceRef.current = openAiSheetNonce;
    Promise.resolve().then(() => {
      openAiPanel();
    });
  }, [openAiSheetNonce, openAiPanel]);

  // Lock body scroll while the full-screen editor overlay is mounted
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const updateClockDom = useCallback((t: number) => {
    if (currentTimeSpanRef.current) {
      currentTimeSpanRef.current.textContent = formatTime(t);
    }
  }, []);

  const handlePlayingChange = useCallback((nextPlaying: boolean) => {
    playingRef.current = nextPlaying;
    setPlaying(nextPlaying);
    if (nextPlaying) {
      setTimelineForcePause(false);
    }
  }, []);

  const handleFrame = useCallback(
    (frame: FrameState) => {
      const t = frame.t;
      liveTimeRef.current = t;
      updateClockDom(t);
      timelineRef.current?.updatePlayhead(t);
    },
    [updateClockDom]
  );

  const handlePlayerTimeChange = useCallback(
    (t: number) => {
      liveTimeRef.current = t;
      updateClockDom(t);
      timelineRef.current?.updatePlayhead(t);
      onTimeChange(t);
    },
    [updateClockDom, onTimeChange]
  );

  const handleTimelinePauseRequest = useCallback(() => {
    if (!playingRef.current) return;
    playingRef.current = false;
    setTimelineForcePause(true);
    setPlaying(false);
  }, []);

  const handleTimelineSeek = useCallback(
    (t: number) => {
      liveTimeRef.current = t;
      updateClockDom(t);
      onSeekTime(t);
      onTimeChange(t);
    },
    [updateClockDom, onSeekTime, onTimeChange]
  );

  const triggerTogglePlay = useCallback(() => {
    if (forcePause || sleep) return;
    setTimelineForcePause(false);
    setPlayToggleNonce((n) => n + 1);
  }, [forcePause, sleep]);

  const effectiveForcePause = forcePause || timelineForcePause;

  // Release temporary scrub pause right after it pauses the player so Play works immediately
  useEffect(() => {
    if (!timelineForcePause) return;
    const id = window.setTimeout(() => setTimelineForcePause(false), 0);
    return () => window.clearTimeout(id);
  }, [timelineForcePause]);

  const handleCloseEditor = useCallback(() => {
    if (typeof window !== 'undefined' && pushedPanelHistoryRef.current) {
      pushedPanelHistoryRef.current = false;
      window.history.back();
    }
    onClose(liveTimeRef.current);
  }, [onClose]);

  const showAiPendingDot = !aiPanelOpen && aiPending;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Video editor"
      className="fixed inset-0 z-40 h-[100dvh] bg-[var(--jx-page)] flex flex-col overflow-hidden"
    >
      {/* 1. Top bar — 52px */}
      <EditorTopBar
        title={plan.title}
        exportQuality={exportQuality}
        onClose={handleCloseEditor}
        onOpenExport={onOpenExport}
      />

      {/* 2. Canvas — flex:1, black bg, full 9:16 video never cropped */}
      <div
        onClick={() => {
          if (!fixMode) triggerTogglePlay();
        }}
        className={`relative flex-1 min-h-0 min-w-0 bg-black flex items-center justify-center p-2 overflow-hidden ${
          fixMode ? '' : 'cursor-pointer'
        }`}
      >
        <div
          className="w-full h-full min-h-0 min-w-0 flex items-center justify-center"
          onClick={(e) => {
            if (fixMode) e.stopPropagation();
          }}
        >
          <VideoPreviewPlayer
            spec={spec}
            registry={registry}
            quality="medium"
            seekTo={seekTo}
            voiceUrl={voiceMissing ? null : voiceUrl}
            voiceGain={spec.audio.voice?.gain ?? 1}
            voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
            forcePause={effectiveForcePause}
            sleep={sleep}
            minimalControls={minimalControls}
            hideControls
            fillParent
            playToggleNonce={playToggleNonce}
            onPlayingChange={handlePlayingChange}
            frameCaptureRef={frameCaptureRef}
            fixMode={fixMode}
            selectionRect={null}
            registerRegionSampler={registerRegionSampler}
            stageOverlay={
              selection && !fixMode ? (
                <SelectionBox
                  rect={selection.rect}
                  disabled={busy}
                  onCommit={handleAdjustSelectionCommit}
                  onClear={onClearSelection}
                />
              ) : null
            }
            onPick={onPick}
            onPickRegion={onPickRegion}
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

        {/* Opaque overlay hiding background jumps while timeline thumbnails capture */}
        {thumbProgress.capturing && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 bg-black flex flex-col items-center justify-center p-4 z-10"
          >
            <div className="w-44 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2.5 space-y-2 text-center">
              <p className="text-xs font-medium text-[var(--jx-text)]">
                Preparing timeline…
              </p>
              <div className="h-1 w-full rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
                <div
                  className="h-full bg-[var(--jx-accent)]"
                  style={{ width: `${Math.round(thumbProgress.progress * 100)}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Floating edit-mark toast over canvas bottom (does not shift layout) */}
        {activeMarker && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="jx-toast-in absolute left-3 right-16 bottom-3 max-w-sm rounded-xl bg-[var(--jx-surface)] border border-rose-500/40 px-3 py-2 flex items-start justify-between gap-2 text-xs z-10"
          >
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

        {/* Quiet 40px AI sparkle button (amber dot only when closed AND a request is pending) */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (aiPanelOpen) {
              closeAiPanel();
            } else {
              openAiPanel();
            }
          }}
          aria-label={aiPanelOpen ? 'Close AI Edit' : 'Open AI Edit'}
          aria-expanded={aiPanelOpen}
          className="absolute right-3 bottom-3 w-10 h-10 rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/45 hover:border-[var(--jx-accent)]/70 text-[var(--jx-text)] flex items-center justify-center jx-press z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] before:content-[''] before:absolute before:-inset-0.5"
        >
          <Sparkles className="w-4 h-4" />
          {showAiPendingDot && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--jx-accent)]"
            />
          )}
        </button>
      </div>

      {/* 3. Control row — 48px (tabular time left, filled white Play/Pause center, unboxed Undo/Redo right) */}
      <div className="shrink-0 h-12 bg-[var(--jx-surface)] px-3 flex items-center justify-between gap-2">
        <div className="flex-1 basis-0 min-w-0 text-[13px] font-mono tabular-nums whitespace-nowrap">
          <span ref={currentTimeSpanRef} className="text-[var(--jx-text)] font-medium">
            {formatTime(initialTimeSec)}
          </span>
          <span className="text-[var(--jx-text-2)]"> / {formatTime(safeDur)}</span>
        </div>

        <button
          type="button"
          onClick={triggerTogglePlay}
          disabled={sleep || forcePause}
          aria-label={playing ? 'Pause video' : 'Play video'}
          className="shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[var(--jx-text)] text-[var(--jx-page)] flex items-center justify-center jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <span key={playing ? 'pause' : 'play'} className="jx-icon-swap flex items-center justify-center">
            {playing ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 ml-0.5 fill-current" />
            )}
          </span>
        </button>

        <div className="flex-1 basis-0 min-w-0 flex items-center justify-end gap-0.5">
          <button
            type="button"
            disabled={busy || historyBusy || undoCount === 0}
            onClick={onUndo}
            aria-label={
              undoCount > 0 && lastUndoLabel
                ? `Undo ${lastUndoLabel} (${undoCount} available)`
                : 'Undo last change'
            }
            className="relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Undo2 className="w-5 h-5" strokeWidth={1.75} />
            {undoCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
                {undoCount}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={busy || historyBusy || !canRedo || redoCount === 0}
            onClick={onRedo}
            aria-label={
              redoCount > 0 && lastRedoLabel
                ? `Redo ${lastRedoLabel}`
                : 'Redo last undone change'
            }
            className="relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Redo2 className="w-5 h-5" strokeWidth={1.75} />
            {redoCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
                {redoCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 4 & 5. Timeline + Toolbar OR Select mode slim bar */}
      {fixMode ? (
        <div
          className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 pt-3 flex items-center justify-between gap-3"
          style={{
            minHeight: 'calc(64px + env(safe-area-inset-bottom))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
        >
          <p className="text-[13px] text-[var(--jx-text)] leading-snug min-w-0">
            Drag over what you want to change
          </p>
          <button
            type="button"
            onClick={onExitFix}
            className="shrink-0 min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Cancel
          </button>
        </div>
      ) : (
        <>
          <EditorTimeline
            ref={timelineRef}
            spec={spec}
            plan={plan}
            changeLog={changeLog}
            voicePeaks={voicePeaks}
            voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
            durationSec={safeDur}
            selectedSceneIndex={selectedSceneIndex}
            initialTimeSec={initialTimeSec}
            thumbnails={thumbs}
            thumbnailsEnabled={thumbsEnabled}
            onSeek={handleTimelineSeek}
            onRequestPause={handleTimelinePauseRequest}
            onInteractingChange={setTimelineInteracting}
            onSelectScene={setSelectedSceneIndex}
            onMarkerClick={(mark) => {
              const found = markers.find((m) => m.id === mark.id);
              if (found) {
                setActiveMarker(found);
                onMarkerClick(found);
              }
            }}
          />

          <EditorToolbar
            disabled={busy}
            fixActive={fixMode}
            captionsActive={activeToolSheet === 'captions'}
            voiceActive={activeToolSheet === 'voice'}
            onOpenCaptions={onOpenCaptions}
            onOpenVoice={onOpenVoice}
            onOpenFix={onEnterFix}
          />
        </>
      )}

      {/* AI Edit chat drawer / side panel */}
      <AiEditPanel
        open={aiPanelOpen}
        items={chatItems}
        activeState={activeChatState}
        draft={aiEditInput}
        suggestionChips={suggestionChips}
        busy={busy}
        disabledEditReason={disabledEditReason}
        undoCount={undoCount}
        isAdmin={isAdmin}
        autoFocusNonce={openAiSheetNonce}
        selection={selection}
        onClearSelection={onClearSelection}
        onSelectAgain={onSelectAgain}
        onDraftChange={onAiEditInputChange}
        onSubmitPrompt={onAskAiEdit}
        onClarifyAnswer={onClarifyAnswer}
        onApplyProposal={onApplyProposal}
        onCancelActive={onCancelActive}
        onCancelProposal={onCloseChangeSheet}
        onDismissBlockedOrError={onCloseChangeSheet}
        onRetry={onRetryChangeSheet}
        onOpenModelPicker={onOpenModelPicker}
        onSwitchModel={onSwitchModel}
        onUndo={onUndo}
        onClearChat={onClearChat}
        onClose={closeAiPanel}
      />
    </div>
  );
}
