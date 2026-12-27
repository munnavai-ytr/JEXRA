import { clipMessage, scrub } from '@/lib/ai/errorParse';
import {
  ELEVENLABS_API_BASE_URL,
  OAUTH_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_URI,
} from '../../config';

export const OAUTH_DIAG_STATE_STORAGE_KEY = 'jexra_oauth_diag_state';
export const OAUTH_DIAG_VERIFIER_STORAGE_KEY = 'jexra_oauth_diag_verifier';
export const OAUTH_DIAG_CONFIG_STORAGE_KEY = 'jexra_oauth_diag_config';
export const OAUTH_DIAG_CALLBACK_STORAGE_KEY = 'jexra_oauth_diag_callback';

export interface OAuthDiagCallbackPayload {
  code?: string;
  state?: string;
  stateMatch: boolean;
  error?: string;
  errorDescription?: string;
  receivedAt: string;
}

export type DiagStepStatus = 'idle' | 'running' | 'pass' | 'fail' | 'cors_blocked';

export interface DiagStepOutcome {
  step: number;
  title: string;
  status: DiagStepStatus;
  summary: string;
  details: string[];
}

export interface Step1Result {
  outcome: DiagStepOutcome;
  wwwAuthenticate?: string;
  resourceMetadataUrl?: string;
  authorizationServers: string[];
  scopesSupported: string[];
  resource?: string;
}

export interface Step2Result {
  outcome: DiagStepOutcome;
  issuer?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  registrationEndpoint?: string;
  clientIdMetadataDocumentSupported?: boolean;
  codeChallengeMethodsSupported: string[];
  scopesSupported: string[];
}

export interface Step4Result {
  outcome: DiagStepOutcome;
  accessToken?: string;
  tokenType?: string;
  expiresIn?: number;
  scope?: string;
  hasRefreshToken: boolean;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generateOAuthState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const codeVerifier = toBase64Url(bytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
}

export function parseWwwAuthenticate(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  const regex = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|([^\s,]+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(header)) !== null) {
    out[match[1].toLowerCase()] = match[2] ?? match[3] ?? '';
  }
  return out;
}

function isLikelyCorsBlock(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /failed to fetch|networkerror|load failed|cors/i.test(msg);
}

function deriveOrigin(urlStr: string): string | null {
  try {
    return new URL(urlStr).origin;
  } catch {
    return null;
  }
}

export async function runStep1McpProbe(mcpUrl: string): Promise<Step1Result> {
  const details: string[] = [`Target MCP URL: ${mcpUrl}`];
  let wwwAuthenticate: string | undefined;
  let resourceMetadataUrl: string | undefined;
  let authorizationServers: string[] = [];
  let scopesSupported: string[] = [];
  let resource: string | undefined;

  try {
    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'jexra-diag', version: '1.0.0' },
        },
      }),
    });

    details.push(`POST initialize HTTP ${res.status} (${res.statusText || 'status'})`);
    wwwAuthenticate = res.headers.get('www-authenticate') ?? undefined;
    if (wwwAuthenticate) {
      details.push(`WWW-Authenticate: ${clipMessage(wwwAuthenticate, 220)}`);
      const parsed = parseWwwAuthenticate(wwwAuthenticate);
      if (parsed.resource_metadata) {
        resourceMetadataUrl = parsed.resource_metadata;
        details.push(`Discovered resource_metadata URL: ${resourceMetadataUrl}`);
      }
      if (parsed.scope) {
        details.push(`Header scope hint: ${parsed.scope}`);
      }
    } else {
      details.push('WWW-Authenticate header not visible to JS (check Access-Control-Expose-Headers)');
    }

    const origin = deriveOrigin(mcpUrl);
    const prmCandidates = [
      resourceMetadataUrl,
      origin ? `${origin}/.well-known/oauth-protected-resource` : undefined,
      origin && new URL(mcpUrl).pathname !== '/'
        ? `${origin}/.well-known/oauth-protected-resource${new URL(mcpUrl).pathname}`
        : undefined,
    ].filter((u): u is string => Boolean(u));

    let fetchedPrm = false;
    for (const candidate of prmCandidates) {
      try {
        const prmRes = await fetch(candidate, { method: 'GET', headers: { Accept: 'application/json' } });
        details.push(`PRM GET ${candidate} -> HTTP ${prmRes.status}`);
        if (prmRes.ok) {
          const json = (await prmRes.json()) as Record<string, unknown>;
          fetchedPrm = true;
          resourceMetadataUrl = candidate;
          if (typeof json.resource === 'string') resource = json.resource;
          if (Array.isArray(json.authorization_servers)) {
            authorizationServers = json.authorization_servers.filter(
              (s): s is string => typeof s === 'string'
            );
          }
          if (Array.isArray(json.scopes_supported)) {
            scopesSupported = json.scopes_supported.filter(
              (s): s is string => typeof s === 'string'
            );
          }
          details.push(`authorization_servers: ${JSON.stringify(authorizationServers)}`);
          if (scopesSupported.length > 0) {
            details.push(`scopes_supported: ${scopesSupported.join(', ')}`);
          }
          break;
        }
      } catch (prmErr) {
        details.push(
          `PRM fetch failed (${candidate}): ${
            isLikelyCorsBlock(prmErr) ? 'CORS / network blocked' : String(prmErr)
          }`
        );
      }
    }

    if (res.status === 401 && (fetchedPrm || Boolean(wwwAuthenticate))) {
      return {
        outcome: {
          step: 1,
          title: '1. MCP unauthenticated probe & Protected Resource Metadata',
          status: 'pass',
          summary: fetchedPrm
            ? 'Received 401 challenge and fetched OAuth Protected Resource Metadata in browser.'
            : 'Received 401 + WWW-Authenticate, but PRM metadata could not be read.',
          details,
        },
        wwwAuthenticate,
        resourceMetadataUrl,
        authorizationServers,
        scopesSupported,
        resource,
      };
    }

    return {
      outcome: {
        step: 1,
        title: '1. MCP unauthenticated probe & Protected Resource Metadata',
        status: 'fail',
        summary: `Probe returned HTTP ${res.status} without usable Protected Resource Metadata.`,
        details,
      },
      wwwAuthenticate,
      resourceMetadataUrl,
      authorizationServers,
      scopesSupported,
      resource,
    };
  } catch (err) {
    const cors = isLikelyCorsBlock(err);
    details.push(`Fetch error: ${err instanceof Error ? err.message : String(err)}`);
    return {
      outcome: {
        step: 1,
        title: '1. MCP unauthenticated probe & Protected Resource Metadata',
        status: cors ? 'cors_blocked' : 'fail',
        summary: cors
          ? 'Browser fetch blocked by CORS or network before reading 401 challenge.'
          : 'Unauthenticated MCP probe failed.',
        details,
      },
      authorizationServers,
      scopesSupported,
    };
  }
}

export async function runStep2AsMetadata(
  authorizationServers: string[],
  fallbackBase = ELEVENLABS_API_BASE_URL
): Promise<Step2Result> {
  const base = authorizationServers[0] || fallbackBase;
  const origin = deriveOrigin(base) || fallbackBase;
  const candidates = [
    `${base.replace(/\/+$/, '')}/.well-known/oauth-authorization-server`,
    `${origin}/.well-known/oauth-authorization-server`,
    `${origin}/.well-known/openid-configuration`,
  ];
  const unique = Array.from(new Set(candidates));
  const details: string[] = [`Authorization server base: ${base}`];

  for (const url of unique) {
    try {
      const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
      details.push(`GET ${url} -> HTTP ${res.status}`);
      if (!res.ok) continue;

      const meta = (await res.json()) as Record<string, unknown>;
      const issuer = typeof meta.issuer === 'string' ? meta.issuer : undefined;
      const authorizationEndpoint =
        typeof meta.authorization_endpoint === 'string' ? meta.authorization_endpoint : undefined;
      const tokenEndpoint =
        typeof meta.token_endpoint === 'string' ? meta.token_endpoint : undefined;
      const registrationEndpoint =
        typeof meta.registration_endpoint === 'string' ? meta.registration_endpoint : undefined;
      const clientIdMetadataDocumentSupported =
        typeof meta.client_id_metadata_document_supported === 'boolean'
          ? meta.client_id_metadata_document_supported
          : undefined;
      const codeChallengeMethodsSupported = Array.isArray(meta.code_challenge_methods_supported)
        ? meta.code_challenge_methods_supported.filter((s): s is string => typeof s === 'string')
        : [];
      const scopesSupported = Array.isArray(meta.scopes_supported)
        ? meta.scopes_supported.filter((s): s is string => typeof s === 'string')
        : [];

      details.push(`issuer: ${issuer ?? '(none)'}`);
      details.push(`authorization_endpoint: ${authorizationEndpoint ?? '(none)'}`);
      details.push(`token_endpoint: ${tokenEndpoint ?? '(none)'}`);
      details.push(`registration_endpoint: ${registrationEndpoint ?? '(none)'}`);
      details.push(
        `client_id_metadata_document_supported: ${
          clientIdMetadataDocumentSupported === undefined
            ? 'not advertised'
            : String(clientIdMetadataDocumentSupported)
        }`
      );
      details.push(
        `code_challenge_methods_supported: ${
          codeChallengeMethodsSupported.join(', ') || '(none)'
        }`
      );

      return {
        outcome: {
          step: 2,
          title: '2. Authorization Server Metadata & CIMD support',
          status: authorizationEndpoint && tokenEndpoint ? 'pass' : 'fail',
          summary:
            clientIdMetadataDocumentSupported === true
              ? 'AS metadata fetched; CIMD (client_id_metadata_document_supported) is true.'
              : clientIdMetadataDocumentSupported === false
                ? 'AS metadata fetched; CIMD is explicitly false (check DCR or pre-registration).'
                : 'AS metadata fetched; client_id_metadata_document_supported field omitted.',
          details,
        },
        issuer,
        authorizationEndpoint,
        tokenEndpoint,
        registrationEndpoint,
        clientIdMetadataDocumentSupported,
        codeChallengeMethodsSupported,
        scopesSupported,
      };
    } catch (err) {
      const cors = isLikelyCorsBlock(err);
      details.push(
        `GET ${url} failed: ${cors ? 'CORS / network blocked' : String(err)}`
      );
      if (cors) {
        return {
          outcome: {
            step: 2,
            title: '2. Authorization Server Metadata & CIMD support',
            status: 'cors_blocked',
            summary: 'Authorization Server metadata request was blocked by CORS.',
            details,
          },
          codeChallengeMethodsSupported: [],
          scopesSupported: [],
        };
      }
    }
  }

  return {
    outcome: {
      step: 2,
      title: '2. Authorization Server Metadata & CIMD support',
      status: 'fail',
      summary: 'Could not retrieve OAuth Authorization Server Metadata.',
      details,
    },
    codeChallengeMethodsSupported: [],
    scopesSupported: [],
  };
}

export function buildAuthorizeUrl(input: {
  authorizationEndpoint: string;
  clientId?: string;
  redirectUri?: string;
  codeChallenge: string;
  state: string;
  scope?: string;
  resource?: string;
}): string {
  const url = new URL(input.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId || OAUTH_CLIENT_METADATA_URL);
  url.searchParams.set('redirect_uri', input.redirectUri || OAUTH_REDIRECT_URI);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  if (input.scope?.trim()) {
    url.searchParams.set('scope', input.scope.trim());
  }
  if (input.resource?.trim()) {
    url.searchParams.set('resource', input.resource.trim());
  }
  return url.toString();
}

export async function runStep4TokenExchange(input: {
  tokenEndpoint: string;
  code: string;
  codeVerifier: string;
  clientId?: string;
  redirectUri?: string;
  resource?: string;
}): Promise<Step4Result> {
  const details: string[] = [`POST ${input.tokenEndpoint}`];
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', input.code);
  form.set('redirect_uri', input.redirectUri || OAUTH_REDIRECT_URI);
  form.set('client_id', input.clientId || OAUTH_CLIENT_METADATA_URL);
  form.set('code_verifier', input.codeVerifier);
  if (input.resource?.trim()) {
    form.set('resource', input.resource.trim());
  }

  try {
    const res = await fetch(input.tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });

    details.push(`HTTP ${res.status} (${res.statusText || 'status'})`);
    const rawText = await res.text().catch(() => '');
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const safeBody = scrub(clipMessage(rawText, 240));
      details.push(`Error body (scrubbed): ${safeBody || '(empty)'}`);
      return {
        outcome: {
          step: 4,
          title: '4. Token exchange (PKCE, in-memory only)',
          status: 'fail',
          summary: `Token endpoint rejected request with HTTP ${res.status}.`,
          details,
        },
        hasRefreshToken: false,
      };
    }

    const accessToken =
      parsed && typeof parsed.access_token === 'string' ? parsed.access_token : undefined;
    const tokenType =
      parsed && typeof parsed.token_type === 'string' ? parsed.token_type : undefined;
    const expiresIn =
      parsed && typeof parsed.expires_in === 'number' ? parsed.expires_in : undefined;
    const scope = parsed && typeof parsed.scope === 'string' ? parsed.scope : undefined;
    const hasRefreshToken = Boolean(
      parsed && typeof parsed.refresh_token === 'string' && parsed.refresh_token.length > 0
    );

    details.push(`access_token received (kept in React memory only, never logged): ${Boolean(accessToken)}`);
    details.push(`token_type: ${tokenType ?? '(none)'}`);
    details.push(`expires_in: ${expiresIn !== undefined ? `${expiresIn}s` : '(none)'}`);
    details.push(`scope: ${scope ?? '(none)'}`);
    details.push(`refresh_token received: ${hasRefreshToken}`);

    return {
      outcome: {
        step: 4,
        title: '4. Token exchange (PKCE, in-memory only)',
        status: accessToken ? 'pass' : 'fail',
        summary: accessToken
          ? 'PKCE token exchange succeeded in browser. Token held strictly in memory.'
          : 'Token endpoint returned 200 without access_token.',
        details,
      },
      accessToken,
      tokenType,
      expiresIn,
      scope,
      hasRefreshToken,
    };
  } catch (err) {
    const cors = isLikelyCorsBlock(err);
    details.push(`Token fetch error: ${err instanceof Error ? err.message : String(err)}`);
    return {
      outcome: {
        step: 4,
        title: '4. Token exchange (PKCE, in-memory only)',
        status: cors ? 'cors_blocked' : 'fail',
        summary: cors
          ? 'Token endpoint blocked by CORS from browser origin.'
          : 'Token exchange failed.',
        details,
      },
      hasRefreshToken: false,
    };
  }
}

export async function runStep5AuthenticatedCheck(input: {
  mcpUrl: string;
  accessToken: string;
}): Promise<DiagStepOutcome> {
  const details: string[] = [];
  let mcpOk = false;
  let restOk = false;

  try {
    const mcpRes = await fetch(input.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      }),
    });
    details.push(`MCP tools/list -> HTTP ${mcpRes.status}`);
    if (mcpRes.ok) {
      mcpOk = true;
      const text = await mcpRes.text().catch(() => '');
      details.push(`MCP response preview: ${clipMessage(scrub(text, input.accessToken), 200)}`);
    } else {
      const errText = await mcpRes.text().catch(() => '');
      details.push(`MCP error: ${clipMessage(scrub(errText, input.accessToken), 160)}`);
    }
  } catch (err) {
    details.push(
      `MCP Bearer call failed: ${
        isLikelyCorsBlock(err) ? 'CORS / network blocked' : scrub(String(err), input.accessToken)
      }`
    );
  }

  try {
    const modelsRes = await fetch(`${ELEVENLABS_API_BASE_URL}/v1/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        Accept: 'application/json',
      },
    });
    details.push(`REST GET /v1/models with Bearer -> HTTP ${modelsRes.status}`);
    if (modelsRes.ok) {
      const json = (await modelsRes.json().catch(() => [])) as unknown;
      const count = Array.isArray(json) ? json.length : 0;
      restOk = true;
      details.push(`REST /v1/models succeeded (${count} models visible).`);
    } else {
      const errText = await modelsRes.text().catch(() => '');
      details.push(`REST /v1/models error: ${clipMessage(scrub(errText, input.accessToken), 160)}`);
    }
  } catch (err) {
    details.push(
      `REST /v1/models Bearer call failed: ${
        isLikelyCorsBlock(err) ? 'CORS / network blocked' : scrub(String(err), input.accessToken)
      }`
    );
  }

  return {
    step: 5,
    title: '5. Authenticated MCP tools/list & REST /v1/models probe',
    status: mcpOk || restOk ? 'pass' : 'fail',
    summary:
      mcpOk && restOk
        ? 'OAuth Bearer token works on both MCP and REST /v1/models.'
        : mcpOk
          ? 'OAuth Bearer token works on MCP only (REST /v1/models rejected or blocked).'
          : restOk
            ? 'OAuth Bearer token works on REST /v1/models (MCP tools/list failed).'
            : 'Neither MCP nor REST /v1/models accepted the OAuth Bearer token.',
    details,
  };
}

export async function runStep6TinyVoiceTest(input: {
  accessToken: string;
  voiceId?: string;
  modelId?: string;
}): Promise<DiagStepOutcome> {
  const details: string[] = [];
  let chosenVoiceId = input.voiceId?.trim() || '';

  try {
    if (!chosenVoiceId) {
      const voicesRes = await fetch(`${ELEVENLABS_API_BASE_URL}/v2/voices?page_size=5`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          Accept: 'application/json',
        },
      });
      details.push(`GET /v2/voices?page_size=5 -> HTTP ${voicesRes.status}`);
      if (voicesRes.ok) {
        const raw = (await voicesRes.json().catch(() => ({}))) as { voices?: Array<{ voice_id?: string }> };
        chosenVoiceId = raw.voices?.[0]?.voice_id || '';
      }
    }
    if (!chosenVoiceId) {
      chosenVoiceId = '21m00Tcm4TlvDq8ikWAM';
    }

    const modelId = input.modelId?.trim() || 'eleven_multilingual_v2';
    const text = 'Hello from JEXRA test.'; // 22 chars
    const url = `${ELEVENLABS_API_BASE_URL}/v1/text-to-speech/${encodeURIComponent(
      chosenVoiceId
    )}/with-timestamps?output_format=mp3_44100_128`;

    details.push(`POST ${url} (${text.length} chars, model=${modelId})`);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ text, model_id: modelId }),
    });

    details.push(`TTS HTTP ${res.status}`);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      details.push(`TTS error: ${clipMessage(scrub(errText, input.accessToken), 200)}`);
      return {
        step: 6,
        title: '6. Tiny TTS with-timestamps test (~22 chars)',
        status: 'fail',
        summary: `TTS endpoint returned HTTP ${res.status} with OAuth Bearer token.`,
        details,
      };
    }

    const json = (await res.json()) as Record<string, unknown>;
    const audioLen = typeof json.audio_base64 === 'string' ? json.audio_base64.length : 0;
    const hasAlign = Boolean(json.alignment && typeof json.alignment === 'object');
    details.push(`audio_base64 length: ${audioLen}, alignment present: ${hasAlign}`);

    return {
      step: 6,
      title: '6. Tiny TTS with-timestamps test (~22 chars)',
      status: audioLen > 0 && hasAlign ? 'pass' : 'fail',
      summary:
        audioLen > 0 && hasAlign
          ? 'OAuth Bearer token generated audio + character alignment timestamps.'
          : 'TTS succeeded but audio_base64 or alignment was missing.',
      details,
    };
  } catch (err) {
    const cors = isLikelyCorsBlock(err);
    details.push(
      `Tiny TTS failed: ${
        cors ? 'CORS / network blocked' : scrub(String(err), input.accessToken)
      }`
    );
    return {
      step: 6,
      title: '6. Tiny TTS with-timestamps test (~22 chars)',
      status: cors ? 'cors_blocked' : 'fail',
      summary: cors
        ? 'Tiny TTS Bearer request blocked by CORS.'
        : 'Tiny TTS test threw an error.',
      details,
    };
  }
}

export function formatScrubbedOAuthReport(input: {
  mcpUrl: string;
  clientId: string;
  redirectUri: string;
  steps: DiagStepOutcome[];
  secrets?: string[];
}): string {
  const lines = [
    'JEXRA ElevenLabs OAuth Feasibility Diagnostic (Scrubbed)',
    `Timestamp: ${new Date().toISOString()}`,
    `MCP URL: ${input.mcpUrl}`,
    `Client ID: ${input.clientId}`,
    `Redirect URI: ${input.redirectUri}`,
    '',
  ];

  for (const step of input.steps) {
    lines.push(`[${step.status.toUpperCase()}] ${step.title}`);
    lines.push(`  Summary: ${step.summary}`);
    for (const d of step.details) {
      lines.push(`  - ${d}`);
    }
    lines.push('');
  }

  let report = lines.join('\n');
  report = scrub(report);
  for (const secret of input.secrets ?? []) {
    if (secret && secret.length >= 6) {
      report = report.split(secret).join('[REDACTED]');
    }
  }
  return report;
}
