'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';

const NewProjectView = dynamic(
  () => import('@/components/new/NewProjectView').then((mod) => mod.NewProjectView),
  {
    loading: () => (
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    ),
  }
);

export default function NewProjectPage() {
  return <NewProjectView />;
}
