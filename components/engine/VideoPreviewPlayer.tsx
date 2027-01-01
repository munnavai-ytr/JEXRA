'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  getOutputDurationSec,
  type FrameState,
  type ModuleRegistry,
  type VideoSpec,
} from '@/lib/engine';
import { fadeGainAt } from '@/lib/engine/voice';
import { filterVoiceClipsByLane, resolveVoicePieceAtTime, type VoiceLane } from '@/lib/editor/voiceClipOps';
import {
  BOUNDARY_SEEK_TOLERANCE_SEC,
  stepVoicePlaybackClock,
  type LanePlaybackCommand,
} from '@/lib/editor/voicePlaybackClock';
import { collectCaptionText } from '@/lib/fonts/scripts';
import { ensureFontLoaded } from '@/lib/fonts/store';
import {
  createVideoRenderer,
  drawCaptions,
  ensureCaptionFontsLoaded,
  getCaptionDrawOptions,
  QUALITY_TIERS,
  RendererInitError,
  setPreviewSleepingState,
  type AssetResolver,
  type PickResult,
  type RenderLook,
  type RenderQuality,
  type VideoRenderer,
} from '@/lib/render3d';
import type { SeekBarMarker } from '@/lib/edit/changeLog';
import {
  aggregateHits,
  gridSamplePoints,
  isTapGesture,
  rectFromPoints,
  type NormalizedRect,
} from '@/lib/edit/selectRegion';
import {
  completeWake,
  createPreviewSleepState,
  requestSleep,
  requestWake,
  type PreviewSleepState,
} from '@/lib/gfx/previewSleep';
import { isSafeGfxActive } from '@/lib/gfx/safeMode';

export interface PlaybackClock {
  now(): number;
  seek(t: number): void;
  play(): void;
  pause(): void;
}

export interface VideoPreviewPlayerProps {
  spec: VideoSpec;
  registry: ModuleRegistry;
  assets?: AssetResolver;
  quality?: RenderQuality;
  look?: RenderLook;
  autoPlay?: boolean;
  loop?: boolean;
  onFrame?: (f: FrameState) => void;
  className?: string;
  clock?: PlaybackClock;
  seekTo?: { t: number; nonce: number };
  voiceUrl?: string | null;
  voiceGain?: number;
  voiceOffsetSec?: number;
  voiceFadeInSec?: number;
  voiceFadeOutSec?: number;
  muted?: boolean;
  forcePause?: boolean;
  sleep?: boolean;
  minimalControls?: boolean;
  fixMode?: boolean;
  pickMarker?: { nx: number; ny: number; label: string } | null;
  onPick?: (hit: PickResult | null, nx: number, ny: number) => void;
  onPickRegion?: (result: {
    rect: NormalizedRect;
    hits: Array<{ nodeId: string; label: string }>;
  }) => void;
  selectionRect?: NormalizedRect | null;
  stageOverlay?: ReactNode;
  registerRegionSampler?: (
    fn: ((rect: NormalizedRect) => Array<{ nodeId: string; label: string }>) | null
  ) => void;
  markers?: readonly SeekBarMarker[];
  showVoiceChangedChip?: boolean;
  onMarkerClick?: (marker: SeekBarMarker) => void;
  onTimeChange?: (t: number) => void;
  hideControls?: boolean;
  fillParent?: boolean;
  maxVideoHeight?: string;
  playToggleNonce?: number;
  playRequest?: { t: number; nonce: number };
  onPlayingChange?: (playing: boolean) => void;
  frameCaptureRef?: MutableRefObject<
    ((t: number, opts?: { unedited?: boolean }) => Promise<string | null>) | null
  >;
  previewSceneEdgeRef?: MutableRefObject<
    ((sceneIndex: number, localSec: number) => void) | null
  >;
  previewSpecOverrideRef?: MutableRefObject<
    ((overrideSpec: VideoSpec | null, atTimeSec?: number) => void) | null
  >;
  projectLanguage?: string;
}

interface HudStats {
  fps: number;
  msPerFrame: number;
  calls: number;
  scenePassCalls: number;
  triangles: number;
  scenePassTriangles: number;
  diagnostics: number;
}

function formatClock(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const total = Math.floor(safe);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function capturePosterDataUrl(
  glCanvas: HTMLCanvasElement,
  captionCanvas: HTMLCanvasElement | null,
  options?: { width?: number; height?: number; quality?: number }
): string | null {
  try {
    const srcW = glCanvas.width;
    const srcH = glCanvas.height;
    if (srcW > 0 && srcH > 0 && typeof document !== 'undefined') {
      const targetW = options?.width ?? Math.min(360, srcW);
      const targetH =
        options?.height ?? Math.max(1, Math.round((srcH / srcW) * targetW));
      const off = document.createElement('canvas');
      off.width = targetW;
      off.height = targetH;
      const ctx = off.getContext('2d');
      if (ctx) {
        ctx.drawImage(glCanvas, 0, 0, targetW, targetH);
        if (captionCanvas && captionCanvas.width > 0 && captionCanvas.height > 0) {
          ctx.drawImage(captionCanvas, 0, 0, targetW, targetH);
        }
        return off.toDataURL('image/jpeg', options?.quality ?? 0.7);
      }
    }
    return glCanvas.toDataURL('image/jpeg', options?.quality ?? 0.7);
  } catch {
    return null;
  }
}

export function VideoPreviewPlayer({
  spec,
  registry,
  assets,
  quality: initialQuality = 'medium',
  look: initialLook = 'standard',
  autoPlay = false,
  loop: initialLoop = true,
  onFrame,
  className = '',
  clock,
  seekTo,
  voiceUrl = null,
  voiceGain = 1,
  voiceOffsetSec = 0,
  voiceFadeInSec = 0,
  voiceFadeOutSec = 0,
  muted: mutedProp = false,
  forcePause = false,
  sleep = false,
  minimalControls = false,
  fixMode = false,
  pickMarker = null,
  onPick,
  onPickRegion,
  selectionRect = null,
  stageOverlay,
  registerRegionSampler,
  markers,
  showVoiceChangedChip = false,
  onMarkerClick,
  onTimeChange,
  hideControls = false,
  fillParent = false,
  maxVideoHeight,
  playToggleNonce,
  playRequest,
  onPlayingChange,
  frameCaptureRef,
  previewSceneEdgeRef,
  previewSpecOverrideRef,
  projectLanguage,
}: VideoPreviewPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audio2Ref = useRef<HTMLAudioElement | null>(null);
  const gainCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const gainNode2Ref = useRef<GainNode | null>(null);
  const sourceNode2Ref = useRef<MediaElementAudioSourceNode | null>(null);

  const rendererRef = useRef<VideoRenderer | null>(null);
  const specRef = useRef<VideoSpec>(spec);
  const onFrameRef = useRef<((f: FrameState) => void) | undefined>(onFrame);
  const assetsRef = useRef<AssetResolver | undefined>(assets);
  const clockRef = useRef<PlaybackClock | undefined>(clock);

  const [safeGfx, setSafeGfx] = useState<boolean>(() => isSafeGfxActive());
  const [hudExpanded, setHudExpanded] = useState<boolean>(() => !isSafeGfxActive());
  const [quality, setQuality] = useState<RenderQuality>(initialQuality);
  const [look, setLook] = useState<RenderLook>(initialLook);
  const [loop, setLoop] = useState<boolean>(initialLoop);
  const [speed, setSpeed] = useState<1 | 0.5>(1);
  const [localMuted, setLocalMuted] = useState<boolean>(false);
  const [playing, setPlaying] = useState<boolean>(() => autoPlay && !isSafeGfxActive());
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [initError, setInitError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [sleepState, setSleepState] = useState<PreviewSleepState>(() =>
    createPreviewSleepState(sleep ? { phase: 'sleeping', posterDataUrl: null } : undefined)
  );
  const [gestureEndedNonce, setGestureEndedNonce] = useState<number>(0);
  const [stats, setStats] = useState<HudStats>({
    fps: 0,
    msPerFrame: 0,
    calls: 0,
    scenePassCalls: 0,
    triangles: 0,
    scenePassTriangles: 0,
    diagnostics: 0,
  });

  const isSleeping = sleepState.phase === 'sleeping';
  const isWaking = sleepState.phase === 'waking';

  const effectiveMuted = mutedProp || localMuted;
  const playingRef = useRef<boolean>(playing);
  const loopRef = useRef<boolean>(loop);
  const speedRef = useRef<1 | 0.5>(speed);
  const qualityRef = useRef<RenderQuality>(quality);
  const lookRef = useRef<RenderLook>(look);
  const contextLostRef = useRef<boolean>(false);
  const voiceUrlRef = useRef<string | null>(voiceUrl);
  const voiceGainRef = useRef<number>(voiceGain);
  const voiceOffsetRef = useRef<number>(voiceOffsetSec);
  const voiceFadeInRef = useRef<number>(voiceFadeInSec);
  const voiceFadeOutRef = useRef<number>(voiceFadeOutSec);
  const activeVoicePieceIdRef = useRef<string | null>(null);
  const activeVoicePieceId2Ref = useRef<string | null>(null);
  const voiceClockHoldStartRef = useRef<number | null>(null);
  const audioLastReseekMsRef = useRef<number | null>(null);
  const audio2LastReseekMsRef = useRef<number | null>(null);
  const projectLanguageRef = useRef<string | undefined>(projectLanguage);
  const mutedRef = useRef<boolean>(effectiveMuted);
  const audioErrorRef = useRef<boolean>(false);
  const audioBlockedRef = useRef<boolean>(false);
  const audio2ErrorRef = useRef<boolean>(false);
  const audio2BlockedRef = useRef<boolean>(false);
  const audio2UnlockedRef = useRef<boolean>(false);
  const lane1NeedsSeekOnLoadRef = useRef<boolean>(false);
  const forcePauseRef = useRef<boolean>(forcePause);
  const hasLane1Audio = Boolean(
    voiceUrl && spec.edit?.voiceClips?.some((p) => p.lane === 1)
  );
  const safeGfxRef = useRef<boolean>(safeGfx);
  const hudExpandedRef = useRef<boolean>(hudExpanded);
  const sleepStateRef = useRef<PreviewSleepState>(sleepState);
  const isSleepingRef = useRef<boolean>(isSleeping);
  const intentionalLossRef = useRef<boolean>(sleep);
  const wakeRenderPendingRef = useRef<boolean>(false);
  const gestureActiveRef = useRef<boolean>(false);
  const initErrorRef = useRef<string | null>(initError);
  const mountedRef = useRef<boolean>(true);
  const captureCancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    initErrorRef.current = initError;
  }, [initError]);

  useEffect(() => {
    mountedRef.current = true;
    const cancelPending = captureCancelRef;
    return () => {
      mountedRef.current = false;
      cancelPending.current?.();
    };
  }, []);

  useEffect(() => {
    sleepStateRef.current = sleepState;
    isSleepingRef.current = sleepState.phase === 'sleeping';
  }, [sleepState]);

  useEffect(() => {
    setPreviewSleepingState(isSleepingRef.current);
    return () => {
      setPreviewSleepingState(false);
    };
  }, []);

  useEffect(() => {
    const onPointerEnd = () => {
      if (!gestureActiveRef.current) return;
      gestureActiveRef.current = false;
      setGestureEndedNonce((n) => n + 1);
    };
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    return () => {
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };
  }, []);

  // Sync Safe graphics mode toggle events
  useEffect(() => {
    const syncSafe = () => {
      const active = isSafeGfxActive();
      safeGfxRef.current = active;
      setSafeGfx(active);
      if (active) {
        setHudExpanded(false);
        setPlaying(false);
      }
    };
    window.addEventListener('jexra:safegfx', syncSafe);
    return () => window.removeEventListener('jexra:safegfx', syncSafe);
  }, []);

  useEffect(() => {
    hudExpandedRef.current = hudExpanded;
  }, [hudExpanded]);

  // Default internal clock state (used when `clock` prop is not provided)
  const timeRef = useRef<number>(0);
  const lastFrameTsRef = useRef<number | null>(null);
  const lastHudTsRef = useRef<number>(0);
  const smoothedMsRef = useRef<number>(0);
  const frameSamplesRef = useRef<number[]>([]);
  const offscreenPausedRef = useRef<boolean>(false);
  const hiddenPausedRef = useRef<boolean>(false);

  // Keep latest props in refs without rebuilding renderer
  useEffect(() => {
    specRef.current = spec;
  }, [spec]);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => {
    clockRef.current = clock;
  }, [clock]);

  const onPlayingChangeRef = useRef<((playing: boolean) => void) | undefined>(onPlayingChange);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);

  useEffect(() => {
    playingRef.current = playing;
    if (clockRef.current) {
      if (playing) clockRef.current.play();
      else clockRef.current.pause();
    }
    if (!playing) {
      lastFrameTsRef.current = null;
    }
    onPlayingChangeRef.current?.(playing);
  }, [playing]);

  useEffect(() => {
    forcePauseRef.current = forcePause;
    if (!forcePause) return;
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    if (audio2Ref.current && !audio2Ref.current.paused) {
      audio2Ref.current.pause();
    }
    clockRef.current?.pause();
    if (playingRef.current) {
      playingRef.current = false;
      Promise.resolve().then(() => setPlaying(false));
    }
  }, [forcePause]);

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);

  useEffect(() => {
    speedRef.current = speed;
    for (const el of [audioRef.current, audio2Ref.current]) {
      if (!el) continue;
      try {
        el.playbackRate = speed;
      } catch {
        // ignore unsupported playbackRate
      }
    }
  }, [speed]);

  const applyLaneAudioVolume = useCallback((lane: VoiceLane, gainVal: number, isMuted: boolean) => {
    const audio = lane === 1 ? audio2Ref.current : audioRef.current;
    if (!audio) return;
    const gainNode = lane === 1 ? gainNode2Ref.current : gainNodeRef.current;
    const baseGain = Math.max(0, Math.min(1.5, Number.isFinite(gainVal) ? gainVal : 1));
    const fin = voiceFadeInRef.current;
    const fout = voiceFadeOutRef.current;
    const factor =
      fin > 0 || fout > 0 ? fadeGainAt(audio.currentTime, audio.duration, fin, fout) : 1;
    const effectiveGain = baseGain * factor;
    if (gainNode) {
      if (Math.abs(audio.volume - 1) >= 0.005) {
        audio.volume = 1;
      }
      const target = isMuted ? 0 : effectiveGain;
      if (Math.abs(gainNode.gain.value - target) >= 0.005) {
        gainNode.gain.value = target;
      }
    } else {
      const target = isMuted ? 0 : Math.min(1, effectiveGain);
      if (Math.abs(audio.volume - target) >= 0.005) {
        audio.volume = target;
      }
    }
  }, []);

  const applyAudioVolume = useCallback(
    (gainVal: number, isMuted: boolean) => {
      applyLaneAudioVolume(0, gainVal, isMuted);
      if (audio2Ref.current) {
        applyLaneAudioVolume(1, gainVal, isMuted);
      }
    },
    [applyLaneAudioVolume]
  );

  const ensureLaneGainBoost = useCallback(
    (lane: VoiceLane, gainVal: number, isMuted: boolean) => {
      const hasFade = voiceFadeInRef.current > 0 || voiceFadeOutRef.current > 0;
      const existingGain = lane === 1 ? gainNode2Ref.current : gainNodeRef.current;
      const existingSrc = lane === 1 ? sourceNode2Ref.current : sourceNodeRef.current;
      if ((gainVal <= 1 && !hasFade) || isMuted || existingGain || existingSrc) return;
      const audio = lane === 1 ? audio2Ref.current : audioRef.current;
      if (!audio || typeof window === 'undefined') return;
      const win = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const Ctor = win.AudioContext ?? win.webkitAudioContext;
      if (!Ctor) return;
      try {
        let ctx = gainCtxRef.current;
        if (!ctx) {
          ctx = new Ctor();
          gainCtxRef.current = ctx;
        }
        const src = ctx.createMediaElementSource(audio);
        const node = ctx.createGain();
        const baseGain = Math.max(0, Math.min(1.5, Number.isFinite(gainVal) ? gainVal : 1));
        const factor = hasFade
          ? fadeGainAt(audio.currentTime, audio.duration, voiceFadeInRef.current, voiceFadeOutRef.current)
          : 1;
        node.gain.value = baseGain * factor;
        src.connect(node);
        node.connect(ctx.destination);
        if (lane === 1) {
          sourceNode2Ref.current = src;
          gainNode2Ref.current = node;
        } else {
          sourceNodeRef.current = src;
          gainNodeRef.current = node;
        }
        audio.volume = 1;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
      } catch {
        // Fallback to standard element volume clamped to 1
        audio.volume = Math.min(1, gainVal);
      }
    },
    []
  );

  const ensureGainBoost = useCallback(
    (gainVal: number, isMuted: boolean) => {
      ensureLaneGainBoost(0, gainVal, isMuted);
      if (audio2Ref.current) {
        ensureLaneGainBoost(1, gainVal, isMuted);
      }
    },
    [ensureLaneGainBoost]
  );

  const pauseAllAudio = useCallback(() => {
    voiceClockHoldStartRef.current = null;
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    if (audio2Ref.current && !audio2Ref.current.paused) {
      audio2Ref.current.pause();
    }
  }, []);

  const releaseLane1Audio = useCallback(() => {
    activeVoicePieceId2Ref.current = null;
    audio2LastReseekMsRef.current = null;
    audio2ErrorRef.current = false;
    audio2BlockedRef.current = false;
    audio2UnlockedRef.current = false;
    lane1NeedsSeekOnLoadRef.current = false;
    const audio2 = audio2Ref.current;
    if (audio2) {
      try {
        audio2.pause();
        audio2.removeAttribute('src');
        audio2.load();
      } catch {
        // ignore cleanup
      }
    }
    try {
      sourceNode2Ref.current?.disconnect();
      gainNode2Ref.current?.disconnect();
    } catch {
      // ignore cleanup
    }
    sourceNode2Ref.current = null;
    gainNode2Ref.current = null;
  }, []);

  const setLane1AudioEl = useCallback((el: HTMLAudioElement | null) => {
    if (!el && audio2Ref.current) {
      try {
        audio2Ref.current.pause();
        audio2Ref.current.removeAttribute('src');
        audio2Ref.current.load();
      } catch {
        // ignore cleanup
      }
    }
    audio2Ref.current = el;
  }, []);

  const isAbortPlayError = (err: unknown): boolean =>
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'AbortError';

  const applyLaneCommand = useCallback(
    (lane: VoiceLane, cmd: LanePlaybackCommand, nowMs: number) => {
      const audio = lane === 1 ? audio2Ref.current : audioRef.current;
      const errRef = lane === 1 ? audio2ErrorRef : audioErrorRef;
      const blockedRef = lane === 1 ? audio2BlockedRef : audioBlockedRef;
      const activeIdRef = lane === 1 ? activeVoicePieceId2Ref : activeVoicePieceIdRef;
      const lastReseekRef = lane === 1 ? audio2LastReseekMsRef : audioLastReseekMsRef;

      activeIdRef.current = cmd.activePieceId;
      if (!audio || !voiceUrlRef.current || errRef.current) return;

      if (cmd.pause) {
        if (lane === 1) {
          lane1NeedsSeekOnLoadRef.current = false;
        }
        if (!audio.paused && !audio.seeking) {
          audio.pause();
        }
        return;
      }

      if (cmd.activePieceId === null) return;
      if (audio.seeking) return;

      if (cmd.seekToSec !== null) {
        if (lane === 1 && audio.readyState === 0) {
          lane1NeedsSeekOnLoadRef.current = true;
        }
        try {
          audio.currentTime = Math.max(0, cmd.seekToSec);
          if (cmd.didReseek) {
            lastReseekRef.current = nowMs;
          }
        } catch {
          // ignore
        }
      }

      if (lane === 1) audio2UnlockedRef.current = true;
      ensureLaneGainBoost(lane, voiceGainRef.current, mutedRef.current);
      if (gainCtxRef.current && gainCtxRef.current.state === 'suspended') {
        void gainCtxRef.current.resume().catch(() => {});
      }
      applyLaneAudioVolume(lane, voiceGainRef.current, mutedRef.current);
      try {
        if (audio.playbackRate !== speedRef.current) {
          audio.playbackRate = speedRef.current;
        }
      } catch {
        // ignore
      }
      if (cmd.play && (audio.paused || audio.ended)) {
        blockedRef.current = false;
        void audio.play().catch((err: unknown) => {
          if (!isAbortPlayError(err)) {
            blockedRef.current = true;
          }
        });
      }
    },
    [applyLaneAudioVolume, ensureLaneGainBoost]
  );

  const seekLaneTo = useCallback(
    (lane: VoiceLane, timelineT: number, sortedLanePieces: readonly import('@/lib/engine').EditVoiceClip[]) => {
      const audio = lane === 1 ? audio2Ref.current : audioRef.current;
      const errRef = lane === 1 ? audio2ErrorRef : audioErrorRef;
      const activeIdRef = lane === 1 ? activeVoicePieceId2Ref : activeVoicePieceIdRef;
      if (!audio || !voiceUrlRef.current || errRef.current) return;
      const res = resolveVoicePieceAtTime(sortedLanePieces, voiceOffsetRef.current, timelineT);
      if (!res.piece) {
        activeIdRef.current = null;
        if (lane === 1) lane1NeedsSeekOnLoadRef.current = false;
        if (!audio.paused) audio.pause();
        return;
      }
      activeIdRef.current = res.piece.id;
      if (lane === 1 && audio.readyState === 0) {
        lane1NeedsSeekOnLoadRef.current = true;
      }
      try {
        const maxDur =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : res.audioTimeSec;
        audio.currentTime = Math.min(maxDur, Math.max(0, res.audioTimeSec));
      } catch {
        // Element may not have metadata loaded yet
      }
      applyLaneAudioVolume(lane, voiceGainRef.current, mutedRef.current);
    },
    [applyLaneAudioVolume]
  );

  const seekAudioTo = useCallback(
    (timelineT: number) => {
      voiceClockHoldStartRef.current = null;
      audioLastReseekMsRef.current = null;
      audio2LastReseekMsRef.current = null;
      const audio = audioRef.current;
      if (!audio || !voiceUrlRef.current) return;
      const voiceClips = specRef.current.edit?.voiceClips;
      if (voiceClips !== undefined) {
        const sorted = voiceClips.slice().sort((a, b) => a.at - b.at || a.in - b.in);
        seekLaneTo(0, timelineT, filterVoiceClipsByLane(sorted, 0));
        if (audio2Ref.current) {
          seekLaneTo(1, timelineT, filterVoiceClipsByLane(sorted, 1));
        } else {
          activeVoicePieceId2Ref.current = null;
        }
        return;
      }
      if (audioErrorRef.current) return;
      activeVoicePieceIdRef.current = null;
      activeVoicePieceId2Ref.current = null;
      const targetAudioT = Math.max(0, timelineT - voiceOffsetRef.current);
      try {
        const maxDur =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : targetAudioT;
        audio.currentTime = Math.min(maxDur, targetAudioT);
      } catch {
        // Element may not have metadata loaded yet
      }
      applyLaneAudioVolume(0, voiceGainRef.current, mutedRef.current);
    },
    [applyLaneAudioVolume, seekLaneTo]
  );

  const playLaneForTime = useCallback(
    (
      lane: VoiceLane,
      timelineT: number,
      sortedLanePieces: readonly import('@/lib/engine').EditVoiceClip[],
      unlockFromGesture: boolean
    ) => {
      const audio = lane === 1 ? audio2Ref.current : audioRef.current;
      const errRef = lane === 1 ? audio2ErrorRef : audioErrorRef;
      const blockedRef = lane === 1 ? audio2BlockedRef : audioBlockedRef;
      const activeIdRef = lane === 1 ? activeVoicePieceId2Ref : activeVoicePieceIdRef;
      if (!audio || !voiceUrlRef.current || errRef.current) return;

      const res = resolveVoicePieceAtTime(sortedLanePieces, voiceOffsetRef.current, timelineT);
      if (!res.piece) {
        activeIdRef.current = null;
        if (lane === 1) lane1NeedsSeekOnLoadRef.current = false;
        // On mobile Play tap, unlock lane 1 silently so it can start later at its gap boundary
        if (lane === 1 && unlockFromGesture && !audio2UnlockedRef.current && sortedLanePieces.length > 0 && audio.paused) {
          audio2UnlockedRef.current = true;
          try {
            const prevVol = audio.volume;
            audio.volume = 0;
            void audio
              .play()
              .then(() => {
                if (activeVoicePieceId2Ref.current === null) {
                  audio.pause();
                  audio.volume = prevVol;
                } else {
                  applyLaneAudioVolume(1, voiceGainRef.current, mutedRef.current);
                }
              })
              .catch((err: unknown) => {
                audio.volume = prevVol;
                if (isAbortPlayError(err)) {
                  audio2UnlockedRef.current = false;
                } else {
                  blockedRef.current = true;
                }
              });
          } catch {
            // ignore
          }
          return;
        }
        if (!audio.paused) audio.pause();
        return;
      }

      if (audio.seeking) return;

      const boundaryChanged = activeIdRef.current !== res.piece.id;
      const targetAudioT = res.audioTimeSec;
      if (
        Number.isFinite(audio.duration) &&
        audio.duration > 0 &&
        targetAudioT >= audio.duration - 0.02
      ) {
        activeIdRef.current = null;
        if (lane === 1) lane1NeedsSeekOnLoadRef.current = false;
        if (!audio.paused) audio.pause();
        return;
      }
      if (lane === 1 && audio.readyState === 0) {
        lane1NeedsSeekOnLoadRef.current = true;
      }
      if (
        (boundaryChanged || audio.paused || audio.ended) &&
        Math.abs(audio.currentTime - targetAudioT) > BOUNDARY_SEEK_TOLERANCE_SEC
      ) {
        try {
          audio.currentTime = Math.max(0, targetAudioT);
        } catch {
          // ignore
        }
      }
      activeIdRef.current = res.piece.id;
      if (lane === 1) audio2UnlockedRef.current = true;
      ensureLaneGainBoost(lane, voiceGainRef.current, mutedRef.current);
      if (gainCtxRef.current && gainCtxRef.current.state === 'suspended') {
        void gainCtxRef.current.resume().catch(() => {});
      }
      applyLaneAudioVolume(lane, voiceGainRef.current, mutedRef.current);
      try {
        audio.playbackRate = speedRef.current;
      } catch {
        // ignore
      }
      if (audio.paused) {
        blockedRef.current = false;
        void audio.play().catch((err: unknown) => {
          if (!isAbortPlayError(err)) {
            blockedRef.current = true;
          }
        });
      }
    },
    [applyLaneAudioVolume, ensureLaneGainBoost]
  );

  const playAudioForTime = useCallback(
    (timelineT: number, unlockFromGesture = false) => {
      const audio = audioRef.current;
      if (!audio || !voiceUrlRef.current) return;
      const voiceClips = specRef.current.edit?.voiceClips;
      if (voiceClips !== undefined) {
        const sorted = voiceClips.slice().sort((a, b) => a.at - b.at || a.in - b.in);
        playLaneForTime(0, timelineT, filterVoiceClipsByLane(sorted, 0), unlockFromGesture);
        if (audio2Ref.current) {
          playLaneForTime(1, timelineT, filterVoiceClipsByLane(sorted, 1), unlockFromGesture);
        } else {
          activeVoicePieceId2Ref.current = null;
        }
        return;
      }

      if (audioErrorRef.current) return;
      activeVoicePieceIdRef.current = null;
      activeVoicePieceId2Ref.current = null;
      const targetAudioT = timelineT - voiceOffsetRef.current;
      if (targetAudioT < 0) {
        if (!audio.paused) audio.pause();
        return;
      }
      if (Number.isFinite(audio.duration) && audio.duration > 0 && targetAudioT >= audio.duration - 0.02) {
        if (!audio.paused) audio.pause();
        return;
      }
      if (Math.abs(audio.currentTime - targetAudioT) > 0.08) {
        try {
          audio.currentTime = Math.max(0, targetAudioT);
        } catch {
          // ignore
        }
      }
      ensureLaneGainBoost(0, voiceGainRef.current, mutedRef.current);
      if (gainCtxRef.current && gainCtxRef.current.state === 'suspended') {
        void gainCtxRef.current.resume().catch(() => {});
      }
      applyLaneAudioVolume(0, voiceGainRef.current, mutedRef.current);
      try {
        audio.playbackRate = speedRef.current;
      } catch {
        // ignore
      }
      if (audio.paused) {
        audioBlockedRef.current = false;
        void audio.play().catch((err: unknown) => {
          if (!isAbortPlayError(err)) {
            audioBlockedRef.current = true;
          }
        });
      }
    },
    [applyLaneAudioVolume, ensureLaneGainBoost, playLaneForTime]
  );

  const syncLane1OnReady = useCallback(
    (el: HTMLAudioElement) => {
      audio2ErrorRef.current = false;
      applyLaneAudioVolume(1, voiceGainRef.current, mutedRef.current);
      try {
        if (el.playbackRate !== speedRef.current) {
          el.playbackRate = speedRef.current;
        }
      } catch {
        // ignore
      }
      const voiceClips = specRef.current.edit?.voiceClips;
      if (!voiceClips || !voiceUrlRef.current) return;
      const sorted = voiceClips.slice().sort((a, b) => a.at - b.at || a.in - b.in);
      const lane1Pieces = filterVoiceClipsByLane(sorted, 1);

      if (!playingRef.current || forcePauseRef.current) {
        if (el.readyState >= 1) {
          lane1NeedsSeekOnLoadRef.current = false;
        }
        seekLaneTo(1, timeRef.current, lane1Pieces);
        return;
      }

      const res = resolveVoicePieceAtTime(lane1Pieces, voiceOffsetRef.current, timeRef.current);
      if (!res.piece) {
        activeVoicePieceId2Ref.current = null;
        if (el.readyState >= 1) {
          lane1NeedsSeekOnLoadRef.current = false;
        }
        if (!el.paused && !el.seeking) {
          el.pause();
        }
        return;
      }

      if (
        Number.isFinite(el.duration) &&
        el.duration > 0 &&
        res.audioTimeSec >= el.duration - 0.02
      ) {
        activeVoicePieceId2Ref.current = null;
        if (el.readyState >= 1) {
          lane1NeedsSeekOnLoadRef.current = false;
        }
        if (!el.paused && !el.seeking) el.pause();
        return;
      }

      const needsSeek =
        lane1NeedsSeekOnLoadRef.current ||
        Math.abs(el.currentTime - res.audioTimeSec) > BOUNDARY_SEEK_TOLERANCE_SEC;
      if (el.readyState >= 1) {
        lane1NeedsSeekOnLoadRef.current = false;
        if (needsSeek && !el.seeking) {
          try {
            const maxDur =
              Number.isFinite(el.duration) && el.duration > 0 ? el.duration : res.audioTimeSec;
            el.currentTime = Math.min(maxDur, Math.max(0, res.audioTimeSec));
          } catch {
            // ignore
          }
        }
      }

      activeVoicePieceId2Ref.current = res.piece.id;
      ensureLaneGainBoost(1, voiceGainRef.current, mutedRef.current);
      if (gainCtxRef.current && gainCtxRef.current.state === 'suspended') {
        void gainCtxRef.current.resume().catch(() => {});
      }
      applyLaneAudioVolume(1, voiceGainRef.current, mutedRef.current);
      if (!audio2BlockedRef.current && !el.seeking && (el.paused || el.ended)) {
        audio2UnlockedRef.current = true;
        void el.play().catch((err: unknown) => {
          if (!isAbortPlayError(err)) {
            audio2BlockedRef.current = true;
          }
        });
      }
    },
    [applyLaneAudioVolume, ensureLaneGainBoost, seekLaneTo]
  );

  // Sync voice props into refs & elements
  useEffect(() => {
    voiceUrlRef.current = voiceUrl;
    audioErrorRef.current = false;
    audioBlockedRef.current = false;
    audio2ErrorRef.current = false;
    audio2BlockedRef.current = false;
    audio2UnlockedRef.current = false;
    const audio = audioRef.current;
    if (!audio) return;
    if (!voiceUrl) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      releaseLane1Audio();
      return;
    }
    if (playingRef.current) {
      playAudioForTime(timeRef.current);
    } else {
      seekAudioTo(timeRef.current);
    }
  }, [voiceUrl, playAudioForTime, seekAudioTo, releaseLane1Audio]);

  // Release lane 1 audio element and nodes whenever lane 1 becomes empty
  useEffect(() => {
    if (!hasLane1Audio) {
      releaseLane1Audio();
    }
  }, [hasLane1Audio, releaseLane1Audio]);

  useEffect(() => {
    voiceGainRef.current = voiceGain;
    if (playingRef.current && voiceUrlRef.current) {
      ensureGainBoost(voiceGain, mutedRef.current);
    }
    applyAudioVolume(voiceGain, mutedRef.current);
  }, [voiceGain, applyAudioVolume, ensureGainBoost]);

  useEffect(() => {
    mutedRef.current = effectiveMuted;
    applyAudioVolume(voiceGainRef.current, effectiveMuted);
  }, [effectiveMuted, applyAudioVolume]);

  useEffect(() => {
    voiceOffsetRef.current = voiceOffsetSec;
    if (voiceUrlRef.current) {
      seekAudioTo(timeRef.current);
    }
  }, [voiceOffsetSec, seekAudioTo]);

  useEffect(() => {
    voiceFadeInRef.current = voiceFadeInSec;
    voiceFadeOutRef.current = voiceFadeOutSec;
    if (playingRef.current && voiceUrlRef.current) {
      ensureGainBoost(voiceGainRef.current, mutedRef.current);
    }
    applyAudioVolume(voiceGainRef.current, mutedRef.current);
  }, [voiceFadeInSec, voiceFadeOutSec, applyAudioVolume, ensureGainBoost]);

  // Keep both audio elements paused when playing toggles off
  useEffect(() => {
    if (!playing) {
      pauseAllAudio();
    }
  }, [playing, pauseAllAudio]);

  // Close optional gain AudioContext and stop both audio elements on unmount
  useEffect(() => {
    return () => {
      pauseAllAudio();
      releaseLane1Audio();
      try {
        sourceNodeRef.current?.disconnect();
        gainNodeRef.current?.disconnect();
        if (gainCtxRef.current) {
          void gainCtxRef.current.close().catch(() => {});
        }
      } catch {
        // ignore cleanup
      }
      sourceNodeRef.current = null;
      gainNodeRef.current = null;
      gainCtxRef.current = null;
    };
  }, [pauseAllAudio, releaseLane1Audio]);

  const drawFrameToCaptionCanvas = useCallback((frame: FrameState) => {
    const capCanvas = captionCanvasRef.current;
    if (!capCanvas) return;
    const tier = QUALITY_TIERS[qualityRef.current];
    if (capCanvas.width !== tier.width || capCanvas.height !== tier.height) {
      capCanvas.width = tier.width;
      capCanvas.height = tier.height;
    }
    const ctx = capCanvas.getContext('2d');
    if (ctx) {
      drawCaptions(
        ctx,
        frame.caption,
        getCaptionDrawOptions(
          capCanvas.width,
          capCanvas.height,
          specRef.current,
          undefined,
          projectLanguageRef.current
        )
      );
    }
  }, []);

  const paintFrame = useCallback(
    (t: number, measureMs: boolean) => {
      if (forcePauseRef.current && !wakeRenderPendingRef.current) return;
      const renderer = rendererRef.current;
      if (!renderer) return;

      const t0 = measureMs ? performance.now() : 0;
      const frame = renderer.renderAt(t);
      const elapsed = measureMs ? performance.now() - t0 : 0;

      drawFrameToCaptionCanvas(frame);

      if (!intentionalLossRef.current && renderer.contextLost !== contextLostRef.current) {
        contextLostRef.current = renderer.contextLost;
        setContextLost(renderer.contextLost);
      }

      if (measureMs) {
        smoothedMsRef.current =
          smoothedMsRef.current === 0
            ? elapsed
            : smoothedMsRef.current * 0.8 + elapsed * 0.2;
        frameSamplesRef.current.push(performance.now());
        const cutoff = performance.now() - 1000;
        while (frameSamplesRef.current.length > 0 && frameSamplesRef.current[0] < cutoff) {
          frameSamplesRef.current.shift();
        }
      }

      const nowMs = performance.now();
      if (!measureMs || nowMs - lastHudTsRef.current >= 160) {
        lastHudTsRef.current = nowMs;
        if (hudExpandedRef.current) {
          const info = renderer.info;
          setStats({
            fps: frameSamplesRef.current.length,
            msPerFrame: smoothedMsRef.current,
            calls: info.calls,
            scenePassCalls: info.scenePassCalls,
            triangles: info.triangles,
            scenePassTriangles: info.scenePassTriangles,
            diagnostics: renderer.diagnostics.length,
          });
        }
        setCurrentTime(frame.t);
      }

      onFrameRef.current?.(frame);
    },
    [drawFrameToCaptionCanvas]
  );

  // Repaint current frame cleanly once forcePause clears
  const prevForcePauseRef = useRef<boolean>(forcePause);
  useEffect(() => {
    const wasPaused = prevForcePauseRef.current;
    prevForcePauseRef.current = forcePause;
    if (!forcePause && wasPaused && rendererRef.current) {
      const t = clockRef.current ? clockRef.current.now() : timeRef.current;
      paintFrame(t, false);
    }
  }, [forcePause, paintFrame]);

  // Transition between awake/sleeping/waking without tearing down mid-gesture
  useEffect(() => {
    let cancelled = false;

    if (sleep) {
      if (sleepStateRef.current.phase === 'sleeping') {
        setPreviewSleepingState(true);
        return () => {
          cancelled = true;
        };
      }
      if (gestureActiveRef.current) {
        return () => {
          cancelled = true;
        };
      }

      pauseAllAudio();
      clockRef.current?.pause();
      playingRef.current = false;

      const t = clockRef.current ? clockRef.current.now() : timeRef.current;
      let posterDataUrl: string | null = sleepStateRef.current.posterDataUrl;
      const renderer = rendererRef.current;
      const glCanvas = glCanvasRef.current;
      if (renderer && glCanvas && !contextLostRef.current) {
        try {
          const frame = renderer.renderAt(t);
          drawFrameToCaptionCanvas(frame);
          posterDataUrl = capturePosterDataUrl(glCanvas, captionCanvasRef.current);
        } catch {
          posterDataUrl = null;
        }
      }

      intentionalLossRef.current = true;
      setPreviewSleepingState(true);

      Promise.resolve().then(() => {
        if (cancelled) return;
        const { nextState, action } = requestSleep(sleepStateRef.current, {
          currentTimeSec: t,
          posterDataUrl,
        });
        if (action !== 'sleep') return;
        sleepStateRef.current = nextState;
        isSleepingRef.current = true;
        setPlaying(false);
        setSleepState(nextState);
      });
    } else if (sleepStateRef.current.phase === 'sleeping') {
      Promise.resolve().then(() => {
        if (cancelled) return;
        const { nextState, action, resumeTimeSec } = requestWake(sleepStateRef.current);
        if (action !== 'wake') return;
        intentionalLossRef.current = false;
        setPreviewSleepingState(false);
        contextLostRef.current = false;
        setContextLost(false);
        timeRef.current = resumeTimeSec;
        clockRef.current?.seek(resumeTimeSec);
        playingRef.current = false;
        wakeRenderPendingRef.current = true;
        sleepStateRef.current = nextState;
        isSleepingRef.current = false;
        setPlaying(false);
        setSleepState(nextState);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [sleep, gestureEndedNonce, drawFrameToCaptionCanvas, pauseAllAudio]);

  // Create & dispose the Three.js renderer once per mount/registry change (unmounted while sleeping)
  useEffect(() => {
    if (isSleeping) {
      return;
    }
    const canvas = glCanvasRef.current;
    if (!canvas) return;

    let renderer: VideoRenderer;
    const delegatedAssets: AssetResolver = {
      getImage(assetId: string) {
        return assetsRef.current?.getImage(assetId) ?? null;
      },
    };

    let active = true;
    try {
      renderer = createVideoRenderer({
        canvas,
        registry,
        quality: qualityRef.current,
        look: lookRef.current,
        assets: delegatedAssets,
      });
    } catch (err) {
      const msg =
        err instanceof RendererInitError
          ? err.message
          : 'WebGL2 could not be initialized on this device.';
      wakeRenderPendingRef.current = false;
      Promise.resolve().then(() => {
        if (!active) return;
        setInitError(msg);
        if (sleepStateRef.current.phase === 'waking') {
          const done = completeWake(sleepStateRef.current);
          sleepStateRef.current = done;
          setSleepState(done);
        }
      });
      return () => {
        active = false;
      };
    }

    Promise.resolve().then(() => {
      if (active) setInitError(null);
    });
    rendererRef.current = renderer;
    renderer.setSpec(specRef.current);

    const stage = stageRef.current;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      renderer.resize(
        Math.max(1, rect.width),
        Math.max(1, rect.height),
        Math.min(window.devicePixelRatio || 1, 2)
      );
    }

    const handleLost = () => {
      if (intentionalLossRef.current) return;
      contextLostRef.current = true;
      setContextLost(true);
    };
    const handleRestored = () => {
      contextLostRef.current = false;
      setContextLost(false);
      paintFrame(timeRef.current, false);
    };

    canvas.addEventListener('webglcontextlost', handleLost);
    canvas.addEventListener('webglcontextrestored', handleRestored);

    paintFrame(timeRef.current, false);
    wakeRenderPendingRef.current = false;
    if (sleepStateRef.current.phase === 'waking') {
      const done = completeWake(sleepStateRef.current);
      sleepStateRef.current = done;
      Promise.resolve().then(() => {
        if (active) setSleepState(done);
      });
    }

    return () => {
      active = false;
      canvas.removeEventListener('webglcontextlost', handleLost);
      canvas.removeEventListener('webglcontextrestored', handleRestored);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [registry, paintFrame, isSleeping]);

  // Sync spec changes cleanly without tearing down WebGL context
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setSpec(spec);
    const dur = Math.max(0, getOutputDurationSec(spec));
    if (timeRef.current > dur) {
      timeRef.current = dur;
      clockRef.current?.seek(dur);
    }
    const curT = clockRef.current ? clockRef.current.now() : timeRef.current;
    if (spec.edit?.voiceClips !== undefined && voiceUrlRef.current) {
      if (playingRef.current) {
        playAudioForTime(curT);
      } else {
        seekAudioTo(curT);
      }
    }
    paintFrame(curT, false);
  }, [spec, paintFrame, playAudioForTime, seekAudioTo]);

  // Sync project language ref
  useEffect(() => {
    projectLanguageRef.current = projectLanguage;
  }, [projectLanguage]);

  // Preload selected caption font (and any missing script fallbacks) when font,
  // caption text, or project language changes, then repaint once ready.
  // Never runs during playback frame ticks.
  const captionFont = spec.captions.look?.font;
  const captionTextForFonts = collectCaptionText(spec.captions.words);
  useEffect(() => {
    let active = true;
    const lookObj = captionFont ? { font: captionFont } : undefined;
    const run = async () => {
      await ensureFontLoaded(captionFont, captionTextForFonts, {
        projectLanguage,
      });
      await ensureCaptionFontsLoaded(
        lookObj,
        typeof document !== 'undefined' ? document.fonts : undefined,
        captionTextForFonts,
        projectLanguage
      );
      if (!active || isSleepingRef.current || initErrorRef.current || !rendererRef.current) return;
      const t = clockRef.current ? clockRef.current.now() : timeRef.current;
      paintFrame(t, false);
    };
    void run();
    return () => {
      active = false;
    };
  }, [captionFont, captionTextForFonts, projectLanguage, paintFrame]);

  // Sync quality changes
  useEffect(() => {
    qualityRef.current = quality;
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setQuality(quality);
    paintFrame(clockRef.current ? clockRef.current.now() : timeRef.current, false);
  }, [quality, paintFrame]);

  // Sync look changes
  useEffect(() => {
    lookRef.current = look;
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setLook(look);
    paintFrame(clockRef.current ? clockRef.current.now() : timeRef.current, false);
  }, [look, paintFrame]);

  // Sync asset resolver changes
  useEffect(() => {
    assetsRef.current = assets;
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.invalidateAssets();
    paintFrame(clockRef.current ? clockRef.current.now() : timeRef.current, false);
  }, [assets, paintFrame]);

  // External seek trigger (e.g. scene jump chips)
  const lastSeekNonceRef = useRef<number | null>(null);
  const seekTime = seekTo?.t;
  const seekNonce = seekTo?.nonce;
  useEffect(() => {
    if (seekNonce === undefined || seekTime === undefined) return;
    if (lastSeekNonceRef.current === seekNonce) return;
    lastSeekNonceRef.current = seekNonce;
    const clamped = Math.min(getOutputDurationSec(specRef.current), Math.max(0, seekTime));
    timeRef.current = clamped;
    clockRef.current?.seek(clamped);
    seekAudioTo(clamped);
    paintFrame(clamped, false);
  }, [seekNonce, seekTime, paintFrame, seekAudioTo]);

  // ResizeObserver
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !rendererRef.current) return;
      const w = Math.max(1, entry.contentRect.width);
      const h = Math.max(1, entry.contentRect.height);
      rendererRef.current.resize(w, h, Math.min(window.devicePixelRatio || 1, 2));
      paintFrame(clockRef.current ? clockRef.current.now() : timeRef.current, false);
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, [paintFrame]);

  // Auto-pause when tab is hidden or player scrolls off-screen
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        if (playingRef.current) {
          hiddenPausedRef.current = true;
          setPlaying(false);
        }
      } else if (hiddenPausedRef.current) {
        hiddenPausedRef.current = false;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    let io: IntersectionObserver | null = null;
    const root = containerRef.current;
    if (root && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          if (!entry.isIntersecting && playingRef.current) {
            offscreenPausedRef.current = true;
            setPlaying(false);
          } else if (entry.isIntersecting && offscreenPausedRef.current) {
            offscreenPausedRef.current = false;
          }
        },
        { threshold: 0.05 }
      );
      io.observe(root);
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      io?.disconnect();
    };
  }, []);

  // Main requestAnimationFrame loop (disabled in Safe graphics mode or while sleeping)
  useEffect(() => {
    if (!playing || initError || forcePause || safeGfx || isSleeping) {
      lastFrameTsRef.current = null;
      return;
    }

    let rafId = 0;

    const tick = (ts: number) => {
      if (!playingRef.current || forcePauseRef.current) return;

      const dur = Math.max(0.001, getOutputDurationSec(specRef.current));
      const extClock = clockRef.current;
      let nextT: number;

      if (extClock) {
        nextT = extClock.now();
        if (nextT >= dur) {
          if (loopRef.current) {
            nextT = nextT % dur;
            extClock.seek(nextT);
          } else {
            nextT = dur;
            extClock.pause();
            setPlaying(false);
          }
        }
      } else {
        const rawDt =
          lastFrameTsRef.current === null ? 0 : (ts - lastFrameTsRef.current) / 1000;
        // Cap per-tick dt at 0.1s so tab resume never teleports
        const dt = Math.min(0.1, Math.max(0, rawDt)) * speedRef.current;
        const internalNext = timeRef.current + dt;

        const audio = audioRef.current;
        const audio2 = audio2Ref.current;
        const hasAudio =
          Boolean(voiceUrlRef.current) &&
          Boolean(audio) &&
          !audioErrorRef.current &&
          !audioBlockedRef.current;
        const hasAudio2 =
          Boolean(voiceUrlRef.current) &&
          Boolean(audio2) &&
          !audio2ErrorRef.current &&
          !audio2BlockedRef.current;

        const voiceClips = specRef.current.edit?.voiceClips;
        if (voiceClips !== undefined && (hasAudio || hasAudio2)) {
          const step = stepVoicePlaybackClock({
            voiceClips,
            voiceOffsetSec: voiceOffsetRef.current,
            prevTimeSec: timeRef.current,
            internalNextSec: internalNext,
            nowMs: ts,
            holdStartedMs: voiceClockHoldStartRef.current,
            lane0: {
              available: hasAudio,
              currentTime: audio?.currentTime ?? 0,
              paused: audio?.paused ?? true,
              ended: audio?.ended ?? false,
              seeking: audio?.seeking ?? false,
              readyState: audio?.readyState ?? 0,
              duration: audio?.duration ?? 0,
              activePieceId: activeVoicePieceIdRef.current,
              lastReseekMs: audioLastReseekMsRef.current,
            },
            lane1: {
              available: hasAudio2,
              currentTime: audio2?.currentTime ?? 0,
              paused: audio2?.paused ?? true,
              ended: audio2?.ended ?? false,
              seeking: audio2?.seeking ?? false,
              readyState: audio2?.readyState ?? 0,
              duration: audio2?.duration ?? 0,
              activePieceId: activeVoicePieceId2Ref.current,
              lastReseekMs: audio2LastReseekMsRef.current,
            },
          });
          voiceClockHoldStartRef.current = step.holdStartedMs;
          nextT = step.nextTimeSec;
          applyLaneCommand(0, step.lane0, ts);
          if (hasAudio2) {
            applyLaneCommand(1, step.lane1, ts);
          } else {
            activeVoicePieceId2Ref.current = null;
          }
        } else if (hasAudio && audio) {
          const offset = voiceOffsetRef.current;
          if (internalNext >= offset && audio.paused && !audio.ended) {
            const audioHasMore =
              !Number.isFinite(audio.duration) ||
              audio.duration <= 0 ||
              internalNext - offset < audio.duration - 0.02;
            if (audioHasMore) {
              playAudioForTime(internalNext);
            }
          }

          if (!audio.paused && audio.readyState >= 2 && !audio.ended) {
            if (voiceFadeInRef.current > 0 || voiceFadeOutRef.current > 0) {
              applyLaneAudioVolume(0, voiceGainRef.current, mutedRef.current);
            }
            nextT = Math.max(0, audio.currentTime + offset);
          } else {
            nextT = internalNext;
          }
        } else {
          nextT = internalNext;
        }

        if (nextT >= dur) {
          if (loopRef.current) {
            nextT = 0;
            voiceClockHoldStartRef.current = null;
            if ((hasAudio && audio) || (hasAudio2 && audio2)) {
              activeVoicePieceIdRef.current = null;
              activeVoicePieceId2Ref.current = null;
              seekAudioTo(0);
              if (voiceClips !== undefined) {
                playAudioForTime(0);
              } else if (voiceOffsetRef.current <= 0) {
                playAudioForTime(0);
              } else {
                pauseAllAudio();
              }
            }
          } else {
            nextT = dur;
            voiceClockHoldStartRef.current = null;
            activeVoicePieceIdRef.current = null;
            activeVoicePieceId2Ref.current = null;
            pauseAllAudio();
            setPlaying(false);
          }
        }
      }

      lastFrameTsRef.current = ts;
      timeRef.current = nextT;
      paintFrame(nextT, true);

      if (playingRef.current) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      lastFrameTsRef.current = null;
    };
  }, [playing, initError, forcePause, safeGfx, isSleeping, paintFrame, playAudioForTime, applyLaneCommand, seekAudioTo, applyLaneAudioVolume, pauseAllAudio]);

  const outputDurationSec = getOutputDurationSec(spec);
  const durationSec = Math.max(0.05, outputDurationSec);
  const clampedTime = Math.min(durationSec, Math.max(0, currentTime));
  const controlsDisabled = Boolean(initError) || isSleeping;

  const handleTogglePlay = useCallback(() => {
    if (forcePauseRef.current || isSleepingRef.current) return;
    if (safeGfxRef.current) {
      // Safe graphics mode renders at most one frame per user action (no continuous rAF loop)
      const dur = Math.max(0.05, getOutputDurationSec(specRef.current));
      const stepNext = timeRef.current + 0.5 >= dur ? 0 : Math.min(dur, timeRef.current + 0.5);
      timeRef.current = stepNext;
      clockRef.current?.seek(stepNext);
      seekAudioTo(stepNext);
      setCurrentTime(stepNext);
      paintFrame(stepNext, false);
      return;
    }
    const next = !playingRef.current;
    if (next) {
      if (timeRef.current >= getOutputDurationSec(specRef.current) - 0.001) {
        timeRef.current = 0;
        clockRef.current?.seek(0);
        seekAudioTo(0);
      }
      if (voiceUrlRef.current && !clockRef.current) {
        playAudioForTime(timeRef.current, true);
      }
    } else {
      pauseAllAudio();
    }
    setPlaying(next);
  }, [paintFrame, playAudioForTime, seekAudioTo, pauseAllAudio]);

  const lastPlayToggleNonceRef = useRef<number | undefined>(playToggleNonce);
  useEffect(() => {
    if (playToggleNonce === undefined) return;
    if (lastPlayToggleNonceRef.current === playToggleNonce) return;
    lastPlayToggleNonceRef.current = playToggleNonce;
    handleTogglePlay();
  }, [playToggleNonce, handleTogglePlay]);

  const lastPlayRequestNonceRef = useRef<number | null>(null);
  const playReqTime = playRequest?.t;
  const playReqNonce = playRequest?.nonce;
  useEffect(() => {
    if (playReqNonce === undefined || playReqTime === undefined) return;
    if (lastPlayRequestNonceRef.current === playReqNonce) return;
    lastPlayRequestNonceRef.current = playReqNonce;
    if (forcePauseRef.current || isSleepingRef.current) return;
    const dur = Math.max(0.05, getOutputDurationSec(specRef.current));
    const clamped = Math.min(dur, Math.max(0, Number.isFinite(playReqTime) ? playReqTime : 0));
    timeRef.current = clamped;
    clockRef.current?.seek(clamped);
    seekAudioTo(clamped);
    setCurrentTime(clamped);
    paintFrame(clamped, false);
    if (safeGfxRef.current) return;
    if (voiceUrlRef.current && !clockRef.current) {
      playAudioForTime(clamped);
    }
    setPlaying(true);
  }, [playReqNonce, playReqTime, paintFrame, playAudioForTime, seekAudioTo]);

  useEffect(() => {
    if (!frameCaptureRef) return;
    const captureFn = (
      t: number,
      opts?: { unedited?: boolean }
    ): Promise<string | null> => {
      captureCancelRef.current?.();
      if (
        !mountedRef.current ||
        isSleepingRef.current ||
        initErrorRef.current ||
        contextLostRef.current ||
        !rendererRef.current ||
        !glCanvasRef.current
      ) {
        return Promise.resolve(null);
      }
      if (playingRef.current) {
        playingRef.current = false;
        clockRef.current?.pause();
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
        }
        setPlaying(false);
      }
      const captureUnedited = Boolean(opts?.unedited && specRef.current.edit);
      const baseSpecForCapture = captureUnedited
        ? (() => {
            const { edit: _drop, ...rest } = specRef.current;
            void _drop;
            return rest as VideoSpec;
          })()
        : undefined;
      const dur = captureUnedited
        ? Math.max(0, specRef.current.meta.durationSec)
        : Math.max(0, getOutputDurationSec(specRef.current));
      const targetT = Math.min(dur, Math.max(0, Number.isFinite(t) ? t : 0));
      if (!captureUnedited) {
        timeRef.current = targetT;
        clockRef.current?.seek(targetT);
        seekAudioTo(targetT);
      }

      return new Promise<string | null>((resolve) => {
        let cancelled = false;
        let raf1 = 0;
        let raf2 = 0;
        const cleanup = () => {
          if (raf1) window.cancelAnimationFrame(raf1);
          if (raf2) window.cancelAnimationFrame(raf2);
          if (captureCancelRef.current === abort) {
            captureCancelRef.current = null;
          }
        };
        const abort = () => {
          if (cancelled) return;
          cancelled = true;
          cleanup();
          resolve(null);
        };
        captureCancelRef.current = abort;

        raf1 = window.requestAnimationFrame(() => {
          raf1 = 0;
          if (cancelled) return;
          raf2 = window.requestAnimationFrame(() => {
            raf2 = 0;
            cleanup();
            if (
              cancelled ||
              !mountedRef.current ||
              isSleepingRef.current ||
              initErrorRef.current ||
              contextLostRef.current
            ) {
              resolve(null);
              return;
            }
            const renderer = rendererRef.current;
            const glCanvas = glCanvasRef.current;
            if (!renderer || !glCanvas) {
              resolve(null);
              return;
            }
            try {
              renderer.renderAt(targetT, baseSpecForCapture);
              const dataUrl = capturePosterDataUrl(glCanvas, null, {
                width: 72,
                height: 128,
                quality: 0.6,
              });
              resolve(dataUrl);
            } catch {
              resolve(null);
            }
          });
        });
      });
    };

    frameCaptureRef.current = captureFn;
    return () => {
      captureCancelRef.current?.();
      frameCaptureRef.current = null;
    };
  }, [frameCaptureRef, seekAudioTo]);

  useEffect(() => {
    if (!previewSceneEdgeRef) return;
    const previewFn = (sceneIndex: number, localSec: number) => {
      const renderer = rendererRef.current;
      const curSpec = specRef.current;
      if (!renderer || !curSpec || isSleepingRef.current || contextLostRef.current) return;
      const sc = curSpec.scenes[sceneIndex];
      if (!sc) return;
      if (playingRef.current) {
        playingRef.current = false;
        clockRef.current?.pause();
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
        }
        setPlaying(false);
      }
      let baseStart = 0;
      for (let i = 0; i < sceneIndex; i += 1) {
        baseStart += Math.max(0, curSpec.scenes[i]?.dur ?? 0);
      }
      const clampedLocal = Math.max(0, Math.min(sc.dur, Number.isFinite(localSec) ? localSec : 0));
      const { edit: _drop, ...baseRest } = curSpec;
      void _drop;
      const cleanScenes = sc.transitionIn
        ? curSpec.scenes.map((s, idx) => {
            if (idx !== sceneIndex) return s;
            const { transitionIn: _tr, ...noTr } = s;
            void _tr;
            return noTr;
          })
        : curSpec.scenes;
      renderer.renderAt(baseStart + clampedLocal, {
        ...baseRest,
        scenes: cleanScenes,
      });
    };
    previewSceneEdgeRef.current = previewFn;
    return () => {
      previewSceneEdgeRef.current = null;
    };
  }, [previewSceneEdgeRef]);

  useEffect(() => {
    if (!previewSpecOverrideRef) return;
    const overrideFn = (overrideSpec: VideoSpec | null, atTimeSec?: number) => {
      const renderer = rendererRef.current;
      const curSpec = specRef.current;
      if (!renderer || !curSpec || isSleepingRef.current || contextLostRef.current) return;
      if (playingRef.current) {
        playingRef.current = false;
        clockRef.current?.pause();
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
        }
        setPlaying(false);
      }
      const targetSpec = overrideSpec ?? curSpec;
      const dur = Math.max(0, getOutputDurationSec(targetSpec));
      const rawT = atTimeSec !== undefined ? atTimeSec : (clockRef.current ? clockRef.current.now() : timeRef.current);
      const clampedT = Math.min(dur, Math.max(0, Number.isFinite(rawT) ? rawT : 0));
      const frame = renderer.renderAt(clampedT, overrideSpec ?? undefined);
      drawFrameToCaptionCanvas(frame);
    };
    previewSpecOverrideRef.current = overrideFn;
    return () => {
      previewSpecOverrideRef.current = null;
    };
  }, [previewSpecOverrideRef, drawFrameToCaptionCanvas]);

  const handleScrub = useCallback(
    (nextT: number) => {
      if (forcePauseRef.current || isSleepingRef.current) return;
      const clamped = Math.min(getOutputDurationSec(specRef.current), Math.max(0, nextT));
      timeRef.current = clamped;
      clockRef.current?.seek(clamped);
      seekAudioTo(clamped);
      if (playingRef.current && voiceUrlRef.current && !clockRef.current) {
        playAudioForTime(clamped);
      }
      setCurrentTime(clamped);
      paintFrame(clamped, false);
    },
    [paintFrame, seekAudioTo, playAudioForTime]
  );

  const capHeight = maxVideoHeight ?? 'min(72dvh, 640px)';
  const [dragRect, setDragRect] = useState<NormalizedRect | null>(null);
  const dragStartRef = useRef<{ nx: number; ny: number; pointerId: number } | null>(null);

  useEffect(() => {
    if (!registerRegionSampler) return;
    registerRegionSampler((rect) => {
      if (isSleeping || initError) return [];
      const pts = gridSamplePoints(rect);
      const rawHits: Array<PickResult | null> = [];
      for (const p of pts) {
        rawHits.push(rendererRef.current?.pickAt?.(p.nx, p.ny) ?? null);
      }
      return aggregateHits(rawHits);
    });
    return () => registerRegionSampler(null);
  }, [registerRegionSampler, isSleeping, initError]);

  const showPausedOverlay =
    minimalControls && !hideControls && !playing && !isSleeping && !initError && !fixMode;
  const tapToToggle = minimalControls && !hideControls && !fixMode;

  return (
    <div
      ref={containerRef}
      onPointerDown={() => {
        gestureActiveRef.current = true;
      }}
      className={
        fillParent
          ? `w-full h-full min-h-0 min-w-0 flex flex-col items-center justify-center ${
              hideControls ? '' : 'gap-2.5'
            } ${className}`
          : `w-full max-w-full overflow-x-hidden ${hideControls ? '' : 'space-y-3'} ${className}`
      }
    >
      {/* Hidden voice playback element (master clock when attached) */}
      <audio
        ref={audioRef}
        src={voiceUrl ?? undefined}
        preload="auto"
        playsInline
        className="hidden"
        onError={() => {
          audioErrorRef.current = true;
        }}
        onLoadedMetadata={() => {
          audioErrorRef.current = false;
          applyLaneAudioVolume(0, voiceGainRef.current, mutedRef.current);
          if (!playingRef.current) {
            seekAudioTo(timeRef.current);
          }
        }}
      />
      {hasLane1Audio && (
        <audio
          ref={setLane1AudioEl}
          src={voiceUrl ?? undefined}
          preload="auto"
          playsInline
          className="hidden"
          onError={() => {
            audio2ErrorRef.current = true;
          }}
          onLoadedMetadata={(e) => {
            syncLane1OnReady(e.currentTarget);
          }}
          onCanPlay={(e) => {
            syncLane1OnReady(e.currentTarget);
          }}
        />
      )}
      {/* 9:16 Stage */}
      <div
        className={
          fillParent
            ? 'w-full flex-1 min-h-0 min-w-0 flex items-center justify-center'
            : 'w-full flex justify-center'
        }
      >
        <div
          ref={stageRef}
          onPointerDown={(e) => {
            if (!fixMode || isSleeping || initError) return;
            const bounds = stageRef.current?.getBoundingClientRect();
            if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
            e.stopPropagation();
            e.preventDefault();
            const nx = Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width));
            const ny = Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height));
            dragStartRef.current = { nx, ny, pointerId: e.pointerId };
            setDragRect({ nx0: nx, ny0: ny, nx1: nx, ny1: ny });
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore capture failures on synthetic events
            }
          }}
          onPointerMove={(e) => {
            const start = dragStartRef.current;
            if (!fixMode || !start || start.pointerId !== e.pointerId) return;
            const bounds = stageRef.current?.getBoundingClientRect();
            if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
            e.preventDefault();
            const cur = {
              nx: Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)),
              ny: Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height)),
            };
            setDragRect(rectFromPoints(start, cur));
          }}
          onPointerUp={(e) => {
            const start = dragStartRef.current;
            if (!start || start.pointerId !== e.pointerId) return;
            dragStartRef.current = null;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore release failures
            }
            const bounds = stageRef.current?.getBoundingClientRect();
            setDragRect(null);
            if (!fixMode || isSleeping || initError || !bounds || bounds.width <= 0 || bounds.height <= 0) {
              return;
            }
            const cur = {
              nx: Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)),
              ny: Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height)),
            };
            const region = rectFromPoints(start, cur);
            if (isTapGesture(region, bounds.width, bounds.height)) {
              if (!onPick) return;
              const hit = rendererRef.current?.pickAt?.(cur.nx, cur.ny) ?? null;
              onPick(hit, cur.nx, cur.ny);
              return;
            }
            if (!onPickRegion) return;
            const pts = gridSamplePoints(region);
            const rawHits: Array<PickResult | null> = [];
            for (const p of pts) {
              rawHits.push(rendererRef.current?.pickAt?.(p.nx, p.ny) ?? null);
            }
            onPickRegion({ rect: region, hits: aggregateHits(rawHits) });
          }}
          onPointerCancel={(e) => {
            const start = dragStartRef.current;
            if (!start || start.pointerId !== e.pointerId) return;
            dragStartRef.current = null;
            setDragRect(null);
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore release failures
            }
          }}
          onClick={() => {
            if (fixMode) return;
            if (tapToToggle && !controlsDisabled) {
              handleTogglePlay();
            }
          }}
          className={`relative aspect-[9/16] overflow-hidden bg-black ${
            fillParent
              ? fixMode
                ? 'rounded-xl border border-[var(--jx-accent)] cursor-crosshair'
                : 'rounded-xl'
              : `w-full rounded-2xl border ${
                  fixMode
                    ? 'border-[var(--jx-accent)] cursor-crosshair'
                    : tapToToggle
                      ? 'border-[var(--jx-border)] cursor-pointer'
                      : 'border-[var(--jx-border)]'
                }`
          }`}
          style={
            fillParent
              ? {
                  isolation: 'isolate',
                  contain: 'layout paint',
                  ...(fixMode ? { touchAction: 'none' as const } : {}),
                  height: '100%',
                  maxHeight: '100%',
                  maxWidth: '100%',
                  width: 'auto',
                }
              : {
                  isolation: 'isolate',
                  contain: 'layout paint',
                  ...(fixMode ? { touchAction: 'none' as const } : {}),
                  maxHeight: capHeight,
                  maxWidth: `calc(${capHeight} * 9 / 16)`,
                }
          }
        >
          {isSleeping ? (
            sleepState.posterDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={sleepState.posterDataUrl}
                alt="3D preview paused"
                className="block w-full h-full object-cover"
              />
            ) : (
              <div
                role="img"
                aria-label="3D preview paused"
                className="w-full h-full bg-black"
              />
            )
          ) : initError ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-5 text-center space-y-3 bg-[var(--jx-surface)]">
              <AlertTriangle className="w-8 h-8 text-amber-500" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  3D preview unavailable
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                  {initError} This browser or device does not expose WebGL2. You can still inspect
                  the spec, timeline, and frame data in the other tabs.
                </p>
              </div>
            </div>
          ) : (
            <>
              <canvas
                ref={glCanvasRef}
                aria-label="3D video preview"
                className="block w-full h-full"
              />
              <canvas
                ref={captionCanvasRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full"
              />
              {isWaking && sleepState.posterDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={sleepState.posterDataUrl}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 block w-full h-full object-cover"
                />
              )}
              {contextLost && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-white p-4 text-center">
                  <RefreshCw className="w-5 h-5" />
                  <p className="text-sm font-medium">Reconnecting…</p>
                  <p className="text-xs text-white/70">
                    The graphics context was interrupted.
                  </p>
                </div>
              )}
              {(() => {
                const activeRect = fixMode && dragRect ? dragRect : selectionRect;
                if (!activeRect) return null;
                const isPoint = activeRect.nx0 === activeRect.nx1 && activeRect.ny0 === activeRect.ny1;
                if (isPoint) {
                  return (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute w-7 h-7 -translate-x-1/2 -translate-y-1/2 rounded-[6px] border-2 border-[var(--jx-accent)] bg-[var(--jx-accent)]/15"
                      style={{
                        left: `${activeRect.nx0 * 100}%`,
                        top: `${activeRect.ny0 * 100}%`,
                      }}
                    />
                  );
                }
                return (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute rounded-[6px] border-2 border-[var(--jx-accent)] bg-[var(--jx-accent)]/15"
                    style={{
                      left: `${activeRect.nx0 * 100}%`,
                      top: `${activeRect.ny0 * 100}%`,
                      width: `${(activeRect.nx1 - activeRect.nx0) * 100}%`,
                      height: `${(activeRect.ny1 - activeRect.ny0) * 100}%`,
                    }}
                  />
                );
              })()}
              {showPausedOverlay && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <div className="w-14 h-14 rounded-full bg-black/75 border border-white/20 flex items-center justify-center text-white">
                    <Play className="w-6 h-6 ml-0.5 fill-current" />
                  </div>
                </div>
              )}
            </>
          )}
          {stageOverlay}
        </div>
      </div>

      {/* Controls */}
      {!hideControls && (
        minimalControls ? (
          <div className="w-full px-0.5 py-1 space-y-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={controlsDisabled}
                aria-label={safeGfx ? 'Step forward 0.5 seconds' : playing ? 'Pause preview' : 'Play preview'}
                onClick={handleTogglePlay}
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] inline-flex items-center justify-center shrink-0 disabled:opacity-40 jx-press"
              >
                {safeGfx ? (
                  <Play className="w-4 h-4 fill-current" />
                ) : playing ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 ml-0.5 fill-current" />
                )}
              </button>

              <span className="text-xs font-mono tabular-nums text-[var(--jx-text)] whitespace-nowrap shrink-0">
                {formatClock(clampedTime)}
                <span className="text-[var(--jx-text-2)]">
                  {' '}
                  / {formatClock(outputDurationSec)}
                </span>
              </span>

              <div className="relative flex-1 min-w-0 flex flex-col justify-center">
                <input
                  type="range"
                  aria-label="Preview timeline"
                  min={0}
                  max={durationSec}
                  step={0.01}
                  value={clampedTime}
                  disabled={controlsDisabled}
                  onChange={(e) => {
                    const nextT = Number(e.target.value);
                    handleScrub(nextT);
                    onTimeChange?.(nextT);
                  }}
                  className="jx-seek-slim w-full h-11 cursor-pointer disabled:opacity-40"
                />
                {markers && markers.length > 0 && (
                  <div
                    className="relative h-2.5 w-full -mt-2"
                    aria-label="Edit marks on timeline"
                  >
                    {markers.map((marker) => (
                      <button
                        key={marker.id}
                        type="button"
                        aria-label={marker.ariaLabel}
                        onClick={() => {
                          handleScrub(marker.entry.range?.t0 ?? 0);
                          onTimeChange?.(marker.entry.range?.t0 ?? 0);
                          onMarkerClick?.(marker);
                        }}
                        style={{
                          left: `${marker.leftPct}%`,
                          width: `${Math.max(2, marker.widthPct)}%`,
                        }}
                        className="absolute top-0 h-2.5 flex items-center justify-center cursor-pointer"
                      >
                        <span className="block w-full h-1 rounded-full bg-rose-500" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {showVoiceChangedChip && (
              <div className="pl-12 pb-0.5">
                <span className="inline-block rounded-[6px] bg-rose-500/15 border border-rose-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-rose-500">
                  Voice changed
                </span>
              </div>
            )}
          </div>
        ) : (
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-3">
        {/* Scrub row */}
        <div className="space-y-1">
          <input
            type="range"
            aria-label="Preview timeline"
            min={0}
            max={durationSec}
            step={0.01}
            value={clampedTime}
            disabled={controlsDisabled}
            onChange={(e) => {
              const nextT = Number(e.target.value);
              handleScrub(nextT);
              onTimeChange?.(nextT);
            }}
            className="w-full accent-[var(--jx-accent)] min-h-[44px] cursor-pointer disabled:opacity-40"
          />
          {markers && markers.length > 0 && (
            <div
              className="relative h-4 w-full -mt-1"
              aria-label="Edit marks on timeline"
            >
              <div className="absolute inset-x-0 top-1.5 h-1 rounded-full bg-[var(--jx-surface-2)]" />
              {markers.map((marker) => (
                <button
                  key={marker.id}
                  type="button"
                  aria-label={marker.ariaLabel}
                  onClick={() => {
                    handleScrub(marker.entry.range?.t0 ?? 0);
                    onTimeChange?.(marker.entry.range?.t0 ?? 0);
                    onMarkerClick?.(marker);
                  }}
                  style={{
                    left: `${marker.leftPct}%`,
                    width: `${marker.widthPct}%`,
                  }}
                  className="absolute top-0.5 h-3 flex items-start justify-center cursor-pointer"
                >
                  <span className="block w-full h-1 mt-1 rounded-full bg-rose-500" />
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 left-0 text-[9px] leading-none text-rose-500"
                  >
                    ▾
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--jx-text-2)]">
            <div className="flex items-center gap-2">
              <span>
                {formatClock(clampedTime)} / {formatClock(outputDurationSec)}
              </span>
              {showVoiceChangedChip && (
                <span className="rounded-md bg-rose-500/15 border border-rose-500/30 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-rose-500">
                  Voice changed
                </span>
              )}
            </div>
            {!minimalControls && (
              <span>
                {QUALITY_TIERS[quality].width}×{QUALITY_TIERS[quality].height}
              </span>
            )}
          </div>
        </div>

        {/* Transport & Options */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={controlsDisabled}
            onClick={handleTogglePlay}
            className="min-h-[44px] min-w-[84px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            {safeGfx ? (
              <>
                <Play className="w-4 h-4" />
                <span>Step +0.5s</span>
              </>
            ) : (
              <>
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </>
            )}
          </button>

          {!minimalControls && (
            <>
              <button
                type="button"
                disabled={isSleeping}
                aria-pressed={loop}
                onClick={() => setLoop((v) => !v)}
                className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-40 ${
                  loop
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/15 text-[var(--jx-text)]'
                    : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>Loop</span>
              </button>

              <button
                type="button"
                disabled={isSleeping}
                onClick={() => setSpeed((s) => (s === 1 ? 0.5 : 1))}
                className="min-h-[44px] min-w-[52px] px-3 rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-xs font-mono font-semibold text-[var(--jx-text)] disabled:opacity-40"
              >
                {speed}×
              </button>

              {voiceUrl && (
                <button
                  type="button"
                  disabled={isSleeping}
                  aria-label={effectiveMuted ? 'Unmute voice' : 'Mute voice'}
                  aria-pressed={effectiveMuted}
                  onClick={() => setLocalMuted((m) => !m)}
                  className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-center disabled:opacity-40 ${
                    effectiveMuted
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text)]'
                  }`}
                >
                  {effectiveMuted ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
              )}

              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--jx-text-2)] ml-auto">
                <span className="sr-only">Quality</span>
                <select
                  aria-label="Render quality"
                  disabled={isSleeping}
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as RenderQuality)}
                  className="min-h-[44px] rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:opacity-40"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--jx-text-2)]">
                <span className="sr-only">Look</span>
                <select
                  aria-label="Render look"
                  disabled={isSleeping}
                  value={look}
                  onChange={(e) => setLook(e.target.value as RenderLook)}
                  className="min-h-[44px] rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:opacity-40"
                >
                  <option value="standard">Standard</option>
                  <option value="toon">Toon</option>
                </select>
              </label>
            </>
          )}
        </div>

        {/* Collapsible Stats HUD (shown only when advanced controls are enabled) */}
        {!minimalControls && (
          <div className="pt-2 border-t border-[var(--jx-border)] space-y-2">
            <div className="flex items-center justify-between gap-2">
              {safeGfx ? (
                <span className="text-[11px] text-[var(--jx-text-3)]">
                  Safe graphics mode active (one frame per tap)
                </span>
              ) : (
                <span className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                  Render stats
                </span>
              )}
              <button
                type="button"
                aria-expanded={hudExpanded}
                onClick={() => setHudExpanded((v) => !v)}
                className="text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] min-h-[28px] px-2 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
              >
                {hudExpanded ? 'Hide stats' : 'Show stats'}
              </button>
            </div>

            {hudExpanded && (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-[11px] font-mono tabular-nums">
                <div className="min-w-0">
                  <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                    FPS
                  </p>
                  <p className="text-[var(--jx-text)]">{stats.fps}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                    cpu ms
                  </p>
                  <p className="text-[var(--jx-text)]">{stats.msPerFrame.toFixed(1)}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                    Calls
                  </p>
                  <p className="text-[var(--jx-text)]" title="Total calls / incoming scene pass calls">
                    {stats.calls} / {stats.scenePassCalls}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                    Tris
                  </p>
                  <p
                    className="text-[var(--jx-text)]"
                    title={`Incoming scene pass: ${stats.scenePassTriangles.toLocaleString()} tris`}
                  >
                    {stats.triangles.toLocaleString()}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                    Diag
                  </p>
                  <p className={stats.diagnostics > 0 ? 'text-amber-500' : 'text-[var(--jx-text)]'}>
                    {stats.diagnostics}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
        )
      )}
    </div>
  );
}
