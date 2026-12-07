'use client';

function ShimmerBar({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`relative overflow-hidden bg-[var(--jx-surface-2)] ${className}`}
    >
      <div
        className="jx-shimmer motion-reduce:animate-none absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.06) 50%, transparent 100%)',
        }}
      />
    </div>
  );
}

export function ProfileProjectsSkeleton() {
  return (
    <div
      className="grid grid-cols-2 gap-3 sm:gap-4"
      aria-label="Loading projects"
      aria-busy="true"
    >
      {[1, 2, 3, 4].map((item) => (
        <div
          key={item}
          className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
        >
          <ShimmerBar className="aspect-[16/10] w-full" />
          <div className="p-3 space-y-2.5">
            <div className="space-y-1.5">
              <ShimmerBar className="h-3.5 w-11/12 rounded-md" />
              <ShimmerBar className="h-3.5 w-2/3 rounded-md" />
            </div>
            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-1.5">
                <ShimmerBar className="h-4 w-10 rounded-md" />
                <ShimmerBar className="h-3 w-12 rounded-md" />
              </div>
              <ShimmerBar className="h-5 w-5 rounded-md" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
