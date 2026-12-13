import type {
  MusicAnalyzerWorkerInbound,
  MusicAnalyzerWorkerOutbound,
} from '../../workers/musicAnalyzer.worker';
import {
  analyzeMusicPcm,
  createDegradedMusicAnalysis,
  MUSIC_ANALYSIS_TIME_CAP_MS,
} from './musicAnalyzer';
import type { MusicAnalysis } from './types';

export interface RunMusicAnalysisParams {
  mono22k: Float32Array;
  sampleRate: number;
  durationHintSec?: number;
  onProgress?: (percent: number, stage: string) => void;
  signal?: AbortSignal;
  timeCapMs?: number;
}

/**
 * Runs MusicAnalysis v1 inside a Web Worker with a strict 25 s timeout cap.
 * Never throws; returns a degraded analysis on timeout, worker failure, or error.
 */
export async function runMusicAnalysisInWorker(
  params: RunMusicAnalysisParams
): Promise<MusicAnalysis> {
  const { mono22k, sampleRate, onProgress, signal } = params;
  const timeCapMs = params.timeCapMs ?? MUSIC_ANALYSIS_TIME_CAP_MS;
  const duration =
    params.durationHintSec ??
    (mono22k.length > 0 && sampleRate > 0 ? mono22k.length / sampleRate : 30);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (typeof Worker === 'undefined') {
    return analyzeMusicPcm(mono22k, sampleRate, { onProgress, timeCapMs });
  }

  return new Promise<MusicAnalysis>((resolve, reject) => {
    const jobId = `ma_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let settled = false;
    let worker: Worker | null = null;
    let capTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (capTimer) {
        clearTimeout(capTimer);
        capTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        worker = null;
      }
    };

    const finish = (analysis: MusicAnalysis) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(analysis);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (worker) {
        try {
          worker.postMessage({
            type: 'cancel',
            jobId,
          } satisfies MusicAnalyzerWorkerInbound);
        } catch {
          // ignore
        }
      }
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    capTimer = setTimeout(() => {
      finish(createDegradedMusicAnalysis(duration, sampleRate));
    }, timeCapMs + 300);

    try {
      worker = new Worker(
        new URL('../../workers/musicAnalyzer.worker.ts', import.meta.url),
        { type: 'module' }
      );

      worker.onmessage = (event: MessageEvent<MusicAnalyzerWorkerOutbound>) => {
        const msg = event.data;
        if (!msg || msg.jobId !== jobId) return;
        if (msg.type === 'progress') {
          onProgress?.(msg.percent, msg.stage);
        } else if (msg.type === 'done') {
          finish(msg.analysis);
        }
      };

      worker.onerror = () => {
        // Fallback inline before giving up if worker fails to load
        try {
          const inline = analyzeMusicPcm(mono22k, sampleRate, {
            onProgress,
            timeCapMs: Math.min(10_000, timeCapMs),
          });
          finish(inline);
        } catch {
          finish(createDegradedMusicAnalysis(duration, sampleRate));
        }
      };

      // Send a view/copy so caller retains mono22k for 16k WAV export if lyrics exist
      const copy = new Float32Array(mono22k);
      worker.postMessage(
        {
          type: 'analyze',
          jobId,
          samples: copy,
          sampleRate,
          timeCapMs,
        } satisfies MusicAnalyzerWorkerInbound,
        [copy.buffer]
      );
    } catch {
      try {
        const inline = analyzeMusicPcm(mono22k, sampleRate, { onProgress, timeCapMs });
        finish(inline);
      } catch {
        finish(createDegradedMusicAnalysis(duration, sampleRate));
      }
    }
  });
}
