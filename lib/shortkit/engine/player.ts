import type { Compositor } from './compose';
import type { ShortScene } from './types';

export interface PlayerTickState {
  frame: number;
  playing: boolean;
  avgMs: number;
  dropped: number;
  fps: number;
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
  getOpts: () => Parameters<Compositor['draw']>[1]
): Player {
  const maxFrame = Math.max(0, scene.frames - 1);
  const clampFrame = (f: number) =>
    Math.max(0, Math.min(maxFrame, Math.round(Number.isFinite(f) ? f : 0)));

  let isPlaying = false;
  let isDisposed = false;
  let isLoop = true;
  let currentFrame = 0;
  let startFrame = 0;
  let lastStep = 0;
  let t0 = 0;
  let rafId = 0;
  let dropped = 0;

  const drawTimes: number[] = [];
  const renderTimestamps: number[] = [];
  const listeners = new Set<(s: PlayerTickState) => void>();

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

  const emit = (now = performance.now()) => {
    const state: PlayerTickState = {
      frame: currentFrame,
      playing: isPlaying,
      avgMs: computeAvgMs(),
      dropped,
      fps: computeFps(now),
    };
    listeners.forEach((cb) => cb(state));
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
        emit(emitNow);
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
        emit(emitNow);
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
    emit(t0);
    rafId = window.requestAnimationFrame(tick);
  };

  const pause = () => {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (!isPlaying) return;
    isPlaying = false;
    emit();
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
    emit(emitNow);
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
