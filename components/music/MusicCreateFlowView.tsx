'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileText,
  ImagePlus,
  ListMusic,
  Loader2,
  Music,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { ExportModal } from '@/components/preview/ExportModal';
import { BottomSheet } from '@/components/new/BottomSheet';
import { ToolTerminalPanel } from '@/components/new/ToolTerminalPanel';
import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import {
  ANALYSIS_SAMPLE_RATE,
  decodeStoredMusicBlobToMono22k,
  deleteMusicBlob,
  ingestUploadedMusicFile,
} from '@/lib/music/audioIntake';
import {
  ingestUploadedMusicPicture,
  MAX_MUSIC_PICTURES,
  removeUploadedMusicPicture,
} from '@/lib/music/pictureIntake';
import {
  computeInputFingerprint,
  saveActiveCheckpointRef,
  clearActiveCheckpointRef,
} from '@/lib/codeVideo/checkpoint';
import {
  detectLyricLanguageByUnicode,
  splitDescribeTextDeterministic,
  understandDescribeText,
} from '@/lib/music/describeSplitter';
import {
  autoSyncLyricsWithGemini,
  createSeededFallbackLyricTiming,
} from '@/lib/music/lyricSync';
import { runMusicAnalysisInWorker } from '@/lib/music/musicAnalyzerWorkerClient';
import {
  buildMusicDirectorContextFromInputs,
  buildMusicFingerprintParams,
  countDistinctAiScenes,
  directOrResumeMusicPlan,
  getMusicPreviewDimensions,
  MUSIC_VIDEO_GEN_STAGES,
  resolveVisualsAndWarmup,
  saveMusicGenerationCheckpoint,
  type MusicVideoGenStageId,
} from '@/lib/music/runMusicVideoGeneration';
import {
  formatMusicTime,
  type AiImagesUnavailableNotice,
  type BeatMultiplier,
  type LyricLineTiming,
  type LyricTimingSource,
  type MusicAnalysis,
  type MusicExportSource,
  type MusicLengthSetting,
  type MusicLyricLanguage,
  type MusicRatio,
  type MusicSceneVisualSummary,
  type MusicTrackData,
  type MusicVideoPlan,
  type UploadedPictureData,
} from '@/lib/music/types';
import {
  BILLING_UNAVAILABLE_NOTICE,
  isAiImagesUnavailableInSession,
  preflightGeminiImageKey,
  resetImageProviderSessionState,
  resolveSceneVisuals,
} from '@/services/images/imageProvider';
import { appendTerminalLog } from '@/lib/terminal/progressLog';
import type { TerminalLogEntry } from '@/lib/terminal/commandRegistry';
import type { ProjectSceneData } from '@/lib/types';
import { saveProjectWithLocalMirror } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { LyricTimingReviewSheet } from './LyricTimingReviewSheet';
import { MusicProjectView } from './MusicProjectView';
import { TapToSyncSheet } from './TapToSyncSheet';
import { MiniWaveform } from './WaveformTimelineBar';

const MUSIC_STAGE_ORDER = [
  { id: 'listen', label: 'Listening to your music' },
  { id: 'understand', label: 'Understanding your lyrics' },
  { id: 'sync', label: 'Syncing lyrics' },
  { id: 'ready', label: 'Ready' },
] as const;

type MusicStageId = (typeof MUSIC_STAGE_ORDER)[number]['id'];

export function MusicCreateFlowView() {
  const prefersReducedMotion = useReducedMotion();
  const {
    user,
    settings,
    models,
    draft,
    setDraft,
    resetDraft,
    addToast,
    setLastSaveError,
  } = useAppStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pictureInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mono22kRef = useRef<{ blobId: string; samples: Float32Array } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const startMsRef = useRef<number>(0);
  const lastAutoSplitTextRef = useRef<string | null>(null);

  const [uploadingMusic, setUploadingMusic] = useState(false);
  const [musicUploadError, setMusicUploadError] = useState('');
  const [uploadingPictures, setUploadingPictures] = useState(false);
  const [pictureUploadError, setPictureUploadError] = useState('');
  const [describeSheetOpen, setDescribeSheetOpen] = useState<'lyrics' | 'direction' | null>(null);
  const [sheetEditValue, setSheetEditValue] = useState('');

  // Progress / Run log state
  const [running, setRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<MusicStageId>('listen');
  const [completedStages, setCompletedStages] = useState<Set<MusicStageId>>(new Set());
  const [progressPct, setProgressPct] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [runError, setRunError] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [terminalLogs, setTerminalLogs] = useState<TerminalLogEntry[]>([]);

  // Review / Tap-to-sync sheets
  const [reviewOpen, setReviewOpen] = useState(false);
  const [tapSyncOpen, setTapSyncOpen] = useState(false);
  const [reSyncingAuto, setReSyncingAuto] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  // M2 Video generation runner & ExportModal state
  const genAbortRef = useRef<AbortController | null>(null);
  const genStartMsRef = useRef<number>(0);
  const [genRunning, setGenRunning] = useState(false);
  const [genStage, setGenStage] = useState<MusicVideoGenStageId>('listen');
  const [genCompleted, setGenCompleted] = useState<Set<MusicVideoGenStageId>>(new Set());
  const [genPct, setGenPct] = useState(0);
  const [genStatus, setGenStatus] = useState('');
  const [genError, setGenError] = useState('');
  const [genElapsedSec, setGenElapsedSec] = useState(0);
  const [genLogs, setGenLogs] = useState<TerminalLogEntry[]>([]);
  const [preferProceduralSession, setPreferProceduralSession] = useState(false);
  const [aiImagesNotice, setAiImagesNotice] = useState<AiImagesUnavailableNotice | null>(null);
  const [retryingAiImages, setRetryingAiImages] = useState(false);
  const [pendingBillingPrompt, setPendingBillingPrompt] = useState<{
    plan: MusicVideoPlan;
    aiCount: number;
    existingSummaries?: MusicSceneVisualSummary[];
    preflightFailed: boolean;
    reason?: string;
  } | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);

  const musicTrack = draft.musicTrack ?? null;
  const musicPictures = draft.musicPictures ?? [];
  const musicRatio: MusicRatio = draft.musicRatio === '16:9' ? '16:9' : '9:16';
  const lengthMode: 'auto' | 'custom' = draft.musicLengthMode === 'custom' ? 'custom' : 'auto';
  const maxTrackSec = musicTrack ? Math.max(1, Math.floor(musicTrack.duration)) : 480;
  const minCustomSec = Math.min(5, maxTrackSec);
  const clampedCustomSec = Math.max(
    minCustomSec,
    Math.min(maxTrackSec, Math.round(draft.musicCustomSeconds || maxTrackSec))
  );

  const customMinutes = Math.floor(clampedCustomSec / 60);
  const customSeconds = clampedCustomSec % 60;

  const activeModel =
    settings.selectedModel ||
    models[0]?.id ||
    '';

  const pushLog = useCallback(
    (level: TerminalLogEntry['level'], source: string, message: string) => {
      const elapsed = startMsRef.current
        ? Math.max(0, Math.round((Date.now() - startMsRef.current) / 1000))
        : 0;
      setTerminalLogs((prev) =>
        appendTerminalLog(prev, {
          level,
          source,
          message,
          elapsedSec: elapsed,
        })
      );
    },
    []
  );

  const pushGenLog = useCallback(
    (level: TerminalLogEntry['level'], source: string, message: string) => {
      const elapsed = genStartMsRef.current
        ? Math.max(0, Math.round((Date.now() - genStartMsRef.current) / 1000))
        : 0;
      setGenLogs((prev) =>
        appendTerminalLog(prev, {
          level,
          source,
          message,
          elapsedSec: elapsed,
        })
      );
    },
    []
  );

  // Elapsed timer while running analysis
  useEffect(() => {
    if (!running || runError) return;
    const id = setInterval(() => {
      if (startMsRef.current) {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - startMsRef.current) / 1000)));
      }
    }, 500);
    return () => clearInterval(id);
  }, [running, runError]);

  // Elapsed timer while running video generation
  useEffect(() => {
    if (!genRunning || genError) return;
    const id = setInterval(() => {
      if (genStartMsRef.current) {
        setGenElapsedSec(Math.max(0, Math.floor((Date.now() - genStartMsRef.current) / 1000)));
      }
    }, 500);
    return () => clearInterval(id);
  }, [genRunning, genError]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      genAbortRef.current?.abort();
      mono22kRef.current = null;
    };
  }, []);

  // Auto-grow Describe textarea on load/change
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(360, Math.max(136, el.scrollHeight))}px`;
  }, [draft.promptText]);

  // Keep lightweight deterministic preview split updated as user types unless manually confirmed
  useEffect(() => {
    const raw = draft.promptText || '';
    if (draft.musicSplitConfirmed) {
      lastAutoSplitTextRef.current = raw;
      return;
    }
    if (lastAutoSplitTextRef.current === raw) {
      return;
    }

    const delayMs = raw.trim() ? 220 : 0;
    const timer = setTimeout(() => {
      lastAutoSplitTextRef.current = raw;
      if (!raw.trim()) {
        setDraft({
          musicDirection: '',
          musicLyrics: [],
          musicLyricsLanguage: 'unknown',
        });
        return;
      }
      const preview = splitDescribeTextDeterministic(raw);
      setDraft({
        musicDirection: preview.direction,
        musicLyrics: preview.lyrics,
        musicLyricsLanguage: preview.language,
      });
    }, delayMs);

    return () => clearTimeout(timer);
  }, [draft.promptText, draft.musicSplitConfirmed, setDraft]);

  const parsedLyrics = draft.musicLyrics ?? [];
  const parsedDirection = draft.musicDirection ?? '';
  const hasLyrics = parsedLyrics.length > 0;
  const hasDirection = Boolean(parsedDirection.trim());

  const persistMusicProject = useCallback(
    async (params: {
      status: 'draft' | 'ready';
      track: MusicTrackData;
      direction: string;
      lyricsLines: string[];
      language: MusicLyricLanguage;
      timing: LyricLineTiming[];
      source: LyricTimingSource;
      pictures?: UploadedPictureData[];
    }) => {
      const latestDraft = useAppStore.getState().draft;
      const resolvedPictures = params.pictures ?? latestDraft.musicPictures ?? [];
      const lenSetting: MusicLengthSetting = {
        mode: lengthMode,
        seconds: lengthMode === 'auto' ? Math.round(params.track.duration) : clampedCustomSec,
      };
      const cleanName = params.track.fileName.replace(/\.[^/.]+$/, '').trim();
      const resolvedTitle =
        draft.title.trim() || cleanName || 'Untitled Music Video';

      const scenePayload: ProjectSceneData = {
        kind: 'music',
        prompt: draft.promptText,
        direction: params.direction,
        ratio: musicRatio,
        length: lenSetting,
        music: params.track,
        lyrics: {
          lines: params.lyricsLines,
          language: params.language,
          timing: params.timing,
          source: params.source,
        },
        ...(resolvedPictures.length > 0 ? { pictures: resolvedPictures } : {}),
        ...(latestDraft.musicPlan ? { musicPlan: latestDraft.musicPlan } : {}),
        ...(latestDraft.musicSceneVisuals && latestDraft.musicSceneVisuals.length > 0
          ? { musicSceneVisuals: latestDraft.musicSceneVisuals }
          : {}),
        customDurationSeconds: lenSetting.seconds,
      };

      if (!user) {
        return null;
      }

      const result = await saveProjectWithLocalMirror(user.id, {
        id: draft.id,
        title: resolvedTitle,
        mode: 'idea',
        aspect: musicRatio,
        duration: `${Math.max(1, Math.round(lenSetting.seconds))}s`,
        model: activeModel || null,
        scene: scenePayload,
        status: params.status,
      });

      setDraft({ id: result.record.id, title: result.record.title });
      if (!result.synced && result.error) {
        setLastSaveError({
          code: result.error.code,
          message: result.error.message,
          timestamp: new Date().toISOString(),
        });
      } else {
        setLastSaveError(null);
      }
      return result;
    },
    [
      user,
      draft.id,
      draft.title,
      draft.promptText,
      lengthMode,
      clampedCustomSec,
      musicRatio,
      activeModel,
      setDraft,
      setLastSaveError,
    ]
  );

  const handleSelectMusicFile = async (file: File) => {
    setMusicUploadError('');
    setUploadingMusic(true);
    try {
      const prevBlobId = draft.musicTrack?.blobId;
      const ingested = await ingestUploadedMusicFile(file);
      if (prevBlobId && prevBlobId !== ingested.blobId) {
        void deleteMusicBlob(prevBlobId).catch(() => undefined);
      }

      mono22kRef.current = {
        blobId: ingested.blobId,
        samples: ingested.mono22k,
      };

      const nextTrack: MusicTrackData = {
        blobId: ingested.blobId,
        fileName: ingested.fileName,
        mimeType: ingested.mimeType,
        sizeBytes: ingested.sizeBytes,
        duration: ingested.duration,
        contentHash: ingested.contentHash,
        waveformPeaks: ingested.waveformPeaks,
        analysis: null,
      };

      const nextMax = Math.max(1, Math.floor(ingested.duration));
      setDraft({
        kind: 'music',
        title: draft.title.trim()
          ? draft.title
          : ingested.fileName.replace(/\.[^/.]+$/, '').trim(),
        aspect: musicRatio,
        musicTrack: nextTrack,
        musicLyricsTiming: [],
        musicReady: false,
        musicCustomSeconds: Math.min(nextMax, draft.musicCustomSeconds || nextMax),
      });
    } catch (err) {
      setMusicUploadError(
        err instanceof Error ? err.message : 'Could not read that music file.'
      );
    } finally {
      setUploadingMusic(false);
    }
  };

  const handleRemoveMusic = () => {
    const prevId = draft.musicTrack?.blobId;
    if (prevId) {
      void deleteMusicBlob(prevId).catch(() => undefined);
    }
    mono22kRef.current = null;
    setMusicUploadError('');
    setDraft({
      musicTrack: null,
      musicLyricsTiming: [],
      musicReady: false,
    });
  };

  const handleSelectPictureFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setPictureUploadError('');
    const current = useAppStore.getState().draft.musicPictures ?? [];
    const remainingSlots = MAX_MUSIC_PICTURES - current.length;
    if (remainingSlots <= 0) {
      setPictureUploadError(`You can attach up to ${MAX_MUSIC_PICTURES} pictures.`);
      return;
    }

    const toIngest = files.slice(0, remainingSlots);
    const errors: string[] = [];
    if (files.length > remainingSlots) {
      errors.push(`Only ${MAX_MUSIC_PICTURES} pictures are allowed; extra files were skipped.`);
    }

    setUploadingPictures(true);
    const added: UploadedPictureData[] = [];
    try {
      for (let i = 0; i < toIngest.length; i++) {
        try {
          const item = await ingestUploadedMusicPicture(toIngest[i], current.length + added.length);
          added.push(item);
        } catch (err) {
          errors.push(
            err instanceof Error ? err.message : `Could not add "${toIngest[i].name}".`
          );
        }
      }
      if (added.length > 0) {
        setDraft({
          musicPictures: [...current, ...added],
        });
      }
      if (errors.length > 0) {
        setPictureUploadError(errors[0]);
      }
    } finally {
      setUploadingPictures(false);
    }
  };

  const handleRemovePicture = (id: string) => {
    setPictureUploadError('');
    const next = (useAppStore.getState().draft.musicPictures ?? [])
      .filter((p) => p.id !== id)
      .map((p, idx) => ({ ...p, order: idx }));
    setDraft({ musicPictures: next });
    void removeUploadedMusicPicture(id);
  };

  const handleChangeBeatMultiplier = useCallback(
    (next: BeatMultiplier) => {
      const curTrack = useAppStore.getState().draft.musicTrack;
      if (!curTrack) return;
      setDraft({
        musicTrack: {
          ...curTrack,
          beatMultiplier: next,
        },
      });
    },
    [setDraft]
  );

  const openDescribeEditSheet = (kind: 'lyrics' | 'direction') => {
    setDescribeSheetOpen(kind);
    setSheetEditValue(kind === 'lyrics' ? parsedLyrics.join('\n') : parsedDirection);
  };

  const saveDescribeEditSheet = () => {
    if (describeSheetOpen === 'lyrics') {
      const lines = sheetEditValue
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const lang =
        lines.length > 0
          ? detectLyricLanguageByUnicode(lines.join('\n'))
          : detectLyricLanguageByUnicode(parsedDirection);
      setDraft({
        musicLyrics: lines,
        musicLyricsLanguage: lang,
        musicLyricsTiming: [],
        musicSplitConfirmed: true,
      });
    } else if (describeSheetOpen === 'direction') {
      const cleanDir = sheetEditValue.trim();
      const lang =
        parsedLyrics.length > 0
          ? detectLyricLanguageByUnicode(parsedLyrics.join('\n'))
          : detectLyricLanguageByUnicode(cleanDir);
      setDraft({
        musicDirection: cleanDir,
        musicLyricsLanguage: lang,
        musicSplitConfirmed: true,
      });
    }
    setDescribeSheetOpen(null);
  };

  const runAutoSyncForTrack = useCallback(
    async (params: {
      lines: string[];
      track: MusicTrackData;
      analysis: MusicAnalysis;
      language: MusicLyricLanguage;
      mono22k: Float32Array;
      signal?: AbortSignal;
    }) => {
      return autoSyncLyricsWithGemini({
        lines: params.lines,
        durationSec: params.track.duration,
        mono22k: params.mono22k,
        sampleRate: ANALYSIS_SAMPLE_RATE,
        analysis: params.analysis,
        language: params.language,
        model: activeModel || undefined,
        signal: params.signal,
      });
    },
    [activeModel]
  );

  const handleStartAnalysis = async () => {
    if (!musicTrack) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    startMsRef.current = Date.now();
    setElapsedSec(0);
    setRunError('');
    setSyncNotice('');
    setTerminalLogs([]);
    setCompletedStages(new Set());
    setActiveStage('listen');
    setProgressPct(6);
    setStatusMessage('Listening to your music...');
    setRunning(true);

    const effectiveLenSec =
      lengthMode === 'auto' ? Math.round(musicTrack.duration) : clampedCustomSec;
    const fp = computeInputFingerprint({
      title: draft.title || musicTrack.fileName,
      inputMode: 'describe',
      activeRawText: draft.promptText || '',
      aspect: musicRatio,
      duration: lengthMode === 'auto' ? 'auto' : 'custom',
      customDurationSeconds: effectiveLenSec,
      resolution: settings.defaultResolution,
      fps: settings.defaultFps,
      qualityMode: settings.quality ?? 'fast',
      kind: 'music',
      musicContentHash: musicTrack.contentHash,
    });
    saveActiveCheckpointRef({
      jobId: `music_${musicTrack.contentHash}`,
      projectId: draft.id,
      inputFingerprint: fp,
      status: 'RUNNING',
      updatedAt: new Date().toISOString(),
    });

    let workingMono22k: Float32Array | null = null;

    try {
      pushLog(
        'tool',
        'music',
        `Loaded ${musicTrack.fileName} (${formatMusicTime(musicTrack.duration)}, hash=${musicTrack.contentHash})`
      );

      // 1. Acquire mono 22.05 kHz copy (from memory ref or IndexedDB blob)
      let currentTrack: MusicTrackData = { ...musicTrack };
      if (
        mono22kRef.current &&
        mono22kRef.current.blobId === musicTrack.blobId &&
        mono22kRef.current.samples.length > 0
      ) {
        workingMono22k = mono22kRef.current.samples;
      } else {
        setStatusMessage('Decoding audio track...');
        const decoded = await decodeStoredMusicBlobToMono22k(musicTrack.blobId);
        workingMono22k = decoded.mono22k;
        currentTrack = {
          ...currentTrack,
          duration: decoded.duration,
          waveformPeaks: decoded.waveformPeaks,
          contentHash: decoded.contentHash,
        };
      }

      // Stage 1: Listening to your music (Web Worker with 25s cap)
      const analysis = await runMusicAnalysisInWorker({
        mono22k: workingMono22k,
        sampleRate: ANALYSIS_SAMPLE_RATE,
        durationHintSec: currentTrack.duration,
        signal: controller.signal,
        onProgress: (pct, stageMsg) => {
          setProgressPct(Math.max(8, Math.min(48, Math.round(8 + pct * 0.4))));
          if (stageMsg) setStatusMessage(stageMsg);
        },
      });

      currentTrack = { ...currentTrack, analysis };
      setDraft({ musicTrack: currentTrack });

      pushLog(
        analysis.degraded ? 'warn' : 'success',
        'analyzer',
        analysis.degraded
          ? `Fallback beat grid (${analysis.tempo.bpm} BPM, degraded mode)`
          : `Detected ${analysis.tempo.bpm} BPM (${Math.round(analysis.tempo.confidence * 100)}% conf), ${analysis.beats.length} beats, ${analysis.sections.length} sections, ${analysis.vocalPhrases.length} vocal phrases`
      );
      setCompletedStages(new Set<MusicStageId>(['listen']));

      // Stage 2: Understanding your lyrics (Gemini JSON split or manual/fallback)
      setActiveStage('understand');
      setProgressPct(54);
      setStatusMessage('Understanding your idea and lyrics...');

      let resolvedDirection = draft.musicDirection ?? '';
      let resolvedLyrics = draft.musicLyrics ?? [];
      let resolvedLang = draft.musicLyricsLanguage ?? 'unknown';

      if (currentTrack.duration < 20) {
        pushLog(
          'info',
          'music',
          `Short track (${currentTrack.duration.toFixed(1)}s) — adapting scene pacing and fade-out.`
        );
      }

      const rawDescribe = (draft.promptText || '').trim();
      if (rawDescribe && !draft.musicSplitConfirmed) {
        const splitOut = await understandDescribeText(rawDescribe, {
          model: activeModel || undefined,
          signal: controller.signal,
        });
        resolvedDirection = splitOut.result.direction;
        resolvedLyrics = splitOut.result.lyrics;
        resolvedLang = splitOut.result.language;
        setDraft({
          musicDirection: resolvedDirection,
          musicLyrics: resolvedLyrics,
          musicLyricsLanguage: resolvedLang,
        });
        pushLog(
          splitOut.usedFallback ? 'warn' : 'success',
          'lyrics',
          splitOut.usedFallback
            ? `Deterministic split fallback: ${resolvedLyrics.length} lyric lines, lang=${resolvedLang}`
            : `Split via ${splitOut.modelUsed || 'Gemini'}: ${resolvedLyrics.length} lyric lines, direction=${splitOut.result.hasDirection ? 'yes' : 'no'}, lang=${resolvedLang}`
        );
      } else if (draft.musicSplitConfirmed) {
        pushLog(
          'info',
          'lyrics',
          `Using confirmed split: ${resolvedLyrics.length} lyric lines, lang=${resolvedLang}`
        );
      } else {
        pushLog('info', 'lyrics', 'No Describe text provided — instrumental flow.');
      }

      if (resolvedLyrics.length > 200) {
        resolvedLyrics = resolvedLyrics.slice(0, 200);
        setDraft({ musicLyrics: resolvedLyrics });
        pushLog(
          'warn',
          'lyrics',
          'Truncated lyrics to the first 200 lines so timing and preview remain responsive.'
        );
      }

      setCompletedStages(new Set<MusicStageId>(['listen', 'understand']));

      // Stage 3: Syncing lyrics (only if lyrics exist)
      setActiveStage('sync');
      setProgressPct(70);

      let finalTiming: LyricLineTiming[] = [];
      let finalSource: LyricTimingSource = 'auto';
      let routeDirectlyToTap = false;

      if (resolvedLyrics.length > 0) {
        setStatusMessage('Syncing lyrics to your music...');
        const syncRes = await runAutoSyncForTrack({
          lines: resolvedLyrics,
          track: currentTrack,
          analysis,
          language: resolvedLang,
          mono22k: workingMono22k,
          signal: controller.signal,
        });

        if (syncRes.ok) {
          finalTiming = syncRes.timing;
          finalSource = 'auto';
          pushLog(
            'success',
            'sync',
            `Synced ${finalTiming.length} lines via ${syncRes.modelUsed} (${syncRes.stats.highCount} high, ${syncRes.stats.mediumCount} med, ${syncRes.stats.lowCount} low conf; ${syncRes.stats.snappedCount} snapped)`
          );
        } else if (syncRes.reason === 'audio_too_large') {
          routeDirectlyToTap = true;
          finalTiming = createSeededFallbackLyricTiming(
            resolvedLyrics,
            currentTrack.duration,
            analysis
          );
          finalSource = 'tap';
          setSyncNotice(syncRes.message);
          pushLog('warn', 'sync', syncRes.message);
        } else {
          finalTiming = createSeededFallbackLyricTiming(
            resolvedLyrics,
            currentTrack.duration,
            analysis
          );
          finalSource = 'manual';
          setSyncNotice(
            'Automatic lyric sync was unavailable. Review lines or tap "Tap to sync" to time them manually.'
          );
          pushLog('warn', 'sync', `Auto sync fallback (${syncRes.message})`);
        }
      } else {
        pushLog('info', 'sync', 'Skipped lyric sync (no lyrics entered).');
      }

      // Release large mono buffer from RAM now that analysis & sync finished
      workingMono22k = null;
      mono22kRef.current = null;

      setDraft({
        musicLyricsTiming: finalTiming,
        musicLyricsSource: finalSource,
      });

      setCompletedStages(new Set<MusicStageId>(['listen', 'understand', 'sync']));
      setActiveStage('ready');
      setProgressPct(100);
      setStatusMessage(
        resolvedLyrics.length > 0 ? 'Ready for lyric timing review' : 'Ready'
      );
      pushLog('success', 'ready', 'Music analysis ready.');

      // Persist draft while user reviews timing (only set 'ready' after review if lyrics exist)
      if (resolvedLyrics.length > 0) {
        await persistMusicProject({
          status: 'draft',
          track: currentTrack,
          direction: resolvedDirection,
          lyricsLines: resolvedLyrics,
          language: resolvedLang,
          timing: finalTiming,
          source: finalSource,
        }).catch(() => undefined);

        setRunning(false);
        if (routeDirectlyToTap) {
          setTapSyncOpen(true);
        } else {
          setReviewOpen(true);
        }
      } else {
        setCompletedStages(new Set<MusicStageId>(['listen', 'understand', 'sync', 'ready']));
        await persistMusicProject({
          status: 'ready',
          track: currentTrack,
          direction: resolvedDirection,
          lyricsLines: [],
          language: resolvedLang,
          timing: [],
          source: 'auto',
        }).catch(() => undefined);

        saveActiveCheckpointRef({
          jobId: `music_${currentTrack.contentHash}`,
          projectId: useAppStore.getState().draft.id,
          inputFingerprint: fp,
          status: 'COMPLETED',
          updatedAt: new Date().toISOString(),
        });
        setDraft({ musicReady: true });
        setRunning(false);
      }
    } catch (err) {
      workingMono22k = null;
      if (err instanceof DOMException && err.name === 'AbortError') {
        clearActiveCheckpointRef();
        setRunning(false);
        addToast({ type: 'info', title: 'Analysis cancelled' });
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Could not analyze your music track.';
      pushLog('error', 'error', msg);
      setRunError(msg);
    }
  };

  const handleAutoSyncAgainFromReview = async () => {
    if (!musicTrack || !musicTrack.analysis || parsedLyrics.length === 0 || reSyncingAuto) {
      return;
    }
    setReSyncingAuto(true);
    setSyncNotice('');
    try {
      const decoded = await decodeStoredMusicBlobToMono22k(musicTrack.blobId);
      const res = await runAutoSyncForTrack({
        lines: parsedLyrics,
        track: musicTrack,
        analysis: musicTrack.analysis,
        language: draft.musicLyricsLanguage ?? 'unknown',
        mono22k: decoded.mono22k,
      });
      if (res.ok) {
        setDraft({
          musicLyricsTiming: res.timing,
          musicLyricsSource: 'auto',
        });
        addToast({ type: 'success', title: 'Lyrics re-synced automatically' });
      } else if (res.reason === 'audio_too_large') {
        setSyncNotice(res.message);
        setReviewOpen(false);
        setTapSyncOpen(true);
      } else {
        setSyncNotice(
          'Could not auto sync right now. You can use Tap to sync or adjust times below.'
        );
      }
    } catch (err) {
      setSyncNotice(
        err instanceof Error ? err.message : 'Auto sync failed cleanly; you can still tap or edit times.'
      );
    } finally {
      setReSyncingAuto(false);
    }
  };

  const handleConfirmLyricsLooksGood = async (finalTiming: LyricLineTiming[]) => {
    if (!musicTrack) return;
    setReviewOpen(false);
    setSavingProject(true);
    try {
      const source = draft.musicLyricsSource ?? 'auto';
      setDraft({
        musicLyricsTiming: finalTiming,
        musicReady: true,
      });
      await persistMusicProject({
        status: 'ready',
        track: musicTrack,
        direction: parsedDirection,
        lyricsLines: parsedLyrics,
        language: draft.musicLyricsLanguage ?? 'unknown',
        timing: finalTiming,
        source,
      });
      addToast({ type: 'success', title: 'Music project saved' });
    } catch {
      setDraft({ musicReady: true });
    } finally {
      setSavingProject(false);
    }
  };

  const continueVisualGeneration = useCallback(
    async (
      plan: MusicVideoPlan,
      proceduralOnly: boolean,
      existingSummaries?: MusicSceneVisualSummary[]
    ) => {
      const latestDraft = useAppStore.getState().draft;
      const track = latestDraft.musicTrack;
      if (!track?.analysis) return;

      const controller = genAbortRef.current ?? new AbortController();
      genAbortRef.current = controller;

      const effDuration =
        lengthMode === 'auto' ? track.duration : Math.min(track.duration, clampedCustomSec);
      const fpParams = buildMusicFingerprintParams({
        title: latestDraft.title || track.fileName,
        rawDescribeText: latestDraft.promptText || '',
        track,
        ratio: musicRatio,
        lengthMode,
        customDurationSeconds: clampedCustomSec,
        lowEndMode: settings.lowEndMode,
      });
      const jobId = `music_m2_${track.contentHash}`;

      try {
        setGenStage('visuals');
        setGenPct(40);
        setGenStatus(
          proceduralOnly
            ? 'Preparing code-made visuals and uploaded photos...'
            : 'Generating scene visuals...'
        );
        pushGenLog(
          'tool',
          'visuals',
          proceduralOnly
            ? `Using uploaded pictures + deterministic procedural visuals for ${plan.scenes.length} scenes.`
            : `Resolving uploaded/AI/code visuals for ${plan.scenes.length} scenes.`
        );

        const { resolved, bench } = await resolveVisualsAndWarmup({
          plan,
          analysis: track.analysis,
          beatMultiplier: track.beatMultiplier ?? 1,
          lyricTiming: latestDraft.musicLyricsTiming ?? [],
          lyricLanguage: latestDraft.musicLyricsLanguage ?? 'unknown',
          ratio: musicRatio,
          durationSec: effDuration,
          lowEndMode: settings.lowEndMode,
          preferProceduralOnly: proceduralOnly,
          existingSummaries,
          signal: controller.signal,
          onVisualProgress: (done, total, sceneId) => {
            const pct = Math.min(78, 40 + Math.round((done / Math.max(1, total)) * 38));
            setGenPct(pct);
            setGenStatus(`Prepared visual ${done}/${total} (${sceneId})...`);
          },
          onStageBuildStart: () => {
            setGenCompleted(new Set<MusicVideoGenStageId>(['listen', 'direct', 'visuals']));
            setGenStage('build');
            setGenPct(82);
            setGenStatus('Building layered renderer & running warm-up benchmark...');
            pushGenLog('tool', 'renderer', 'Running 30-frame offscreen renderer warm-up...');
          },
        });

        for (const v of resolved.visualsMap.values()) {
          v.dispose?.();
        }

        if (resolved.aiImagesNotice) {
          setAiImagesNotice(resolved.aiImagesNotice);
          pushGenLog(
            'warn',
            'visuals',
            `AI image fallback (${resolved.aiImagesNotice.scenesAffected} scenes): ${resolved.aiImagesNotice.reason}`
          );
          addToast({
            type: 'warning',
            title: 'Code-generated backgrounds used',
            message: 'AI character images could not be generated; see preview notice for details and retry.',
          });
        } else if (resolved.notices.length > 0) {
          for (const note of resolved.notices) {
            pushGenLog('warn', 'visuals', note);
          }
        }

        pushGenLog(
          'success',
          'renderer',
          `Warmed ${bench.framesWarmed} frames cleanly (avg ${bench.avgFrameMs} ms/frame, peak ${bench.maxFrameMs} ms).`
        );

        setGenCompleted(
          new Set<MusicVideoGenStageId>(['listen', 'direct', 'visuals', 'build'])
        );
        setGenStage('polish');
        setGenPct(94);
        setGenStatus('Finalizing preview & saving project...');

        setDraft({
          musicPlan: plan,
          musicSceneVisuals: resolved.summaries,
          musicReady: true,
        });

        await saveMusicGenerationCheckpoint({
          jobId,
          projectId: useAppStore.getState().draft.id,
          fingerprintInput: fpParams,
          status: 'COMPLETED',
          lastPercent: 100,
          musicPlan: plan,
          musicSceneVisuals: resolved.summaries,
        });

        await persistMusicProject({
          status: 'ready',
          track,
          direction: latestDraft.musicDirection ?? '',
          lyricsLines: latestDraft.musicLyrics ?? [],
          language: latestDraft.musicLyricsLanguage ?? 'unknown',
          timing: latestDraft.musicLyricsTiming ?? [],
          source: latestDraft.musicLyricsSource ?? 'auto',
          pictures: latestDraft.musicPictures ?? [],
        }).catch(() => undefined);

        setGenCompleted(
          new Set<MusicVideoGenStageId>(['listen', 'direct', 'visuals', 'build', 'polish'])
        );
        setGenPct(100);
        setGenRunning(false);
        addToast({ type: 'success', title: 'Music video ready' });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setGenRunning(false);
          addToast({ type: 'info', title: 'Video generation cancelled' });
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Could not build music video preview.';
        pushGenLog('error', 'error', msg);
        setGenError(msg);
      }
    },
    [
      lengthMode,
      clampedCustomSec,
      musicRatio,
      settings.lowEndMode,
      pushGenLog,
      addToast,
      setDraft,
      persistMusicProject,
    ]
  );

  const handleStartVideoGeneration = useCallback(
    async (opts?: { forceNewPlan?: boolean }) => {
      const latestDraft = useAppStore.getState().draft;
      const track = latestDraft.musicTrack;
      if (!track?.analysis) return;

      genAbortRef.current?.abort();
      const controller = new AbortController();
      genAbortRef.current = controller;

      // Reset sticky image-provider state so each new video run gets a clean attempt.
      resetImageProviderSessionState();
      setPreferProceduralSession(false);
      setAiImagesNotice(null);

      genStartMsRef.current = Date.now();
      setGenElapsedSec(0);
      setGenError('');
      setGenLogs([]);
      setPendingBillingPrompt(null);
      setGenCompleted(new Set<MusicVideoGenStageId>(['listen']));
      setGenStage('direct');
      setGenPct(14);
      setGenStatus('Directing scenes, camera rhythm & color look...');
      setGenRunning(true);

      const effDuration =
        lengthMode === 'auto' ? track.duration : Math.min(track.duration, clampedCustomSec);
      const fpParams = buildMusicFingerprintParams({
        title: latestDraft.title || track.fileName,
        rawDescribeText: latestDraft.promptText || '',
        track,
        ratio: musicRatio,
        lengthMode,
        customDurationSeconds: clampedCustomSec,
        lowEndMode: settings.lowEndMode,
      });
      const jobId = `music_m2_${track.contentHash}`;

      try {
        pushGenLog(
          'tool',
          'director',
          `Planning ${formatMusicTime(effDuration)} ${musicRatio} cut (${track.analysis.tempo.bpm} BPM, beat x${track.beatMultiplier ?? 1})...`
        );

        const dirCtx = buildMusicDirectorContextFromInputs({
          durationSec: effDuration,
          analysis: track.analysis,
          beatMultiplier: track.beatMultiplier ?? 1,
          lyricTiming: latestDraft.musicLyricsTiming ?? [],
          lyricLines: latestDraft.musicLyrics ?? [],
          language: latestDraft.musicLyricsLanguage ?? 'unknown',
          direction: latestDraft.musicDirection ?? '',
          ratio: musicRatio,
          uploadedPictures: latestDraft.musicPictures ?? [],
          projectId: latestDraft.id,
        });

        const dirRes = await directOrResumeMusicPlan({
          jobId,
          projectId: latestDraft.id,
          fingerprintInput: fpParams,
          directorCtx: dirCtx,
          existingPlan: latestDraft.musicPlan,
          existingSummaries: latestDraft.musicSceneVisuals,
          forceNewPlan: opts?.forceNewPlan,
          model: activeModel || undefined,
          signal: controller.signal,
        });

        setDraft({ musicPlan: dirRes.plan });
        setGenCompleted(new Set<MusicVideoGenStageId>(['listen', 'direct']));
        setGenPct(36);

        if (dirRes.notice) {
          pushGenLog('warn', 'director', dirRes.notice);
        } else {
          pushGenLog(
            'success',
            'director',
            `${
              dirRes.resumedFromCheckpoint ? 'Resumed' : `Directed (${dirRes.modelUsed || 'Gemini'})`
            }: ${dirRes.plan.scenes.length} scenes, style="${dirRes.plan.typography.style}", grade="${dirRes.plan.look.grade}"`
          );
        }
        if (dirRes.qualityLogLine) {
          pushGenLog('info', 'variety', dirRes.qualityLogLine);
        }

        const aiCount = countDistinctAiScenes(dirRes.plan);
        const apiKey = await loadEncryptedApiKey().catch(() => null);

        if (aiCount > 0 && !apiKey) {
          const reason = 'No Gemini API key configured in Settings for AI character images.';
          pushGenLog('warn', 'visuals', reason);
          setAiImagesNotice({
            code: 'ai_images_unavailable',
            reason,
            scenesAffected: aiCount,
          });
          await continueVisualGeneration(dirRes.plan, true, dirRes.existingSummaries);
          return;
        }

        if (aiCount > 0 && apiKey) {
          setGenStatus('Checking Gemini image access...');
          pushGenLog(
            'tool',
            'visuals',
            'Running pre-flight Gemini image capability check (gemini-3.1-flash-lite-image)...'
          );

          const preflight = await preflightGeminiImageKey({
            apiKey,
            aspectRatio: musicRatio,
            signal: controller.signal,
          });

          if (!preflight.ok && preflight.billingUnavailable) {
            pushGenLog('warn', 'visuals', `Gemini image pre-flight blocked: ${preflight.reason}`);
            setGenStatus('Gemini AI image generation needs billing enabled...');
            setPendingBillingPrompt({
              plan: dirRes.plan,
              aiCount,
              existingSummaries: dirRes.existingSummaries,
              preflightFailed: true,
              reason: preflight.reason,
            });
            return;
          }

          if (preflight.ok) {
            pushGenLog('success', 'visuals', `Gemini image access verified (${preflight.modelUsed}).`);
          } else {
            pushGenLog('warn', 'visuals', `Pre-flight note: ${preflight.reason}`);
          }

          setGenStatus('Confirm visual image source to continue...');
          setPendingBillingPrompt({
            plan: dirRes.plan,
            aiCount,
            existingSummaries: dirRes.existingSummaries,
            preflightFailed: false,
          });
          return;
        }

        await continueVisualGeneration(dirRes.plan, false, dirRes.existingSummaries);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setGenRunning(false);
          addToast({ type: 'info', title: 'Video generation cancelled' });
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Could not direct your music video.';
        pushGenLog('error', 'error', msg);
        setGenError(msg);
      }
    },
    [
      lengthMode,
      clampedCustomSec,
      musicRatio,
      settings.lowEndMode,
      activeModel,
      pushGenLog,
      setDraft,
      addToast,
      continueVisualGeneration,
    ]
  );

  const handleRetryWithAiImages = useCallback(async () => {
    const latestDraft = useAppStore.getState().draft;
    const track = latestDraft.musicTrack;
    const plan = latestDraft.musicPlan;
    if (!track?.analysis || !plan || retryingAiImages) return;

    setRetryingAiImages(true);
    try {
      resetImageProviderSessionState();
      setPreferProceduralSession(false);

      const apiKey = await loadEncryptedApiKey().catch(() => null);
      const plannedAiScenesCount = plan.scenes.filter(
        (s) => !s.imageSource.startsWith('upload:')
      ).length;

      if (!apiKey) {
        const notice: AiImagesUnavailableNotice = {
          code: 'ai_images_unavailable',
          reason: 'No Gemini API key configured in Settings for AI character images.',
          scenesAffected: plannedAiScenesCount,
        };
        setAiImagesNotice(notice);
        addToast({
          type: 'warning',
          title: 'Gemini API key required',
          message: 'Add your Gemini API key in Settings, then retry AI images.',
        });
        return;
      }

      const preflight = await preflightGeminiImageKey({
        apiKey,
        aspectRatio: musicRatio,
      });

      if (!preflight.ok && preflight.billingUnavailable) {
        setAiImagesNotice({
          code: 'ai_images_unavailable',
          reason: preflight.reason,
          scenesAffected: plannedAiScenesCount,
        });
        addToast({
          type: 'warning',
          title: 'Billing still required for AI images',
          message: preflight.reason,
        });
        return;
      }

      const dims = getMusicPreviewDimensions(musicRatio, settings.lowEndMode);
      const resolved = await resolveSceneVisuals({
        plan,
        ratio: musicRatio,
        width: dims.width,
        height: dims.height,
        preferProceduralOnly: false,
        skipProceduralSurface: true,
        existingSummaries: latestDraft.musicSceneVisuals,
      });

      for (const v of resolved.visualsMap.values()) {
        v.dispose?.();
      }

      setDraft({ musicSceneVisuals: resolved.summaries });
      setAiImagesNotice(resolved.aiImagesNotice);

      const fpParams = buildMusicFingerprintParams({
        title: latestDraft.title || track.fileName,
        rawDescribeText: latestDraft.promptText || '',
        track,
        ratio: musicRatio,
        lengthMode,
        customDurationSeconds: clampedCustomSec,
        lowEndMode: settings.lowEndMode,
      });

      await saveMusicGenerationCheckpoint({
        jobId: `music_m2_${track.contentHash}`,
        projectId: latestDraft.id,
        fingerprintInput: fpParams,
        status: 'COMPLETED',
        lastPercent: 100,
        musicPlan: plan,
        musicSceneVisuals: resolved.summaries,
      });

      if (resolved.aiImagesNotice) {
        addToast({
          type: 'warning',
          title: 'AI character images unavailable',
          message: resolved.aiImagesNotice.reason,
        });
      } else {
        addToast({
          type: 'success',
          title: 'AI visuals updated',
          message: 'Generated AI scene visuals for your video.',
        });
      }
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Retry failed',
        message: err instanceof Error ? err.message : 'Could not retry AI images.',
      });
    } finally {
      setRetryingAiImages(false);
    }
  }, [
    retryingAiImages,
    musicRatio,
    settings.lowEndMode,
    lengthMode,
    clampedCustomSec,
    setDraft,
    addToast,
  ]);

  // MusicExportSource payload for ExportModal when plan is ready
  const musicExportSource = useMemo<MusicExportSource | null>(() => {
    if (!musicTrack?.analysis || !draft.musicPlan) return null;
    const effDuration =
      lengthMode === 'auto' ? musicTrack.duration : Math.min(musicTrack.duration, clampedCustomSec);
    return {
      title: draft.title || musicTrack.fileName.replace(/\.[^/.]+$/, '') || 'Music Video',
      track: musicTrack,
      analysis: musicTrack.analysis,
      plan: draft.musicPlan,
      beatMultiplier: musicTrack.beatMultiplier ?? 1,
      lyricTiming: draft.musicLyricsTiming ?? [],
      lyricLanguage: draft.musicLyricsLanguage ?? 'unknown',
      ratio: musicRatio,
      durationSec: effDuration,
      sceneVisualSummaries: draft.musicSceneVisuals,
      preferProceduralOnly: preferProceduralSession || isAiImagesUnavailableInSession(),
      aiImagesNotice,
    };
  }, [
    musicTrack,
    draft.musicPlan,
    draft.title,
    draft.musicLyricsTiming,
    draft.musicLyricsLanguage,
    draft.musicSceneVisuals,
    lengthMode,
    clampedCustomSec,
    musicRatio,
    preferProceduralSession,
    aiImagesNotice,
  ]);

  // Sticky button summary line
  const summaryLine = useMemo(() => {
    if (!musicTrack) return '';
    const durLabel =
      lengthMode === 'auto'
        ? formatMusicTime(musicTrack.duration)
        : `${formatMusicTime(clampedCustomSec)} custom`;
    const lyricSummary = hasLyrics
      ? `${parsedLyrics.length} lyric lines`
      : 'no lyrics';
    return `${durLabel} - ${musicRatio} - ${lyricSummary}`;
  }, [musicTrack, lengthMode, clampedCustomSec, musicRatio, hasLyrics, parsedLyrics.length]);

  // Full-screen M2 Video Generation Progress & Run Log View
  if (genRunning) {
    const isErr = Boolean(genError);
    return (
      <MotionConfig reducedMotion="user">
        <div className="fixed inset-0 z-50 bg-[var(--jx-page)] text-[var(--jx-text)] overflow-y-auto">
          <div className="min-h-full flex flex-col items-center justify-center p-6 pt-16 pb-10 gap-6 relative">
            <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 py-5 max-w-2xl mx-auto">
              <span className="text-xs font-mono text-[var(--jx-text-3)] tracking-wider">
                JEXRA
              </span>
              <button
                type="button"
                onClick={() => {
                  genAbortRef.current?.abort();
                  setPendingBillingPrompt(null);
                  setGenRunning(false);
                }}
                className="text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] px-3 py-2 transition-colors"
              >
                Cancel
              </button>
            </div>

            <div className="w-48 h-28 rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden relative flex flex-col justify-between p-3.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <Music className="w-4 h-4 text-[var(--jx-accent)]" />
                <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text)]">
                  {genPct}%
                </span>
              </div>
              <p className="text-[12px] font-medium text-[var(--jx-text-2)] truncate">
                {draft.title || musicTrack?.fileName || 'Music video'}
              </p>
              <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--jx-border)]">
                <div
                  className="h-1 jexra-gradient transition-all duration-300 ease-out"
                  style={{ width: `${genPct}%` }}
                />
              </div>
            </div>

            <div className="w-full max-w-sm space-y-2" aria-label="Video generation progress">
              {MUSIC_VIDEO_GEN_STAGES.map((step) => {
                const done = genCompleted.has(step.id);
                const active = !isErr && !done && genStage === step.id;
                return (
                  <motion.div
                    key={step.id}
                    layout={!prefersReducedMotion}
                    className={`rounded-xl px-3.5 py-2.5 flex items-center gap-3 text-[14px] transition-colors ${
                      active
                        ? 'bg-[var(--jx-surface)] border border-[var(--jx-accent)]/35'
                        : 'border border-transparent'
                    }`}
                  >
                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      {done ? (
                        <Check className="w-4 h-4 text-[var(--jx-accent)]" />
                      ) : active ? (
                        <motion.span
                          className="w-2.5 h-2.5 rounded-full bg-[var(--jx-accent)]"
                          animate={
                            prefersReducedMotion
                              ? undefined
                              : { scale: [1, 1.3, 1], opacity: [0.8, 1, 0.8] }
                          }
                          transition={{
                            duration: 1.4,
                            repeat: Infinity,
                            ease: 'easeInOut',
                          }}
                        />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-[var(--jx-border)]" />
                      )}
                    </span>
                    <span
                      className={
                        done || active
                          ? 'font-medium text-[var(--jx-text)]'
                          : 'text-[var(--jx-text-3)]'
                      }
                    >
                      {step.label}
                    </span>
                  </motion.div>
                );
              })}
            </div>

            {!isErr ? (
              <div className="text-center space-y-1">
                <p className="text-[13px] font-medium text-[var(--jx-text)]">{genStatus}</p>
                <p className="text-[12px] text-[var(--jx-text-3)] tabular-nums">
                  {genPct}% complete{genElapsedSec > 0 ? ` · ${genElapsedSec}s elapsed` : ''}
                </p>
              </div>
            ) : (
              <div
                role="alert"
                className="w-full max-w-md rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3 text-center"
              >
                <div className="flex items-start justify-center gap-2 text-[var(--jx-text)]">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <p className="text-[13px] text-[var(--jx-text-2)] text-left">{genError}</p>
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleStartVideoGeneration({ forceNewPlan: false })}
                    className="min-h-[44px] px-4 rounded-xl jexra-gradient text-[13px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Try again</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGenRunning(false)}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)]"
                  >
                    Back
                  </button>
                </div>
              </div>
            )}

            <ToolTerminalPanel
              logs={genLogs}
              onClearLogs={() => setGenLogs([])}
              context={{
                progress: {
                  stage: genStage,
                  stageLabel: genStatus,
                  message: genStatus,
                  percent: genPct,
                  modelUsed: activeModel || 'Gemini + Layer Renderer',
                  elapsedSec: genElapsedSec,
                },
              }}
            />

            <BottomSheet
              open={Boolean(pendingBillingPrompt)}
              title={
                pendingBillingPrompt?.preflightFailed
                  ? 'Gemini AI images unavailable'
                  : 'AI image generation'
              }
              subtitle={
                pendingBillingPrompt?.preflightFailed
                  ? 'Billing is required for Gemini image models.'
                  : 'Choose how to create visuals for this song.'
              }
              onClose={() => {
                genAbortRef.current?.abort();
                setPendingBillingPrompt(null);
                setGenRunning(false);
              }}
            >
              {pendingBillingPrompt && (
                <div className="space-y-4">
                  {pendingBillingPrompt.preflightFailed ? (
                    <>
                      <p className="text-[14px] text-[var(--jx-text-2)] leading-relaxed">
                        Your Gemini key can&apos;t generate AI images right now (billing not enabled for image models — this is separate from text generation limits). Continue anyway with code-generated backgrounds, or fix this first?
                      </p>
                      {pendingBillingPrompt.reason && (
                        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-[11px] font-mono text-[var(--jx-text-3)] break-words">
                          {pendingBillingPrompt.reason}
                        </div>
                      )}
                      <div>
                        <a
                          href="https://ai.google.dev/gemini-api/docs/billing"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--jx-accent)] hover:underline"
                        >
                          <span>Learn how to enable billing</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          onClick={() => {
                            const target = pendingBillingPrompt;
                            setPendingBillingPrompt(null);
                            setPreferProceduralSession(true);
                            setAiImagesNotice({
                              code: 'ai_images_unavailable',
                              reason: target.reason || BILLING_UNAVAILABLE_NOTICE,
                              scenesAffected: target.aiCount,
                            });
                            void continueVisualGeneration(
                              target.plan,
                              true,
                              target.existingSummaries
                            );
                          }}
                          className="flex-1 min-h-[46px] px-4 rounded-xl jexra-gradient text-[14px] font-semibold"
                        >
                          Continue with code-generated visuals
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          onClick={() => {
                            genAbortRef.current?.abort();
                            setPendingBillingPrompt(null);
                            setGenRunning(false);
                          }}
                          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[14px] font-medium text-[var(--jx-text)] hover:text-[var(--jx-accent)]"
                        >
                          Cancel and fix my key
                        </motion.button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-[14px] text-[var(--jx-text-2)] leading-relaxed">
                        Gemini image access verified. Generating about {pendingBillingPrompt.aiCount}{' '}
                        {pendingBillingPrompt.aiCount === 1 ? 'image' : 'images'} will use your Gemini quota or billing.
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          onClick={() => {
                            const target = pendingBillingPrompt;
                            setPendingBillingPrompt(null);
                            void continueVisualGeneration(
                              target.plan,
                              false,
                              target.existingSummaries
                            );
                          }}
                          className="flex-1 min-h-[46px] px-4 rounded-xl jexra-gradient text-[14px] font-semibold"
                        >
                          Continue
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          onClick={() => {
                            const target = pendingBillingPrompt;
                            setPendingBillingPrompt(null);
                            setPreferProceduralSession(true);
                            setAiImagesNotice({
                              code: 'ai_images_unavailable',
                              reason: 'User selected code-generated visuals for this run.',
                              scenesAffected: target.aiCount,
                            });
                            void continueVisualGeneration(
                              target.plan,
                              true,
                              target.existingSummaries
                            );
                          }}
                          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[14px] font-medium text-[var(--jx-text)] hover:text-[var(--jx-accent)]"
                        >
                          Use code-made visuals
                        </motion.button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </BottomSheet>
          </div>
        </div>
      </MotionConfig>
    );
  }

  // Ready Music Project Screen (once analysis + optional lyric timing review are confirmed)
  if (draft.musicReady && musicTrack && musicTrack.analysis && !running) {
    const lenSetting: MusicLengthSetting = {
      mode: lengthMode,
      seconds: lengthMode === 'auto' ? Math.round(musicTrack.duration) : clampedCustomSec,
    };
    return (
      <>
        <MusicProjectView
          title={draft.title || musicTrack.fileName.replace(/\.[^/.]+$/, '')}
          musicTrack={musicTrack}
          analysis={musicTrack.analysis}
          direction={parsedDirection}
          lyrics={parsedLyrics}
          lyricTiming={draft.musicLyricsTiming ?? []}
          lyricLanguage={draft.musicLyricsLanguage ?? 'unknown'}
          ratio={musicRatio}
          lengthSetting={lenSetting}
          pictures={musicPictures}
          plan={draft.musicPlan ?? null}
          sceneSummaries={draft.musicSceneVisuals ?? []}
          lowEndMode={settings.lowEndMode}
          preferProceduralOnly={preferProceduralSession || isAiImagesUnavailableInSession()}
          aiImagesNotice={aiImagesNotice}
          retryingAiImages={retryingAiImages}
          saving={savingProject}
          generatingVideo={genRunning}
          onBackToEditor={() => setDraft({ musicReady: false })}
          onOpenReviewLyrics={hasLyrics ? () => setReviewOpen(true) : undefined}
          onChangeBeatMultiplier={handleChangeBeatMultiplier}
          onGenerateVideo={() =>
            void handleStartVideoGeneration({ forceNewPlan: Boolean(draft.musicPlan) })
          }
          onRetryWithAiImages={() => void handleRetryWithAiImages()}
          onUpdatePlan={(nextPlan) => {
            setDraft({ musicPlan: nextPlan });
          }}
          onUpdateSceneSummary={(summary) => {
            const cur = useAppStore.getState().draft.musicSceneVisuals ?? [];
            const exists = cur.some((s) => s.sceneId === summary.sceneId);
            const next = exists
              ? cur.map((s) => (s.sceneId === summary.sceneId ? summary : s))
              : [...cur, summary];
            setDraft({ musicSceneVisuals: next });
          }}
          onAddPicture={(pic) => {
            const cur = useAppStore.getState().draft.musicPictures ?? [];
            setDraft({ musicPictures: [...cur, pic] });
          }}
          onOpenExport={() => setExportModalOpen(true)}
          onSaveProject={
            user
              ? () => {
                  setSavingProject(true);
                  void persistMusicProject({
                    status: 'ready',
                    track: musicTrack,
                    direction: parsedDirection,
                    lyricsLines: parsedLyrics,
                    language: draft.musicLyricsLanguage ?? 'unknown',
                    timing: draft.musicLyricsTiming ?? [],
                    source: draft.musicLyricsSource ?? 'auto',
                  })
                    .then(() => addToast({ type: 'success', title: 'Project saved' }))
                    .finally(() => setSavingProject(false));
                }
              : undefined
          }
          onNewProject={() => {
            mono22kRef.current = null;
            resetDraft();
          }}
        />

        {musicExportSource && (
          <ExportModal
            open={exportModalOpen}
            projectId={draft.id}
            musicExport={musicExportSource}
            onClose={() => setExportModalOpen(false)}
          />
        )}

        {hasLyrics && musicTrack.analysis && (
          <LyricTimingReviewSheet
            open={reviewOpen}
            blobId={musicTrack.blobId}
            durationSec={musicTrack.duration}
            waveformPeaks={musicTrack.waveformPeaks}
            analysis={musicTrack.analysis}
            beatMultiplier={musicTrack.beatMultiplier ?? 1}
            onChangeBeatMultiplier={handleChangeBeatMultiplier}
            timing={draft.musicLyricsTiming ?? []}
            reSyncing={reSyncingAuto}
            syncNotice={syncNotice}
            onChangeTiming={(next, src) =>
              setDraft({ musicLyricsTiming: next, musicLyricsSource: src })
            }
            onAutoSyncAgain={() => void handleAutoSyncAgainFromReview()}
            onOpenTapToSync={() => {
              setReviewOpen(false);
              setTapSyncOpen(true);
            }}
            onConfirmLooksGood={(finalTiming) => void handleConfirmLyricsLooksGood(finalTiming)}
            onClose={() => setReviewOpen(false)}
          />
        )}

        {hasLyrics && musicTrack.analysis && (
          <TapToSyncSheet
            open={tapSyncOpen}
            blobId={musicTrack.blobId}
            durationSec={musicTrack.duration}
            lines={parsedLyrics}
            vocalPhrases={musicTrack.analysis.vocalPhrases}
            initialTiming={draft.musicLyricsTiming ?? []}
            onComplete={(tappedTiming) => {
              setTapSyncOpen(false);
              setSyncNotice('Tap-to-sync timestamps applied. Review or fine-tune below.');
              setDraft({
                musicLyricsTiming: tappedTiming,
                musicLyricsSource: 'tap',
              });
              setReviewOpen(true);
            }}
            onClose={() => {
              setTapSyncOpen(false);
              setReviewOpen(true);
            }}
          />
        )}
      </>
    );
  }

  // Full-screen Progress & Run Log View
  if (running) {
    const isErr = Boolean(runError);
    return (
      <MotionConfig reducedMotion="user">
        <div className="fixed inset-0 z-50 bg-[var(--jx-page)] text-[var(--jx-text)] overflow-y-auto">
          <div className="min-h-full flex flex-col items-center justify-center p-6 pt-16 pb-10 gap-6 relative">
            <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 py-5 max-w-2xl mx-auto">
              <span className="text-xs font-mono text-[var(--jx-text-3)] tracking-wider">
                JEXRA
              </span>
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setRunning(false);
                }}
                className="text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] px-3 py-2 transition-colors"
              >
                Cancel
              </button>
            </div>

            {/* Progress Card */}
            <div className="w-44 h-28 rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden relative flex flex-col justify-between p-3.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <Music className="w-4 h-4 text-[var(--jx-accent)]" />
                <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text)]">
                  {progressPct}%
                </span>
              </div>
              <p className="text-[12px] font-medium text-[var(--jx-text-2)] truncate">
                {musicTrack?.fileName || 'Music track'}
              </p>
              <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--jx-border)]">
                <div
                  className="h-1 jexra-gradient transition-all duration-300 ease-out"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* 4-Stage Music Checklist */}
            <div className="w-full max-w-sm space-y-2" aria-label="Music analysis progress">
              {MUSIC_STAGE_ORDER.map((step) => {
                const done = completedStages.has(step.id);
                const active = !isErr && !done && activeStage === step.id;
                return (
                  <motion.div
                    key={step.id}
                    layout={!prefersReducedMotion}
                    className={`rounded-xl px-3.5 py-2.5 flex items-center gap-3 text-[14px] transition-colors ${
                      active
                        ? 'bg-[var(--jx-surface)] border border-[var(--jx-accent)]/35'
                        : 'border border-transparent'
                    }`}
                  >
                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      {done ? (
                        <Check className="w-4 h-4 text-[var(--jx-accent)]" />
                      ) : active ? (
                        <motion.span
                          className="w-2.5 h-2.5 rounded-full bg-[var(--jx-accent)]"
                          animate={
                            prefersReducedMotion
                              ? undefined
                              : { scale: [1, 1.3, 1], opacity: [0.8, 1, 0.8] }
                          }
                          transition={{
                            duration: 1.4,
                            repeat: Infinity,
                            ease: 'easeInOut',
                          }}
                        />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-[var(--jx-border)]" />
                      )}
                    </span>
                    <span
                      className={
                        done || active
                          ? 'font-medium text-[var(--jx-text)]'
                          : 'text-[var(--jx-text-3)]'
                      }
                    >
                      {step.label}
                    </span>
                  </motion.div>
                );
              })}
            </div>

            {!isErr ? (
              <div className="text-center space-y-1">
                <p className="text-[13px] font-medium text-[var(--jx-text)]">
                  {statusMessage}
                </p>
                <p className="text-[12px] text-[var(--jx-text-3)] tabular-nums">
                  {progressPct}% complete{elapsedSec > 0 ? ` · ${elapsedSec}s elapsed` : ''}
                </p>
              </div>
            ) : (
              <div
                role="alert"
                className="w-full max-w-md rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3 text-center"
              >
                <div className="flex items-start justify-center gap-2 text-[var(--jx-text)]">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <p className="text-[13px] text-[var(--jx-text-2)] text-left">
                    {runError}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleStartAnalysis()}
                    className="min-h-[44px] px-4 rounded-xl jexra-gradient text-[13px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Try again</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRunning(false)}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)]"
                  >
                    Back
                  </button>
                </div>
              </div>
            )}

            <ToolTerminalPanel
              logs={terminalLogs}
              onClearLogs={() => setTerminalLogs([])}
              context={{
                progress: {
                  stage: activeStage,
                  stageLabel: statusMessage,
                  message: statusMessage,
                  percent: progressPct,
                  modelUsed: activeModel || 'Local DSP + Gemini',
                  elapsedSec,
                },
              }}
            />
          </div>
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="max-w-2xl mx-auto flex flex-col gap-5 pb-28">
        {/* Title */}
        <header className="pt-0.5 flex items-center justify-between gap-3">
          <h1 className="text-[20px] sm:text-[22px] font-semibold text-[var(--jx-text)] tracking-tight">
            New music video
          </h1>
          {musicTrack?.analysis && (
            <button
              type="button"
              onClick={() => setDraft({ musicReady: true })}
              className="min-h-[38px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-accent)] hover:bg-[var(--jx-surface-2)]"
            >
              View ready project
            </button>
          )}
        </header>

        {/* Describe Box Card + Music Upload Footer */}
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,.m4a,.aac,.wav,.ogg,.flac,audio/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (fileInputRef.current) fileInputRef.current.value = '';
              if (file) void handleSelectMusicFile(file);
            }}
            className="hidden"
          />

          <input
            ref={pictureInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                void handleSelectPictureFiles(files);
              }
              if (pictureInputRef.current) pictureInputRef.current.value = '';
            }}
            className="hidden"
          />

          <textarea
            ref={textareaRef}
            id="music-describe-input"
            aria-label="Describe the video or paste lyrics"
            rows={5}
            maxLength={12000}
            value={draft.promptText}
            onChange={(e) => {
              const val = e.target.value;
              setDraft({
                promptText: val,
                musicSplitConfirmed: false,
              });
            }}
            placeholder="Describe the video you imagine, paste your lyrics, or both. For example: soft rainy-night romance, anime look, slow and emotional."
            className="w-full min-h-[136px] max-h-[360px] bg-transparent text-[14px] sm:text-[15px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-relaxed resize-none focus:outline-none"
          />

          <p className="text-[12px] text-[var(--jx-text-3)]">
            Optional. The AI understands your idea and your lyrics automatically.
          </p>

          {musicUploadError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-400"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{musicUploadError}</span>
            </div>
          )}

          {pictureUploadError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-400"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{pictureUploadError}</span>
            </div>
          )}

          {/* Footer: Upload your music + Add pictures chip */}
          <div className="pt-3 border-t border-[var(--jx-border)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {musicTrack ? (
                <div className="flex-1 min-w-[220px] flex items-center justify-between gap-2.5 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Music className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[var(--jx-text)] truncate">
                        {musicTrack.fileName}
                      </p>
                      <p className="text-[12px] font-mono tabular-nums text-[var(--jx-text-3)]">
                        {formatMusicTime(musicTrack.duration)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <MiniWaveform peaks={musicTrack.waveformPeaks} className="hidden sm:flex" />
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      disabled={uploadingMusic}
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Replace music"
                      className="min-h-[36px] px-2.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Replace</span>
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      onClick={handleRemoveMusic}
                      aria-label="Remove uploaded music"
                      className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)]"
                    >
                      <X className="w-4 h-4" />
                    </motion.button>
                  </div>
                </div>
              ) : (
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={uploadingMusic}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-4 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  {uploadingMusic ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                  ) : (
                    <Upload className="w-4 h-4 text-[var(--jx-accent)]" />
                  )}
                  <span>{uploadingMusic ? 'Reading audio...' : 'Upload your music'}</span>
                </motion.button>
              )}

              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                disabled={uploadingPictures || musicPictures.length >= MAX_MUSIC_PICTURES}
                onClick={() => pictureInputRef.current?.click()}
                className="min-h-[44px] px-3.5 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[13px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-2 transition-colors disabled:opacity-50 shrink-0"
              >
                {uploadingPictures ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                ) : (
                  <ImagePlus className="w-4 h-4 text-[var(--jx-accent)]" />
                )}
                <span>
                  {uploadingPictures
                    ? 'Adding pictures...'
                    : musicPictures.length > 0
                      ? `Add pictures (${musicPictures.length}/${MAX_MUSIC_PICTURES})`
                      : 'Add pictures'}
                </span>
              </motion.button>
            </div>

            {musicPictures.length > 0 && (
              <div
                className="flex items-center gap-2 overflow-x-auto pb-1 pt-0.5"
                aria-label="Uploaded pictures"
              >
                {musicPictures.map((pic, idx) => (
                  <div
                    key={pic.id}
                    className="relative w-14 h-14 rounded-xl overflow-hidden bg-[var(--jx-surface-2)] border border-[var(--jx-border)] shrink-0 group"
                  >
                    {pic.thumbDataUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={pic.thumbDataUrl}
                        alt={pic.name || `Picture ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-[var(--jx-text-3)]">
                        #{idx + 1}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemovePicture(pic.id)}
                      aria-label={`Remove ${pic.name || `picture ${idx + 1}`}`}
                      className="absolute top-0.5 right-0.5 w-5 h-5 rounded-md bg-black/75 text-white flex items-center justify-center hover:bg-black"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Two small tappable chips under Describe box (Lyrics & Direction) */}
        {(draft.promptText.trim() || hasLyrics || hasDirection) && (
          <div className="flex flex-wrap items-center gap-2 -mt-2">
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              onClick={() => openDescribeEditSheet('lyrics')}
              className={`min-h-[36px] px-3 rounded-xl border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                hasLyrics
                  ? 'bg-[var(--jx-surface)] border-[var(--jx-accent)]/40 text-[var(--jx-text)]'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-3)] hover:text-[var(--jx-text)]'
              }`}
            >
              <ListMusic className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>
                {hasLyrics ? `Lyrics: ${parsedLyrics.length} lines` : 'Lyrics: 0 lines'}
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              onClick={() => openDescribeEditSheet('direction')}
              className={`min-h-[36px] px-3 rounded-xl border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                hasDirection
                  ? 'bg-[var(--jx-surface)] border-[var(--jx-accent)]/40 text-[var(--jx-text)]'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-3)] hover:text-[var(--jx-text)]'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>
                {hasDirection ? 'Direction detected' : 'Add direction'}
              </span>
            </motion.button>
          </div>
        )}

        {/* Ratio (9:16 | 16:9) & Length (Auto | Custom) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Ratio */}
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
            <span className="block text-[12px] font-medium text-[var(--jx-text-3)]">
              Ratio
            </span>
            <div
              role="radiogroup"
              aria-label="Video aspect ratio"
              className="relative grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
            >
              {(['9:16', '16:9'] as const).map((ratioOpt) => {
                const selected = musicRatio === ratioOpt;
                return (
                  <motion.button
                    key={ratioOpt}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() =>
                      setDraft({
                        musicRatio: ratioOpt,
                        aspect: ratioOpt,
                      })
                    }
                    className={`relative min-h-[40px] rounded-lg text-[13px] font-medium transition-colors ${
                      selected
                        ? 'text-[var(--jx-text)] font-semibold'
                        : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                    }`}
                  >
                    {selected && (
                      <motion.span
                        layoutId="music-ratio-pill"
                        transition={
                          prefersReducedMotion
                            ? { duration: 0 }
                            : { type: 'spring', stiffness: 460, damping: 34 }
                        }
                        className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-accent)]/45 shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{ratioOpt}</span>
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Length */}
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--jx-text-3)]">
                Length
              </span>
              {musicTrack && lengthMode === 'auto' && (
                <span className="text-[12px] font-mono tabular-nums text-[var(--jx-text-3)]">
                  Matches {formatMusicTime(musicTrack.duration)}
                </span>
              )}
            </div>

            <div
              role="radiogroup"
              aria-label="Video length mode"
              className="relative grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
            >
              {(['auto', 'custom'] as const).map((modeOpt) => {
                const selected = lengthMode === modeOpt;
                return (
                  <motion.button
                    key={modeOpt}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => {
                      const nextSec = musicTrack
                        ? Math.min(Math.floor(musicTrack.duration), draft.musicCustomSeconds || Math.floor(musicTrack.duration))
                        : draft.musicCustomSeconds || 60;
                      setDraft({
                        musicLengthMode: modeOpt,
                        musicCustomSeconds: Math.max(minCustomSec, nextSec),
                      });
                    }}
                    className={`relative min-h-[40px] rounded-lg text-[13px] font-medium transition-colors ${
                      selected
                        ? 'text-[var(--jx-text)] font-semibold'
                        : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                    }`}
                  >
                    {selected && (
                      <motion.span
                        layoutId="music-length-pill"
                        transition={
                          prefersReducedMotion
                            ? { duration: 0 }
                            : { type: 'spring', stiffness: 460, damping: 34 }
                        }
                        className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-accent)]/45 shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">
                      {modeOpt === 'auto' ? 'Auto' : 'Custom'}
                    </span>
                  </motion.button>
                );
              })}
            </div>

            <AnimatePresence initial={false}>
              {lengthMode === 'custom' && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 1 } : { height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: 'easeOut' }}
                  className="overflow-hidden"
                >
                  <div className="pt-1 grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[var(--jx-text-3)]">
                        Minutes
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={Math.floor(maxTrackSec / 60)}
                        value={customMinutes}
                        onChange={(e) => {
                          const m = Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0);
                          const total = Math.max(minCustomSec, Math.min(maxTrackSec, m * 60 + customSeconds));
                          setDraft({ musicCustomSeconds: total });
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[14px] font-mono tabular-nums text-[var(--jx-text)] focus:outline-none focus:border-[var(--jx-accent)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[var(--jx-text-3)]">
                        Seconds (max {formatMusicTime(maxTrackSec)})
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        value={customSeconds}
                        onChange={(e) => {
                          const s = Math.max(0, Math.min(59, Number.parseInt(e.target.value || '0', 10) || 0));
                          const total = Math.max(minCustomSec, Math.min(maxTrackSec, customMinutes * 60 + s));
                          setDraft({ musicCustomSeconds: total });
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[14px] font-mono tabular-nums text-[var(--jx-text)] focus:outline-none focus:border-[var(--jx-accent)]"
                      />
                    </label>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>

        {/* Sticky Create video button */}
        <div
          className="sticky bottom-3 z-20 pt-2"
          style={{ paddingBottom: 'max(4px, env(safe-area-inset-bottom))' }}
        >
          <div className="rounded-[20px] bg-[var(--jx-page)]/90 backdrop-blur-md border border-[var(--jx-border)] p-3 shadow-xl space-y-2">
            <motion.button
              type="button"
              whileTap={musicTrack && !prefersReducedMotion ? { scale: 0.97 } : undefined}
              disabled={!musicTrack || uploadingMusic}
              onClick={() => void handleStartAnalysis()}
              className="w-full min-h-[50px] rounded-2xl jexra-gradient text-[15px] font-semibold shadow-md disabled:opacity-45 disabled:cursor-not-allowed transition-opacity"
            >
              Create video
            </motion.button>
            <p className="text-center text-[12px] text-[var(--jx-text-3)] truncate">
              {musicTrack ? summaryLine : 'Upload your music to start'}
            </p>
          </div>
        </div>

        {/* Bottom Sheet for editing Lyrics or Direction split */}
        <BottomSheet
          open={describeSheetOpen !== null}
          title={describeSheetOpen === 'lyrics' ? 'Edit lyrics' : 'Edit direction'}
          subtitle={
            describeSheetOpen === 'lyrics'
              ? 'One line per lyric line. Original wording is kept as entered.'
              : 'Mood, visual style, setting, and pacing notes.'
          }
          onClose={() => setDescribeSheetOpen(null)}
        >
          <div className="space-y-3">
            <textarea
              rows={describeSheetOpen === 'lyrics' ? 10 : 6}
              value={sheetEditValue}
              onChange={(e) => setSheetEditValue(e.target.value)}
              placeholder={
                describeSheetOpen === 'lyrics'
                  ? 'Paste or edit lyric lines, one per line...'
                  : 'Describe the mood, look, and visual direction...'
              }
              className="w-full rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 text-[14px] text-[var(--jx-text)] leading-relaxed focus:outline-none focus:border-[var(--jx-accent)]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDescribeSheetOpen(null)}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text-2)]"
              >
                Cancel
              </button>
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={saveDescribeEditSheet}
                className="min-h-[44px] px-5 rounded-xl jexra-gradient text-[13px] font-semibold"
              >
                Save split
              </motion.button>
            </div>
          </div>
        </BottomSheet>

        {/* Lyric Timing Review Sheet (opens after analysis before project is saved ready) */}
        {musicTrack && musicTrack.analysis && hasLyrics && (
          <LyricTimingReviewSheet
            open={reviewOpen}
            blobId={musicTrack.blobId}
            durationSec={musicTrack.duration}
            waveformPeaks={musicTrack.waveformPeaks}
            analysis={musicTrack.analysis}
            beatMultiplier={musicTrack.beatMultiplier ?? 1}
            onChangeBeatMultiplier={handleChangeBeatMultiplier}
            timing={draft.musicLyricsTiming ?? []}
            reSyncing={reSyncingAuto}
            syncNotice={syncNotice}
            onChangeTiming={(next, src) =>
              setDraft({ musicLyricsTiming: next, musicLyricsSource: src })
            }
            onAutoSyncAgain={() => void handleAutoSyncAgainFromReview()}
            onOpenTapToSync={() => {
              setReviewOpen(false);
              setTapSyncOpen(true);
            }}
            onConfirmLooksGood={(finalTiming) => void handleConfirmLyricsLooksGood(finalTiming)}
            onClose={() => setReviewOpen(false)}
          />
        )}

        {/* Full-screen Tap-to-Sync Sheet */}
        {musicTrack && musicTrack.analysis && hasLyrics && (
          <TapToSyncSheet
            open={tapSyncOpen}
            blobId={musicTrack.blobId}
            durationSec={musicTrack.duration}
            lines={parsedLyrics}
            vocalPhrases={musicTrack.analysis.vocalPhrases}
            initialTiming={draft.musicLyricsTiming ?? []}
            onComplete={(tappedTiming) => {
              setTapSyncOpen(false);
              setSyncNotice('Tap-to-sync timestamps applied. Review or fine-tune below.');
              setDraft({
                musicLyricsTiming: tappedTiming,
                musicLyricsSource: 'tap',
              });
              setReviewOpen(true);
            }}
            onClose={() => {
              setTapSyncOpen(false);
              setReviewOpen(true);
            }}
          />
        )}
      </div>
    </MotionConfig>
  );
}
