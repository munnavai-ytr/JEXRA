import { ELEVENLABS_API_KEYS_URL } from './config';

export type ConnectionProviderId = 'elevenlabs';

export type ConnectionCapability = 'voice_tts';

export interface ConnectionProviderDef {
  id: ConnectionProviderId;
  name: string;
  subtitle: string;
  capability: ConnectionCapability;
  keysDashboardUrl: string;
  keyHint: string;
  permissionsChecklist: readonly string[];
  permissionsNote: string;
  secretId: string;
}

export const CONNECTION_PROVIDERS: readonly ConnectionProviderDef[] = [
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    subtitle: 'AI voice & exact word captions',
    capability: 'voice_tts',
    keysDashboardUrl: ELEVENLABS_API_KEYS_URL,
    keyHint: 'sk_...',
    permissionsChecklist: ['Text to Speech', 'Voices (read)'],
    permissionsNote:
      'Models is usually allowed by default; if the test asks for it, tick Models (read) too.',
    secretId: 'connections:elevenlabs',
  },
];

export function getConnectionProvider(
  id: string | null | undefined
): ConnectionProviderDef | null {
  if (!id) return null;
  return CONNECTION_PROVIDERS.find((p) => p.id === id) ?? null;
}
