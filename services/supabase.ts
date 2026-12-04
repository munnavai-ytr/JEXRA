import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Profile,
  ProjectRecord,
  SkillRecord,
  SkillSyncStatus,
} from '@/lib/types';
import {
  generateSkillId,
  normalizeSkillCategory,
  normalizeSkillPlatform,
} from '@/lib/skills';
import { mergeSkillsLww, normalizeSkillRecord } from '@/lib/skillsSync';

const RUNTIME_URL_KEY = 'jexra_runtime_supabase_url';
const RUNTIME_ANON_KEY = 'jexra_runtime_supabase_anon_key';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

function sanitizeSupabaseUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost')) {
      return parsed.origin;
    }
    return '';
  } catch {
    return '';
  }
}

export function getSupabaseConfig(): {
  url: string;
  anonKey: string;
  source: 'env' | 'runtime' | 'missing';
} {
  const envUrl = sanitizeSupabaseUrl(process.env.VITE_SUPABASE_URL || '');
  const envAnon = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (envUrl && envAnon) {
    return { url: envUrl, anonKey: envAnon, source: 'env' };
  }

  if (typeof window !== 'undefined') {
    const runtimeUrl = sanitizeSupabaseUrl(window.localStorage.getItem(RUNTIME_URL_KEY) || '');
    const runtimeAnon = (window.localStorage.getItem(RUNTIME_ANON_KEY) || '').trim();
    if (runtimeUrl && runtimeAnon) {
      return { url: runtimeUrl, anonKey: runtimeAnon, source: 'runtime' };
    }
  }

  return { url: '', anonKey: '', source: 'missing' };
}

export function hasSupabaseEnv(): boolean {
  const cfg = getSupabaseConfig();
  return Boolean(cfg.url && cfg.anonKey);
}

export function setRuntimeSupabaseConfig(url: string, anonKey: string): void {
  const cleanUrl = sanitizeSupabaseUrl(url);
  const cleanAnon = anonKey.trim();
  if (!cleanUrl) {
    throw new Error('Please enter a valid https:// Supabase project URL.');
  }
  if (cleanAnon.length < 20) {
    throw new Error('Please enter a valid Supabase anon public key.');
  }
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(RUNTIME_URL_KEY, cleanUrl);
    window.localStorage.setItem(RUNTIME_ANON_KEY, cleanAnon);
  }
  cachedClient = null;
  cachedSignature = '';
}

export function clearRuntimeSupabaseConfig(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(RUNTIME_URL_KEY);
    window.localStorage.removeItem(RUNTIME_ANON_KEY);
  }
  cachedClient = null;
  cachedSignature = '';
}

export function getSupabaseClient(): SupabaseClient | null {
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) return null;

  const sig = `${url}::${anonKey}`;
  if (cachedClient && cachedSignature === sig) {
    return cachedClient;
  }

  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedSignature = sig;
  return cachedClient;
}

export async function fetchUserProfile(userId: string, fallbackEmail?: string): Promise<Profile | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('profiles')
    .select('id, name, avatar_url')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  if (data) {
    return data as Profile;
  }

  // Create profile row automatically if it does not yet exist
  const defaultName = fallbackEmail ? fallbackEmail.split('@')[0] : 'Creator';
  const { data: inserted, error: insertError } = await supabase
    .from('profiles')
    .upsert({ id: userId, name: defaultName, avatar_url: null }, { onConflict: 'id' })
    .select('id, name, avatar_url')
    .single();

  if (insertError) {
    // Graceful fallback if RLS prevents client upsert
    return { id: userId, name: defaultName, avatar_url: null };
  }

  return inserted as Profile;
}

export async function updateUserProfile(
  userId: string,
  updates: { name?: string; avatar_url?: string | null }
): Promise<Profile> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured.');

  const { data, error } = await supabase
    .from('profiles')
    .upsert(
      {
        id: userId,
        ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
        ...(updates.avatar_url !== undefined ? { avatar_url: updates.avatar_url } : {}),
      },
      { onConflict: 'id' }
    )
    .select('id, name, avatar_url')
    .single();

  if (error) throw new Error(error.message);
  return data as Profile;
}

export interface SupabaseErrorDetails {
  code: string;
  message: string;
  formatted: string;
}

export class SupabaseRequestError extends Error {
  code: string;
  details?: string;
  hint?: string;

  constructor(message: string, code = 'SUPABASE_ERR', details?: string, hint?: string) {
    super(message);
    this.name = 'SupabaseRequestError';
    this.code = code;
    this.details = details;
    this.hint = hint;
  }
}

export function extractSupabaseError(err: unknown): SupabaseErrorDetails {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
    const code = typeof rec.code === 'string' && rec.code ? rec.code : 'ERR';
    const message =
      typeof rec.message === 'string' && rec.message
        ? rec.message
        : err instanceof Error
          ? err.message
          : 'Unknown Supabase error';
    return {
      code,
      message,
      formatted: `${code}: ${message}`,
    };
  }
  const fallback = typeof err === 'string' ? err : 'Unknown Supabase error';
  return { code: 'ERR', message: fallback, formatted: `ERR: ${fallback}` };
}

function throwLoggedSupabaseError(context: string, err: unknown): never {
  console.error(`[JEXRA Supabase] ${context}`, err);
  const info = extractSupabaseError(err);
  const rec = (err && typeof err === 'object' ? err : {}) as {
    details?: string;
    hint?: string;
  };
  throw new SupabaseRequestError(info.message, info.code, rec.details, rec.hint);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRemoteProjectId(id?: string): id is string {
  return Boolean(id && UUID_REGEX.test(id));
}

async function resolveAuthenticatedUserId(supabase: SupabaseClient): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    throwLoggedSupabaseError('auth.getUser', error);
  }
  const userId = data.user?.id;
  if (!userId) {
    throw new SupabaseRequestError(
      'No active authenticated user session found.',
      'AUTH_SESSION_MISSING'
    );
  }
  return userId;
}

export function toDbDurationInteger(duration: string | number | null | undefined): number {
  if (typeof duration === 'number' && Number.isFinite(duration)) {
    return Math.max(0, Math.round(duration));
  }
  if (typeof duration === 'string') {
    const trimmed = duration.trim().toLowerCase();
    if (trimmed === 'auto' || trimmed === '') return 0;
    const parsed = parseInt(trimmed, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 30;
}

export function formatDbDurationDisplay(duration: string | number | null | undefined): string {
  if (typeof duration === 'number') {
    return duration <= 0 ? 'auto' : `${Math.round(duration)}s`;
  }
  if (typeof duration === 'string') {
    const trimmed = duration.trim();
    if (!trimmed) return 'auto';
    if (/^-?\d+$/.test(trimmed)) {
      return Number(trimmed) <= 0 ? 'auto' : `${trimmed}s`;
    }
    return trimmed;
  }
  return 'auto';
}

function normalizeProjectRow(row: Record<string, unknown>): ProjectRecord {
  return {
    ...(row as unknown as ProjectRecord),
    duration: formatDbDurationDisplay(row.duration as string | number | null | undefined),
  };
}

export async function fetchUserProjects(fallbackUserId?: string): Promise<ProjectRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new SupabaseRequestError('Supabase is not configured.', 'SUPABASE_NOT_CONFIGURED');
  }

  let userId = fallbackUserId;
  try {
    userId = await resolveAuthenticatedUserId(supabase);
  } catch (err) {
    if (!userId) throw err;
  }

  const { data, error } = await supabase
    .from('projects')
    .select('id, user_id, title, mode, aspect, duration, model, scene, status, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    throwLoggedSupabaseError('fetchUserProjects', error);
  }
  return (data ?? []).map((row) => normalizeProjectRow(row as Record<string, unknown>));
}

export type ProjectWritePayload = {
  id?: string;
  title: string;
  mode: ProjectRecord['mode'];
  aspect: ProjectRecord['aspect'];
  duration: string | number;
  model: string | null;
  scene: ProjectRecord['scene'];
  status: ProjectRecord['status'];
};

export async function saveProjectDraft(
  _legacyUserId: string,
  payload: ProjectWritePayload
): Promise<ProjectRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new SupabaseRequestError('Supabase is not configured.', 'SUPABASE_NOT_CONFIGURED');
  }

  // Always obtain user_id directly from supabase.auth.getUser()
  const authUserId = await resolveAuthenticatedUserId(supabase);

  // Strict column whitelist matching projects table:
  // (id, user_id, title, mode, aspect, duration, model, scene, status, created_at)
  const dbColumns = {
    user_id: authUserId,
    title: payload.title,
    mode: payload.mode,
    aspect: payload.aspect,
    duration: toDbDurationInteger(payload.duration),
    model: payload.model,
    scene: payload.scene,
    status: payload.status,
  };

  if (isRemoteProjectId(payload.id)) {
    const { data, error } = await supabase
      .from('projects')
      .upsert({ id: payload.id, ...dbColumns }, { onConflict: 'id' })
      .select('id, user_id, title, mode, aspect, duration, model, scene, status, created_at')
      .single();

    if (error) {
      throwLoggedSupabaseError('saveProjectDraft.upsert', error);
    }
    return normalizeProjectRow(data as Record<string, unknown>);
  }

  const { data, error } = await supabase
    .from('projects')
    .insert(dbColumns)
    .select('id, user_id, title, mode, aspect, duration, model, scene, status, created_at')
    .single();

  if (error) {
    throwLoggedSupabaseError('saveProjectDraft.insert', error);
  }
  return normalizeProjectRow(data as Record<string, unknown>);
}

export async function saveProjectWithLocalMirror(
  fallbackUserId: string,
  payload: ProjectWritePayload
): Promise<{
  record: ProjectRecord;
  synced: boolean;
  error?: SupabaseErrorDetails;
}> {
  const {
    saveLocalProject,
    deleteLocalProject,
    migrateExportsProjectId,
  } = await import('@/lib/cryptoVault');

  const supabase = getSupabaseClient();
  let effectiveUserId = fallbackUserId;
  if (supabase) {
    try {
      const { data } = await supabase.auth.getUser();
      if (data.user?.id) effectiveUserId = data.user.id;
    } catch {
      // Keep fallbackUserId for local mirror
    }
  }

  const localId = payload.id || `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  const localSnapshot = {
    id: localId,
    user_id: effectiveUserId,
    title: payload.title,
    mode: payload.mode,
    aspect: payload.aspect,
    duration: formatDbDurationDisplay(payload.duration),
    model: payload.model,
    scene: payload.scene,
    status: payload.status,
    created_at: nowIso,
    synced: false,
    updatedAt: nowIso,
  };

  await saveLocalProject(localSnapshot);

  try {
    const saved = await saveProjectDraft(effectiveUserId, payload);
    if (localId !== saved.id) {
      await deleteLocalProject(localId);
      await migrateExportsProjectId(localId, saved.id);
    }
    await saveLocalProject({
      ...saved,
      synced: true,
      updatedAt: new Date().toISOString(),
    });
    return {
      record: { ...saved, unsynced: false },
      synced: true,
    };
  } catch (err) {
    const info = extractSupabaseError(err);
    await saveLocalProject({
      ...localSnapshot,
      synced: false,
      syncError: info.formatted,
      updatedAt: new Date().toISOString(),
    });
    return {
      record: {
        id: localSnapshot.id,
        user_id: localSnapshot.user_id,
        title: localSnapshot.title,
        mode: localSnapshot.mode,
        aspect: localSnapshot.aspect,
        duration: localSnapshot.duration,
        model: localSnapshot.model,
        scene: localSnapshot.scene,
        status: localSnapshot.status,
        created_at: localSnapshot.created_at,
        unsynced: true,
        syncError: info.formatted,
      },
      synced: false,
      error: info,
    };
  }
}

export async function syncUnsyncedProjects(userId: string): Promise<{
  syncedCount: number;
  failedCount: number;
  lastError: SupabaseErrorDetails | null;
}> {
  const {
    loadLocalProjects,
    saveLocalProject,
    deleteLocalProject,
    migrateExportsProjectId,
  } = await import('@/lib/cryptoVault');

  const localRows = await loadLocalProjects(userId);
  const pending = localRows.filter((row) => !row.synced);

  let syncedCount = 0;
  let failedCount = 0;
  let lastError: SupabaseErrorDetails | null = null;

  for (const row of pending) {
    try {
      const saved = await saveProjectDraft(userId, {
        id: isRemoteProjectId(row.id) ? row.id : undefined,
        title: row.title,
        mode: row.mode,
        aspect: row.aspect,
        duration: row.duration,
        model: row.model,
        scene: row.scene,
        status: row.status,
      });

      if (row.id !== saved.id) {
        await deleteLocalProject(row.id);
        await migrateExportsProjectId(row.id, saved.id);
      }

      await saveLocalProject({
        ...saved,
        synced: true,
        updatedAt: new Date().toISOString(),
      });
      syncedCount += 1;
    } catch (err) {
      failedCount += 1;
      lastError = extractSupabaseError(err);
      await saveLocalProject({
        ...row,
        synced: false,
        syncError: lastError.formatted,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  return { syncedCount, failedCount, lastError };
}

export async function fetchAndMergeUserProjects(userId: string): Promise<{
  projects: ProjectRecord[];
  remoteError: SupabaseErrorDetails | null;
}> {
  const { loadLocalProjects, saveLocalProject } = await import('@/lib/cryptoVault');
  const localRows = await loadLocalProjects(userId);
  const localMap = new Map(localRows.map((r) => [r.id, r]));

  try {
    const remoteRows = await fetchUserProjects(userId);
    const mergedMap = new Map<string, ProjectRecord>();

    for (const remote of remoteRows) {
      const localMatch = localMap.get(remote.id);
      if (localMatch && !localMatch.synced) {
        mergedMap.set(remote.id, {
          ...localMatch,
          unsynced: true,
          syncError: localMatch.syncError,
        });
      } else {
        mergedMap.set(remote.id, { ...remote, unsynced: false });
        await saveLocalProject({
          ...remote,
          synced: true,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    for (const localRow of localRows) {
      if (!mergedMap.has(localRow.id)) {
        if (!localRow.synced) {
          mergedMap.set(localRow.id, {
            ...localRow,
            unsynced: true,
            syncError: localRow.syncError,
          });
        }
      }
    }

    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    return { projects: sorted, remoteError: null };
  } catch (err) {
    const remoteError = extractSupabaseError(err);
    const fallback = localRows
      .map((r) => ({ ...r, unsynced: !r.synced, syncError: r.syncError }))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return { projects: fallback, remoteError };
  }
}

export async function renameUserProject(
  project: ProjectRecord,
  newTitle: string
): Promise<{ record: ProjectRecord; synced: boolean; error?: SupabaseErrorDetails }> {
  const trimmed = newTitle.trim();
  if (!trimmed) {
    throw new SupabaseRequestError('Title cannot be empty.', 'VALIDATION_ERROR');
  }
  return saveProjectWithLocalMirror(project.user_id, {
    id: project.id,
    title: trimmed,
    mode: project.mode,
    aspect: project.aspect,
    duration: project.duration,
    model: project.model,
    scene: project.scene,
    status: project.status,
  });
}

export async function duplicateUserProject(
  project: ProjectRecord
): Promise<{ record: ProjectRecord; synced: boolean; error?: SupabaseErrorDetails }> {
  return saveProjectWithLocalMirror(project.user_id, {
    title: `${project.title} (Copy)`,
    mode: project.mode,
    aspect: project.aspect,
    duration: project.duration,
    model: project.model,
    scene: project.scene,
    status: project.status,
  });
}

export async function deleteUserProject(userId: string, projectId: string): Promise<void> {
  const { deleteLocalProject, deleteProjectThumbnail } = await import('@/lib/cryptoVault');

  await deleteLocalProject(projectId);
  await deleteProjectThumbnail(projectId);

  if (!isRemoteProjectId(projectId)) {
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new SupabaseRequestError('Supabase is not configured.', 'SUPABASE_NOT_CONFIGURED');
  }

  const authUserId = await resolveAuthenticatedUserId(supabase).catch(() => userId);

  const { error } = await supabase
    .from('projects')
    .delete()
    .eq('id', projectId)
    .eq('user_id', authUserId);

  if (error) {
    throwLoggedSupabaseError('deleteUserProject', error);
  }
}

export async function testSupabaseProjectRoundTrip(): Promise<{
  ok: boolean;
  userId: string | null;
  sessionStatus: string;
  insertedId?: string;
  code?: string;
  message: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      userId: null,
      sessionStatus: 'Supabase not configured',
      code: 'SUPABASE_NOT_CONFIGURED',
      message: 'Supabase URL or anon key is missing.',
    };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const sessionStatus = sessionData.session ? 'Active session' : 'No active session';

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user?.id) {
    const info = userError ? extractSupabaseError(userError) : { code: 'AUTH_NO_USER', message: 'No user returned by auth.getUser()' };
    return {
      ok: false,
      userId: null,
      sessionStatus,
      code: info.code,
      message: info.message,
    };
  }

  const userId = userData.user.id;
  const dummyPayload = {
    user_id: userId,
    title: `__jexra_test_${Date.now()}`,
    mode: 'idea',
    aspect: '9:16',
    duration: 15,
    model: null,
    scene: { prompt: 'Debug insert/delete connectivity test' },
    status: 'draft',
  };

  const { data: inserted, error: insertError } = await supabase
    .from('projects')
    .insert(dummyPayload)
    .select('id')
    .single();

  if (insertError || !inserted?.id) {
    console.error('[JEXRA Debug Test Insert Error]', insertError);
    const info = extractSupabaseError(insertError);
    return {
      ok: false,
      userId,
      sessionStatus,
      code: info.code,
      message: `Insert failed (${info.code}): ${info.message}`,
    };
  }

  const { error: deleteError } = await supabase
    .from('projects')
    .delete()
    .eq('id', inserted.id)
    .eq('user_id', userId);

  if (deleteError) {
    console.error('[JEXRA Debug Test Delete Error]', deleteError);
    const info = extractSupabaseError(deleteError);
    return {
      ok: false,
      userId,
      sessionStatus,
      insertedId: inserted.id,
      code: info.code,
      message: `Insert succeeded (${inserted.id}) but cleanup delete failed (${info.code}): ${info.message}`,
    };
  }

  return {
    ok: true,
    userId,
    sessionStatus,
    insertedId: inserted.id,
    message: `Insert and delete succeeded for row ${inserted.id}.`,
  };
}

// ============================================================================
// Skills Cloud Sync (Local-first + LWW Tombstone Mirror)
// ============================================================================

function mapRemoteSkillRow(row: Record<string, unknown>): SkillRecord {
  const createdAt =
    typeof row.created_at === 'string' && row.created_at
      ? row.created_at
      : new Date().toISOString();
  const updatedAt =
    typeof row.updated_at === 'string' && row.updated_at ? row.updated_at : createdAt;

  return normalizeSkillRecord({
    id: String(row.id),
    userId: typeof row.user_id === 'string' ? row.user_id : null,
    name: typeof row.name === 'string' ? row.name : '',
    description: typeof row.description === 'string' ? row.description : '',
    category: normalizeSkillCategory(row.category),
    targetPlatform: normalizeSkillPlatform(row.target_platform),
    polishingPrompt:
      typeof row.polishing_prompt === 'string' ? row.polishing_prompt : '',
    createdAt,
    updatedAt,
    deleted: Boolean(row.deleted),
    synced: true,
  });
}

export async function fetchUserSkills(fallbackUserId?: string): Promise<SkillRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new SupabaseRequestError('Supabase is not configured.', 'SUPABASE_NOT_CONFIGURED');
  }

  let userId = fallbackUserId;
  try {
    userId = await resolveAuthenticatedUserId(supabase);
  } catch (err) {
    if (!userId) throw err;
  }

  const { data, error } = await supabase
    .from('skills')
    .select(
      'id, user_id, name, description, category, target_platform, polishing_prompt, created_at, updated_at, deleted'
    )
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) {
    throwLoggedSupabaseError('fetchUserSkills', error);
  }

  return (data ?? []).map((row) => mapRemoteSkillRow(row as Record<string, unknown>));
}

export async function upsertUserSkill(skill: SkillRecord): Promise<SkillRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new SupabaseRequestError('Supabase is not configured.', 'SUPABASE_NOT_CONFIGURED');
  }

  const authUserId = await resolveAuthenticatedUserId(supabase);
  const safeId = isRemoteProjectId(skill.id) ? skill.id : generateSkillId();
  const normalized = normalizeSkillRecord(skill);

  const dbColumns = {
    id: safeId,
    user_id: authUserId,
    name: normalized.name,
    description: normalized.description,
    category: normalized.category,
    target_platform: normalized.targetPlatform,
    polishing_prompt: normalized.polishingPrompt,
    created_at: normalized.createdAt,
    updated_at: normalized.updatedAt,
    deleted: Boolean(normalized.deleted),
  };

  const { data, error } = await supabase
    .from('skills')
    .upsert(dbColumns, { onConflict: 'id' })
    .select(
      'id, user_id, name, description, category, target_platform, polishing_prompt, created_at, updated_at, deleted'
    )
    .single();

  if (error) {
    throwLoggedSupabaseError('upsertUserSkill', error);
  }

  return mapRemoteSkillRow(data as Record<string, unknown>);
}

export async function saveSkillWithLocalMirror(
  userId: string | null | undefined,
  skill: SkillRecord
): Promise<{
  record: SkillRecord;
  syncStatus: SkillSyncStatus;
  error?: SupabaseErrorDetails;
}> {
  const { saveLocalSkill, deleteLocalSkillHard } = await import('@/lib/cryptoVault');
  const localRecord: SkillRecord = normalizeSkillRecord({
    ...skill,
    userId: userId || skill.userId || 'guest',
    synced: false,
    syncError: undefined,
  });

  await saveLocalSkill(localRecord);

  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!userId || !hasSupabaseEnv() || !online) {
    return {
      record: localRecord,
      syncStatus: 'local',
    };
  }

  try {
    const saved = await upsertUserSkill(localRecord);
    if (saved.id !== localRecord.id) {
      await deleteLocalSkillHard(localRecord.id);
    }
    const syncedRecord: SkillRecord = { ...saved, synced: true, syncError: undefined };
    await saveLocalSkill(syncedRecord);
    return {
      record: syncedRecord,
      syncStatus: 'synced',
    };
  } catch (err) {
    const info = extractSupabaseError(err);
    const failedRecord: SkillRecord = {
      ...localRecord,
      synced: false,
      syncError: info.formatted,
    };
    await saveLocalSkill(failedRecord);
    return {
      record: failedRecord,
      syncStatus: 'error',
      error: info,
    };
  }
}

export async function syncUserSkillsWithLocalMirror(
  userId?: string | null
): Promise<{
  activeSkills: SkillRecord[];
  syncStatus: SkillSyncStatus;
  error?: SupabaseErrorDetails;
}> {
  const { loadLocalSkillsRaw, saveLocalSkillsBulk, deleteLocalSkillHard } = await import(
    '@/lib/cryptoVault'
  );
  const localRaw = await loadLocalSkillsRaw(userId);
  const localActive = localRaw.filter((s) => !s.deleted);

  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!userId || !hasSupabaseEnv() || !online) {
    return {
      activeSkills: localActive,
      syncStatus: 'local',
    };
  }

  try {
    const remoteRows = await fetchUserSkills(userId);
    const { mergedAll, toPush } = mergeSkillsLww(localRaw, remoteRows);

    const updatedById = new Map<string, SkillRecord>(mergedAll.map((s) => [s.id, s]));
    let lastPushError: SupabaseErrorDetails | undefined;

    for (const item of toPush) {
      try {
        const pushed = await upsertUserSkill({ ...item, userId });
        if (pushed.id !== item.id) {
          await deleteLocalSkillHard(item.id);
          updatedById.delete(item.id);
        }
        updatedById.set(pushed.id, { ...pushed, synced: true, syncError: undefined });
      } catch (err) {
        lastPushError = extractSupabaseError(err);
        updatedById.set(item.id, {
          ...item,
          userId,
          synced: false,
          syncError: lastPushError.formatted,
        });
      }
    }

    const finalAll = Array.from(updatedById.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    await saveLocalSkillsBulk(finalAll);

    const activeSkills = finalAll.filter((s) => !s.deleted);
    return {
      activeSkills,
      syncStatus: lastPushError ? 'error' : 'synced',
      error: lastPushError,
    };
  } catch (err) {
    const info = extractSupabaseError(err);
    return {
      activeSkills: localActive,
      syncStatus: 'error',
      error: info,
    };
  }
}

