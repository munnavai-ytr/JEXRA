'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  Palette,
  Pause,
  Play,
  RefreshCw,
  Shuffle,
} from 'lucide-react';
import { BottomSheet } from '@/components/new/BottomSheet';
import { loadMusicBlob } from '@/lib/audio/audioStore';
import { BeatClickPlayer } from '@/lib/music/beatClickPlayer';
import { clampSceneMotionByMood, getMoodMotionSpec } from '@/lib/music/moodTable';
import { buildProjectPalette, shiftPaletteForSection } from '@/lib/music/paletteEngine';
import { ingestUploadedMusicPicture, MAX_MUSIC_PICTURES } from '@/lib/music/pictureIntake';
import {
  MUSIC_MOODS,
  formatMusicTime,
  formatMusicTimestampDecimal,
  getAdjustedBeatGrid,
  type AiImagesUnavailableNotice,
  type BeatMultiplier,
  type LyricLineTiming,
  type MusicAnalysis,
  type MusicLyricLanguage,
  type MusicMood,
  type MusicRatio,
  type MusicSceneVisualSummary,
  type MusicTrackData,
  type MusicVideoPlan,
  type UploadedPictureData,
} from '@/lib/music/types';
import { ensureMusicRendererFontsLoaded } from '@/lib/musicRender/fonts';
import { createMusicRenderer } from '@/lib/musicRender/renderer';
import type { MusicRendererInstance } from '@/lib/musicRender/types';
import {
  regenerateSingleSceneVisual,
  resetImageProviderSessionState,
  resolveSceneVisuals,
} from '@/services/images/imageProvider';
import { selectProceduralStyleSequence } from '@/services/images/proceduralArt';
import { useAppStore } from '@/store/useAppStore';
import { BeatGridControl } from './BeatGridControl';

interface MusicPreviewPlayerProps {
  title: string;
  track: MusicTrackData;
  analysis: MusicAnalysis;
  plan: MusicVideoPlan;
  lyricTiming: LyricLineTiming[];
  lyricLanguage: MusicLyricLanguage;
  ratio: MusicRatio;
  durationSec: number;
  pictures?: UploadedPictureData[];
  sceneSummaries: MusicSceneVisualSummary[];
  lowEndMode: boolean;
  preferProceduralOnly?: boolean;
  aiImagesNotice?: AiImagesUnavailableNotice | null;
  retryingAiImages?: boolean;
  onRetryWithAiImages?: () => void;
  onChangeBeatMultiplier: (next: BeatMultiplier) => void;
  onUpdatePlan: (nextPlan: MusicVideoPlan) => void;
  onUpdateSceneSummary: (summary: MusicSceneVisualSummary) => void;
  onAddPicture: (pic: UploadedPictureData) => void;
  onOpenExport: () => void;
}

export function MusicPreviewPlayer({
  track,
  analysis,
  plan,
  lyricTiming,
  lyricLanguage,
  ratio,
  durationSec,
  pictures = [],
  sceneSummaries,
  lowEndMode,
  preferProceduralOnly = false,
  aiImagesNotice = null,
  retryingAiImages = false,
  onRetryWithAiImages,
  onChangeBeatMultiplier,
  onUpdatePlan,
  onUpdateSceneSummary,
  onAddPicture,
  onOpenExport,
}: MusicPreviewPlayerProps) {
  const prefersReducedMotion = useReducedMotion();
  const addToast = useAppStore((s) => s.addToast);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<MusicRendererInstance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const beatClickRef = useRef<BeatClickPlayer | null>(null);
  const rafRef = useRef<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const batchPictureInputRef = useRef<HTMLInputElement | null>(null);
  const currentTimeRef = useRef<number>(0);

  const [visualsReady, setVisualsReady] = useState(false);
  const [audioReady, setAudioReady] = useState(false);
  const [audioMissing, setAudioMissing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [beatClicksOn, setBeatClicksOn] = useState(false);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [regeneratingScene, setRegeneratingScene] = useState(false);
  const [uploadingSceneImage, setUploadingSceneImage] = useState(false);
  const [uploadingBatchPictures, setUploadingBatchPictures] = useState(false);
  const [aiFallbackDetected, setAiFallbackDetected] = useState(preferProceduralOnly);
  const [avgFrameMs, setAvgFrameMs] = useState<number>(0);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  const summaryById = useMemo(() => {
    const map = new Map<string, MusicSceneVisualSummary>();
    for (const s of sceneSummaries) {
      map.set(s.sceneId, s);
    }
    return map;
  }, [sceneSummaries]);

  const { plannedAiCount, proceduralFallbackCount } = useMemo(() => {
    let aiTotal = 0;
    let procCount = 0;
    for (const s of plan.scenes) {
      if (s.imageSource.startsWith('upload:')) continue;
      aiTotal += 1;
      const sum = summaryById.get(s.id);
      if (!sum || sum.sourceKind === 'procedural') {
        procCount += 1;
      }
    }
    return { plannedAiCount: aiTotal, proceduralFallbackCount: procCount };
  }, [plan.scenes, summaryById]);

  const showAiFallbackBanner =
    Boolean(aiImagesNotice) ||
    preferProceduralOnly ||
    aiFallbackDetected ||
    (plannedAiCount > 0 && proceduralFallbackCount > 0);

  const beatClicksRef = useRef(beatClicksOn);
  useEffect(() => {
    beatClicksRef.current = beatClicksOn;
  }, [beatClicksOn]);

  const beatGrid = useMemo(
    () => getAdjustedBeatGrid(analysis, track.beatMultiplier ?? 1),
    [analysis, track.beatMultiplier]
  );

  const previewDims = useMemo(() => {
    if (ratio === '16:9') {
      return lowEndMode ? { width: 768, height: 432 } : { width: 960, height: 540 };
    }
    return lowEndMode ? { width: 432, height: 768 } : { width: 540, height: 960 };
  }, [ratio, lowEndMode]);

  const drawAtTime = useCallback((t: number) => {
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    renderer.renderFrame(ctx, t);
    const metrics = renderer.getMetrics();
    if (metrics.framesRendered > 0) {
      setAvgFrameMs(metrics.avgFrameMs);
    }
  }, []);

  // Load audio track blob
  useEffect(() => {
    if (!track.blobId) return;
    let cancelled = false;
    const clicker = new BeatClickPlayer();
    beatClickRef.current = clicker;

    void loadMusicBlob(track.blobId)
      .then((rec) => {
        if (cancelled) return;
        if (!rec?.blob) {
          setAudioMissing(true);
          return;
        }
        const url = URL.createObjectURL(rec.blob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audio.preload = 'auto';
        audio.onended = () => setPlaying(false);
        audioRef.current = audio;
        setAudioReady(true);
      })
      .catch(() => {
        if (!cancelled) setAudioMissing(true);
      });

    return () => {
      cancelled = true;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      clicker.dispose();
      beatClickRef.current = null;
    };
  }, [track.blobId]);

  // Initialize deterministic layer renderer + bundled fonts + resolved visuals
  const planIdSignature = useMemo(
    () => `${plan.scenes.map((s) => `${s.id}:${s.imageSource}`).join('|')}`,
    [plan.scenes]
  );

  const summariesSignature = useMemo(
    () =>
      sceneSummaries
        .map((s) => `${s.sceneId}:${s.sourceKind}:${s.cacheKey ?? ''}`)
        .join('|'),
    [sceneSummaries]
  );

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      await ensureMusicRendererFontsLoaded();
      const resolved = await resolveSceneVisuals({
        plan,
        ratio,
        width: previewDims.width,
        height: previewDims.height,
        preferProceduralOnly: true, // Hydrate uploads + cached AI + live animated procedural art without silent API charges
        skipProceduralSurface: true,
        existingSummaries: sceneSummaries,
      });

      if (cancelled) {
        for (const v of resolved.visualsMap.values()) v.dispose?.();
        return;
      }

      if (resolved.aiImagesUnavailable) {
        setAiFallbackDetected(true);
      }

      rendererRef.current?.dispose();
      const instance = createMusicRenderer({
        plan,
        analysis,
        beatMultiplier: track.beatMultiplier ?? 1,
        lyricTiming,
        lyricLanguage,
        width: previewDims.width,
        height: previewDims.height,
        visualsMap: resolved.visualsMap,
        lowEndMode,
        durationOverrideSec: durationSec,
      });
      rendererRef.current = instance;
      setVisualsReady(true);
      drawAtTime(audioRef.current?.currentTime ?? currentTimeRef.current);
    })();

    return () => {
      cancelled = true;
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    planIdSignature,
    summariesSignature,
    ratio,
    previewDims.width,
    previewDims.height,
    track.beatMultiplier,
    lowEndMode,
    durationSec,
    lyricLanguage,
  ]);

  // Keep renderer plan & redraw synced cleanly whenever mood / look / palette / lyrics update
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.updatePlan(plan);
    drawAtTime(audioRef.current?.currentTime ?? currentTimeRef.current);
  }, [plan, drawAtTime]);

  // Playback animation loop strictly synced to <audio>.currentTime
  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const step = () => {
      const audio = audioRef.current;
      const t = audio ? audio.currentTime || 0 : currentTime;
      if (t >= durationSec) {
        audio?.pause();
        setPlaying(false);
        setCurrentTime(durationSec);
        drawAtTime(Math.max(0, durationSec - 0.01));
        return;
      }
      setCurrentTime(t);
      if (beatClicksRef.current && beatClickRef.current) {
        beatClickRef.current.tick(t, beatGrid.beats, beatGrid.downbeats);
      }
      drawAtTime(t);
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playing, durationSec, beatGrid.beats, beatGrid.downbeats, drawAtTime, currentTime]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(durationSec, timeSec));
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
      beatClickRef.current?.reset(clamped, beatGrid.beats);
      setCurrentTime(clamped);
      drawAtTime(clamped);
    },
    [durationSec, beatGrid.beats, drawAtTime]
  );

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioReady) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      if ((audio.currentTime || 0) >= durationSec - 0.05) {
        audio.currentTime = 0;
        setCurrentTime(0);
      }
      beatClickRef.current?.reset(audio.currentTime || 0, beatGrid.beats);
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        // Ignore transient autoplay block
      }
    }
  }, [audioReady, playing, durationSec, beatGrid.beats]);

  const activeSceneIndex = useMemo(() => {
    for (let i = 0; i < plan.scenes.length; i++) {
      if (currentTime >= plan.scenes[i].start && currentTime < plan.scenes[i].end) {
        return i;
      }
    }
    return Math.max(0, plan.scenes.length - 1);
  }, [plan.scenes, currentTime]);

  const editingSceneIdx = useMemo(
    () => (editingSceneId ? plan.scenes.findIndex((s) => s.id === editingSceneId) : -1),
    [plan.scenes, editingSceneId]
  );
  const editingScene = editingSceneIdx >= 0 ? plan.scenes[editingSceneIdx] : null;

  const handleRegenerateSceneImage = async () => {
    if (!editingScene || editingSceneIdx < 0 || regeneratingScene) return;
    setRegeneratingScene(true);
    try {
      // Allow retrying Gemini image API even if an earlier scene/video hit fallback
      resetImageProviderSessionState();

      // Ensure scene source resets from upload if user clicks Regenerate image
      const targetScene = editingScene.imageSource.startsWith('upload:')
        ? { ...editingScene, imageSource: 'ai' }
        : editingScene;

      const res = await regenerateSingleSceneVisual({
        scene: targetScene,
        sceneIndex: editingSceneIdx,
        plan,
        ratio,
        width: previewDims.width,
        height: previewDims.height,
        preferProceduralOnly: false,
      });

      if (targetScene.imageSource !== editingScene.imageSource) {
        const nextScenes = plan.scenes.map((s) =>
          s.id === editingScene.id ? targetScene : s
        );
        onUpdatePlan({ ...plan, scenes: nextScenes });
      }

      rendererRef.current?.updateSceneVisual(editingScene.id, res.visual);
      onUpdateSceneSummary(res.summary);
      drawAtTime(currentTime);

      if (res.notice || res.billingReason) {
        setAiFallbackDetected(true);
        addToast({
          type: 'warning',
          title: res.notice ?? 'AI images unavailable',
          message: res.billingReason ?? 'Gemini image generation needs billing enabled.',
        });
      } else {
        addToast({ type: 'success', title: 'Scene visual regenerated' });
      }
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not regenerate image',
        message: err instanceof Error ? err.message : 'Try again or upload your own picture.',
      });
    } finally {
      setRegeneratingScene(false);
    }
  };

  const handleUploadSceneImage = async (file: File) => {
    if (!editingScene || editingSceneIdx < 0 || uploadingSceneImage) return;
    setUploadingSceneImage(true);
    try {
      const pic = await ingestUploadedMusicPicture(file, editingSceneIdx);
      onAddPicture(pic);

      const updatedScene = {
        ...editingScene,
        imageSource: `upload:${pic.id}`,
      };
      const nextPlan: MusicVideoPlan = {
        ...plan,
        scenes: plan.scenes.map((s) => (s.id === editingScene.id ? updatedScene : s)),
      };

      const res = await regenerateSingleSceneVisual({
        scene: updatedScene,
        sceneIndex: editingSceneIdx,
        plan: nextPlan,
        ratio,
        width: previewDims.width,
        height: previewDims.height,
        preferProceduralOnly: true,
      });

      onUpdatePlan(nextPlan);
      rendererRef.current?.updatePlan(nextPlan);
      rendererRef.current?.updateSceneVisual(editingScene.id, res.visual);
      onUpdateSceneSummary(res.summary);
      drawAtTime(currentTime);
      addToast({ type: 'success', title: 'Scene image updated' });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not load image',
        message: err instanceof Error ? err.message : 'Try a JPG, PNG, or WebP under 12 MB.',
      });
    } finally {
      setUploadingSceneImage(false);
    }
  };

  const handleChangeSceneMood = (nextMood: MusicMood) => {
    if (!editingScene) return;
    const clamped = clampSceneMotionByMood({
      ...editingScene,
      mood: nextMood,
    });
    const nextPlan: MusicVideoPlan = {
      ...plan,
      scenes: plan.scenes.map((s) => (s.id === editingScene.id ? clamped : s)),
    };
    onUpdatePlan(nextPlan);
    rendererRef.current?.updatePlan(nextPlan);
    drawAtTime(currentTimeRef.current);
  };

  const handleShuffleLooks = useCallback(() => {
    if (plan.scenes.length === 0) return;
    const nextSalt = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const baseSeed = track.contentHash || plan.concept || 'jexra';
    const nextStyles = selectProceduralStyleSequence({
      scenes: plan.scenes,
      seed: `${baseSeed}:look:${nextSalt}`,
    });

    const nextScenes = plan.scenes.map((scene, idx) => {
      const spec = getMoodMotionSpec(scene.mood, scene.energy);
      const prevMove = idx > 0 ? plan.scenes[idx - 1].camera.move : null;
      const movePool = spec.preferredCameraMoves.filter((m) => m !== prevMove);
      const nextMove =
        movePool[(idx + nextSalt.length) % Math.max(1, movePool.length)] ??
        spec.preferredCameraMoves[0];

      const prevTransition = idx > 0 ? plan.scenes[idx - 1].transitionIn : null;
      const transPool = spec.preferredTransitions.filter((t) => t !== prevTransition);
      const nextTransition =
        transPool[(idx + 1) % Math.max(1, transPool.length)] ??
        spec.preferredTransitions[0];

      const chosenStyle = nextStyles[idx] ?? scene.proceduralStyle;
      return clampSceneMotionByMood({
        ...scene,
        proceduralStyle: chosenStyle,
        sceneSeed: `${baseSeed}:look:${nextSalt}:${scene.id}:${chosenStyle}`,
        camera: {
          ...scene.camera,
          move: nextMove,
        },
        transitionIn: nextTransition,
      });
    });

    const nextPlan: MusicVideoPlan = {
      ...plan,
      lookSeed: nextSalt,
      scenes: nextScenes,
    };

    onUpdatePlan(nextPlan);
    rendererRef.current?.updatePlan(nextPlan);
    drawAtTime(audioRef.current?.currentTime ?? currentTimeRef.current);
    addToast({ type: 'success', title: 'Shuffled scene looks' });
  }, [plan, track.contentHash, onUpdatePlan, drawAtTime, addToast]);

  const handleShufflePalette = useCallback(() => {
    if (plan.scenes.length === 0) return;
    const nextSalt = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const baseSeed = track.contentHash || plan.concept || 'jexra';
    const avgEnergy =
      analysis.energyCurve.length > 0
        ? analysis.energyCurve.reduce((sum, v) => sum + v, 0) / analysis.energyCurve.length
        : 0.5;
    const dominantMood = plan.scenes[0]?.mood ?? 'calm';

    const nextBasePalette = buildProjectPalette({
      seed: `${baseSeed}:pal:${nextSalt}`,
      direction: `${plan.concept} ${plan.moodArc}`,
      mood: dominantMood,
      avgEnergy,
      bpm: beatGrid.bpm,
    });

    const nextScenes = plan.scenes.map((scene, idx) => ({
      ...scene,
      palette: shiftPaletteForSection(
        nextBasePalette,
        scene.sectionLabel,
        idx,
        scene.energy,
        `${nextSalt}:${scene.id}`
      ),
    }));

    const nextPlan: MusicVideoPlan = {
      ...plan,
      paletteSeed: nextSalt,
      palette: nextBasePalette,
      typography: {
        ...plan.typography,
        accent: nextBasePalette[4],
      },
      scenes: nextScenes,
    };

    onUpdatePlan(nextPlan);
    rendererRef.current?.updatePlan(nextPlan);
    drawAtTime(audioRef.current?.currentTime ?? currentTimeRef.current);
    addToast({ type: 'success', title: 'Shuffled color palette' });
  }, [
    plan,
    track.contentHash,
    analysis.energyCurve,
    beatGrid.bpm,
    onUpdatePlan,
    drawAtTime,
    addToast,
  ]);

  const handleBatchAddPictures = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || uploadingBatchPictures) return;

    const remainingSlots = Math.max(0, MAX_MUSIC_PICTURES - pictures.length);
    if (remainingSlots <= 0) {
      addToast({
        type: 'warning',
        title: `Maximum ${MAX_MUSIC_PICTURES} pictures already added`,
      });
      return;
    }

    setUploadingBatchPictures(true);
    try {
      const selected = files.slice(0, remainingSlots);
      const addedPics: UploadedPictureData[] = [];
      for (let i = 0; i < selected.length; i++) {
        try {
          const pic = await ingestUploadedMusicPicture(selected[i], pictures.length + addedPics.length);
          onAddPicture(pic);
          addedPics.push(pic);
        } catch {
          // Skip invalid files safely
        }
      }

      if (addedPics.length === 0) {
        addToast({
          type: 'error',
          title: 'Could not load pictures',
          message: 'Use JPG, PNG, or WebP files under 12 MB.',
        });
        return;
      }

      // Map newly uploaded pictures into non-upload scenes in order
      let picCursor = 0;
      const updatedSceneIndices: number[] = [];
      const nextScenes = plan.scenes.map((scene, idx) => {
        if (!scene.imageSource.startsWith('upload:') && picCursor < addedPics.length) {
          const pic = addedPics[picCursor++];
          updatedSceneIndices.push(idx);
          return {
            ...scene,
            imageSource: `upload:${pic.id}`,
          };
        }
        return scene;
      });

      const nextPlan: MusicVideoPlan = {
        ...plan,
        scenes: nextScenes,
      };
      onUpdatePlan(nextPlan);
      rendererRef.current?.updatePlan(nextPlan);

      for (const idx of updatedSceneIndices) {
        const sc = nextPlan.scenes[idx];
        const res = await regenerateSingleSceneVisual({
          scene: sc,
          sceneIndex: idx,
          plan: nextPlan,
          ratio,
          width: previewDims.width,
          height: previewDims.height,
          preferProceduralOnly: true,
        });
        rendererRef.current?.updateSceneVisual(sc.id, res.visual);
        onUpdateSceneSummary(res.summary);
      }

      drawAtTime(audioRef.current?.currentTime ?? currentTimeRef.current);
      addToast({
        type: 'success',
        title: `Added ${addedPics.length} ${addedPics.length === 1 ? 'picture' : 'pictures'} to your scenes`,
      });
    } finally {
      setUploadingBatchPictures(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-4">
        <input
          ref={batchPictureInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) {
              void handleBatchAddPictures(files);
            }
            if (batchPictureInputRef.current) batchPictureInputRef.current.value = '';
          }}
          className="hidden"
        />

        {/* Persistent, non-dismissible AI image fallback card */}
        {showAiFallbackBanner && (
          <div
            role="status"
            className="rounded-2xl bg-[var(--jx-surface)] border border-amber-500/40 p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-[var(--jx-text)]">
                  Code-generated backgrounds used
                  {proceduralFallbackCount > 0
                    ? ` (${proceduralFallbackCount} of ${plan.scenes.length} scenes)`
                    : ''}
                </p>
                <p className="text-[12px] text-[var(--jx-text-2)] leading-relaxed">
                  AI-generated character visuals couldn&apos;t be created for this video (Gemini image generation needs billing enabled on your API key&apos;s Google Cloud project — this is separate from text generation limits). The video below uses code-generated backgrounds instead.
                </p>
                {aiImagesNotice?.reason && (
                  <p className="text-[11px] font-mono text-[var(--jx-text-3)] break-words">
                    Reason: {aiImagesNotice.reason}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pl-6">
              <a
                href="https://ai.google.dev/gemini-api/docs/billing"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[12px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
              >
                <span>Learn how to enable billing</span>
                <ExternalLink className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              </a>

              {onRetryWithAiImages && (
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={retryingAiImages}
                  onClick={onRetryWithAiImages}
                  className="min-h-[36px] px-3 rounded-xl jexra-gradient text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {retryingAiImages ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{retryingAiImages ? 'Retrying AI images...' : 'Retry with AI images'}</span>
                </motion.button>
              )}

              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                disabled={uploadingBatchPictures || pictures.length >= MAX_MUSIC_PICTURES}
                onClick={() => batchPictureInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[12px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {uploadingBatchPictures ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)]" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                )}
                <span>Add pictures</span>
              </motion.button>
            </div>
          </div>
        )}

        {/* Preview Stage Card */}
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 sm:p-4 space-y-3.5">
          <div className="flex flex-col items-center">
            <div
              className={`relative w-full overflow-hidden rounded-2xl bg-[#050608] border border-[var(--jx-border)] ${
                ratio === '16:9' ? 'aspect-video max-w-2xl' : 'aspect-[9/16] max-w-[300px]'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={previewDims.width}
                height={previewDims.height}
                className="w-full h-full block"
              />
              {!visualsReady && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#050608]/80 text-[12px] text-[var(--jx-text-3)] gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                  <span>Preparing preview...</span>
                </div>
              )}
            </div>
          </div>

          {durationSec < 20 && (
            <p className="text-center text-[11px] text-[var(--jx-text-3)]">
              Short track under 20s — pacing adapted automatically.
            </p>
          )}

          {/* Scrub Bar with scene boundaries */}
          <div className="space-y-1.5">
            <div className="relative h-8 flex items-center">
              <div className="absolute left-0 right-0 h-1.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden pointer-events-none">
                <div
                  className="h-full jexra-gradient"
                  style={{
                    width: `${Math.min(100, Math.max(0, (currentTime / Math.max(0.1, durationSec)) * 100))}%`,
                  }}
                />
              </div>
              {plan.scenes.slice(1).map((s) => {
                const leftPct = (s.start / Math.max(0.1, durationSec)) * 100;
                return (
                  <span
                    key={s.id}
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 w-px bg-[var(--jx-text-3)]/40 pointer-events-none"
                    style={{ left: `${leftPct}%` }}
                  />
                );
              })}
              <input
                type="range"
                min={0}
                max={durationSec}
                step={0.05}
                value={currentTime}
                aria-label="Seek video preview"
                onChange={(e) => seekTo(Number.parseFloat(e.target.value))}
                className="relative z-10 w-full h-8 opacity-0 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[12px] font-mono tabular-nums text-[var(--jx-text-3)]">
              <span>{formatMusicTimestampDecimal(currentTime)}</span>
              <span>
                Scene {activeSceneIndex + 1} / {plan.scenes.length}
                {avgFrameMs > 0 ? ` · ${avgFrameMs} ms/frame` : ''}
              </span>
              <span>{formatMusicTimestampDecimal(durationSec)}</span>
            </div>
          </div>

          {/* Playback + Beat clicks */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                disabled={!audioReady}
                onClick={() => void togglePlay()}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-[13px] font-semibold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </motion.button>

              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                aria-pressed={beatClicksOn}
                onClick={() => {
                  const next = !beatClicksOn;
                  if (next) {
                    beatClickRef.current?.reset(currentTime, beatGrid.beats);
                    beatClickRef.current?.triggerClick(true);
                  }
                  setBeatClicksOn(next);
                }}
                className={`min-h-[44px] px-3 rounded-xl border text-[12px] font-medium transition-colors ${
                  beatClicksOn
                    ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/50 text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                Beat clicks
              </motion.button>
            </div>

            <BeatGridControl
              value={beatGrid.multiplier}
              layoutId="preview-beat-grid-pill"
              onChange={(next) => {
                onChangeBeatMultiplier(next);
                const nextGrid = getAdjustedBeatGrid(analysis, next);
                beatClickRef.current?.reset(currentTime, nextGrid.beats);
              }}
            />
          </div>

          {audioMissing && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 flex items-start gap-2 text-[12px] text-[var(--jx-text-2)]">
              <AlertCircle className="w-4 h-4 text-[var(--jx-accent)] shrink-0 mt-0.5" />
              <span>
                Audio file is stored only on the original device. Re-upload the song to play or export audio on this device.
              </span>
            </div>
          )}
        </section>

        {/* Scene Strip (tap any scene to edit image or mood) */}
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 sm:p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-[12px] font-medium text-[var(--jx-text-3)]">
                Scenes (tap to edit image or mood)
              </span>
              <span className="text-[11px] text-[var(--jx-text-3)]">
                {plan.scenes.length} shots · {plan.typography.style}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={handleShuffleLooks}
                className="min-h-[36px] px-2.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 transition-colors"
              >
                <Shuffle className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                <span>Shuffle looks</span>
              </motion.button>

              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={handleShufflePalette}
                className="min-h-[36px] px-2.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 transition-colors"
              >
                <Palette className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                <span>Shuffle palette</span>
              </motion.button>
            </div>
          </div>

          <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
            {plan.scenes.map((scene, idx) => {
              const summary = summaryById.get(scene.id);
              const isActive = idx === activeSceneIndex;
              const scenePal = scene.palette ?? plan.palette;
              const isUpload = scene.imageSource.startsWith('upload:') || summary?.sourceKind === 'upload';
              const isAi = !isUpload && summary?.sourceKind === 'ai';
              const sourceLabel = isUpload ? 'Photo' : isAi ? 'AI' : 'Code bg';
              return (
                <motion.button
                  key={scene.id}
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => {
                    seekTo(scene.start + 0.05);
                    setEditingSceneId(scene.id);
                  }}
                  className={`w-24 shrink-0 rounded-xl border p-1.5 text-left transition-colors ${
                    isActive
                      ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)]/60 border-[var(--jx-border)] hover:border-[var(--jx-text-3)]'
                  }`}
                >
                  <div className="w-full h-14 rounded-lg overflow-hidden bg-[#09090B] mb-1.5 relative">
                    {summary?.thumbDataUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={summary.thumbDataUrl}
                        alt={`Scene ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className="w-full h-full"
                        style={{
                          background: `linear-gradient(135deg, ${scenePal[0]}, ${scenePal[2]}, ${scenePal[4]})`,
                        }}
                      />
                    )}
                    <span
                      className={`absolute top-1 left-1 px-1 py-0.5 rounded text-[9px] font-medium ${
                        isAi
                          ? 'bg-emerald-950/85 text-emerald-200'
                          : isUpload
                            ? 'bg-sky-950/85 text-sky-200'
                            : 'bg-amber-950/85 text-amber-200'
                      }`}
                    >
                      {sourceLabel}
                    </span>
                    <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                      {formatMusicTime(scene.start)}
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-[var(--jx-text)] truncate capitalize">
                    {idx + 1}. {scene.sectionLabel}
                  </p>
                  <p className="text-[10px] text-[var(--jx-text-3)] truncate capitalize">
                    {scene.mood}
                  </p>
                </motion.button>
              );
            })}
          </div>
        </section>

        {/* Export Video CTA + Legal Note */}
        <section className="space-y-2 pt-1">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
            onClick={onOpenExport}
            className="w-full min-h-[52px] rounded-2xl jexra-gradient text-[15px] font-semibold inline-flex items-center justify-center gap-2 shadow-lg"
          >
            <Download className="w-4 h-4" />
            <span>Export video</span>
          </motion.button>
          <p className="text-center text-[12px] text-[var(--jx-text-3)]">
            Only use music you own or have the right to use.
          </p>
        </section>

        {/* Scene Edit BottomSheet (ONLY Regenerate image, Upload image, Mood picker) */}
        <BottomSheet
          open={Boolean(editingScene)}
          title={
            editingScene
              ? `Scene ${editingSceneIdx + 1} · ${editingScene.sectionLabel}`
              : 'Edit scene'
          }
          subtitle={
            editingScene
              ? `${formatMusicTimestampDecimal(editingScene.start)} to ${formatMusicTimestampDecimal(editingScene.end)}`
              : undefined
          }
          onClose={() => setEditingSceneId(null)}
        >
          {editingScene && (
            <div className="space-y-4">
              <input
                ref={uploadInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (uploadInputRef.current) uploadInputRef.current.value = '';
                  if (f) void handleUploadSceneImage(f);
                }}
                className="hidden"
              />

              {!editingScene.imageSource.startsWith('upload:') &&
                summaryById.get(editingScene.id)?.sourceKind !== 'ai' && (
                  <p className="rounded-xl bg-[var(--jx-surface-2)] border border-amber-500/35 px-3 py-2 text-[12px] text-[var(--jx-text-2)]">
                    This planned AI scene is currently using a code-generated background. Retry image generation (requires billing) or upload your own picture.
                  </p>
                )}

              <div className="grid grid-cols-2 gap-2.5">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={regeneratingScene}
                  onClick={() => void handleRegenerateSceneImage()}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {regeneratingScene ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-[var(--jx-accent)]" />
                  )}
                  <span>Regenerate image</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={uploadingSceneImage}
                  onClick={() => uploadInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {uploadingSceneImage ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                  ) : (
                    <ImagePlus className="w-4 h-4 text-[var(--jx-accent)]" />
                  )}
                  <span>Upload image</span>
                </motion.button>
              </div>

              <div className="space-y-2">
                <span className="block text-[12px] font-medium text-[var(--jx-text-3)]">
                  Mood
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {MUSIC_MOODS.map((mood) => {
                    const selected = editingScene.mood === mood;
                    return (
                      <motion.button
                        key={mood}
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                        onClick={() => handleChangeSceneMood(mood)}
                        className={`min-h-[38px] px-2.5 rounded-xl border text-[12px] font-medium capitalize transition-colors ${
                          selected
                            ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-accent)] font-semibold'
                            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                        }`}
                      >
                        {mood}
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </BottomSheet>
      </div>
    </MotionConfig>
  );
}
