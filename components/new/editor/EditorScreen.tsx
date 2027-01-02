'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { DiamondPlus, Film, Loader2, Pause, Play, Redo2, Sparkles, Undo2, X } from 'lucide-react';
import {
  evaluateCaptionsAt,
  evaluateClipView,
  getClipOutputDuration,
  initClips,
  MAX_EDITED_VIDEO_SEC,
  normalizeClipSpeed,
  type CaptionLook,
  type FrameState,
  type FrameView,
  type ModuleRegistry,
  type VideoSpec,
} from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  applyCaptionOps,
  canSplitCaptionLine,
  changeKindLabel,
  groupCaptionLines,
  MIN_CAPTION_TRIM_SEC,
  pickCurrentLineIndex,
  type CaptionEditOp,
  type ChangeLogEntry,
  type ChatItem,
  type NormalizedRect,
  type RegionHit,
  type RegionSelection,
  type SeekBarMarker,
} from '@/lib/edit';
import type { ExportTier } from '@/lib/export';
import {
  canSplitClip,
  findNearestKeyIndex,
  DEFAULT_CLIP_TRANSITION_DUR_SEC,
  getEffectiveClips,
  getMaxTransitionDurSec,
  KEYFRAME_SNAP_SEC,
  type ClipOp,
  type ClipOpResult,
  type ClipTransitionType,
} from '@/lib/editor/clipOps';
import {
  canSplitVoiceClip,
  getEffectiveVoiceClips,
  resolveVoiceFileDuration,
  type VoiceClipOp,
  type VoiceClipOpResult,
} from '@/lib/editor/voiceClipOps';
import { formatTime, getSpecDurationSec } from '@/lib/editor/timeline';
import type { ChangeSheetState } from '@/components/new/ChangeSheet';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { AiEditPanel } from './AiEditPanel';
import { CaptionBoxOverlay } from './CaptionBoxOverlay';
import { computeSheetGeometry } from './CaptionStyleSheet';
import { CaptionToolBar, type CaptionToolId } from './CaptionToolBar';
import { CaptionToolPanel } from './CaptionToolPanel';
import { ClipToolBar } from './ClipToolBar';
import { EditorTimeline, type EditorTimelineHandle } from './EditorTimeline';
import { EditorToolbar } from './EditorToolbar';
import { EditorTopBar } from './EditorTopBar';
import { KeyframePanel } from './KeyframePanel';
import { previewSpeedDuration, type SpeedOpResult } from '@/lib/editor/speedOps';
import { SelectionBox } from './SelectionBox';
import { SpeedSheet } from './SpeedSheet';
import { TransitionSheet } from './TransitionSheet';
import { VoiceToolBar, type VoiceToolId } from './VoiceToolBar';
import { VoiceToolPanel } from './VoiceToolPanel';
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
  starterIdeas: readonly string[];
  starterIdeasLoading?: boolean;
  followUpIdeas?: readonly string[];
  openAiSheetNonce?: number;
  aiPanelOpen: boolean;
  chatItems: readonly ChatItem[];
  activeChatState: ChangeSheetState | null;
  isAdmin: boolean;
  activeToolSheet?: 'voice' | null;
  anySheetOpen?: boolean;
  aiPending?: boolean;
  onAiPanelOpenChange: (open: boolean) => void;
  onClose: (latestTimeSec: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenExport: () => void;
  onOpenVoiceSheet: () => void;
  onApplyCaptionOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string; seek?: boolean }
  ) => void;
  onApplyClipOps: (op: ClipOp) => ClipOpResult | null;
  onApplyVoiceClipOp?: (op: VoiceClipOp, maxTimelineSec: number, voiceDurationSec?: number) => VoiceClipOpResult | null;
  onApplySpeedOp?: (
    op:
      | { kind: 'video'; clipId: string; speed: number }
      | { kind: 'voice'; voiceClipId: string; speed: number; changePitch?: boolean; voiceDurationSec?: number }
      | { kind: 'all'; speed: number; changePitch?: boolean; voiceDurationSec?: number }
  ) => SpeedOpResult | null;
  onVoiceSyncChange: (
    offsetSec: number,
    gain: number,
    persistNow?: boolean,
    scope?: { voiceClipId?: string | null; applyAll?: boolean }
  ) => void;
  onVoiceFadeChange: (
    fadeInSec: number,
    fadeOutSec: number,
    persistNow?: boolean,
    scope?: { voiceClipId?: string | null; applyAll?: boolean }
  ) => void;
  onRemoveVoice: () => void;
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
  onRequestStarterIdeas?: () => void;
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
  starterIdeas,
  starterIdeasLoading = false,
  followUpIdeas = [],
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
  onOpenVoiceSheet,
  onApplyCaptionOps,
  onApplyClipOps,
  onApplyVoiceClipOp,
  onApplySpeedOp,
  onVoiceSyncChange,
  onVoiceFadeChange,
  onRemoveVoice,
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
  onRequestStarterIdeas,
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
  const frameCaptureRef = useRef<
    ((t: number, opts?: { unedited?: boolean }) => Promise<string | null>) | null
  >(null);
  const previewSceneEdgeRef = useRef<((sceneIndex: number, localSec: number) => void) | null>(null);
  const previewSpecOverrideRef = useRef<
    ((overrideSpec: VideoSpec | null, atTimeSec?: number) => void) | null
  >(null);
  const pushedPanelHistoryRef = useRef<boolean>(false);
  const aiPanelOpenRef = useRef<boolean>(aiPanelOpen);
  const playRequestNonceRef = useRef<number>(0);

  const [selectedSceneIndex, setSelectedSceneIndex] = useState(activeSceneIndex);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [transitionClipId, setTransitionClipId] = useState<string | null>(null);
  const [speedSheetTarget, setSpeedSheetTarget] = useState<
    { kind: 'video'; id: string } | { kind: 'voice'; id: string } | null
  >(null);
  const [speedApplyToAll, setSpeedApplyToAll] = useState<boolean>(false);
  const [speedError, setSpeedError] = useState<string | null>(null);
  const [keyframeOpen, setKeyframeOpen] = useState<boolean>(false);
  const [keyframeLocalT, setKeyframeLocalT] = useState<number | null>(null);
  const [keyDraft, setKeyDraft] = useState<FrameView | null>(null);
  const [activeMarker, setActiveMarker] = useState<SeekBarMarker | null>(null);
  const [playing, setPlaying] = useState<boolean>(false);
  const [voicePreparing, setVoicePreparing] = useState<boolean>(false);
  const [playToggleNonce, setPlayToggleNonce] = useState<number>(0);
  const [playRequest, setPlayRequest] = useState<{ t: number; nonce: number } | undefined>(
    undefined
  );
  const [timelineForcePause, setTimelineForcePause] = useState<boolean>(false);
  const [timelineInteracting, setTimelineInteracting] = useState<boolean>(false);
  const [toolBarMode, setToolBarMode] = useState<'main' | 'captions' | 'voice'>('main');
  const [activeCaptionTool, setActiveCaptionTool] = useState<CaptionToolId | null>(null);
  const [activeVoiceTool, setActiveVoiceTool] = useState<VoiceToolId | null>(null);
  const [selectedCaptionLine, setSelectedCaptionLine] = useState<number | null>(null);
  const [selectedVoiceClipId, setSelectedVoiceClipId] = useState<string | null>(null);
  const [voiceApplyToAll, setVoiceApplyToAll] = useState<boolean>(false);
  const [editingCaptionText, setEditingCaptionText] = useState<boolean>(false);
  const [captionHint, setCaptionHint] = useState<string | null>(null);
  const captionHintTimerRef = useRef<number | null>(null);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const voiceHintTimerRef = useRef<number | null>(null);
  const [panelTimeSec, setPanelTimeSec] = useState<number>(initialTimeSec);
  const [showResetNotice, setShowResetNotice] = useState<boolean>(true);
  const [removeVoiceConfirmOpen, setRemoveVoiceConfirmOpen] = useState<boolean>(false);
  const [lookDraft, setLookDraft] = useState<{
    base: CaptionLook | undefined;
    look: CaptionLook;
  } | null>(null);
  const noticeShownOnceRef = useRef<boolean>(false);
  const captionReplayRafRef = useRef<number | null>(null);
  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const topBarWrapRef = useRef<HTMLDivElement | null>(null);
  const [sheetViewport, setSheetViewport] = useState<{
    containerH: number;
    topBarH: number;
  }>(() => ({
    containerH: typeof window !== 'undefined' ? window.innerHeight : 800,
    topBarH: 52,
  }));

  useEffect(() => {
    const rootEl = editorRootRef.current;
    const topEl = topBarWrapRef.current;
    if (!rootEl) return;

    const measure = () => {
      const containerH = Math.round(rootEl.getBoundingClientRect().height || window.innerHeight || 800);
      const topBarH = Math.round(topEl?.getBoundingClientRect().height || 52);
      setSheetViewport((prev) =>
        prev.containerH === containerH && prev.topBarH === topBarH
          ? prev
          : { containerH, topBarH }
      );
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(rootEl);
    if (topEl) ro.observe(topEl);
    return () => ro.disconnect();
  }, []);

  const cancelCaptionReplay = useCallback(() => {
    if (captionReplayRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(captionReplayRafRef.current);
      captionReplayRafRef.current = null;
    }
  }, []);

  const showCaptionHint = useCallback((text: string) => {
    setCaptionHint(text);
    if (captionHintTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(captionHintTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      captionHintTimerRef.current = window.setTimeout(() => {
        captionHintTimerRef.current = null;
        setCaptionHint(null);
      }, 2600);
    }
  }, []);

  const clearCaptionHint = useCallback(() => {
    if (captionHintTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(captionHintTimerRef.current);
      captionHintTimerRef.current = null;
    }
    setCaptionHint(null);
  }, []);

  const showVoiceHint = useCallback((text: string) => {
    setVoiceHint(text);
    if (voiceHintTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(voiceHintTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      voiceHintTimerRef.current = window.setTimeout(() => {
        voiceHintTimerRef.current = null;
        setVoiceHint(null);
      }, 2600);
    }
  }, []);

  const clearVoiceHint = useCallback(() => {
    if (voiceHintTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(voiceHintTimerRef.current);
      voiceHintTimerRef.current = null;
    }
    setVoiceHint(null);
  }, []);

  useEffect(() => {
    return () => {
      cancelCaptionReplay();
      if (captionHintTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(captionHintTimerRef.current);
      }
      if (voiceHintTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(voiceHintTimerRef.current);
      }
    };
  }, [cancelCaptionReplay]);

  const effectiveLook =
    lookDraft && lookDraft.base === spec.captions.look ? lookDraft.look : spec.captions.look;

  const effectiveSpec = useMemo(
    () =>
      effectiveLook === spec.captions.look
        ? spec
        : {
            ...spec,
            captions: {
              ...spec.captions,
              look: effectiveLook,
            },
          },
    [spec, effectiveLook]
  );

  const activeCaptionAtPlayhead = useMemo(
    () => evaluateCaptionsAt(effectiveSpec, panelTimeSec) ?? null,
    [effectiveSpec, panelTimeSec]
  );

  const safeDur = durationSec > 0 ? durationSec : 0;
  const baseDurationSec = useMemo(() => {
    const full = getSpecDurationSec(spec);
    return full > 0 ? full : safeDur;
  }, [spec, safeDur]);
  const effectiveClips = useMemo(() => getEffectiveClips(spec), [spec]);
  const selectedClip = useMemo(
    () =>
      selectedClipId
        ? effectiveClips.find((c) => c.id === selectedClipId) ?? null
        : null,
    [effectiveClips, selectedClipId]
  );
  const selectedClipIndex = selectedClip
    ? effectiveClips.findIndex((c) => c.id === selectedClip.id)
    : -1;
  const transitionTargetClip = useMemo(
    () =>
      transitionClipId
        ? effectiveClips.find((c, i) => i > 0 && c.id === transitionClipId) ?? null
        : null,
    [effectiveClips, transitionClipId]
  );
  const transitionMaxDur = useMemo(
    () => (transitionTargetClip ? getMaxTransitionDurSec(spec, transitionTargetClip.id) : 0),
    [spec, transitionTargetClip]
  );
  const transitionSelectedType: ClipTransitionType =
    transitionTargetClip?.transition?.type ?? 'cut';
  const transitionSelectedDur =
    transitionSelectedType === 'cut'
      ? 0
      : transitionTargetClip?.transition?.dur ?? DEFAULT_CLIP_TRANSITION_DUR_SEC;
  const canSplitSelected =
    selectedClip !== null && canSplitClip(spec, selectedClip.id, panelTimeSec);
  const canTransitionSelected = selectedClipIndex > 0;
  const canDeleteSelected = selectedClip !== null && effectiveClips.length > 1;
  const hasClipEdit = Boolean(spec.edit?.clips && spec.edit.clips.length > 0);
  const attachedVoice = spec.audio.voice;
  const hasVoice = Boolean(attachedVoice);
  const voiceAsset = attachedVoice ? spec.assets?.[attachedVoice.assetId] : undefined;
  const effectiveVoiceFileDur = useMemo(() => {
    const resolved = resolveVoiceFileDuration(spec, voiceAsset?.durationSec);
    return resolved > 0 ? resolved : baseDurationSec;
  }, [spec, voiceAsset?.durationSec, baseDurationSec]);
  const voicePieces = useMemo(
    () => getEffectiveVoiceClips(spec, effectiveVoiceFileDur),
    [spec, effectiveVoiceFileDur]
  );
  const hasVoiceEdit = spec.edit?.voiceClips !== undefined;
  const allVoiceDeleted = hasVoice && hasVoiceEdit && spec.edit!.voiceClips!.length === 0;
  const validSelectedVoiceClip = useMemo(
    () =>
      selectedVoiceClipId && hasVoice
        ? voicePieces.find((p) => p.id === selectedVoiceClipId) ?? null
        : null,
    [selectedVoiceClipId, hasVoice, voicePieces]
  );
  const editedVideoDurationSec = useMemo(
    () => effectiveClips.reduce((sum, c) => sum + c.dur, 0),
    [effectiveClips]
  );
  const maxVoiceTimelineSec = useMemo(() => {
    const voiceEnd = voicePieces.reduce(
      (m, p) => Math.max(m, p.at + getClipOutputDuration(p.in, p.out, p.speed)),
      0
    );
    return Math.min(
      MAX_EDITED_VIDEO_SEC,
      Math.max(editedVideoDurationSec, baseDurationSec, effectiveVoiceFileDur, voiceEnd)
    );
  }, [editedVideoDurationSec, baseDurationSec, effectiveVoiceFileDur, voicePieces]);
  const activeSpeedTarget = useMemo(() => {
    if (!speedSheetTarget) return null;
    if (speedSheetTarget.kind === 'video') {
      if (toolBarMode !== 'main' || !selectedClip || selectedClip.id !== speedSheetTarget.id) {
        return null;
      }
      const clip = effectiveClips.find((c) => c.id === speedSheetTarget.id);
      if (!clip) return null;
      return {
        kind: 'video' as const,
        id: clip.id,
        speed: clip.speed ?? 1,
        changePitch: false,
        sourceDur: Math.max(0.05, clip.out - clip.in),
        outputDur: clip.dur,
      };
    }
    if (
      toolBarMode !== 'voice' ||
      !validSelectedVoiceClip ||
      validSelectedVoiceClip.id !== speedSheetTarget.id
    ) {
      return null;
    }
    const piece = voicePieces.find((p) => p.id === speedSheetTarget.id);
    if (!piece) return null;
    const outDur = getClipOutputDuration(piece.in, piece.out, piece.speed);
    return {
      kind: 'voice' as const,
      id: piece.id,
      speed: piece.speed ?? 1,
      changePitch: Boolean(piece.changePitch),
      sourceDur: Math.max(0.05, piece.out - piece.in),
      outputDur: outDur,
    };
  }, [
    speedSheetTarget,
    toolBarMode,
    selectedClip,
    validSelectedVoiceClip,
    effectiveClips,
    voicePieces,
  ]);
  const splitVoiceCheck = useMemo(
    () =>
      validSelectedVoiceClip
        ? canSplitVoiceClip(spec, validSelectedVoiceClip.id, panelTimeSec, effectiveVoiceFileDur)
        : { ok: false as const, hint: 'Select a voice piece to split.' },
    [spec, validSelectedVoiceClip, panelTimeSec, effectiveVoiceFileDur]
  );
  const captionsVisible = spec.captions.mode !== 'none';
  const captionLines = useMemo(
    () => groupCaptionLines(spec.captions.words),
    [spec.captions.words]
  );
  const validSelectedCaptionLine =
    selectedCaptionLine !== null && captionLines[selectedCaptionLine]
      ? selectedCaptionLine
      : null;
  const splitCaptionCheck = useMemo(
    () => canSplitCaptionLine(spec.captions.words, validSelectedCaptionLine, panelTimeSec),
    [spec.captions.words, validSelectedCaptionLine, panelTimeSec]
  );
  const effectiveVoiceTool = hasVoice ? activeVoiceTool : null;
  const styleSheetOpen =
    !fixMode &&
    toolBarMode === 'captions' &&
    (activeCaptionTool === 'font' ||
      activeCaptionTool === 'anim' ||
      activeCaptionTool === 'style');
  const editSheetOpen =
    !fixMode && toolBarMode === 'captions' && activeCaptionTool === 'edit';
  const sheetGeom = useMemo(
    () => computeSheetGeometry(sheetViewport.containerH, sheetViewport.topBarH),
    [sheetViewport.containerH, sheetViewport.topBarH]
  );
  const keyframeSheetOpen =
    !fixMode && toolBarMode === 'main' && selectedClip !== null && keyframeOpen;
  const panelOpen =
    !fixMode &&
    (keyframeSheetOpen ||
      (toolBarMode === 'captions' &&
        activeCaptionTool !== null &&
        activeCaptionTool !== 'edit') ||
      (toolBarMode === 'voice' && effectiveVoiceTool !== null));
  const showCaptionBoxOverlay =
    !fixMode &&
    toolBarMode === 'captions' &&
    activeCaptionTool === 'basic' &&
    !playing &&
    !busy &&
    activeCaptionAtPlayhead !== null;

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
        transitionTargetClip !== null ||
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
      cancelCaptionReplay();
      setTimelineForcePause(false);
    } else {
      setPanelTimeSec(liveTimeRef.current);
    }
  }, [cancelCaptionReplay]);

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
      setPanelTimeSec(t);
      onTimeChange(t);
    },
    [updateClockDom, onTimeChange]
  );

  const handleTimelinePauseRequest = useCallback(() => {
    if (!playingRef.current) return;
    playingRef.current = false;
    setTimelineForcePause(true);
    setPlaying(false);
    setPanelTimeSec(liveTimeRef.current);
  }, []);

  const handleTimelineSeek = useCallback(
    (t: number) => {
      cancelCaptionReplay();
      liveTimeRef.current = t;
      updateClockDom(t);
      setPanelTimeSec(t);
      onSeekTime(t);
      onTimeChange(t);
    },
    [cancelCaptionReplay, updateClockDom, onSeekTime, onTimeChange]
  );

  const handleReplayCaption = useCallback(
    (phase: 'in' | 'out') => {
      // Never move the playhead while the main video is playing.
      if (playingRef.current || forcePause || sleep) return;
      if (spec.captions.mode !== 'words' || !spec.captions.words?.length) return;
      if (typeof window === 'undefined') return;

      cancelCaptionReplay();

      const words = spec.captions.words;
      const curT = liveTimeRef.current;
      let targetWord = words.find((w) => curT >= w.t0 && curT <= w.t1);
      if (!targetWord) {
        let best = words[0];
        let bestDist = Infinity;
        for (const w of words) {
          const d = curT < w.t0 ? w.t0 - curT : curT > w.t1 ? curT - w.t1 : 0;
          if (d < bestDist || (d === bestDist && w.t0 < best.t0)) {
            best = w;
            bestDist = d;
          }
        }
        targetWord = best;
      }

      const t0 = Math.max(0, Math.min(safeDur, targetWord.t0));
      const t1 = Math.max(t0 + 0.12, Math.min(safeDur, targetWord.t1));
      const wordDur = t1 - t0;
      const settleT = Math.max(t0, Math.min(t1, t0 + wordDur * 0.58));
      const startT = phase === 'out' ? Math.max(t0, t0 + wordDur * 0.32) : t0;
      const endT = t1;
      const replayMs = Math.max(420, Math.min(950, (endT - startT) * 1000));
      let startMs: number | null = null;
      let lastPushMs = 0;

      const pushTime = (t: number) => {
        liveTimeRef.current = t;
        updateClockDom(t);
        timelineRef.current?.updatePlayhead(t);
        setPanelTimeSec(t);
        onSeekTime(t);
        onTimeChange(t);
      };

      const step = (now: number) => {
        if (playingRef.current) {
          captionReplayRafRef.current = null;
          return;
        }
        if (startMs === null) {
          startMs = now;
          lastPushMs = now;
          pushTime(startT);
          captionReplayRafRef.current = window.requestAnimationFrame(step);
          return;
        }
        const elapsed = now - startMs;
        if (elapsed >= replayMs) {
          captionReplayRafRef.current = null;
          pushTime(settleT);
          return;
        }
        if (now - lastPushMs >= 40) {
          lastPushMs = now;
          const u = Math.max(0, Math.min(1, elapsed / replayMs));
          pushTime(startT + (endT - startT) * u);
        }
        captionReplayRafRef.current = window.requestAnimationFrame(step);
      };

      captionReplayRafRef.current = window.requestAnimationFrame(step);
    },
    [
      forcePause,
      sleep,
      spec.captions.mode,
      spec.captions.words,
      safeDur,
      cancelCaptionReplay,
      updateClockDom,
      onSeekTime,
      onTimeChange,
    ]
  );

  const triggerTogglePlay = useCallback(() => {
    if (forcePause || sleep || voicePreparing) return;
    cancelCaptionReplay();
    setLookDraft(null);
    setTimelineForcePause(false);
    setPlayToggleNonce((n) => n + 1);
  }, [forcePause, sleep, voicePreparing, cancelCaptionReplay]);

  const triggerPlayFrom = useCallback(
    (timeSec: number) => {
      if (forcePause || sleep || voicePreparing) return;
      cancelCaptionReplay();
      setLookDraft(null);
      setTimelineForcePause(false);
      const clamped = Math.max(0, Math.min(safeDur, timeSec));
      liveTimeRef.current = clamped;
      updateClockDom(clamped);
      timelineRef.current?.updatePlayhead(clamped);
      setPanelTimeSec(clamped);
      onTimeChange(clamped);
      playRequestNonceRef.current += 1;
      setPlayRequest({ t: clamped, nonce: playRequestNonceRef.current });
    },
    [forcePause, sleep, voicePreparing, cancelCaptionReplay, safeDur, updateClockDom, onTimeChange]
  );

  const handleSelectTransitionType = useCallback(
    (type: ClipTransitionType, dur?: number) => {
      if (busy || !transitionTargetClip) return;
      const targetDur =
        type === 'cut'
          ? 0
          : dur && dur > 0
            ? dur
            : transitionTargetClip.transition?.dur && transitionTargetClip.transition.dur > 0
              ? transitionTargetClip.transition.dur
              : DEFAULT_CLIP_TRANSITION_DUR_SEC;
      const res = onApplyClipOps({
        kind: 'set_transition',
        clipId: transitionTargetClip.id,
        type,
        dur: targetDur,
      });
      if (res && res.playFromSec !== undefined) {
        triggerPlayFrom(res.playFromSec);
      }
    },
    [busy, transitionTargetClip, onApplyClipOps, triggerPlayFrom]
  );

  const handleChangeTransitionDuration = useCallback(
    (dur: number) => {
      if (busy || !transitionTargetClip) return;
      const type = transitionTargetClip.transition?.type ?? 'cut';
      if (type === 'cut') return;
      const res = onApplyClipOps({
        kind: 'set_transition',
        clipId: transitionTargetClip.id,
        type,
        dur,
      });
      if (res && res.playFromSec !== undefined) {
        triggerPlayFrom(res.playFromSec);
      }
    },
    [busy, transitionTargetClip, onApplyClipOps, triggerPlayFrom]
  );

  const handleApplyTransitionToAll = useCallback(
    (dur?: number) => {
      if (busy || !transitionTargetClip) return;
      const type = transitionTargetClip.transition?.type ?? 'cut';
      const targetDur =
        type === 'cut'
          ? 0
          : dur !== undefined && dur > 0
            ? dur
            : transitionTargetClip.transition?.dur ?? DEFAULT_CLIP_TRANSITION_DUR_SEC;
      const res = onApplyClipOps({
        kind: 'apply_transition_all',
        type,
        dur: targetDur,
      });
      if (res) {
        triggerPlayFrom(Math.max(0, transitionTargetClip.start - 0.5));
      }
    },
    [busy, transitionTargetClip, onApplyClipOps, triggerPlayFrom]
  );

  const handlePreviewCaptionLook = useCallback(
    (nextLook: CaptionLook) => {
      setLookDraft({ base: spec.captions.look, look: nextLook });
    },
    [spec.captions.look]
  );

  const handleCaptionPanelApplyOps = useCallback(
    (
      ops: CaptionEditOp[],
      summary: string,
      opts?: { showToast?: boolean; coalesceKey?: string }
    ) => {
      const allSetLook = ops.length > 0 && ops.every((op) => op.op === 'set_look');
      if (allSetLook) {
        const previewRes = applyCaptionOps(spec.captions, ops, { durationSec: baseDurationSec });
        if (previewRes.ok) {
          if ((previewRes.redundantCount ?? 0) >= ops.length) {
            setLookDraft(null);
            return;
          }
          setLookDraft({ base: spec.captions.look, look: previewRes.captions.look ?? {} });
        } else {
          setLookDraft(null);
        }
      } else {
        setLookDraft(null);
      }
      onApplyCaptionOps(ops, summary, { ...opts, seek: false });
    },
    [spec.captions, baseDurationSec, onApplyCaptionOps]
  );

  const handleCommitCaptionLook = useCallback(
    (nextLook: CaptionLook) => {
      handleCaptionPanelApplyOps(
        [
          {
            op: 'set_look',
            patch: {
              dx: nextLook.dx ?? 0,
              dy: nextLook.dy ?? 0,
              zoom: nextLook.zoom ?? 1,
              rotate: nextLook.rotate ?? 0,
            },
          },
        ],
        'Caption position',
        { showToast: false, coalesceKey: 'caption-look' }
      );
    },
    [handleCaptionPanelApplyOps]
  );

  const handleResetCaptionBasic = useCallback(() => {
    handleCaptionPanelApplyOps(
      [{ op: 'set_look', reset: ['basic'] }],
      'Reset caption position',
      { showToast: false, coalesceKey: 'caption-look' }
    );
  }, [handleCaptionPanelApplyOps]);

  const activeKeyframeInfo = useMemo(() => {
    if (!keyframeSheetOpen || !selectedClip) return null;
    const clampedLocal = Math.max(
      selectedClip.in,
      Math.min(
        selectedClip.out,
        keyframeLocalT ??
          selectedClip.in +
            (Math.max(selectedClip.start, Math.min(selectedClip.end, panelTimeSec)) -
              selectedClip.start)
      )
    );
    const nearIdx = findNearestKeyIndex(
      selectedClip.keys,
      clampedLocal,
      KEYFRAME_SNAP_SEC
    );
    const activeKey =
      nearIdx >= 0 && selectedClip.keys?.[nearIdx]
        ? selectedClip.keys[nearIdx]
        : null;
    const targetLocalT = activeKey ? activeKey.t : clampedLocal;
    const targetOutputT = Math.max(
      selectedClip.start,
      Math.min(
        selectedClip.end,
        selectedClip.start + (targetLocalT - selectedClip.in)
      )
    );
    const baseView: FrameView =
      activeKey ??
      evaluateClipView(selectedClip.keys, targetLocalT) ?? {
        zoom: 1,
        x: 0,
        y: 0,
      };
    return {
      clipId: selectedClip.id,
      activeKey,
      targetLocalT,
      targetOutputT,
      baseView,
    };
  }, [keyframeSheetOpen, selectedClip, keyframeLocalT, panelTimeSec]);

  const handlePreviewKeyframe = useCallback(
    (nextView: FrameView) => {
      if (!activeKeyframeInfo) return;
      setKeyDraft(nextView);
      const clips =
        spec.edit?.clips && spec.edit.clips.length > 0
          ? spec.edit.clips.map((c) => ({
              ...c,
              ...(c.keys ? { keys: c.keys.map((k) => ({ ...k })) } : {}),
            }))
          : initClips(spec);
      const ci = clips.findIndex((c) => c.id === activeKeyframeInfo.clipId);
      if (ci >= 0) {
        const existing = clips[ci].keys ? clips[ci].keys!.slice() : [];
        const ki = findNearestKeyIndex(
          existing,
          activeKeyframeInfo.targetLocalT,
          KEYFRAME_SNAP_SEC
        );
        if (ki >= 0) {
          existing[ki] = {
            t: existing[ki].t,
            zoom: nextView.zoom,
            x: nextView.x,
            y: nextView.y,
          };
        } else {
          existing.push({
            t: activeKeyframeInfo.targetLocalT,
            zoom: nextView.zoom,
            x: nextView.x,
            y: nextView.y,
          });
          existing.sort((a, b) => a.t - b.t);
        }
        clips[ci] = { ...clips[ci], keys: existing };
      }
      previewSpecOverrideRef.current?.(
        {
          ...spec,
          edit: {
            clips,
            ...(spec.edit?.voiceClips !== undefined
              ? { voiceClips: spec.edit.voiceClips }
              : {}),
          },
        },
        activeKeyframeInfo.targetOutputT
      );
    },
    [activeKeyframeInfo, spec]
  );

  const handleCommitKeyframe = useCallback(
    (nextView: FrameView) => {
      if (!activeKeyframeInfo) return;
      setKeyDraft(null);
      const res = onApplyClipOps({
        kind: 'upsert_key',
        clipId: activeKeyframeInfo.clipId,
        t: activeKeyframeInfo.targetLocalT,
        zoom: nextView.zoom,
        x: nextView.x,
        y: nextView.y,
      });
      if (!res) {
        previewSpecOverrideRef.current?.(null, activeKeyframeInfo.targetOutputT);
      }
    },
    [activeKeyframeInfo, onApplyClipOps]
  );

  const handleCancelKeyframe = useCallback(() => {
    setKeyDraft(null);
    if (activeKeyframeInfo) {
      previewSpecOverrideRef.current?.(null, activeKeyframeInfo.targetOutputT);
    }
  }, [activeKeyframeInfo]);

  const handleRemoveKeyframe = useCallback(() => {
    if (busy || !activeKeyframeInfo || activeKeyframeInfo.activeKey === null) return;
    setKeyDraft(null);
    const res = onApplyClipOps({
      kind: 'remove_key',
      clipId: activeKeyframeInfo.clipId,
      t: activeKeyframeInfo.targetLocalT,
    });
    if (res) {
      setKeyframeOpen(false);
      setKeyframeLocalT(null);
    }
  }, [busy, activeKeyframeInfo, onApplyClipOps]);

  const handleCloseKeyframe = useCallback(() => {
    setKeyDraft(null);
    setKeyframeOpen(false);
    setKeyframeLocalT(null);
    if (activeKeyframeInfo) {
      previewSpecOverrideRef.current?.(null, activeKeyframeInfo.targetOutputT);
    }
  }, [activeKeyframeInfo]);

  const effectiveForcePause = forcePause || timelineForcePause || editingCaptionText;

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

  const seekToNearestWordIfNeeded = useCallback(
    (curT: number) => {
      if (
        playingRef.current ||
        spec.captions.mode !== 'words' ||
        !spec.captions.words?.length
      ) {
        return;
      }
      const hasWordHere = spec.captions.words.some(
        (w) => curT >= w.t0 && curT <= w.t1
      );
      if (hasWordHere) return;
      let best = spec.captions.words[0];
      let bestDist = Infinity;
      for (const w of spec.captions.words) {
        const d = curT < w.t0 ? w.t0 - curT : curT > w.t1 ? curT - w.t1 : 0;
        if (d < bestDist || (d === bestDist && w.t0 < best.t0)) {
          best = w;
          bestDist = d;
        }
      }
      const targetT = Math.max(0, Math.min(safeDur, (best.t0 + best.t1) / 2));
      timelineRef.current?.updatePlayhead(targetT);
      handleTimelineSeek(targetT);
    },
    [spec.captions.mode, spec.captions.words, safeDur, handleTimelineSeek]
  );

  const showAiPendingDot = !aiPanelOpen && aiPending;

  return (
    <div
      ref={editorRootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Video editor"
      className="fixed inset-0 z-40 h-[100dvh] bg-[var(--jx-page)] flex flex-col overflow-hidden"
    >
      {/* 1. Top bar — 52px */}
      <div ref={topBarWrapRef} className="shrink-0">
        <EditorTopBar
          title={plan.title}
          exportQuality={exportQuality}
          onClose={handleCloseEditor}
          onOpenExport={onOpenExport}
        />
      </div>

      {/* 2. Canvas — flex:1, unified page bg, full 9:16 video never cropped */}
      <div
        onClick={() => {
          if (!fixMode) triggerTogglePlay();
        }}
        className={`relative flex-1 min-h-0 min-w-0 bg-[var(--jx-page)] flex items-center justify-center p-2 overflow-hidden ${
          fixMode ? '' : 'cursor-pointer'
        }`}
      >
        <div
          className="w-full h-full min-h-0 min-w-0 flex items-center justify-center rounded-[4px] border border-white/[0.06] overflow-hidden"
          onClick={(e) => {
            if (fixMode) e.stopPropagation();
          }}
        >
          <VideoPreviewPlayer
            spec={effectiveSpec}
            registry={registry}
            quality="medium"
            seekTo={seekTo}
            voiceUrl={voiceMissing ? null : voiceUrl}
            voiceGain={spec.audio.voice?.gain ?? 1}
            voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
            voiceFadeInSec={spec.audio.voice?.fadeInSec ?? 0}
            voiceFadeOutSec={spec.audio.voice?.fadeOutSec ?? 0}
            forcePause={effectiveForcePause}
            sleep={sleep}
            minimalControls={minimalControls}
            hideControls
            fillParent
            playToggleNonce={playToggleNonce}
            playRequest={playRequest}
            onPlayingChange={handlePlayingChange}
            onVoicePreparingChange={setVoicePreparing}
            frameCaptureRef={frameCaptureRef}
            previewSceneEdgeRef={previewSceneEdgeRef}
            previewSpecOverrideRef={previewSpecOverrideRef}
            fixMode={fixMode}
            selectionRect={null}
            registerRegionSampler={registerRegionSampler}
            projectLanguage={plan.language}
            stageOverlay={
              showCaptionBoxOverlay ? (
                <CaptionBoxOverlay
                  spec={effectiveSpec}
                  timeSec={panelTimeSec}
                  language={plan.language}
                  disabled={busy}
                  onPreviewLook={handlePreviewCaptionLook}
                  onCommitLook={handleCommitCaptionLook}
                  onResetBasic={handleResetCaptionBasic}
                  onOpenEdit={() => {
                    setLookDraft(null);
                    setPanelTimeSec(liveTimeRef.current);
                    if (noticeShownOnceRef.current) {
                      setShowResetNotice(false);
                    } else {
                      noticeShownOnceRef.current = true;
                    }
                    setEditingCaptionText(false);
                    setActiveCaptionTool('edit');
                  }}
                />
              ) : selection && !fixMode ? (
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
            className="absolute inset-0 bg-[var(--jx-page)] flex flex-col items-center justify-center p-4 z-10"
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

        {/* Floating edit-mark card near top of canvas (does not shift layout) */}
        {activeMarker && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="jx-toast-in absolute left-3 right-3 top-2 mx-auto max-w-sm rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-border)] pl-3 pr-1 py-1.5 flex items-center justify-between gap-2 text-xs z-20"
          >
            <div className="min-w-0 py-0.5">
              <p className="font-semibold text-[var(--jx-text)] truncate">
                {activeMarker.entry.title}{' '}
                <span className="text-[10.5px] font-medium text-[#EF4444]">
                  {changeKindLabel(activeMarker.entry.kind)}
                </span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveMarker(null);
                  onOpenReport();
                }}
                className="text-[11px] font-semibold text-[var(--jx-accent)] pt-0.5 focus-visible:outline-none focus-visible:underline"
              >
                Show in report
              </button>
            </div>
            <button
              type="button"
              onClick={() => setActiveMarker(null)}
              aria-label="Dismiss edit mark"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quiet 44px AI sparkle button (amber dot only when closed AND a request is pending) */}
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
          className="absolute right-3 bottom-3 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[var(--jx-surface-2)] border border-white/[0.12] hover:border-white/25 text-[var(--jx-text)] flex items-center justify-center jx-press z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Sparkles className="w-4 h-4" />
          {showAiPendingDot && (
            <span
              aria-hidden="true"
              className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[var(--jx-accent)]"
            />
          )}
        </button>
      </div>

      {/* 3. Control row — 44px normal / 40px when panel open */}
      <div
        className={`shrink-0 ${
          panelOpen ? 'h-10' : 'h-11'
        } bg-[var(--jx-surface)] px-2.5 flex items-center justify-between gap-1`}
      >
        <div className="flex-1 basis-0 min-w-0 text-[12px] font-mono tabular-nums whitespace-nowrap">
          <span ref={currentTimeSpanRef} className="text-[var(--jx-text)] font-medium">
            {formatTime(initialTimeSec)}
          </span>
          <span className="text-[var(--jx-text-2)]"> / {formatTime(safeDur)}</span>
        </div>

        <button
          type="button"
          onClick={triggerTogglePlay}
          disabled={sleep || forcePause || voicePreparing}
          aria-label={voicePreparing ? 'Preparing audio' : playing ? 'Pause video' : 'Play video'}
          className="shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <span className="w-10 h-10 rounded-full bg-[var(--jx-text)] text-[var(--jx-page)] flex items-center justify-center">
            <span
              key={voicePreparing ? 'loading' : playing ? 'pause' : 'play'}
              className="jx-icon-swap flex items-center justify-center"
            >
              {voicePreparing ? (
                <Loader2 className="w-[18px] h-[18px] animate-spin" />
              ) : playing ? (
                <Pause className="w-[18px] h-[18px] fill-current" />
              ) : (
                <Play className="w-[18px] h-[18px] ml-0.5 fill-current" />
              )}
            </span>
          </span>
        </button>

        <div className="flex-1 basis-0 min-w-0 flex items-center justify-end gap-0">
          {selectedClip !== null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (busy || !selectedClip) return;
                cancelCaptionReplay();
                setLookDraft(null);
                setActiveCaptionTool(null);
                setActiveVoiceTool(null);
                setEditingCaptionText(false);
                setTransitionClipId(null);
                setToolBarMode('main');
                handleTimelinePauseRequest();
                const clampedOutT = Math.max(
                  selectedClip.start,
                  Math.min(selectedClip.end, liveTimeRef.current)
                );
                const rawLocalT = Math.max(
                  selectedClip.in,
                  Math.min(
                    selectedClip.out,
                    selectedClip.in + (clampedOutT - selectedClip.start)
                  )
                );
                const nearIdx = findNearestKeyIndex(
                  selectedClip.keys,
                  rawLocalT,
                  KEYFRAME_SNAP_SEC
                );
                if (nearIdx >= 0 && selectedClip.keys?.[nearIdx]) {
                  const existing = selectedClip.keys[nearIdx];
                  const jumpT = Math.max(
                    selectedClip.start,
                    Math.min(
                      selectedClip.end,
                      selectedClip.start + (existing.t - selectedClip.in)
                    )
                  );
                  setKeyframeLocalT(existing.t);
                  setKeyDraft(null);
                  setKeyframeOpen(true);
                  handleTimelineSeek(jumpT);
                  return;
                }
                const curView = evaluateClipView(selectedClip.keys, rawLocalT) ?? {
                  zoom: 1,
                  x: 0,
                  y: 0,
                };
                const res = onApplyClipOps({
                  kind: 'upsert_key',
                  clipId: selectedClip.id,
                  t: rawLocalT,
                  zoom: curView.zoom,
                  x: curView.x,
                  y: curView.y,
                  label: 'Add keyframe',
                });
                if (res) {
                  setKeyframeLocalT(rawLocalT);
                  setKeyDraft(null);
                  setKeyframeOpen(true);
                  if (Math.abs(clampedOutT - liveTimeRef.current) > 0.01) {
                    handleTimelineSeek(clampedOutT);
                  }
                }
              }}
              aria-label={
                selectedClip.keys &&
                findNearestKeyIndex(
                  selectedClip.keys,
                  selectedClip.in +
                    (Math.max(selectedClip.start, Math.min(selectedClip.end, panelTimeSec)) -
                      selectedClip.start),
                  KEYFRAME_SNAP_SEC
                ) >= 0
                  ? 'Edit keyframe'
                  : 'Add keyframe'
              }
              aria-pressed={keyframeSheetOpen}
              className={`relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center jx-press disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                keyframeSheetOpen ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text)]'
              }`}
            >
              <DiamondPlus className="w-5 h-5" strokeWidth={1.75} />
            </button>
          )}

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
          className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 flex items-center justify-between gap-3"
          style={{
            minHeight: 'calc(64px + env(safe-area-inset-bottom))',
            paddingBottom: 'env(safe-area-inset-bottom)',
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
          <div
            aria-hidden={styleSheetOpen || undefined}
            style={styleSheetOpen ? { height: `${sheetGeom.compactH}px` } : undefined}
            className={`shrink-0 flex flex-col justify-end overflow-hidden ${
              styleSheetOpen ? 'pointer-events-none select-none' : ''
            }`}
          >
            <EditorTimeline
              ref={timelineRef}
              spec={spec}
              plan={plan}
              changeLog={changeLog}
              voicePeaks={voicePeaks}
              voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
              voiceFadeInSec={spec.audio.voice?.fadeInSec ?? 0}
              voiceFadeOutSec={spec.audio.voice?.fadeOutSec ?? 0}
              voiceDurationSec={voiceAsset?.durationSec}
              durationSec={safeDur}
              selectedSceneIndex={selectedSceneIndex}
              selectedClipId={selectedClip?.id ?? null}
              selectedCaptionLine={validSelectedCaptionLine}
              initialTimeSec={initialTimeSec}
              thumbnails={thumbs}
              thumbnailsEnabled={thumbsEnabled}
              compact={panelOpen}
              disabled={busy}
              onSeek={handleTimelineSeek}
              onRequestPause={handleTimelinePauseRequest}
              onInteractingChange={setTimelineInteracting}
              onSelectScene={setSelectedSceneIndex}
              onPreviewTrimEdge={(sceneIndex, localSec) => {
                previewSceneEdgeRef.current?.(sceneIndex, localSec);
              }}
              onTrimClip={(clipId, nextIn, nextOut) => {
                if (busy) return false;
                const res = onApplyClipOps({
                  kind: 'trim',
                  clipId,
                  in: nextIn,
                  out: nextOut,
                });
                if (!res) return false;
                const nextDur = res.spec.edit?.clips?.length
                  ? getEffectiveClips(res.spec).reduce((sum, c) => sum + c.dur, 0)
                  : getSpecDurationSec(res.spec);
                handleTimelineSeek(Math.max(0, Math.min(nextDur, liveTimeRef.current)));
                return true;
              }}
              onMoveClip={(clipId, toIndex) => {
                if (busy) return;
                onApplyClipOps({
                  kind: 'move',
                  clipId,
                  toIndex,
                });
              }}
              onSelectClip={(clipId, sceneIdx) => {
                cancelCaptionReplay();
                clearCaptionHint();
                clearVoiceHint();
                setLookDraft(null);
                setSelectedCaptionLine(null);
                setSelectedVoiceClipId(null);
                setActiveCaptionTool(null);
                setActiveVoiceTool(null);
                setEditingCaptionText(false);
                setTransitionClipId(null);
                if (clipId !== selectedClipId) {
                  setKeyframeOpen(false);
                  setKeyframeLocalT(null);
                  setKeyDraft(null);
                }
                setToolBarMode('main');
                setSelectedSceneIndex(sceneIdx);
                setSelectedClipId(clipId);
                setPanelTimeSec(liveTimeRef.current);
              }}
              onSelectKeyframe={(clipId, keyLocalT, outputT) => {
                cancelCaptionReplay();
                clearCaptionHint();
                clearVoiceHint();
                setLookDraft(null);
                setSelectedCaptionLine(null);
                setSelectedVoiceClipId(null);
                setActiveCaptionTool(null);
                setActiveVoiceTool(null);
                setEditingCaptionText(false);
                setTransitionClipId(null);
                setToolBarMode('main');
                const found = effectiveClips.find((c) => c.id === clipId);
                if (found) {
                  setSelectedSceneIndex(found.sceneIndex);
                }
                setSelectedClipId(clipId);
                setKeyframeLocalT(keyLocalT);
                setKeyDraft(null);
                setKeyframeOpen(true);
                handleTimelinePauseRequest();
                handleTimelineSeek(outputT);
              }}
              activeKeyframeLocalT={keyframeSheetOpen ? keyframeLocalT : null}
              onClearSelectedClip={() => {
                setSelectedClipId(null);
                setTransitionClipId(null);
                setKeyframeOpen(false);
                setKeyframeLocalT(null);
                setKeyDraft(null);
                setToolBarMode('main');
              }}
              onClearSelectedCaption={() => {
                cancelCaptionReplay();
                clearCaptionHint();
                setLookDraft(null);
                setSelectedCaptionLine(null);
                setEditingCaptionText(false);
                setActiveCaptionTool(null);
                setToolBarMode('main');
              }}
              onOpenTransition={(clipId) => {
                cancelCaptionReplay();
                clearCaptionHint();
                clearVoiceHint();
                setLookDraft(null);
                setSelectedCaptionLine(null);
                setSelectedVoiceClipId(null);
                setActiveCaptionTool(null);
                setActiveVoiceTool(null);
                setEditingCaptionText(false);
                setKeyframeOpen(false);
                setKeyframeLocalT(null);
                setKeyDraft(null);
                setToolBarMode('main');
                setSelectedClipId(clipId);
                setTransitionClipId(clipId);
                handleTimelinePauseRequest();
              }}
              onSelectCaption={(lineIdx, t0, t1) => {
                cancelCaptionReplay();
                clearCaptionHint();
                clearVoiceHint();
                setLookDraft(null);
                setSelectedClipId(null);
                setSelectedVoiceClipId(null);
                setTransitionClipId(null);
                setKeyframeOpen(false);
                setKeyframeLocalT(null);
                setKeyDraft(null);
                setActiveVoiceTool(null);
                setSelectedCaptionLine(lineIdx);
                if (noticeShownOnceRef.current) {
                  setShowResetNotice(false);
                } else {
                  noticeShownOnceRef.current = true;
                }
                setEditingCaptionText(false);
                setToolBarMode('captions');
                setActiveCaptionTool((cur) => (cur === 'edit' ? 'edit' : null));
                handleTimelinePauseRequest();
                const curT = liveTimeRef.current;
                if (curT < t0 || curT > t1) {
                  handleTimelineSeek(t0);
                } else {
                  setPanelTimeSec(curT);
                }
              }}
              onTrimCaption={(lineIndex, nextT0, nextT1) => {
                if (busy) return false;
                clearCaptionHint();
                onApplyCaptionOps(
                  [
                    {
                      op: 'retime',
                      lineIndex,
                      t0: nextT0,
                      t1: nextT1,
                      minDurSec: MIN_CAPTION_TRIM_SEC,
                    },
                  ],
                  'Trim caption',
                  { showToast: false, seek: false }
                );
                return true;
              }}
              onMoveCaption={(lineIndex, nextT0) => {
                if (busy) return false;
                clearCaptionHint();
                onApplyCaptionOps(
                  [{ op: 'move', lineIndex, t0: nextT0 }],
                  'Move caption',
                  { showToast: false, seek: false }
                );
                return true;
              }}
              onPreviewCaptionSpec={(overrideSpec, atTimeSec) => {
                previewSpecOverrideRef.current?.(overrideSpec, atTimeSec);
              }}
              selectedVoiceClipId={validSelectedVoiceClip?.id ?? null}
              voiceMissing={voiceMissing}
              onVoiceMissingClick={() => {
                cancelCaptionReplay();
                clearCaptionHint();
                clearVoiceHint();
                setLookDraft(null);
                setSelectedClipId(null);
                setSelectedCaptionLine(null);
                setTransitionClipId(null);
                setKeyframeOpen(false);
                setKeyframeLocalT(null);
                setKeyDraft(null);
                setActiveCaptionTool(null);
                setEditingCaptionText(false);
                setToolBarMode('voice');
                onOpenVoiceSheet();
              }}
              onSelectVoiceClip={(voiceClipId) => {
                cancelCaptionReplay();
                clearCaptionHint();
                clearVoiceHint();
                setLookDraft(null);
                setSelectedClipId(null);
                setSelectedCaptionLine(null);
                setTransitionClipId(null);
                setKeyframeOpen(false);
                setKeyframeLocalT(null);
                setKeyDraft(null);
                setActiveCaptionTool(null);
                setEditingCaptionText(false);
                setSelectedVoiceClipId(voiceClipId);
                setVoiceApplyToAll(false);
                setToolBarMode('voice');
                setPanelTimeSec(liveTimeRef.current);
              }}
              onClearSelectedVoiceClip={() => {
                clearVoiceHint();
                setSelectedVoiceClipId(null);
                setVoiceApplyToAll(false);
                setActiveVoiceTool(null);
                setSpeedSheetTarget(null);
                setSpeedError(null);
                setToolBarMode('main');
              }}
              onTrimVoiceClip={(voiceClipId, nextIn, nextOut) => {
                if (busy || !onApplyVoiceClipOp) return false;
                clearVoiceHint();
                const res = onApplyVoiceClipOp(
                  { kind: 'trim', voiceClipId, in: nextIn, out: nextOut },
                  maxVoiceTimelineSec,
                  effectiveVoiceFileDur
                );
                return Boolean(res);
              }}
              onMoveVoiceClip={(voiceClipId, nextAt, nextLane) => {
                if (busy || !onApplyVoiceClipOp) return false;
                clearVoiceHint();
                const res = onApplyVoiceClipOp(
                  {
                    kind: 'move',
                    voiceClipId,
                    at: nextAt,
                    ...(nextLane !== undefined ? { lane: nextLane } : {}),
                  },
                  maxVoiceTimelineSec,
                  effectiveVoiceFileDur
                );
                return Boolean(res);
              }}
              onMarkerClick={(mark) => {
                const found = markers.find((m) => m.id === mark.id);
                if (found) {
                  setActiveMarker(found);
                  onMarkerClick(found);
                }
              }}
            />

            {toolBarMode === 'captions' && captionHint && !styleSheetOpen && !editSheetOpen && (
              <div
                role="status"
                aria-live="polite"
                className="shrink-0 bg-[var(--jx-surface-2)] border-t border-[var(--jx-border)] px-3.5 py-2 text-[12px] text-[var(--jx-text)] leading-snug"
              >
                {captionHint}
              </div>
            )}

            {toolBarMode === 'voice' && voiceMissing && hasVoice && !voiceHint && (
              <div
                role="status"
                aria-live="polite"
                className="shrink-0 bg-[#2A1F0A] border-t border-[#E3A63F]/45 px-3.5 py-2 text-[12px] text-[#FDE68A] leading-snug"
              >
                Voice file is missing on this device. Add it again.
              </div>
            )}

            {toolBarMode === 'voice' && voiceHint && (
              <div
                role="status"
                aria-live="polite"
                className="shrink-0 bg-[var(--jx-surface-2)] border-t border-[var(--jx-border)] px-3.5 py-2 text-[12px] text-[var(--jx-text)] leading-snug"
              >
                {voiceHint}
              </div>
            )}

            {toolBarMode === 'captions' &&
              activeCaptionTool !== null &&
              !styleSheetOpen &&
              !editSheetOpen && (
                <CaptionToolPanel
                  tool={activeCaptionTool}
                  spec={effectiveSpec}
                  currentTimeSec={panelTimeSec}
                  durationSec={baseDurationSec}
                  selectedLineIndex={validSelectedCaptionLine}
                  hasCaptionAtPlayhead={activeCaptionAtPlayhead !== null}
                  disabled={busy}
                  showResetNotice={showResetNotice}
                  onSelectLine={(lineIdx, t0) => {
                    setSelectedCaptionLine(lineIdx);
                    handleTimelinePauseRequest();
                    handleTimelineSeek(t0);
                  }}
                  onApplyOps={handleCaptionPanelApplyOps}
                  onPreviewLook={handlePreviewCaptionLook}
                  onEditingTextChange={setEditingCaptionText}
                  onCloseBasic={() => {
                    cancelCaptionReplay();
                    setLookDraft(null);
                    setActiveCaptionTool(null);
                  }}
                  isVideoPlaying={playing}
                  onReplayCaption={handleReplayCaption}
                  projectLanguage={plan.language}
                />
              )}

            {toolBarMode === 'voice' && effectiveVoiceTool !== null && attachedVoice && (
              <VoiceToolPanel
                tool={effectiveVoiceTool}
                gain={validSelectedVoiceClip?.gain ?? attachedVoice.gain}
                offsetSec={attachedVoice.offsetSec}
                fadeInSec={validSelectedVoiceClip?.fadeInSec ?? attachedVoice.fadeInSec ?? 0}
                fadeOutSec={validSelectedVoiceClip?.fadeOutSec ?? attachedVoice.fadeOutSec ?? 0}
                voiceDurationSec={
                  validSelectedVoiceClip
                    ? getClipOutputDuration(
                        validSelectedVoiceClip.in,
                        validSelectedVoiceClip.out,
                        validSelectedVoiceClip.speed
                      )
                    : voiceAsset?.durationSec
                }
                totalDurationSec={safeDur}
                disabled={busy}
                hasSelectedClip={validSelectedVoiceClip !== null}
                applyToAll={validSelectedVoiceClip !== null ? voiceApplyToAll : true}
                onToggleApplyToAll={setVoiceApplyToAll}
                onChange={(off, g, commit) =>
                  onVoiceSyncChange(off, g, Boolean(commit), {
                    voiceClipId: validSelectedVoiceClip?.id ?? null,
                    applyAll: validSelectedVoiceClip !== null ? voiceApplyToAll : true,
                  })
                }
                onFadeChange={(fi, fo, commit) =>
                  onVoiceFadeChange(fi, fo, Boolean(commit), {
                    voiceClipId: validSelectedVoiceClip?.id ?? null,
                    applyAll: validSelectedVoiceClip !== null ? voiceApplyToAll : true,
                  })
                }
              />
            )}

            {activeKeyframeInfo && (
              <KeyframePanel
                zoom={(keyDraft ?? activeKeyframeInfo.baseView).zoom}
                x={(keyDraft ?? activeKeyframeInfo.baseView).x}
                y={(keyDraft ?? activeKeyframeInfo.baseView).y}
                canRemove={activeKeyframeInfo.activeKey !== null}
                disabled={busy}
                onPreview={handlePreviewKeyframe}
                onCommit={handleCommitKeyframe}
                onCancel={handleCancelKeyframe}
                onRemove={handleRemoveKeyframe}
                onClose={handleCloseKeyframe}
              />
            )}

            {toolBarMode === 'main' && selectedClip !== null && !keyframeSheetOpen && (
              <ClipToolBar
                disabled={busy}
                canSplit={canSplitSelected}
                canTransition={canTransitionSelected}
                canDelete={canDeleteSelected}
                hasEdit={hasClipEdit}
                transitionActive={
                  transitionTargetClip !== null &&
                  transitionTargetClip.id === selectedClip.id
                }
                speedActive={
                  speedSheetTarget?.kind === 'video' &&
                  speedSheetTarget.id === selectedClip.id
                }
                onBack={() => {
                  setSelectedClipId(null);
                  setTransitionClipId(null);
                  setSpeedSheetTarget(null);
                  setSpeedError(null);
                  setKeyframeOpen(false);
                  setKeyframeLocalT(null);
                  setKeyDraft(null);
                }}
                onSplit={() => {
                  if (busy || !selectedClip) return;
                  const res = onApplyClipOps({
                    kind: 'split',
                    clipId: selectedClip.id,
                    playheadTimeSec: liveTimeRef.current,
                  });
                  if (res && res.selectedClipId) {
                    setKeyframeOpen(false);
                    setKeyframeLocalT(null);
                    setKeyDraft(null);
                    setSelectedClipId(res.selectedClipId);
                  }
                }}
                onOpenSpeed={() => {
                  if (busy || !selectedClip) return;
                  handleTimelinePauseRequest();
                  setTransitionClipId(null);
                  setKeyframeOpen(false);
                  setKeyframeLocalT(null);
                  setKeyDraft(null);
                  setSpeedError(null);
                  setSpeedSheetTarget({ kind: 'video', id: selectedClip.id });
                }}
                onOpenTransition={() => {
                  if (busy || !selectedClip || selectedClipIndex <= 0) return;
                  handleTimelinePauseRequest();
                  setSpeedSheetTarget(null);
                  setSpeedError(null);
                  setKeyframeOpen(false);
                  setKeyframeLocalT(null);
                  setKeyDraft(null);
                  setTransitionClipId(selectedClip.id);
                }}
                onDelete={() => {
                  if (busy || !selectedClip) return;
                  const res = onApplyClipOps({
                    kind: 'delete',
                    clipId: selectedClip.id,
                  });
                  if (res) {
                    setTransitionClipId(null);
                    setKeyframeOpen(false);
                    setKeyframeLocalT(null);
                    setKeyDraft(null);
                    setSelectedClipId(res.selectedClipId ?? null);
                    const nextDur = res.spec.edit?.clips?.length
                      ? getEffectiveClips(res.spec).reduce((sum, c) => sum + c.dur, 0)
                      : getSpecDurationSec(res.spec);
                    if (liveTimeRef.current > nextDur) {
                      handleTimelineSeek(Math.max(0, nextDur));
                    }
                  }
                }}
                onResetAll={() => {
                  if (busy || !hasClipEdit) return;
                  const res = onApplyClipOps({ kind: 'reset_all' });
                  if (res) {
                    setTransitionClipId(null);
                    setKeyframeOpen(false);
                    setKeyframeLocalT(null);
                    setKeyDraft(null);
                    setSelectedClipId(null);
                  }
                }}
              />
            )}

            {toolBarMode === 'main' && selectedClip === null && (
              <EditorToolbar
                disabled={busy}
                fixActive={fixMode}
                captionsActive={false}
                voiceActive={activeToolSheet === 'voice'}
                onOpenCaptions={() => {
                  cancelCaptionReplay();
                  clearCaptionHint();
                  setLookDraft(null);
                  setSelectedClipId(null);
                  setTransitionClipId(null);
                  setPanelTimeSec(liveTimeRef.current);
                  setActiveVoiceTool(null);
                  setToolBarMode('captions');
                }}
                onOpenVoice={() => {
                  cancelCaptionReplay();
                  clearCaptionHint();
                  setLookDraft(null);
                  setSelectedClipId(null);
                  setSelectedCaptionLine(null);
                  setTransitionClipId(null);
                  setActiveCaptionTool(null);
                  setEditingCaptionText(false);
                  setToolBarMode('voice');
                }}
                onOpenFix={() => {
                  cancelCaptionReplay();
                  clearCaptionHint();
                  setLookDraft(null);
                  setSelectedClipId(null);
                  setSelectedCaptionLine(null);
                  setTransitionClipId(null);
                  setToolBarMode('main');
                  setActiveCaptionTool(null);
                  setActiveVoiceTool(null);
                  setEditingCaptionText(false);
                  onEnterFix();
                }}
              />
            )}

            {toolBarMode === 'captions' && activeCaptionTool !== 'basic' && (
              <CaptionToolBar
                activeTool={activeCaptionTool}
                captionsVisible={captionsVisible}
                captionSelected={validSelectedCaptionLine !== null}
                canSplit={splitCaptionCheck.ok}
                splitHint={splitCaptionCheck.ok ? undefined : splitCaptionCheck.hint}
                disabled={busy}
                onBack={() => {
                  cancelCaptionReplay();
                  clearCaptionHint();
                  if (activeCaptionTool === 'edit' && noticeShownOnceRef.current) {
                    setShowResetNotice(false);
                  }
                  setLookDraft(null);
                  setSelectedCaptionLine(null);
                  setActiveCaptionTool(null);
                  setEditingCaptionText(false);
                  setToolBarMode('main');
                }}
                onSelectTool={(nextTool) => {
                  cancelCaptionReplay();
                  clearCaptionHint();
                  setLookDraft(null);
                  const curT = liveTimeRef.current;
                  setPanelTimeSec(curT);
                  if (activeCaptionTool === 'edit' && nextTool !== 'edit' && noticeShownOnceRef.current) {
                    setShowResetNotice(false);
                  }
                  if (nextTool === 'edit' && activeCaptionTool !== 'edit') {
                    if (noticeShownOnceRef.current) {
                      setShowResetNotice(false);
                    } else {
                      noticeShownOnceRef.current = true;
                    }
                    if (validSelectedCaptionLine === null) {
                      const picked = pickCurrentLineIndex(captionLines, curT);
                      if (picked !== null) setSelectedCaptionLine(picked);
                    }
                  }
                  if (nextTool === 'basic' || nextTool === 'anim') {
                    seekToNearestWordIfNeeded(curT);
                  }
                  setEditingCaptionText(false);
                  setActiveCaptionTool((cur) => (cur === nextTool ? null : nextTool));
                }}
                onSplit={() => {
                  if (busy || validSelectedCaptionLine === null) return;
                  const check = canSplitCaptionLine(
                    spec.captions.words,
                    validSelectedCaptionLine,
                    liveTimeRef.current
                  );
                  if (!check.ok) {
                    showCaptionHint(check.hint);
                    return;
                  }
                  clearCaptionHint();
                  onApplyCaptionOps(
                    [
                      {
                        op: 'split',
                        lineIndex: validSelectedCaptionLine,
                        playheadTimeSec: liveTimeRef.current,
                      },
                    ],
                    'Split caption',
                    { showToast: false, seek: false }
                  );
                }}
                onSplitDisabledTap={(hint) => {
                  showCaptionHint(hint);
                }}
                onDelete={() => {
                  if (busy || validSelectedCaptionLine === null) return;
                  clearCaptionHint();
                  const delIdx = validSelectedCaptionLine;
                  setSelectedCaptionLine(null);
                  setEditingCaptionText(false);
                  if (activeCaptionTool === 'edit' || activeCaptionTool === 'timing') {
                    setActiveCaptionTool(null);
                  }
                  onApplyCaptionOps(
                    [{ op: 'remove', lineIndex: delIdx }],
                    'Delete caption',
                    { showToast: true, seek: false }
                  );
                }}
                onToggleVisible={() => {
                  cancelCaptionReplay();
                  clearCaptionHint();
                  setLookDraft(null);
                  const nextMode = captionsVisible ? 'none' : 'words';
                  onApplyCaptionOps(
                    [{ op: 'mode', mode: nextMode }],
                    nextMode === 'none' ? 'Hide captions' : 'Show captions',
                    { showToast: false, coalesceKey: 'cap_mode', seek: false }
                  );
                }}
              />
            )}
          </div>

          {(styleSheetOpen || editSheetOpen) && activeCaptionTool !== null && (
            <CaptionToolPanel
              tool={activeCaptionTool}
              spec={effectiveSpec}
              currentTimeSec={panelTimeSec}
              durationSec={baseDurationSec}
              selectedLineIndex={validSelectedCaptionLine}
              hasCaptionAtPlayhead={activeCaptionAtPlayhead !== null}
              disabled={busy}
              showResetNotice={showResetNotice}
              sheetTopBarHeightPx={sheetViewport.topBarH}
              sheetContainerHeightPx={sheetViewport.containerH}
              onSelectLine={(lineIdx, t0) => {
                setSelectedCaptionLine(lineIdx);
                handleTimelinePauseRequest();
                handleTimelineSeek(t0);
              }}
              onApplyOps={handleCaptionPanelApplyOps}
              onPreviewLook={handlePreviewCaptionLook}
              onEditingTextChange={setEditingCaptionText}
              onCloseStyleSheet={() => {
                cancelCaptionReplay();
                setLookDraft(null);
                setActiveCaptionTool(null);
              }}
              onCloseEditSheet={() => {
                cancelCaptionReplay();
                setEditingCaptionText(false);
                setActiveCaptionTool(null);
              }}
              isVideoPlaying={playing}
              onReplayCaption={handleReplayCaption}
              projectLanguage={plan.language}
            />
          )}

          {toolBarMode === 'voice' && (
            <VoiceToolBar
              hasVoice={hasVoice}
              voiceClipSelected={validSelectedVoiceClip !== null}
              hasVoiceEdit={hasVoiceEdit}
              allVoiceDeleted={allVoiceDeleted}
              canSplit={splitVoiceCheck.ok}
              splitHint={splitVoiceCheck.ok ? undefined : splitVoiceCheck.hint}
              activeTool={effectiveVoiceTool}
              speedActive={
                speedSheetTarget?.kind === 'voice' &&
                validSelectedVoiceClip !== null &&
                speedSheetTarget.id === validSelectedVoiceClip.id
              }
              disabled={busy}
              onBack={() => {
                clearVoiceHint();
                setSelectedVoiceClipId(null);
                setActiveVoiceTool(null);
                setSpeedSheetTarget(null);
                setSpeedError(null);
                setToolBarMode('main');
              }}
              onSelectTool={(nextTool) => {
                clearVoiceHint();
                setSpeedSheetTarget(null);
                setSpeedError(null);
                setActiveVoiceTool((cur) => (cur === nextTool ? null : nextTool));
              }}
              onOpenSpeed={() => {
                if (busy || !validSelectedVoiceClip) return;
                handleTimelinePauseRequest();
                clearVoiceHint();
                setActiveVoiceTool(null);
                setSpeedError(null);
                setSpeedSheetTarget({ kind: 'voice', id: validSelectedVoiceClip.id });
              }}
              onSplit={() => {
                if (busy || !validSelectedVoiceClip || !onApplyVoiceClipOp) return;
                const check = canSplitVoiceClip(
                  spec,
                  validSelectedVoiceClip.id,
                  liveTimeRef.current,
                  effectiveVoiceFileDur
                );
                if (!check.ok) {
                  showVoiceHint(check.hint);
                  return;
                }
                clearVoiceHint();
                const res = onApplyVoiceClipOp(
                  {
                    kind: 'split',
                    voiceClipId: validSelectedVoiceClip.id,
                    playheadTimeSec: liveTimeRef.current,
                  },
                  maxVoiceTimelineSec,
                  effectiveVoiceFileDur
                );
                if (res && res.selectedVoiceClipId) {
                  setSelectedVoiceClipId(res.selectedVoiceClipId);
                }
              }}
              onSplitDisabledTap={(hint) => {
                showVoiceHint(hint);
              }}
              onDelete={() => {
                if (busy || !validSelectedVoiceClip || !onApplyVoiceClipOp) return;
                clearVoiceHint();
                const delId = validSelectedVoiceClip.id;
                setSelectedVoiceClipId(null);
                setActiveVoiceTool(null);
                setSpeedSheetTarget(null);
                setSpeedError(null);
                onApplyVoiceClipOp(
                  { kind: 'delete', voiceClipId: delId },
                  maxVoiceTimelineSec,
                  effectiveVoiceFileDur
                );
              }}
              onResetVoice={() => {
                if (busy || !hasVoiceEdit || !onApplyVoiceClipOp) return;
                clearVoiceHint();
                setSelectedVoiceClipId(null);
                setActiveVoiceTool(null);
                setSpeedSheetTarget(null);
                setSpeedError(null);
                onApplyVoiceClipOp(
                  { kind: 'reset_voice' },
                  maxVoiceTimelineSec,
                  effectiveVoiceFileDur
                );
              }}
              onOpenVoice={() => {
                onOpenVoiceSheet();
              }}
              onRequestRemove={() => setRemoveVoiceConfirmOpen(true)}
            />
          )}
          <TransitionSheet
            key={transitionTargetClip?.id ?? 'closed'}
            open={transitionTargetClip !== null}
            selectedType={transitionSelectedType}
            selectedDur={transitionSelectedDur}
            maxDur={transitionMaxDur}
            disabled={busy}
            onSelectType={handleSelectTransitionType}
            onChangeDuration={handleChangeTransitionDuration}
            onApplyToAll={handleApplyTransitionToAll}
            onClose={() => setTransitionClipId(null)}
          />
          <SpeedSheet
            open={activeSpeedTarget !== null}
            kind={activeSpeedTarget?.kind ?? 'video'}
            currentSpeed={
              speedApplyToAll
                ? spec.edit?.globalSpeed ?? 1
                : activeSpeedTarget?.speed ?? 1
            }
            currentChangePitch={activeSpeedTarget?.changePitch ?? false}
            applyToAll={speedApplyToAll}
            baseDurationSec={
              speedApplyToAll
                ? Math.round(
                    editedVideoDurationSec * normalizeClipSpeed(spec.edit?.globalSpeed) * 10000
                  ) / 10000
                : activeSpeedTarget?.sourceDur ?? 0
            }
            computeProjectedDuration={(nextSpeed, applyAll) => {
              if (!activeSpeedTarget) return 0;
              return previewSpeedDuration({
                clipSourceDurSec: activeSpeedTarget.sourceDur,
                currentSpeed: activeSpeedTarget.speed,
                nextSpeed,
                totalDurationSec: editedVideoDurationSec,
                applyToAll: applyAll,
                globalSpeedBaseline: spec.edit?.globalSpeed ?? 1,
              }).afterSec;
            }}
            processingAudio={voicePreparing}
            error={speedError}
            disabled={busy}
            onToggleApplyToAll={(next) => {
              setSpeedApplyToAll(next);
              setSpeedError(null);
            }}
            onCommit={({ speed, changePitch, applyAll }) => {
              if (!activeSpeedTarget || !onApplySpeedOp) return;
              const res = applyAll
                ? onApplySpeedOp({
                    kind: 'all',
                    speed,
                    changePitch: activeSpeedTarget.kind === 'voice' ? changePitch : undefined,
                    voiceDurationSec: effectiveVoiceFileDur,
                  })
                : activeSpeedTarget.kind === 'video'
                  ? onApplySpeedOp({
                      kind: 'video',
                      clipId: activeSpeedTarget.id,
                      speed,
                    })
                  : onApplySpeedOp({
                      kind: 'voice',
                      voiceClipId: activeSpeedTarget.id,
                      speed,
                      changePitch,
                      voiceDurationSec: effectiveVoiceFileDur,
                    });
              if (res && !res.ok) {
                setSpeedError(res.error);
              } else {
                setSpeedError(null);
              }
            }}
            onClose={() => {
              setSpeedSheetTarget(null);
              setSpeedError(null);
            }}
          />
        </>
      )}

      {/* AI Edit chat drawer / side panel */}
      <AiEditPanel
        open={aiPanelOpen}
        items={chatItems}
        activeState={activeChatState}
        draft={aiEditInput}
        starterIdeas={starterIdeas}
        starterIdeasLoading={starterIdeasLoading}
        followUpIdeas={followUpIdeas}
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
        onRequestStarterIdeas={onRequestStarterIdeas}
        onClose={closeAiPanel}
      />

      <ConfirmBottomSheet
        open={removeVoiceConfirmOpen}
        title="Remove the voice?"
        description="Captions stay."
        confirmLabel="Remove"
        cancelLabel="Cancel"
        destructive
        busy={busy}
        onCancel={() => setRemoveVoiceConfirmOpen(false)}
        onConfirm={() => {
          setRemoveVoiceConfirmOpen(false);
          setActiveVoiceTool(null);
          onRemoveVoice();
        }}
      />
    </div>
  );
}
