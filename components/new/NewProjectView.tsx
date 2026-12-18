'use client';

import { Suspense } from 'react';
import { Skeleton } from '@/components/Skeleton';
import { StoryWizard } from './StoryWizard';

export function NewProjectView() {
  return (
    <Suspense
      fallback={
        <div className="max-w-xl mx-auto space-y-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      }
    >
      <StoryWizard />
    </Suspense>
  );
}
