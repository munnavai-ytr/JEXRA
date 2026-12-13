'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  Check,
  Clock,
  Hand,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { loadMusicBlob } from '@/lib/audio/audioStore';
import { BeatClickPlayer } from '@/lib/music/beatClickPlayer';
import { adjustLyricLineStart } from '@/lib/music/lyricSync';
import {
  formatMusicTimestampDecimal,
  getAdjustedBeatGrid,
  type BeatMultiplier,
  type LyricConfidence,
  type LyricLineTiming,
  type MusicAnalysis,
} from '@/lib/music/types';
import { BeatGridControl } from './BeatGridControl';
import { WaveformTimelineBar } from './WaveformTimelineBar';

interface LyricTimingReviewSheetProps {
  open: boolean;
  blobId: string;
  durationSec: number;
  waveformPeaks?: number[];
  analysis: MusicAnalysis;
  beatMultiplier?: BeatMultiplier;
  onChangeBeatMultiplier?: (next: BeatMultiplier) => void;
  timing: LyricLineTiming[];
  reSyncing?: boolean;
  syncNotice?: string;
  onChangeTiming: (next: LyricLineTiming[], source: 'auto' | 'tap' | 'manual') => void;
  onAutoSyncAgain: () => void;
  onOpenTapToSync: () => void;
  onConfirmLooksGood: (finalTiming: LyricLineTiming[]) => void;
  onClose: () => void;
}

function getConfidenceDotClass(conf: LyricConfidence): { dot: string; label: string } {
  if (conf === 'high') {
    return { dot: 'bg-emerald-400', label: 'High confidence' };
  }
  if (conf === 'medium') {
    return { dot: 'bg-amber-400', label: 'Medium confidence' };
  }
  return { dot: 'bg-zinc-500', label: 'Low confidence' };
}

export function LyricTimingReviewSheet(props: LyricTimingReviewSheetProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {props.open && (
        <MotionConfig reducedMotion="user">
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Review lyric timing"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 24 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-50 bg-[var(--jx-page)] text-[var(--jx-text)] flex flex-col"
          >
            <LyricTimingReviewSheetInner key={props.blobId} {...props} />
          </motion.div>
        </MotionConfig>
      )}
    </AnimatePresence>
  );
}

function LyricTimingReviewSheetInner({
  blobId,
  durationSec,
  waveformPeaks,
  analysis,
  beatMultiplier = 1,
  onChangeBeatMultiplier,
  timing,
  reSyncing = false,
  syncNotice = '',
  onChangeTiming,
  onAutoSyncAgain,
  onOpenTapToSync,
  onConfirmLooksGood,
  onClose,
}: LyricTimingReviewSheetProps) {
  const prefersReducedMotion = useReducedMotion();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const beatClickRef = useRef<BeatClickPlayer | null>(null);
  const rafRef = useRef<number | null>(null);

  const [audioReady, setAudioReady] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [beatClicksOn, setBeatClicksOn] = useState(false);
  const [localBeatMultiplier, setLocalBeatMultiplier] = useState<BeatMultiplier>(beatMultiplier);
  const effectiveBeatMultiplier = onChangeBeatMultiplier ? beatMultiplier : localBeatMultiplier;
  const adjustedGrid = useMemo(
    () => getAdjustedBeatGrid(analysis, effectiveBeatMultiplier),
    [analysis, effectiveBeatMultiplier]
  );

  const beatClicksRef = useRef(beatClicksOn);
  useEffect(() => {
    beatClicksRef.current = beatClicksOn;
  }, [beatClicksOn]);

  useEffect(() => {
    if (!blobId) return;
    let cancelled = false;

    const clicker = new BeatClickPlayer();
    beatClickRef.current = clicker;

    void loadMusicBlob(blobId)
      .then((rec) => {
        if (cancelled) return;
        if (!rec?.blob) {
          setAudioError('Music file is not available on this device.');
          return;
        }
        const url = URL.createObjectURL(rec.blob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audio.preload = 'auto';
        audio.onended = () => setPlaying(false);
        audioRef.current = audio;
        setAudioReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setAudioError('Could not load audio for review.');
        }
      });

    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      clicker.dispose();
      beatClickRef.current = null;
    };
  }, [blobId]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    const loop = () => {
      const audio = audioRef.current;
      if (audio) {
        const t = audio.currentTime || 0;
        setCurrentTime(t);
        const clicker = beatClickRef.current;
        if (beatClicksRef.current && clicker) {
          clicker.tick(t, adjustedGrid.beats, adjustedGrid.downbeats);
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playing, adjustedGrid.beats, adjustedGrid.downbeats]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(durationSec, timeSec));
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
      beatClickRef.current?.reset(clamped, adjustedGrid.beats);
      setCurrentTime(clamped);
    },
    [durationSec, adjustedGrid.beats]
  );

  const playFrom = useCallback(
    async (timeSec: number) => {
      seekTo(timeSec);
      const audio = audioRef.current;
      if (!audio || !audioReady) return;
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setAudioError('Tap Play to start audio.');
      }
    },
    [seekTo, audioReady]
  );

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioReady) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      beatClickRef.current?.reset(audio.currentTime || 0, adjustedGrid.beats);
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setAudioError('Tap Play again to start audio.');
      }
    }
  }, [audioReady, playing, adjustedGrid.beats]);

  const activeLineIndex = useMemo(() => {
    for (let i = 0; i < timing.length; i++) {
      if (currentTime >= timing[i].start - 0.04 && currentTime < timing[i].end) {
        return i;
      }
    }
    return -1;
  }, [timing, currentTime]);

  const confidenceCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const item of timing) {
      if (item.confidence === 'high') high++;
      else if (item.confidence === 'medium') medium++;
      else low++;
    }
    return { high, medium, low };
  }, [timing]);

  const handleSetToCurrent = (idx: number) => {
    const updated = adjustLyricLineStart(timing, idx, currentTime, durationSec);
    onChangeTiming(updated, 'manual');
  };

  const handleNudge = (idx: number, deltaSec: number) => {
    const curStart = timing[idx]?.start ?? 0;
    const updated = adjustLyricLineStart(timing, idx, curStart + deltaSec, durationSec);
    onChangeTiming(updated, 'manual');
  };

  return (
    <>
      {/* Header */}
            <header className="px-4 sm:px-6 py-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-[17px] font-semibold text-[var(--jx-text)] truncate">
                  Review lyric timing
                </h2>
                <p className="text-[12px] text-[var(--jx-text-3)]">
                  {timing.length} lines · {confidenceCounts.high} high, {confidenceCounts.medium} medium, {confidenceCounts.low} low confidence
                </p>
              </div>
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={onClose}
                aria-label="Close review"
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)]"
              >
                <X className="w-5 h-5" />
              </motion.button>
            </header>

            <div className="flex-1 min-h-0 flex flex-col max-w-3xl w-full mx-auto px-4 sm:px-6 py-3.5 gap-3 overflow-hidden">
              {/* Waveform Player Card */}
              <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-3 shrink-0">
                <WaveformTimelineBar
                  duration={durationSec}
                  currentTime={currentTime}
                  peaks={waveformPeaks}
                  energyCurve={analysis.energyCurve}
                  beats={adjustedGrid.beats}
                  downbeats={adjustedGrid.downbeats}
                  sections={analysis.sections}
                  onSeek={seekTo}
                />

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      disabled={!audioReady}
                      onClick={() => void togglePlay()}
                      className="min-h-[42px] px-4 rounded-xl jexra-gradient text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      <span>{playing ? 'Pause' : 'Play'}</span>
                    </motion.button>
                    <span className="font-mono text-[12px] tabular-nums text-[var(--jx-text-2)]">
                      {formatMusicTimestampDecimal(currentTime)} / {formatMusicTimestampDecimal(durationSec)}
                    </span>
                  </div>

                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    aria-pressed={beatClicksOn}
                    onClick={() => {
                      const next = !beatClicksOn;
                      if (next) {
                        beatClickRef.current?.reset(currentTime, adjustedGrid.beats);
                        beatClickRef.current?.triggerClick(true);
                      }
                      setBeatClicksOn(next);
                    }}
                    className={`min-h-[40px] px-3 rounded-xl border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                      beatClicksOn
                        ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/50 text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>Beat clicks</span>
                  </motion.button>
                </div>

                <div className="pt-2 border-t border-[var(--jx-border)] flex items-center justify-between gap-3 flex-wrap">
                  <BeatGridControl
                    value={effectiveBeatMultiplier}
                    layoutId="review-beat-grid-pill"
                    onChange={(nextMult) => {
                      if (onChangeBeatMultiplier) {
                        onChangeBeatMultiplier(nextMult);
                      } else {
                        setLocalBeatMultiplier(nextMult);
                      }
                      const nextGrid = getAdjustedBeatGrid(analysis, nextMult);
                      beatClickRef.current?.reset(currentTime, nextGrid.beats);
                    }}
                  />
                  <span className="font-mono text-[11px] tabular-nums text-[var(--jx-text-3)]">
                    {Math.round(adjustedGrid.bpm)} BPM · {adjustedGrid.beats.length} beats
                  </span>
                </div>

                {(audioError || syncNotice) && (
                  <p className="text-[12px] text-[var(--jx-text-3)]">
                    {audioError || syncNotice}
                  </p>
                )}
              </section>

              {/* Lyric List */}
              <div className="flex-1 min-h-0 overflow-y-auto rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] divide-y divide-[var(--jx-border)]">
                {timing.map((item, idx) => {
                  const isActive = idx === activeLineIndex;
                  const conf = getConfidenceDotClass(item.confidence);
                  return (
                    <div
                      key={`${item.index}-${idx}`}
                      className={`p-3 space-y-2 transition-colors ${
                        isActive ? 'bg-[var(--jx-accent)]/10' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2 min-w-0">
                          <span
                            title={conf.label}
                            aria-label={conf.label}
                            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${conf.dot}`}
                          />
                          <p
                            className={`text-[14px] leading-snug break-words ${
                              isActive
                                ? 'font-semibold text-[var(--jx-text)]'
                                : 'text-[var(--jx-text-2)]'
                            }`}
                          >
                            {item.text}
                          </p>
                        </div>

                        <span className="shrink-0 px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono text-[11px] tabular-nums text-[var(--jx-text-2)]">
                          {formatMusicTimestampDecimal(item.start)} - {formatMusicTimestampDecimal(item.end)}
                        </span>
                      </div>

                      <div className="flex items-center flex-wrap gap-1.5 pl-4">
                        <button
                          type="button"
                          disabled={!audioReady}
                          onClick={() => void playFrom(item.start)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <Play className="w-3 h-3 text-[var(--jx-accent)]" />
                          <span>Play from here</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSetToCurrent(idx)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
                        >
                          <Clock className="w-3 h-3 text-[var(--jx-accent)]" />
                          <span>Set to current time</span>
                        </button>

                        <div className="inline-flex items-center gap-1 ml-auto">
                          <button
                            type="button"
                            onClick={() => handleNudge(idx, -0.1)}
                            aria-label={`Nudge line ${idx + 1} earlier by 0.1s`}
                            className="min-h-[34px] px-2 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-mono text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-0.5"
                          >
                            <Minus className="w-3 h-3" />
                            <span>0.1s</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleNudge(idx, 0.1)}
                            aria-label={`Nudge line ${idx + 1} later by 0.1s`}
                            className="min-h-[34px] px-2 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-mono text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-0.5"
                          >
                            <Plus className="w-3 h-3" />
                            <span>0.1s</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Action Footer */}
              <div
                className="flex flex-wrap items-center gap-2 shrink-0 pt-1"
                style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}
              >
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={reSyncing}
                  onClick={onAutoSyncAgain}
                  className="min-h-[46px] px-3.5 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {reSyncing ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-[var(--jx-accent)]" />
                  )}
                  <span>{reSyncing ? 'Syncing...' : 'Auto sync again'}</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={reSyncing}
                  onClick={() => {
                    if (audioRef.current) {
                      audioRef.current.pause();
                      setPlaying(false);
                    }
                    onOpenTapToSync();
                  }}
                  className="min-h-[46px] px-3.5 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Hand className="w-4 h-4 text-[var(--jx-accent)]" />
                  <span>Tap to sync</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={reSyncing}
                  onClick={() => {
                    if (audioRef.current) {
                      audioRef.current.pause();
                      setPlaying(false);
                    }
                    onConfirmLooksGood(timing);
                  }}
                  className="flex-1 min-w-[140px] min-h-[46px] px-4 rounded-2xl jexra-gradient text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>Looks good</span>
                </motion.button>
              </div>
            </div>
    </>
  );
}
