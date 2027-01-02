import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  formatSpeedBadge,
  getClipOutputDuration,
  getClipSourceDuration,
  locateTime,
  MAX_EDITED_VIDEO_SEC,
  outputToSourceTime,
  resolveClips,
  sliderToSpeed,
  sourceToOutputTime,
  SPEED_TOO_LONG_MESSAGE,
  speedToSlider,
  validateSpec,
} from '../lib/engine';
import {
  applyClipOp,
  getEffectiveClips,
  splitClipAtTime,
  trimClipRange,
} from '../lib/editor/clipOps';
import {
  moveVoiceClipAtTime,
  splitVoiceClipAtTime,
  trimVoiceClipRange,
} from '../lib/editor/voiceClipOps';
import {
  applyWholeVideoSpeed,
  previewSpeedDuration,
  setAudioClipSpeed,
  setVideoClipSpeed,
} from '../lib/editor/speedOps';
import {
  createEditHistoryBuffer,
  popLastEditRedoSnapshot,
  popLastEditSnapshot,
  pushEditRedoSnapshot,
  pushEditSnapshot,
} from '../lib/edit/history';
import {
  clearAudioStretchCache,
  getAudioStretchCacheSize,
  stretchAudioClip,
} from '../lib/audio/timeStretch';
import { mixAudioClips } from '../lib/export/audioMix';
import { EXPORT_MAX_DURATION_SEC } from '../lib/export/plan';

function makeBaseSpec() {
  return {
    version: 1,
    meta: {
      title: 'Speed Test Video',
      language: 'en',
      durationSec: 12,
      fps: 30,
      width: 1080,
      height: 1920,
      aspect: '9:16',
    },
    palette: {
      bg: '#0E1116',
      primary: '#F59E0B',
      accent: '#34D1BF',
      text: '#FFFFFF',
    },
    assets: {
      voice1: {
        id: 'voice1',
        kind: 'audio',
        mime: 'audio/wav',
        url: 'blob:voice1',
        durationSec: 12,
      },
    },
    audio: {
      voice: {
        assetId: 'voice1',
        gain: 1,
        offsetSec: 0,
      },
      music: {
        enabled: false,
        gain: 0,
      },
    },
    captions: {
      mode: 'words',
      words: [
        { text: 'Hello', t0: 0.5, t1: 1.5 },
        { text: 'world', t0: 1.6, t1: 3.0 },
        { text: 'second', t0: 6.5, t1: 8.0 },
        { text: 'clip', t0: 8.1, t1: 10.0 },
      ],
    },
    scenes: [
      {
        id: 's1',
        dur: 6,
        bg: '#111827',
        camera: { fov: 45, pos: [0, 1, 5], target: [0, 0, 0] },
        objects: [],
        transition: { type: 'fade', dur: 0.5 },
      },
      {
        id: 's2',
        dur: 6,
        bg: '#1F2937',
        camera: { fov: 45, pos: [0, 1, 5], target: [0, 0, 0] },
        objects: [],
        transition: { type: 'fade', dur: 0.5 },
      },
    ],
    edit: {
      clips: [
        { id: 'c1', sceneId: 's1', in: 0, out: 6 },
        { id: 'c2', sceneId: 's2', in: 0, out: 6, transition: { type: 'fade', dur: 0.5 } },
      ],
      voiceClips: [
        { id: 'v1', in: 0, out: 5, at: 0 },
        { id: 'v2', in: 5, out: 11, at: 6 },
      ],
    },
  };
}

function makeSine(sampleRate, freqHz, durSec) {
  const n = Math.round(sampleRate * durSec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = 0.6 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

function estimateFreqHz(samples, sampleRate) {
  const start = Math.floor(samples.length * 0.2);
  const end = Math.floor(samples.length * 0.8);
  let crossings = 0;
  for (let i = start + 1; i < end; i += 1) {
    if (samples[i - 1] <= 0 && samples[i] > 0) {
      crossings += 1;
    }
  }
  const dur = (end - start) / sampleRate;
  return dur > 0 ? crossings / dur : 0;
}

describe('Speed time mapping helpers', () => {
  test('output/source conversion is exact and invertible', () => {
    expect(getClipOutputDuration(2, 8, 2)).toBeCloseTo(3, 4);
    expect(getClipOutputDuration(2, 8, 0.5)).toBeCloseTo(12, 4);
    expect(getClipSourceDuration(3, 2)).toBeCloseTo(6, 4);
    expect(outputToSourceTime(0, 2, 2, 1.5)).toBeCloseTo(5, 4);
    expect(sourceToOutputTime(0, 2, 2, 5)).toBeCloseTo(1.5, 4);
    expect(outputToSourceTime(0, 1, 1.5, sourceToOutputTime(0, 1, 1.5, 4.2))).toBeCloseTo(4.2, 4);
  });

  test('logarithmic slider places 1x at exact center and snaps near 1x', () => {
    expect(speedToSlider(0.25)).toBeCloseTo(0, 4);
    expect(speedToSlider(1)).toBeCloseTo(0.5, 4);
    expect(speedToSlider(4)).toBeCloseTo(1, 4);
    expect(sliderToSpeed(0)).toBeCloseTo(0.25, 4);
    expect(sliderToSpeed(0.5)).toBe(1);
    expect(sliderToSpeed(0.505)).toBe(1);
    expect(sliderToSpeed(1)).toBeCloseTo(4, 4);
  });

  test('formatSpeedBadge trims trailing zeros cleanly', () => {
    expect(formatSpeedBadge(1)).toBe('1x');
    expect(formatSpeedBadge(1.5)).toBe('1.5x');
    expect(formatSpeedBadge(2)).toBe('2x');
    expect(formatSpeedBadge(0.25)).toBe('0.25x');
    expect(formatSpeedBadge(0.5)).toBe('0.5x');
  });
});

describe('Video clip speed, timeline locate, split, trim, and move', () => {
  test('resolveClips and locateTime scale clip local time while preserving transition duration', () => {
    const base = makeBaseSpec();
    const res = setVideoClipSpeed(base, 'c1', 2);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;

    const clips = resolveClips(res.spec);
    expect(clips).not.toBeNull();
    expect(clips[0].dur).toBeCloseTo(3, 4);
    expect(clips[0].speed).toBe(2);
    expect(clips[1].start).toBeCloseTo(3, 4);
    expect(clips[1].dur).toBeCloseTo(6, 4);

    const locMid = locateTime(res.spec, 1.5);
    expect(locMid.sceneIndex).toBe(0);
    expect(locMid.local).toBeCloseTo(3.0, 3);

    const locTrans = locateTime(res.spec, 3.25);
    expect(locTrans.sceneIndex).toBe(1);
    expect(locTrans.transition).toBeDefined();
    expect(locTrans.transition.progress).toBeCloseTo(0.5, 2);
  });

  test('splitClipAtTime keeps speed on both halves and uses output->source mapping', () => {
    const base = makeBaseSpec();
    const res = setVideoClipSpeed(base, 'c1', 2);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;

    const split = splitClipAtTime(res.spec, 'c1', 1.5);
    expect(split).not.toBeNull();
    const nextClips = split.spec.edit.clips;
    expect(nextClips.length).toBe(3);
    expect(nextClips[0].in).toBeCloseTo(0, 3);
    expect(nextClips[0].out).toBeCloseTo(3, 3);
    expect(nextClips[0].speed).toBe(2);
    expect(nextClips[1].in).toBeCloseTo(3, 3);
    expect(nextClips[1].out).toBeCloseTo(6, 3);
    expect(nextClips[1].speed).toBe(2);
  });

  test('trimClipRange and move preserve speed', () => {
    const base = makeBaseSpec();
    const res = setVideoClipSpeed(base, 'c1', 1.5);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;

    const trimmed = trimClipRange(res.spec, 'c1', 1, 5.5);
    expect(trimmed).not.toBeNull();
    expect(trimmed.spec.edit.clips[0].speed).toBe(1.5);
    expect(getEffectiveClips(trimmed.spec)[0].dur).toBeCloseTo(3, 3);

    const moved = applyClipOp(trimmed.spec, { kind: 'move', clipId: 'c1', toIndex: 1 });
    expect(moved).not.toBeNull();
    expect(moved.spec.edit.clips[1].speed).toBe(1.5);
  });
});

describe('Voice clip speed, caption retiming, and lane shifting', () => {
  test('slowing a voice clip retimes its captions and shifts later same-lane clips', () => {
    const base = makeBaseSpec();
    const res = setAudioClipSpeed(base, 'v1', 0.5, false, 12);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;

    const v1 = res.spec.edit.voiceClips[0];
    const v2 = res.spec.edit.voiceClips[1];
    expect(v1.speed).toBe(0.5);
    expect(v2.at).toBeGreaterThanOrEqual(10 - 1e-4);

    const words = res.spec.captions.words;
    expect(words[0].t0).toBeCloseTo(1.0, 3);
    expect(words[0].t1).toBeCloseTo(3.0, 3);
    expect(words[1].t0).toBeCloseTo(3.2, 3);
    expect(words[1].t1).toBeCloseTo(6.0, 3);
  });

  test('voice split, trim, and move respect clip speed', () => {
    const base = makeBaseSpec();
    const res = setAudioClipSpeed(base, 'v1', 2, true, 12);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;

    const split = splitVoiceClipAtTime(res.spec, 'v1', 1.25, 12, 30);
    expect(split).not.toBeNull();
    const pieces = split.spec.edit.voiceClips;
    expect(pieces[0].out).toBeCloseTo(2.5, 3);
    expect(pieces[0].speed).toBe(2);
    expect(pieces[0].changePitch).toBe(true);
    expect(pieces[1].in).toBeCloseTo(2.5, 3);
    expect(pieces[1].speed).toBe(2);
    expect(pieces[1].changePitch).toBe(true);

    const trimmed = trimVoiceClipRange(res.spec, 'v1', 1, 5, 30, 12);
    expect(trimmed).not.toBeNull();
    expect(trimmed.spec.edit.voiceClips[0].speed).toBe(2);
    expect(trimmed.spec.edit.voiceClips[0].at).toBeCloseTo(0.5, 3);

    const moved = moveVoiceClipAtTime(res.spec, 'v1', 1, 30, 12);
    expect(moved).not.toBeNull();
    expect(moved.spec.edit.voiceClips[0].speed).toBe(2);
  });
});

describe('Apply to whole video, zero-drift restore, 180s limit, undo/redo', () => {
  test('scales everything together and restores exact original timing when returning to 1x', () => {
    const original = makeBaseSpec();
    const origWords = original.captions.words.map((w) => ({ ...w }));
    const origClips = original.edit.clips.map((c) => ({ ...c }));
    const origVoice = original.edit.voiceClips.map((v) => ({ ...v }));

    const r1 = applyWholeVideoSpeed(original, 1.5, { voiceDurationSec: 12 });
    expect(r1?.ok).toBe(true);
    if (!r1 || !r1.ok) return;
    expect(r1.spec.edit?.globalSpeed).toBe(1.5);
    expect(r1.spec.edit?.speedBaseline).toBeDefined();
    expect(r1.spec.captions.words[0].t0).toBeCloseTo(origWords[0].t0 / 1.5, 3);

    const r2 = applyWholeVideoSpeed(r1.spec, 0.5, { voiceDurationSec: 12 });
    expect(r2?.ok).toBe(true);
    if (!r2 || !r2.ok) return;
    expect(r2.spec.captions.words[0].t0).toBeCloseTo(origWords[0].t0 / 0.5, 3);

    const r3 = applyWholeVideoSpeed(r2.spec, 2, { voiceDurationSec: 12 });
    expect(r3?.ok).toBe(true);
    if (!r3 || !r3.ok) return;

    const restored = applyWholeVideoSpeed(r3.spec, 1, { voiceDurationSec: 12 });
    expect(restored?.ok).toBe(true);
    if (!restored || !restored.ok) return;
    expect(restored.spec.edit?.globalSpeed).toBeUndefined();
    expect(restored.spec.edit?.speedBaseline).toBeUndefined();

    expect(restored.spec.captions.words[0].t0).toBe(origWords[0].t0);
    expect(restored.spec.captions.words[3].t1).toBe(origWords[3].t1);
    expect(restored.spec.edit.clips[0].speed).toBeUndefined();
    expect(restored.spec.edit.voiceClips[0].at).toBe(origVoice[0].at);
    expect(restored.spec.edit.clips[0].out).toBe(origClips[0].out);
  });

  test('enforces 180s edited duration limit with exact message', () => {
    expect(MAX_EDITED_VIDEO_SEC).toBe(180);
    expect(EXPORT_MAX_DURATION_SEC).toBe(180);

    const longSpec = makeBaseSpec();
    longSpec.scenes[0].dur = 50;
    longSpec.scenes[1].dur = 50;
    longSpec.edit.clips = [
      { id: 'c1', sceneId: 's1', in: 0, out: 50 },
      { id: 'c2', sceneId: 's2', in: 0, out: 50 },
    ];
    longSpec.meta.durationSec = 100;

    const rejAll = applyWholeVideoSpeed(longSpec, 0.5, { voiceDurationSec: 12 });
    expect(rejAll?.ok).toBe(false);
    if (rejAll && !rejAll.ok) {
      expect(rejAll.error).toBe(SPEED_TOO_LONG_MESSAGE);
    }

    const rejClip = setVideoClipSpeed(longSpec, 'c1', 0.25);
    expect(rejClip?.ok).toBe(false);
    if (rejClip && !rejClip.ok) {
      expect(rejClip.error).toBe(SPEED_TOO_LONG_MESSAGE);
    }

    const preview = previewSpeedDuration({
      clipSourceDurSec: 50,
      currentSpeed: 1,
      nextSpeed: 0.25,
      totalDurationSec: 100,
      applyToAll: false,
    });
    expect(preview.exceedsLimit).toBe(true);
  });

  test('old projects without speed fields load unchanged and new fields survive validation', () => {
    const legacy = makeBaseSpec();
    const res = validateSpec(legacy);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.spec.edit?.clips?.[0].speed).toBeUndefined();
    expect(res.spec.edit?.voiceClips?.[0].changePitch).toBeUndefined();

    const changed = setVideoClipSpeed(res.spec, 'c1', 1.5);
    expect(changed?.ok).toBe(true);
    if (!changed || !changed.ok) return;
    const roundtrip = validateSpec(JSON.parse(JSON.stringify(changed.spec)));
    expect(roundtrip.ok).toBe(true);
    if (roundtrip.ok) {
      expect(roundtrip.spec.edit?.clips?.[0].speed).toBe(1.5);
    }
  });

  test('single undo step restores pre-speed spec and redo reapplies it', () => {
    const base = makeBaseSpec();
    const res = setVideoClipSpeed(base, 'c1', 2);
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;

    const empty = createEditHistoryBuffer();
    const pushed = pushEditSnapshot(empty, {
      label: res.label,
      plan: { needs: { voice: 'off' } },
      spec: base,
      buildMeta: null,
      changeLog: [],
    });
    expect(pushed.pushed).toBe(true);

    const undone = popLastEditSnapshot(pushed.buffer);
    expect(undone.snapshot).not.toBeNull();
    expect(undone.snapshot.spec.edit?.clips?.[0].speed).toBeUndefined();

    const withRedo = pushEditRedoSnapshot(undone.buffer, {
      label: res.label,
      plan: { needs: { voice: 'off' } },
      spec: res.spec,
      buildMeta: null,
      changeLog: [],
    });
    const redone = popLastEditRedoSnapshot(withRedo.buffer);
    expect(redone.entry).not.toBeNull();
    expect(redone.entry.snapshot.spec.edit?.clips?.[0].speed).toBe(2);
  });
});

describe('Audio time stretching (WSOLA) and pitch preservation', () => {
  test('preserves length ratio and pitch when changePitch is false, shifts pitch when true', () => {
    clearAudioStretchCache();
    const sr = 24000;
    const input = makeSine(sr, 220, 1.0);

    const slowKeep = stretchAudioClip(input, sr, {
      speed: 0.5,
      changePitch: false,
      cacheKey: 'test:slow',
    });
    expect(slowKeep.length).toBe(Math.round(input.length / 0.5));
    expect(Math.abs(estimateFreqHz(slowKeep, sr) - 220)).toBeLessThan(20);

    const fastKeep = stretchAudioClip(input, sr, {
      speed: 1.5,
      changePitch: false,
      cacheKey: 'test:fast',
    });
    expect(fastKeep.length).toBe(Math.round(input.length / 1.5));
    expect(Math.abs(estimateFreqHz(fastKeep, sr) - 220)).toBeLessThan(20);

    const fastPitch = stretchAudioClip(input, sr, {
      speed: 2.0,
      changePitch: true,
      cacheKey: 'test:fastpitch',
    });
    expect(fastPitch.length).toBe(Math.round(input.length / 2.0));
    expect(Math.abs(estimateFreqHz(fastPitch, sr) - 440)).toBeLessThan(25);

    expect(getAudioStretchCacheSize()).toBeGreaterThanOrEqual(3);
    const cached = stretchAudioClip(input, sr, {
      speed: 1.5,
      changePitch: false,
      cacheKey: 'test:fast',
    });
    expect(cached).toBe(fastKeep);
  });

  test('mixAudioClips handles speed slices with clean anti-click edges', () => {
    const sr = 24000;
    const src = makeSine(sr, 220, 2.0);
    const mixed = mixAudioClips(
      src,
      sr,
      [{ id: 'a1', in: 0, out: 1.0, at: 0, speed: 0.5, changePitch: false }],
      { totalSec: 2.0, offsetSec: 0, cutFadeSec: 0.01, cacheKeyPrefix: 'mixtest' }
    );
    expect(mixed.length).toBe(sr * 2);
    expect(Math.abs(mixed[0])).toBeLessThan(0.05);
    expect(Math.abs(mixed[mixed.length - 1])).toBeLessThan(0.05);
  });
});

describe('FontPanel category tab bar scrolling fix', () => {
  test('tab row scrolls horizontally while Reset button stays pinned', () => {
    const src = readFileSync('components/new/editor/FontPanel.tsx', 'utf8');
    expect(src).toContain('overflow-x-auto');
    expect(src).toContain('overscroll-x-contain');
    expect(src).toContain('touch-pan-x');
    expect(src).toContain('scrollIntoView');
    expect(src).toContain('aria-label="Reset font"');
  });
});
