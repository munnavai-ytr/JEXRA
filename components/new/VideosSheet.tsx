'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, HardDrive, Loader2, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import {
  deleteStoryVideo,
  getStoryVideo,
  listStoryVideos,
  type StoryVideoMetaItem,
} from '@/lib/story/videoStore';
import {
  formatBytes,
  shouldShowCleanupHint,
  sortStoryVideosNewest,
  totalStoryVideoBytes,
} from '@/lib/story/storage';

function safeFileName(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${cleaned || 'jexra-story'}.mp4`;
}

function formatDate(iso: string): string {
  if (!iso) return 'Unknown date';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Unknown date';
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return 'Unknown date';
  }
}

export function VideosSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const projects = useAppStore((s) => s.projects);
  const [videos, setVideos] = useState<StoryVideoMetaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setStatusError(null);
    try {
      const items = await listStoryVideos();
      setVideos(sortStoryVideosNewest(items));
    } catch {
      setStatusError('Could not read saved videos on this device.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = Promise.resolve().then(() => {
      setConfirmDeleteId(null);
      void loadList();
    });
    return () => {
      void t;
    };
  }, [open, loadList]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const totalBytes = totalStoryVideoBytes(videos);
  const cleanupHint = shouldShowCleanupHint(videos);

  const resolveTitle = (projectId: string): string => {
    const found = projects.find((p) => p.id === projectId);
    const title = found?.title?.trim();
    return title ? title : 'Untitled';
  };

  const handleDownload = async (item: StoryVideoMetaItem) => {
    setBusyId(item.projectId);
    setStatusError(null);
    let url: string | null = null;
    try {
      const blob = await getStoryVideo(item.projectId);
      if (!blob) {
        setStatusError('That video could not be found on this device anymore.');
        return;
      }
      url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeFileName(resolveTitle(item.projectId));
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      setStatusError('Could not download that video.');
    } finally {
      if (url) {
        const createdUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(createdUrl), 4000);
      }
      setBusyId(null);
    }
  };

  const handleDelete = async (projectId: string) => {
    setBusyId(projectId);
    setStatusError(null);
    try {
      const ok = await deleteStoryVideo(projectId);
      if (!ok) {
        setStatusError('Could not delete that video. Please try again.');
        return;
      }
      setConfirmDeleteId(null);
      setVideos((prev) => prev.filter((v) => v.projectId !== projectId));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="videos-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[var(--jx-border)]">
          <div className="flex items-center gap-2 min-w-0">
            <HardDrive className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <h2
              id="videos-sheet-title"
              className="text-sm font-display font-semibold text-[var(--jx-text)] truncate"
            >
              Videos on this device
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close videos sheet"
            className="min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {cleanupHint && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 leading-[1.5] break-words">
              Deleting old videos frees space and helps exports succeed on this phone.
            </div>
          )}

          {statusError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400 break-words"
            >
              {statusError}
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading saved videos…</span>
            </div>
          ) : videos.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--jx-text-2)] leading-[1.5]">
              No videos are saved on this device yet.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {videos.map((item) => {
                const title = resolveTitle(item.projectId);
                const isConfirming = confirmDeleteId === item.projectId;
                const isBusy = busyId === item.projectId;
                return (
                  <li
                    key={item.projectId}
                    className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.45] break-words">
                          {title}
                        </p>
                        <p className="text-[11px] text-[var(--jx-text-2)]">
                          {formatBytes(item.sizeBytes)}
                          {item.resId ? ` · ${item.resId}` : ''}
                          {` · ${formatDate(item.createdAt)}`}
                        </p>
                      </div>
                    </div>

                    {isConfirming ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item.projectId)}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {isBusy ? 'Deleting…' : 'Confirm delete'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                        >
                          Keep
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDownload(item)}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(item.projectId)}
                          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-rose-500/35 text-xs font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[var(--jx-border)] flex items-center justify-between text-xs text-[var(--jx-text-2)]">
          <span>
            {videos.length} {videos.length === 1 ? 'video' : 'videos'} saved locally
          </span>
          <span className="font-mono font-semibold text-[var(--jx-text)]">
            {formatBytes(totalBytes)}
          </span>
        </div>
      </div>
    </div>
  );
}
