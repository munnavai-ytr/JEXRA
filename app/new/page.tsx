'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';

const NewProjectFallback = () => (
  <div className="space-y-4">
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-80 w-full" />
  </div>
);

const NewProjectView = dynamic(
  () => import('@/components/new/NewProjectView').then((mod) => mod.NewProjectView),
  { loading: NewProjectFallback }
);

export default function NewProjectPage() {
  return (
    <Suspense fallback={<NewProjectFallback />}>
      <NewProjectView />
    </Suspense>
  );
}
