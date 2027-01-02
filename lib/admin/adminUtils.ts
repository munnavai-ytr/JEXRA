export const MAX_BACKUP_PASSWORD_ATTEMPTS = 5;
export const BACKUP_PASSWORD_LOCKOUT_MS = 60_000;

export interface BackupPasswordThrottleState {
  failedAttempts: number;
  lockedUntilMs: number | null;
}

export function createInitialThrottleState(): BackupPasswordThrottleState {
  return { failedAttempts: 0, lockedUntilMs: null };
}

export function getRemainingLockoutSeconds(
  state: BackupPasswordThrottleState,
  nowMs = Date.now()
): number {
  if (!state.lockedUntilMs) return 0;
  const diff = state.lockedUntilMs - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / 1000);
}

export function recordBackupPasswordFailure(
  state: BackupPasswordThrottleState,
  nowMs = Date.now()
): BackupPasswordThrottleState {
  const activeFailed =
    state.lockedUntilMs !== null && state.lockedUntilMs <= nowMs
      ? 0
      : state.failedAttempts;
  const nextFailed = activeFailed + 1;
  if (nextFailed >= MAX_BACKUP_PASSWORD_ATTEMPTS) {
    return {
      failedAttempts: 0,
      lockedUntilMs: nowMs + BACKUP_PASSWORD_LOCKOUT_MS,
    };
  }
  return {
    failedAttempts: nextFailed,
    lockedUntilMs: null,
  };
}

export interface AdminUserOverview {
  id: string;
  displayName: string;
  createdAt: string | null;
  lastSignInAt: string | null;
  isAnonymous: boolean;
  projectCount: number;
  errorCount: number;
}

export function normalizeAdminUserOverviewRow(
  raw: Record<string, unknown>
): AdminUserOverview {
  const id = String(raw.id ?? raw.user_id ?? '');
  const rawName =
    typeof raw.display_name === 'string'
      ? raw.display_name
      : typeof raw.name === 'string'
        ? raw.name
        : '';
  const isAnonymous =
    typeof raw.is_anonymous === 'boolean'
      ? raw.is_anonymous
      : Boolean(raw.anonymous);
  const cleanName = rawName.trim();
  const displayName =
    cleanName && cleanName.toLowerCase() !== 'creator'
      ? cleanName
      : isAnonymous
        ? 'Anonymous'
        : cleanName || 'Creator';

  return {
    id,
    displayName,
    createdAt:
      typeof raw.created_at === 'string' ? raw.created_at : null,
    lastSignInAt:
      typeof raw.last_sign_in_at === 'string'
        ? raw.last_sign_in_at
        : typeof raw.last_sign_in === 'string'
          ? raw.last_sign_in
          : null,
    isAnonymous,
    projectCount: Number(raw.project_count ?? raw.projects_count ?? 0) || 0,
    errorCount: Number(raw.error_count ?? raw.errors_count ?? 0) || 0,
  };
}

export interface AdminErrorLogRow {
  id: string;
  created_at: string;
  user_id: string | null;
  level: string;
  source: string;
  message: string;
  detail: Record<string, unknown> | null;
  app_version: string | null;
  reviewed?: boolean | null;
}

export interface ErrorTrendSummary {
  errorsLast24h: number;
  errorsPrev24h: number;
  delta24h: number;
  switchesLast24h: number;
}

export function computeErrorTrendSummary(
  logs: AdminErrorLogRow[],
  nowMs = Date.now()
): ErrorTrendSummary {
  const dayMs = 24 * 60 * 60 * 1000;
  const cutoff24h = nowMs - dayMs;
  const cutoff48h = nowMs - 2 * dayMs;

  let errorsLast24h = 0;
  let errorsPrev24h = 0;
  let switchesLast24h = 0;

  for (const row of logs) {
    const ts = new Date(row.created_at).getTime();
    if (!Number.isFinite(ts)) continue;
    if (row.source === 'model_health') {
      if (ts >= cutoff24h) switchesLast24h += 1;
      continue;
    }
    if (row.level === 'error' || row.level === 'warn') {
      if (ts >= cutoff24h) {
        errorsLast24h += 1;
      } else if (ts >= cutoff48h) {
        errorsPrev24h += 1;
      }
    }
  }

  return {
    errorsLast24h,
    errorsPrev24h,
    delta24h: errorsLast24h - errorsPrev24h,
    switchesLast24h,
  };
}

export function truncateUuid(uuid: string | null | undefined): string {
  if (!uuid) return '—';
  if (uuid.length <= 14) return uuid;
  return `${uuid.slice(0, 8)}...${uuid.slice(-4)}`;
}

export function formatAdminTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
