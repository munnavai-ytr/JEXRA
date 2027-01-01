export type ProjectKind = 'video' | 'music';
export type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5';
export type DurationPreset = 'auto' | '15s' | '30s' | '60s' | 'custom';
export type ProjectMode = 'idea' | 'script' | 'upload';
export type ProjectStatus = 'draft' | 'queued' | 'processing' | 'ready' | 'failed';
export type VideoResolution = '480p' | '720p' | '1080p';
export type VideoFps = 24 | 30;
export type ThemePreference = 'dark' | 'light' | 'system';

export interface Profile {
  id: string;
  name: string | null;
  avatar_url: string | null;
}

export type ProjectSceneData = Record<string, unknown>;

export interface ProjectRecord {
  id: string;
  user_id: string;
  title: string;
  mode: ProjectMode;
  aspect: AspectRatio;
  duration: string;
  model: string | null;
  scene: ProjectSceneData | string | null;
  status: ProjectStatus;
  created_at: string;
  unsynced?: boolean;
  syncError?: string;
}

export function readProjectScene(p: ProjectRecord): Record<string, unknown> {
  if (!p.scene) return {};
  if (typeof p.scene === 'string') {
    try {
      const parsed: unknown = JSON.parse(p.scene);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }
  if (typeof p.scene === 'object' && !Array.isArray(p.scene)) {
    return p.scene as Record<string, unknown>;
  }
  return {};
}

export function getProjectKind(p: ProjectRecord): ProjectKind {
  const scene = readProjectScene(p);
  return scene.kind === 'music' ? 'music' : 'video';
}

export interface SaveErrorInfo {
  code?: string;
  message: string;
  timestamp: string;
}

export interface RecentAccount {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  lastUsedAt: string;
}

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message?: string;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
  groupKey?: string;
}

export interface AppSettings {
  defaultResolution: VideoResolution;
  defaultFps: VideoFps;
  lowEndMode: boolean;
  lowEndAutoDetected: boolean;
  theme: ThemePreference;
}
