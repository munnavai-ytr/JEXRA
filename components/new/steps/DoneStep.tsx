'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  Plus,
  Share2,
} from 'lucide-react';
import { storyVideoFilename } from '@/lib/story/scene';
import type { StoryVideoMeta } from '@/lib/story/types';

export function DoneStep({
  title,
  videoBlob,
  videoMeta,
  storageWarning,
  savedProjectId,
  onMakeAnother,
  onBackToPreview,
  onBackToReview,
  onOpenVideos,
}: {
  title: string;
  videoBlob: Blob | null;
  videoMeta: StoryVideoMeta | null;
  storageWarning: string | null;
  savedProjectId: string | null;
  onMakeAnother: () => void;
  onBackToPreview: () => void;
  onBackToReview: () => void;
  onOpenVideos?: () => void;
}) {
  const [shareError, setShareError] = useState<string | null>(null);
  const filename = useMemo(() => storyVideoFilename(title), [title]);

  const blobUrl = useMemo(() => {
    if (!videoBlob || typeof URL === 'undefined') return null;
    return URL.createObjectURL(videoBlob);
  }, [videoBlob]);

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  const canShareFile = useMemo(() => {
    if (!videoBlob || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
      return false;
    }
    try {
      const file = new File([videoBlob], filename, { type: 'video/mp4' });
      return navigator.canShare({ files: [file] });
    } catch {
      return false;
    }
  }, [videoBlob, filename]);

  const handleDownload = () => {
    if (!blobUrl) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleShare = async () => {
    if (!videoBlob) return;
    setShareError(null);
    try {
      const file = new File([videoBlob], filename, { type: 'video/mp4' });
      await navigator.share({
        title,
        files: [file],
      });
    } catch (err) {
      const e = err as { name?: string };
      if (e?.name !== 'AbortError') {
        setShareError('Sharing was not available. You can download the MP4 instead.');
      }
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-display font-bold text-[var(--jx-text)] leading-[1.4] break-words">
              {videoBlob ? 'Your video is ready!' : 'Video file not found on this device'}
            </h1>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] break-words">
              {title}
              {videoMeta
                ? ` · ${videoMeta.width}×${videoMeta.height} · ${(
                    videoMeta.sizeBytes /
                    (1024 * 1024)
                  ).toFixed(1)} MB`
                : ''}
            </p>
          </div>
        </div>

        {storageWarning && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{storageWarning}</span>
          </div>
        )}

        {blobUrl ? (
          <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-2xl border border-[var(--jx-border)] bg-black">
            <video
              src={blobUrl}
              controls
              playsInline
              className="block w-full aspect-[9/16] max-h-[60vh] object-contain"
            />
          </div>
        ) : (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-center space-y-3">
            <p className="text-xs text-amber-700 dark:text-amber-300 leading-[1.5]">
              The video file isn&apos;t on this device — make it again.
            </p>
            <button
              type="button"
              onClick={onBackToPreview}
              className="min-h-[44px] px-5 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950 inline-flex items-center justify-center gap-2"
            >
              <Film className="w-4 h-4" />
              <span>Make video</span>
            </button>
          </div>
        )}

        {shareError && (
          <p role="alert" className="text-xs text-rose-500 text-center">
            {shareError}
          </p>
        )}

        {blobUrl && (
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="flex-1 min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Download className="w-4 h-4" />
              <span>Download MP4</span>
            </button>
            {canShareFile && (
              <button
                type="button"
                onClick={() => void handleShare()}
                className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Share2 className="w-4 h-4 text-[var(--jx-accent)]" />
                <span>Share</span>
              </button>
            )}
          </div>
        )}

        {savedProjectId && (
          <p className="text-[11px] text-center text-[var(--jx-text-3)]">
            Saved in your projects list. The MP4 stays on this device.
          </p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onMakeAnother}
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Plus className="w-4 h-4 text-[var(--jx-accent)]" />
          <span>Make another</span>
        </button>
        <Link
          href="/profile"
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <FolderOpen className="w-4 h-4 text-[var(--jx-accent)]" />
          <span>Go to my projects</span>
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBackToReview}
          className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-xl"
        >
          ← Back to script review
        </button>
        {onOpenVideos && (
          <button
            type="button"
            onClick={onOpenVideos}
            className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-xl"
          >
            <HardDrive className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
            <span>Videos on this device</span>
          </button>
        )}
      </div>
    </div>
  );
}
