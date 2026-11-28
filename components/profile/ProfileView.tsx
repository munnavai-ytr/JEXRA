'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  Clock,
  Edit3,
  Film,
  FolderOpen,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { AspectRatio, ProjectRecord, ProjectStatus } from '@/lib/types';
import {
  deleteUserProject,
  fetchUserProjects,
  updateUserProfile,
} from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { ProjectListSkeleton } from '@/components/Skeleton';

export function ProfileView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const projects = useAppStore((s) => s.projects);
  const projectsLoading = useAppStore((s) => s.projectsLoading);

  const setProfile = useAppStore((s) => s.setProfile);
  const setProjects = useAppStore((s) => s.setProjects);
  const setProjectsLoading = useAppStore((s) => s.setProjectsLoading);
  const prefillFromProject = useAppStore((s) => s.prefillFromProject);
  const addToast = useAppStore((s) => s.addToast);

  const [fetchError, setFetchError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [aspectFilter, setAspectFilter] = useState<'all' | AspectRatio>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [initialLoaded, setInitialLoaded] = useState(false);

  const loadProjects = useCallback(async () => {
    if (!user) return;
    setProjectsLoading(true);
    setFetchError('');
    try {
      const rows = await fetchUserProjects(user.id);
      setProjects(rows);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Unable to load project history.');
    } finally {
      setProjectsLoading(false);
    }
  }, [user, setProjects, setProjectsLoading]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    fetchUserProjects(user.id)
      .then((rows) => {
        if (!active) return;
        setProjects(rows);
        setFetchError('');
      })
      .catch((err) => {
        if (!active) return;
        setFetchError(err instanceof Error ? err.message : 'Unable to load project history.');
      })
      .finally(() => {
        if (active) setInitialLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [user, setProjects]);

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

  const handleDeleteProject = async (projectId: string) => {
    if (!user) return;
    setDeletingId(projectId);
    try {
      await deleteUserProject(user.id, projectId);
      setProjects(projects.filter((p) => p.id !== projectId));
      setConfirmDeleteId(null);
      addToast({ type: 'success', title: 'Project deleted' });
    } catch (err) {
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

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects
      .filter((p) => {
        if (aspectFilter !== 'all' && p.aspect !== aspectFilter) return false;
        if (statusFilter !== 'all' && p.status !== statusFilter) return false;
        if (
          q &&
          !p.title.toLowerCase().includes(q) &&
          !(p.model || '').toLowerCase().includes(q)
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
  }, [projects, searchQuery, aspectFilter, statusFilter, sortOrder]);

  return (
    <div className="space-y-6">
      {/* Profile Hero Card */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-7 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl jexra-gradient text-zinc-950 text-xl sm:text-2xl font-display font-bold flex items-center justify-center shrink-0 shadow-md">
              {initials}
            </div>

            <div className="min-w-0 flex-1">
              {editingName ? (
                <form onSubmit={handleSaveName} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    aria-label="Edit display name"
                    className="min-h-[44px] w-44 sm:w-56 rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.12] px-3 text-sm font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={savingName}
                    aria-label="Save name"
                    className="min-h-[44px] min-w-[44px] rounded-xl jexra-gradient text-zinc-950 flex items-center justify-center"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingName(false)}
                    aria-label="Cancel edit"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300 flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2">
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
                    className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 flex items-center justify-center"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>
              )}

              <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 truncate">
                {user?.email}
              </p>

              <div className="mt-2 flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 font-mono tabular-nums">
                <span>{projects.length} {projects.length === 1 ? 'project' : 'projects'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-sans">BYOK Studio</span>
              </div>
            </div>
          </div>

          <Link
            href="/settings"
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-white/[0.08] text-zinc-900 dark:text-zinc-100 text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150"
          >
            <Settings className="w-4 h-4 text-[#F5C451]" />
            <span>Settings</span>
          </Link>
        </div>
      </section>

      {/* Project History Section */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base sm:text-lg font-display font-semibold text-zinc-900 dark:text-zinc-50">
            Project History
          </h2>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
            className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] text-xs font-medium text-zinc-700 dark:text-zinc-300 inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span>{sortOrder === 'newest' ? 'Newest first' : 'Oldest first'}</span>
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              placeholder="Search projects by title or model..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.08] pl-10 pr-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            {/* Aspect Filter */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {(['all', '9:16', '16:9', '1:1', '4:5'] as const).map((aspect) => {
                const active = aspectFilter === aspect;
                return (
                  <button
                    key={aspect}
                    type="button"
                    onClick={() => setAspectFilter(aspect)}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950'
                        : 'bg-zinc-100 dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {aspect === 'all' ? 'All Ratios' : aspect}
                  </button>
                );
              })}
            </div>

            <div className="hidden sm:block h-5 w-px bg-zinc-200 dark:bg-white/[0.08]" />

            {/* Status Filter */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {(['all', 'draft', 'queued', 'ready', 'failed'] as const).map((status) => {
                const active = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-medium capitalize whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950'
                        : 'bg-zinc-100 dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {status === 'all' ? 'All Status' : status}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Project List / States */}
        {(!initialLoaded || projectsLoading) ? (
          <ProjectListSkeleton />
        ) : fetchError ? (
          <div className="rounded-[20px] bg-white dark:bg-[#13141a] border border-rose-500/20 p-6 text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-rose-500 mx-auto" />
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Could not load projects
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{fetchError}</p>
            <button
              type="button"
              onClick={loadProjects}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.08] text-xs font-semibold text-zinc-900 dark:text-zinc-100"
            >
              Retry
            </button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-8 sm:p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center mx-auto">
              <FolderOpen className="w-5 h-5 text-zinc-400" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {projects.length === 0 ? 'No projects yet' : 'No matching projects'}
              </h3>
              <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto">
                {projects.length === 0
                  ? 'Start a new video draft from a template or blank prompt to see it here.'
                  : 'Try clearing your search or aspect/status filters.'}
              </p>
            </div>
            {projects.length === 0 ? (
              <Link
                href="/new"
                className="min-h-[44px] px-5 py-2.5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Project</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setAspectFilter('all');
                  setStatusFilter('all');
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.08] text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredProjects.map((project) => {
              const formattedDate = new Date(project.created_at).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });
              const isConfirming = confirmDeleteId === project.id;

              return (
                <div
                  key={project.id}
                  className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.07] p-4 flex items-center justify-between gap-3 hover:border-zinc-300 dark:hover:border-white/[0.14] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenProject(project)}
                    className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
                  >
                    <div className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
                      <Film className="w-5 h-5 text-[#F5C451]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm sm:text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {project.title}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                        <span>{project.aspect}</span>
                        <span aria-hidden="true">·</span>
                        <span>{project.duration}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans">{formattedDate}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-sans capitalize text-zinc-700 dark:text-zinc-300">
                          <Clock className="w-3 h-3 text-[#60A5FA]" />
                          {project.status}
                        </span>
                      </div>
                    </div>
                  </button>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={deletingId === project.id}
                        onClick={() => handleDeleteProject(project.id)}
                        className="min-h-[44px] px-3 rounded-xl bg-rose-500 text-white text-xs font-semibold hover:bg-rose-600 transition-colors"
                      >
                        {deletingId === project.id ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        aria-label="Cancel delete"
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] text-zinc-500 dark:text-zinc-300 flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(project.id)}
                      aria-label={`Delete ${project.title}`}
                      className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center shrink-0 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
