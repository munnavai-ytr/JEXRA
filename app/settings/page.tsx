'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';

const SettingsFallback = () => (
  <div className="space-y-5">
    <Skeleton className="h-12 w-48" />
    <Skeleton className="h-64 w-full" />
    <Skeleton className="h-48 w-full" />
  </div>
);

const SettingsView = dynamic(
  () => import('@/components/settings/SettingsView').then((mod) => mod.SettingsView),
  {
    loading: SettingsFallback,
  }
);

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsFallback />}>
      <SettingsView />
    </Suspense>
  );
}
