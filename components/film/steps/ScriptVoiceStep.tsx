'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, ClipboardPaste, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { alignScript } from '@/lib/film/audio/align';
import { analyzeVoice, inferAudioMime, type AnalyzeProgress } from '@/lib/film/audio/decode';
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
import { FilmActionBar, FilmActionBarSpacer } from '../FilmActionBar';
import { TimingReviewList } from './TimingReviewList';
import { VoiceCard } from './VoiceCard';

const noopSubscribe = () => () => {};
const getPasteSupportClient = () =>
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';
const getPasteSupportServer = () => false;

function sliceGraphemes(raw: string, maxChars: number): string {
  if (raw.length <= maxChars) return raw;
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let out = '';
    for (const part of seg.segment(raw)) {
      if (out.length + part.segment.length > maxChars) break;
      out += part.segment;
    }
    return out;
  }
  const points = Array.from(raw);
  let out = '';
  for (const ch of points) {
    if (out.length + ch.length > maxChars) break;
    out += ch;
  }
  return out;
}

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
  onSetTiming: (timing: TimingResult | undefined, nudged?: boolean) => void;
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
  const timeTextRef = useRef<HTMLSpanElement | null>(null);
  const rangeEndRef = useRef<number | null>(null);
  const durationRef = useRef<number>(draft.voiceAnalysis?.durationSec ?? 0);

  useEffect(() => {
    durationRef.current = draft.voiceAnalysis?.durationSec ?? 0;
  }, [draft.voiceAnalysis?.durationSec]);

  const canPaste = useSyncExternalStore(
    noopSubscribe,
    getPasteSupportClient,
    getPasteSupportServer
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmPasteReplace, setConfirmPasteReplace] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [capHit, setCapHit] = useState(false);
  const [debouncedScript, setDebouncedScript] = useState(draft.scriptText);
  const [progress, setProgress] = useState<AnalyzeProgress | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playbackAvailable, setPlaybackAvailable] = useState(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [resyncPromptOpen, setResyncPromptOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingSentenceId, setPlayingSentenceId] = useState<string | null>(null);

  // Debounce script stats & auto-alignment (250 ms)
  useEffect(() => {
    const t = setTimeout(() => setDebouncedScript(draft.scriptText), 250);
    return () => clearTimeout(t);
  }, [draft.scriptText]);

  // Border-aware, scroll-preserving textarea auto-grow (including ResizeObserver & fonts ready)
  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el || typeof window === 'undefined') return;
    const prevScrollY = window.scrollY;
    const prevScrollX = window.scrollX;
    const cs = window.getComputedStyle(el);
    const borderV =
      parseFloat(cs.borderTopWidth || '0') + parseFloat(cs.borderBottomWidth || '0');
    el.style.height = 'auto';
    const next = Math.min(340, Math.max(150, el.scrollHeight + borderV));
    el.style.height = `${next}px`;
    if (window.scrollY !== prevScrollY) {
      window.scrollTo(prevScrollX, prevScrollY);
    }
  }, []);

  useEffect(() => {
    resizeTextarea();
  }, [draft.scriptText, resizeTextarea]);

  useEffect(() => {
    const el = textareaRef.current;
    let active = true;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => resizeTextarea());
      ro.observe(el);
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (active) resizeTextarea();
      });
    }
    return () => {
      active = false;
      ro?.disconnect();
    };
  }, [resizeTextarea]);

  const detectedLang: Lang = useMemo(() => detectLanguage(debouncedScript), [debouncedScript]);
  const effectiveLang: Lang = draft.languageAuto ? detectedLang : draft.language;
  const stats = useMemo(() => scriptStats(debouncedScript), [debouncedScript]);

  // Keep draft.language synced when Auto is active
  useEffect(() => {
    if (draft.languageAuto && debouncedScript.trim().length > 0 && draft.language !== detectedLang) {
      onPatch({ language: detectedLang });
    }
  }, [draft.languageAuto, debouncedScript, draft.language, detectedLang, onPatch]);

  // Auto-align whenever script or voice analysis changes while honoring timingNudged
  const alignKeyRef = useRef<string>('');
  const dismissedResyncKeyRef = useRef<string>('');
  useEffect(() => {
    const text = debouncedScript.trim();
    const analysis = draft.voiceAnalysis;
    if (!analysis || text.length < FILM_LIMITS.minScriptChars) {
      alignKeyRef.current = '';
      if (draft.timing) onSetTiming(undefined, false);
      return;
    }
    const key = `${draft.voice?.assetKey ?? ''}|${effectiveLang}|${text}`;
    if (alignKeyRef.current === key) return;

    const splitNow = splitSentences(text, effectiveLang);
    const sameShape =
      Boolean(draft.timing && draft.timing.sentences.length > 0) &&
      splitNow.length === draft.timing!.sentences.length &&
      splitNow.every((s, idx) => s.text === draft.timing!.sentences[idx]?.text);

    // On resume or minor wording-neutral tweaks, preserve existing timing
    if (sameShape) {
      alignKeyRef.current = key;
      return;
    }

    // If the user manually nudged timing, ask before discarding their manual boundaries
    if (draft.timingNudged && draft.timing && draft.timing.sentences.length > 0) {
      if (dismissedResyncKeyRef.current !== key) {
        const t = setTimeout(() => setResyncPromptOpen(true), 0);
        return () => clearTimeout(t);
      }
      return;
    }

    alignKeyRef.current = key;
    const nextTiming = alignScript(splitNow, analysis, effectiveLang);
    onSetTiming(nextTiming, false);
  }, [
    debouncedScript,
    effectiveLang,
    draft.voice?.assetKey,
    draft.voiceAnalysis,
    draft.timing,
    draft.timingNudged,
    onSetTiming,
  ]);

  const handleConfirmResync = () => {
    setResyncPromptOpen(false);
    const text = draft.scriptText.trim();
    const analysis = draft.voiceAnalysis;
    if (!analysis || text.length < FILM_LIMITS.minScriptChars) return;
    const lang = draft.languageAuto ? detectLanguage(text) : draft.language;
    const key = `${draft.voice?.assetKey ?? ''}|${lang}|${text}`;
    alignKeyRef.current = key;
    dismissedResyncKeyRef.current = '';
    const nextTiming = alignScript(splitSentences(text, lang), analysis, lang);
    onSetTiming(nextTiming, false);
  };

  const handleKeepManualTiming = () => {
    setResyncPromptOpen(false);
    const text = draft.scriptText.trim();
    const lang = draft.languageAuto ? detectLanguage(text) : draft.language;
    const key = `${draft.voice?.assetKey ?? ''}|${lang}|${text}`;
    dismissedResyncKeyRef.current = key;
    alignKeyRef.current = key;
  };

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const updatePlayheadVisual = useCallback((timeSec: number) => {
    const dur = durationRef.current;
    const el = playheadRef.current;
    if (el && dur > 0) {
      const pct = Math.max(0, Math.min(100, (timeSec / dur) * 100));
      el.style.left = `${pct}%`;
      el.parentElement?.setAttribute('aria-valuenow', timeSec.toFixed(1));
    }
    if (timeTextRef.current && dur > 0) {
      timeTextRef.current.textContent = `${formatMmSs(timeSec)} / ${formatMmSs(dur)}`;
    }
  }, []);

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
    setPlaybackAvailable(false);
    updatePlayheadVisual(0);
  }, [stopPlayback, updatePlayheadVisual]);

  const bindAudioBlob = useCallback(
    (assetKey: string, blob: Blob) => {
      if (loadedAssetKeyRef.current === assetKey && objectUrlRef.current) {
        setPlaybackAvailable(true);
        setPlaybackError(null);
        return;
      }
      revokeAudioUrl();
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      loadedAssetKeyRef.current = assetKey;
      if (audioRef.current) {
        audioRef.current.src = url;
      }
      setPlaybackAvailable(true);
      setPlaybackError(null);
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
    if (loadedAssetKeyRef.current === assetKey && objectUrlRef.current) return;
    let active = true;
    (async () => {
      try {
        const rec = await getAsset(assetKey);
        if (!active) return;
        if (rec?.blob) {
          bindAudioBlob(assetKey, rec.blob);
        } else {
          setPlaybackAvailable(false);
          setPlaybackError(
            'Saved voice audio is missing from this browser. Timing still works, or replace the file to listen.'
          );
        }
      } catch {
        if (!active) return;
        setPlaybackAvailable(false);
        setPlaybackError('Could not load saved audio from browser storage.');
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
        setIsPlaying(false);
        setPlayingSentenceId(null);
        rangeEndRef.current = null;
        return;
      }
      updatePlayheadVisual(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopRaf, updatePlayheadVisual]);

  const handleTogglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !objectUrlRef.current || !playbackAvailable) return;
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
        setPlaybackError("Couldn't start playback on this browser.");
      });
  }, [draft.voiceAnalysis, playbackAvailable, startRaf, stopPlayback]);

  const handleSeek = useCallback(
    (sec: number) => {
      const audio = audioRef.current;
      if (!audio || !draft.voiceAnalysis) return;
      const clamped = Math.max(0, Math.min(draft.voiceAnalysis.durationSec, sec));
      audio.currentTime = clamped;
      updatePlayheadVisual(clamped);
      rangeEndRef.current = null;
      setPlayingSentenceId(null);
    },
    [draft.voiceAnalysis, updatePlayheadVisual]
  );

  const handlePlaySentence = useCallback(
    (s: SentenceTime) => {
      const audio = audioRef.current;
      if (!audio || !objectUrlRef.current || !playbackAvailable) return;
      stopRaf();
      audio.currentTime = Math.max(0, s.start);
      updatePlayheadVisual(s.start);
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
          setPlaybackError("Couldn't play this audio segment.");
        });
    },
    [playbackAvailable, startRaf, stopRaf, updatePlayheadVisual]
  );

  const handleScriptChange = (raw: string) => {
    setConfirmClear(false);
    setConfirmPasteReplace(false);
    setPasteNotice(null);
    if (raw.length > FILM_LIMITS.maxScriptChars) {
      setCapHit(true);
      onPatch({ scriptText: sliceGraphemes(raw, FILM_LIMITS.maxScriptChars) });
    } else {
      setCapHit(false);
      onPatch({ scriptText: raw });
    }
  };

  const handlePaste = async () => {
    setPasteNotice(null);
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        setPasteNotice('Clipboard is empty.');
        return;
      }
      const el = textareaRef.current;
      const cur = draft.scriptText;
      const start = el ? el.selectionStart : cur.length;
      const end = el ? el.selectionEnd : cur.length;
      const replacedCount = end - start;

      if (replacedCount > 80 && !confirmPasteReplace) {
        setConfirmPasteReplace(true);
        return;
      }
      setConfirmPasteReplace(false);

      const nextRaw = `${cur.slice(0, start)}${clip}${cur.slice(end)}`;
      handleScriptChange(nextRaw);

      if (el) {
        const nextCursor = Math.min(FILM_LIMITS.maxScriptChars, start + clip.length);
        requestAnimationFrame(() => {
          el.focus();
          try {
            el.setSelectionRange(nextCursor, nextCursor);
          } catch {
            // ignore on unsupported inputs
          }
        });
      }
    } catch {
      setPasteNotice('Clipboard blocked — tap in the box and paste directly.');
    }
  };

  const handleClear = () => {
    setConfirmPasteReplace(false);
    setPasteNotice(null);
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
      setPlaybackError(null);
      setStorageNotice(null);
      setResyncPromptOpen(false);
      setProgress({ phase: 'decoding', percent: 10, label: 'Decoding audio…' });
      onSetBusy(true);

      const newKey = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const mime = inferAudioMime(file.name, file.type);

      try {
        const { info, analysis } = await analyzeVoice(file, {
          assetKey: newKey,
          fileName: file.name,
          signal: ctrl.signal,
          onProgress: (p) => setProgress(p),
        });
        if (ctrl.signal.aborted) return;

        try {
          await putAsset(newKey, file, mime);
        } catch {
          if (!ctrl.signal.aborted) {
            setStorageNotice(
              "Couldn't save this voice file for reload (browser storage full). You can still continue."
            );
          }
        }

        if (ctrl.signal.aborted) {
          try {
            await deleteAsset(newKey);
          } catch {
            // ignore orphan cleanup error
          }
          return;
        }

        // Bind in-memory blob immediately so playback works even if IDB put failed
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
    [bindAudioBlob, draft.language, draft.languageAuto, draft.scriptText, onSetBusy, onSetVoice, stopPlayback]
  );

  const handleCancelAnalyze = () => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    onSetBusy(false);
    setProgress(null);
  };

  const handleRemoveVoice = () => {
    revokeAudioUrl();
    setVoiceError(null);
    setPlaybackError(null);
    setStorageNotice(null);
    setResyncPromptOpen(false);
    alignKeyRef.current = '';
    onSetVoice(undefined, undefined, undefined);
  };

  const handleNudgeStart = useCallback(
    (index: number, deltaSec: number) => {
      if (!draft.timing || !draft.voiceAnalysis) return;
      const cur = draft.timing.sentences[index];
      if (!cur) return;
      const next = moveBoundary(draft.timing, draft.voiceAnalysis, index, cur.start + deltaSec);
      onSetTiming(next, true);
    },
    [draft.timing, draft.voiceAnalysis, onSetTiming]
  );

  const handleSnapStart = useCallback(
    (index: number) => {
      if (!draft.timing || !draft.voiceAnalysis) return;
      const next = snapBoundaryToNearestPause(draft.timing, draft.voiceAnalysis, index);
      onSetTiming(next, true);
    },
    [draft.timing, draft.voiceAnalysis, onSetTiming]
  );

  const trimmedLen = draft.scriptText.trim().length;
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
    trimmedLen >= FILM_LIMITS.minScriptChars &&
    Boolean(draft.voice && draft.voiceAnalysis);

  const disabledReason = useMemo(() => {
    if (busy || canContinue) return null;
    if (trimmedLen < FILM_LIMITS.minScriptChars && (!draft.voice || !draft.voiceAnalysis)) {
      return `Write at least ${FILM_LIMITS.minScriptChars} characters and add a 5–60 s voice file.`;
    }
    if (trimmedLen < FILM_LIMITS.minScriptChars) {
      return `Script needs at least ${FILM_LIMITS.minScriptChars} characters.`;
    }
    return 'Add a 5–60 s voice file to continue.';
  }, [busy, canContinue, trimmedLen, draft.voice, draft.voiceAnalysis]);

  const autoLabel =
    trimmedLen > 0 ? `Auto · ${detectedLang === 'bn' ? 'বাংলা' : 'English'}` : 'Auto';

  return (
    <div className="space-y-4">
      <audio
        ref={audioRef}
        preload="metadata"
        onEnded={() => {
          stopPlayback();
          if (draft.voiceAnalysis) {
            updatePlayheadVisual(draft.voiceAnalysis.durationSec);
          }
        }}
        onError={() => {
          stopPlayback();
          setPlaybackAvailable(false);
          setPlaybackError("Couldn't play this audio file on this browser.");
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
                className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  confirmPasteReplace
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]'
                }`}
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                {confirmPasteReplace ? 'Confirm replace' : 'Paste'}
              </button>
            )}
            {draft.scriptText.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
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
          maxLength={FILM_LIMITS.maxScriptChars}
          value={draft.scriptText}
          onChange={(e) => handleScriptChange(e.target.value)}
          placeholder={
            'একদিন সকালে রফিক বাজারে গেল। সেখানে তার পুরনো বন্ধুর সাথে দেখা হলো।\nOr write in English…'
          }
          className="w-full min-h-[150px] max-h-[340px] resize-none overflow-y-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-2)] leading-[1.65] break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          style={{ fontFamily: "var(--font-sans), 'Noto Sans Bengali', sans-serif" }}
        />

        {pasteNotice && (
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">{pasteNotice}</p>
        )}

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
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--jx-text-2)] tabular-nums">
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
            className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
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
            className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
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
            className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              !draft.languageAuto && draft.language === 'en'
                ? 'bg-[var(--jx-text)] text-[var(--jx-surface)] border-transparent'
                : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)] hover:text-[var(--jx-text)]'
            }`}
          >
            English
          </button>
        </div>
      </section>

      {storageNotice && (
        <p
          role="status"
          className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 leading-[1.5]"
        >
          {storageNotice}
        </p>
      )}

      {/* Voice Card */}
      <VoiceCard
        voice={draft.voice}
        analysis={draft.voiceAnalysis}
        sentences={draft.timing?.sentences}
        analyzing={busy}
        progress={progress}
        voiceError={voiceError}
        playbackError={playbackError}
        playbackAvailable={playbackAvailable}
        isPlaying={isPlaying}
        timeTextRef={timeTextRef}
        playheadRef={playheadRef}
        onPickFile={handlePickFile}
        onCancelAnalyze={handleCancelAnalyze}
        onTogglePlay={handleTogglePlay}
        onSeek={handleSeek}
        onRemove={handleRemoveVoice}
      />

      {/* Re-sync prompt when manual timing existed before text/voice edits */}
      {resyncPromptOpen && draft.timingNudged && (
        <div
          role="status"
          className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-2.5"
        >
          <p className="text-xs font-medium text-amber-900 dark:text-amber-200 leading-[1.5]">
            Re-sync timing? Your manual timing adjustments will be lost if you re-sync to the edited script.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleKeepManualTiming}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Keep manual
            </button>
            <button
              type="button"
              onClick={handleConfirmResync}
              className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Re-sync timing
            </button>
          </div>
        </div>
      )}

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
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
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
            playbackAvailable={playbackAvailable}
            onPlaySentence={handlePlaySentence}
            onStopPlayback={stopPlayback}
            onNudgeStart={handleNudgeStart}
            onSnapStart={handleSnapStart}
          />
        </section>
      )}

      <FilmActionBarSpacer />

      {/* Unified bottom action bar */}
      <FilmActionBar disabledReason={disabledReason}>
        <div className="w-full flex flex-col items-center gap-1">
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
            className="min-h-[44px] px-3 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
          >
            Save draft &amp; exit
          </button>
        </div>
      </FilmActionBar>
    </div>
  );
}
