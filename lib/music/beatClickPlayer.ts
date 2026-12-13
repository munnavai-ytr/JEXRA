/**
 * Soft WebAudio click synthesizer for reviewing detected beat grids alongside music playback.
 */
export class BeatClickPlayer {
  private ctx: AudioContext | null = null;
  private lastPlayedBeatIdx = -1;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      return this.ctx;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      this.ctx = new AudioCtx();
      return this.ctx;
    } catch {
      return null;
    }
  }

  reset(currentTimeSec = 0, beats: number[] = []): void {
    let idx = -1;
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] <= currentTimeSec + 0.02) {
        idx = i;
      } else {
        break;
      }
    }
    this.lastPlayedBeatIdx = idx;
  }

  triggerClick(isDownbeat: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isDownbeat ? 1180 : 840, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(isDownbeat ? 0.16 : 0.09, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } catch {
      // Ignore WebAudio transient errors
    }
  }

  tick(currentTimeSec: number, beats: number[], downbeats: number[] = []): void {
    if (!beats || beats.length === 0) return;

    // Detect seeks backward or large jumps
    if (
      this.lastPlayedBeatIdx >= 0 &&
      this.lastPlayedBeatIdx < beats.length &&
      currentTimeSec < beats[this.lastPlayedBeatIdx] - 0.15
    ) {
      this.reset(currentTimeSec, beats);
      return;
    }

    const nextIdx = this.lastPlayedBeatIdx + 1;
    if (nextIdx >= beats.length) return;

    const beatTime = beats[nextIdx];
    if (currentTimeSec >= beatTime - 0.015 && currentTimeSec <= beatTime + 0.12) {
      this.lastPlayedBeatIdx = nextIdx;
      const isDownbeat = downbeats.some((d) => Math.abs(d - beatTime) < 0.04);
      this.triggerClick(isDownbeat);
    } else if (currentTimeSec > beatTime + 0.12) {
      this.reset(currentTimeSec, beats);
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.lastPlayedBeatIdx = -1;
  }
}
