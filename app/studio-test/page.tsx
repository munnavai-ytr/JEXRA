'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';

const StudioTest = dynamic(
  () => import('@/components/studio/StudioTest').then((mod) => mod.StudioTest),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto max-w-md space-y-4 px-4 py-6">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="aspect-[9/16] w-full max-w-[360px] mx-auto" />
        <Skeleton className="h-32 w-full" />
      </div>
    ),
  }
);

export default function StudioTestPage() {
  return <StudioTest />;
}
