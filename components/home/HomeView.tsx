'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { useAppStore } from '@/store/useAppStore';

export function HomeView() {
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);

  const displayName = profile?.name || user?.email?.split('@')[0] || 'Creator';
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="space-y-8">
      {/* Top Bar: App Logo + PWA Install + Profile Avatar (top right) */}
      <header
        className="jx-stagger flex items-center justify-between gap-4 py-1"
        style={{ '--i': 0 } as React.CSSProperties}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="md:hidden">
            <BrandMark size="sm" />
          </div>
          <div className="hidden md:block">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Studio Workspace
            </p>
            <h1 className="text-lg font-display font-semibold text-zinc-900 dark:text-zinc-50 truncate">
              Welcome, {displayName}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="md:hidden">
            <PWAInstallButton compact />
          </div>
          <Link
            href="/profile"
            aria-label="Open Profile"
            data-jx-press="true"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
          >
            <div className="w-10 h-10 rounded-full jexra-gradient text-zinc-950 text-xs font-bold flex items-center justify-center shadow-sm">
              {initials}
            </div>
          </Link>
        </div>
      </header>

      {/* Hero Section */}
      <section
        className="jx-stagger rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.07] p-6 sm:p-8 shadow-sm"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="text-2xl sm:text-4xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50 text-balance">
              Turn an idea or script into your next video
            </h2>
            <p className="mt-3 text-sm sm:text-base text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Manage your saved projects from your profile or explore what is coming next in the studio.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              href="/new"
              data-jx-press="true"
              className="min-h-[46px] px-5 py-2.5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 shadow-md shadow-[#F5C451]/15 transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>New Project</span>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
