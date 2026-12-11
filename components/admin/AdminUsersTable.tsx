'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Search,
  X,
} from 'lucide-react';
import {
  type AdminUserOverview,
  formatAdminTimestamp,
  truncateUuid,
} from '@/lib/admin/adminUtils';
import { AdminLogFeed } from './AdminLogFeed';

type SortKey =
  | 'displayName'
  | 'id'
  | 'createdAt'
  | 'lastSignInAt'
  | 'isAnonymous'
  | 'projectCount'
  | 'errorCount';

interface AdminUsersTableProps {
  users: AdminUserOverview[];
  loading: boolean;
}

function SortIcon({
  column,
  activeKey,
  dir,
}: {
  column: SortKey;
  activeKey: SortKey;
  dir: 'asc' | 'desc';
}) {
  if (column !== activeKey) {
    return <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />;
  }
  return dir === 'asc' ? (
    <ArrowUp className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
  ) : (
    <ArrowDown className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
  );
}

export function AdminUsersTable({ users, loading }: AdminUsersTableProps) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('lastSignInAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedUser, setSelectedUser] = useState<AdminUserOverview | null>(null);
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(
        key === 'displayName' || key === 'id' ? 'asc' : 'desc'
      );
    }
  };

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
      let cmp = 0;
      switch (sortKey) {
        case 'displayName':
          cmp = a.displayName.localeCompare(b.displayName);
          break;
        case 'id':
          cmp = a.id.localeCompare(b.id);
          break;
        case 'createdAt':
          cmp =
            (a.createdAt ? new Date(a.createdAt).getTime() : 0) -
            (b.createdAt ? new Date(b.createdAt).getTime() : 0);
          break;
        case 'lastSignInAt':
          cmp =
            (a.lastSignInAt ? new Date(a.lastSignInAt).getTime() : 0) -
            (b.lastSignInAt ? new Date(b.lastSignInAt).getTime() : 0);
          break;
        case 'isAnonymous':
          cmp = Number(a.isAnonymous) - Number(b.isAnonymous);
          break;
        case 'projectCount':
          cmp = a.projectCount - b.projectCount;
          break;
        case 'errorCount':
          cmp = a.errorCount - b.errorCount;
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [users, query, sortKey, sortDir]);

  const copyId = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await navigator.clipboard.writeText(id);
      setCopiedUserId(id);
      setTimeout(() => setCopiedUserId(null), 1500);
    } catch {
      // Ignore clipboard error
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="relative">
        <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search users by name or UUID..."
          aria-label="Search users"
          className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] pl-10 pr-4 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
      </div>

      {loading ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-xs text-[var(--jx-text-2)]">
          Loading users overview...
        </div>
      ) : sortedUsers.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-xs text-[var(--jx-text-3)]">
          No users match your search.
        </div>
      ) : (
        <>
          {/* Desktop / Tablet Sortable Table */}
          <div className="hidden md:block rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--jx-border)] text-[11px] uppercase tracking-wider text-[var(--jx-text-3)]">
                  {(
                    [
                      ['displayName', 'User'],
                      ['id', 'UUID'],
                      ['isAnonymous', 'Type'],
                      ['createdAt', 'Created'],
                      ['lastSignInAt', 'Last Sign-In'],
                      ['projectCount', 'Projects'],
                      ['errorCount', 'Errors'],
                    ] as [SortKey, string][]
                  ).map(([key, label]) => (
                    <th key={key} className="px-3.5 py-3 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort(key)}
                        className="inline-flex items-center gap-1 hover:text-[var(--jx-text)]"
                      >
                        <span>{label}</span>
                        <SortIcon column={key} activeKey={sortKey} dir={sortDir} />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--jx-border)]">
                {sortedUsers.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedUser(u)}
                    className="hover:bg-[var(--jx-surface-2)]/60 cursor-pointer transition-colors"
                  >
                    <td className="px-3.5 py-3 font-medium text-[var(--jx-text)] whitespace-nowrap">
                      {u.displayName}
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[var(--jx-text-2)] whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <span>{truncateUuid(u.id)}</span>
                        <button
                          type="button"
                          onClick={(e) => void copyId(u.id, e)}
                          aria-label={`Copy ID ${u.id}`}
                          className="p-1 rounded hover:bg-[var(--jx-surface-2)] text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
                        >
                          {copiedUserId === u.id ? (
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
                          u.isAnonymous
                            ? 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                            : 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/30 text-[var(--jx-accent)]'
                        }`}
                      >
                        {u.isAnonymous ? 'Anonymous' : 'Registered'}
                      </span>
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[var(--jx-text-3)] tabular-nums whitespace-nowrap">
                      {formatAdminTimestamp(u.createdAt)}
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[var(--jx-text-2)] tabular-nums whitespace-nowrap">
                      {formatAdminTimestamp(u.lastSignInAt)}
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[var(--jx-text)] tabular-nums">
                      {u.projectCount}
                    </td>
                    <td className="px-3.5 py-3 font-mono tabular-nums">
                      <span
                        className={
                          u.errorCount > 0
                            ? 'text-rose-500 font-semibold'
                            : 'text-[var(--jx-text-3)]'
                        }
                      >
                        {u.errorCount}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden space-y-2">
            {sortedUsers.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => setSelectedUser(u)}
                className="w-full text-left rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
                    {u.displayName}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium border shrink-0 ${
                      u.isAnonymous
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                        : 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/30 text-[var(--jx-accent)]'
                    }`}
                  >
                    {u.isAnonymous ? 'Anonymous' : 'Registered'}
                  </span>
                </div>
                <p className="font-mono text-[11px] text-[var(--jx-text-3)] truncate">
                  {u.id}
                </p>
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--jx-text-2)] tabular-nums">
                  <span>{u.projectCount} projects</span>
                  <span className={u.errorCount > 0 ? 'text-rose-500 font-semibold' : ''}>
                    {u.errorCount} errors
                  </span>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {/* User Detail Drawer / Modal */}
      {selectedUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Logs for ${selectedUser.displayName}`}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSelectedUser(null)}
        >
          <div
            className="w-full sm:max-w-2xl max-h-[88vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-page)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-4 bg-[var(--jx-surface)] border-b border-[var(--jx-border)] flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-display font-bold text-[var(--jx-text)] truncate">
                    {selectedUser.displayName}
                  </h3>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[10px] font-medium text-[var(--jx-text-2)]">
                    {selectedUser.isAnonymous ? 'Anonymous' : 'Registered'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-[var(--jx-text-3)]">
                  <span className="truncate">{selectedUser.id}</span>
                  <button
                    type="button"
                    onClick={() => void copyId(selectedUser.id)}
                    aria-label="Copy user ID"
                    className="p-1 rounded bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)] shrink-0"
                  >
                    {copiedUserId === selectedUser.id ? (
                      <Check className="w-3 h-3 text-emerald-500" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] font-mono text-[var(--jx-text-3)] tabular-nums">
                  Projects: {selectedUser.projectCount} · Errors: {selectedUser.errorCount} · Last sign-in:{' '}
                  {formatAdminTimestamp(selectedUser.lastSignInAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                aria-label="Close user logs"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              <AdminLogFeed lockedUserId={selectedUser.id} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
