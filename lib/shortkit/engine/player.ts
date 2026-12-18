import type { Compositor } from './compose';
import type { ShortScene } from './types';

export interface PlayerTickState {
  frame: number;
  playing: boolean;
  avgMs: number;
  dropped: number;
  fps: number;
}

export interface PlayerOpts {
  /** Minimum interval between throttled React UI tick notifications (default 250ms = max 4 Hz). */
  emitIntervalMs?: number;
  /** Maximum continuous playback duration in seconds before auto-pausing (default 20s). */
  maxPlaySec?: number;
  /** Called when playback auto-pauses due to maxPlaySec cap. */
  onAutoPause?: (reason: 'time-cap') => void;
}

export interface ThrottledPublisher<T> {
  publish: (value: T, force?: boolean) => boolean;
  reset: () => void;
}

/**
 * Pure time-gated publisher used to cap React UI updates (<= 4 Hz while playing)
 * while always forwarding forced state transitions (pause, seek, stop).
 */
export function createThrottledPublisher<T>(
  listener: (value: T) => void,
  minIntervalMs = 250,
  nowFn: () => number = () =>
    typeof performance !== 'undefined' ? performance.now() : Date.now()
): ThrottledPublisher<T> {
  let lastEmitAt = -Infinity;

  return {
    publish(value: T, force = false): boolean {
      const now = nowFn();
      if (!force && now - lastEmitAt < minIntervalMs) {
        return false;
      }
      lastEmitAt = now;
      listener(value);
      return true;
    },
    reset() {
      lastEmitAt = -Infinity;
    },
  };
}

export interface Player {
  play(): void;
  pause(): void;
  toggle(): void;
  seek(F: number): void; // seek renders synchronously
  readonly playing: boolean;
  readonly frame: number;
  loop: boolean;
  onTick(cb: (s: PlayerTickState) => void): () => void; // returns unsubscribe
  dispose(): void;
}

export function createPlayer(
  comp: Compositor,
  scene: ShortScene,
  getOpts: () => Parameters<Compositor['draw']>[1],
  playerOpts?: PlayerOpts
): Player {
  const maxFrame = Math.max(0, scene.frames - 1);
  const clampFrame = (f: number) =>
    Math.max(0, Math.min(maxFrame, Math.round(Number.isFinite(f) ? f : 0)));
  const emitIntervalMs = playerOpts?.emitIntervalMs ?? 250;
  const maxPlayMs = Math.max(1000, (playerOpts?.maxPlaySec ?? 20) * 1000);

  let isPlaying = false;
  let isDisposed = false;
  let isLoop = false; // Default Loop OFF for phone safety
  let currentFrame = 0;
  let startFrame = 0;
  let lastStep = 0;
  let t0 = 0;
  let playStartedAt = 0;
  let rafId = 0;
  let dropped = 0;

  const drawTimes: number[] = [];
  const renderTimestamps: number[] = [];
  const listeners = new Set<(s: PlayerTickState) => void>();

  const publisher = createThrottledPublisher<PlayerTickState>(
    (state) => {
      listeners.forEach((cb) => cb(state));
    },
    emitIntervalMs,
    () => performance.now()
  );

  const computeAvgMs = () => {
    if (drawTimes.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < drawTimes.length; i++) sum += drawTimes[i];
    return sum / drawTimes.length;
  };

  const computeFps = (now: number) => {
    while (renderTimestamps.length > 0 && renderTimestamps[0] < now - 1000) {
      renderTimestamps.shift();
    }
    return renderTimestamps.length;
  };

  const emit = (now = performance.now(), force = false) => {
    const state: PlayerTickState = {
      frame: currentFrame,
      playing: isPlaying,
      avgMs: computeAvgMs(),
      dropped,
      fps: computeFps(now),
    };
    publisher.publish(state, force);
  };

  const recordDraw = (ms: number, now: number) => {
    if (drawTimes.length >= 30) drawTimes.shift();
    drawTimes.push(ms);
    renderTimestamps.push(now);
    computeFps(now);
  };

  const renderNow = (f: number) => {
    const now = performance.now();
    const { ms } = comp.draw(f, getOpts());
    recordDraw(ms, now);
    return now;
  };

  const tick = (now: number) => {
    if (!isPlaying || isDisposed) return;

    // Auto-pause after continuous playback cap (20s default) so a phone never runs hot unattended
    if (now - playStartedAt >= maxPlayMs) {
      isPlaying = false;
      rafId = 0;
      emit(now, true);
      playerOpts?.onAutoPause?.('time-cap');
      return;
    }

    const targetStep =
      startFrame + Math.floor(((now - t0) * scene.fps) / 1000);

    if (targetStep > lastStep) {
      if (!isLoop && targetStep >= maxFrame) {
        const skipped = Math.max(0, maxFrame - lastStep - 1);
        dropped += skipped;
        lastStep = maxFrame;
        let emitNow = now;
        if (currentFrame !== maxFrame) {
          currentFrame = maxFrame;
          emitNow = renderNow(currentFrame);
        }
        isPlaying = false;
        rafId = 0;
        emit(emitNow, true);
        return;
      }

      const skipped = Math.max(0, targetStep - lastStep - 1);
      dropped += skipped;
      lastStep = targetStep;

      const nextFrame = isLoop
        ? ((targetStep % scene.frames) + scene.frames) % scene.frames
        : targetStep;

      if (nextFrame !== currentFrame) {
        currentFrame = nextFrame;
        const emitNow = renderNow(currentFrame);
        emit(emitNow, false); // Throttled to <= 4 Hz while playing
      }
    }

    if (isPlaying && !isDisposed) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const play = () => {
    if (isPlaying || isDisposed) return;
    if (!isLoop && currentFrame >= maxFrame) {
      currentFrame = 0;
      renderNow(currentFrame);
    }
    isPlaying = true;
    startFrame = currentFrame;
    lastStep = currentFrame;
    t0 = performance.now();
    playStartedAt = t0;
    emit(t0, true);
    rafId = window.requestAnimationFrame(tick);
  };

  const pause = () => {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (!isPlaying) return;
    isPlaying = false;
    emit(performance.now(), true);
  };

  const toggle = () => {
    if (isPlaying) pause();
    else play();
  };

  const seek = (F: number) => {
    if (isDisposed) return;
    const next = clampFrame(F);
    currentFrame = next;
    if (isPlaying) {
      startFrame = next;
      lastStep = next;
      t0 = performance.now();
    }
    const emitNow = renderNow(currentFrame);
    emit(emitNow, true);
  };

  const onTick = (cb: (s: PlayerTickState) => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };

  const dispose = () => {
    isDisposed = true;
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    isPlaying = false;
    listeners.clear();
  };

  return {
    play,
    pause,
    toggle,
    seek,
    get playing() {
      return isPlaying;
    },
    get frame() {
      return currentFrame;
    },
    get loop() {
      return isLoop;
    },
    set loop(v: boolean) {
      isLoop = v;
    },
    onTick,
    dispose,
  };
}
