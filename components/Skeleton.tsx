'use client';

import { cn } from '@/lib/utils';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'rounded-2xl bg-zinc-200/80 dark:bg-white/[0.06] animate-pulse',
        className
      )}
    />
  );
}

export function ProjectListSkeleton() {
  return (
    <div className="space-y-3" aria-label="Loading projects">
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className="rounded-2xl bg-white dark:bg-[#14151a] border border-zinc-200 dark:border-white/[0.07] p-4 flex items-center justify-between gap-4"
        >
          <div className="space-y-2 flex-1">
            <Skeleton className="h-4 w-48 rounded-lg" />
            <Skeleton className="h-3 w-32 rounded-lg" />
          </div>
          <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
        </div>
      ))}
    </div>
  );
}
