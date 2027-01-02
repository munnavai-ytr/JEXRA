export type ElevenCredentials =
  | {
      method: 'oauth';
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number | null;
      scope?: string;
    }
  | {
      method: 'apikey';
      apiKey: string;
    };

export function normalizeCredentials(input: ElevenCredentials | string): ElevenCredentials {
  if (typeof input === 'string') {
    return { method: 'apikey', apiKey: input.trim() };
  }
  if (input.method === 'oauth') {
    return {
      ...input,
      accessToken: input.accessToken.trim(),
    };
  }
  return {
    method: 'apikey',
    apiKey: input.apiKey.trim(),
  };
}

export function buildAuthHeaders(creds: ElevenCredentials): Record<string, string> {
  if (creds.method === 'oauth') {
    return {
      Authorization: `Bearer ${creds.accessToken.trim()}`,
    };
  }
  return {
    'xi-api-key': creds.apiKey.trim(),
  };
}

export function extractCredentialSecret(creds: ElevenCredentials | string): string {
  if (typeof inputSecret(creds) === 'string') {
    return inputSecret(creds);
  }
  return '';
}

function inputSecret(creds: ElevenCredentials | string): string {
  if (typeof creds === 'string') return creds.trim();
  return creds.method === 'oauth' ? creds.accessToken.trim() : creds.apiKey.trim();
}
