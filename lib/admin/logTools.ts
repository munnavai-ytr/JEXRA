import type { AdminErrorLogRow } from './adminUtils.ts';

export const MAX_IN_MEMORY_LOGS = 300;
export const MAX_GROUP_EXPANDED_ROWS = 20;
export const MAX_DETAIL_COPY_BYTES = 4096;

export function extractLogCode(row: AdminErrorLogRow): string {
  const d = row.detail;
  if (d && typeof d === 'object') {
    const c = (d as Record<string, unknown>).code;
    if (typeof c === 'string' && c.trim()) return c.trim().slice(0, 60);
    const kind = (d as Record<string, unknown>).kind;
    if (typeof kind === 'string' && kind.trim()) return kind.trim().slice(0, 60);
  }
  return '';
}

export function extractLogProvider(row: AdminErrorLogRow): string {
  const d = row.detail;
  if (d && typeof d === 'object') {
    const p = (d as Record<string, unknown>).provider;
    if (typeof p === 'string' && p.trim()) return p.trim().toLowerCase().slice(0, 40);
  }
  return '';
}

export function logGroupKey(row: AdminErrorLogRow): string {
  const code = extractLogCode(row);
  const head = (row.message || '').trim().slice(0, 80);
  return `${code}::${row.source}::${head}`;
}

export interface GroupedLogEntry {
  key: string;
  latest: AdminErrorLogRow;
  count: number;
  firstSeen: string;
  lastSeen: string;
  rows: AdminErrorLogRow[]; // capped at MAX_GROUP_EXPANDED_ROWS
}

export function groupDuplicateLogs(
  rows: readonly AdminErrorLogRow[]
): GroupedLogEntry[] {
  const map = new Map<string, GroupedLogEntry>();
  const order: string[] = [];

  for (const row of rows) {
    const key = logGroupKey(row);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        latest: row,
        count: 1,
        firstSeen: row.created_at,
        lastSeen: row.created_at,
        rows: [row],
      });
      order.push(key);
      continue;
    }

    existing.count += 1;
    const rowTs = Date.parse(row.created_at);
    const firstTs = Date.parse(existing.firstSeen);
    const lastTs = Date.parse(existing.lastSeen);
    if (Number.isFinite(rowTs) && (!Number.isFinite(firstTs) || rowTs < firstTs)) {
      existing.firstSeen = row.created_at;
    }
    if (Number.isFinite(rowTs) && (!Number.isFinite(lastTs) || rowTs > lastTs)) {
      existing.lastSeen = row.created_at;
      existing.latest = row;
    }
    if (existing.rows.length < MAX_GROUP_EXPANDED_ROWS) {
      existing.rows.push(row);
    }
  }

  return order.map((k) => map.get(k)!);
}

/**
 * Merges a newly paginated page onto existing rows without duplicates,
 * preserving newest-first order.
 */
export function mergeLogsByCursor(
  existing: readonly AdminErrorLogRow[],
  incoming: readonly AdminErrorLogRow[]
): AdminErrorLogRow[] {
  const seen = new Set(existing.map((r) => r.id));
  const out = [...existing];
  for (const row of incoming) {
    if (!row?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

/**
 * Flushes buffered realtime rows onto the head of the log list without duplicates,
 * capping list length when user has not explicitly loaded extra history.
 */
export function flushRealtimeBuffer(
  current: readonly AdminErrorLogRow[],
  buffered: readonly AdminErrorLogRow[],
  allowAboveCap = false,
  cap = MAX_IN_MEMORY_LOGS
): { rows: AdminErrorLogRow[]; addedCount: number } {
  if (buffered.length === 0) {
    return { rows: current as AdminErrorLogRow[], addedCount: 0 };
  }
  const seen = new Set(current.map((r) => r.id));
  const fresh: AdminErrorLogRow[] = [];
  for (const row of buffered) {
    if (!row?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    fresh.push(row);
  }
  if (fresh.length === 0) {
    return { rows: current as AdminErrorLogRow[], addedCount: 0 };
  }
  fresh.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const merged = [...fresh, ...current];
  const finalRows = !allowAboveCap && merged.length > cap ? merged.slice(0, cap) : merged;
  return { rows: finalRows, addedCount: fresh.length };
}

export function formatLogDetailText(row: AdminErrorLogRow): string {
  const code = extractLogCode(row);
  const provider = extractLogProvider(row);
  const shortUser = row.user_id ? row.user_id.slice(0, 8) : '—';
  const header = [
    `Level: ${row.level}`,
    `Source: ${row.source}`,
    ...(code ? [`Code: ${code}`] : []),
    ...(provider ? [`Provider: ${provider}`] : []),
    `Time: ${row.created_at}`,
    `User: ${shortUser}`,
    `Message: ${row.message}`,
  ].join('\n');

  let meta = '';
  if (row.detail) {
    try {
      meta = `\nMeta:\n${JSON.stringify(row.detail, null, 2)}`;
    } catch {
      meta = '';
    }
  }
  const combined = `${header}${meta}`;
  return combined.length > MAX_DETAIL_COPY_BYTES
    ? `${combined.slice(0, MAX_DETAIL_COPY_BYTES - 15)}\n...[truncated]`
    : combined;
}
