import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Profile, ProjectRecord } from '@/lib/types';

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

export async function fetchUserProjects(userId: string): Promise<ProjectRecord[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured.');

  const { data, error } = await supabase
    .from('projects')
    .select('id, user_id, title, mode, aspect, duration, model, scene, status, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as ProjectRecord[];
}

export async function saveProjectDraft(
  userId: string,
  payload: Omit<ProjectRecord, 'id' | 'user_id' | 'created_at'> & { id?: string }
): Promise<ProjectRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured.');

  if (payload.id) {
    const { data, error } = await supabase
      .from('projects')
      .update({
        title: payload.title,
        mode: payload.mode,
        aspect: payload.aspect,
        duration: payload.duration,
        model: payload.model,
        scene: payload.scene,
        status: payload.status,
      })
      .eq('id', payload.id)
      .eq('user_id', userId)
      .select('id, user_id, title, mode, aspect, duration, model, scene, status, created_at')
      .single();

    if (error) throw new Error(error.message);
    return data as ProjectRecord;
  }

  const { data, error } = await supabase
    .from('projects')
    .insert({
      user_id: userId,
      title: payload.title,
      mode: payload.mode,
      aspect: payload.aspect,
      duration: payload.duration,
      model: payload.model,
      scene: payload.scene,
      status: payload.status,
    })
    .select('id, user_id, title, mode, aspect, duration, model, scene, status, created_at')
    .single();

  if (error) throw new Error(error.message);
  return data as ProjectRecord;
}

export async function deleteUserProject(userId: string, projectId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured.');

  const { error } = await supabase
    .from('projects')
    .delete()
    .eq('id', projectId)
    .eq('user_id', userId);

  if (error) throw new Error(error.message);
}
