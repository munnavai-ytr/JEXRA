'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CloudOff, Settings } from 'lucide-react';

interface ProfileHeaderProps {
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
  unsyncedCount: number;
}

export function ProfileHeader({
  displayName,
  email,
  avatarUrl,
  unsyncedCount,
}: ProfileHeaderProps) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const initialLetter = (displayName.trim().charAt(0) || 'C').toUpperCase();
  const showPhoto = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl);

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
          <h1 className="text-lg sm:text-xl font-display font-bold text-[var(--jx-text)] leading-[1.4] truncate max-w-full">
            {displayName}
          </h1>

          {email && (
            <p className="mt-0.5 text-xs sm:text-sm text-[var(--jx-text-2)] truncate max-w-full">
              {email}
            </p>
          )}
        </div>

        {/* Pending Cloud Sync Banner (uses toolbar ↻ button) */}
        {unsyncedCount > 0 && (
          <div className="mt-4 w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex items-center gap-2 text-left">
            <CloudOff className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <span className="text-xs text-[var(--jx-accent)]">
              {unsyncedCount} local {unsyncedCount === 1 ? 'project' : 'projects'} pending sync — tap ↻ to sync
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
