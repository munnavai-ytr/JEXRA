'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Skeleton } from '@/components/Skeleton';
import { FilmWizard } from '@/components/film/FilmWizard';
import { StoryWizard } from './StoryWizard';

function NewProjectRouter() {
  const searchParams = useSearchParams();
  const isClassic = searchParams.get('classic') === '1';
  return isClassic ? <StoryWizard /> : <FilmWizard />;
}

export function NewProjectView() {
  return (
    <Suspense
      fallback={
        <div className="max-w-xl mx-auto px-4 space-y-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      }
    >
      <NewProjectRouter />
    </Suspense>
  );
}
