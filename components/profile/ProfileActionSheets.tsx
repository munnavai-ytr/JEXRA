'use client';

import React, { useEffect, useState } from 'react';
import {
  Copy,
  FolderOpen,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { ProjectRecord } from '@/lib/types';
import { isUiMotionActive } from '@/lib/gfx/uiMotionPref';

function useSheetExit(open: boolean) {
  const [exiting, setExiting] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);

  if (open !== prevOpen) {
    setPrevOpen(open);
    setExiting(!open);
  }

  useEffect(() => {
    if (!exiting) return;
    const delay = isUiMotionActive() ? 165 : 0;
    const t = window.setTimeout(() => setExiting(false), delay);
    return () => window.clearTimeout(t);
  }, [exiting]);

  return { visible: open || exiting, exiting };
}

interface ProjectMenuSheetProps {
  project: ProjectRecord | null;
  isDuplicating: boolean;
  onClose: () => void;
  onOpen: (project: ProjectRecord) => void;
  onDuplicate: (project: ProjectRecord) => void;
  onRename: (project: ProjectRecord) => void;
  onRequestDelete: (project: ProjectRecord) => void;
}

export function ProjectMenuSheet({
  project,
  isDuplicating,
  onClose,
  onOpen,
  onDuplicate,
  onRename,
  onRequestDelete,
}: ProjectMenuSheetProps) {
  const [lastProject, setLastProject] = useState<ProjectRecord | null>(project);
  if (project && project !== lastProject) {
    setLastProject(project);
  }
  const { visible, exiting } = useSheetExit(Boolean(project));
  const activeProject = project || lastProject;

  useEffect(() => {
    if (!project) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project, onClose]);

  if (!visible || !activeProject) return null;

  return (
    <div
      className={`${
        exiting ? 'jx-backdrop-exit pointer-events-none' : 'jx-backdrop-enter'
      } fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4`}
      role="dialog"
      aria-modal="true"
      aria-label={`Actions for ${activeProject.title}`}
      onClick={() => {
        if (!exiting) onClose();
      }}
    >
      <div
        className={`${
          exiting ? 'jx-sheet-exit' : 'jx-sheet-enter'
        } w-full max-w-md rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden`}
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-3">
          <h2 className="text-sm font-display font-semibold text-[var(--jx-text)] leading-[1.45] line-clamp-2 min-w-0">
            {activeProject.title || 'Untitled Project'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close project actions"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Menu Items */}
        <div role="menu" className="p-2 space-y-0.5">
          <button
            type="button"
            role="menuitem"
            style={{ '--i': 0 } as React.CSSProperties}
            onClick={() => {
              onClose();
              onOpen(activeProject);
            }}
            className="jx-stagger w-full min-h-[44px] px-3.5 rounded-xl text-left text-sm font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <FolderOpen className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <span>Open in Studio</span>
          </button>

          <button
            type="button"
            role="menuitem"
            style={{ '--i': 1 } as React.CSSProperties}
            disabled={isDuplicating}
            onClick={() => {
              onClose();
              onDuplicate(activeProject);
            }}
            className="jx-stagger w-full min-h-[44px] px-3.5 rounded-xl text-left text-sm font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-3 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Copy className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
            <span>Duplicate</span>
          </button>

          <button
            type="button"
            role="menuitem"
            style={{ '--i': 2 } as React.CSSProperties}
            onClick={() => {
              onClose();
              onRename(activeProject);
            }}
            className="jx-stagger w-full min-h-[44px] px-3.5 rounded-xl text-left text-sm font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Pencil className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
            <span>Rename</span>
          </button>

          <div className="my-1.5 border-t border-[var(--jx-border)]" />

          <button
            type="button"
            role="menuitem"
            style={{ '--i': 3 } as React.CSSProperties}
            onClick={() => {
              onClose();
              onRequestDelete(activeProject);
            }}
            className="jx-stagger w-full min-h-[44px] px-3.5 rounded-xl text-left text-sm font-medium text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>Delete</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface DeleteProjectSheetProps {
  project: ProjectRecord | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: (projectId: string) => void;
}

export function DeleteProjectSheet({
  project,
  deleting,
  onCancel,
  onConfirm,
}: DeleteProjectSheetProps) {
  const [lastProject, setLastProject] = useState<ProjectRecord | null>(project);
  if (project && project !== lastProject) {
    setLastProject(project);
  }
  const { visible, exiting } = useSheetExit(Boolean(project));
  const activeProject = project || lastProject;

  useEffect(() => {
    if (!project) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project, deleting, onCancel]);

  if (!visible || !activeProject) return null;

  return (
    <div
      className={`${
        exiting ? 'jx-backdrop-exit pointer-events-none' : 'jx-backdrop-enter'
      } fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4`}
      role="dialog"
      aria-modal="true"
      aria-label="Confirm project deletion"
      onClick={() => {
        if (!deleting && !exiting) onCancel();
      }}
    >
      <div
        className={`${
          exiting ? 'jx-sheet-exit' : 'jx-sheet-enter'
        } w-full max-w-sm rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden`}
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-base font-display font-semibold text-[var(--jx-text)] leading-[1.4]">
              Delete project?
            </h2>
            <p className="text-xs sm:text-sm text-[var(--jx-text-2)] leading-[1.5] break-words">
              &ldquo;{activeProject.title}&rdquo; will be removed permanently.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={deleting || exiting}
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting || exiting}
              onClick={() => onConfirm(activeProject.id)}
              className="min-h-[44px] px-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-sm font-semibold text-rose-500 dark:text-rose-400 inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{deleting ? 'Deleting...' : 'Delete'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface RenameProjectSheetProps {
  project: ProjectRecord | null;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (project: ProjectRecord, newTitle: string) => void;
}

export function RenameProjectSheet({
  project,
  saving,
  onCancel,
  onSubmit,
}: RenameProjectSheetProps) {
  const [draftTitle, setDraftTitle] = useState(project?.title ?? '');
  const [lastProject, setLastProject] = useState<ProjectRecord | null>(project);
  if (project && project !== lastProject) {
    setLastProject(project);
    setDraftTitle(project.title ?? '');
  }
  const { visible, exiting } = useSheetExit(Boolean(project));
  const activeProject = project || lastProject;

  useEffect(() => {
    if (!project) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project, saving, onCancel]);

  if (!visible || !activeProject) return null;

  return (
    <div
      className={`${
        exiting ? 'jx-backdrop-exit pointer-events-none' : 'jx-backdrop-enter'
      } fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4`}
      role="dialog"
      aria-modal="true"
      aria-label="Rename project"
      onClick={() => {
        if (!saving && !exiting) onCancel();
      }}
    >
      <div
        className={`${
          exiting ? 'jx-sheet-exit' : 'jx-sheet-enter'
        } w-full max-w-sm rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden`}
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(activeProject, draftTitle);
          }}
          className="p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-display font-semibold text-[var(--jx-text)]">
              Rename project
            </h2>
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close rename dialog"
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            aria-label="Project title"
            maxLength={120}
            autoFocus
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] leading-[1.45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={saving || exiting}
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || exiting || !draftTitle.trim()}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
