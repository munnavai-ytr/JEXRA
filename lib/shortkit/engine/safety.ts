export type Heat = 'cool' | 'warm' | 'hot' | 'critical';

export interface ThrottleInput {
  frameMs: number;
  baselineMs?: number | null;
  pressure?: 'nominal' | 'fair' | 'serious' | 'critical' | null;
  batteryLevel?: number | null;
  batteryCharging?: boolean | null;
  dropped?: number;
}

export interface SegmentPlan {
  index: number;
  f0: number;
  f1: number;
  count: number;
  keyFrame: boolean;
}

const HEAT_RANK: Record<Heat, number> = {
  cool: 0,
  warm: 1,
  hot: 2,
  critical: 3,
};

function maxHeat(a: Heat, b: Heat): Heat {
  return HEAT_RANK[a] >= HEAT_RANK[b] ? a : b;
}

/**
 * Pure thermal/throttle classifier combining browser PressureObserver state,
 * frame-time degradation relative to baseline (or absolute ms), and low battery.
 */
export function classifyThrottle(input: ThrottleInput): Heat {
  let heat: Heat = 'cool';

  // 1. OS / Chromium Compute Pressure signal
  if (input.pressure === 'critical') {
    heat = maxHeat(heat, 'critical');
  } else if (input.pressure === 'serious') {
    heat = maxHeat(heat, 'hot');
  } else if (input.pressure === 'fair') {
    heat = maxHeat(heat, 'warm');
  }

  // 2. Frame-time trend vs warm baseline + absolute ceiling
  const frameMs = Number.isFinite(input.frameMs) ? Math.max(0, input.frameMs) : 0;
  const base =
    typeof input.baselineMs === 'number' &&
    Number.isFinite(input.baselineMs) &&
    input.baselineMs > 5
      ? input.baselineMs
      : null;

  if (base !== null) {
    const ratio = frameMs / base;
    if (ratio >= 2.2) {
      heat = maxHeat(heat, 'critical');
    } else if (ratio >= 1.6) {
      heat = maxHeat(heat, 'hot');
    } else if (ratio >= 1.25) {
      heat = maxHeat(heat, 'warm');
    }
  }

  if (frameMs >= 750) {
    heat = maxHeat(heat, 'critical');
  } else if (frameMs >= 450) {
    heat = maxHeat(heat, 'hot');
  } else if (frameMs >= 220) {
    heat = maxHeat(heat, 'warm');
  }

  // 3. Low battery on battery power (never let export drain or overheat a weak phone)
  if (
    typeof input.batteryLevel === 'number' &&
    Number.isFinite(input.batteryLevel) &&
    input.batteryCharging === false
  ) {
    if (input.batteryLevel <= 0.1) {
      heat = maxHeat(heat, 'critical');
    } else if (input.batteryLevel <= 0.18) {
      heat = maxHeat(heat, 'hot');
    } else if (input.batteryLevel <= 0.25) {
      heat = maxHeat(heat, 'warm');
    }
  }

  return heat;
}

/**
 * Pure rest duration (ms) to wait after completing a GPU burst.
 * Higher heat levels give the phone SoC progressively longer cooling time.
 */
export function restAfterBurst(heat: Heat): number {
  switch (heat) {
    case 'cool':
      return 300;
    case 'warm':
      return 1500;
    case 'hot':
      return 4500;
    case 'critical':
      return 12000;
  }
}

/**
 * Partitions [0, totalFrames - 1] into contiguous fixed-size segments.
 * Every segment begins with a forced keyframe so segments are independently decodable/resumable.
 */
export function planSegments(totalFrames: number, segmentFrames = 60): SegmentPlan[] {
  const total = Math.max(0, Math.floor(totalFrames));
  const size = Math.max(1, Math.floor(segmentFrames));
  const out: SegmentPlan[] = [];

  let index = 0;
  for (let f0 = 0; f0 < total; f0 += size) {
    const f1 = Math.min(total - 1, f0 + size - 1);
    out.push({
      index,
      f0,
      f1,
      count: f1 - f0 + 1,
      keyFrame: true,
    });
    index++;
  }

  return out;
}

/**
 * Returns the first planned segment not present in completedIndices, or null if all done.
 */
export function nextSegment(
  segments: readonly SegmentPlan[],
  completedIndices: Iterable<number>
): SegmentPlan | null {
  const done = completedIndices instanceof Set ? completedIndices : new Set(completedIndices);
  for (const seg of segments) {
    if (!done.has(seg.index)) return seg;
  }
  return null;
}
