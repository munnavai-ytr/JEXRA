'use client';

import { Fragment, memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Search,
  X,
} from 'lucide-react';
import {
  type AdminUserOverview,
  formatAdminTimestamp,
  truncateUuid,
} from '@/lib/admin/adminUtils';
import { type AdminUserAiStat, fetchUserAiStats } from '@/lib/admin/aiStats';
import { fmtCompact, fmtPct, timeAgo } from '@/lib/admin/format';
import { AdminLogFeed } from './AdminLogFeed';

type SortChip = 'newest' | 'active' | 'errors' | 'last_active';

const INITIAL_PAGE = 100;

interface AdminUsersTableProps {
  users: AdminUserOverview[];
  loading: boolean;
  onViewUserLogs?: (userId: string) => void;
}

const DesktopUserRow = memo(function DesktopUserRow({
  user,
  aiStat,
  showAiCols,
  isExpanded,
  copiedUserId,
  onToggleExpand,
  onCopyId,
  onOpenLogs,
}: {
  user: AdminUserOverview;
  aiStat: AdminUserAiStat | undefined;
  showAiCols: boolean;
  isExpanded: boolean;
  copiedUserId: string | null;
  onToggleExpand: (id: string) => void;
  onCopyId: (id: string, e?: React.MouseEvent) => void;
  onOpenLogs: (user: AdminUserOverview) => void;
}) {
  const errPct =
    aiStat && aiStat.requests > 0
      ? (aiStat.errors / aiStat.requests) * 100
      : 0;

  return (
    <Fragment>
      <tr
        onClick={() => onToggleExpand(user.id)}
        className="hover:bg-[var(--jx-surface-2)]/60 cursor-pointer transition-colors motion-reduce:transition-none"
      >
        <td className="px-3.5 py-3 font-medium text-[var(--jx-text)] whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
            )}
            <span>{user.displayName}</span>
          </div>
        </td>
        <td className="px-3.5 py-3 font-mono text-[var(--jx-text-2)] whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            <span>{truncateUuid(user.id)}</span>
            <button
              type="button"
              onClick={(e) => onCopyId(user.id, e)}
              aria-label={`Copy ID ${user.id}`}
              className="p-1 rounded hover:bg-[var(--jx-surface-2)] text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
            >
              {copiedUserId === user.id ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          </div>
        </td>
        <td className="px-3.5 py-3 whitespace-nowrap">
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
              user.isAnonymous
                ? 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                : 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/30 text-[var(--jx-accent)]'
            }`}
          >
            {user.isAnonymous ? 'Anonymous' : 'Registered'}
          </span>
        </td>
        <td className="px-3.5 py-3 font-mono text-[var(--jx-text-2)] tabular-nums whitespace-nowrap">
          {formatAdminTimestamp(user.lastSignInAt)}
        </td>
        <td className="px-3.5 py-3 font-mono text-[var(--jx-text)] tabular-nums">
          {user.projectCount}
        </td>
        <td className="px-3.5 py-3 font-mono tabular-nums">
          <span
            className={
              user.errorCount > 0 ? 'text-rose-500 font-semibold' : 'text-[var(--jx-text-3)]'
            }
          >
            {user.errorCount}
          </span>
        </td>
        {showAiCols && (
          <td className="px-3.5 py-3 font-mono text-[11px] tabular-nums whitespace-nowrap text-[var(--jx-text-2)]">
            {aiStat ? (
              <span>
                {fmtCompact(aiStat.requests)} req ·{' '}
                <span className={aiStat.errors > 0 ? 'text-rose-500 font-semibold' : ''}>
                  {fmtPct(errPct, 0)} err
                </span>
              </span>
            ) : (
              <span className="text-[var(--jx-text-3)]">—</span>
            )}
          </td>
        )}
      </tr>
      {isExpanded && (
        <tr className="bg-[var(--jx-surface-2)]/40">
          <td colSpan={showAiCols ? 7 : 6} className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1 min-w-0">
                <p className="font-mono text-[11px] text-[var(--jx-text-3)] break-all">
                  UUID: {user.id}
                </p>
                <p className="text-[11px] text-[var(--jx-text-2)] tabular-nums">
                  Created: {formatAdminTimestamp(user.createdAt)} · Projects: {user.projectCount} · Errors: {user.errorCount}
                </p>
                {showAiCols && aiStat && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-[var(--jx-text-2)] tabular-nums">
                      AI 7d: <strong>{aiStat.requests}</strong> requests ·{' '}
                      <strong>{fmtPct(errPct, 1)}</strong> errors ·{' '}
                      <strong>{fmtCompact(aiStat.tokens)}</strong> tokens · Last used:{' '}
                      <strong>{timeAgo(aiStat.last_used)}</strong>
                    </span>
                    {aiStat.providers.map((p) => (
                      <span
                        key={p}
                        className="px-2 py-0.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] font-mono text-[10px] text-[var(--jx-text-2)]"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLogs(user);
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/60 inline-flex items-center gap-1.5 shrink-0"
              >
                <span>View this user&apos;s logs</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
});

const MobileUserCard = memo(function MobileUserCard({
  user,
  aiStat,
  showAiCols,
  isExpanded,
  onToggleExpand,
  onOpenLogs,
}: {
  user: AdminUserOverview;
  aiStat: AdminUserAiStat | undefined;
  showAiCols: boolean;
  isExpanded: boolean;
  onToggleExpand: (id: string) => void;
  onOpenLogs: (user: AdminUserOverview) => void;
}) {
  const errPct =
    aiStat && aiStat.requests > 0
      ? (aiStat.errors / aiStat.requests) * 100
      : 0;

  return (
    <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
      <button
        type="button"
        onClick={() => onToggleExpand(user.id)}
        aria-expanded={isExpanded}
        className="w-full text-left p-3.5 space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
            {user.displayName}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-medium border shrink-0 ${
              user.isAnonymous
                ? 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                : 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/30 text-[var(--jx-accent)]'
            }`}
          >
            {user.isAnonymous ? 'Anonymous' : 'Registered'}
          </span>
        </div>
        <p className="font-mono text-[11px] text-[var(--jx-text-3)] truncate">{user.id}</p>
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--jx-text-2)] tabular-nums">
          <span>{user.projectCount} projects</span>
          <span className={user.errorCount > 0 ? 'text-rose-500 font-semibold' : ''}>
            {user.errorCount} errors
          </span>
        </div>
        {showAiCols && aiStat && (
          <p className="text-[11px] text-[var(--jx-text-2)] tabular-nums truncate">
            AI 7d: {aiStat.requests} requests · {fmtPct(errPct, 0)} errors
            {aiStat.providers.length > 0 ? ` · ${aiStat.providers.join(', ')}` : ''} ·{' '}
            {timeAgo(aiStat.last_used)}
          </p>
        )}
      </button>

      {isExpanded && (
        <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--jx-border)] bg-[var(--jx-surface-2)]/40 space-y-2.5 text-xs">
          {showAiCols && aiStat && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-[var(--jx-text-2)] tabular-nums">
                Tokens (7d): <strong>{fmtCompact(aiStat.tokens)}</strong> · Last used:{' '}
                <strong>{timeAgo(aiStat.last_used)}</strong>
              </p>
              {aiStat.providers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {aiStat.providers.map((p) => (
                    <span
                      key={p}
                      className="px-2 py-0.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] font-mono text-[10px] text-[var(--jx-text-2)]"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => onOpenLogs(user)}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
          >
            <span>View this user&apos;s logs</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});

export function AdminUsersTable({
  users,
  loading,
  onViewUserLogs,
}: AdminUsersTableProps) {
  const [query, setQuery] = useState('');
  const [sortChip, setSortChip] = useState<SortChip>('last_active');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [modalUser, setModalUser] = useState<AdminUserOverview | null>(null);
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_PAGE);
  const [aiStatsMap, setAiStatsMap] = useState<Map<string, AdminUserAiStat> | null>(null);

  // Lazy-fetch optional 7d AI stats; silently omit extra columns if RPC missing
  useEffect(() => {
    let active = true;
    void fetchUserAiStats(168).then((res) => {
      if (!active) return;
      if (res.ok) {
        const map = new Map<string, AdminUserAiStat>();
        for (const row of res.data) map.set(row.user_id, row);
        setAiStatsMap(map);
      } else {
        setAiStatsMap(null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const showAiCols = aiStatsMap !== null;

  const sortedUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? users.filter(
          (u) =>
            u.displayName.toLowerCase().includes(q) ||
            u.id.toLowerCase().includes(q)
        )
      : users;

    return [...filtered].sort((a, b) => {
      const sa = aiStatsMap?.get(a.id);
      const sb = aiStatsMap?.get(b.id);
      switch (sortChip) {
        case 'newest':
          return (
            (b.createdAt ? Date.parse(b.createdAt) : 0) -
            (a.createdAt ? Date.parse(a.createdAt) : 0)
          );
        case 'active':
          return (sb?.requests ?? 0) - (sa?.requests ?? 0) || b.projectCount - a.projectCount;
        case 'errors':
          return (
            (b.errorCount + (sb?.errors ?? 0)) - (a.errorCount + (sa?.errors ?? 0))
          );
        case 'last_active': {
          const ta = Math.max(
            a.lastSignInAt ? Date.parse(a.lastSignInAt) : 0,
            sa?.last_used ? Date.parse(sa.last_used) : 0
          );
          const tb = Math.max(
            b.lastSignInAt ? Date.parse(b.lastSignInAt) : 0,
            sb?.last_used ? Date.parse(sb.last_used) : 0
          );
          return tb - ta;
        }
      }
    });
  }, [users, query, sortChip, aiStatsMap]);

  const renderedUsers = useMemo(
    () => sortedUsers.slice(0, visibleCount),
    [sortedUsers, visibleCount]
  );

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  const handleCopyId = useCallback(async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await navigator.clipboard.writeText(id);
      setCopiedUserId(id);
      setTimeout(() => setCopiedUserId(null), 1500);
    } catch {
      // Ignore clipboard error
    }
  }, []);

  const handleOpenLogs = useCallback(
    (user: AdminUserOverview) => {
      if (onViewUserLogs) {
        onViewUserLogs(user.id);
      } else {
        setModalUser(user);
      }
    },
    [onViewUserLogs]
  );

  const sortOptions: { id: SortChip; label: string }[] = [
    { id: 'newest', label: 'Newest' },
    { id: 'active', label: 'Most active' },
    { id: 'errors', label: 'Most errors' },
    { id: 'last_active', label: 'Last active' },
  ];

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(INITIAL_PAGE);
            }}
            placeholder="Search users by name or UUID..."
            aria-label="Search users"
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] pl-10 pr-4 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>

        <div role="group" aria-label="Sort users" className="flex gap-1.5 overflow-x-auto pb-0.5">
          {sortOptions.map((opt) => {
            const active = sortChip === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSortChip(opt.id)}
                className={`shrink-0 min-h-[40px] px-3 rounded-xl border text-xs font-medium whitespace-nowrap ${
                  active
                    ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/60 text-[var(--jx-accent)] font-semibold'
                    : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-xs text-[var(--jx-text-2)]">
          Loading users overview...
        </div>
      ) : renderedUsers.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-xs text-[var(--jx-text-3)]">
          No users match your search.
        </div>
      ) : (
        <>
          {/* Desktop / Tablet Table */}
          <div className="hidden md:block rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--jx-border)] text-[11px] uppercase tracking-wider text-[var(--jx-text-3)]">
                  <th className="px-3.5 py-3 font-semibold whitespace-nowrap">User</th>
                  <th className="px-3.5 py-3 font-semibold whitespace-nowrap">UUID</th>
                  <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Type</th>
                  <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Last Sign-In</th>
                  <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Projects</th>
                  <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Errors</th>
                  {showAiCols && (
                    <th className="px-3.5 py-3 font-semibold whitespace-nowrap">AI (7d)</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--jx-border)]">
                {renderedUsers.map((u) => (
                  <DesktopUserRow
                    key={u.id}
                    user={u}
                    aiStat={aiStatsMap?.get(u.id)}
                    showAiCols={showAiCols}
                    isExpanded={expandedId === u.id}
                    copiedUserId={copiedUserId}
                    onToggleExpand={handleToggleExpand}
                    onCopyId={handleCopyId}
                    onOpenLogs={handleOpenLogs}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden space-y-2">
            {renderedUsers.map((u) => (
              <MobileUserCard
                key={u.id}
                user={u}
                aiStat={aiStatsMap?.get(u.id)}
                showAiCols={showAiCols}
                isExpanded={expandedId === u.id}
                onToggleExpand={handleToggleExpand}
                onOpenLogs={handleOpenLogs}
              />
            ))}
          </div>

          {sortedUsers.length > renderedUsers.length && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + INITIAL_PAGE)}
                className="min-h-[44px] px-5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50"
              >
                Load more ({sortedUsers.length - renderedUsers.length} remaining)
              </button>
            </div>
          )}
        </>
      )}

      {/* Fallback Drawer if onViewUserLogs prop omitted */}
      {modalUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Logs for ${modalUser.displayName}`}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModalUser(null)}
        >
          <div
            className="w-full sm:max-w-2xl max-h-[88vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-page)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-4 bg-[var(--jx-surface)] border-b border-[var(--jx-border)] flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h3 className="text-base font-display font-bold text-[var(--jx-text)] truncate">
                  {modalUser.displayName}
                </h3>
                <p className="text-[11px] font-mono text-[var(--jx-text-3)] truncate">
                  {modalUser.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalUser(null)}
                aria-label="Close user logs"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              <AdminLogFeed lockedUserId={modalUser.id} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
