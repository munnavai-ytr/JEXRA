export function successRate(ok: number, total: number): number {
  if (!Number.isFinite(ok) || !Number.isFinite(total) || total <= 0) return 0;
  const pct = (ok / total) * 100;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

export function fmtPct(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0%';
  const fixed = value.toFixed(decimals);
  return `${fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed}%`;
}

export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const rounded = Math.round(ms);
  if (rounded < 1000) return `${rounded} ms`;
  if (rounded < 60_000) return `${(rounded / 1000).toFixed(1)} s`;
  const mins = Math.floor(rounded / 60_000);
  const secs = Math.floor((rounded % 60_000) / 1000);
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function fmtCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function shortId(uuid: string | null | undefined): string {
  if (!uuid) return '—';
  const trimmed = uuid.trim();
  if (!trimmed) return '—';
  return trimmed.slice(0, 8);
}

export function timeAgo(
  dateInput: string | number | Date | null | undefined,
  nowMs = Date.now()
): string {
  if (dateInput === null || dateInput === undefined) return '—';
  const ts =
    dateInput instanceof Date
      ? dateInput.getTime()
      : typeof dateInput === 'number'
        ? dateInput
        : Date.parse(dateInput);
  if (!Number.isFinite(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86_400)}d ago`;
}

export function rateDelta(cur: number, prev: number): string | null {
  if (!Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  if (prev <= 0 && cur <= 0) return null;
  if (prev <= 0) return null;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return '0%';
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | boolean | null | undefined;
}

export function escapeCsvValue(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw);
  // Prevent CSV formula injection in spreadsheet apps
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsv<T>(
  rows: readonly T[],
  columns: readonly CsvColumn<T>[],
  maxRows = 1000
): string {
  const safeRows = rows.slice(0, Math.max(0, maxRows));
  const headerLine = columns.map((c) => escapeCsvValue(c.header)).join(',');
  const lines = [headerLine];
  for (const row of safeRows) {
    lines.push(columns.map((c) => escapeCsvValue(c.value(row))).join(','));
  }
  return lines.join('\n');
}
