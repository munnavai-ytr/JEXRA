import { CharacterViewer } from '@/components/lab/CharacterViewer';

export default async function LabCharacterDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CharacterViewer characterId={id} />;
}
