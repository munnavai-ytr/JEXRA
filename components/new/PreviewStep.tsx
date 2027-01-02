'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Crosshair,
  Download,
  FileText,
  Film,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  createRegistry,
  getOutputDurationSec,
  locateTime,
  registerCoreModules,
  resolveClips,
  type FrameState,
  type VideoSpec,
} from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  buildFixContext,
  buildRecentChatTurns,
  buildSeekBarMarkers,
  buildUserReport,
  changeKindLabel,
  computeEditIdeasContextHash,
  decideComposerSubmitRoute,
  editIdeasStorageKey,
  findNearbyCaptionAt,
  formatSelectionTag,
  friendlyObjectLabel,
  getEditMessages,
  hasWholeVideoVoiceChange,
  parseStoredEditIdeas,
  rectToPercentBox,
  serializeStoredEditIdeas,
  type CaptionEditOp,
  type ChangeLogEntry,
  type EditChatEvent,
  type FixContext,
  type NormalizedRect,
  type RecentChatTurn,
  type RegionHit,
  type RegionSelection,
  type SeekBarMarker,
} from '@/lib/edit';
import type { ClipOp, ClipOpResult } from '@/lib/editor/clipOps';
import type { VoiceClipOp, VoiceClipOpResult } from '@/lib/editor/voiceClipOps';
import type { ExportTier } from '@/lib/export';
import type { StoredBuildMeta } from '@/lib/newProject/projectVideo';
import {
  previewMenuItems,
  type PreviewMenuItemId,
} from '@/lib/newProject/previewMenu';
import type { PostBuildVoiceState } from '@/lib/newProject/postBuildVoice';
import type {
  ElevenLabsConnectionMeta,
  SavedVoicePref,
} from '@/lib/connections/useConnectionsStore';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { readAdvancedPreviewEnabled } from '@/lib/gfx/advancedPreviewPref';
import { shouldSleepPreview } from '@/lib/gfx/previewSleep';
import { readPreviewSleepEnabled } from '@/lib/gfx/previewSleepPref';
import { useAppStore } from '@/store/useAppStore';
import { ChangeSheet, type ChangeSheetState } from './ChangeSheet';
import { EditVoiceSheet } from './EditVoiceSheet';
import { ExportSheet } from './ExportSheet';
import { ReportSheet } from './ReportSheet';
import { EditorScreen } from './editor/EditorScreen';
import { useEditChat } from './editor/useEditChat';
import type {
  AiVoiceErrorState,
  GenerateAiVoiceRequest,
  VoiceErrorState,
  VoiceProcessingStage,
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
            maxHeight: 'min(42dvh, 400px)',
            maxWidth: 'calc(min(42dvh, 400px) * 9 / 16)',
          }}
        >
          <Film className="w-5 h-5 text-[var(--jx-accent)]" />
          <span>Loading 3D preview…</span>
        </div>
      </div>
    ),
  }
);

type EditorToolSheet = 'voice' | null;

interface PreviewStepProps {
  plan: VideoPlan;
  spec: VideoSpec;
  buildMeta?: StoredBuildMeta;
  changeLog?: ChangeLogEntry[];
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
  redoCount: number;
  canRedo: boolean;
  lastRedoLabel?: string;
  historyBusy?: boolean;
  previewSeekBeatId?: string;
  previewSeekNonce?: number;
  onAiEditInputChange: (val: string) => void;
  onAskAiEdit: (
    requestText: string,
    fixContext?: FixContext,
    recentTurns?: RecentChatTurn[]
  ) => void;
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
  ) => import('@/lib/editor/speedOps').SpeedOpResult | null;
  onBeforeExport?: () => void | Promise<void>;
  onCloseChangeSheet: () => void;
  onCancelChangeSheet: () => void;
  onClarifyAnswer: (answer: string, recentTurns?: RecentChatTurn[]) => void;
  onApplyChangeSheet: () => void;
  onRetryChangeSheet: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
  onUndoLastChange: () => void;
  onRedo: () => void;
  onOpenChangeSheetForRedo?: (beatId: string, instruction: string) => void;
  onOpenChangeSheetForRegenerateAll?: () => void;
  onRetryPostBuildVoice: () => void;
  onDismissPostBuildVoice: () => void;
  onAttachVoice: (file: File) => void;
  onResyncVoice: () => void;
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
  onGenerateStarterEditIdeas?: (signal: AbortSignal) => Promise<string[]>;
  onRegisterEditEventListener?: (
    listener: ((event: EditChatEvent) => void) | null
  ) => void;
}

function renderMenuIcon(id: PreviewMenuItemId) {
  switch (id) {
    case 'fix_mistake':
      return <Crosshair className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'edit_plan':
      return <Pencil className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'report':
      return <FileText className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
    case 'new_idea':
      return <Plus className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />;
  }
}

function findSceneIndexAtTime(spec: VideoSpec, t: number): number {
  return locateTime(spec, t).sceneIndex;
}

function readStoredStarterIdeas(scopeId: string, expectedHash: string): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseStoredEditIdeas(
      window.localStorage.getItem(editIdeasStorageKey(scopeId)),
      expectedHash
    );
  } catch {
    return null;
  }
}

function writeStoredStarterIdeas(
  scopeId: string,
  hash: string,
  ideas: readonly string[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload = serializeStoredEditIdeas(hash, ideas);
    if (payload) {
      window.localStorage.setItem(editIdeasStorageKey(scopeId), payload);
    }
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function PreviewStep({
  plan,
  spec,
  buildMeta,
  changeLog,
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
  redoCount,
  canRedo,
  lastRedoLabel,
  historyBusy = false,
  previewSeekBeatId,
  previewSeekNonce,
  onAiEditInputChange,
  onAskAiEdit,
  onApplyCaptionOps,
  onApplyClipOps,
  onApplyVoiceClipOp,
  onApplySpeedOp,
  onBeforeExport,
  onCloseChangeSheet,
  onCancelChangeSheet,
  onClarifyAnswer,
  onApplyChangeSheet,
  onRetryChangeSheet,
  onOpenModelPicker,
  onSwitchModel,
  onUndoLastChange,
  onRedo,
  onRetryPostBuildVoice,
  onDismissPostBuildVoice,
  onAttachVoice,
  onResyncVoice,
  onVoiceSyncChange,
  onVoiceFadeChange,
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
  projectScopeId,
  onGenerateStarterEditIdeas,
  onRegisterEditEventListener,
}: PreviewStepProps) {
  const isAdmin = useAppStore((s) => s.isAdminSessionActive);
  const editChat = useEditChat(projectScopeId ?? 'draft');

  const registry = useMemo(() => {
    const r = createRegistry();
    registerCoreModules(r);
    return r;
  }, []);

  const [exporting, setExporting] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const [sessionExportQuality, setSessionExportQuality] = useState<ExportTier | undefined>(undefined);
  const [editorOpen, setEditorOpen] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [chatRequestActive, setChatRequestActive] = useState(false);
  const [editorToolSheet, setEditorToolSheet] = useState<EditorToolSheet>(null);
  const [openAiSheetNonce, setOpenAiSheetNonce] = useState(0);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState<PreviewMenuItemId | null>(null);
  const [fixMode, setFixMode] = useState(false);
  const [selection, setSelection] = useState<RegionSelection | null>(null);
  const selectionInFlightRef = useRef<boolean>(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [localSeek, setLocalSeek] = useState<{ t: number; nonce: number } | undefined>(undefined);
  const [activeMarker, setActiveMarker] = useState<SeekBarMarker | null>(null);
  const [sleepPrefEnabled, setSleepPrefEnabled] = useState<boolean>(() =>
    readPreviewSleepEnabled()
  );
  const [advancedPreview, setAdvancedPreview] = useState<boolean>(() =>
    readAdvancedPreviewEnabled()
  );

  const [starterIdeasState, setStarterIdeasState] = useState<{
    hash: string;
    ideas: string[];
  }>({ hash: '', ideas: [] });
  const [starterIdeasLoading, setStarterIdeasLoading] = useState(false);
  const [followUpIdeas, setFollowUpIdeas] = useState<string[]>([]);

  const livePreviewTimeRef = useRef<number>(0);
  const localSeekNonceRef = useRef<number>(10_000);
  const chatRequestActiveRef = useRef<boolean>(false);
  const aiPanelOpenRef = useRef<boolean>(false);
  const pendingClarifyQuestionRef = useRef<string | null>(null);
  const starterIdeasAbortRef = useRef<AbortController | null>(null);
  const starterIdeasInFlightHashRef = useRef<string | null>(null);
  const attemptedIdeasHashRef = useRef<string | null>(null);
  const handleEditEventRef = useRef<(event: EditChatEvent) => void>(() => {});

  useEffect(() => {
    aiPanelOpenRef.current = aiPanelOpen;
  }, [aiPanelOpen]);

  useEffect(() => {
    return () => {
      starterIdeasAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (changeSheet !== null) return;
    chatRequestActiveRef.current = false;
    pendingClarifyQuestionRef.current = null;
    if (selectionInFlightRef.current) {
      selectionInFlightRef.current = false;
      Promise.resolve().then(() => {
        setSelection(null);
      });
    }
    Promise.resolve().then(() => {
      setChatRequestActive(false);
    });
  }, [changeSheet]);

  useEffect(() => {
    handleEditEventRef.current = (event: EditChatEvent) => {
      const fromChat = chatRequestActiveRef.current;
      switch (event.type) {
        case 'supersede':
          pendingClarifyQuestionRef.current = null;
          editChat.supersedePending();
          break;
        case 'clarify':
          if (fromChat) {
            if (event.understanding) {
              editChat.addAiText(event.understanding);
            }
            pendingClarifyQuestionRef.current = event.question;
          }
          break;
        case 'confirm':
          if (fromChat) {
            if (event.understanding) {
              editChat.addAiText(event.understanding);
            }
            editChat.addAiProposal({
              title: event.title,
              summary: event.summary,
              steps: event.steps,
              costLine: event.costLine,
              warnings: event.warnings,
              destructive: event.destructive,
              status: 'pending',
            });
            if (event.ideas && event.ideas.length > 0) {
              setFollowUpIdeas(event.ideas);
            }
          }
          break;
        case 'applied':
          if (event.autoApplied) {
            if (event.understanding) {
              editChat.addAiText(event.understanding);
            }
            editChat.addAiProposal({
              title: event.title,
              summary: event.summary ?? event.title,
              steps: event.steps,
              costLine: event.costLine ?? 'No rebuild · free',
              warnings: event.warnings ?? [],
              status: 'applied',
              undoable: event.undoable,
            });
          } else {
            editChat.markLatestPending({
              status: 'applied',
              undoable: event.undoable,
            });
          }
          if (event.notice) {
            editChat.addAiNotice(event.notice.tone, event.notice.text);
          }
          if (event.ideas && event.ideas.length > 0) {
            setFollowUpIdeas(event.ideas);
          }
          if (selectionInFlightRef.current) {
            selectionInFlightRef.current = false;
            setSelection(null);
          }
          break;
        case 'cancel':
          if (event.phase === 'routing') {
            if (fromChat) {
              editChat.addAiNotice('info', getEditMessages(plan.language).canceled);
            }
          } else {
            editChat.markLatestPending({ status: 'cancelled' });
          }
          break;
        case 'noop': {
          editChat.markLatestPending({ status: 'cancelled' });
          if (fromChat) {
            const msg = event.reason.startsWith('Nothing changed')
              ? event.reason
              : `Nothing changed — ${event.reason}`;
            editChat.addAiNotice('info', msg);
            if (event.ideas && event.ideas.length > 0) {
              setFollowUpIdeas(event.ideas);
            }
            if (aiPanelOpenRef.current) {
              onCloseChangeSheet();
            }
          }
          break;
        }
        case 'unsupported':
          if (fromChat) {
            editChat.addAiText(event.reason);
            if (event.ideas && event.ideas.length > 0) {
              setFollowUpIdeas(event.ideas);
            }
            if (aiPanelOpenRef.current) {
              onCloseChangeSheet();
            }
          }
          break;
        case 'blocked':
          if (fromChat) {
            editChat.addAiNotice('warn', event.reason);
            if (event.ideas && event.ideas.length > 0) {
              setFollowUpIdeas(event.ideas);
            }
            if (aiPanelOpenRef.current) {
              onCloseChangeSheet();
            }
          }
          break;
        case 'error':
          editChat.markLatestPending({ status: 'failed' });
          if (event.notice) {
            editChat.addAiNotice(event.notice.tone, event.notice.text);
          }
          if (selectionInFlightRef.current) {
            selectionInFlightRef.current = false;
            setSelection(null);
          }
          break;
        case 'undo':
          editChat.clearUndoableOnUndo(event.remainingUndoCount);
          break;
      }
    };
  }, [editChat, onCloseChangeSheet, plan.language]);

  useEffect(() => {
    if (!onRegisterEditEventListener) return;
    const forward = (ev: EditChatEvent) => {
      handleEditEventRef.current(ev);
    };
    onRegisterEditEventListener(forward);
    return () => {
      onRegisterEditEventListener(null);
    };
  }, [onRegisterEditEventListener]);

  useEffect(() => {
    const syncSleep = () => setSleepPrefEnabled(readPreviewSleepEnabled());
    const syncAdv = () => setAdvancedPreview(readAdvancedPreviewEnabled());
    window.addEventListener('jexra:previewsleep', syncSleep);
    window.addEventListener('jexra:advancedpreview', syncAdv);
    return () => {
      window.removeEventListener('jexra:previewsleep', syncSleep);
      window.removeEventListener('jexra:advancedpreview', syncAdv);
    };
  }, []);

  const totalDurationSec = useMemo(
    () => getOutputDurationSec(spec),
    [spec]
  );

  const externalSeekTo = useMemo(() => {
    if (!previewSeekBeatId || previewSeekNonce === undefined) return undefined;
    const idx = plan.beats.findIndex((b) => b.id === previewSeekBeatId);
    if (idx < 0) return undefined;
    const sceneId = spec.scenes[idx]?.id;
    const clips = sceneId ? resolveClips(spec) : null;
    if (clips && sceneId) {
      const match = clips.find((c) => c.sceneId === sceneId);
      if (match) return { t: match.start, nonce: previewSeekNonce };
    }
    let t = 0;
    for (let i = 0; i < idx; i += 1) {
      t += spec.scenes[i]?.dur ?? 0;
    }
    return { t, nonce: previewSeekNonce };
  }, [plan.beats, spec, previewSeekBeatId, previewSeekNonce]);

  const effectiveSeekTo = useMemo(() => {
    if (!localSeek) return externalSeekTo;
    if (!externalSeekTo) return localSeek;
    return localSeek.nonce >= externalSeekTo.nonce ? localSeek : externalSeekTo;
  }, [localSeek, externalSeekTo]);

  const applyingChange =
    changeSheet?.phase === 'routing' || changeSheet?.phase === 'applying';
  const busy =
    redoing || exporting || voiceProcessingStage !== null || applyingChange;

  const shouldSleep = shouldSleepPreview({
    userEnabled: sleepPrefEnabled,
    aiVoiceBusy: voiceProcessingStage === 'generating',
    voiceReading: voiceProcessingStage === 'reading' || voiceProcessingStage === 'matching',
    voicePickerOpen,
    exporting,
  });
  const shouldPausePreview =
    fixMode ||
    shouldSleep ||
    exporting ||
    redoing ||
    voiceProcessingStage !== null ||
    applyingChange ||
    exportSheetOpen ||
    editorToolSheet !== null;

  const currentIdeasHash = useMemo(
    () => computeEditIdeasContextHash(plan, spec.scenes),
    [plan, spec.scenes]
  );

  const starterIdeas = useMemo(() => {
    if (
      starterIdeasState.hash === currentIdeasHash &&
      starterIdeasState.ideas.length > 0
    ) {
      return starterIdeasState.ideas;
    }
    return readStoredStarterIdeas(projectScopeId ?? 'draft', currentIdeasHash) ?? [];
  }, [starterIdeasState, currentIdeasHash, projectScopeId]);

  const handleRequestStarterIdeas = useCallback(() => {
    if (!onGenerateStarterEditIdeas) return;
    const scope = projectScopeId ?? 'draft';
    const cached = readStoredStarterIdeas(scope, currentIdeasHash);
    if (cached && cached.length > 0) {
      setStarterIdeasState({ hash: currentIdeasHash, ideas: cached });
      return;
    }
    if (
      starterIdeasState.hash === currentIdeasHash &&
      starterIdeasState.ideas.length > 0
    ) {
      return;
    }
    if (
      starterIdeasInFlightHashRef.current === currentIdeasHash ||
      attemptedIdeasHashRef.current === currentIdeasHash
    ) {
      return;
    }
    starterIdeasAbortRef.current?.abort();
    const controller = new AbortController();
    starterIdeasAbortRef.current = controller;
    starterIdeasInFlightHashRef.current = currentIdeasHash;
    attemptedIdeasHashRef.current = currentIdeasHash;
    setStarterIdeasLoading(true);
    void onGenerateStarterEditIdeas(controller.signal)
      .then((ideas) => {
        if (controller.signal.aborted) return;
        if (ideas.length > 0) {
          writeStoredStarterIdeas(scope, currentIdeasHash, ideas);
          setStarterIdeasState({ hash: currentIdeasHash, ideas });
        }
      })
      .catch(() => {
        // Gracefully fall back to empty ideas
      })
      .finally(() => {
        if (starterIdeasInFlightHashRef.current === currentIdeasHash) {
          starterIdeasInFlightHashRef.current = null;
        }
        if (starterIdeasAbortRef.current === controller) {
          starterIdeasAbortRef.current = null;
        }
        setStarterIdeasLoading(false);
      });
  }, [
    onGenerateStarterEditIdeas,
    projectScopeId,
    currentIdeasHash,
    starterIdeasState,
  ]);

  const markers = useMemo(
    () => buildSeekBarMarkers(changeLog, totalDurationSec),
    [changeLog, totalDurationSec]
  );
  const showVoiceChangedChip = useMemo(
    () => hasWholeVideoVoiceChange(changeLog),
    [changeLog]
  );

  const activeSceneIndex = findSceneIndexAtTime(spec, currentTimeSec);
  const nearbyCaption = useMemo(
    () => findNearbyCaptionAt(spec.captions.words, currentTimeSec),
    [spec.captions.words, currentTimeSec]
  );

  const activeVoiceName = useMemo(() => {
    const langKey = (plan.language || 'en').toLowerCase();
    return elevenMeta.voiceByLanguage[langKey]?.voiceName;
  }, [plan.language, elevenMeta.voiceByLanguage]);

  const userReport = useMemo(
    () =>
      buildUserReport(plan, spec, buildMeta, changeLog, {
        voiceName: activeVoiceName,
        includeTechnical: isAdmin,
      }),
    [plan, spec, buildMeta, changeLog, activeVoiceName, isAdmin]
  );

  const menuItems = useMemo(
    () =>
      previewMenuItems({
        busy,
        hasBuildMeta: Boolean(buildMeta),
        sceneCount: spec.scenes.length,
        hasVoice: Boolean(spec.audio.voice),
        hasUndo: undoCount > 0,
        lastUndoLabel,
        captionsOn: spec.captions.mode === 'words',
        changeCount: changeLog?.length ?? 0,
      }),
    [
      busy,
      buildMeta,
      spec.scenes.length,
      spec.audio.voice,
      spec.captions.mode,
      undoCount,
      lastUndoLabel,
      changeLog?.length,
    ]
  );

  const menuItemById = useMemo(
    () => new Map(menuItems.map((m) => [m.id, m])),
    [menuItems]
  );

  const disabledEditReason = exporting
    ? 'Export in progress'
    : voiceProcessingStage !== null
      ? 'Finish updating voice before making changes.'
      : redoing
        ? 'Applying change…'
        : undefined;

  const issueLocalSeek = useCallback((t: number) => {
    localSeekNonceRef.current += 1;
    setLocalSeek({ t, nonce: localSeekNonceRef.current });
  }, []);

  const openEditor = useCallback(
    (withFix: boolean) => {
      if (exporting) return;
      const t = livePreviewTimeRef.current;
      setCurrentTimeSec(t);
      issueLocalSeek(t);
      setFixMode(withFix);
      setSelection(null);
      selectionInFlightRef.current = false;
      setEditorOpen(true);
    },
    [exporting, issueLocalSeek]
  );

  const closeEditor = useCallback(
    (latestTimeSec: number) => {
      livePreviewTimeRef.current = latestTimeSec;
      setCurrentTimeSec(latestTimeSec);
      issueLocalSeek(latestTimeSec);
      setFixMode(false);
      setSelection(null);
      selectionInFlightRef.current = false;
      setEditorToolSheet(null);
      setAiPanelOpen(false);
      setEditorOpen(false);
    },
    [issueLocalSeek]
  );

  const handleChatClarifyAnswer = useCallback(
    (answer: string) => {
      const recentTurns = buildRecentChatTurns(editChat.items);
      chatRequestActiveRef.current = true;
      setChatRequestActive(true);
      setFollowUpIdeas([]);
      const q = pendingClarifyQuestionRef.current;
      if (q) {
        editChat.addAiText(q);
        pendingClarifyQuestionRef.current = null;
      }
      editChat.addUser(answer);
      onClarifyAnswer(answer, recentTurns);
    },
    [editChat, onClarifyAnswer]
  );

  const handleChatSubmitPrompt = useCallback(
    (text: string) => {
      const route = decideComposerSubmitRoute(changeSheet?.phase, text);
      if (route.kind === 'clarify_answer') {
        handleChatClarifyAnswer(route.answer);
        return;
      }
      const recentTurns = buildRecentChatTurns(editChat.items);
      chatRequestActiveRef.current = true;
      setChatRequestActive(true);
      setFollowUpIdeas([]);
      if (selection) {
        selectionInFlightRef.current = true;
        const primary = selection.isTap ? selection.objects[0] : undefined;
        const fixCtx = buildFixContext({
          sceneIndex: selection.sceneIndex,
          timeSec: selection.timeSec,
          category: 'other',
          note: text,
          nearbyCaption: selection.nearbyCaption,
          ...(primary
            ? {
                pick: {
                  nodeId: primary.nodeId,
                  label: friendlyObjectLabel(primary.label),
                  nx: selection.rect.nx0,
                  ny: selection.rect.ny0,
                },
              }
            : {
                picks: selection.objects.map((o) => ({
                  nodeId: o.nodeId,
                  label: friendlyObjectLabel(o.label),
                  nx: (selection.rect.nx0 + selection.rect.nx1) / 2,
                  ny: (selection.rect.ny0 + selection.rect.ny1) / 2,
                })),
                region: rectToPercentBox(selection.rect),
              }),
        });
        editChat.addUser(text, formatSelectionTag(selection.objects));
        onAskAiEdit(text, fixCtx, recentTurns);
        return;
      }
      editChat.addUser(text);
      onAskAiEdit(text, undefined, recentTurns);
    },
    [changeSheet?.phase, editChat, handleChatClarifyAnswer, onAskAiEdit, selection]
  );

  const handlePreviewFrame = useCallback((frame: FrameState) => {
    livePreviewTimeRef.current = frame.t;
  }, []);

  const handlePick = useCallback(
    (hit: { nodeId: string; label: string } | null, nx: number, ny: number) => {
      setSelection({
        rect: { nx0: nx, ny0: ny, nx1: nx, ny1: ny },
        objects: hit ? [{ nodeId: hit.nodeId, label: hit.label }] : [],
        sceneIndex: activeSceneIndex,
        timeSec: currentTimeSec,
        nearbyCaption,
        isTap: true,
      });
      selectionInFlightRef.current = false;
      setFixMode(false);
      setAiPanelOpen(true);
      setOpenAiSheetNonce((n) => n + 1);
    },
    [activeSceneIndex, currentTimeSec, nearbyCaption]
  );

  const handleAdjustSelection = useCallback(
    (rect: NormalizedRect, hits: RegionHit[]) => {
      if (busy) return;
      setSelection((prev) =>
        prev
          ? {
              ...prev,
              rect,
              objects: hits,
              isTap: false,
            }
          : null
      );
    },
    [busy]
  );

  const handlePickRegion = useCallback(
    (result: { rect: NormalizedRect; hits: RegionHit[] }) => {
      setSelection({
        rect: result.rect,
        objects: result.hits,
        sceneIndex: activeSceneIndex,
        timeSec: currentTimeSec,
        nearbyCaption,
        isTap: false,
      });
      selectionInFlightRef.current = false;
      setFixMode(false);
      setAiPanelOpen(true);
      setOpenAiSheetNonce((n) => n + 1);
    },
    [activeSceneIndex, currentTimeSec, nearbyCaption]
  );

  const openMenuAction = (id: PreviewMenuItemId) => {
    setMoreMenuOpen(false);
    if (id === 'fix_mistake') {
      openEditor(true);
      return;
    }
    setActiveSheet(id);
  };

  const handleEditMyRequest = (requestText: string) => {
    onCloseChangeSheet();
    onAiEditInputChange(requestText);
    if (!editorOpen) {
      openEditor(false);
    }
    setAiPanelOpen(true);
    setOpenAiSheetNonce((n) => n + 1);
  };

  const editPlanItem = menuItemById.get('edit_plan')!;
  const newIdeaItem = menuItemById.get('new_idea')!;
  const displayedExportQuality: ExportTier = sessionExportQuality ?? 'medium';
  const showChangeSheet = !(editorOpen && aiPanelOpen && chatRequestActive);
  const aiPendingInChat =
    chatRequestActive &&
    (changeSheet?.phase === 'confirm' || changeSheet?.phase === 'clarify');

  return (
    <div
      className={`space-y-3 pb-2 ${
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
              Updating video…
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="More options"
          onClick={() => setMoreMenuOpen(true)}
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 shrink-0 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <MoreHorizontal className="w-4 h-4" />
          <span>More</span>
        </button>
      </div>

      {/* GPU SAFETY: At most ONE VideoPreviewPlayer (one WebGL context) is mounted at any moment.
          When editorOpen is true, Preview's player is unmounted and replaced by a lightweight placeholder
          while EditorScreen mounts the single active player. Closing Editor remounts Preview at the same time. */}
      {!editorOpen ? (
        <VideoPreviewPlayer
          spec={spec}
          registry={registry}
          quality="medium"
          seekTo={effectiveSeekTo}
          voiceUrl={voiceMissing ? null : voiceUrl}
          voiceGain={spec.audio.voice?.gain ?? 1}
          voiceOffsetSec={spec.audio.voice?.offsetSec ?? 0}
          voiceFadeInSec={spec.audio.voice?.fadeInSec ?? 0}
          voiceFadeOutSec={spec.audio.voice?.fadeOutSec ?? 0}
          forcePause={shouldPausePreview}
          sleep={shouldSleep}
          minimalControls={!advancedPreview}
          maxVideoHeight="min(42dvh, 400px)"
          markers={markers}
          showVoiceChangedChip={showVoiceChangedChip}
          onMarkerClick={(marker) => setActiveMarker(marker)}
          onFrame={handlePreviewFrame}
          onTimeChange={(t) => {
            livePreviewTimeRef.current = t;
            setCurrentTimeSec(t);
          }}
        />
      ) : (
        <div className="w-full flex justify-center" aria-hidden="true">
          <div
            className="w-full aspect-[9/16] rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
            style={{
              maxHeight: 'min(42dvh, 400px)',
              maxWidth: 'calc(min(42dvh, 400px) * 9 / 16)',
            }}
          />
        </div>
      )}

      {/* Selected seek-bar marker card */}
      {activeMarker && !editorOpen && (
        <div className="rounded-xl bg-[var(--jx-surface)] border border-rose-500/30 px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs">
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-[var(--jx-text)] truncate">
              {activeMarker.entry.title}{' '}
              <span className="text-[10px] font-medium text-rose-500">
                {changeKindLabel(activeMarker.entry.kind)}
              </span>
            </p>
            {activeMarker.entry.request && (
              <p className="text-[11px] text-[var(--jx-text-2)] break-words">
                {activeMarker.entry.request}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveMarker(null);
                setActiveSheet('report');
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
            className="p-1 rounded-md text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Try again</span>
            </button>
            <button
              type="button"
              onClick={onDismissPostBuildVoice}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
            >
              Continue without voice
            </button>
          </div>
        </section>
      )}

      {/* Preview v2 primary bottom actions: sticky just above mobile bottom nav */}
      <div
        className="sticky z-20 -mx-1 px-1 pt-2 pb-1 bg-[var(--jx-page)] space-y-1.5"
        style={{
          bottom: 'calc(64px + env(safe-area-inset-bottom))',
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={exporting}
            onClick={() => openEditor(false)}
            className="h-[46px] rounded-xl bg-transparent border border-[var(--jx-border)] text-[14px] font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Pencil className="w-4 h-4 text-[var(--jx-text)]" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void onBeforeExport?.();
              setExportSheetOpen(true);
            }}
            className="h-[46px] rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[14px] font-semibold inline-flex items-center justify-center gap-2 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Download className="w-4 h-4" />
            <span>Export</span>
          </button>
        </div>
        {exporting && (
          <p className="text-center text-[11px] text-[var(--jx-text-3)]">
            Export in progress
          </p>
        )}
      </div>

      {/* Full-screen Editor overlay (z-40 above app bottom nav) */}
      {editorOpen && (
        <EditorScreen
          plan={plan}
          spec={spec}
          registry={registry}
          changeLog={changeLog}
          voiceUrl={voiceUrl}
          voicePeaks={voicePeaks}
          voiceMissing={voiceMissing}
          durationSec={totalDurationSec}
          initialTimeSec={currentTimeSec}
          seekTo={effectiveSeekTo}
          forcePause={shouldPausePreview}
          sleep={shouldSleep}
          minimalControls={!advancedPreview}
          markers={markers}
          showVoiceChangedChip={showVoiceChangedChip}
          undoCount={undoCount}
          lastUndoLabel={lastUndoLabel}
          redoCount={redoCount}
          canRedo={canRedo}
          lastRedoLabel={lastRedoLabel}
          historyBusy={historyBusy}
          exportQuality={displayedExportQuality}
          busy={busy}
          disabledEditReason={disabledEditReason}
          fixMode={fixMode}
          selection={selection}
          activeSceneIndex={activeSceneIndex}
          aiEditInput={aiEditInput}
          starterIdeas={starterIdeas}
          starterIdeasLoading={starterIdeasLoading}
          followUpIdeas={followUpIdeas}
          openAiSheetNonce={openAiSheetNonce}
          aiPanelOpen={aiPanelOpen}
          chatItems={editChat.items}
          activeChatState={chatRequestActive ? changeSheet : null}
          isAdmin={isAdmin}
          activeToolSheet={editorToolSheet}
          anySheetOpen={exportSheetOpen || moreMenuOpen || activeSheet !== null || changeSheet !== null}
          aiPending={aiPendingInChat}
          onAiPanelOpenChange={setAiPanelOpen}
          onClose={closeEditor}
          onUndo={onUndoLastChange}
          onRedo={onRedo}
          onOpenExport={() => {
            void onBeforeExport?.();
            setExportSheetOpen(true);
          }}
          onOpenVoiceSheet={() => setEditorToolSheet('voice')}
          onApplyCaptionOps={onApplyCaptionOps}
          onApplyClipOps={onApplyClipOps}
          onApplyVoiceClipOp={onApplyVoiceClipOp}
          onApplySpeedOp={onApplySpeedOp}
          onVoiceSyncChange={onVoiceSyncChange}
          onVoiceFadeChange={onVoiceFadeChange}
          onRemoveVoice={onRemoveVoice}
          onEnterFix={() => {
            setAiPanelOpen(false);
            setFixMode(true);
          }}
          onExitFix={() => {
            setFixMode(false);
          }}
          onPick={handlePick}
          onPickRegion={handlePickRegion}
          onAdjustSelection={handleAdjustSelection}
          onClearSelection={() => {
            selectionInFlightRef.current = false;
            setSelection(null);
          }}
          onSelectAgain={() => {
            setAiPanelOpen(false);
            setFixMode(true);
          }}
          onSeekTime={issueLocalSeek}
          onTimeChange={(t) => {
            livePreviewTimeRef.current = t;
            setCurrentTimeSec(t);
          }}
          onMarkerClick={(m) => setActiveMarker(m)}
          onOpenReport={() => setActiveSheet('report')}
          onAiEditInputChange={onAiEditInputChange}
          onAskAiEdit={handleChatSubmitPrompt}
          onClarifyAnswer={handleChatClarifyAnswer}
          onApplyProposal={onApplyChangeSheet}
          onCancelActive={onCancelChangeSheet}
          onCloseChangeSheet={onCloseChangeSheet}
          onRetryChangeSheet={onRetryChangeSheet}
          onOpenModelPicker={onOpenModelPicker}
          onSwitchModel={onSwitchModel}
          onClearChat={() => {
            editChat.clear();
            setFollowUpIdeas([]);
          }}
          onRequestStarterIdeas={handleRequestStarterIdeas}
        />
      )}

      {/* Hosted once above both Preview and Editor so exports stay alive across open/close */}
      <ExportSheet
        open={exportSheetOpen}
        exporting={exporting}
        plan={plan}
        spec={spec}
        registry={registry}
        projectScopeId={projectScopeId ?? 'draft'}
        voiceMissing={voiceMissing}
        disabled={redoing || voiceProcessingStage !== null || applyingChange}
        advancedDetails={advancedPreview}
        quality={displayedExportQuality}
        onQualityChange={setSessionExportQuality}
        onExportingChange={(nextExporting) => {
          if (nextExporting) {
            void onBeforeExport?.();
          }
          setExporting(nextExporting);
        }}
        onClose={() => setExportSheetOpen(false)}
      />

      {/* ⋯ More Menu Sheet (exactly 4 items) */}
      <BottomSheetFrame
        open={moreMenuOpen}
        title="More"
        subtitle="Tools for this video"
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
                className="w-full min-h-[56px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors hover:border-[var(--jx-accent)]/40 disabled:opacity-45"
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

      {/* Edit voice sheet (opened from Editor toolbar) */}
      <EditVoiceSheet
        open={editorToolSheet === 'voice'}
        plan={plan}
        spec={spec}
        fileName={buildMeta?.voiceFileName}
        voiceSource={buildMeta?.voiceSource}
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
        onClose={() => setEditorToolSheet(null)}
        onAttachFile={onAttachVoice}
        onResync={onResyncVoice}
        onRemove={onRemoveVoice}
        onClearError={onClearVoiceError}
        onConnectElevenLabs={onConnectElevenLabs}
        onRefreshElevenCatalog={onRefreshElevenCatalog}
        onSelectVoiceForLanguage={onSelectVoiceForLanguage}
        onGenerateAiVoice={onGenerateAiVoice}
        onCancelAiVoice={onCancelAiVoice}
        onClearAiVoiceError={onClearAiVoiceError}
        onSheetOpenChange={setVoicePickerOpen}
      />

      {/* Edit plan confirmation sheet */}
      <BottomSheetFrame
        open={activeSheet === 'edit_plan'}
        title={editPlanItem.label}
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
              {editPlanItem.confirmLabel}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-xs sm:text-sm text-[var(--jx-text)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 leading-relaxed">
            {editPlanItem.summary}
          </p>
          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
            Cost: {editPlanItem.costLine}
          </p>
        </div>
      </BottomSheetFrame>

      {/* Report sheet */}
      <ReportSheet
        open={activeSheet === 'report'}
        report={userReport}
        isAdmin={isAdmin}
        onClose={() => setActiveSheet(null)}
      />

      {/* New idea sheet */}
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
          <p className="text-xs sm:text-sm text-[var(--jx-text)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 leading-relaxed">
            {newIdeaItem.summary}
          </p>
          <p className="text-xs font-mono text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
            Cost: {newIdeaItem.costLine}
          </p>
        </div>
      </BottomSheetFrame>

      {/* Unified ChangeSheet for Fix-a-mistake, caption/voice reviews, or when panel closes mid-proposal */}
      <ChangeSheet
        state={showChangeSheet ? changeSheet : null}
        onClose={onCloseChangeSheet}
        onCancelActive={onCancelChangeSheet}
        onClarifyAnswer={onClarifyAnswer}
        onApply={onApplyChangeSheet}
        onEditRequest={handleEditMyRequest}
        onRetry={onRetryChangeSheet}
        onOpenModelPicker={onOpenModelPicker}
        onSwitchModel={onSwitchModel}
      />
    </div>
  );
}
