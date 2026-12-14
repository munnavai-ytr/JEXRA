import { getMoodMotionSpec } from '@/lib/music/moodTable';
import {
  getAdjustedBeatGrid,
  type BeatMultiplier,
  type MusicVideoPlan,
  type MusicVideoPlanScene,
} from '@/lib/music/types';
import type { ResolvedSceneVisual } from '@/services/images/imageProvider';
import { evaluateSceneCamera } from './camera';
import {
  adjustZoneLuminanceForLook,
  applyColorGrade,
  createFilmGrainResources,
  createSurfaceCanvas,
  drawChromaticFringe,
  drawFilmGrain,
  drawLensFlare,
  drawLetterbox,
  drawLightSweep,
  drawSoftBloom,
  drawVignette,
  getBeatCoupledShakeOffset,
  type FilmGrainResources,
} from './effects';
import { get2dContext } from './canvasUtil';
import {
  computeSceneCharacterPhaseOffsets,
  createCharacterLayerSession,
} from './characterLayer';
import { createDefaultMusicLayerRegistry, drawOrderedSceneLayers } from './layerRegistry';
import { drawLyricsOverlay } from './lyricEngine';
import { drawSceneTransition } from './transitions';
import type {
  MusicLayerKind,
  MusicRendererConfig,
  MusicRendererInstance,
  MusicRendererMetrics,
} from './types';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function computeBeatPulse(
  t: number,
  beats: number[],
  maxScaleDelta: number
): number {
  if (!beats || beats.length === 0 || maxScaleDelta <= 0) return 1;

  // Binary search latest beat <= t
  let lo = 0;
  let hi = beats.length - 1;
  let latestBeat = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (beats[mid] <= t) {
      latestBeat = beats[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (latestBeat < 0) return 1;

  const dt = t - latestBeat;
  if (dt > 0.45) return 1;
  const decay = Math.exp(-dt * 9.5);
  return 1 + Math.min(0.03, maxScaleDelta) * decay;
}

function findSceneIndexAtTime(scenes: MusicVideoPlanScene[], t: number): number {
  if (scenes.length === 0) return -1;
  for (let i = 0; i < scenes.length; i++) {
    if (t >= scenes[i].start && t < scenes[i].end) {
      return i;
    }
  }
  return t >= scenes[scenes.length - 1].end ? scenes.length - 1 : 0;
}

/**
 * Deterministic Music Video Frame Renderer used identically by Preview and MP4 Export.
 * Allocates all scratch canvases and grain patterns once at setup time (zero allocations inside renderFrame).
 */
export function createMusicRenderer(config: MusicRendererConfig): MusicRendererInstance {
  let currentPlan: MusicVideoPlan = config.plan;
  const visualsMap = new Map<string, ResolvedSceneVisual>(config.visualsMap);
  const {
    analysis,
    lyricTiming,
    lyricLanguage,
    width,
    height,
    lowEndMode = false,
  } = config;

  const beatMult: BeatMultiplier = config.beatMultiplier ?? 1;
  const adjustedGrid = getAdjustedBeatGrid(analysis, beatMult);
  const registry = createDefaultMusicLayerRegistry();
  const characterSessionA = createCharacterLayerSession();
  const characterSessionB = createCharacterLayerSession();
  let scenePhaseOffsets = computeSceneCharacterPhaseOffsets(currentPlan.scenes);

  // Pre-allocate offscreen buffers once
  const sceneCanvasA = createSurfaceCanvas(width, height);
  const sceneCanvasB = createSurfaceCanvas(width, height);
  const compositeCanvas = createSurfaceCanvas(width, height);
  const glowCanvas = createSurfaceCanvas(
    Math.max(48, Math.round(width / 8)),
    Math.max(48, Math.round(height / 8))
  );

  const ctxA = get2dContext(sceneCanvasA, { alpha: false });
  const ctxB = get2dContext(sceneCanvasB, { alpha: false });
  const ctxComp = get2dContext(compositeCanvas, { alpha: false });
  let grainResources: FilmGrainResources | null = null;

  const metricState = {
    framesRendered: 0,
    totalMs: 0,
    maxFrameMs: 0,
    lastFrameMs: 0,
  };

  const getDuration = (): number => {
    if (typeof config.durationOverrideSec === 'number' && config.durationOverrideSec > 0) {
      return config.durationOverrideSec;
    }
    const lastScene = currentPlan.scenes[currentPlan.scenes.length - 1];
    return Math.max(0.5, lastScene?.end ?? analysis.duration);
  };

  const renderSceneSurface = (
    targetCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    scene: MusicVideoPlanScene,
    sceneIndex: number,
    t: number,
    beatPulse: number,
    characterSession: ReturnType<typeof createCharacterLayerSession>,
    prevScene?: MusicVideoPlanScene
  ) => {
    const span = Math.max(0.2, scene.end - scene.start);
    const elapsedInScene = Math.max(0, t - scene.start);
    const u = clamp01(elapsedInScene / span);
    const camera = evaluateSceneCamera({
      move: scene.camera.move,
      amount: scene.camera.amount,
      u,
      t,
      beatPulse,
      energy: scene.energy,
      width,
      height,
    });

    const moodSpec = getMoodMotionSpec(scene.mood, scene.energy);
    const hasShakeFx = scene.effects.includes('shake') && moodSpec.maxShake > 0;
    const shakeOffset = hasShakeFx
      ? getBeatCoupledShakeOffset({
          t,
          beatPulse,
          energy: scene.energy,
          maxShake: moodSpec.maxShake,
          width,
          height,
        })
      : { dx: 0, dy: 0 };

    const effectiveCamera = {
      ...camera,
      txPx: camera.txPx + shakeOffset.dx,
      tyPx: camera.tyPx + shakeOffset.dy,
    };

    const scenePalette = scene.palette ?? currentPlan.palette;
    targetCtx.fillStyle = scenePalette[0] || '#050608';
    targetCtx.fillRect(0, 0, width, height);

    const sceneLayers: MusicLayerKind[] = scene.imageSource.startsWith('upload:')
      ? ['image', 'particles']
      : ['image', 'character', 'particles'];

    drawOrderedSceneLayers(registry, sceneLayers, targetCtx, {
      t,
      duration: getDuration(),
      width,
      height,
      scene,
      prevScene,
      sceneIndex,
      sceneProgress: u,
      elapsedInScene,
      characterPhaseOffset: scenePhaseOffsets[sceneIndex] ?? 0,
      beatPulse,
      camera: effectiveCamera,
      lowEndMode,
      palette: scenePalette,
      visual: visualsMap.get(scene.id),
      characterNotes: currentPlan.characterNotes,
      characterPalette: currentPlan.palette,
      characterSession,
    });
  };

  const renderFrame = (
    outCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    rawT: number
  ): void => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const duration = getDuration();
    const t = Math.max(0, Math.min(duration, Number.isFinite(rawT) ? rawT : 0));

    if (!grainResources) {
      grainResources = createFilmGrainResources(outCtx, 128);
    }

    const scenes = currentPlan.scenes;
    const sceneIdx = findSceneIndexAtTime(scenes, t);
    const activeScene = scenes[sceneIdx] ?? scenes[0];

    if (!activeScene || !ctxA || !ctxB || !ctxComp) {
      outCtx.fillStyle = '#050608';
      outCtx.fillRect(0, 0, width, height);
      return;
    }

    const moodSpec = getMoodMotionSpec(activeScene.mood, activeScene.energy);
    const beatPulse = computeBeatPulse(t, adjustedGrid.beats, moodSpec.beatPulseScale);

    // Determine incoming transition window (0.35s - 0.52s, capped at 30% of scene length)
    const sceneLen = Math.max(0.25, activeScene.end - activeScene.start);
    const transDur = Math.min(sceneLen * 0.3, Math.max(0.35, Math.min(0.52, sceneLen * 0.16)));
    const elapsedInScene = t - activeScene.start;
    const prevScene = sceneIdx > 0 ? scenes[sceneIdx - 1] : null;
    const inTransition = Boolean(prevScene && elapsedInScene >= 0 && elapsedInScene < transDur);

    const activePalette = activeScene.palette ?? currentPlan.palette;
    if (inTransition && prevScene) {
      const prevPrevScene = sceneIdx > 1 ? scenes[sceneIdx - 2] : undefined;
      const prevPulse = computeBeatPulse(
        t,
        adjustedGrid.beats,
        getMoodMotionSpec(prevScene.mood, prevScene.energy).beatPulseScale
      );
      renderSceneSurface(ctxA, prevScene, sceneIdx - 1, t, prevPulse, characterSessionA, prevPrevScene);
      renderSceneSurface(ctxB, activeScene, sceneIdx, t, beatPulse, characterSessionB, prevScene);
      ctxComp.fillStyle = '#050608';
      ctxComp.fillRect(0, 0, width, height);
      drawSceneTransition({
        ctx: ctxComp,
        prevCanvas: sceneCanvasA,
        nextCanvas: sceneCanvasB,
        transitionIn: activeScene.transitionIn,
        progress01: clamp01(elapsedInScene / Math.max(0.05, transDur)),
        width,
        height,
        palette: activePalette,
        scratchCanvas: glowCanvas,
      });
    } else {
      renderSceneSurface(
        ctxComp,
        activeScene,
        sceneIdx,
        t,
        beatPulse,
        characterSessionA,
        prevScene ?? undefined
      );
    }

    // Copy composite base onto output
    outCtx.drawImage(compositeCanvas, 0, 0, width, height);

    // Beat-coupled radial brightness accent on high-energy sections
    if (activeScene.energy >= 0.55 && beatPulse > 1.002) {
      const pulseAlpha = Math.min(0.16, (beatPulse - 1) * 4.5 * activeScene.energy);
      const pg = outCtx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        0,
        width * 0.5,
        height * 0.45,
        Math.max(width, height) * 0.65
      );
      pg.addColorStop(0, activePalette[4] || '#F5C451');
      pg.addColorStop(1, 'rgba(0,0,0,0)');
      outCtx.save();
      outCtx.globalCompositeOperation = 'screen';
      outCtx.globalAlpha = pulseAlpha;
      outCtx.fillStyle = pg;
      outCtx.fillRect(0, 0, width, height);
      outCtx.restore();
    }

    // Optical scene effects (no ctx.filter)
    const accentHex = activePalette[4] || currentPlan.typography.accent || '#F5C451';
    if (activeScene.effects.includes('lens-flare')) {
      drawLensFlare({ ctx: outCtx, t, beatPulse, width, height, accentHex });
    }
    if (activeScene.effects.includes('light-sweep')) {
      drawLightSweep({ ctx: outCtx, t, width, height, accentHex });
    }
    if (activeScene.effects.includes('chromatic')) {
      drawChromaticFringe({ ctx: outCtx, beatPulse, width, height });
    }

    // Look passes: soft bloom, grade, film grain, vignette, letterbox
    if (!lowEndMode) {
      drawSoftBloom({
        ctx: outCtx,
        sourceCanvas: compositeCanvas,
        glowCanvas,
        intensity: 0.35 + activeScene.energy * 0.45,
        width,
        height,
      });
    }
    applyColorGrade(outCtx, currentPlan.look.grade, width, height);
    drawFilmGrain({
      ctx: outCtx,
      grainAmount: currentPlan.look.grain,
      resources: grainResources,
      width,
      height,
      frameSeed: Math.floor(t * 24),
    });
    drawVignette(outCtx, currentPlan.look.vignette, width, height);
    if (currentPlan.look.letterbox) {
      drawLetterbox(outCtx, width, height);
    }

    // Pre-computed zone luminance adjusted analytically for look (zero getImageData per frame)
    const visual = visualsMap.get(activeScene.id);
    const baseBottomLum = visual?.avgZoneLum.bottom ?? 0.25;
    const adjustedLum = adjustZoneLuminanceForLook(
      baseBottomLum,
      currentPlan.look,
      false
    );

    const ratio = width >= height ? '16:9' : '9:16';
    drawLyricsOverlay({
      ctx: outCtx,
      lyricTiming,
      t,
      style: currentPlan.typography.style,
      accentHex: currentPlan.typography.accent,
      language: lyricLanguage,
      ratio,
      letterbox: currentPlan.look.letterbox,
      bgLuminance: adjustedLum,
      beatPulse,
      width,
      height,
    });

    if (typeof performance !== 'undefined') {
      const dt = performance.now() - t0;
      metricState.framesRendered += 1;
      metricState.totalMs += dt;
      metricState.lastFrameMs = Number(dt.toFixed(2));
      if (dt > metricState.maxFrameMs) {
        metricState.maxFrameMs = Number(dt.toFixed(2));
      }
    }
  };

  const getMetrics = (): MusicRendererMetrics => ({
    framesRendered: metricState.framesRendered,
    avgFrameMs:
      metricState.framesRendered > 0
        ? Number((metricState.totalMs / metricState.framesRendered).toFixed(2))
        : 0,
    maxFrameMs: metricState.maxFrameMs,
    lastFrameMs: metricState.lastFrameMs,
  });

  const updatePlan = (nextPlan: MusicVideoPlan) => {
    currentPlan = nextPlan;
    scenePhaseOffsets = computeSceneCharacterPhaseOffsets(nextPlan.scenes);
  };

  const updateSceneVisual = (sceneId: string, visual: ResolvedSceneVisual) => {
    const prev = visualsMap.get(sceneId);
    if (prev && prev !== visual) {
      prev.dispose?.();
    }
    visualsMap.set(sceneId, visual);
  };

  const dispose = () => {
    characterSessionA.dispose();
    characterSessionB.dispose();
    for (const v of visualsMap.values()) {
      v.dispose?.();
    }
    visualsMap.clear();
    grainResources = null;
  };

  return {
    renderFrame,
    getDuration,
    getMetrics,
    updatePlan,
    updateSceneVisual,
    dispose,
  };
}
