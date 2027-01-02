import { EXPORT_QUEUE_HIGH_WATER, type ExportPlan } from './plan';
import { ExportError } from './errors';

export interface FrameLike {
  close(): void;
}

export interface VideoEncoderLike<TFrame extends FrameLike = FrameLike> {
  readonly encodeQueueSize: number;
  encode(frame: TFrame, opts?: { keyFrame?: boolean }): void;
  flush(): Promise<void>;
  close(): void;
}

export interface RunExportFrameLoopInput<TFrame extends FrameLike> {
  plan: ExportPlan;
  encoder: VideoEncoderLike<TFrame>;
  signal?: AbortSignal;
  queueHighWater?: number;
  yieldEvery?: number;
  renderFrame(
    index: number,
    t: number,
    timestampUs: number,
    durationUs: number
  ): TFrame | Promise<TFrame>;
  onProgress?: (done: number, total: number) => void;
  yieldTick: () => Promise<void>;
  onCleanup?: () => void;
  getEncoderError?: () => unknown;
}

/**
 * Pure frame scheduling loop (testable without WebCodecs or DOM):
 * - Renders & encodes each frame with exact timestamps
 * - Closes every frame immediately after `encode`
 * - Applies back-pressure when `encodeQueueSize > queueHighWater`
 * - Yields periodically so UI paints and Cancel responds quickly
 * - Always runs cleanup on completion, abort, or error
 */
export async function runExportFrameLoop<TFrame extends FrameLike>(
  input: RunExportFrameLoopInput<TFrame>
): Promise<{ framesEncoded: number }> {
  const { plan, encoder, signal, renderFrame, onProgress, yieldTick, onCleanup, getEncoderError } =
    input;
  const highWater = input.queueHighWater ?? EXPORT_QUEUE_HIGH_WATER;
  const yieldEvery = Math.max(1, input.yieldEvery ?? 4);
  let framesEncoded = 0;

  try {
    for (let i = 0; i < plan.frames; i += 1) {
      if (signal?.aborted) {
        throw new ExportError('cancelled');
      }
      const encErr = getEncoderError?.();
      if (encErr) {
        throw encErr;
      }

      // Back-pressure wait keeps memory flat on mobile encoders
      let guard = 0;
      while (encoder.encodeQueueSize > highWater) {
        if (signal?.aborted) {
          throw new ExportError('cancelled');
        }
        const pendingErr = getEncoderError?.();
        if (pendingErr) {
          throw pendingErr;
        }
        guard += 1;
        if (guard > 2000) {
          throw new ExportError('encoder_runtime', 'Encoder queue stalled.');
        }
        await yieldTick();
      }

      const t = plan.frameTimes(i);
      const timestampUs = plan.timestampUs(i);
      const frame = await renderFrame(i, t, timestampUs, plan.frameDurationUs);

      try {
        encoder.encode(frame, { keyFrame: i % plan.keyframeEvery === 0 });
      } finally {
        frame.close();
      }

      framesEncoded += 1;
      onProgress?.(framesEncoded, plan.frames);

      if (i > 0 && i % yieldEvery === 0) {
        await yieldTick();
      }
    }

    if (signal?.aborted) {
      throw new ExportError('cancelled');
    }
    const postErr = getEncoderError?.();
    if (postErr) {
      throw postErr;
    }

    return { framesEncoded };
  } finally {
    onCleanup?.();
  }
}
