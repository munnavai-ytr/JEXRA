'use client';

import React, { useRef, useState } from 'react';
import { AlertCircle, Pause, Play, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import type { AnalyzeProgress } from '@/lib/film/audio/decode';
import { formatMmSs, type SentenceTime, type VoiceAnalysis, type VoiceInfo } from '@/lib/film/types';
import { WaveformCanvas } from './WaveformCanvas';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VoiceCard({
  voice,
  analysis,
  sentences,
  analyzing,
  progress,
  voiceError,
  isPlaying,
  currentSec,
  playheadRef,
  onPickFile,
  onCancelAnalyze,
  onTogglePlay,
  onSeek,
  onRemove,
}: {
  voice?: VoiceInfo;
  analysis?: VoiceAnalysis;
  sentences?: SentenceTime[];
  analyzing: boolean;
  progress: AnalyzeProgress | null;
  voiceError: string | null;
  isPlaying: boolean;
  currentSec: number;
  playheadRef: React.RefObject<HTMLDivElement | null>;
  onPickFile: (file: File) => void;
  onCancelAnalyze: () => void;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onRemove: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const openPicker = () => {
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.click();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onPickFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onPickFile(file);
  };

  return (
    <section
      aria-labelledby="film-voice-label"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className={`rounded-[20px] bg-[var(--jx-surface)] border p-4 sm:p-5 space-y-3.5 transition-colors ${
        dragOver ? 'border-[var(--jx-accent)]' : 'border-[var(--jx-border)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="film-voice-label" className="text-sm font-display font-semibold text-[var(--jx-text)]">
          Voice
        </h2>
        {voice && analysis && !analyzing && (
          <span className="text-xs text-[var(--jx-text-3)] tabular-nums">
            {formatMmSs(currentSec)} / {formatMmSs(voice.durationSec)}
          </span>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.wav,.ogg,.aac"
        onChange={handleFileChange}
        className="sr-only"
        aria-label="Choose voice audio file"
      />

      {/* Inline error card */}
      {voiceError && !analyzing && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3.5 space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-500 mt-0.5 shrink-0" />
            <p className="text-sm text-rose-700 dark:text-rose-300 leading-[1.5] break-words">
              {voiceError}
            </p>
          </div>
          <button
            type="button"
            onClick={openPicker}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-rose-500/30 text-sm font-semibold text-[var(--jx-text)] hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Choose another file
          </button>
        </div>
      )}

      {/* Decoding / analyzing progress state */}
      {analyzing && (
        <div aria-live="polite" className="space-y-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-[var(--jx-text)]">
              Reading your voice…
            </p>
            <span className="text-xs text-[var(--jx-text-3)] tabular-nums">
              {progress?.percent ?? 0}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
            <div
              className="h-full bg-[var(--jx-accent)] origin-left transition-transform duration-150 ease-out"
              style={{ transform: `scaleX(${Math.max(0.06, (progress?.percent ?? 6) / 100)})` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--jx-text-2)]">
              {progress?.label ?? 'Decoding audio…'}
            </span>
            <button
              type="button"
              onClick={onCancelAnalyze}
              className="min-h-[40px] px-3 rounded-lg text-xs font-semibold text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Loaded voice card */}
      {!analyzing && voice && analysis && (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause voice preview' : 'Play voice preview'}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[var(--jx-accent)] text-[var(--jx-on-accent)] flex items-center justify-center shrink-0 active:scale-[0.96] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--jx-surface)]"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--jx-text)] truncate">
                {voice.fileName}
              </p>
              <p className="text-xs text-[var(--jx-text-3)] tabular-nums">
                {formatMmSs(voice.durationSec)} · {formatBytes(voice.sizeBytes)} ·{' '}
                {analysis.pauses.length} {analysis.pauses.length === 1 ? 'pause' : 'pauses'}
              </p>
            </div>
          </div>

          <WaveformCanvas
            analysis={analysis}
            sentences={sentences}
            playheadRef={playheadRef}
            onSeek={onSeek}
          />

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={openPicker}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Replace
            </button>
            <button
              type="button"
              onClick={onRemove}
              className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5 hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          </div>
        </div>
      )}

      {/* Empty state upload button */}
      {!analyzing && (!voice || !analysis) && !voiceError && (
        <button
          type="button"
          onClick={openPicker}
          className="w-full min-h-[120px] px-4 py-6 rounded-2xl border border-dashed border-[var(--jx-border)] bg-[var(--jx-surface-2)]/70 flex flex-col items-center justify-center gap-2 text-center hover:border-[var(--jx-accent)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <UploadCloud className="w-6 h-6 text-[var(--jx-accent)]" />
          <span className="text-sm font-semibold text-[var(--jx-text)]">Add your voice</span>
          <span className="text-xs text-[var(--jx-text-3)] leading-[1.45]">
            MP3, M4A, WAV · 5–60 seconds · stays on your phone
          </span>
        </button>
      )}
    </section>
  );
}
