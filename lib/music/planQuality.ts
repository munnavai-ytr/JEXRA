import { selectProceduralStyleSequence } from '@/services/images/proceduralArt';
import { getMoodMotionSpec } from './moodTable';
import { buildProjectPalette, circularHueStd, shiftPaletteForSection } from './paletteEngine';
import {
  getAdjustedBeatGrid,
  MUSIC_CAMERA_MOVES,
  MUSIC_TRANSITIONS,
  PROCEDURAL_ART_STYLES,
  type BeatMultiplier,
  type LyricLineTiming,
  type MusicAnalysis,
  type MusicLyricLanguage,
  type MusicVideoPlan,
  type MusicVideoPlanScene,
} from './types';
import type { MusicDirectorContext } from './musicDirector';
import { clampSceneMotionByMood } from './moodTable';
import { createSurfaceCanvas } from '@/lib/musicRender/effects';
import { get2dContext } from '@/lib/musicRender/canvasUtil';
import { createMusicRenderer } from '@/lib/musicRender/renderer';
import { evaluateSceneCamera } from '@/lib/musicRender/camera';

export interface MusicPlanQualityReport {
  totalScenes: number;
  durationSec: number;
  cutsPerMin: number;
  avgEnergy: number;
  distinctStylesCount: number;
  minRepeatGapScenes: number;
  maxUsesIn60s: number;
  hueStd: number;
  consecutiveDuplicateTransitions: number;
  staticMotionRatio: number;
  sampledStaticRatio?: number;
  passed: boolean;
  failureReasons: string[];
  runLogLine: string;
}

export function auditMusicPlanVariety(
  plan: MusicVideoPlan,
  durationSec: number
): MusicPlanQualityReport {
  const scenes = plan.scenes;
  const dur = Math.max(1.5, durationSec || scenes[scenes.length - 1]?.end || 1);
  const avgEnergy =
    scenes.length > 0 ? scenes.reduce((acc, s) => acc + s.energy, 0) / scenes.length : 0.5;
  const cutsPerMin = Number(((scenes.length / dur) * 60).toFixed(1));

  // Style spread, min repeat gap, rolling 60s window
  const distinctStyles = new Set<string>();
  const lastIdxByStyle = new Map<string, number>();
  const timesByStyle = new Map<string, number[]>();
  let minRepeatGap = scenes.length;
  let maxUsesIn60s = 0;

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const st = sc.proceduralStyle || PROCEDURAL_ART_STYLES[i % PROCEDURAL_ART_STYLES.length];
    distinctStyles.add(st);
    const prev = lastIdxByStyle.get(st);
    if (prev !== undefined) {
      minRepeatGap = Math.min(minRepeatGap, i - prev);
    }
    lastIdxByStyle.set(st, i);

    const list = (timesByStyle.get(st) ?? []).filter((t) => sc.start - t <= 60);
    list.push(sc.start);
    timesByStyle.set(st, list);
    if (list.length > maxUsesIn60s) {
      maxUsesIn60s = list.length;
    }
  }

  // Circular hue spread across plan + scene accents/deep hues
  const paletteColors: string[] = [...plan.palette];
  for (const sc of scenes) {
    if (sc.palette) {
      paletteColors.push(sc.palette[1], sc.palette[2], sc.palette[4]);
    }
  }
  const hueStd = circularHueStd(paletteColors);

  // Consecutive duplicate transitions
  let consecutiveDupTrans = 0;
  for (let i = 1; i < scenes.length; i++) {
    if (scenes[i].transitionIn === scenes[i - 1].transitionIn) {
      consecutiveDupTrans += 1;
    }
  }

  // Analytical motion check per scene (evaluates camera span at start vs end)
  let staticScenes = 0;
  for (const sc of scenes) {
    const cStart = evaluateSceneCamera({
      move: sc.camera.move,
      amount: sc.camera.amount,
      u: 0,
      t: sc.start,
      beatPulse: 1,
      energy: sc.energy,
      width: 960,
      height: 540,
    });
    const cEnd = evaluateSceneCamera({
      move: sc.camera.move,
      amount: sc.camera.amount,
      u: 1,
      t: sc.end,
      beatPulse: 1,
      energy: sc.energy,
      width: 960,
      height: 540,
    });
    const scaleDelta = Math.abs(cEnd.scale - cStart.scale);
    const panDelta = Math.hypot((cEnd.txPx - cStart.txPx) / 960, (cEnd.tyPx - cStart.tyPx) / 540);
    if (scaleDelta < 0.035 && panDelta < 0.035 && sc.camera.move !== 'handheld') {
      staticScenes += 1;
    }
  }
  const staticMotionRatio =
    scenes.length > 0 ? Number((staticScenes / scenes.length).toFixed(3)) : 0;

  const failureReasons: string[] = [];
  if (hueStd < 0.08) {
    failureReasons.push('low_hue_variety');
  }
  if (dur >= 120 && distinctStyles.size < 12) {
    failureReasons.push('low_style_variety');
  }
  if (avgEnergy >= 0.42 && dur >= 30 && cutsPerMin < 12) {
    failureReasons.push('low_cut_frequency');
  }
  if (consecutiveDupTrans > 0) {
    failureReasons.push('duplicate_adjacent_transitions');
  }
  if (scenes.length >= 8 && minRepeatGap < 5) {
    failureReasons.push('style_repeats_too_soon');
  }
  if (staticMotionRatio >= 0.1) {
    failureReasons.push('static_camera_segments');
  }

  const staticPct = Math.round(staticMotionRatio * 100);
  const runLogLine = `Variety: ${distinctStyles.size} looks, static ${staticPct}%, ${Math.round(cutsPerMin)} cuts/min`;

  return {
    totalScenes: scenes.length,
    durationSec: dur,
    cutsPerMin,
    avgEnergy: Number(avgEnergy.toFixed(2)),
    distinctStylesCount: distinctStyles.size,
    minRepeatGapScenes: minRepeatGap,
    maxUsesIn60s,
    hueStd,
    consecutiveDuplicateTransitions: consecutiveDupTrans,
    staticMotionRatio,
    passed: failureReasons.length === 0,
    failureReasons,
    runLogLine,
  };
}

/**
 * Optional browser-safe tiny-canvas render sampler (at 0.5s intervals) verifying pixel MAE motion & color spread.
 */
export function sampleRenderedStaticRatio(params: {
  plan: MusicVideoPlan;
  analysis: MusicAnalysis;
  beatMultiplier: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLanguage: MusicLyricLanguage;
  durationSec: number;
}): { sampledStaticRatio: number; pairsChecked: number } | null {
  if (typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined') {
    return null;
  }

  const w = 96;
  const h = 54;
  const surface = createSurfaceCanvas(w, h);
  const ctx = get2dContext(surface, { alpha: false });
  if (!ctx) return null;

  const renderer = createMusicRenderer({
    plan: params.plan,
    analysis: params.analysis,
    beatMultiplier: params.beatMultiplier,
    lyricTiming: params.lyricTiming,
    lyricLanguage: params.lyricLanguage,
    width: w,
    height: h,
    visualsMap: new Map(),
    lowEndMode: true,
    durationOverrideSec: params.durationSec,
  });

  try {
    const step = 0.5;
    const totalDur = Math.max(1.5, params.durationSec);
    // Check up to 32 consecutive 0.5s pairs strided across the song (lightweight < 35ms)
    const maxSamples = Math.min(34, Math.max(4, Math.floor(totalDur / step)));
    const stride = totalDur > maxSamples * step ? totalDur / maxSamples : step;

    let prevData: Uint8ClampedArray | null = null;
    let staticPairs = 0;
    let pairsChecked = 0;

    for (let i = 0; i < maxSamples; i++) {
      const t = Math.min(totalDur - 0.1, i * stride);
      renderer.renderFrame(ctx, t);
      const data = ctx.getImageData(0, 0, w, h).data;
      if (prevData) {
        let diffSum = 0;
        const len = Math.min(data.length, prevData.length);
        for (let k = 0; k < len; k += 16) {
          diffSum +=
            Math.abs(data[k] - prevData[k]) +
            Math.abs(data[k + 1] - prevData[k + 1]) +
            Math.abs(data[k + 2] - prevData[k + 2]);
        }
        const channelsChecked = (len / 16) * 3;
        const mae = diffSum / Math.max(1, channelsChecked * 255);
        pairsChecked += 1;
        if (mae < 0.006) {
          staticPairs += 1;
        }
      }
      prevData = new Uint8ClampedArray(data);
    }

    return {
      sampledStaticRatio:
        pairsChecked > 0 ? Number((staticPairs / pairsChecked).toFixed(3)) : 0,
      pairsChecked,
    };
  } catch {
    return null;
  } finally {
    renderer.dispose();
  }
}

/**
 * Runs quality checks and performs ONE fast auto-correct pass if any target fails.
 */
export function auditAndAutoCorrectMusicPlan(params: {
  plan: MusicVideoPlan;
  ctx: MusicDirectorContext;
  samplePixels?: boolean;
}): {
  plan: MusicVideoPlan;
  report: MusicPlanQualityReport;
  repaired: boolean;
  runLogLine: string;
} {
  const { plan, ctx, samplePixels = false } = params;
  const duration = Math.max(1.5, ctx.durationSec);
  const initialReport = auditMusicPlanVariety(plan, duration);

  let sampled = samplePixels
    ? sampleRenderedStaticRatio({
        plan,
        analysis: ctx.analysis,
        beatMultiplier: ctx.beatMultiplier,
        lyricTiming: ctx.lyricTiming,
        lyricLanguage: ctx.language,
        durationSec: duration,
      })
    : null;

  const initialStatic = sampled?.sampledStaticRatio ?? initialReport.staticMotionRatio;
  if (initialReport.passed && initialStatic < 0.1) {
    const finalReport = {
      ...initialReport,
      sampledStaticRatio: sampled?.sampledStaticRatio,
      runLogLine: `Variety: ${initialReport.distinctStylesCount} looks, static ${Math.round(initialStatic * 100)}%, ${Math.round(initialReport.cutsPerMin)} cuts/min`,
    };
    return {
      plan,
      report: finalReport,
      repaired: false,
      runLogLine: finalReport.runLogLine,
    };
  }

  // ONE fast deterministic repair pass
  const beatGrid = getAdjustedBeatGrid(ctx.analysis, ctx.beatMultiplier);
  const seed = `${ctx.projectId || plan.paletteSeed || 'repair'}:autocorrect`;
  const repairedPalette =
    initialReport.hueStd < 0.08
      ? buildProjectPalette({
          seed,
          direction: ctx.direction || plan.concept,
          mood: plan.scenes[0]?.mood || 'hopeful',
          avgEnergy: Math.max(0.55, initialReport.avgEnergy),
          bpm: beatGrid.bpm,
        })
      : plan.palette;

  // Split overly long scenes when cut rate is too low on medium/high tracks
  let nextScenes: MusicVideoPlanScene[] = [];
  const needMoreCuts = initialReport.failureReasons.includes('low_cut_frequency');
  const maxAllowedDur = needMoreCuts ? 3.6 : 12.0;

  for (const sc of plan.scenes) {
    const dur = sc.end - sc.start;
    if (needMoreCuts && dur > maxAllowedDur && sc.energy >= 0.38) {
      const parts = Math.max(2, Math.round(dur / 3.0));
      const step = dur / parts;
      for (let p = 0; p < parts; p++) {
        const sStart = sc.start + p * step;
        const sEnd = p === parts - 1 ? sc.end : sc.start + (p + 1) * step;
        if (sEnd - sStart >= 1.5) {
          nextScenes.push({
            ...sc,
            id: `${sc.id}_r${p + 1}`,
            start: Number(sStart.toFixed(3)),
            end: Number(sEnd.toFixed(3)),
            proceduralStyle: undefined,
            palette: undefined,
            sceneSeed: undefined,
          });
        }
      }
    } else {
      nextScenes.push({ ...sc });
    }
  }

  if (nextScenes.length === 0) {
    nextScenes = plan.scenes.map((s) => ({ ...s }));
  }

  const styled = selectProceduralStyleSequence({
    scenes: nextScenes.map((s, idx) => ({
      id: `scene_${idx + 1}`,
      start: s.start,
      end: s.end,
      mood: s.mood,
      energy: s.energy,
      sectionLabel: s.sectionLabel,
    })),
    seed,
  });

  let secOcc = 0;
  for (let i = 0; i < nextScenes.length; i++) {
    const cur = nextScenes[i];
    cur.id = `scene_${i + 1}`;
    cur.start = i === 0 ? 0 : nextScenes[i - 1].end;
    if (i === nextScenes.length - 1) {
      cur.end = Number(duration.toFixed(3));
    }
    const prev = i > 0 ? nextScenes[i - 1] : null;
    if (prev && prev.sectionLabel !== cur.sectionLabel) {
      secOcc += 1;
    }

    const spec = getMoodMotionSpec(cur.mood, cur.energy);
    cur.proceduralStyle = styled[i] ?? PROCEDURAL_ART_STYLES[i % PROCEDURAL_ART_STYLES.length];
    cur.sceneSeed = `${seed}:${cur.id}:${cur.proceduralStyle}`;
    cur.palette = shiftPaletteForSection(
      repairedPalette,
      cur.sectionLabel,
      secOcc + i % 2,
      cur.energy,
      seed
    );

    if (prev && cur.transitionIn === prev.transitionIn) {
      cur.transitionIn =
        spec.preferredTransitions.find((t) => t !== prev.transitionIn) ||
        MUSIC_TRANSITIONS.find((t) => t !== prev.transitionIn) ||
        'blur-dissolve';
    }
    if (prev && cur.camera.move === prev.camera.move) {
      cur.camera = {
        ...cur.camera,
        move:
          spec.preferredCameraMoves.find((m) => m !== prev.camera.move) ||
          MUSIC_CAMERA_MOVES.find((m) => m !== prev.camera.move) ||
          'push-in',
      };
    }

    cur.camera = {
      ...cur.camera,
      amount: Number(
        Math.max(
          Math.min(spec.cameraAmountRange[1], 0.45),
          cur.camera.amount
        ).toFixed(2)
      ),
    };

    nextScenes[i] = clampSceneMotionByMood(cur);
    // Preserve exact repaired palette/style
    nextScenes[i].proceduralStyle = cur.proceduralStyle;
    nextScenes[i].palette = cur.palette;
    nextScenes[i].sceneSeed = cur.sceneSeed;
  }

  // Re-bind lyric indices cleanly to repaired scene spans
  for (const sc of nextScenes) {
    sc.lyricLineIndexes = [];
  }
  for (let lIdx = 0; lIdx < ctx.lyricTiming.length; lIdx++) {
    const line = ctx.lyricTiming[lIdx];
    const lineIdx = typeof line.index === 'number' ? line.index : lIdx;
    if (line.start >= duration) continue;
    let bestIdx = 0;
    let bestOverlap = -1;
    let assigned = false;
    for (let sIdx = 0; sIdx < nextScenes.length; sIdx++) {
      const sc = nextScenes[sIdx];
      const ov = Math.min(sc.end, line.end) - Math.max(sc.start, line.start);
      if (ov > 0.02) {
        sc.lyricLineIndexes.push(lineIdx);
        assigned = true;
      }
      if (ov > bestOverlap) {
        bestOverlap = ov;
        bestIdx = sIdx;
      }
    }
    if (!assigned && nextScenes[bestIdx]) {
      nextScenes[bestIdx].lyricLineIndexes.push(lineIdx);
    }
  }

  const repairedPlan: MusicVideoPlan = {
    ...plan,
    palette: repairedPalette,
    paletteSeed: seed,
    lookSeed: seed,
    typography: {
      ...plan.typography,
      accent: repairedPalette[4],
    },
    scenes: nextScenes,
  };

  const finalAudit = auditMusicPlanVariety(repairedPlan, duration);
  sampled = samplePixels
    ? sampleRenderedStaticRatio({
        plan: repairedPlan,
        analysis: ctx.analysis,
        beatMultiplier: ctx.beatMultiplier,
        lyricTiming: ctx.lyricTiming,
        lyricLanguage: ctx.language,
        durationSec: duration,
      })
    : null;
  const finalStatic = sampled?.sampledStaticRatio ?? finalAudit.staticMotionRatio;
  const finalReport: MusicPlanQualityReport = {
    ...finalAudit,
    sampledStaticRatio: sampled?.sampledStaticRatio,
    runLogLine: `Variety: ${finalAudit.distinctStylesCount} looks, static ${Math.round(finalStatic * 100)}%, ${Math.round(finalAudit.cutsPerMin)} cuts/min`,
  };

  return {
    plan: repairedPlan,
    report: finalReport,
    repaired: true,
    runLogLine: finalReport.runLogLine,
  };
}
