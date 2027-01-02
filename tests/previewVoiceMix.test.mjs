import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildEditedVoiceMixSamples,
  buildVoiceMixKey,
  encodeWavPcm16Bytes,
  mixdownAudioBufferToMono24k,
  PREVIEW_MIX_DEBOUNCE_MS,
  PREVIEW_MIX_SAMPLE_RATE,
} from '../lib/editor/previewVoiceMix.ts';
import { applyFadeEnvelope } from '../lib/engine/voice/index.ts';
import {
  AUDIO_HARD_LIMIT,
  mixVoiceClips,
  VOICE_EXPORT_CUT_FADE_SEC,
} from '../lib/export/audioMix.ts';

function readWavHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  const fmt = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const data = String.fromCharCode(bytes[36], bytes[37], bytes[38], bytes[39]);
  return {
    riff,
    chunkSize: view.getUint32(4, true),
    wave,
    fmt,
    fmtSize: view.getUint32(16, true),
    audioFormat: view.getUint16(20, true),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    byteRate: view.getUint32(28, true),
    blockAlign: view.getUint16(32, true),
    bitsPerSample: view.getUint16(34, true),
    data,
    dataSize: view.getUint32(40, true),
    view,
  };
}

test('buildEditedVoiceMixSamples produces the exact same samples as export mixVoiceClips with per-clip gain and fade', () => {
  const sr = PREVIEW_MIX_SAMPLE_RATE;
  assert.equal(sr, 24000);
  const totalSec = 5.0;
  const sourceSamples = new Float32Array(Math.round(sr * 4.5));
  for (let i = 0; i < sourceSamples.length; i += 1) {
    sourceSamples[i] = 0.55 * Math.sin((2 * Math.PI * 220 * i) / sr) + 0.25 * Math.cos((2 * Math.PI * 440 * i) / sr);
  }

  // Simulate split into 3 pieces where middle piece moved to lane 1 (slightly shifted to overlap lane 0)
  const voiceClips = [
    { id: 'v1', in: 0, out: 1.5, at: 0, lane: 0, gain: 0.7, fadeInSec: 0.2 },
    { id: 'v2', in: 1.5, out: 3.0, at: 1.35, lane: 1, gain: 1.1 },
    { id: 'v3', in: 3.0, out: 4.5, at: 3.1, lane: 0, fadeOutSec: 0.3 },
  ];
  const offsetSec = 0.25;
  const trackGain = 0.9;
  const fadeInSec = 0.3;
  const fadeOutSec = 0.4;

  const previewMix = buildEditedVoiceMixSamples(sourceSamples, {
    voiceClips,
    offsetSec,
    totalSec,
    gain: trackGain,
    fadeInSec,
    fadeOutSec,
    sampleRate: sr,
  });

  // Independent reference export mix computation (same mixVoiceClips call used in exportMp4.ts)
  const exportMix = mixVoiceClips(sourceSamples, sr, voiceClips, {
    offsetSec,
    totalSec,
    defaultGain: trackGain,
    defaultFadeInSec: fadeInSec,
    defaultFadeOutSec: fadeOutSec,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
  });

  assert.equal(previewMix.length, Math.round(totalSec * sr));
  assert.equal(previewMix.length, exportMix.length);

  for (let i = 0; i < exportMix.length; i += 1) {
    assert.equal(previewMix[i], exportMix[i]);
    assert.ok(previewMix[i] <= AUDIO_HARD_LIMIT && previewMix[i] >= -AUDIO_HARD_LIMIT);
  }
});

test('encodeWavPcm16Bytes writes valid 24kHz mono 16-bit PCM WAV header and accurate samples', () => {
  const sr = PREVIEW_MIX_SAMPLE_RATE;
  const samples = new Float32Array([0, 0.5, -0.5, 1.2, -1.2, Number.NaN]);
  const bytes = encodeWavPcm16Bytes(samples, sr);

  assert.equal(bytes.length, 44 + samples.length * 2);
  const h = readWavHeader(bytes);
  assert.equal(h.riff, 'RIFF');
  assert.equal(h.wave, 'WAVE');
  assert.equal(h.fmt, 'fmt ');
  assert.equal(h.data, 'data');
  assert.equal(h.fmtSize, 16);
  assert.equal(h.audioFormat, 1);
  assert.equal(h.channels, 1);
  assert.equal(h.sampleRate, 24000);
  assert.equal(h.byteRate, 48000);
  assert.equal(h.blockAlign, 2);
  assert.equal(h.bitsPerSample, 16);
  assert.equal(h.chunkSize, 36 + samples.length * 2);
  assert.equal(h.dataSize, samples.length * 2);

  assert.equal(h.view.getInt16(44, true), 0);
  assert.ok(Math.abs(h.view.getInt16(46, true) / 32767 - 0.5) < 1e-4);
  assert.ok(Math.abs(h.view.getInt16(48, true) / 32768 + 0.5) < 1e-4);
  assert.equal(h.view.getInt16(50, true), 32767);
  assert.equal(h.view.getInt16(52, true), -32768);
  assert.equal(h.view.getInt16(54, true), 0);
});

test('mixdownAudioBufferToMono24k averages stereo channels and downsamples to 24000 Hz', () => {
  const left = new Float32Array([0.8, 0.8, 0.4, 0.4]);
  const right = new Float32Array([0.2, 0.2, 0.0, 0.0]);
  const fakeBuffer = {
    numberOfChannels: 2,
    length: 4,
    sampleRate: 48000,
    getChannelData: (ch) => (ch === 0 ? left : right),
  };

  const mono24k = mixdownAudioBufferToMono24k(fakeBuffer, PREVIEW_MIX_SAMPLE_RATE);
  assert.equal(mono24k.length, 2);
  assert.ok(Math.abs(mono24k[0] - 0.5) < 1e-5);
  assert.ok(Math.abs(mono24k[1] - 0.2) < 1e-5);
});

test('buildVoiceMixKey rebuilds only on pieces, offset, fades, video length, or voiceUrl changes', () => {
  const base = {
    voiceUrl: 'blob:voice-1',
    voiceClips: [
      { id: 'c1', in: 0, out: 2, at: 0, lane: 0 },
      { id: 'c2', in: 2, out: 4, at: 2, lane: 1 },
    ],
    offsetSec: 0.5,
    totalSec: 8,
    fadeInSec: 0.2,
    fadeOutSec: 0.4,
  };

  // Unedited voice returns null (never triggers decode/mix)
  assert.equal(
    buildVoiceMixKey({
      ...base,
      voiceClips: undefined,
    }),
    null
  );

  // Empty array (all pieces deleted) still counts as edited voice (builds silent track)
  const silentKey = buildVoiceMixKey({ ...base, voiceClips: [] });
  assert.ok(silentKey !== null);

  const key0 = buildVoiceMixKey(base);
  assert.ok(key0 !== null);

  // Clip id-only change or unrelated UI/caption/gain/mute edits keep identical key
  const keyRenamedId = buildVoiceMixKey({
    ...base,
    voiceClips: [
      { id: 'different-id', in: 0, out: 2, at: 0, lane: 0 },
      { id: 'c2', in: 2, out: 4, at: 2, lane: 1 },
    ],
  });
  assert.equal(key0, keyRenamedId);

  // Real changes produce different keys
  assert.notEqual(key0, buildVoiceMixKey({ ...base, voiceUrl: 'blob:voice-2' }));
  assert.notEqual(key0, buildVoiceMixKey({ ...base, offsetSec: 0.75 }));
  assert.notEqual(key0, buildVoiceMixKey({ ...base, totalSec: 9.0 }));
  assert.notEqual(key0, buildVoiceMixKey({ ...base, gain: 0.6 }));
  assert.notEqual(key0, buildVoiceMixKey({ ...base, fadeInSec: 0.5 }));
  assert.notEqual(key0, buildVoiceMixKey({ ...base, fadeOutSec: 0.8 }));
  assert.notEqual(
    key0,
    buildVoiceMixKey({
      ...base,
      voiceClips: [
        { id: 'c1', in: 0, out: 2, at: 0, lane: 0, gain: 0.5 },
        { id: 'c2', in: 2, out: 4, at: 2, lane: 1 },
      ],
    })
  );
  assert.notEqual(
    key0,
    buildVoiceMixKey({
      ...base,
      voiceClips: [
        { id: 'c1', in: 0, out: 2, at: 0, lane: 0, fadeInSec: 0.3 },
        { id: 'c2', in: 2, out: 4, at: 2, lane: 1 },
      ],
    })
  );
  assert.notEqual(
    key0,
    buildVoiceMixKey({
      ...base,
      voiceClips: [
        { id: 'c1', in: 0, out: 2, at: 0, lane: 0 },
        { id: 'c2', in: 2, out: 4, at: 2, lane: 1, fadeOutSec: 0.6 },
      ],
    })
  );
  assert.notEqual(
    key0,
    buildVoiceMixKey({
      ...base,
      voiceClips: [
        { id: 'c1', in: 0, out: 2, at: 0, lane: 0 },
        { id: 'c2', in: 2, out: 4, at: 2.2, lane: 1 },
      ],
    })
  );
  assert.notEqual(
    key0,
    buildVoiceMixKey({
      ...base,
      voiceClips: [
        { id: 'c1', in: 0, out: 2, at: 0, lane: 0 },
        { id: 'c2', in: 2, out: 4, at: 2, lane: 0 },
      ],
    })
  );
});

test('VideoPreviewPlayer & EditorScreen wire single pre-mixed preview track, debounce, cleanup, and Play loading', () => {
  assert.equal(PREVIEW_MIX_DEBOUNCE_MS, 150);

  const playerSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/engine/VideoPreviewPlayer.tsx'),
    'utf8'
  );
  // Single audio element and no second lane / switching code
  assert.equal(playerSrc.match(/<audio\b/g)?.length ?? 0, 1);
  assert.equal(playerSrc.includes('audio2Ref'), false);
  assert.equal(playerSrc.includes('voicePlaybackClock'), false);
  assert.equal(
    fs.existsSync(path.join(process.cwd(), 'lib/editor/voicePlaybackClock.ts')),
    false
  );

  // Decode cache reset on voice asset change, 150ms debounce via PREVIEW_MIX_DEBOUNCE_MS, URL revocation
  assert.ok(playerSrc.includes('decodedVoiceCacheRef'));
  assert.ok(playerSrc.includes('decodeVoiceUrlToMono24k'));
  assert.ok(playerSrc.includes('PREVIEW_MIX_DEBOUNCE_MS'));
  assert.ok(playerSrc.includes('URL.createObjectURL'));
  assert.ok(playerSrc.includes('URL.revokeObjectURL'));

  // Gain & fades never applied twice for edited voice, offset treated as 0 on pre-mixed track
  assert.ok(playerSrc.includes('const isEdited = isEditedVoiceRef.current;'));
  assert.ok(playerSrc.includes('!isEdited && (fin > 0 || fout > 0)'));
  assert.ok(playerSrc.includes('isEditedVoiceRef.current ? 0 : voiceOffsetRef.current'));

  // Track loading indicator disables play until ready
  assert.ok(playerSrc.includes('voiceTrackPreparing'));
  assert.ok(playerSrc.includes('onVoicePreparingChange'));
  assert.ok(playerSrc.includes('<Loader2'));

  const editorSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/new/editor/EditorScreen.tsx'),
    'utf8'
  );
  assert.ok(editorSrc.includes('onVoicePreparingChange={setVoicePreparing}'));
  assert.ok(editorSrc.includes('disabled={sleep || forcePause || voicePreparing}'));
  assert.ok(editorSrc.includes("aria-label={voicePreparing ? 'Preparing audio' :"));
  assert.ok(editorSrc.includes('<Loader2 className="w-[18px] h-[18px] animate-spin" />'));
});
