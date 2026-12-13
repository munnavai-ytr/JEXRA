'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';

const SettingsView = dynamic(
  () => import('@/components/settings/SettingsView').then((mod) => mod.SettingsView),
  {
    loading: () => (
      <div className="space-y-5">
        <Skeleton className="h-12 w-48" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    ),
  }
);

export default function SettingsPage() {
  return <SettingsView />;
}
