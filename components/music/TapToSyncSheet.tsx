'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import { loadMusicBlob } from '@/lib/audio/audioStore';
import {
  computeTapSyncTimings,
  DEFAULT_TAP_REACTION_OFFSET_SEC,
} from '@/lib/music/lyricSync';
import {
  formatMusicTimestampDecimal,
  type LyricLineTiming,
  type MusicVocalPhrase,
} from '@/lib/music/types';

interface TapToSyncSheetProps {
  open: boolean;
  blobId: string;
  durationSec: number;
  lines: string[];
  vocalPhrases?: MusicVocalPhrase[];
  initialTiming?: LyricLineTiming[];
  onComplete: (timing: LyricLineTiming[]) => void;
  onClose: () => void;
}

export function TapToSyncSheet(props: TapToSyncSheetProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {props.open && (
        <MotionConfig reducedMotion="user">
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Tap to sync lyrics"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 20 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-50 bg-[var(--jx-page)] text-[var(--jx-text)] flex flex-col"
          >
            <TapToSyncSheetInner
              key={`${props.blobId}:${props.lines.length}`}
              {...props}
            />
          </motion.div>
        </MotionConfig>
      )}
    </AnimatePresence>
  );
}

function TapToSyncSheetInner({
  blobId,
  durationSec,
  lines,
  vocalPhrases = [],
  onComplete,
  onClose,
}: TapToSyncSheetProps) {
  const prefersReducedMotion = useReducedMotion();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const [audioReady, setAudioReady] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [reactionOffset, setReactionOffset] = useState(DEFAULT_TAP_REACTION_OFFSET_SEC);
  const [tappedStarts, setTappedStarts] = useState<Array<number | null>>(() =>
    new Array(lines.length).fill(null)
  );
  const [activeIdx, setActiveIdx] = useState(0);

  // Load Blob audio URL when inner sheet mounts
  useEffect(() => {
    if (!blobId) return;
    let cancelled = false;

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
          setAudioError('Could not load music for playback.');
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
      if (audioRef.current) {
        setCurrentTime(audioRef.current.currentTime || 0);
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
  }, [playing]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioReady) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setAudioError('Tap Play again to allow audio playback.');
      }
    }
  }, [audioReady, playing]);

  const finishTapSync = useCallback(
    (starts: Array<number | null>) => {
      if (audioRef.current) {
        audioRef.current.pause();
        setPlaying(false);
      }
      const result = computeTapSyncTimings({
        lines,
        tappedStarts: starts,
        durationSec,
        reactionOffsetSec: reactionOffset,
        vocalPhrases,
      });
      onComplete(result);
    },
    [lines, durationSec, reactionOffset, vocalPhrases, onComplete]
  );

  const handleTapNextLine = useCallback(async () => {
    const audio = audioRef.current;
    // Start playback automatically on first tap if paused
    if (audio && audioReady && !playing) {
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        // Ignore autoplay error, still allow tapping time
      }
    }

    const nowSec = audio ? audio.currentTime || currentTime : currentTime;
    const nextStarts = [...tappedStarts];
    if (activeIdx < lines.length) {
      nextStarts[activeIdx] = nowSec;
      setTappedStarts(nextStarts);
    }

    const nextIdx = activeIdx + 1;
    if (nextIdx >= lines.length) {
      finishTapSync(nextStarts);
      return;
    }
    setActiveIdx(nextIdx);
  }, [audioReady, playing, currentTime, tappedStarts, activeIdx, lines.length, finishTapSync]);

  const handleUndo = useCallback(() => {
    if (activeIdx <= 0) return;
    const prevIdx = activeIdx - 1;
    const nextStarts = [...tappedStarts];
    const prevRawTap = nextStarts[prevIdx];
    nextStarts[prevIdx] = null;
    setTappedStarts(nextStarts);
    setActiveIdx(prevIdx);

    if (audioRef.current && typeof prevRawTap === 'number') {
      const rewindTarget = Math.max(0, prevRawTap - 1.5);
      audioRef.current.currentTime = rewindTarget;
      setCurrentTime(rewindTarget);
    }
  }, [activeIdx, tappedStarts]);

  const handleRestartFromLine = useCallback(
    (lineIndex: number) => {
      const clamped = Math.max(0, Math.min(lines.length - 1, lineIndex));
      const nextStarts = [...tappedStarts];
      for (let i = clamped; i < nextStarts.length; i++) {
        nextStarts[i] = null;
      }
      setTappedStarts(nextStarts);
      setActiveIdx(clamped);

      const anchor = clamped > 0 ? nextStarts[clamped - 1] : 0;
      if (audioRef.current) {
        const targetTime = typeof anchor === 'number' ? Math.max(0, anchor - 0.5) : 0;
        audioRef.current.currentTime = targetTime;
        setCurrentTime(targetTime);
      }
    },
    [lines.length, tappedStarts]
  );

  const tappedCount = useMemo(
    () => tappedStarts.filter((v) => typeof v === 'number').length,
    [tappedStarts]
  );

  const currentLine = lines[activeIdx] ?? '';
  const upcomingLine = activeIdx + 1 < lines.length ? lines[activeIdx + 1] : '';

  return (
    <>
      {/* Header */}
            <header className="px-4 sm:px-6 py-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold text-[var(--jx-text)] truncate">
                  Tap to sync
                </h2>
                <p className="text-[12px] text-[var(--jx-text-3)] tabular-nums">
                  Line {Math.min(activeIdx + 1, Math.max(1, lines.length))} of {lines.length} ·{' '}
                  {formatMusicTimestampDecimal(currentTime)} / {formatMusicTimestampDecimal(durationSec)}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  disabled={!audioReady}
                  onClick={() => void togglePlay()}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {playing ? <Pause className="w-4 h-4 text-[var(--jx-accent)]" /> : <Play className="w-4 h-4 text-[var(--jx-accent)]" />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={onClose}
                  aria-label="Close Tap to sync"
                  className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)]"
                >
                  <X className="w-5 h-5" />
                </motion.button>
              </div>
            </header>

            {audioError && (
              <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[12px] text-rose-400">
                {audioError}
              </div>
            )}

            {/* Main stage */}
            <div className="flex-1 min-h-0 flex flex-col justify-between max-w-2xl w-full mx-auto px-4 sm:px-6 py-4 gap-4 overflow-hidden">
              {/* Reaction offset control */}
              <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] shrink-0">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-[var(--jx-text)]">
                    Reaction offset
                  </p>
                  <p className="text-[11px] text-[var(--jx-text-3)]">
                    Shifts each tap earlier to match your reaction time
                  </p>
                </div>
                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setReactionOffset((v) => Math.max(0, Math.round((v - 0.05) * 100) / 100))
                    }
                    aria-label="Decrease reaction offset"
                    className="min-w-[36px] min-h-[36px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)]"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-14 text-center font-mono text-[13px] tabular-nums text-[var(--jx-accent)]">
                    -{reactionOffset.toFixed(2)}s
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setReactionOffset((v) => Math.min(0.6, Math.round((v + 0.05) * 100) / 100))
                    }
                    aria-label="Increase reaction offset"
                    className="min-w-[36px] min-h-[36px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Current + Next line spotlight */}
              <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 sm:p-6 space-y-4 text-center shrink-0">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--jx-accent)]">
                  Tap as this line begins
                </span>
                <p className="text-[19px] sm:text-[22px] font-semibold text-[var(--jx-text)] leading-snug break-words">
                  {currentLine || 'All lines timed'}
                </p>
                {upcomingLine && (
                  <div className="pt-2 border-t border-[var(--jx-border)]/70">
                    <p className="text-[11px] uppercase tracking-wider text-[var(--jx-text-3)] mb-1">
                      Up next
                    </p>
                    <p className="text-[14px] text-[var(--jx-text-2)] leading-snug line-clamp-2 break-words">
                      {upcomingLine}
                    </p>
                  </div>
                )}
              </div>

              {/* Scrollable line list for jumping / restarting from a line */}
              <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] divide-y divide-[var(--jx-border)]/70">
                {lines.map((line, idx) => {
                  const stamped = tappedStarts[idx];
                  const isCur = idx === activeIdx;
                  return (
                    <div
                      key={idx}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                        isCur ? 'bg-[var(--jx-accent)]/10' : ''
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="w-5 text-[11px] font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
                          {idx + 1}
                        </span>
                        <p
                          className={`text-[13px] truncate ${
                            isCur
                              ? 'font-semibold text-[var(--jx-text)]'
                              : typeof stamped === 'number'
                                ? 'text-[var(--jx-text-2)]'
                                : 'text-[var(--jx-text-3)]'
                          }`}
                        >
                          {line}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {typeof stamped === 'number' && (
                          <span className="text-[11px] font-mono tabular-nums text-[var(--jx-accent)]">
                            {formatMusicTimestampDecimal(Math.max(0, stamped - reactionOffset))}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRestartFromLine(idx)}
                          title={`Restart from line ${idx + 1}`}
                          className="min-h-[32px] px-2 rounded-lg text-[11px] font-medium text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>From here</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom Controls */}
              <div
                className="space-y-2.5 shrink-0"
                style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}
              >
                <div className="flex items-center gap-2">
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    disabled={activeIdx <= 0}
                    onClick={handleUndo}
                    className="min-h-[48px] px-4 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Undo2 className="w-4 h-4" />
                    <span>Undo last</span>
                  </motion.button>

                  {tappedCount > 0 && (
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      onClick={() => finishTapSync(tappedStarts)}
                      className="min-h-[48px] px-4 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 ml-auto"
                    >
                      <Check className="w-4 h-4 text-[var(--jx-accent)]" />
                      <span>Apply ({tappedCount}/{lines.length})</span>
                    </motion.button>
                  )}
                </div>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => void handleTapNextLine()}
                  className="w-full min-h-[60px] rounded-2xl jexra-gradient text-[16px] font-semibold shadow-lg flex items-center justify-center gap-2"
                >
                  <span>
                    {activeIdx >= lines.length - 1 ? 'Finish last line' : 'Next line'}
                  </span>
                </motion.button>
              </div>
            </div>
    </>
  );
}
