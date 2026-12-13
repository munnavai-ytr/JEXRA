'use client';

import { memo, useState } from 'react';
import { CloudOff, Film, Loader2, MoreVertical, Music } from 'lucide-react';
import { ProjectRecord, ProjectStatus } from '@/lib/types';

interface ProjectCardProps {
  project: ProjectRecord;
  thumbnailUrl?: string;
  isDuplicating: boolean;
  isMenuOpen: boolean;
  onOpen: (project: ProjectRecord) => void;
  onOpenMenu: (project: ProjectRecord) => void;
}

export function formatProjectRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins >= 0 && diffMins < 60) {
    return diffMins <= 1 ? 'Just now' : `${diffMins}m ago`;
  }
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours >= 1 && diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays >= 1 && diffDays < 7) {
    return `${diffDays}d ago`;
  }
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function getStatusBadge(status: ProjectStatus): { label: 'Draft' | 'Ready' | 'Failed'; className: string } {
  if (status === 'ready') {
    return {
      label: 'Ready',
      className:
        'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400',
    };
  }
  if (status === 'failed') {
    return {
      label: 'Failed',
      className: 'bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400',
    };
  }
  return {
    label: 'Draft',
    className:
      'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]',
  };
}

export const ProjectCard = memo(function ProjectCard({
  project,
  thumbnailUrl,
  isDuplicating,
  isMenuOpen,
  onOpen,
  onOpenMenu,
}: ProjectCardProps) {
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const showThumb = Boolean(thumbnailUrl && failedThumbUrl !== thumbnailUrl);
  const badge = getStatusBadge(project.status);
  const relDate = formatProjectRelativeDate(project.created_at);
  const isMusicProject = (() => {
    if (!project.scene) return false;
    if (typeof project.scene === 'object') {
      return (project.scene as { kind?: unknown }).kind === 'music';
    }
    if (typeof project.scene === 'string') {
      try {
        return (JSON.parse(project.scene) as { kind?: unknown }).kind === 'music';
      } catch {
        return false;
      }
    }
    return false;
  })();

  return (
    <article
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 236px',
      }}
      className="group rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden flex flex-col transition-transform duration-150 ease-out motion-reduce:transition-none has-[.jx-card-open:active]:scale-[0.98] has-[.jx-card-open:active]:bg-[var(--jx-surface-2)]"
    >
      {/* Card Tap Area: Thumbnail + Title */}
      <button
        type="button"
        onClick={() => onOpen(project)}
        className="jx-card-open text-left w-full flex-1 flex flex-col min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
      >
        {/* Fixed-ratio Thumbnail Container (zero layout shift) */}
        <div className="relative aspect-[16/10] w-full bg-[var(--jx-surface-2)] overflow-hidden shrink-0">
          {showThumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumbnailUrl!}
              alt={project.title}
              loading="lazy"
              decoding="async"
              onError={() => setFailedThumbUrl(thumbnailUrl ?? null)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div
              className="w-full h-full flex items-center justify-center"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 30% 30%, rgba(227, 166, 63, 0.16), transparent 62%), linear-gradient(135deg, var(--jx-surface-2) 0%, var(--jx-surface) 100%)',
              }}
            >
              {isMusicProject ? (
                <Music className="w-5 h-5 text-[var(--jx-accent)] opacity-85" />
              ) : (
                <Film className="w-5 h-5 text-[var(--jx-accent)] opacity-85" />
              )}
            </div>
          )}

          {project.unsynced && (
            <span
              title={project.syncError || 'Pending cloud sync'}
              aria-label="Pending cloud sync"
              className="absolute top-2 left-2 w-6 h-6 rounded-lg bg-[var(--jx-accent)] text-[var(--jx-on-accent)] flex items-center justify-center"
            >
              <CloudOff className="w-3.5 h-3.5" />
            </span>
          )}
        </div>

        {/* Title (max 2 lines, Bengali-safe line height) */}
        <div className="px-3 pt-2.5 pb-1 w-full min-w-0">
          <h3 className="text-xs sm:text-sm font-display font-semibold text-[var(--jx-text)] leading-[1.45] line-clamp-2 break-words">
            {project.title || 'Untitled Project'}
          </h3>
        </div>
      </button>

      {/* Footer: Relative Date + Status Badge + ⋮ Menu */}
      <div className="px-3 pb-2 pt-0.5 flex items-center justify-between gap-1.5 min-w-0">
        <div className="flex items-center flex-wrap gap-1.5 min-w-0">
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-medium leading-[1.3] shrink-0 ${badge.className}`}
          >
            {badge.label}
          </span>
          {relDate && (
            <span className="text-[11px] text-[var(--jx-text-3)] truncate leading-[1.4]">
              {relDate}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenMenu(project)}
          aria-label={`Actions for ${project.title}`}
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          className="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] transition-opacity duration-150 ease-out motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          {isDuplicating ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <MoreVertical className="w-4 h-4" />
          )}
        </button>
      </div>
    </article>
  );
});
