import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MUSIC_CAMERA_MOVES,
  MUSIC_TRANSITIONS,
  PROCEDURAL_ART_STYLES,
} from '../lib/music/types.ts';
import {
  buildProjectPalette,
  circularHueStd,
  hexToHsl,
  shiftPaletteForSection,
} from '../lib/music/paletteEngine.ts';
import { buildFallbackMusicVideoPlan } from '../lib/music/musicDirector.ts';
import {
  auditAndAutoCorrectMusicPlan,
  auditMusicPlanVariety,
} from '../lib/music/planQuality.ts';
import {
  drawAnimatedProceduralScene,
  selectProceduralStyleSequence,
} from '../services/images/proceduralArt.ts';
import { evaluateSceneCamera } from '../lib/musicRender/camera.ts';
import { drawSceneTransition } from '../lib/musicRender/transitions.ts';
import { computeFadeOutGain } from '../lib/audio/mixer.ts';
import {
  getMusicExportDimensions,
  sanitizeFilename,
  sliceMusicExportToDuration,
} from '../services/mp4Exporter.ts';

function createMock2dCtx() {
  const calls = [];
  const makeGrad = () => ({ addColorStop() {} });
  const assertFinite = (...nums) => {
    for (const n of nums) {
      if (typeof n === 'number' && !Number.isFinite(n)) {
        throw new Error(`Non-finite value passed to Canvas 2D: ${n}`);
      }
    }
  };
  return {
    calls,
    save() { calls.push(['save']); },
    restore() { calls.push(['restore']); },
    beginPath() {},
    closePath() {},
    clip() {},
    rect(x, y, w, h) { assertFinite(x, y, w, h); },
    arc(x, y, r, s, e) { assertFinite(x, y, r, s, e); },
    moveTo(x, y) { assertFinite(x, y); calls.push(['moveTo', x, y]); },
    lineTo(x, y) { assertFinite(x, y); calls.push(['lineTo', x, y]); },
    fill() { calls.push(['fill']); },
    stroke() { calls.push(['stroke']); },
    fillRect(x, y, w, h) {
      assertFinite(x, y, w, h);
      calls.push(['fillRect', x, y, w, h]);
    },
    clearRect(x, y, w, h) { assertFinite(x, y, w, h); },
    translate(x, y) { assertFinite(x, y); },
    scale(x, y) { assertFinite(x, y); },
    rotate(r) { assertFinite(r); },
    drawImage(_src, ...args) {
      assertFinite(...args);
      calls.push(['drawImage', ...args]);
    },
    fillText(text, x, y) {
      assertFinite(x, y);
      calls.push(['fillText', text, x, y]);
    },
    strokeText(text, x, y) {
      assertFinite(x, y);
      calls.push(['strokeText', text, x, y]);
    },
    measureText(str) {
      return { width: String(str).length * 14 };
    },
    createLinearGradient: makeGrad,
    createRadialGradient: makeGrad,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '20px sans-serif',
    textAlign: 'center',
    textBaseline: 'middle',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
  };
}

function makeSyntheticAnalysis({
  durationSec,
  bpm,
  profile,
}) {
  const stepSec = 0.5;
  const curveLen = Math.max(4, Math.round(durationSec / stepSec));
  const energyCurve = [];
  for (let i = 0; i < curveLen; i++) {
    const frac = i / Math.max(1, curveLen - 1);
    if (profile === 'calm') {
      energyCurve.push(0.24 + 0.14 * Math.sin(frac * Math.PI));
    } else if (profile === 'mixed') {
      const chorusBoost =
        (frac > 0.25 && frac < 0.45) || (frac > 0.62 && frac < 0.85) ? 0.35 : 0;
      energyCurve.push(Math.min(0.95, 0.32 + chorusBoost + 0.08 * Math.sin(frac * 18)));
    } else if (profile === 'zero') {
      energyCurve.push(0);
    } else {
      energyCurve.push(Math.min(0.98, 0.66 + 0.24 * Math.sin(frac * 22)));
    }
  }

  const beatInterval = 60 / bpm;
  const beats = [];
  const downbeats = [];
  for (let b = 0; b * beatInterval < durationSec; b++) {
    const t = Number((b * beatInterval).toFixed(3));
    beats.push(t);
    if (b % 4 === 0) downbeats.push(t);
  }

  const sections =
    durationSec < 25
      ? [
          { index: 0, label: 'intro', start: 0, end: durationSec * 0.3, energy: 0.35, confidence: 0.9 },
          { index: 1, label: 'chorus', start: durationSec * 0.3, end: durationSec, energy: 0.72, confidence: 0.9 },
        ]
      : [
          { index: 0, label: 'intro', start: 0, end: 18, energy: profile === 'calm' ? 0.25 : 0.38, confidence: 0.9 },
          { index: 1, label: 'verse', start: 18, end: 52, energy: profile === 'calm' ? 0.3 : 0.45, confidence: 0.9 },
          { index: 2, label: 'chorus', start: 52, end: 86, energy: profile === 'calm' ? 0.42 : 0.82, confidence: 0.9 },
          { index: 3, label: 'verse', start: 86, end: 118, energy: profile === 'calm' ? 0.32 : 0.48, confidence: 0.9 },
          { index: 4, label: 'chorus', start: 118, end: 146, energy: profile === 'calm' ? 0.44 : 0.86, confidence: 0.9 },
          { index: 5, label: 'bridge', start: 146, end: 166, energy: 0.56, confidence: 0.9 },
          { index: 6, label: 'outro', start: 166, end: durationSec, energy: 0.26, confidence: 0.9 },
        ];

  return {
    schemaVersion: 1,
    duration: durationSec,
    sampleRate: 22050,
    energyCurve,
    onsets: beats,
    tempo: { bpm, confidence: 0.91 },
    beats,
    beatsConfidence: 0.91,
    downbeats,
    downbeatsConfidence: 0.9,
    sections,
    vocalPhrases: [],
    degraded: false,
  };
}

function makeSyntheticLyrics(count, durationSec) {
  const lines = [];
  const timing = [];
  const slot = Math.max(1.2, (durationSec - 6) / Math.max(1, count));
  for (let i = 0; i < count; i++) {
    const text = `Line ${i + 1} drifting through the evening lights`;
    const start = Number((3 + i * slot).toFixed(2));
    const end = Number(Math.min(durationSec - 0.5, start + Math.max(1.0, slot * 0.82)).toFixed(2));
    if (start >= end) break;
    lines.push(text);
    timing.push({ index: i, text, start, end, confidence: 'high' });
  }
  return { lines, timing };
}

test('M3.1: 3-song benchmark meets palette hue variety, style gap >= 5, max 2 in 60s, and cuts/min targets', () => {
  const tracks = [
    {
      name: 'calm',
      projectId: 'proj_calm_80',
      durationSec: 185,
      bpm: 80,
      profile: 'calm',
      direction: 'Calm turquoise ocean horizon under silver moon',
      lyricCount: 22,
    },
    {
      name: 'mixed',
      projectId: 'proj_mixed_100',
      durationSec: 187,
      bpm: 100,
      profile: 'mixed',
      direction: 'Rose and golden lanterns drifting across a nostalgic sky',
      lyricCount: 26,
    },
    {
      name: 'intense',
      projectId: 'proj_intense_140',
      durationSec: 184,
      bpm: 140,
      profile: 'intense',
      direction: 'Intense crimson lightning over emerald desert city',
      lyricCount: 28,
    },
  ];

  const baseAccents = [];

  for (const cfg of tracks) {
    const analysis = makeSyntheticAnalysis({
      durationSec: cfg.durationSec,
      bpm: cfg.bpm,
      profile: cfg.profile,
    });
    const { lines, timing } = makeSyntheticLyrics(cfg.lyricCount, cfg.durationSec);
    const ctx = {
      durationSec: cfg.durationSec,
      analysis,
      beatMultiplier: 1,
      lyricTiming: timing,
      lyricLines: lines,
      language: 'en',
      direction: cfg.direction,
      ratio: '16:9',
      uploadedPictures: [],
      projectId: cfg.projectId,
    };

    const rawPlan = buildFallbackMusicVideoPlan(ctx);
    const audited = auditAndAutoCorrectMusicPlan({ plan: rawPlan, ctx });
    const { plan, report } = audited;

    baseAccents.push(hexToHsl(plan.palette[2]).h);

    assert.equal(report.passed, true, `${cfg.name} benchmark failed: ${report.failureReasons.join(', ')}`);
    assert.ok(report.hueStd >= 0.08, `${cfg.name} hueStd too low: ${report.hueStd}`);
    assert.ok(report.distinctStylesCount >= 12, `${cfg.name} only had ${report.distinctStylesCount} styles`);
    assert.ok(report.minRepeatGapScenes >= 5, `${cfg.name} repeat gap ${report.minRepeatGapScenes} < 5`);
    assert.ok(report.maxUsesIn60s <= 2, `${cfg.name} used same style ${report.maxUsesIn60s}x in 60s`);
    assert.equal(report.consecutiveDuplicateTransitions, 0, `${cfg.name} had adjacent duplicate transitions`);
    assert.ok(report.staticMotionRatio < 0.1, `${cfg.name} staticMotionRatio ${report.staticMotionRatio} >= 0.1`);

    if (cfg.name !== 'calm') {
      assert.ok(report.cutsPerMin >= 12, `${cfg.name} cutsPerMin ${report.cutsPerMin} < 12`);
    }

    // Scene coverage & lyric preservation
    assert.equal(plan.scenes[0].start, 0);
    assert.ok(Math.abs(plan.scenes[plan.scenes.length - 1].end - cfg.durationSec) < 0.1);
    const coveredLyrics = new Set();
    for (let i = 0; i < plan.scenes.length; i++) {
      const sc = plan.scenes[i];
      const d = sc.end - sc.start;
      assert.ok(d >= 1.5 - 0.02 && d <= 14.0 + 0.05, `${cfg.name} scene ${sc.id} dur ${d} out of bounds`);
      for (const idx of sc.lyricLineIndexes) coveredLyrics.add(idx);
    }
    assert.equal(coveredLyrics.size, timing.length, `${cfg.name} dropped lyrics`);
  }

  // Ensure different tracks get clearly distinct primary hues (not locked to one hue)
  const hueDiffCalmMixed = Math.abs(baseAccents[0] - baseAccents[1]);
  const hueDiffMixedIntense = Math.abs(baseAccents[1] - baseAccents[2]);
  assert.ok(Math.max(hueDiffCalmMixed, hueDiffMixedIntense) > 25);
});

test('M3.2: Palette engine honors mood archetypes, color words in Describe, and section hue shifts', () => {
  const forestPal = buildProjectPalette({
    seed: 'seed_forest',
    direction: 'Deep emerald pine forest with warm gold fireflies',
    mood: 'hopeful',
    avgEnergy: 0.55,
    bpm: 96,
  });
  const neonPal = buildProjectPalette({
    seed: 'seed_neon',
    direction: 'Crimson neon city in violet rain',
    mood: 'energetic',
    avgEnergy: 0.85,
    bpm: 132,
  });
  assert.notDeepEqual(forestPal, neonPal);

  const chorusPal = shiftPaletteForSection(forestPal, 'chorus', 2, 0.88, 's1');
  const versePal = shiftPaletteForSection(forestPal, 'verse', 1, 0.42, 's1');
  assert.notEqual(chorusPal[2], versePal[2]);
  assert.ok(circularHueStd([...forestPal, ...chorusPal, ...versePal]) >= 0.06);
});

test('M3.3: All 18 procedural families, 9 camera moves, and blur-dissolve render safely without NaN', () => {
  assert.ok(PROCEDURAL_ART_STYLES.length >= 18);
  assert.ok(MUSIC_TRANSITIONS.includes('blur-dissolve'));

  for (const style of PROCEDURAL_ART_STYLES) {
    for (const dims of [{ width: 960, height: 540 }, { width: 540, height: 960 }]) {
      const ctx = createMock2dCtx();
      drawAnimatedProceduralScene(ctx, {
        seed: `test_${style}`,
        mood: 'dreamy',
        palette: ['#090D18', '#1A2B4C', '#E06D94', '#F8FAFC', '#F6B86C'],
        width: dims.width,
        height: dims.height,
        style,
        sceneIndex: 3,
        t: 2.4,
        sceneProgress: 0.45,
        beatPulse: 1.015,
      });
      assert.ok(ctx.calls.length > 0, `Procedural style ${style} emitted no draw calls`);
    }
  }

  // Seeded variation check: distinct seeds change geometry coordinates
  const ctxA = createMock2dCtx();
  const ctxB = createMock2dCtx();
  drawAnimatedProceduralScene(ctxA, {
    seed: 'seed_alpha',
    mood: 'calm',
    palette: ['#08131A', '#132B38', '#48A9A6', '#E4F4F3', '#7CE8D8'],
    width: 960,
    height: 540,
    style: 'mountain-dawn',
    t: 1.2,
    sceneProgress: 0.3,
    beatPulse: 1,
  });
  drawAnimatedProceduralScene(ctxB, {
    seed: 'seed_beta_99',
    mood: 'calm',
    palette: ['#08131A', '#132B38', '#48A9A6', '#E4F4F3', '#7CE8D8'],
    width: 960,
    height: 540,
    style: 'mountain-dawn',
    t: 1.2,
    sceneProgress: 0.3,
    beatPulse: 1,
  });
  assert.notDeepEqual(ctxA.calls, ctxB.calls);

  // Camera motion span check across all 9 moves
  for (const move of MUSIC_CAMERA_MOVES) {
    const startCam = evaluateSceneCamera({
      move,
      amount: 0.7,
      u: 0,
      t: 0,
      beatPulse: 1,
      energy: 0.7,
      width: 960,
      height: 540,
    });
    const endCam = evaluateSceneCamera({
      move,
      amount: 0.7,
      u: 1,
      t: 4,
      beatPulse: 1,
      energy: 0.7,
      width: 960,
      height: 540,
    });
    assert.ok(Math.abs(startCam.rotRad) <= 0.035 && Math.abs(endCam.rotRad) <= 0.035);
    assert.ok(startCam.scale >= 1 && endCam.scale >= 1);
    const scaleDelta = Math.abs(endCam.scale - startCam.scale);
    const panDelta = Math.hypot((endCam.txPx - startCam.txPx) / 960, (endCam.tyPx - startCam.tyPx) / 540);
    assert.ok(
      scaleDelta >= 0.055 || panDelta >= 0.055,
      `Camera move ${move} lacked visible motion span (scaleDelta=${scaleDelta.toFixed(3)}, panDelta=${panDelta.toFixed(3)})`
    );
  }

  // blur-dissolve transition render
  const trCtx = createMock2dCtx();
  const mockSrc = { width: 960, height: 540 };
  drawSceneTransition({
    ctx: trCtx,
    prevCanvas: mockSrc,
    nextCanvas: mockSrc,
    transitionIn: 'blur-dissolve',
    progress01: 0.5,
    width: 960,
    height: 540,
    palette: ['#090D18', '#1A2B4C', '#E06D94', '#F8FAFC', '#F6B86C'],
  });
  assert.ok(trCtx.calls.length > 0);
});

test('M3.4: Auditor repairs monotonous plan in one pass & produces standard run log summary', () => {
  const analysis = makeSyntheticAnalysis({ durationSec: 180, bpm: 124, profile: 'mixed' });
  const scenes = [];
  for (let i = 0; i < 18; i++) {
    scenes.push({
      id: `scene_${i + 1}`,
      start: i * 10,
      end: (i + 1) * 10,
      sectionLabel: i < 2 ? 'intro' : i < 6 ? 'verse' : i < 12 ? 'chorus' : 'outro',
      lyricLineIndexes: [],
      mood: 'energetic',
      energy: 0.78,
      imagePrompt: 'Static monochrome frame',
      imageSource: 'ai',
      proceduralStyle: 'starry-night',
      palette: ['#0A1022', '#101830', '#1E3A8A', '#E2E8F0', '#991B1B'],
      camera: { move: 'push-in', amount: 0 },
      transitionIn: 'crossfade',
      effects: ['dust'],
    });
  }

  const monotonousPlan = {
    schemaVersion: 1,
    concept: 'Monotonous test',
    moodArc: 'Flat',
    palette: ['#0A1022', '#101830', '#1E3A8A', '#E2E8F0', '#991B1B'],
    look: { grain: 0.15, vignette: 0.3, grade: 'cool', letterbox: false },
    typography: { style: 'karaoke-sweep', accent: '#991B1B' },
    characterNotes: 'Silhouette',
    scenes,
  };

  const preReport = auditMusicPlanVariety(monotonousPlan, 180);
  assert.equal(preReport.passed, false);

  const audited = auditAndAutoCorrectMusicPlan({
    plan: monotonousPlan,
    ctx: {
      durationSec: 180,
      analysis,
      beatMultiplier: 1,
      lyricTiming: [],
      lyricLines: [],
      language: 'en',
      direction: 'Vibrant electric dawn',
      ratio: '16:9',
      uploadedPictures: [],
      projectId: 'proj_repair_1',
    },
  });

  assert.equal(audited.repaired, true);
  assert.equal(audited.report.passed, true);
  assert.match(audited.runLogLine, /^Variety: \d+ looks, static \d+%, \d+ cuts\/min$/);
});

test('M3.5: Export dimension helper, 20s slice, audio fade-out gain, and filename sanitizer work cleanly', () => {
  assert.deepEqual(getMusicExportDimensions('16:9', '720p'), { width: 1280, height: 720 });
  assert.deepEqual(getMusicExportDimensions('9:16', '720p'), { width: 720, height: 1280 });
  assert.deepEqual(getMusicExportDimensions('16:9', '1080p'), { width: 1920, height: 1080 });

  assert.equal(sanitizeFilename('Night Rain / Neon #2!', 'mp4'), 'Night Rain Neon 2.mp4');
  assert.equal(sanitizeFilename('   ///   ', 'mp4'), 'JEXRA Video.mp4');

  assert.equal(computeFadeOutGain({ timeSec: 10, totalDurationSec: 20, fadeOutSec: 0.85 }), 1);
  assert.ok(computeFadeOutGain({ timeSec: 19.6, totalDurationSec: 20, fadeOutSec: 0.85 }) < 0.6);
  assert.equal(computeFadeOutGain({ timeSec: 20, totalDurationSec: 20, fadeOutSec: 0.85 }), 0);

  const analysis = makeSyntheticAnalysis({ durationSec: 90, bpm: 110, profile: 'mixed' });
  const { lines, timing } = makeSyntheticLyrics(20, 90);
  const ctx = {
    durationSec: 90,
    analysis,
    beatMultiplier: 1,
    lyricTiming: timing,
    lyricLines: lines,
    language: 'en',
    direction: 'Neon coast',
    ratio: '16:9',
    uploadedPictures: [],
    projectId: 'proj_slice',
  };
  const plan = buildFallbackMusicVideoPlan(ctx);
  const sliced = sliceMusicExportToDuration(
    {
      title: 'Test Track',
      track: {
        blobId: 'b1',
        fileName: 'test.mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: 1000,
        duration: 90,
        contentHash: 'h1',
        analysis,
      },
      analysis,
      plan,
      beatMultiplier: 1,
      lyricTiming: timing,
      lyricLanguage: 'en',
      ratio: '16:9',
      durationSec: 90,
    },
    20
  );
  assert.equal(sliced.durationSec, 20);
  assert.ok(sliced.plan.scenes.length >= 1);
  assert.equal(sliced.plan.scenes[sliced.plan.scenes.length - 1].end, 20);
});

test('M3.6: Edge cases (<20s short track, instrumental, zero energy, huge lyric paste) never fail', () => {
  // 1. Short track (<20s)
  const shortAnalysis = makeSyntheticAnalysis({ durationSec: 12, bpm: 92, profile: 'mixed' });
  const shortPlan = buildFallbackMusicVideoPlan({
    durationSec: 12,
    analysis: shortAnalysis,
    beatMultiplier: 1,
    lyricTiming: [],
    lyricLines: [],
    language: 'en',
    direction: 'Short teaser',
    ratio: '9:16',
    uploadedPictures: [],
    projectId: 'proj_short',
  });
  assert.ok(shortPlan.scenes.length >= 2);
  assert.equal(shortPlan.scenes[0].start, 0);
  assert.equal(shortPlan.scenes[shortPlan.scenes.length - 1].end, 12);

  // 2. Zero-energy / flat silence fallback
  const silentAnalysis = makeSyntheticAnalysis({ durationSec: 60, bpm: 90, profile: 'zero' });
  const silentPlan = buildFallbackMusicVideoPlan({
    durationSec: 60,
    analysis: silentAnalysis,
    beatMultiplier: 1,
    lyricTiming: [],
    lyricLines: [],
    language: 'unknown',
    direction: '',
    ratio: '16:9',
    uploadedPictures: [],
    projectId: 'proj_silent',
  });
  assert.ok(silentPlan.scenes.length >= 5);
  assert.ok(selectProceduralStyleSequence({ scenes: silentPlan.scenes, seed: 'proj_silent' }).length === silentPlan.scenes.length);

  // 3. Huge lyric paste (200 lines)
  const longAnalysis = makeSyntheticAnalysis({ durationSec: 185, bpm: 128, profile: 'intense' });
  const { lines, timing } = makeSyntheticLyrics(200, 185);
  const longPlan = buildFallbackMusicVideoPlan({
    durationSec: 185,
    analysis: longAnalysis,
    beatMultiplier: 1,
    lyricTiming: timing,
    lyricLines: lines,
    language: 'en',
    direction: 'Fast golden nightscape',
    ratio: '16:9',
    uploadedPictures: [],
    projectId: 'proj_huge',
  });
  assert.ok(longPlan.scenes.length >= 10);
});
