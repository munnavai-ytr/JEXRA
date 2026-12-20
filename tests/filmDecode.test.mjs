import { describe, expect, it } from 'bun:test';
import {
  clampVoiceFileName,
  formatVoiceDurationForError,
  inferAudioMime,
  isVoiceDurationValid,
  shouldRejectBeforeDecode,
} from '../lib/film/audio/decode.ts';

describe('film audio decode helpers & pre-decode guardrails', () => {
  it('infers MIME types cleanly from extension when browser gives octet-stream or blank', () => {
    expect(inferAudioMime('note.mp3', '')).toBe('audio/mpeg');
    expect(inferAudioMime('note.m4a', 'application/octet-stream')).toBe('audio/mp4');
    expect(inferAudioMime('voice.3gp', '')).toBe('audio/3gpp');
    expect(inferAudioMime('voice.amr', '')).toBe('audio/amr');
    expect(inferAudioMime('voice.ogg', 'audio/ogg')).toBe('audio/ogg');
  });

  it('clamps filenames >120 chars while preserving file extension', () => {
    const longName = `${'bangla-narration-take-'.repeat(7)}final.m4a`;
    const clamped = clampVoiceFileName(longName, 120);
    expect(clamped.length).toBeLessThanOrEqual(120);
    expect(clamped.endsWith('.m4a')).toBe(true);
    expect(clampVoiceFileName('   ')).toBe('voice-recording');
  });

  it('formats durations near boundaries cleanly and enforces 4.6..60.4s tolerance', () => {
    expect(formatVoiceDurationForError(4.8)).toBe('4.8 s');
    expect(formatVoiceDurationForError(60.2)).toBe('60.2 s');
    expect(formatVoiceDurationForError(62)).toBe('1:02');

    expect(isVoiceDurationValid(4.59)).toBe(false);
    expect(isVoiceDurationValid(4.7)).toBe(true);
    expect(isVoiceDurationValid(60.3)).toBe(true);
    expect(isVoiceDurationValid(60.5)).toBe(false);
  });

  it('rejects oversized or over-long audio before decode while allowing 13 MB WAV', () => {
    // > 16 MB always rejected
    expect(
      shouldRejectBeforeDecode({
        sizeBytes: 16 * 1024 * 1024 + 1,
        mime: 'audio/wav',
        fileName: 'clip.wav',
        probedSec: 30,
      })?.kind
    ).toBe('too_big');

    // Probed duration > 61 s rejected before decode
    expect(
      shouldRejectBeforeDecode({
        sizeBytes: 2 * 1024 * 1024,
        mime: 'audio/mpeg',
        fileName: 'long.mp3',
        probedSec: 65,
      })?.kind
    ).toBe('too_long');

    // Unprobed compressed audio > 12 MB rejected
    expect(
      shouldRejectBeforeDecode({
        sizeBytes: 13 * 1024 * 1024,
        mime: 'audio/mpeg',
        fileName: 'huge.mp3',
        probedSec: null,
      })?.kind
    ).toBe('too_big');

    // Unprobed 13 MB WAV is allowed (uncompressed PCM can be <= 60s)
    expect(
      shouldRejectBeforeDecode({
        sizeBytes: 13 * 1024 * 1024,
        mime: 'audio/wav',
        fileName: 'clean.wav',
        probedSec: null,
      })
    ).toBeNull();
  });
});
