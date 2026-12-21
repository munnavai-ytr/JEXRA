import { AnimationPlayer } from '@/components/lab/AnimationPlayer';

export default async function LabAnimationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <main className="min-h-screen px-4 py-6">
      <AnimationPlayer clipId={decodeURIComponent(id)} />
    </main>
  );
}
