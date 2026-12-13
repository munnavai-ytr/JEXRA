import test from 'node:test';
import assert from 'node:assert/strict';

import { LEGACY_GENERATOR_ENABLED } from '../lib/config/featureFlags.ts';
import {
  ANALYSIS_SAMPLE_RATE,
  buildMono16kWavBase64ForSync,
  hashBytesAndMeta,
  mixAndResampleToMono,
  validateMusicFileCandidate,
} from '../lib/music/audioIntake.ts';
import {
  analyzeMusicPcm,
  MUSIC_ANALYSIS_TIME_CAP_MS,
} from '../lib/music/musicAnalyzer.ts';
import {
  detectLyricLanguageByUnicode,
  splitDescribeTextDeterministic,
} from '../lib/music/describeSplitter.ts';
import {
  adjustLyricLineStart,
  computeTapSyncTimings,
  validateAndSnapLyricTiming,
} from '../lib/music/lyricSync.ts';
import {
  MusicAnalysisSchema,
  MusicLyricsDataSchema,
  MusicTrackDataSchema,
} from '../lib/music/types.ts';
import {
  computeInputFingerprint,
  createInitialCheckpoint,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';

function generateClickTrackPcm(params) {
  const { sampleRate, durationSec, bpm } = params;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(totalSamples);
  const beatInterval = 60 / bpm;

  for (let beatIdx = 0; ; beatIdx++) {
    const t0 = beatIdx * beatInterval + 0.1;
    if (t0 >= durationSec) break;
    const s0 = Math.floor(t0 * sampleRate);
    const clickLen = Math.min(Math.floor(0.045 * sampleRate), totalSamples - s0);
    const isDownbeat = beatIdx % 4 === 0;
    const amp = isDownbeat ? 0.85 : 0.6;
    const freq = isDownbeat ? 1100 : 760;

    for (let j = 0; j < clickLen; j++) {
      const env = Math.exp((-6 * j) / Math.max(1, clickLen));
      out[s0 + j] += amp * env * Math.sin((2 * Math.PI * freq * j) / sampleRate);
    }
  }

  // Add subtle harmonic song bed in second half so novelty finds sections cleanly
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const sectionGain = t > durationSec * 0.3 && t < durationSec * 0.75 ? 0.18 : 0.04;
    out[i] += sectionGain * Math.sin(2 * Math.PI * 330 * t);
  }
  return out;
}

test('1. Feature flag hides legacy generator UI while keeping legacy modules intact', () => {
  assert.equal(LEGACY_GENERATOR_ENABLED, false);
});

test('2. Music file intake validator and cheap content hash work cleanly', () => {
  assert.equal(
    validateMusicFileCandidate({ name: 'song.mp3', size: 4_000_000, type: 'audio/mpeg' }).ok,
    true
  );
  assert.equal(
    validateMusicFileCandidate({ name: 'track.flac', size: 20_000_000, type: '' }).ok,
    true
  );
  const tooBig = validateMusicFileCandidate({
    name: 'huge.wav',
    size: 45 * 1024 * 1024,
    type: 'audio/wav',
  });
  assert.equal(tooBig.ok, false);

  const badType = validateMusicFileCandidate({
    name: 'notes.txt',
    size: 1024,
    type: 'text/plain',
  });
  assert.equal(badType.ok, false);

  const h1 = hashBytesAndMeta(1024, 180, new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]));
  const h2 = hashBytesAndMeta(1024, 180, new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 7]));
  assert.notEqual(h1, h2);

  // Downsample 44.1k stereo -> 22.05k mono
  const src = new Float32Array(44100);
  for (let i = 0; i < src.length; i++) src[i] = Math.sin((2 * Math.PI * 440 * i) / 44100);
  const resampled = mixAndResampleToMono([src, src], 44100, ANALYSIS_SAMPLE_RATE);
  assert.ok(Math.abs(resampled.length - 22050) <= 2);
});

test('3. analyzeMusicPcm detects 120 BPM click track (+/- 2 BPM) with ordered non-overlapping sections', () => {
  const pcm = generateClickTrackPcm({
    sampleRate: ANALYSIS_SAMPLE_RATE,
    durationSec: 28,
    bpm: 120,
  });

  const analysis = analyzeMusicPcm(pcm, ANALYSIS_SAMPLE_RATE);
  assert.equal(MusicAnalysisSchema.safeParse(analysis).success, true);
  assert.equal(analysis.degraded, false);
  assert.ok(
    Math.abs(analysis.tempo.bpm - 120) <= 2,
    `Expected ~120 BPM, got ${analysis.tempo.bpm}`
  );
  assert.ok(analysis.tempo.confidence > 0.25);
  assert.ok(analysis.beats.length >= 40);
  assert.ok(analysis.downbeats.length >= 10);
  assert.ok(analysis.sections.length >= 3 && analysis.sections.length <= 8);

  // Sections must be contiguous, ordered, non-overlapping across [0, duration]
  assert.equal(analysis.sections[0].start, 0);
  for (let i = 1; i < analysis.sections.length; i++) {
    assert.equal(analysis.sections[i].start, analysis.sections[i - 1].end);
    assert.ok(analysis.sections[i].end > analysis.sections[i].start);
  }
  assert.ok(
    Math.abs(analysis.sections[analysis.sections.length - 1].end - analysis.duration) < 0.05
  );
});

test('4. analyzeMusicPcm returns degraded low-confidence fallback on silence without throwing', () => {
  const silent = new Float32Array(ANALYSIS_SAMPLE_RATE * 12);
  const analysis = analyzeMusicPcm(silent, ANALYSIS_SAMPLE_RATE);
  assert.equal(MusicAnalysisSchema.safeParse(analysis).success, true);
  assert.equal(analysis.degraded, true);
  assert.equal(analysis.tempo.bpm, 100);
  assert.equal(analysis.tempo.confidence, 0);
  assert.equal(analysis.beatsConfidence, 0);
  assert.deepEqual(analysis.vocalPhrases, []);
});

test('5. analyzeMusicPcm finishes a 3-minute audio buffer well under the 25 s time cap', () => {
  const pcm3m = generateClickTrackPcm({
    sampleRate: ANALYSIS_SAMPLE_RATE,
    durationSec: 180,
    bpm: 112,
  });
  const t0 = performance.now();
  const analysis = analyzeMusicPcm(pcm3m, ANALYSIS_SAMPLE_RATE);
  const elapsedMs = performance.now() - t0;

  assert.ok(
    elapsedMs < MUSIC_ANALYSIS_TIME_CAP_MS,
    `3-min analysis took ${elapsedMs.toFixed(0)}ms`
  );
  assert.equal(analysis.degraded, false);
  assert.ok(Math.abs(analysis.tempo.bpm - 112) <= 3, `Got ${analysis.tempo.bpm} BPM`);
  assert.ok(analysis.sections.length >= 3 && analysis.sections.length <= 8);
});

test('6. Deterministic Describe splitter handles lyrics, direction, Bengali, and Hindi verbatim', () => {
  const enLyrics = [
    'Walking down the midnight street',
    'Neon shadows at my feet',
    'Echoes fade into the rain',
    'Calling out your name again',
  ].join('\n');
  const enRes = splitDescribeTextDeterministic(enLyrics);
  assert.equal(enRes.hasLyrics, true);
  assert.equal(enRes.hasDirection, false);
  assert.equal(enRes.language, 'en');
  assert.equal(enRes.lyrics.length, 4);
  assert.equal(enRes.lyrics[0], 'Walking down the midnight street');

  const proseDir =
    'Soft rainy-night romance in a glowing neon city, slow camera push-in with anime lighting and moody blue shadows.';
  const dirRes = splitDescribeTextDeterministic(proseDir);
  assert.equal(dirRes.hasDirection, true);
  assert.equal(dirRes.hasLyrics, false);
  assert.equal(dirRes.direction, proseDir);

  const bnLyrics = [
    'মেঘলা আকাশ নীরব রাত',
    'বৃষ্টি ভেজা আমার হাত',
    'দূরে কোথাও সুরের টান',
    'মন ভরে যায় গানের গান',
  ].join('\n');
  const bnRes = splitDescribeTextDeterministic(bnLyrics);
  assert.equal(bnRes.language, 'bn');
  assert.equal(bnRes.hasLyrics, true);
  assert.deepEqual(bnRes.lyrics, bnLyrics.split('\n'));

  const hiLyrics = [
    'चाँदनी रात में खामोशी है',
    'दिल की धड़कन कुछ कहती है',
    'बारिश की बूँदें गाती हैं',
    'यादें तेरी पास आती हैं',
  ].join('\n');
  const hiRes = splitDescribeTextDeterministic(hiLyrics);
  assert.equal(hiRes.language, 'hi');
  assert.equal(hiRes.hasLyrics, true);
  assert.deepEqual(hiRes.lyrics, hiLyrics.split('\n'));

  assert.equal(detectLyricLanguageByUnicode('মেঘলা আকাশ midnight rain shadows'), 'mixed');
});

test('7. Lyric timing validator snaps to vocalPhrase/beats within 0.6s, fixes overlaps, enforces >= 0.4s, and builds 18MB guard', () => {
  const lines = ['Line one', 'Line two', 'Line three', 'Line four'];
  const validated = validateAndSnapLyricTiming({
    lines,
    rawItems: [
      { index: 0, startSec: 1.25, endSec: 4.5 }, // snaps to vocal phrase 1.0 (0.25s <= 0.6s)
      { index: 1, startSec: 3.9, endSec: 7.0 },  // overlaps line 0 -> adjusted cleanly
      // index 2 intentionally omitted -> repaired & interpolated with low confidence
      { index: 3, startSec: 10.1, endSec: 12.8 }, // snaps to beat 10.0
    ],
    durationSec: 14,
    vocalPhrases: [
      { start: 1.0, end: 3.6, confidence: 0.8 },
      { start: 4.1, end: 6.8, confidence: 0.8 },
    ],
    beats: [0.5, 1.0, 2.0, 4.0, 6.0, 8.0, 10.0, 12.0],
  });

  const { timing } = validated;
  assert.equal(timing.length, 4);
  assert.equal(timing[0].start, 1.0); // snapped to vocalPhrase 1.0
  assert.equal(timing[2].confidence, 'low'); // omitted line repaired
  for (let i = 0; i < timing.length; i++) {
    assert.ok(timing[i].end - timing[i].start >= 0.399, `Line ${i} too short`);
    assert.ok(timing[i].start >= 0 && timing[i].end <= 14);
    assert.ok((timing[i].words?.length ?? 0) > 0);
    assert.ok(timing[i].words.every((w) => w.approximate === true));
    if (i > 0) {
      assert.ok(timing[i].start >= timing[i - 1].end, `Overlap at line ${i}`);
    }
  }

  // Review nudge helper preserves monotonic order
  const nudged = adjustLyricLineStart(timing, 1, timing[1].start + 0.1, 14);
  assert.ok(nudged[1].start >= nudged[0].end);

  // 18 MB inline WAV base64 guard triggers for overly long audio (> ~442s at 16kHz 16-bit)
  const hugeMono = new Float32Array(ANALYSIS_SAMPLE_RATE * 460);
  const wavGuard = buildMono16kWavBase64ForSync(hugeMono, ANALYSIS_SAMPLE_RATE);
  assert.equal(wavGuard.ok, false);
  assert.equal(wavGuard.tooLarge, true);

  const smallMono = new Float32Array(ANALYSIS_SAMPLE_RATE * 5);
  const wavOk = buildMono16kWavBase64ForSync(smallMono, ANALYSIS_SAMPLE_RATE);
  assert.equal(wavOk.ok, true);
});

test('8. Tap-to-sync timing subtracts reaction offset and respects vocalPhrase ends', () => {
  const lines = ['First line', 'Second line', 'Third line'];
  const tapped = computeTapSyncTimings({
    lines,
    tappedStarts: [2.25, 6.25, 11.25],
    durationSec: 16,
    reactionOffsetSec: 0.25,
    vocalPhrases: [
      { start: 1.9, end: 5.1, confidence: 0.9 },
      { start: 5.9, end: 9.8, confidence: 0.9 },
      { start: 10.9, end: 14.5, confidence: 0.9 },
    ],
  });

  assert.equal(tapped.length, 3);
  assert.equal(tapped[0].start, 2.0);
  assert.equal(tapped[0].end, 5.1); // trimmed cleanly to vocal phrase end before 6.0 next start
  assert.equal(tapped[1].start, 6.0);
  assert.equal(tapped[1].end, 9.8);
  assert.equal(tapped[2].start, 11.0);
  assert.equal(tapped[2].end, 14.5);
  assert.ok(tapped.every((l) => l.confidence === 'high'));
});

test('9. Checkpoint fingerprint includes musicContentHash and remains backward compatible with legacy projects', () => {
  const legacyBase = {
    title: 'Legacy Project',
    inputMode: 'describe',
    activeRawText: 'Make a video',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
  };

  assert.equal(
    computeInputFingerprint(legacyBase),
    computeInputFingerprint({ ...legacyBase, musicContentHash: undefined, kind: undefined })
  );

  const musicCp = createInitialCheckpoint({
    projectId: 'music-1',
    fingerprintInput: {
      ...legacyBase,
      duration: 'auto',
      kind: 'music',
      musicContentHash: 'm_abc123_1000',
    },
  });

  assert.equal(
    validateCheckpointCompatibility(musicCp, {
      ...legacyBase,
      projectId: 'music-1',
      duration: 'auto',
      kind: 'music',
      musicContentHash: 'm_abc123_1000',
    }).compatible,
    true
  );

  assert.equal(
    validateCheckpointCompatibility(musicCp, {
      ...legacyBase,
      projectId: 'music-1',
      duration: 'auto',
      kind: 'music',
      musicContentHash: 'm_different_2000',
    }).compatible,
    false
  );

  const validTrack = MusicTrackDataSchema.safeParse({
    blobId: 'music_1',
    fileName: 'song.mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 12345,
    duration: 180,
    contentHash: 'm_abc_12345',
    analysis: null,
  });
  assert.equal(validTrack.success, true);

  const validLyrics = MusicLyricsDataSchema.safeParse({
    lines: ['Line one'],
    language: 'en',
    timing: [{ index: 0, text: 'Line one', start: 0.5, end: 2.5, confidence: 'high' }],
    source: 'auto',
  });
  assert.equal(validLyrics.success, true);
});
