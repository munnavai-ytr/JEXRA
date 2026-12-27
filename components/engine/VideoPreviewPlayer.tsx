'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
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
import type { FrameState, ModuleRegistry, VideoSpec } from '@/lib/engine';
import {
  createVideoRenderer,
  drawCaptions,
  getCaptionDrawOptions,
  QUALITY_TIERS,
  RendererInitError,
  type AssetResolver,
  type RenderLook,
  type RenderQuality,
  type VideoRenderer,
} from '@/lib/render3d';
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
  muted?: boolean;
  forcePause?: boolean;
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
  muted: mutedProp = false,
  forcePause = false,
}: VideoPreviewPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const gainCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);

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
  const [stats, setStats] = useState<HudStats>({
    fps: 0,
    msPerFrame: 0,
    calls: 0,
    scenePassCalls: 0,
    triangles: 0,
    scenePassTriangles: 0,
    diagnostics: 0,
  });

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
  const mutedRef = useRef<boolean>(effectiveMuted);
  const audioErrorRef = useRef<boolean>(false);
  const audioBlockedRef = useRef<boolean>(false);
  const forcePauseRef = useRef<boolean>(forcePause);
  const safeGfxRef = useRef<boolean>(safeGfx);
  const hudExpandedRef = useRef<boolean>(hudExpanded);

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

  useEffect(() => {
    playingRef.current = playing;
    if (clockRef.current) {
      if (playing) clockRef.current.play();
      else clockRef.current.pause();
    }
    if (!playing) {
      lastFrameTsRef.current = null;
    }
  }, [playing]);

  useEffect(() => {
    forcePauseRef.current = forcePause;
    if (!forcePause) return;
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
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
    if (audioRef.current) {
      try {
        audioRef.current.playbackRate = speed;
      } catch {
        // ignore unsupported playbackRate
      }
    }
  }, [speed]);

  const applyAudioVolume = useCallback((gainVal: number, isMuted: boolean) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clampedGain = Math.max(0, Math.min(1.5, Number.isFinite(gainVal) ? gainVal : 1));
    if (gainNodeRef.current) {
      audio.volume = 1;
      gainNodeRef.current.gain.value = isMuted ? 0 : clampedGain;
    } else {
      audio.volume = isMuted ? 0 : Math.min(1, clampedGain);
    }
  }, []);

  const ensureGainBoost = useCallback(
    (gainVal: number, isMuted: boolean) => {
      if (gainVal <= 1 || isMuted || gainNodeRef.current || sourceNodeRef.current) return;
      const audio = audioRef.current;
      if (!audio || typeof window === 'undefined') return;
      const win = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const Ctor = win.AudioContext ?? win.webkitAudioContext;
      if (!Ctor) return;
      try {
        const ctx = new Ctor();
        const src = ctx.createMediaElementSource(audio);
        const node = ctx.createGain();
        node.gain.value = gainVal;
        src.connect(node);
        node.connect(ctx.destination);
        gainCtxRef.current = ctx;
        sourceNodeRef.current = src;
        gainNodeRef.current = node;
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

  const seekAudioTo = useCallback((timelineT: number) => {
    const audio = audioRef.current;
    if (!audio || !voiceUrlRef.current || audioErrorRef.current) return;
    const targetAudioT = Math.max(0, timelineT - voiceOffsetRef.current);
    try {
      const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : targetAudioT;
      audio.currentTime = Math.min(maxDur, targetAudioT);
    } catch {
      // Element may not have metadata loaded yet
    }
  }, []);

  const playAudioForTime = useCallback(
    (timelineT: number) => {
      const audio = audioRef.current;
      if (!audio || !voiceUrlRef.current || audioErrorRef.current) return;
      const targetAudioT = timelineT - voiceOffsetRef.current;
      if (targetAudioT < 0) {
        if (!audio.paused) audio.pause();
        return;
      }
      if (Number.isFinite(audio.duration) && audio.duration > 0 && targetAudioT >= audio.duration - 0.02) {
        if (!audio.paused) audio.pause();
        return;
      }
      ensureGainBoost(voiceGainRef.current, mutedRef.current);
      if (gainCtxRef.current && gainCtxRef.current.state === 'suspended') {
        void gainCtxRef.current.resume().catch(() => {});
      }
      applyAudioVolume(voiceGainRef.current, mutedRef.current);
      try {
        audio.playbackRate = speedRef.current;
      } catch {
        // ignore
      }
      if (Math.abs(audio.currentTime - targetAudioT) > 0.08) {
        try {
          audio.currentTime = Math.max(0, targetAudioT);
        } catch {
          // ignore
        }
      }
      if (audio.paused) {
        audioBlockedRef.current = false;
        void audio.play().catch(() => {
          audioBlockedRef.current = true;
        });
      }
    },
    [applyAudioVolume, ensureGainBoost]
  );

  // Sync voice props into refs & element
  useEffect(() => {
    voiceUrlRef.current = voiceUrl;
    audioErrorRef.current = false;
    audioBlockedRef.current = false;
    const audio = audioRef.current;
    if (!audio) return;
    if (!voiceUrl) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      return;
    }
    if (playingRef.current) {
      playAudioForTime(timeRef.current);
    } else {
      seekAudioTo(timeRef.current);
    }
  }, [voiceUrl, playAudioForTime, seekAudioTo]);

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

  // Keep audio element paused when playing toggles off
  useEffect(() => {
    if (!playing && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
  }, [playing]);

  // Close optional gain AudioContext on unmount
  useEffect(() => {
    return () => {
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
  }, []);

  const paintFrame = useCallback(
    (t: number, measureMs: boolean) => {
      if (forcePauseRef.current) return;
      const renderer = rendererRef.current;
      if (!renderer) return;

      const t0 = measureMs ? performance.now() : 0;
      const frame = renderer.renderAt(t);
      const elapsed = measureMs ? performance.now() - t0 : 0;

      const capCanvas = captionCanvasRef.current;
      if (capCanvas) {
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
            getCaptionDrawOptions(capCanvas.width, capCanvas.height, specRef.current)
          );
        }
      }

      if (renderer.contextLost !== contextLostRef.current) {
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
    []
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

  // Create & dispose the Three.js renderer once per mount/registry change
  useEffect(() => {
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
      Promise.resolve().then(() => {
        if (active) setInitError(msg);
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

    return () => {
      active = false;
      canvas.removeEventListener('webglcontextlost', handleLost);
      canvas.removeEventListener('webglcontextrestored', handleRestored);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [registry, paintFrame]);

  // Sync spec changes cleanly without tearing down WebGL context
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.setSpec(spec);
    const dur = Math.max(0, spec.meta.durationSec);
    if (timeRef.current > dur) {
      timeRef.current = 0;
      clockRef.current?.seek(0);
    }
    paintFrame(clockRef.current ? clockRef.current.now() : timeRef.current, false);
  }, [spec, paintFrame]);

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
    const clamped = Math.min(specRef.current.meta.durationSec, Math.max(0, seekTime));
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

  // Main requestAnimationFrame loop (disabled in Safe graphics mode)
  useEffect(() => {
    if (!playing || initError || forcePause || safeGfx) {
      lastFrameTsRef.current = null;
      return;
    }

    let rafId = 0;

    const tick = (ts: number) => {
      if (!playingRef.current || forcePauseRef.current) return;

      const dur = Math.max(0.001, specRef.current.meta.durationSec);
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
        const hasAudio =
          Boolean(voiceUrlRef.current) &&
          Boolean(audio) &&
          !audioErrorRef.current &&
          !audioBlockedRef.current;

        if (hasAudio && audio) {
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
            if (hasAudio && audio) {
              seekAudioTo(0);
              if (voiceOffsetRef.current <= 0) {
                playAudioForTime(0);
              } else {
                audio.pause();
              }
            }
          } else {
            nextT = dur;
            if (audio && !audio.paused) {
              audio.pause();
            }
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
  }, [playing, initError, forcePause, safeGfx, paintFrame, playAudioForTime, seekAudioTo]);

  const durationSec = Math.max(0.05, spec.meta.durationSec);
  const clampedTime = Math.min(durationSec, Math.max(0, currentTime));

  const handleTogglePlay = useCallback(() => {
    if (forcePauseRef.current) return;
    if (safeGfxRef.current) {
      // Safe graphics mode renders at most one frame per user action (no continuous rAF loop)
      const dur = Math.max(0.05, specRef.current.meta.durationSec);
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
      if (timeRef.current >= specRef.current.meta.durationSec - 0.001) {
        timeRef.current = 0;
        clockRef.current?.seek(0);
        seekAudioTo(0);
      }
      if (voiceUrlRef.current && !clockRef.current) {
        playAudioForTime(timeRef.current);
      }
    } else if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    setPlaying(next);
  }, [paintFrame, playAudioForTime, seekAudioTo]);

  const handleScrub = useCallback(
    (nextT: number) => {
      if (forcePauseRef.current) return;
      const clamped = Math.min(specRef.current.meta.durationSec, Math.max(0, nextT));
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

  return (
    <div
      ref={containerRef}
      className={`w-full max-w-full overflow-x-hidden space-y-3 ${className}`}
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
          applyAudioVolume(voiceGainRef.current, mutedRef.current);
          if (!playingRef.current) {
            seekAudioTo(timeRef.current);
          }
        }}
      />
      {/* 9:16 Stage */}
      <div className="w-full flex justify-center">
        <div
          ref={stageRef}
          className="relative w-full aspect-[9/16] rounded-2xl overflow-hidden border border-[var(--jx-border)] bg-black"
          style={{
            isolation: 'isolate',
            contain: 'layout paint',
            maxHeight: 'min(72dvh, 640px)',
            maxWidth: 'calc(min(72dvh, 640px) * 9 / 16)',
          }}
        >
          {initError ? (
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
              {contextLost && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-white p-4 text-center">
                  <RefreshCw className="w-5 h-5" />
                  <p className="text-sm font-medium">Reconnecting…</p>
                  <p className="text-xs text-white/70">
                    The graphics context was interrupted.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Controls */}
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
            disabled={Boolean(initError)}
            onChange={(e) => handleScrub(Number(e.target.value))}
            className="w-full accent-[var(--jx-accent)] min-h-[44px] cursor-pointer disabled:opacity-40"
          />
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--jx-text-2)]">
            <span>
              {formatClock(clampedTime)} / {formatClock(spec.meta.durationSec)}
            </span>
            <span>
              {QUALITY_TIERS[quality].width}×{QUALITY_TIERS[quality].height}
            </span>
          </div>
        </div>

        {/* Transport & Options */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(initError)}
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

          <button
            type="button"
            aria-pressed={loop}
            onClick={() => setLoop((v) => !v)}
            className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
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
            onClick={() => setSpeed((s) => (s === 1 ? 0.5 : 1))}
            className="min-h-[44px] min-w-[52px] px-3 rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-xs font-mono font-semibold text-[var(--jx-text)]"
          >
            {speed}×
          </button>

          {voiceUrl && (
            <button
              type="button"
              aria-label={effectiveMuted ? 'Unmute voice' : 'Mute voice'}
              aria-pressed={effectiveMuted}
              onClick={() => setLocalMuted((m) => !m)}
              className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-center transition-colors ${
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
              value={quality}
              onChange={(e) => setQuality(e.target.value as RenderQuality)}
              className="min-h-[44px] rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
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
              value={look}
              onChange={(e) => setLook(e.target.value as RenderLook)}
              className="min-h-[44px] rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <option value="standard">Standard</option>
              <option value="toon">Toon</option>
            </select>
          </label>
        </div>

        {/* Collapsible Stats HUD (collapsed by default in Safe graphics mode) */}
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
      </div>
    </div>
  );
}
