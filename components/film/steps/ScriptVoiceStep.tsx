'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, ClipboardPaste, Loader2, Trash2 } from 'lucide-react';
import { alignScript } from '@/lib/film/audio/align';
import { analyzeVoice, type AnalyzeProgress } from '@/lib/film/audio/decode';
import { moveBoundary, snapBoundaryToNearestPause } from '@/lib/film/audio/nudge';
import { deleteAsset, getAsset, putAsset } from '@/lib/film/store';
import { detectLanguage } from '@/lib/film/text/lang';
import { splitSentences } from '@/lib/film/text/sentences';
import { scriptStats } from '@/lib/film/text/stats';
import {
  FILM_LIMITS,
  VoiceError,
  formatMmSs,
  type FilmDraft,
  type Lang,
  type SentenceTime,
  type TimingResult,
  type VoiceAnalysis,
  type VoiceInfo,
} from '@/lib/film/types';
import { TimingReviewList } from './TimingReviewList';
import { VoiceCard } from './VoiceCard';

const noopSubscribe = () => () => {};
const getPasteSupportClient = () =>
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';
const getPasteSupportServer = () => false;

const QUALITY_BADGE = {
  good: {
    label: 'Timing: Good',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  fair: {
    label: 'Timing: Fair',
    cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  },
  rough: {
    label: 'Timing: Rough',
    cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
} as const;

export function ScriptVoiceStep({
  draft,
  busy,
  onPatch,
  onSetVoice,
  onSetTiming,
  onSetBusy,
  onContinue,
  onSaveExit,
}: {
  draft: FilmDraft;
  busy: boolean;
  onPatch: (patch: Partial<FilmDraft>) => void;
  onSetVoice: (
    voice: VoiceInfo | undefined,
    voiceAnalysis: VoiceAnalysis | undefined,
    timing: TimingResult | undefined
  ) => void;
  onSetTiming: (timing: TimingResult | undefined) => void;
  onSetBusy: (busy: boolean) => void;
  onContinue: () => void;
  onSaveExit: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedAssetKeyRef = useRef<string | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const rangeEndRef = useRef<number | null>(null);

  const canPaste = useSyncExternalStore(
    noopSubscribe,
    getPasteSupportClient,
    getPasteSupportServer
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const [capHit, setCapHit] = useState(false);
  const [debouncedScript, setDebouncedScript] = useState(draft.scriptText);
  const [progress, setProgress] = useState<AnalyzeProgress | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [playingSentenceId, setPlayingSentenceId] = useState<string | null>(null);

  // Debounce script stats & auto-alignment (250 ms)
  useEffect(() => {
    const t = setTimeout(() => setDebouncedScript(draft.scriptText), 250);
    return () => clearTimeout(t);
  }, [draft.scriptText]);

  // Auto-grow textarea between 6 rows and ~14 rows
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(340, Math.max(150, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [draft.scriptText]);

  const detectedLang: Lang = useMemo(() => detectLanguage(debouncedScript), [debouncedScript]);
  const effectiveLang: Lang = draft.languageAuto ? detectedLang : draft.language;
  const stats = useMemo(() => scriptStats(debouncedScript), [debouncedScript]);

  // Keep draft.language synced when Auto is active
  useEffect(() => {
    if (draft.languageAuto && debouncedScript.trim().length > 0 && draft.language !== detectedLang) {
      onPatch({ language: detectedLang });
    }
  }, [draft.languageAuto, debouncedScript, draft.language, detectedLang, onPatch]);

  // Auto-align whenever script or voice analysis changes (skip if user already has matching timing on resume)
  const alignKeyRef = useRef<string>('');
  useEffect(() => {
    const text = debouncedScript.trim();
    const analysis = draft.voiceAnalysis;
    if (!analysis || text.length < FILM_LIMITS.minScriptChars) {
      alignKeyRef.current = '';
      if (draft.timing) onSetTiming(undefined);
      return;
    }
    const key = `${draft.voice?.assetKey ?? ''}|${effectiveLang}|${text}`;
    if (alignKeyRef.current === key) return;
    // On draft resume, keep already-adjusted user timing if sentences match text
    if (
      alignKeyRef.current === '' &&
      draft.timing &&
      draft.timing.sentences.length > 0 &&
      draft.timing.sentences.map((s) => s.text).join(' ').length > 0
    ) {
      const splitNow = splitSentences(text, effectiveLang);
      const sameShape =
        splitNow.length === draft.timing.sentences.length &&
        splitNow.every((s, idx) => s.text === draft.timing?.sentences[idx]?.text);
      if (sameShape) {
        alignKeyRef.current = key;
        return;
      }
    }
    alignKeyRef.current = key;
    const sentences = splitSentences(text, effectiveLang);
    const nextTiming = alignScript(sentences, analysis, effectiveLang);
    onSetTiming(nextTiming);
  }, [debouncedScript, effectiveLang, draft.voice?.assetKey, draft.voiceAnalysis, draft.timing, onSetTiming]);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const updatePlayheadVisual = useCallback(
    (timeSec: number) => {
      const el = playheadRef.current;
      const dur = draft.voiceAnalysis?.durationSec ?? 0;
      if (!el || dur <= 0) return;
      const parent = el.parentElement;
      if (!parent) return;
      const x = Math.max(0, Math.min(parent.clientWidth - 2, (timeSec / dur) * parent.clientWidth));
      el.style.transform = `translateX(${x}px)`;
    },
    [draft.voiceAnalysis?.durationSec]
  );

  const stopPlayback = useCallback(() => {
    stopRaf();
    rangeEndRef.current = null;
    setPlayingSentenceId(null);
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
    setIsPlaying(false);
  }, [stopRaf]);

  const revokeAudioUrl = useCallback(() => {
    stopPlayback();
    if (audioRef.current) {
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    loadedAssetKeyRef.current = null;
    setCurrentSec(0);
    updatePlayheadVisual(0);
  }, [stopPlayback, updatePlayheadVisual]);

  const bindAudioBlob = useCallback(
    (assetKey: string, blob: Blob) => {
      if (loadedAssetKeyRef.current === assetKey && objectUrlRef.current) return;
      revokeAudioUrl();
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      loadedAssetKeyRef.current = assetKey;
      if (audioRef.current) {
        audioRef.current.src = url;
      }
    },
    [revokeAudioUrl]
  );

  // Restore audio blob from IndexedDB when resuming a draft
  useEffect(() => {
    const assetKey = draft.voice?.assetKey;
    if (!assetKey) {
      if (objectUrlRef.current) revokeAudioUrl();
      return;
    }
    if (loadedAssetKeyRef.current === assetKey) return;
    let active = true;
    (async () => {
      try {
        const rec = await getAsset(assetKey);
        if (active && rec?.blob) {
          bindAudioBlob(assetKey, rec.blob);
        }
      } catch {
        // leave silently
      }
    })();
    return () => {
      active = false;
    };
  }, [draft.voice?.assetKey, bindAudioBlob, revokeAudioUrl]);

  // Pause on tab hidden; clean up timers, abort controllers, and object URLs on unmount
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') stopPlayback();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      analyzeAbortRef.current?.abort();
      stopRaf();
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [stopPlayback, stopRaf]);

  const startRaf = useCallback(() => {
    stopRaf();
    const tick = () => {
      const audio = audioRef.current;
      if (!audio || audio.paused) {
        setIsPlaying(false);
        setPlayingSentenceId(null);
        rangeEndRef.current = null;
        return;
      }
      const t = audio.currentTime;
      const limit = rangeEndRef.current;
      if (limit !== null && t >= limit) {
        audio.pause();
        audio.currentTime = limit;
        updatePlayheadVisual(limit);
        setCurrentSec(limit);
        setIsPlaying(false);
        setPlayingSentenceId(null);
        rangeEndRef.current = null;
        return;
      }
      updatePlayheadVisual(t);
      setCurrentSec(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopRaf, updatePlayheadVisual]);

  const handleTogglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !objectUrlRef.current) return;
    if (!audio.paused) {
      stopPlayback();
      return;
    }
    rangeEndRef.current = null;
    setPlayingSentenceId(null);
    if (draft.voiceAnalysis && audio.currentTime >= draft.voiceAnalysis.durationSec - 0.05) {
      audio.currentTime = 0;
    }
    void audio
      .play()
      .then(() => {
        setIsPlaying(true);
        startRaf();
      })
      .catch(() => {
        setIsPlaying(false);
      });
  }, [draft.voiceAnalysis, startRaf, stopPlayback]);

  const handleSeek = useCallback(
    (sec: number) => {
      const audio = audioRef.current;
      if (!audio || !draft.voiceAnalysis) return;
      const clamped = Math.max(0, Math.min(draft.voiceAnalysis.durationSec, sec));
      audio.currentTime = clamped;
      setCurrentSec(clamped);
      updatePlayheadVisual(clamped);
      rangeEndRef.current = null;
      setPlayingSentenceId(null);
    },
    [draft.voiceAnalysis, updatePlayheadVisual]
  );

  const handlePlaySentence = useCallback(
    (s: SentenceTime) => {
      const audio = audioRef.current;
      if (!audio || !objectUrlRef.current) return;
      stopRaf();
      audio.currentTime = Math.max(0, s.start);
      updatePlayheadVisual(s.start);
      setCurrentSec(s.start);
      rangeEndRef.current = s.end;
      setPlayingSentenceId(s.id);
      void audio
        .play()
        .then(() => {
          setIsPlaying(true);
          startRaf();
        })
        .catch(() => {
          setIsPlaying(false);
          setPlayingSentenceId(null);
          rangeEndRef.current = null;
        });
    },
    [startRaf, stopRaf, updatePlayheadVisual]
  );

  const handleScriptChange = (raw: string) => {
    setConfirmClear(false);
    if (raw.length > FILM_LIMITS.maxScriptChars) {
      setCapHit(true);
      onPatch({ scriptText: raw.slice(0, FILM_LIMITS.maxScriptChars) });
    } else {
      setCapHit(false);
      onPatch({ scriptText: raw });
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      handleScriptChange(text.trim());
    } catch {
      // ignore permission denial
    }
  };

  const handleClear = () => {
    if (draft.scriptText.length > 80 && !confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setCapHit(false);
    onPatch({ scriptText: '' });
  };

  const handlePickFile = useCallback(
    async (file: File) => {
      analyzeAbortRef.current?.abort();
      const ctrl = new AbortController();
      analyzeAbortRef.current = ctrl;
      stopPlayback();
      setVoiceError(null);
      setProgress({ phase: 'decoding', percent: 10, label: 'Decoding audio…' });
      onSetBusy(true);

      const newKey = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const prevKey = draft.voice?.assetKey;

      try {
        const { info, analysis } = await analyzeVoice(file, {
          assetKey: newKey,
          fileName: file.name,
          signal: ctrl.signal,
          onProgress: (p) => setProgress(p),
        });
        if (ctrl.signal.aborted) return;

        await putAsset(newKey, file, file.type || 'audio/mpeg');
        if (prevKey && prevKey !== newKey) {
          try {
            await deleteAsset(prevKey);
          } catch {
            // ignore
          }
        }
        bindAudioBlob(newKey, file);

        const text = draft.scriptText.trim();
        const lang = draft.languageAuto ? detectLanguage(text) : draft.language;
        const timing =
          text.length >= FILM_LIMITS.minScriptChars
            ? alignScript(splitSentences(text, lang), analysis, lang)
            : undefined;
        alignKeyRef.current =
          timing && text.length >= FILM_LIMITS.minScriptChars
            ? `${newKey}|${lang}|${text}`
            : '';

        onSetVoice(info, analysis, timing);
      } catch (err) {
        if (err instanceof VoiceError) {
          if (err.kind !== 'aborted') {
            setVoiceError(err.message);
          }
        } else {
          setVoiceError("We couldn't read this file.");
        }
      } finally {
        if (analyzeAbortRef.current === ctrl) {
          analyzeAbortRef.current = null;
          onSetBusy(false);
          setProgress(null);
        }
      }
    },
    [bindAudioBlob, draft.language, draft.languageAuto, draft.scriptText, draft.voice?.assetKey, onSetBusy, onSetVoice, stopPlayback]
  );

  const handleCancelAnalyze = () => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    onSetBusy(false);
    setProgress(null);
  };

  const handleRemoveVoice = async () => {
    const oldKey = draft.voice?.assetKey;
    revokeAudioUrl();
    setVoiceError(null);
    alignKeyRef.current = '';
    onSetVoice(undefined, undefined, undefined);
    if (oldKey) {
      try {
        await deleteAsset(oldKey);
      } catch {
        // ignore
      }
    }
  };

  const handleNudgeStart = (index: number, deltaSec: number) => {
    if (!draft.timing || !draft.voiceAnalysis) return;
    const cur = draft.timing.sentences[index];
    if (!cur) return;
    const next = moveBoundary(draft.timing, draft.voiceAnalysis, index, cur.start + deltaSec);
    onSetTiming(next);
  };

  const handleSnapStart = (index: number) => {
    if (!draft.timing || !draft.voiceAnalysis) return;
    const next = snapBoundaryToNearestPause(draft.timing, draft.voiceAnalysis, index);
    onSetTiming(next);
  };

  const charCount = draft.scriptText.length;
  const charRatio = charCount / FILM_LIMITS.maxScriptChars;
  const nearCap = charRatio >= 0.9;
  const showSync =
    debouncedScript.trim().length >= FILM_LIMITS.minScriptChars &&
    Boolean(draft.voice && draft.voiceAnalysis && draft.timing);
  const mismatch =
    showSync &&
    stats.expectedSec > 0 &&
    draft.voice &&
    Math.abs(draft.voice.durationSec - stats.expectedSec) / stats.expectedSec >
      FILM_LIMITS.mismatchWarnRatio;
  const canContinue =
    !busy &&
    draft.scriptText.trim().length >= FILM_LIMITS.minScriptChars &&
    Boolean(draft.voice && draft.voiceAnalysis);

  const autoLabel =
    draft.scriptText.trim().length > 0
      ? `Auto · ${detectedLang === 'bn' ? 'বাংলা' : 'English'}`
      : 'Auto';

  return (
    <div className="space-y-4 pb-36">
      <audio
        ref={audioRef}
        preload="metadata"
        onEnded={() => {
          stopPlayback();
          if (draft.voiceAnalysis) {
            setCurrentSec(draft.voiceAnalysis.durationSec);
            updatePlayheadVisual(draft.voiceAnalysis.durationSec);
          }
        }}
        className="hidden"
      />

      {/* Header */}
      <div className="space-y-1 pt-1">
        <h1 className="text-xl font-display font-semibold text-[var(--jx-text)] leading-tight">
          Script &amp; Voice
        </h1>
        <p className="text-sm text-[var(--jx-text-2)] leading-[1.55]">
          Paste your script and add your voice. JEXRA turns them into a video.
        </p>
      </div>

      {/* Script Card */}
      <section
        aria-labelledby="film-script-label"
        className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <label
            id="film-script-label"
            htmlFor="film-script-input"
            className="text-sm font-display font-semibold text-[var(--jx-text)]"
          >
            Script
          </label>
          <div className="flex items-center gap-1">
            {canPaste && (
              <button
                type="button"
                onClick={handlePaste}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Paste
              </button>
            )}
            {draft.scriptText.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  confirmClear
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 font-semibold'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {confirmClear ? 'Confirm clear' : 'Clear'}
              </button>
            )}
          </div>
        </div>

        <textarea
          ref={textareaRef}
          id="film-script-input"
          rows={6}
          value={draft.scriptText}
          onChange={(e) => handleScriptChange(e.target.value)}
          placeholder={
            'একদিন সকালে রফিক বাজারে গেল। সেখানে তার পুরনো বন্ধুর সাথে দেখা হলো।\nOr write in English…'
          }
          className="w-full min-h-[150px] max-h-[340px] resize-none overflow-y-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.6] break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          style={{ fontFamily: "var(--font-sans), 'Noto Sans Bengali', sans-serif" }}
        />

        {/* Character limit meter */}
        <div className="space-y-1.5">
          <div className="h-1 w-full rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
            <div
              className={`h-full origin-left transition-transform duration-150 ${
                nearCap ? 'bg-amber-500' : 'bg-[var(--jx-accent)]'
              }`}
              style={{ transform: `scaleX(${Math.min(1, charRatio)})` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--jx-text-3)] tabular-nums">
            <span>
              {stats.words} {stats.words === 1 ? 'word' : 'words'} · {stats.sentences}{' '}
              {stats.sentences === 1 ? 'sentence' : 'sentences'}
            </span>
            <span className={nearCap ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>
              {charCount} / {FILM_LIMITS.maxScriptChars}
            </span>
          </div>
          {capHit && (
            <p className="text-xs text-amber-700 dark:text-amber-300 leading-[1.45]">
              First version supports up to 1,200 characters (about 60 seconds of voice).
            </p>
          )}
        </div>

        {/* Language selector chips */}
        <div
          role="group"
          aria-label="Script language"
          className="flex flex-wrap items-center gap-1.5 pt-0.5"
        >
          <button
            type="button"
            aria-pressed={draft.languageAuto}
            onClick={() => onPatch({ languageAuto: true, language: detectedLang })}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              draft.languageAuto
                ? 'bg-[var(--jx-text)] text-[var(--jx-surface)] border-transparent'
                : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)] hover:text-[var(--jx-text)]'
            }`}
          >
            {autoLabel}
          </button>
          <button
            type="button"
            aria-pressed={!draft.languageAuto && draft.language === 'bn'}
            onClick={() => onPatch({ languageAuto: false, language: 'bn' })}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              !draft.languageAuto && draft.language === 'bn'
                ? 'bg-[var(--jx-text)] text-[var(--jx-surface)] border-transparent'
                : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)] hover:text-[var(--jx-text)]'
            }`}
          >
            বাংলা
          </button>
          <button
            type="button"
            aria-pressed={!draft.languageAuto && draft.language === 'en'}
            onClick={() => onPatch({ languageAuto: false, language: 'en' })}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              !draft.languageAuto && draft.language === 'en'
                ? 'bg-[var(--jx-text)] text-[var(--jx-surface)] border-transparent'
                : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)] hover:text-[var(--jx-text)]'
            }`}
          >
            English
          </button>
        </div>
      </section>

      {/* Voice Card */}
      <VoiceCard
        voice={draft.voice}
        analysis={draft.voiceAnalysis}
        sentences={draft.timing?.sentences}
        analyzing={busy}
        progress={progress}
        voiceError={voiceError}
        isPlaying={isPlaying}
        currentSec={currentSec}
        playheadRef={playheadRef}
        onPickFile={handlePickFile}
        onCancelAnalyze={handleCancelAnalyze}
        onTogglePlay={handleTogglePlay}
        onSeek={handleSeek}
        onRemove={handleRemoveVoice}
      />

      {/* Sync / Timing Card */}
      {showSync && draft.timing && draft.voice && (
        <section
          aria-labelledby="film-sync-label"
          className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="film-sync-label"
              className="text-sm font-display font-semibold text-[var(--jx-text)]"
            >
              Voice Sync
            </h2>
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${
                QUALITY_BADGE[draft.timing.quality].cls
              }`}
            >
              {QUALITY_BADGE[draft.timing.quality].label}
            </span>
          </div>

          <p className="text-sm text-[var(--jx-text-2)] leading-[1.55]">
            {draft.timing.qualityNote}
          </p>

          {draft.timing.quality === 'rough' && (
            <p className="text-xs text-[var(--jx-text-3)] leading-[1.5]">
              Tip: leave a short pause between sentences when recording for the best match.
            </p>
          )}

          {mismatch && (
            <div
              role="status"
              className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
              <p className="text-xs text-amber-800 dark:text-amber-300 leading-[1.5] tabular-nums">
                Your script and voice may not match (script ≈ {formatMmSs(stats.expectedSec)},
                voice {formatMmSs(draft.voice.durationSec)}). Continue anyway or check the files.
              </p>
            </div>
          )}

          <TimingReviewList
            sentences={draft.timing.sentences}
            playingSentenceId={playingSentenceId}
            onPlaySentence={handlePlaySentence}
            onStopPlayback={stopPlayback}
            onNudgeStart={handleNudgeStart}
            onSnapStart={handleSnapStart}
          />
        </section>
      )}

      {/* Sticky bottom action bar */}
      <div
        className="fixed bottom-0 left-0 right-0 z-30 bg-[var(--jx-page)]/95 backdrop-blur-md border-t border-[var(--jx-border)] px-4 pt-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <div className="max-w-xl mx-auto flex flex-col items-center gap-1.5">
          <button
            type="button"
            disabled={!canContinue}
            onClick={onContinue}
            className="w-full min-h-[48px] px-5 rounded-xl jexra-gradient text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.99] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--jx-page)]"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Reading your voice…
              </>
            ) : (
              <>
                <span>Continue</span>
                <span className="text-xs font-normal opacity-80">· Next: Characters</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onSaveExit}
            className="min-h-[36px] px-3 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
          >
            Save draft &amp; exit
          </button>
        </div>
      </div>
    </div>
  );
}
