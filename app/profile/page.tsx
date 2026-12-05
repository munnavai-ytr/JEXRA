'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/Skeleton';
import { ProfileProjectsSkeleton } from '@/components/profile/ProfileProjectsSkeleton';

const ProfileView = dynamic(
  () => import('@/components/profile/ProfileView').then((mod) => mod.ProfileView),
  {
    loading: () => (
      <div className="max-w-3xl mx-auto space-y-5">
        <Skeleton className="h-52 w-full rounded-[20px]" />
        <Skeleton className="h-[54px] w-full rounded-2xl" />
        <ProfileProjectsSkeleton />
      </div>
    ),
  }
);

export default function ProfilePage() {
  return <ProfileView />;
}
