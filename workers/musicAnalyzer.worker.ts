/// <reference lib="webworker" />

import {
  analyzeMusicPcm,
  createDegradedMusicAnalysis,
  MUSIC_ANALYSIS_TIME_CAP_MS,
} from '../lib/music/musicAnalyzer';
import type { MusicAnalysis } from '../lib/music/types';

export interface MusicAnalyzerWorkerRequest {
  type: 'analyze';
  jobId: string;
  samples: Float32Array;
  sampleRate: number;
  timeCapMs?: number;
}

export interface MusicAnalyzerWorkerCancelRequest {
  type: 'cancel';
  jobId: string;
}

export type MusicAnalyzerWorkerInbound =
  | MusicAnalyzerWorkerRequest
  | MusicAnalyzerWorkerCancelRequest;

export interface MusicAnalyzerWorkerProgress {
  type: 'progress';
  jobId: string;
  percent: number;
  stage: string;
}

export interface MusicAnalyzerWorkerDone {
  type: 'done';
  jobId: string;
  analysis: MusicAnalysis;
}

export type MusicAnalyzerWorkerOutbound =
  | MusicAnalyzerWorkerProgress
  | MusicAnalyzerWorkerDone;

const cancelledJobs = new Set<string>();

self.onmessage = (event: MessageEvent<MusicAnalyzerWorkerInbound>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    cancelledJobs.add(msg.jobId);
    return;
  }

  if (msg.type === 'analyze') {
    const { jobId, samples, sampleRate, timeCapMs } = msg;
    const duration =
      samples && sampleRate > 0 ? samples.length / sampleRate : 30;
    try {
      const analysis = analyzeMusicPcm(samples, sampleRate, {
        timeCapMs: timeCapMs ?? MUSIC_ANALYSIS_TIME_CAP_MS,
        shouldAbort: () => cancelledJobs.has(jobId),
        onProgress: (percent, stage) => {
          self.postMessage({
            type: 'progress',
            jobId,
            percent,
            stage,
          } satisfies MusicAnalyzerWorkerProgress);
        },
      });
      cancelledJobs.delete(jobId);
      self.postMessage({
        type: 'done',
        jobId,
        analysis,
      } satisfies MusicAnalyzerWorkerDone);
    } catch {
      cancelledJobs.delete(jobId);
      self.postMessage({
        type: 'done',
        jobId,
        analysis: createDegradedMusicAnalysis(duration, sampleRate),
      } satisfies MusicAnalyzerWorkerDone);
    }
  }
};
