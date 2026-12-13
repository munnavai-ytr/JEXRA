'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowUpDown,
  Film,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { GeneratedVideoCode, GeneratedVideoCodeSchema } from '@/lib/codeVideo/types';
import { renderCodeVideoThumbnailDataUrl } from '@/lib/codeVideo/sandboxHost';
import {
  AspectRatio,
  ProjectRecord,
  ProjectSkillBriefSummary,
  ProjectStatus,
  SkillRecord,
} from '@/lib/types';
import { SceneDocument, SceneDocumentSchema } from '@/lib/sceneSchema';
import {
  type CaptionSettings,
  CaptionSettingsSchema,
} from '@/lib/captions/types';
import {
  type VoiceTimeline,
  VoiceTimelineSchema,
} from '@/lib/sync/voiceTimeline';
import {
  MusicLengthSettingSchema,
  MusicLyricsDataSchema,
  MusicSceneVisualSummarySchema,
  MusicTrackDataSchema,
  MusicVideoPlanSchema,
  type MusicExportSource,
} from '@/lib/music/types';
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
import { ExportModal } from '@/components/preview/ExportModal';
import { ProfileHeader } from './ProfileHeader';
import { ProfileTabKey, ProfileTabs } from './ProfileTabs';
import { ProjectCard } from './ProjectCard';
import { ProfileProjectsSkeleton } from './ProfileProjectsSkeleton';
import {
  DeleteProjectSheet,
  ProjectMenuSheet,
  RenameProjectSheet,
} from './ProfileActionSheets';
import { SkillsTabPanel } from './SkillsTabPanel';

const SkillProjectDetailsModal = dynamic(
  () =>
    import('@/components/skills/SkillProjectDetailsModal').then(
      (m) => m.SkillProjectDetailsModal
    ),
  { ssr: false }
);

const SkillSheet = dynamic(
  () => import('@/components/skills/SkillSheet').then((m) => m.SkillSheet),
  { ssr: false }
);

const SkillUploadSheet = dynamic(
  () => import('@/components/skills/SkillUploadSheet').then((m) => m.SkillUploadSheet),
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

function extractCaptionSettings(project: ProjectRecord): CaptionSettings | undefined {
  const sceneObj = parseSceneRecord(project);
  if (!sceneObj?.captions) return undefined;
  const parsed = CaptionSettingsSchema.safeParse(sceneObj.captions);
  return parsed.success ? parsed.data : undefined;
}

function extractVoiceTimeline(project: ProjectRecord): VoiceTimeline | undefined {
  const sceneObj = parseSceneRecord(project);
  const rawTimeline =
    sceneObj?.timeline ?? extractVideoCode(project)?.meta?.timeline;
  if (!rawTimeline) return undefined;
  const parsed = VoiceTimelineSchema.safeParse(rawTimeline);
  return parsed.success ? parsed.data : undefined;
}

function extractMusicThumbnailUrl(project: ProjectRecord): string | null {
  const sceneObj = parseSceneRecord(project);
  if (!sceneObj || sceneObj.kind !== 'music') return null;
  if (!Array.isArray(sceneObj.musicSceneVisuals)) return null;
  for (const item of sceneObj.musicSceneVisuals) {
    const parsed = MusicSceneVisualSummarySchema.safeParse(item);
    if (parsed.success && parsed.data.thumbDataUrl) {
      return parsed.data.thumbDataUrl;
    }
  }
  return null;
}

function extractMusicExportSource(project: ProjectRecord): MusicExportSource | null {
  const sceneObj = parseSceneRecord(project);
  if (!sceneObj || sceneObj.kind !== 'music') return null;

  const trackRes = MusicTrackDataSchema.safeParse(sceneObj.music);
  const planRes = MusicVideoPlanSchema.safeParse(sceneObj.musicPlan);
  if (!trackRes.success || !planRes.success) return null;
  const trackAnalysis = trackRes.data.analysis;
  if (!trackAnalysis) return null;

  const lyricsRes = MusicLyricsDataSchema.safeParse(sceneObj.lyrics);
  const lengthRes = MusicLengthSettingSchema.safeParse(sceneObj.length);
  const summaries = Array.isArray(sceneObj.musicSceneVisuals)
    ? sceneObj.musicSceneVisuals
        .map((item) => MusicSceneVisualSummarySchema.safeParse(item))
        .filter((r) => r.success)
        .map((r) => r.data)
    : undefined;

  const ratio = sceneObj.ratio === '16:9' ? '16:9' : '9:16';
  const track = trackRes.data;
  const durationSec =
    lengthRes.success && lengthRes.data.mode === 'custom'
      ? Math.min(track.duration, Math.max(5, lengthRes.data.seconds))
      : track.duration;

  return {
    title: project.title,
    track,
    analysis: trackAnalysis,
    plan: planRes.data,
    beatMultiplier: track.beatMultiplier ?? 1,
    lyricTiming: lyricsRes.success ? lyricsRes.data.timing : [],
    lyricLanguage: lyricsRes.success ? lyricsRes.data.language : 'unknown',
    ratio,
    durationSec,
    sceneVisualSummaries: summaries,
  };
}

const PROFILE_TAB_SESSION_KEY = 'jexra_profile_tab_v1';
const VIRTUAL_BATCH_SIZE = 20;

let memoryProfileTab: ProfileTabKey | null = null;
const profileTabListeners = new Set<() => void>();

function subscribeProfileTab(callback: () => void) {
  profileTabListeners.add(callback);
  return () => {
    profileTabListeners.delete(callback);
  };
}

function getProfileTabSnapshot(): ProfileTabKey {
  try {
    if (typeof window !== 'undefined') {
      const urlTab = new URLSearchParams(window.location.search).get('tab');
      if (urlTab === 'skills' || urlTab === 'projects') {
        memoryProfileTab = urlTab;
        return urlTab;
      }
      const saved = window.sessionStorage?.getItem(PROFILE_TAB_SESSION_KEY);
      if (saved === 'skills' || saved === 'projects') {
        memoryProfileTab = saved;
        return saved;
      }
    }
  } catch {
    // Ignore sessionStorage errors in restricted frames
  }
  if (memoryProfileTab) return memoryProfileTab;
  return 'projects';
}

function getProfileTabServerSnapshot(): ProfileTabKey {
  return 'projects';
}

export function ProfileView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const projects = useAppStore((s) => s.projects);
  const projectsLoading = useAppStore((s) => s.projectsLoading);
  const skills = useAppStore((s) => s.skills);
  const skillsLoading = useAppStore((s) => s.skillsLoading);
  const draftSelectedSkillId = useAppStore((s) => s.draft.selectedSkillId);

  const setProfile = useAppStore((s) => s.setProfile);
  const setProjects = useAppStore((s) => s.setProjects);
  const setProjectsLoading = useAppStore((s) => s.setProjectsLoading);
  const setLastSaveError = useAppStore((s) => s.setLastSaveError);
  const prefillFromProject = useAppStore((s) => s.prefillFromProject);
  const setDraft = useAppStore((s) => s.setDraft);
  const addToast = useAppStore((s) => s.addToast);

  // Session-remembered tab (never triggers data reload on switch)
  const activeTab = useSyncExternalStore(
    subscribeProfileTab,
    getProfileTabSnapshot,
    getProfileTabServerSnapshot
  );

  const handleChangeTab = useCallback((tab: ProfileTabKey) => {
    memoryProfileTab = tab;
    try {
      window.sessionStorage?.setItem(PROFILE_TAB_SESSION_KEY, tab);
    } catch {
      // Ignore sessionStorage errors
    }
    profileTabListeners.forEach((listener) => listener());
  }, []);

  const [fetchError, setFetchError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [aspectFilter, setAspectFilter] = useState<'all' | AspectRatio>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const [menuProject, setMenuProject] = useState<ProjectRecord | null>(null);
  const [renameTarget, setRenameTarget] = useState<ProjectRecord | null>(null);
  const [savingRename, setSavingRename] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);

  const [initialLoaded, setInitialLoaded] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [exportCounts, setExportCounts] = useState<Record<string, string>>({});
  const [exportTarget, setExportTarget] = useState<{
    projectId: string;
    sceneDoc?: SceneDocument | null;
    videoCode?: GeneratedVideoCode | null;
    musicExport?: MusicExportSource | null;
    captionSettings?: CaptionSettings;
    timeline?: VoiceTimeline;
  } | null>(null);
  const [skillDetailsProject, setSkillDetailsProject] = useState<ProjectRecord | null>(null);

  // Existing Skill sheets state
  const [skillSheetOpen, setSkillSheetOpen] = useState(false);
  const [activeSkillFocusId, setActiveSkillFocusId] = useState<string | null>(null);
  const [skillUploadOpen, setSkillUploadOpen] = useState(false);
  const [replaceTargetSkill, setReplaceTargetSkill] = useState<SkillRecord | null>(null);

  const [visibleLimit, setVisibleLimit] = useState(VIRTUAL_BATCH_SIZE);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const generatingThumbsRef = useRef<Set<string>>(new Set());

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

  // Fetch projects once on mount + window focus / online (never on tab switch)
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
        const musicThumb = extractMusicThumbnailUrl(proj);
        if (musicThumb) {
          generatingThumbsRef.current.add(proj.id);
          await saveProjectThumbnail(proj.id, musicThumb).catch(() => undefined);
          if (!cancelled) {
            setThumbnails((prev) => ({ ...prev, [proj.id]: musicThumb }));
          }
          continue;
        }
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

  // Incremental reveal on scroll for large project lists
  useEffect(() => {
    if (activeTab !== 'projects') return;
    const el = loadMoreSentinelRef.current;
    if (!el || visibleLimit >= filteredProjects.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => Math.min(filteredProjects.length, prev + VIRTUAL_BATCH_SIZE));
        }
      },
      { rootMargin: '180px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [activeTab, visibleLimit, filteredProjects.length]);

  const unsyncedCount = useMemo(
    () => projects.filter((p) => p.unsynced).length,
    [projects]
  );

  const hasActiveFilters =
    statusFilter !== 'all' || aspectFilter !== 'all' || sortOrder !== 'newest';

  const displayName = profile?.name || user?.email?.split('@')[0] || 'Creator';
  const metadataAvatar =
    typeof user?.user_metadata?.avatar_url === 'string'
      ? user.user_metadata.avatar_url
      : null;
  const avatarUrl = profile?.avatar_url || metadataAvatar;

  const handleSaveName = useCallback(
    async (newName: string): Promise<boolean> => {
      if (!user) return false;
      try {
        const updated = await updateUserProfile(user.id, { name: newName });
        setProfile(updated);
        addToast({ type: 'success', title: 'Profile name updated' });
        return true;
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Update failed',
          message: err instanceof Error ? err.message : 'Could not update profile.',
        });
        return false;
      }
    },
    [user, setProfile, addToast]
  );

  const handleManualSync = useCallback(async () => {
    if (!user) return;
    setSyncingNow(true);
    await refreshProjects({ showLoader: false, attemptSync: true });
    setSyncingNow(false);
  }, [user, refreshProjects]);

  const handleRenameSubmit = useCallback(
    async (project: ProjectRecord, rawTitle: string) => {
      const trimmed = rawTitle.trim();
      if (!trimmed || trimmed === project.title) {
        setRenameTarget(null);
        return;
      }

      setSavingRename(true);
      try {
        const res = await renameUserProject(project, trimmed);
        setProjects(projects.map((p) => (p.id === project.id ? res.record : p)));
        setRenameTarget(null);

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
        setSavingRename(false);
      }
    },
    [projects, setProjects, setLastSaveError, addToast]
  );

  const handleDuplicateProject = useCallback(
    async (project: ProjectRecord) => {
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
    },
    [projects, thumbnails, setProjects, setLastSaveError, addToast]
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      if (!user) return;
      setDeleting(true);
      try {
        await deleteUserProject(user.id, projectId);
        setProjects(projects.filter((p) => p.id !== projectId));
        setDeleteTarget(null);
        addToast({ type: 'success', title: 'Project deleted' });
      } catch (err) {
        console.error('[JEXRA Delete Project Error]', err);
        addToast({
          type: 'error',
          title: 'Delete failed',
          message: err instanceof Error ? err.message : 'Could not delete project.',
        });
      } finally {
        setDeleting(false);
      }
    },
    [user, projects, setProjects, addToast]
  );

  const handleOpenProject = useCallback(
    (project: ProjectRecord) => {
      prefillFromProject(project);
      router.push('/new');
    },
    [prefillFromProject, router]
  );

  const handleExportAgain = useCallback(
    (project: ProjectRecord) => {
      const musicExport = extractMusicExportSource(project);
      if (musicExport) {
        setExportTarget({
          projectId: project.id,
          musicExport,
        });
        return;
      }

      const sceneObj = parseSceneRecord(project);
      if (sceneObj?.kind === 'music') {
        addToast({
          type: 'info',
          title: 'Generate video first',
          message: 'Opening project so you can generate your music video before exporting.',
        });
        handleOpenProject(project);
        return;
      }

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
      const captionSettings = extractCaptionSettings(project);
      const timeline = extractVoiceTimeline(project);
      setExportTarget({
        projectId: project.id,
        sceneDoc,
        videoCode,
        captionSettings,
        timeline,
      });
    },
    [addToast, handleOpenProject]
  );

  const handleDownloadSavedExport = useCallback(
    async (project: ProjectRecord) => {
      const exportId = exportCounts[project.id];
      if (!exportId) return;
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
    },
    [exportCounts, addToast]
  );

  const handleOpenAddSkill = useCallback(() => {
    setReplaceTargetSkill(null);
    setSkillUploadOpen(true);
  }, []);

  const handleOpenSkillRow = useCallback((skill: SkillRecord) => {
    setActiveSkillFocusId(skill.id);
    setSkillSheetOpen(true);
  }, []);

  return (
    <div
      className="max-w-3xl mx-auto space-y-5"
      style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
    >
      {/* 1. HEADER */}
      <ProfileHeader
        displayName={displayName}
        email={user?.email}
        avatarUrl={avatarUrl}
        unsyncedCount={unsyncedCount}
        syncingNow={syncingNow}
        onSaveName={handleSaveName}
        onManualSync={() => void handleManualSync()}
      />

      {/* 2. SEGMENTED TABS: [ Projects | Skills ] */}
      <ProfileTabs activeTab={activeTab} onChangeTab={handleChangeTab} />

      {/* 3. PROJECTS TAB PANEL */}
      <section
        role="tabpanel"
        id="profile-panel-projects"
        aria-labelledby="profile-tab-projects"
        hidden={activeTab !== 'projects'}
        className={activeTab === 'projects' ? 'space-y-4' : 'hidden'}
      >
        {/* Search + Compact Filter Row (only shown when projects exist) */}
        {projects.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  placeholder="Search projects..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] pl-10 pr-10 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setDebouncedQuery('');
                    }}
                    aria-label="Clear search"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-[var(--jx-text-3)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-xl"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                aria-expanded={filtersExpanded}
                aria-label="Toggle project filters"
                onClick={() => setFiltersExpanded((prev) => !prev)}
                className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-medium shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  filtersExpanded || hasActiveFilters
                    ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50 text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void refreshProjects({ showLoader: false, attemptSync: true })}
                disabled={syncingNow}
                aria-label="Refresh projects"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)] flex items-center justify-center shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {filtersExpanded && (
              <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 flex items-center gap-1.5 overflow-x-auto">
                {(['all', 'draft', 'ready', 'failed'] as const).map((status) => {
                  const active = statusFilter === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatusFilter(status)}
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-medium capitalize whitespace-nowrap shrink-0 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        active
                          ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50 text-[var(--jx-accent)] font-semibold'
                          : 'bg-transparent border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {status === 'all' ? 'All' : status}
                    </button>
                  );
                })}

                <div className="h-5 w-px bg-[var(--jx-border)] shrink-0 mx-0.5" />

                {(['all', '9:16', '16:9', '1:1', '4:5'] as const).map((aspect) => {
                  const active = aspectFilter === aspect;
                  return (
                    <button
                      key={aspect}
                      type="button"
                      onClick={() => setAspectFilter(aspect)}
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-medium whitespace-nowrap shrink-0 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        active
                          ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50 text-[var(--jx-accent)] font-semibold'
                          : 'bg-transparent border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {aspect === 'all' ? 'All Ratios' : aspect}
                    </button>
                  );
                })}

                <div className="h-5 w-px bg-[var(--jx-border)] shrink-0 mx-0.5" />

                <button
                  type="button"
                  onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
                  className="min-h-[44px] px-3 rounded-xl border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                  <span>{sortOrder === 'newest' ? 'Newest' : 'Oldest'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Remote Error Banner (if local cached projects still exist) */}
        {fetchError && projects.length > 0 && (
          <div
            role="alert"
            className="rounded-2xl bg-rose-500/10 border border-rose-500/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-500 dark:text-rose-400"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Sync error ({fetchError}). Showing cached projects.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void refreshProjects({ showLoader: true, attemptSync: true })}
              className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/15 font-semibold shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading / Error / Empty / 2-Column Project Grid */}
        {!initialLoaded || projectsLoading ? (
          <ProfileProjectsSkeleton />
        ) : fetchError && projects.length === 0 ? (
          <div className="rounded-2xl bg-[var(--jx-surface)] border border-rose-500/25 p-6 text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-rose-500 mx-auto" />
            <p className="text-sm font-semibold text-[var(--jx-text)]">
              Could not load projects
            </p>
            <p className="text-xs font-mono text-[var(--jx-text-3)] break-words">{fetchError}</p>
            <button
              type="button"
              onClick={() => void refreshProjects({ showLoader: true, attemptSync: true })}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Retry
            </button>
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-5 py-10 text-center space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center mx-auto">
              <Film className="w-5 h-5 text-[var(--jx-accent)]" />
            </div>
            <p className="text-xs sm:text-sm text-[var(--jx-text-2)] max-w-xs mx-auto leading-[1.6]">
              No videos yet. Turn an idea or script into your first motion video.
            </p>
            <Link
              href="/new"
              className="min-h-[44px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Plus className="w-4 h-4" />
              <span>Create your first video</span>
            </Link>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-5 py-9 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--jx-text)]">No matching projects</p>
            <p className="text-xs text-[var(--jx-text-2)]">
              Try clearing your search or filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setDebouncedQuery('');
                setAspectFilter('all');
                setStatusFilter('all');
                setSortOrder('newest');
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              {visibleProjects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  thumbnailUrl={thumbnails[project.id]}
                  isDuplicating={duplicatingId === project.id}
                  isMenuOpen={menuProject?.id === project.id}
                  onOpen={handleOpenProject}
                  onOpenMenu={setMenuProject}
                />
              ))}
            </div>

            {visibleLimit < filteredProjects.length && (
              <div ref={loadMoreSentinelRef} className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimit((prev) =>
                      Math.min(filteredProjects.length, prev + VIRTUAL_BATCH_SIZE)
                    )
                  }
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Load more ({filteredProjects.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. SKILLS TAB PANEL */}
      <section
        role="tabpanel"
        id="profile-panel-skills"
        aria-labelledby="profile-tab-skills"
        hidden={activeTab !== 'skills'}
        className={activeTab === 'skills' ? 'space-y-4' : 'hidden'}
      >
        <SkillsTabPanel
          skills={skills}
          skillsLoading={skillsLoading}
          onAddSkill={handleOpenAddSkill}
          onOpenSkill={handleOpenSkillRow}
        />
      </section>

      {/* PROJECT BOTTOM ACTION SHEETS */}
      <ProjectMenuSheet
        project={menuProject}
        hasSavedExport={Boolean(menuProject && exportCounts[menuProject.id])}
        hasSkillProvenance={Boolean(menuProject && extractSkillProvenance(menuProject))}
        isDuplicating={Boolean(menuProject && duplicatingId === menuProject.id)}
        onClose={() => setMenuProject(null)}
        onOpen={handleOpenProject}
        onDuplicate={(proj) => void handleDuplicateProject(proj)}
        onRename={(proj) => setRenameTarget(proj)}
        onExportAgain={handleExportAgain}
        onDownloadExport={(proj) => void handleDownloadSavedExport(proj)}
        onViewSkillDetails={(proj) => setSkillDetailsProject(proj)}
        onRequestDelete={(proj) => setDeleteTarget(proj)}
      />

      <DeleteProjectSheet
        project={deleteTarget}
        deleting={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={(id) => void handleDeleteProject(id)}
      />

      <RenameProjectSheet
        key={renameTarget?.id ?? 'none'}
        project={renameTarget}
        saving={savingRename}
        onCancel={() => setRenameTarget(null)}
        onSubmit={(proj, title) => void handleRenameSubmit(proj, title)}
      />

      {/* EXPORT MODAL */}
      {exportTarget && (
        <ExportModal
          open={Boolean(exportTarget)}
          projectId={exportTarget.projectId}
          sceneDoc={exportTarget.sceneDoc}
          videoCode={exportTarget.videoCode}
          musicExport={exportTarget.musicExport}
          captionSettings={exportTarget.captionSettings}
          timeline={exportTarget.timeline}
          onClose={() => setExportTarget(null)}
          onExportSaved={() => void refreshLocalMetadata()}
        />
      )}

      {/* EXISTING SKILL PROVENANCE MODAL */}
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

      {/* EXISTING SKILL SHEETS (open/manage + upload/replace) */}
      {skillSheetOpen && (
        <SkillSheet
          open={skillSheetOpen}
          selectedSkillId={activeSkillFocusId ?? draftSelectedSkillId ?? null}
          onSelectSkill={(id) => {
            setDraft({ selectedSkillId: id });
            if (id) {
              router.push('/new');
            }
          }}
          onUploadSkill={() => {
            setSkillSheetOpen(false);
            setReplaceTargetSkill(null);
            setSkillUploadOpen(true);
          }}
          onReplaceSkillFile={(skill) => {
            setSkillSheetOpen(false);
            setReplaceTargetSkill(skill);
            setSkillUploadOpen(true);
          }}
          onClose={() => setSkillSheetOpen(false)}
        />
      )}

      {skillUploadOpen && (
        <SkillUploadSheet
          key={replaceTargetSkill?.id ?? 'new'}
          open={skillUploadOpen}
          replaceSkill={replaceTargetSkill}
          onSaved={(saved) => {
            setDraft({ selectedSkillId: saved.id });
          }}
          onClose={() => {
            setSkillUploadOpen(false);
            setReplaceTargetSkill(null);
          }}
        />
      )}
    </div>
  );
}
