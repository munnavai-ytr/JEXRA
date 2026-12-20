'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Loader2,
  Plus,
  Share2,
} from 'lucide-react';
import { buildSafeExportFileName } from '@/lib/film/export';
import type { Lang } from '@/lib/film/types';
import { FilmActionBar, FilmActionBarSpacer } from '../FilmActionBar';

export interface FilmDoneStepProps {
  videoBlob: Blob | null;
  loadingVideo: boolean;
  savedToList: boolean;
  saveWarning?: string | null;
  hasAudio?: boolean;
  audioCodec?: 'aac' | 'opus' | null;
  hasVoiceDownload?: boolean;
  language: Lang;
  onDownloadVoice: () => void;
  onMakeAnother: () => void;
  onBackToEdit: () => void;
}

export function FilmDoneStep({
  videoBlob,
  loadingVideo,
  savedToList,
  saveWarning,
  hasAudio,
  audioCodec,
  hasVoiceDownload = false,
  language,
  onDownloadVoice,
  onMakeAnother,
  onBackToEdit,
}: FilmDoneStepProps) {
  const [videoUrlEntry, setVideoUrlEntry] = useState<{ blob: Blob; url: string } | null>(null);
  const videoUrl = videoBlob && videoUrlEntry?.blob === videoBlob ? videoUrlEntry.url : null;
  const [shareError, setShareError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const fileName = useMemo(() => buildSafeExportFileName(new Date()), []);

  useEffect(() => {
    if (!videoBlob) return;
    const url = URL.createObjectURL(videoBlob);
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setVideoUrlEntry({ blob: videoBlob, url });
      }
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [videoBlob]);

  const canShareFiles = useMemo(() => {
    if (!videoBlob || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
      return false;
    }
    try {
      const file = new File([videoBlob], fileName, { type: 'video/mp4' });
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  }, [videoBlob, fileName]);

  const handleDownload = () => {
    if (!videoUrl) return;
    const a = document.createElement('a');
    a.href = videoUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleShare = async () => {
    if (!videoBlob || !canShareFiles) return;
    setSharing(true);
    setShareError(null);
    try {
      const file = new File([videoBlob], fileName, { type: 'video/mp4' });
      await navigator.share({
        title: 'Jexra video',
        files: [file],
      });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name !== 'AbortError') {
        setShareError('Could not open share sheet. Try Download MP4 instead.');
      }
    } finally {
      setSharing(false);
    }
  };

  const langAttr = language === 'bn' ? 'bn' : undefined;
  const sizeMb = videoBlob ? (videoBlob.size / (1024 * 1024)).toFixed(1) : null;

  return (
    <div className="space-y-4" lang={langAttr}>
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-display font-bold text-[var(--jx-text)] leading-tight">
            Your video is ready
          </h1>
          <p className="text-xs text-[var(--jx-text-2)] mt-0.5 leading-[1.5]">
            {sizeMb ? `${sizeMb} MB MP4` : 'MP4 video'}
            {hasAudio === true
              ? ` with ${audioCodec ? audioCodec.toUpperCase() : ''} voice`.replace('  ', ' ')
              : hasAudio === false
                ? ' (video only)'
                : ''}
            {savedToList ? ' · Saved to your videos list' : ''}
          </p>
        </div>
      </div>

      {/* Finished MP4 Player */}
      <div className="relative mx-auto w-full max-w-[260px] aspect-[9/16] rounded-[20px] overflow-hidden bg-black border border-[var(--jx-border)] shadow-md flex items-center justify-center">
        {loadingVideo ? (
          <Loader2 className="w-6 h-6 text-white/80 animate-spin" />
        ) : videoUrl ? (
          <video
            src={videoUrl}
            controls
            playsInline
            className="w-full h-full object-contain block"
          />
        ) : (
          <p className="px-4 text-center text-xs text-white/80 leading-[1.5]">
            Could not load this video from device storage. Go back to Create to export again.
          </p>
        )}
      </div>

      {saveWarning && (
        <p className="rounded-2xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 leading-[1.5]">
          {saveWarning}
        </p>
      )}

      {hasAudio === false && hasVoiceDownload && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-3.5 space-y-2">
          <p className="text-xs text-amber-900 dark:text-amber-200 leading-[1.5]">
            This browser could not include the voice track inside the MP4. Download your voice below to combine it elsewhere.
          </p>
          <button
            type="button"
            onClick={onDownloadVoice}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            Download voice
          </button>
        </div>
      )}

      {shareError && (
        <p className="text-xs text-red-600 dark:text-red-400 leading-[1.5]">{shareError}</p>
      )}

      {/* Primary actions */}
      <div className="grid grid-cols-1 gap-2.5">
        <button
          type="button"
          onClick={handleDownload}
          disabled={!videoUrl}
          className="w-full min-h-[48px] px-4 rounded-xl jexra-gradient text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Download className="w-4 h-4" />
          Download MP4
        </button>

        {canShareFiles && (
          <button
            type="button"
            onClick={handleShare}
            disabled={sharing}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Share2 className="w-4 h-4" />
            {sharing ? 'Opening share…' : 'Share'}
          </button>
        )}
      </div>

      <FilmActionBarSpacer />

      <FilmActionBar>
        <button
          type="button"
          onClick={onBackToEdit}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to edit
        </button>
        <button
          type="button"
          onClick={onMakeAnother}
          className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Plus className="w-4 h-4" />
          Make another
        </button>
      </FilmActionBar>
    </div>
  );
}
