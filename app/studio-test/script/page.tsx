'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';

const ScriptLab = dynamic(
  () => import('@/components/studio-script/ScriptLab').then((mod) => mod.ScriptLab),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto max-w-md space-y-4 px-4 py-6">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-52 w-full" />
      </div>
    ),
  }
);

export default function StudioScriptLabPage() {
  return <ScriptLab />;
}
