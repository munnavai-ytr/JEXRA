'use client';

import dynamic from 'next/dynamic';
import { ProjectListSkeleton, Skeleton } from '@/components/Skeleton';

const ProfileView = dynamic(
  () => import('@/components/profile/ProfileView').then((mod) => mod.ProfileView),
  {
    loading: () => (
      <div className="space-y-6">
        <Skeleton className="h-32 w-full" />
        <ProjectListSkeleton />
      </div>
    ),
  }
);

export default function ProfilePage() {
  return <ProfileView />;
}
