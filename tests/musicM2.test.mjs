import test from 'node:test';
import assert from 'node:assert/strict';

import { ANALYSIS_SAMPLE_RATE } from '../lib/music/audioIntake.ts';
import { analyzeMusicPcm } from '../lib/music/musicAnalyzer.ts';
import {
  getAdjustedBeatGrid,
  MUSIC_CAMERA_MOVES,
  MUSIC_MOODS,
  MUSIC_TRANSITIONS,
  MUSIC_TYPOGRAPHY_STYLES,
} from '../lib/music/types.ts';
import {
  clampSceneMotionByMood,
  getMoodMotionSpec,
} from '../lib/music/moodTable.ts';
import {
  buildFallbackMusicVideoPlan,
  normalizeAndGuardMusicVideoPlan,
} from '../lib/music/musicDirector.ts';
import {
  computeImageCacheKey,
  computeAverageZoneLuminance,
  regenerateSingleSceneVisual,
  resolveSceneVisuals,
} from '../services/images/imageProvider.ts';
import {
  createSeededRng,
  PROCEDURAL_ART_STYLES,
  selectProceduralStyleForScene,
} from '../services/images/proceduralArt.ts';
import { evaluateSceneCamera } from '../lib/musicRender/camera.ts';
import { drawSceneTransition } from '../lib/musicRender/transitions.ts';
import {
  chooseLyricContrastColors,
  computeTimedWordsForLine,
  drawLyricsOverlay,
  segmentGraphemes,
  wrapTextToMaxTwoLines,
} from '../lib/musicRender/lyricEngine.ts';
import {
  createDefaultMusicLayerRegistry,
  drawOrderedSceneLayers,
} from '../lib/musicRender/layerRegistry.ts';
import {
  characterLayerRenderer,
  computeSceneCharacterPhaseOffsets,
  createCharacterLayerSession,
  deriveCharacterAppearance,
  selectCharacterPoseForScene,
} from '../lib/musicRender/characterLayer.ts';
import { createMusicRenderer } from '../lib/musicRender/renderer.ts';
import {
  countDistinctAiScenes,
  createMusicCheckpointPayload,
  resolveVisualsAndWarmup,
} from '../lib/music/runMusicVideoGeneration.ts';
import { GenerationCheckpointSchema } from '../lib/codeVideo/checkpoint.ts';

function generateClickTrackPcm({ sampleRate, durationSec, bpm }) {
  const totalSamples = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(totalSamples);
  const beatInterval = 60 / bpm;

  for (let beatIdx = 0; ; beatIdx++) {
    const t0 = beatIdx * beatInterval + 0.12;
    if (t0 >= durationSec) break;
    const s0 = Math.floor(t0 * sampleRate);
    const clickLen = Math.min(Math.floor(0.05 * sampleRate), totalSamples - s0);
    const isDownbeat = beatIdx % 4 === 0;
    const amp = isDownbeat ? 0.9 : 0.65;
    const freq = isDownbeat ? 1050 : 740;

    for (let j = 0; j < clickLen; j++) {
      const env = Math.exp((-6 * j) / Math.max(1, clickLen));
      out[s0 + j] += amp * env * Math.sin((2 * Math.PI * freq * j) / sampleRate);
    }
  }

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const gain = t > durationSec * 0.35 && t < durationSec * 0.72 ? 0.14 : 0.03;
    out[i] += gain * Math.sin(2 * Math.PI * 260 * t);
  }
  return out;
}

function createMock2dCtx() {
  const calls = [];
  const makeGrad = () => ({ addColorStop() {} });
  const assertFinite = (...nums) => {
    for (const n of nums) {
      if (typeof n === 'number' && !Number.isFinite(n)) {
        throw new Error(`Non-finite coordinate emitted to canvas ctx: ${n}`);
      }
    }
  };
  return {
    calls,
    save() { calls.push('save'); },
    restore() { calls.push('restore'); },
    beginPath() {},
    closePath() {},
    clip() {},
    rect(x, y, w, h) { assertFinite(x, y, w, h); },
    arc(x, y, r, s, e) { assertFinite(x, y, r, s, e); },
    moveTo(x, y) { assertFinite(x, y); },
    lineTo(x, y) { assertFinite(x, y); },
    fill() {},
    stroke() {},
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

function createMockRich2dCtx() {
  const ctx = createMock2dCtx();
  ctx.createImageData = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
  ctx.putImageData = () => {};
  ctx.createPattern = () => ({});
  ctx.getImageData = (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(30) });
  ctx.ellipse = () => {};
  ctx.quadraticCurveTo = () => {};
  ctx.bezierCurveTo = () => {};
  ctx.roundRect = () => {};
  ctx.setLineDash = () => {};
  return ctx;
}

function createMockOffscreenCanvasClass() {
  return class MockOffscreenCanvas {
    constructor(w, h) {
      this.width = w;
      this.height = h;
    }
    getContext() {
      return createMockRich2dCtx();
    }
  };
}

test('1. 80 BPM click-track tempo stays in 70-140 BPM window (not doubled to 160) & beatMultiplier adjusts grid', () => {
  const pcm = generateClickTrackPcm({
    sampleRate: ANALYSIS_SAMPLE_RATE,
    durationSec: 28,
    bpm: 80,
  });

  const analysis = analyzeMusicPcm(pcm, ANALYSIS_SAMPLE_RATE);
  assert.equal(analysis.degraded, false);
  assert.ok(
    analysis.tempo.bpm >= 76 && analysis.tempo.bpm <= 84,
    `Expected ~80 BPM inside 70-140 range, got ${analysis.tempo.bpm}`
  );

  const half = getAdjustedBeatGrid(analysis, 0.5);
  const norm = getAdjustedBeatGrid(analysis, 1);
  const dbl = getAdjustedBeatGrid(analysis, 2);

  assert.ok(Math.abs(half.bpm - norm.bpm * 0.5) < 0.25);
  assert.ok(Math.abs(dbl.bpm - norm.bpm * 2) < 0.25);
  assert.ok(half.beats.length < norm.beats.length);
  assert.ok(dbl.beats.length > norm.beats.length);
});

test('2. Mood rules enforce maxShake === 0 for calm moods & clampSceneMotionByMood', () => {
  assert.equal(MUSIC_MOODS.length, 11);
  for (const calmMood of ['calm', 'romantic', 'dreamy', 'sad', 'nostalgic']) {
    const spec = getMoodMotionSpec(calmMood, 0.8);
    assert.equal(spec.maxShake, 0, `${calmMood} must have maxShake === 0`);
  }

  const clamped = clampSceneMotionByMood({
    id: 'scene_calm',
    start: 0,
    end: 5,
    sectionLabel: 'verse',
    lyricLineIndexes: [],
    mood: 'romantic',
    energy: 0.3,
    imagePrompt: 'Soft warm sunset',
    imageSource: 'ai',
    camera: { move: 'whip', amount: 0.95 },
    transitionIn: 'glitch',
    effects: ['shake', 'chromatic', 'sparkles'],
  });

  assert.notEqual(clamped.camera.move, 'whip');
  assert.notEqual(clamped.transitionIn, 'glitch');
  assert.ok(!clamped.effects.includes('shake'));
  assert.ok(!clamped.effects.includes('chromatic'));
  assert.ok(clamped.effects.includes('sparkles'));
  assert.ok(clamped.camera.amount <= 0.55);
});

test('3. Music Director normalization & fallback cover 0..duration seamlessly with upload-first & <=24 AI cap', () => {
  const analysis = analyzeMusicPcm(
    generateClickTrackPcm({ sampleRate: ANALYSIS_SAMPLE_RATE, durationSec: 36, bpm: 96 }),
    ANALYSIS_SAMPLE_RATE
  );

  const pictures = [
    { id: 'pic_1', name: 'first.jpg', width: 1080, height: 1920, mimeType: 'image/jpeg', sizeBytes: 12000, order: 0 },
    { id: 'pic_2', name: 'second.jpg', width: 1080, height: 1920, mimeType: 'image/jpeg', sizeBytes: 12000, order: 1 },
  ];

  const lyricTiming = [
    { index: 0, text: 'First twilight line', start: 2.0, end: 5.5, confidence: 'high' },
    { index: 1, text: 'Second chorus line', start: 14.0, end: 18.2, confidence: 'high' },
    { index: 2, text: 'Closing echo line', start: 30.0, end: 34.5, confidence: 'medium' },
  ];

  const ctx = {
    durationSec: 36,
    analysis,
    beatMultiplier: 1,
    lyricTiming,
    lyricLines: lyricTiming.map((l) => l.text),
    language: 'en',
    direction: 'soft rainy night romance, anime look',
    ratio: '9:16',
    uploadedPictures: pictures,
  };

  // Craft raw AI plan with gaps, >14s scene, 3 identical transitions in a row, >24 prompts, missing uploads
  const fakeScenes = [];
  for (let i = 0; i < 30; i++) {
    fakeScenes.push({
      id: `raw_${i}`,
      start: i * 1.2,
      end: (i + 1) * 1.2, // < 1.5s triggers merging & normalization!
      sectionLabel: i > 10 && i < 20 ? 'chorus' : 'verse',
      lyricLineIndexes: [],
      mood: 'romantic',
      energy: 0.4,
      imagePrompt: `Unique scene prompt number ${i}`,
      imageSource: 'ai',
      camera: { move: 'push-in', amount: 0.3 },
      transitionIn: 'crossfade',
      effects: ['dust'],
    });
  }

  const guarded = normalizeAndGuardMusicVideoPlan(
    {
      schemaVersion: 1,
      concept: 'Rainy dusk romance',
      moodArc: 'Gentle build',
      palette: ['#111111', '#222222', '#333333', '#444444', '#EAB308'],
      look: { grain: 0.2, vignette: 0.3, grade: 'warm', letterbox: false },
      typography: { style: 'karaoke-sweep', accent: '#EAB308' },
      characterNotes: 'Same couple walking under translucent umbrella',
      scenes: fakeScenes,
    },
    ctx
  );

  // Continuous 0..duration coverage
  assert.equal(guarded.scenes[0].start, 0);
  assert.equal(guarded.scenes[guarded.scenes.length - 1].end, 36);
  for (let i = 0; i < guarded.scenes.length; i++) {
    const s = guarded.scenes[i];
    const dur = s.end - s.start;
    assert.ok(dur >= 1.5 && dur <= 14.0, `Scene ${s.id} dur ${dur} out of [1.5, 14]`);
    if (i > 0) {
      const prev = guarded.scenes[i - 1];
      assert.ok(Math.abs(s.start - prev.end) < 0.001);
      assert.ok(
        !(s.camera.move === prev.camera.move && s.transitionIn === prev.transitionIn),
        'Adjacent scenes must not share both move and transition'
      );
    }
    if (i >= 2) {
      const p1 = guarded.scenes[i - 1].transitionIn;
      const p2 = guarded.scenes[i - 2].transitionIn;
      assert.ok(!(s.transitionIn === p1 && s.transitionIn === p2), 'No >2 consecutive identical transitions');
    }
  }

  // Uploads applied FIRST in order
  assert.equal(guarded.scenes[0].imageSource, 'upload:pic_1');
  assert.equal(guarded.scenes[1].imageSource, 'upload:pic_2');

  // Unique AI prompts capped <= 24
  assert.ok(countDistinctAiScenes(guarded) <= 24);

  // Every timed lyric line assigned to at least one scene
  const assignedLines = new Set(guarded.scenes.flatMap((s) => s.lyricLineIndexes));
  assert.ok(assignedLines.has(0) && assignedLines.has(1) && assignedLines.has(2));

  // Fallback plan check
  const fallback = buildFallbackMusicVideoPlan(ctx);
  assert.equal(fallback.scenes[0].start, 0);
  assert.equal(fallback.scenes[fallback.scenes.length - 1].end, 36);
  assert.equal(fallback.scenes[0].imageSource, 'upload:pic_1');
});

test('4. Image provider uses deterministic cache keys & resolves/regenerates scenes offline with zero network calls', async () => {
  const k1 = computeImageCacheKey('Soft   rainy night  ', '9:16');
  const k2 = computeImageCacheKey('soft rainy night', '9:16');
  const k3 = computeImageCacheKey('soft rainy night', '16:9');
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);

  const prevFetch = globalThis.fetch;
  const prevOffscreen = globalThis.OffscreenCanvas;
  const prevCreateBitmap = globalThis.createImageBitmap;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error('Network image API must never be called by Music Video pipeline');
  };
  globalThis.OffscreenCanvas = createMockOffscreenCanvasClass();
  globalThis.createImageBitmap = async () => ({ width: 540, height: 960, close() {} });

  try {
    const analysis = analyzeMusicPcm(
      generateClickTrackPcm({ sampleRate: ANALYSIS_SAMPLE_RATE, durationSec: 18, bpm: 92 }),
      ANALYSIS_SAMPLE_RATE
    );
    const plan = buildFallbackMusicVideoPlan({
      durationSec: 18,
      analysis,
      beatMultiplier: 1,
      lyricTiming: [],
      lyricLines: [],
      language: 'en',
      direction: 'rainy neon character walk',
      ratio: '9:16',
      uploadedPictures: [],
    });

    const resolved = await resolveSceneVisuals({
      plan,
      ratio: '9:16',
      width: 540,
      height: 960,
      skipProceduralSurface: true,
    });
    assert.equal(fetchCalls, 0);
    assert.equal(resolved.summaries.length, plan.scenes.length);
    assert.ok(resolved.summaries.every((s) => s.sourceKind === 'procedural'));

    const targetScene = plan.scenes[0];
    assert.equal(resolved.visualsMap.get(targetScene.id)?.sourceKind, 'procedural');
    const regen = await regenerateSingleSceneVisual({
      scene: targetScene,
      sceneIndex: 0,
      plan,
      ratio: '9:16',
      width: 540,
      height: 960,
      skipProceduralSurface: true,
    });
    assert.equal(fetchCalls, 0);
    assert.equal(regen.summary.sourceKind, 'procedural');
    assert.equal(regen.visual.sceneId, targetScene.id);
    assert.equal(regen.visual.sourceKind, 'procedural');
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.OffscreenCanvas = prevOffscreen;
    globalThis.createImageBitmap = prevCreateBitmap;
  }
});

test('5. All procedural art styles (>=16) and all 9 camera moves guarantee edge-cover safety', () => {
  assert.ok(PROCEDURAL_ART_STYLES.length >= 16);
  const rng1 = createSeededRng('scene_seed_1');
  const rng2 = createSeededRng('scene_seed_1');
  assert.equal(rng1(), rng2());

  const style = selectProceduralStyleForScene('dreamy', 'scene_1', 0);
  assert.ok(PROCEDURAL_ART_STYLES.includes(style));

  for (const move of MUSIC_CAMERA_MOVES) {
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const cam = evaluateSceneCamera({
        move,
        amount: 0.9,
        u,
        t: u * 4,
        beatPulse: 1.02,
        energy: 0.8,
        width: 540,
        height: 960,
      });
      assert.ok(Number.isFinite(cam.scale) && cam.scale >= 1.0);
      // Center +/- 0.5 must stay covered under transform:
      // halfSpan = 0.5 * scale >= 0.5 + |txFrac| + |sin(rot)| * aspectCompensation
      const txFrac = Math.abs(cam.txPx) / 540;
      const tyFrac = Math.abs(cam.tyPx) / 960;
      const minNeed = 1 + Math.max(txFrac, tyFrac) * 1.9 + Math.abs(Math.sin(cam.rotRad)) * 1.5;
      assert.ok(
        cam.scale >= minNeed - 0.02,
        `Move ${move} at u=${u}: scale ${cam.scale.toFixed(3)} too small for minNeed ${minNeed.toFixed(3)}`
      );
    }
  }
});

test('6. All transitions (11 including blur-dissolve) render cleanly with zero NaN across progress 0..1', () => {
  assert.ok(MUSIC_TRANSITIONS.length >= 11);
  const mockSrc = { width: 540, height: 960 };
  const palette = ['#0B0D14', '#1E293B', '#475569', '#94A3B8', '#EAB308'];

  for (const tr of MUSIC_TRANSITIONS) {
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const ctx = createMock2dCtx();
      drawSceneTransition({
        ctx,
        prevCanvas: mockSrc,
        nextCanvas: mockSrc,
        transitionIn: tr,
        progress01: p,
        width: 540,
        height: 960,
        palette,
      });
      assert.ok(ctx.calls.length > 0, `Transition ${tr} at p=${p} drew nothing`);
    }
  }
});

test('7. Lyric engine preserves Bengali/Devanagari conjunct graphemes, skips empty lyrics, & contrasts luminance', () => {
  assert.equal(MUSIC_TYPOGRAPHY_STYLES.length, 7);

  // Bengali conjuncts "ক্ষ", "স্ত", "্র" must remain intact single graphemes
  const bnClusters = segmentGraphemes('অক্ষর এবং বৃষ্টি', 'bn');
  assert.ok(bnClusters.includes('ক্ষ'), `Expected intact ক্ষ in ${JSON.stringify(bnClusters)}`);
  assert.ok(bnClusters.includes('বৃ'));

  // Devanagari conjunct "क्ष", "प्रे" must remain intact single graphemes
  const hiClusters = segmentGraphemes('अक्षर प्रेम', 'hi');
  assert.ok(hiClusters.includes('क्ष'), `Expected intact क्ष in ${JSON.stringify(hiClusters)}`);

  // Wrapping into max 2 lines preserves text cleanly
  const wrapped = wrapTextToMaxTwoLines({
    measureTextWidth: (s, size) => segmentGraphemes(s, 'bn').length * size * 0.58,
    text: 'নীরব শহরের রাস্তায় বৃষ্টির শব্দ বাজে মনে',
    maxWidth: 320,
    baseSizePx: 30,
    minSizePx: 20,
    language: 'bn',
  });
  assert.ok(wrapped.lines.length >= 1 && wrapped.lines.length <= 2);

  // Proportional approximate words
  const words = computeTimedWordsForLine({
    index: 0,
    text: 'One longerword two',
    start: 2.0,
    end: 6.0,
    confidence: 'high',
  });
  assert.equal(words.length, 3);
  assert.equal(words[0].start, 2.0);
  assert.equal(words[2].end, 6.0);
  assert.ok(words[1].end - words[1].start > words[0].end - words[0].start);

  // Zone luminance contrast selection
  const darkRgba = new Uint8ClampedArray(16 * 16 * 4).fill(15);
  const brightRgba = new Uint8ClampedArray(16 * 16 * 4).fill(245);
  const darkLum = computeAverageZoneLuminance(darkRgba, 16, 16);
  const brightLum = computeAverageZoneLuminance(brightRgba, 16, 16);
  assert.ok(darkLum.bottom < 0.1);
  assert.ok(brightLum.bottom > 0.9);

  const onDark = chooseLyricContrastColors(darkLum.bottom, '#EAB308');
  const onBright = chooseLyricContrastColors(brightLum.bottom, '#EAB308');
  assert.equal(onDark.isLightBg, false);
  assert.equal(onBright.isLightBg, true);
  assert.equal(onDark.primaryColor, '#F8FAFC');
  assert.notEqual(onBright.primaryColor, onDark.primaryColor);

  // Instrumental (empty timing) emits zero text draws
  const emptyCtx = createMock2dCtx();
  drawLyricsOverlay({
    ctx: emptyCtx,
    t: 5.0,
    width: 540,
    height: 960,
    ratio: '9:16',
    letterbox: false,
    beatPulse: 1,
    lyricTiming: [],
    language: 'en',
    style: 'karaoke-sweep',
    accentHex: '#EAB308',
    bgLuminance: 0.2,
  });
  assert.equal(emptyCtx.calls.length, 0);
});

test('8. Layer registry extensibility (with character layer) and GenerationCheckpointSchema with musicPlan', () => {
  const registry = createDefaultMusicLayerRegistry();
  assert.equal(registry.has('image'), true);
  assert.equal(registry.has('character'), true);
  assert.equal(registry.has('particles'), true);

  let customDrawn = false;
  registry.set('depth-image', {
    kind: 'depth-image',
    draw() { customDrawn = true; },
  });
  const ctx = createMock2dCtx();
  drawOrderedSceneLayers(registry, ['image', 'depth-image', 'particles'], ctx, {
    t: 1.0,
    duration: 20,
    width: 540,
    height: 960,
    scene: {
      id: 'scene_1',
      start: 0,
      end: 5,
      sectionLabel: 'intro',
      lyricLineIndexes: [],
      mood: 'dreamy',
      energy: 0.4,
      imagePrompt: 'Stars above calm water',
      imageSource: 'ai',
      camera: { move: 'push-in', amount: 0.3 },
      transitionIn: 'crossfade',
      effects: ['stars'],
    },
    sceneIndex: 0,
    sceneProgress: 0.2,
    beatPulse: 1,
    camera: { scale: 1.05, txPx: 0, tyPx: 0, rotRad: 0, beatPulse: 1 },
    lowEndMode: false,
    palette: ['#09090B', '#18181B', '#3F3F46', '#A1A1AA', '#EAB308'],
  });
  assert.equal(customDrawn, true);

  const cp = createMusicCheckpointPayload({
    jobId: 'music_m2_test',
    projectId: 'proj_1',
    fingerprintInput: {
      title: 'Test Track',
      inputMode: 'describe',
      activeRawText: 'rainy dusk',
      aspect: '9:16',
      duration: 'auto',
      resolution: '720p',
      fps: 30,
      qualityMode: 'fast',
      kind: 'music',
      musicContentHash: 'abc123',
    },
    status: 'COMPLETED',
    lastPercent: 100,
    musicPlan: {
      schemaVersion: 1,
      concept: 'Rainy dusk',
      moodArc: 'Steady arc',
      palette: ['#09090B', '#18181B', '#3F3F46', '#A1A1AA', '#EAB308'],
      look: { grain: 0.15, vignette: 0.3, grade: 'warm', letterbox: false },
      typography: { style: 'karaoke-sweep', accent: '#EAB308' },
      characterNotes: 'Consistent figure in coat',
      scenes: [
        {
          id: 'scene_1',
          start: 0,
          end: 5,
          sectionLabel: 'intro',
          lyricLineIndexes: [],
          mood: 'calm',
          energy: 0.35,
          imagePrompt: 'Lantern light on wet stone street',
          imageSource: 'ai',
          camera: { move: 'push-in', amount: 0.3 },
          transitionIn: 'crossfade',
          effects: ['dust'],
        },
      ],
    },
    musicSceneVisuals: [
      { sceneId: 'scene_1', sourceKind: 'procedural' },
    ],
  });

  const parsed = GenerationCheckpointSchema.safeParse(cp);
  assert.equal(parsed.success, true);
});

test('9. Humanoid character appearance derivation, mood pose choreography, and safe headless disposal', () => {
  const palette = ['#0B0D14', '#1E293B', '#475569', '#94A3B8', '#EAB308'];

  const a1 = deriveCharacterAppearance('Young woman in crimson jacket and blue jeans', palette);
  const a2 = deriveCharacterAppearance('Young woman in crimson jacket and blue jeans', palette);
  assert.deepEqual(a1, a2);
  assert.equal(a1.proportions, 'adult');
  assert.equal(a1.clothingColor, '#e11d48');
  assert.equal(a1.pantsColor, '#1d4ed8');

  const kid = deriveCharacterAppearance('Curious boy in teal hoodie and white sneakers', palette);
  assert.equal(kid.proportions, 'child');
  assert.ok(kid.height < 1.0);
  assert.equal(kid.clothingColor, '#14b8a6');
  assert.equal(kid.shoeColor, '#f1f5f9');

  const energeticPose = selectCharacterPoseForScene({
    scene: { id: 's1', mood: 'energetic', energy: 0.85, sectionLabel: 'chorus' },
    sceneIndex: 0,
    t: 2.3,
    sceneProgress: 0.5,
    beatPulse: 1.02,
  });
  assert.equal(energeticPose.basePose, 'walk');
  assert.equal(energeticPose.overlay, 'wave');
  assert.ok(energeticPose.stride > 0.4);

  const sadIntroPose = selectCharacterPoseForScene({
    scene: { id: 's2', mood: 'sad', energy: 0.25, sectionLabel: 'intro' },
    sceneIndex: 0,
    t: 1.0,
    sceneProgress: 0.4,
    beatPulse: 1.0,
  });
  assert.equal(sadIntroPose.basePose, 'sit');
  assert.ok(sadIntroPose.sitAmount >= 0.7);

  const intensePointPose = selectCharacterPoseForScene({
    scene: { id: 's3', mood: 'intense', energy: 0.8, sectionLabel: 'bridge' },
    sceneIndex: 1,
    t: 3.1,
    sceneProgress: 0.6,
    beatPulse: 1.01,
  });
  assert.equal(intensePointPose.overlay, 'point');

  // Headless Node without WebGL must no-op cleanly without throwing and dispose idempotently
  const session = createCharacterLayerSession();
  const mockCtx = createMock2dCtx();
  characterLayerRenderer.draw(mockCtx, {
    t: 1.0,
    duration: 20,
    width: 540,
    height: 960,
    scene: {
      id: 's1',
      start: 0,
      end: 5,
      sectionLabel: 'chorus',
      lyricLineIndexes: [],
      mood: 'energetic',
      energy: 0.85,
      imagePrompt: 'Neon rain rooftop',
      imageSource: 'ai',
      camera: { move: 'push-in', amount: 0.4 },
      transitionIn: 'crossfade',
      effects: ['sparkles'],
    },
    sceneIndex: 0,
    sceneProgress: 0.5,
    beatPulse: 1.01,
    camera: { scale: 1.04, txPx: 0, tyPx: 0, rotRad: 0, beatPulse: 1.01 },
    lowEndMode: false,
    palette,
    characterNotes: 'Jacket performer',
    characterPalette: palette,
    characterSession: session,
  });
  session.dispose();
  session.dispose();
});

test('10. Music renderer routes AI scenes through character layer, skips character over uploads, & warms up offline', async () => {
  const prevOffscreen = globalThis.OffscreenCanvas;
  const prevCreateBitmap = globalThis.createImageBitmap;
  const prevFetch = globalThis.fetch;
  const origCharacterDraw = characterLayerRenderer.draw;
  let fetchCalls = 0;

  try {
    globalThis.OffscreenCanvas = createMockOffscreenCanvasClass();
    globalThis.createImageBitmap = async () => ({ width: 540, height: 960, close() {} });
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error('Unexpected fetch during music video warmup');
    };

    const analysis = analyzeMusicPcm(
      generateClickTrackPcm({ sampleRate: ANALYSIS_SAMPLE_RATE, durationSec: 18, bpm: 92 }),
      ANALYSIS_SAMPLE_RATE
    );
    const plan = buildFallbackMusicVideoPlan({
      durationSec: 18,
      analysis,
      beatMultiplier: 1,
      lyricTiming: [],
      lyricLines: [],
      language: 'en',
      direction: 'rainy neon character walk',
      ratio: '9:16',
      uploadedPictures: [
        { id: 'pic_1', name: 'photo.jpg', width: 540, height: 960, mimeType: 'image/jpeg', sizeBytes: 1000, order: 0 },
      ],
    });

    const uploadScene = plan.scenes.find((s) => s.imageSource.startsWith('upload:'));
    const aiScene = plan.scenes.find((s) => !s.imageSource.startsWith('upload:'));
    assert.ok(uploadScene, 'Expected first scene to use uploaded picture');
    assert.ok(aiScene, 'Expected subsequent scenes to use 3D character stage');

    const charDraws = [];
    characterLayerRenderer.draw = (ctx, state) => {
      charDraws.push({
        sceneId: state.scene.id,
        imageSource: state.scene.imageSource,
        hasSession: Boolean(state.characterSession),
        session: state.characterSession,
        prevSceneId: state.prevScene?.id ?? null,
        elapsedInScene: state.elapsedInScene,
        phaseOffset: state.characterPhaseOffset,
        characterNotes: state.characterNotes,
      });
      return origCharacterDraw(ctx, state);
    };

    const { resolved } = await resolveVisualsAndWarmup({
      plan,
      analysis,
      beatMultiplier: 1,
      lyricTiming: [],
      lyricLanguage: 'en',
      ratio: '9:16',
      durationSec: 18,
      lowEndMode: true,
    });

    assert.equal(fetchCalls, 0);
    assert.ok(resolved.summaries.every((s) => s.sourceKind === 'procedural'));

    const renderer = createMusicRenderer({
      plan,
      visualsMap: resolved.visualsMap,
      analysis,
      beatMultiplier: 1,
      lyricTiming: [],
      lyricLanguage: 'en',
      width: 540,
      height: 960,
      lowEndMode: true,
    });

    const outCtx = createMockRich2dCtx();
    // Sample mid-point of the upload scene (must NOT draw character layer)
    charDraws.length = 0;
    renderer.renderFrame(outCtx, (uploadScene.start + uploadScene.end) * 0.5);
    assert.equal(
      charDraws.some((d) => d.sceneId === uploadScene.id),
      false,
      'Upload photo scene must NOT overlay 3D humanoid character'
    );

    // Sample mid-point of an AI scene (must invoke character layer with session)
    charDraws.length = 0;
    const aiMid = Math.min(aiScene.end - 0.1, aiScene.start + (aiScene.end - aiScene.start) * 0.65);
    renderer.renderFrame(outCtx, aiMid);
    assert.ok(
      charDraws.some((d) => d.sceneId === aiScene.id && d.hasSession && d.characterNotes === plan.characterNotes),
      'Non-upload scene must render character layer with characterSession and plan.characterNotes'
    );

    // Sample inside a scene-cut transition between two AI scenes: must isolate into two independent A/B sessions
    const aiCutIdx = plan.scenes.findIndex(
      (s, i) => i > 0 && !s.imageSource.startsWith('upload:') && !plan.scenes[i - 1].imageSource.startsWith('upload:')
    );
    assert.ok(aiCutIdx > 0, 'Expected at least two adjacent AI scenes to test A/B transition isolation');
    const prevAi = plan.scenes[aiCutIdx - 1];
    const nextAi = plan.scenes[aiCutIdx];
    charDraws.length = 0;
    renderer.renderFrame(outCtx, nextAi.start + 0.12);
    const prevDraw = charDraws.find((d) => d.sceneId === prevAi.id);
    const nextDraw = charDraws.find((d) => d.sceneId === nextAi.id);
    assert.ok(prevDraw && nextDraw, 'Transition frame must draw both prev and next AI character scenes');
    assert.notEqual(
      prevDraw.session,
      nextDraw.session,
      'Transition must use separate A and B characterSession instances so poses never overwrite each other'
    );
    assert.equal(nextDraw.prevSceneId, prevAi.id);

    renderer.dispose();
  } finally {
    characterLayerRenderer.draw = origCharacterDraw;
    globalThis.OffscreenCanvas = prevOffscreen;
    globalThis.createImageBitmap = prevCreateBitmap;
    globalThis.fetch = prevFetch;
  }
});

test('11. Walk stride phase and facing yaw remain continuous across adjacent scene cuts', () => {
  const walkScenes = [
    { id: 'w1', start: 0, end: 4.1, sectionLabel: 'verse', mood: 'energetic', energy: 0.72 },
    { id: 'w2', start: 4.1, end: 8.7, sectionLabel: 'chorus', mood: 'joyful', energy: 0.84 },
    { id: 's3', start: 8.7, end: 13.0, sectionLabel: 'bridge', mood: 'sad', energy: 0.25 },
  ];
  const offsets = computeSceneCharacterPhaseOffsets(walkScenes);
  assert.equal(offsets[0], 0);
  assert.ok(offsets[1] > 0 && offsets[1] < 1);

  // At t = 4.1s (exact cut boundary between w1 and w2), end of w1 and start of w2 match stride phase & facing yaw
  const endW1 = selectCharacterPoseForScene({
    scene: walkScenes[0],
    sceneIndex: 0,
    t: 4.1,
    sceneProgress: 1,
    elapsedInScene: 4.1,
    phaseOffset: offsets[0],
    beatPulse: 1,
  });
  const startW2 = selectCharacterPoseForScene({
    scene: walkScenes[1],
    sceneIndex: 1,
    t: 4.1,
    sceneProgress: 0,
    elapsedInScene: 0,
    phaseOffset: offsets[1],
    beatPulse: 1,
  });

  const phaseDiff = Math.abs(endW1.phase - startW2.phase);
  assert.ok(
    Math.min(phaseDiff, 1 - phaseDiff) < 1e-6,
    `Walk stride phase snapped across cut: ${endW1.phase} -> ${startW2.phase}`
  );
  assert.ok(
    Math.abs(endW1.bodyYaw - startW2.bodyYaw) < 1e-6,
    `Body facing yaw jumped across cut: ${endW1.bodyYaw} -> ${startW2.bodyYaw}`
  );
  assert.ok(
    Math.abs(endW1.headYaw - startW2.headYaw) < 1e-6,
    `Head yaw jumped across cut: ${endW1.headYaw} -> ${startW2.headYaw}`
  );
});
