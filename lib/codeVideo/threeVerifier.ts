import { SandboxVideoHost } from '@/lib/codeVideo/sandboxHost';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';

export interface FrameBufferStats {
  meanLuminance: number;
  lumaStdDev: number;
  dominantColorFraction: number;
  isBlank: boolean;
  isFlatColor: boolean;
}

export interface SampledThreeFrameCheck {
  timeSec: number;
  transition?: string;
  stats: FrameBufferStats;
}

export interface ThreeSceneRenderStats {
  triangles: number;
  drawCalls: number;
  meshes?: number;
  lights?: number;
}

export interface ThreeVerificationResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  checkedFrames: number;
  errors: string[];
  warnings: string[];
}

export function computeFrameBufferStats(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): FrameBufferStats {
  const pixelCount = Math.max(1, Math.min(width * height, Math.floor(rgba.length / 4)));
  if (rgba.length < 4 || pixelCount <= 0) {
    return {
      meanLuminance: 0,
      lumaStdDev: 0,
      dominantColorFraction: 1,
      isBlank: true,
      isFlatColor: true,
    };
  }

  let sumLuma = 0;
  let sumSqLuma = 0;
  let maxBucketCount = 0;
  const buckets = new Map<number, number>();

  for (let i = 0; i < pixelCount * 4; i += 4) {
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumLuma += luma;
    sumSqLuma += luma * luma;

    const bucketKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const nextCount = (buckets.get(bucketKey) ?? 0) + 1;
    buckets.set(bucketKey, nextCount);
    if (nextCount > maxBucketCount) {
      maxBucketCount = nextCount;
    }
  }

  const meanLuminance = sumLuma / pixelCount;
  const variance = Math.max(0, sumSqLuma / pixelCount - meanLuminance * meanLuminance);
  const lumaStdDev = Math.sqrt(variance);
  const dominantColorFraction = maxBucketCount / pixelCount;
  const isFlatColor = dominantColorFraction > 0.85;
  const isBlank = lumaStdDev < 1.2 || (dominantColorFraction > 0.96 && lumaStdDev < 2.5);

  return {
    meanLuminance: Number(meanLuminance.toFixed(2)),
    lumaStdDev: Number(lumaStdDev.toFixed(2)),
    dominantColorFraction: Number(dominantColorFraction.toFixed(4)),
    isBlank,
    isFlatColor,
  };
}

export function collectThreeVerificationSampleTimes(
  durationSec: number,
  shots?: Array<{ start: number; end: number; transition?: string }>
): Array<{ timeSec: number; transition?: string }> {
  const safeDuration = Math.max(1, Number.isFinite(durationSec) ? durationSec : 15);
  const samples = new Map<number, { timeSec: number; transition?: string }>();

  const findTransitionAt = (t: number): string | undefined => {
    if (!Array.isArray(shots)) return undefined;
    for (const s of shots) {
      if (t >= s.start - 0.05 && t <= s.end + 0.05 && s.transition) {
        return s.transition;
      }
    }
    return undefined;
  };

  const baseCount = 8;
  for (let i = 0; i < baseCount; i++) {
    const ratio = (i + 0.5) / baseCount;
    const t = Number(Math.min(safeDuration - 0.05, Math.max(0.05, ratio * safeDuration)).toFixed(2));
    samples.set(t, { timeSec: t, transition: findTransitionAt(t) });
  }

  if (Array.isArray(shots)) {
    for (const shot of shots) {
      if (!Number.isFinite(shot.start) || !Number.isFinite(shot.end) || shot.end <= shot.start) continue;
      const mid = Number(
        Math.min(safeDuration - 0.05, Math.max(0.05, (shot.start + shot.end) * 0.5)).toFixed(2)
      );
      if (!samples.has(mid)) {
        samples.set(mid, { timeSec: mid, transition: shot.transition });
      }
    }
  }

  return Array.from(samples.values()).sort((a, b) => a.timeSec - b.timeSec);
}

export interface ThreeCharacterPlanObject {
  name?: string;
  isCharacter?: boolean;
  pose?: string;
}

export function analyzeVerifiedFrameSequence(
  frames: SampledThreeFrameCheck[],
  sceneStats?: ThreeSceneRenderStats | null,
  opts?: {
    code?: string;
    worldObjects?: ThreeCharacterPlanObject[];
  }
): ThreeVerificationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (frames.length === 0) {
    errors.push('3D verification sampled zero frames.');
    return { ok: false, checkedFrames: 0, errors, warnings };
  }

  for (let i = 0; i < frames.length; i++) {
    const cur = frames[i];
    if (cur.stats.isBlank) {
      errors.push(
        `3D frame at ${cur.timeSec.toFixed(2)}s rendered blank or frozen luminance (stdDev=${cur.stats.lumaStdDev}).`
      );
    } else if (cur.stats.isFlatColor) {
      errors.push(
        `3D frame at ${cur.timeSec.toFixed(2)}s is ${Math.round(cur.stats.dominantColorFraction * 100)}% a single flat color (limit 85%).`
      );
    }

    if (i > 0) {
      const prev = frames[i - 1];
      const deltaLuma = Math.abs(cur.stats.meanLuminance - prev.stats.meanLuminance);
      const transLower = String(cur.transition || prev.transition || '').toLowerCase();
      const allowsFlashJump =
        transLower.includes('flash-cut') || transLower.includes('flash');
      if (deltaLuma > 60 && !allowsFlashJump) {
        errors.push(
          `3D brightness jumped by ${deltaLuma.toFixed(1)} between ${prev.timeSec.toFixed(2)}s and ${cur.timeSec.toFixed(2)}s (limit 60 without flash-cut).`
        );
      }
    }
  }

  if (sceneStats) {
    if (sceneStats.triangles <= 0 || sceneStats.drawCalls <= 0) {
      errors.push(
        `3D scene has no visible geometry (triangles=${sceneStats.triangles}, drawCalls=${sceneStats.drawCalls}).`
      );
    }
    if (sceneStats.triangles > 150_000) {
      warnings.push(`3D triangle count (${sceneStats.triangles}) exceeds 150k budget.`);
    }
    if (sceneStats.drawCalls > 300) {
      warnings.push(`3D draw call count (${sceneStats.drawCalls}) exceeds 300 budget.`);
    }
  }

  const hasPlannedCharacter = Array.isArray(opts?.worldObjects)
    && opts.worldObjects.some((obj) => Boolean(obj && obj.isCharacter));
  if (hasPlannedCharacter) {
    const src = typeof opts?.code === 'string' ? opts.code : '';
    if (src) {
      const createsHumanoid = /\bhumanoid\s*\.\s*create\s*\(/.test(src);
      const posesHumanoid = /\bhumanoid\s*\.\s*pose(?:Idle|Walk|Wave|Sit|TurnHead|Point|Nod)\s*\(/.test(
        src
      );
      if (!createsHumanoid) {
        warnings.push(
          '3D plan marks a character object (isCharacter: true), but generated code does not call api.three.humanoid.create().'
        );
      } else if (!posesHumanoid) {
        warnings.push(
          '3D plan marks a character object (isCharacter: true), but generated code does not call any api.three.humanoid.pose* helper.'
        );
      }
    }

    if (frames.length >= 2) {
      let minLuma = frames[0].stats.meanLuminance;
      let maxLuma = frames[0].stats.meanLuminance;
      let minStd = frames[0].stats.lumaStdDev;
      let maxStd = frames[0].stats.lumaStdDev;
      for (let i = 1; i < frames.length; i++) {
        const s = frames[i].stats;
        if (s.meanLuminance < minLuma) minLuma = s.meanLuminance;
        if (s.meanLuminance > maxLuma) maxLuma = s.meanLuminance;
        if (s.lumaStdDev < minStd) minStd = s.lumaStdDev;
        if (s.lumaStdDev > maxStd) maxStd = s.lumaStdDev;
      }
      if (maxLuma - minLuma < 0.15 && maxStd - minStd < 0.15) {
        warnings.push(
          '3D scene with character (isCharacter: true) appears visually static across sampled frames.'
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    checkedFrames: frames.length,
    errors,
    warnings,
  };
}

export async function verify3DVideoCode(
  videoCode: GeneratedVideoCode,
  opts?: {
    shots?: Array<{ start: number; end: number; transition?: string }>;
    worldObjects?: ThreeCharacterPlanObject[];
    timeoutMs?: number;
    lowResWidth?: number;
    lowResHeight?: number;
  }
): Promise<ThreeVerificationResult> {
  if (typeof document === 'undefined') {
    return {
      ok: true,
      skipped: true,
      reason: 'DOM/WebGL unavailable in this environment; skipped live 3D frame sampling.',
      checkedFrames: 0,
      errors: [],
      warnings: [],
    };
  }

  const budgetMs = Math.min(25_000, Math.max(4_000, opts?.timeoutMs ?? 24_000));
  const startedAt = Date.now();
  const baseW = Math.max(96, opts?.lowResWidth ?? 240);
  const aspectRatio = videoCode.meta.width / Math.max(1, videoCode.meta.height);
  const verifyW = Math.round(baseW);
  const verifyH = opts?.lowResHeight ?? Math.max(96, Math.round(verifyW / Math.max(0.4, aspectRatio)));
  const durationSec = Math.max(1, videoCode.meta.totalDuration || 10);
  const fps = videoCode.meta.fps || 30;
  const samplePoints = collectThreeVerificationSampleTimes(durationSec, opts?.shots);

  let host: SandboxVideoHost | null = null;
  try {
    host = await SandboxVideoHost.create({ enable3D: true });
    await host.init(videoCode, {
      width: verifyW,
      height: verifyH,
      fps,
      timeoutMs: Math.min(10_000, budgetMs),
    });

    const scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = verifyW;
    scratchCanvas.height = verifyH;
    const ctx2d = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx2d) {
      return {
        ok: true,
        skipped: true,
        reason: '2D readback context unavailable during 3D verification.',
        checkedFrames: 0,
        errors: [],
        warnings: [],
      };
    }

    const sampled: SampledThreeFrameCheck[] = [];
    for (let i = 0; i < samplePoints.length; i++) {
      const elapsed = Date.now() - startedAt;
      if (elapsed > budgetMs - 1_200 && sampled.length >= 4) {
        break;
      }
      const pt = samplePoints[i];
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await host.renderFrameBitmap({
          timeSec: pt.timeSec,
          width: verifyW,
          height: verifyH,
          duration: durationSec,
          fps,
          frameIndex: Math.round(pt.timeSec * fps),
          timeoutMs: 4_000,
        });
        ctx2d.clearRect(0, 0, verifyW, verifyH);
        ctx2d.drawImage(bitmap, 0, 0, verifyW, verifyH);
        const imgData = ctx2d.getImageData(0, 0, verifyW, verifyH);
        const stats = computeFrameBufferStats(imgData.data, verifyW, verifyH);
        sampled.push({
          timeSec: pt.timeSec,
          transition: pt.transition,
          stats,
        });
      } finally {
        if (bitmap) {
          try {
            bitmap.close();
          } catch {
            // Ignore bitmap close error
          }
        }
      }
    }

    return analyzeVerifiedFrameSequence(sampled, null, {
      code: videoCode.code,
      worldObjects: opts?.worldObjects,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err || '3D runtime verification failed.');
    return {
      ok: false,
      checkedFrames: 0,
      errors: [message],
      warnings: [],
    };
  } finally {
    host?.dispose();
  }
}
