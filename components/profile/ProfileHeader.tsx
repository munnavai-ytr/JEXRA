'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, CloudOff, Edit3, RefreshCw, Settings, X } from 'lucide-react';

interface ProfileHeaderProps {
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
  unsyncedCount: number;
  syncingNow: boolean;
  onSaveName: (newName: string) => Promise<boolean>;
  onManualSync: () => void;
}

export function ProfileHeader({
  displayName,
  email,
  avatarUrl,
  unsyncedCount,
  syncingNow,
  onSaveName,
  onManualSync,
}: ProfileHeaderProps) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const initialLetter = (displayName.trim().charAt(0) || 'C').toUpperCase();
  const showPhoto = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setSavingName(true);
    const ok = await onSaveName(trimmed);
    setSavingName(false);
    if (ok) {
      setEditingName(false);
    }
  };

  return (
    <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
      {/* Decorative Cover (dark + gold tokens, CSS gradient only) */}
      <div
        className="relative h-24 sm:h-28 w-full overflow-hidden"
        style={{
          backgroundImage:
            'radial-gradient(circle at 20% 20%, rgba(227, 166, 63, 0.22), transparent 58%), radial-gradient(circle at 82% 85%, rgba(227, 166, 63, 0.12), transparent 55%), linear-gradient(135deg, var(--jx-surface-2) 0%, var(--jx-surface) 60%, var(--jx-page) 100%)',
        }}
      >
        {/* Hairline bottom accent */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-px opacity-40"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, var(--jx-accent) 50%, transparent 100%)',
          }}
        />

        {/* Top-right Settings Gear */}
        <Link
          href="/settings"
          aria-label="Settings"
          className="absolute top-3 right-3 min-w-[44px] min-h-[44px] rounded-full bg-[var(--jx-surface)]/80 border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center transition-transform duration-150 ease-out active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Settings className="w-4 h-4 text-[var(--jx-accent)]" />
        </Link>
      </div>

      {/* Centered Overlapping Avatar + Identity */}
      <div className="px-4 sm:px-6 pb-5 flex flex-col items-center text-center">
        <div className="-mt-10 relative z-10 w-20 h-20 rounded-full ring-4 ring-[var(--jx-surface)] bg-[var(--jx-accent)] text-[var(--jx-on-accent)] overflow-hidden flex items-center justify-center shrink-0">
          {showPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl!}
              alt={displayName}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setFailedAvatarUrl(avatarUrl ?? null)}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-2xl font-display font-bold select-none leading-none">
              {initialLetter}
            </span>
          )}
        </div>

        <div className="mt-3 w-full max-w-sm min-w-0">
          {editingName ? (
            <form onSubmit={handleSubmit} className="flex items-center justify-center gap-1.5">
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                aria-label="Edit display name"
                maxLength={80}
                autoFocus
                className="min-h-[44px] min-w-0 flex-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm font-medium text-[var(--jx-text)] leading-[1.45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <button
                type="submit"
                disabled={savingName || !nameDraft.trim()}
                aria-label="Save name"
                className="min-h-[44px] min-w-[44px] rounded-xl jexra-gradient flex items-center justify-center shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setEditingName(false)}
                aria-label="Cancel edit"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)] flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <div className="inline-flex items-center justify-center gap-1 max-w-full min-w-0 pl-9">
              <h1 className="text-lg sm:text-xl font-display font-bold text-[var(--jx-text)] leading-[1.4] truncate min-w-0">
                {displayName}
              </h1>
              <button
                type="button"
                onClick={() => {
                  setNameDraft(displayName);
                  setEditingName(true);
                }}
                aria-label="Edit display name"
                className="min-h-[44px] min-w-[44px] -my-2 rounded-xl text-[var(--jx-text-3)] hover:text-[var(--jx-text)] flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {email && (
            <p className="mt-0.5 text-xs sm:text-sm text-[var(--jx-text-2)] truncate max-w-full">
              {email}
            </p>
          )}
        </div>

        {/* Pending Cloud Sync Banner (preserved existing sync capability) */}
        {unsyncedCount > 0 && (
          <div className="mt-4 w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-left">
            <div className="flex items-center gap-2 text-xs text-[var(--jx-accent)] min-w-0">
              <CloudOff className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {unsyncedCount} local {unsyncedCount === 1 ? 'project' : 'projects'} pending sync
              </span>
            </div>
            <button
              type="button"
              onClick={onManualSync}
              disabled={syncingNow}
              className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
              <span>Sync now</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
