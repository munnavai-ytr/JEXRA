'use client';

import React, { memo } from 'react';
import { CloudOff, Film, Loader2, MoreVertical } from 'lucide-react';
import { getProjectKind, ProjectRecord, ProjectStatus } from '@/lib/types';
import { getProjectStatusLabel } from '@/lib/newProject/projectVideo';

interface ProjectCardProps {
  project: ProjectRecord;
  staggerIndex?: number;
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

function getStatusBadge(
  project: ProjectRecord
): { label: 'Draft' | 'Plan' | 'Plan confirmed' | 'Video ready' | 'Ready' | 'Failed'; className: string } {
  const projectLabel = getProjectStatusLabel(project);
  if (projectLabel === 'Video ready') {
    return {
      label: 'Video ready',
      className:
        'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400',
    };
  }
  const status: ProjectStatus = project.status;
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
  if (projectLabel === 'Plan confirmed') {
    return {
      label: 'Plan confirmed',
      className:
        'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]/35 text-[var(--jx-accent)]',
    };
  }
  if (projectLabel === 'Plan') {
    return {
      label: 'Plan',
      className:
        'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]',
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
  staggerIndex,
  isDuplicating,
  isMenuOpen,
  onOpen,
  onOpenMenu,
}: ProjectCardProps) {
  const badge = getStatusBadge(project);
  const relDate = formatProjectRelativeDate(project.created_at);
  const kind = getProjectKind(project);
  const kindLabel = kind === 'music' ? 'Music' : 'Video';
  const staggerStyle: React.CSSProperties | undefined =
    staggerIndex !== undefined
      ? ({
          contentVisibility: 'auto',
          containIntrinsicSize: 'auto 236px',
          '--i': staggerIndex,
        } as React.CSSProperties)
      : {
          contentVisibility: 'auto',
          containIntrinsicSize: 'auto 236px',
        };

  return (
    <article
      style={staggerStyle}
      className={`${
        staggerIndex !== undefined ? 'jx-stagger ' : ''
      }group rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden flex flex-col transition-transform duration-150 ease-out has-[.jx-card-open:active]:scale-[0.98] has-[.jx-card-open:active]:bg-[var(--jx-surface-2)]`}
    >
      {/* Card Tap Area: Thumbnail + Title */}
      <button
        type="button"
        onClick={() => onOpen(project)}
        className="jx-card-open text-left w-full flex-1 flex flex-col min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
      >
        {/* Fixed-ratio Neutral Gradient Placeholder Thumbnail */}
        <div className="relative aspect-[16/10] w-full bg-[var(--jx-surface-2)] overflow-hidden shrink-0">
          <div
            className="w-full h-full flex items-center justify-center"
            style={{
              backgroundImage:
                'radial-gradient(circle at 30% 30%, rgba(227, 166, 63, 0.16), transparent 62%), linear-gradient(135deg, var(--jx-surface-2) 0%, var(--jx-surface) 100%)',
            }}
          >
            <Film className="w-5 h-5 text-[var(--jx-accent)] opacity-85" />
          </div>

          <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-[var(--jx-surface)]/85 border border-[var(--jx-border)] text-[10px] font-medium text-[var(--jx-text-2)]">
            {kindLabel}
          </span>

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

      {/* Footer: Relative Date + Status Badge + Menu */}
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
