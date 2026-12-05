'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  CloudOff,
  Copy,
  Download,
  Edit3,
  Film,
  FolderOpen,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { GeneratedVideoCode, GeneratedVideoCodeSchema } from '@/lib/codeVideo/types';
import { renderCodeVideoThumbnailDataUrl } from '@/lib/codeVideo/sandboxHost';
import { AspectRatio, ProjectRecord, ProjectSkillBriefSummary, ProjectStatus } from '@/lib/types';
import { SceneDocument, SceneDocumentSchema } from '@/lib/sceneSchema';
import {
  deleteUserProject,
  duplicateUserProject,
  fetchAndMergeUserProjects,
  renameUserProject,
  syncUnsyncedProjects,
  updateUserProfile,
} from '@/services/supabase';
import {
  loadAllExports,
  loadAllProjectThumbnails,
  loadExportedVideoBlob,
  saveProjectThumbnail,
} from '@/lib/cryptoVault';
import { renderSceneThumbnailDataUrl } from '@/src/lib/renderer';
import { useAppStore } from '@/store/useAppStore';
import { ProjectListSkeleton } from '@/components/Skeleton';
import { ExportModal } from '@/components/preview/ExportModal';

const SkillProjectDetailsModal = dynamic(
  () =>
    import('@/components/skills/SkillProjectDetailsModal').then(
      (m) => m.SkillProjectDetailsModal
    ),
  { ssr: false }
);

function parseSceneRecord(project: ProjectRecord): Record<string, unknown> | null {
  if (typeof project.scene === 'string') {
    try {
      return JSON.parse(project.scene) as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (project.scene && typeof project.scene === 'object') {
    return project.scene as Record<string, unknown>;
  }
  return null;
}

function extractSkillProvenance(project: ProjectRecord): {
  skillNameSnapshot?: string;
  skillContentHash?: string;
  skillBrief?: ProjectSkillBriefSummary;
  skillPromptSnapshot?: string;
  originalInputText?: string;
  polishedInputText?: string;
} | null {
  const sceneObj = parseSceneRecord(project);
  if (!sceneObj) return null;
  const skillNameSnapshot =
    typeof sceneObj.skillNameSnapshot === 'string' ? sceneObj.skillNameSnapshot : undefined;
  const skillContentHash =
    typeof sceneObj.skillContentHash === 'string' ? sceneObj.skillContentHash : undefined;
  const skillBrief =
    sceneObj.skillBrief && typeof sceneObj.skillBrief === 'object'
      ? (sceneObj.skillBrief as ProjectSkillBriefSummary)
      : undefined;
  const skillPromptSnapshot =
    typeof sceneObj.skillPromptSnapshot === 'string' ? sceneObj.skillPromptSnapshot : undefined;
  const originalInputText =
    typeof sceneObj.originalInputText === 'string' ? sceneObj.originalInputText : undefined;
  const polishedInputText =
    typeof sceneObj.polishedInputText === 'string' ? sceneObj.polishedInputText : undefined;
  if (!skillNameSnapshot && !skillBrief && !originalInputText && !polishedInputText) return null;
  return {
    skillNameSnapshot,
    skillContentHash,
    skillBrief,
    skillPromptSnapshot,
    originalInputText,
    polishedInputText,
  };
}

function extractSceneDoc(project: ProjectRecord): SceneDocument | null {
  const sceneObj = parseSceneRecord(project);
  if (!sceneObj?.generatedScene) return null;
  const parsed = SceneDocumentSchema.safeParse(sceneObj.generatedScene);
  return parsed.success ? parsed.data : null;
}

function extractVideoCode(project: ProjectRecord): GeneratedVideoCode | null {
  const sceneObj = parseSceneRecord(project);
  if (!sceneObj?.generatedVideoCode) return null;
  const parsed = GeneratedVideoCodeSchema.safeParse(sceneObj.generatedVideoCode);
  return parsed.success ? parsed.data : null;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins >= 0 && diffMins < 60) {
    return diffMins <= 1 ? 'Just now' : `${diffMins}m ago`;
  }
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours >= 1 && diffHours < 24) {
    return `${diffHours}h ago`;
  }
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

const VIRTUAL_BATCH_SIZE = 20;

export function ProfileView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const projects = useAppStore((s) => s.projects);
  const projectsLoading = useAppStore((s) => s.projectsLoading);

  const setProfile = useAppStore((s) => s.setProfile);
  const setProjects = useAppStore((s) => s.setProjects);
  const setProjectsLoading = useAppStore((s) => s.setProjectsLoading);
  const setLastSaveError = useAppStore((s) => s.setLastSaveError);
  const prefillFromProject = useAppStore((s) => s.prefillFromProject);
  const setDraft = useAppStore((s) => s.setDraft);
  const addToast = useAppStore((s) => s.addToast);

  const [fetchError, setFetchError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [aspectFilter, setAspectFilter] = useState<'all' | AspectRatio>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [savingRenameId, setSavingRenameId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);

  const [initialLoaded, setInitialLoaded] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [exportCounts, setExportCounts] = useState<Record<string, string>>({});
  const [exportTarget, setExportTarget] = useState<{
    projectId: string;
    sceneDoc?: SceneDocument | null;
    videoCode?: GeneratedVideoCode | null;
  } | null>(null);

  // UI-only menu state for project card 3-dot dropdown
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [skillDetailsProject, setSkillDetailsProject] = useState<ProjectRecord | null>(null);

  const [visibleLimit, setVisibleLimit] = useState(VIRTUAL_BATCH_SIZE);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const generatingThumbsRef = useRef<Set<string>>(new Set());

  // Close open 3-dot menu on Escape
  useEffect(() => {
    if (!openMenuId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openMenuId]);

  // Debounce search input (250ms)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim().toLowerCase());
      setVisibleLimit(VIRTUAL_BATCH_SIZE);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const refreshLocalMetadata = useCallback(async () => {
    const [thumbMap, allExports] = await Promise.all([
      loadAllProjectThumbnails(),
      loadAllExports(),
    ]);
    setThumbnails(thumbMap);
    const latestExportByProj: Record<string, string> = {};
    for (const exp of allExports) {
      if (!latestExportByProj[exp.projectId]) {
        latestExportByProj[exp.projectId] = exp.id;
      }
    }
    setExportCounts(latestExportByProj);
  }, []);

  const refreshProjects = useCallback(
    async (opts?: { showLoader?: boolean; attemptSync?: boolean }) => {
      if (!user) return;
      if (opts?.showLoader) setProjectsLoading(true);

      try {
        if (opts?.attemptSync && (typeof navigator === 'undefined' || navigator.onLine)) {
          const syncRes = await syncUnsyncedProjects(user.id);
          if (syncRes.syncedCount > 0) {
            addToast({
              type: 'success',
              title: `Synced ${syncRes.syncedCount} local ${
                syncRes.syncedCount === 1 ? 'project' : 'projects'
              }`,
            });
          }
          if (syncRes.lastError) {
            setLastSaveError({
              code: syncRes.lastError.code,
              message: syncRes.lastError.message,
              timestamp: new Date().toISOString(),
            });
          }
        }

        const { projects: merged, remoteError } = await fetchAndMergeUserProjects(user.id);
        setProjects(merged);

        if (remoteError) {
          setFetchError(remoteError.formatted);
          setLastSaveError({
            code: remoteError.code,
            message: remoteError.message,
            timestamp: new Date().toISOString(),
          });
        } else {
          setFetchError('');
        }

        await refreshLocalMetadata();
      } catch (err) {
        console.error('[JEXRA Profile Fetch Error]', err);
        setFetchError(err instanceof Error ? err.message : 'Unable to load project history.');
      } finally {
        setInitialLoaded(true);
        setProjectsLoading(false);
      }
    },
    [user, setProjects, setProjectsLoading, setLastSaveError, addToast, refreshLocalMetadata]
  );

  // Refetch on route enter + window focus
  useEffect(() => {
    if (!user) return;
    let active = true;

    Promise.resolve().then(() => {
      if (active) {
        void refreshProjects({ showLoader: false, attemptSync: true });
      }
    });

    const onFocus = () => {
      void refreshProjects({ showLoader: false, attemptSync: true });
    };
    const onOnline = () => {
      void refreshProjects({ showLoader: false, attemptSync: true });
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);

    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [user, refreshProjects]);

  // Lazily render and cache first-frame thumbnails in IndexedDB for projects with scenes
  useEffect(() => {
    let cancelled = false;

    const missing = projects.filter(
      (p) => !thumbnails[p.id] && !generatingThumbsRef.current.has(p.id)
    );
    if (missing.length === 0) return;

    const generateQueue = async () => {
      for (const proj of missing.slice(0, 12)) {
        if (cancelled) break;
        const videoCode = extractVideoCode(proj);
        const sceneDoc = videoCode ? null : extractSceneDoc(proj);
        if (!videoCode && !sceneDoc) continue;
        generatingThumbsRef.current.add(proj.id);

        try {
          const dataUrl = videoCode
            ? await renderCodeVideoThumbnailDataUrl(videoCode, 220)
            : await renderSceneThumbnailDataUrl(sceneDoc!, 220);
          if (dataUrl && !cancelled) {
            await saveProjectThumbnail(proj.id, dataUrl);
            setThumbnails((prev) => ({ ...prev, [proj.id]: dataUrl }));
          }
        } catch {
          // Ignore thumbnail error
        }
      }
    };

    void generateQueue();

    return () => {
      cancelled = true;
    };
  }, [projects, thumbnails]);

  const filteredProjects = useMemo(() => {
    return projects
      .filter((p) => {
        if (aspectFilter !== 'all' && p.aspect !== aspectFilter) return false;
        if (statusFilter !== 'all' && p.status !== statusFilter) return false;
        if (
          debouncedQuery &&
          !p.title.toLowerCase().includes(debouncedQuery) &&
          !(p.model || '').toLowerCase().includes(debouncedQuery)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = new Date(a.created_at).getTime();
        const tb = new Date(b.created_at).getTime();
        return sortOrder === 'newest' ? tb - ta : ta - tb;
      });
  }, [projects, debouncedQuery, aspectFilter, statusFilter, sortOrder]);

  const visibleProjects = useMemo(
    () => filteredProjects.slice(0, visibleLimit),
    [filteredProjects, visibleLimit]
  );

  // Virtualized incremental reveal on scroll for large project lists
  useEffect(() => {
    const el = loadMoreSentinelRef.current;
    if (!el || visibleLimit >= filteredProjects.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => Math.min(filteredProjects.length, prev + VIRTUAL_BATCH_SIZE));
        }
      },
      { rootMargin: '160px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [visibleLimit, filteredProjects.length]);

  const unsyncedCount = useMemo(
    () => projects.filter((p) => p.unsynced).length,
    [projects]
  );

  const displayName = profile?.name || user?.email?.split('@')[0] || 'Creator';
  const initials = displayName.slice(0, 2).toUpperCase();

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !nameDraft.trim()) return;
    setSavingName(true);
    try {
      const updated = await updateUserProfile(user.id, { name: nameDraft.trim() });
      setProfile(updated);
      setEditingName(false);
      addToast({ type: 'success', title: 'Profile name updated' });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Update failed',
        message: err instanceof Error ? err.message : 'Could not update profile.',
      });
    } finally {
      setSavingName(false);
    }
  };

  const handleManualSync = async () => {
    if (!user) return;
    setSyncingNow(true);
    await refreshProjects({ showLoader: false, attemptSync: true });
    setSyncingNow(false);
  };

  const handleRenameSubmit = async (project: ProjectRecord) => {
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === project.title) {
      setRenamingId(null);
      return;
    }

    setSavingRenameId(project.id);
    try {
      const res = await renameUserProject(project, trimmed);
      setProjects(projects.map((p) => (p.id === project.id ? res.record : p)));
      setRenamingId(null);

      if (!res.synced && res.error) {
        setLastSaveError({
          code: res.error.code,
          message: res.error.message,
          timestamp: new Date().toISOString(),
        });
        addToast({
          type: 'error',
          title: 'Renamed locally — sync failed',
          message: res.error.formatted,
        });
      } else {
        addToast({ type: 'success', title: 'Project renamed' });
      }
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Rename failed',
        message: err instanceof Error ? err.message : 'Could not rename project.',
      });
    } finally {
      setSavingRenameId(null);
    }
  };

  const handleDuplicateProject = async (project: ProjectRecord) => {
    setDuplicatingId(project.id);
    try {
      const res = await duplicateUserProject(project);
      if (thumbnails[project.id]) {
        await saveProjectThumbnail(res.record.id, thumbnails[project.id]);
        setThumbnails((prev) => ({ ...prev, [res.record.id]: thumbnails[project.id] }));
      }
      setProjects([res.record, ...projects]);

      if (!res.synced && res.error) {
        setLastSaveError({
          code: res.error.code,
          message: res.error.message,
          timestamp: new Date().toISOString(),
        });
        addToast({
          type: 'warning',
          title: 'Duplicated locally (unsynced)',
          message: res.error.formatted,
        });
      } else {
        addToast({ type: 'success', title: 'Project duplicated' });
      }
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Duplicate failed',
        message: err instanceof Error ? err.message : 'Could not duplicate project.',
      });
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    if (!user) return;
    setDeletingId(projectId);
    try {
      await deleteUserProject(user.id, projectId);
      setProjects(projects.filter((p) => p.id !== projectId));
      setConfirmDeleteId(null);
      addToast({ type: 'success', title: 'Project deleted' });
    } catch (err) {
      console.error('[JEXRA Delete Project Error]', err);
      addToast({
        type: 'error',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Could not delete project.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleOpenProject = (project: ProjectRecord) => {
    prefillFromProject(project);
    router.push('/new');
  };

  const handleExportAgain = (project: ProjectRecord) => {
    const videoCode = extractVideoCode(project);
    const sceneDoc = extractSceneDoc(project);
    if (!videoCode && !sceneDoc) {
      addToast({
        type: 'info',
        title: 'Generate video first',
        message: 'Opening project so you can generate a preview before exporting.',
      });
      handleOpenProject(project);
      return;
    }
    setExportTarget({ projectId: project.id, sceneDoc, videoCode });
  };

  const handleDownloadSavedExport = async (exportId: string) => {
    const stored = await loadExportedVideoBlob(exportId);
    if (!stored?.blob) {
      addToast({ type: 'error', title: 'Saved export not found in IndexedDB' });
      return;
    }
    const url = URL.createObjectURL(stored.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = stored.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const totalExportsCount = Object.keys(exportCounts).length;

  return (
    <div className="space-y-5 sm:space-y-6 pb-8">
      {/* Click-outside overlay for open dropdown menu */}
      {openMenuId && (
        <div
          className="fixed inset-0 z-20"
          aria-hidden="true"
          onClick={() => setOpenMenuId(null)}
        />
      )}

      {/* [A] HERO SECTION */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] overflow-hidden shadow-sm">
        <div className="h-1 w-full jexra-gradient" />

        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0 flex-1">
              {/* 72px Avatar Circle with Subtle Gradient Ring */}
              <div className="w-[72px] h-[72px] rounded-full jexra-gradient p-[2px] shrink-0 shadow-sm">
                <div className="w-full h-full rounded-full bg-white dark:bg-[#13141a] flex items-center justify-center">
                  <span className="text-xl font-display font-bold jexra-gradient-text">
                    {initials}
                  </span>
                </div>
              </div>

              <div className="min-w-0 flex-1">
                {editingName ? (
                  <form onSubmit={handleSaveName} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      aria-label="Edit display name"
                      className="min-h-[44px] w-40 sm:w-56 rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={savingName}
                      aria-label="Save name"
                      className="min-h-[44px] min-w-[44px] rounded-xl jexra-gradient text-zinc-950 flex items-center justify-center shrink-0"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingName(false)}
                      aria-label="Cancel edit"
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <h1 className="text-xl sm:text-2xl font-display font-bold text-zinc-900 dark:text-zinc-50 truncate">
                      {displayName}
                    </h1>
                    <button
                      type="button"
                      onClick={() => {
                        setNameDraft(displayName);
                        setEditingName(true);
                      }}
                      aria-label="Edit display name"
                      className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 flex items-center justify-center transition-colors shrink-0"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 truncate">
                  {user?.email}
                </p>
              </div>
            </div>

            {/* Top-right Settings & Refresh actions */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void refreshProjects({ showLoader: false, attemptSync: true })}
                disabled={syncingNow}
                aria-label="Refresh projects"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-700 dark:text-zinc-200 flex items-center justify-center transition-all duration-150"
              >
                <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
              </button>

              <Link
                href="/settings"
                aria-label="Settings"
                className="min-h-[44px] px-3.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-900 dark:text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all duration-150"
              >
                <Settings className="w-4 h-4 text-[#F5C451]" />
                <span className="hidden sm:inline">Settings</span>
              </Link>
            </div>
          </div>

          {/* 3-Pill Stats Row */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] text-xs font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
              {projects.length} {projects.length === 1 ? 'Project' : 'Projects'}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] text-xs font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
              {totalExportsCount} {totalExportsCount === 1 ? 'Export' : 'Exports'}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-[#F5C451]/10 border border-[#F5C451]/30 text-xs font-medium">
              <span className="jexra-gradient-text font-semibold">Member</span>
            </span>
          </div>

          {/* Unsynced Warning Banner */}
          {unsyncedCount > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
                <CloudOff className="w-4 h-4 shrink-0" />
                <span>
                  {unsyncedCount} local {unsyncedCount === 1 ? 'project' : 'projects'} pending cloud sync
                </span>
              </div>
              <button
                type="button"
                onClick={handleManualSync}
                disabled={syncingNow}
                className="min-h-[40px] px-3.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-800 dark:text-amber-200 inline-flex items-center gap-1.5 transition-all duration-150"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>Sync now</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* [B] SEARCH + FILTER BAR (sticky) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
            Project History
          </h2>
          <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {filteredProjects.length} shown
          </span>
        </div>

        <div className="sticky top-2 z-20 rounded-2xl bg-white/95 dark:bg-[#13141a]/95 backdrop-blur-md border border-zinc-200 dark:border-white/[0.08] p-3.5 space-y-3 shadow-sm">
          {/* Search Box */}
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              placeholder="Search projects by title or model..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] pl-10 pr-10 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 transition-all duration-150"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                }}
                aria-label="Clear search"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Horizontal Scrollable Filter Row: Status + Aspect + Sort */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(['all', 'draft', 'ready'] as const).map((status) => {
              const active = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-medium capitalize whitespace-nowrap shrink-0 border transition-all duration-150 ${
                    active
                      ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                      : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <span className={active ? 'jexra-gradient-text font-semibold' : ''}>
                    {status === 'all' ? 'All' : status}
                  </span>
                </button>
              );
            })}

            <div className="h-5 w-px bg-zinc-200 dark:bg-white/[0.08] shrink-0 mx-1" />

            {(['all', '9:16', '16:9', '1:1', '4:5'] as const).map((aspect) => {
              const active = aspectFilter === aspect;
              return (
                <button
                  key={aspect}
                  type="button"
                  onClick={() => setAspectFilter(aspect)}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-medium whitespace-nowrap shrink-0 border transition-all duration-150 ${
                    active
                      ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                      : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <span className={active ? 'jexra-gradient-text font-semibold' : ''}>
                    {aspect === 'all' ? 'All Ratios' : aspect}
                  </span>
                </button>
              );
            })}

            <div className="h-5 w-px bg-zinc-200 dark:bg-white/[0.08] shrink-0 mx-1" />

            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
              className="min-h-[44px] px-3 rounded-xl bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.08] text-xs font-medium text-zinc-700 dark:text-zinc-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:border-zinc-300 dark:hover:border-white/[0.16] transition-all duration-150"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>{sortOrder === 'newest' ? 'Newest' : 'Oldest'}</span>
            </button>
          </div>
        </div>

        {/* Remote Error Banner (if local cached projects still exist) */}
        {fetchError && projects.length > 0 && (
          <div
            role="alert"
            className="rounded-2xl bg-rose-500/10 border border-rose-500/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-400"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Supabase sync error ({fetchError}). Showing cached local projects.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void refreshProjects({ showLoader: true, attemptSync: true })}
              className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 font-semibold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* [C] PROJECT LIST */}
        {!initialLoaded || projectsLoading ? (
          <ProjectListSkeleton />
        ) : fetchError && projects.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#13141a] border border-rose-500/20 p-6 text-center space-y-3 shadow-sm">
            <AlertCircle className="w-6 h-6 text-rose-500 mx-auto" />
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Could not load projects
            </p>
            <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">{fetchError}</p>
            <button
              type="button"
              onClick={() => void refreshProjects({ showLoader: true, attemptSync: true })}
              className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-xs font-semibold text-zinc-900 dark:text-zinc-200"
            >
              Retry
            </button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-8 sm:p-10 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-white/[0.05] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center mx-auto">
              <FolderOpen className="w-5 h-5 text-[#F5C451]" />
            </div>
            <div>
              <h3 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-100">
                {projects.length === 0 ? 'No projects yet' : 'No matching projects'}
              </h3>
              <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto">
                {projects.length === 0
                  ? 'Start a new video draft from an idea, script, or template to see it here.'
                  : 'Try clearing your search query or switching aspect and status filters.'}
              </p>
            </div>
            {projects.length === 0 ? (
              <Link
                href="/new"
                className="min-h-[44px] px-5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Project</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                  setAspectFilter('all');
                  setStatusFilter('all');
                }}
                className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {visibleProjects.map((project) => {
              const isConfirming = confirmDeleteId === project.id;
              const isRenaming = renamingId === project.id;
              const isMenuOpen = openMenuId === project.id;
              const thumbUrl = thumbnails[project.id];
              const savedExportId = exportCounts[project.id];
              const skillProv = extractSkillProvenance(project);

              return (
                <article
                  key={project.id}
                  className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-3.5 sm:p-4 hover:border-zinc-300 dark:hover:border-white/[0.14] transition-all duration-150 shadow-sm relative"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    {/* Left: 72x72 Thumbnail */}
                    <button
                      type="button"
                      onClick={() => handleOpenProject(project)}
                      aria-label={`Open ${project.title}`}
                      className="w-[72px] h-[72px] rounded-xl bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200/80 dark:border-white/[0.08] overflow-hidden flex items-center justify-center shrink-0 relative"
                    >
                      {thumbUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbUrl}
                          alt={project.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#F5C451]/15 via-[#1a1b23] to-[#60A5FA]/15 flex items-center justify-center">
                          <Film className="w-5 h-5 text-[#F5C451]" />
                        </div>
                      )}

                      {project.unsynced && (
                        <span
                          title={project.syncError || 'Pending Supabase sync'}
                          className="absolute top-1 left-1 w-5 h-5 rounded-md bg-amber-500/90 text-zinc-950 flex items-center justify-center shadow-sm"
                        >
                          <CloudOff className="w-3 h-3" />
                        </span>
                      )}
                    </button>

                    {/* Center: Title + Badges + Date */}
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleRenameSubmit(project);
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            aria-label="New project title"
                            autoFocus
                            className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                          />
                          <button
                            type="button"
                            disabled={savingRenameId === project.id}
                            onClick={() => void handleRenameSubmit(project)}
                            aria-label="Save title"
                            className="min-h-[44px] min-w-[44px] rounded-xl jexra-gradient text-zinc-950 flex items-center justify-center shrink-0"
                          >
                            {savingRenameId === project.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Check className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            aria-label="Cancel rename"
                            className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] text-zinc-500 flex items-center justify-center shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleOpenProject(project)}
                          className="w-full text-left min-w-0 group"
                        >
                          <h3 className="text-sm sm:text-base font-display font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-[#F5C451] truncate transition-colors">
                            {project.title}
                          </h3>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] font-mono font-semibold text-zinc-700 dark:text-zinc-300">
                              {project.aspect}
                            </span>

                            <span
                              className={`px-2 py-0.5 rounded-md font-medium capitalize border ${
                                project.status === 'ready'
                                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                                  : project.status === 'failed'
                                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-500'
                                    : 'bg-zinc-100 dark:bg-white/[0.05] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400'
                              }`}
                            >
                              {project.status}
                            </span>

                            {savedExportId && (
                              <span className="px-2 py-0.5 rounded-md bg-[#60A5FA]/10 border border-[#60A5FA]/25 text-[#60A5FA] font-medium">
                                Exported
                              </span>
                            )}

                            <span className="text-zinc-400 dark:text-zinc-500 font-mono">
                              · {project.duration} · {formatShortDate(project.created_at)}
                            </span>
                          </div>
                        </button>
                      )}
                    </div>

                    {/* Right: 3-Dot Action Menu */}
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) => (prev === project.id ? null : project.id))
                        }
                        aria-label={`Actions for ${project.title}`}
                        aria-expanded={isMenuOpen}
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-50 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.08] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition-all duration-150"
                      >
                        {duplicatingId === project.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <MoreVertical className="w-4 h-4" />
                        )}
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          className="absolute right-0 top-12 z-30 w-48 rounded-2xl bg-white dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.1] shadow-lg p-1.5 space-y-0.5"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              handleOpenProject(project);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5"
                          >
                            <FolderOpen className="w-4 h-4 text-[#F5C451]" />
                            <span>Open in Studio</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setRenameDraft(project.title);
                              setRenamingId(project.id);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5"
                          >
                            <Pencil className="w-4 h-4 text-zinc-400" />
                            <span>Rename</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            disabled={duplicatingId === project.id}
                            onClick={() => {
                              setOpenMenuId(null);
                              void handleDuplicateProject(project);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5 disabled:opacity-50"
                          >
                            <Copy className="w-4 h-4 text-zinc-400" />
                            <span>Duplicate</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              handleExportAgain(project);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5"
                          >
                            <Film className="w-4 h-4 text-[#60A5FA]" />
                            <span>Export again</span>
                          </button>

                          {savedExportId && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                void handleDownloadSavedExport(savedExportId);
                              }}
                              className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5"
                            >
                              <Download className="w-4 h-4 text-emerald-500" />
                              <span>Download Saved MP4</span>
                            </button>
                          )}

                          {skillProv && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuId(null);
                                setSkillDetailsProject(project);
                              }}
                              className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5"
                            >
                              <Sparkles className="w-4 h-4 text-[#F5C451]" />
                              <span>Skill details</span>
                            </button>
                          )}

                          <div className="my-1 border-t border-zinc-200 dark:border-white/[0.08]" />

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              setConfirmDeleteId(project.id);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl text-left text-xs font-medium text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-2.5"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>Delete</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Inline Delete Confirmation Row */}
                  {isConfirming && (
                    <div className="mt-3 pt-3 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2.5">
                      <span className="text-xs font-medium text-rose-500 dark:text-rose-400">
                        Delete &ldquo;{project.title}&rdquo; permanently?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-200"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === project.id}
                          onClick={() => void handleDeleteProject(project.id)}
                          className="min-h-[44px] px-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400 hover:bg-rose-500/25 transition-colors disabled:opacity-60"
                        >
                          {deletingId === project.id ? 'Deleting...' : 'Yes, delete'}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}

            {visibleLimit < filteredProjects.length && (
              <div ref={loadMoreSentinelRef} className="pt-2 flex justify-center">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimit((prev) =>
                      Math.min(filteredProjects.length, prev + VIRTUAL_BATCH_SIZE)
                    )
                  }
                  className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] text-xs font-medium text-zinc-600 dark:text-zinc-300"
                >
                  Load more ({filteredProjects.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* [D] EXPORT MODAL */}
      {exportTarget && (
        <ExportModal
          open={Boolean(exportTarget)}
          projectId={exportTarget.projectId}
          sceneDoc={exportTarget.sceneDoc}
          videoCode={exportTarget.videoCode}
          onClose={() => setExportTarget(null)}
          onExportSaved={() => void refreshLocalMetadata()}
        />
      )}

      {skillDetailsProject && (() => {
        const prov = extractSkillProvenance(skillDetailsProject);
        if (!prov) return null;
        return (
          <SkillProjectDetailsModal
            open={true}
            projectTitle={skillDetailsProject.title}
            skillNameSnapshot={prov.skillNameSnapshot}
            skillContentHash={prov.skillContentHash}
            skillBrief={prov.skillBrief}
            skillPromptSnapshot={prov.skillPromptSnapshot}
            originalInputText={prov.originalInputText}
            polishedInputText={prov.polishedInputText}
            onGenerateWithoutSkill={() => {
              const target = skillDetailsProject;
              prefillFromProject(target);
              const restore: Record<string, unknown> = {
                selectedSkillId: null,
                skillId: null,
                skillNameSnapshot: undefined,
                skillContentHash: undefined,
                skillBrief: undefined,
                skillPromptSnapshot: undefined,
                originalInputText: undefined,
                polishedInputText: undefined,
                generatedScene: null,
                generatedVideoCode: null,
              };
              if (prov.originalInputText) {
                if (target.mode === 'script') {
                  restore.scriptText = prov.originalInputText;
                } else if (target.mode === 'upload') {
                  restore.uploadedTextContent = prov.originalInputText;
                } else {
                  restore.promptText = prov.originalInputText;
                }
              }
              setDraft(restore);
              router.push('/new');
            }}
            onClose={() => setSkillDetailsProject(null)}
          />
        );
      })()}
    </div>
  );
}
