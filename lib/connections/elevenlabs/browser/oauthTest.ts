import { clipMessage, scrub } from '@/lib/ai/errorParse';
import {
  ELEVENLABS_API_BASE_URL,
  ELEVENLABS_MCP_DEFAULT_URL,
  OAUTH_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_URI,
} from '../../config';

import {
  clearOAuthStash,
  collectOAuthCallbackDiagnostics,
  loadOAuthStash,
  saveDiagReport,
  type CookieJarLike,
  type OAuthCallbackDiagnostics,
  type OAuthStashSource,
  type StorageLike,
} from '../../oauthStash';

export const OAUTH_DIAG_STATE_STORAGE_KEY = 'jexra_oauth_diag_state';
export const OAUTH_DIAG_VERIFIER_STORAGE_KEY = 'jexra_oauth_diag_verifier';
export const OAUTH_DIAG_CONFIG_STORAGE_KEY = 'jexra_oauth_diag_config';
export const OAUTH_DIAG_CALLBACK_STORAGE_KEY = 'jexra_oauth_diag_callback';
export const OAUTH_DIAG_STEPS_STORAGE_KEY = 'jexra_oauth_diag_steps';
export const OAUTH_DIAG_REPORT_STORAGE_KEY = 'jexra_oauth_diag_report';

export type { CookieJarLike, OAuthCallbackDiagnostics, OAuthStashSource, StorageLike };

export interface StoredDiagConfig {
  mcpUrl: string;
  clientId: string;
  redirectUri?: string;
  tokenEndpoint?: string;
  resource?: string;
}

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

export interface StoredDiagReport {
  mcpUrl: string;
  clientId: string;
  redirectUri: string;
  updatedAt: string;
  stashSource?: OAuthStashSource | 'none';
  diagnostics?: OAuthCallbackDiagnostics;
  steps: DiagStepOutcome[];
}

export interface CompleteOAuthCallbackResult {
  mcpUrl: string;
  clientId: string;
  redirectUri: string;
  steps: DiagStepOutcome[];
  accessToken?: string;
  stashSource: OAuthStashSource | 'none';
  diagnostics: OAuthCallbackDiagnostics;
  reportText: string;
  errorBanner?: string;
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

function safeHostAndPath(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    return `${u.origin}${u.pathname}`;
  } catch {
    return scrub(clipMessage(urlStr, 120));
  }
}

function redactSecrets(text: string, secrets: string[]): string {
  let out = scrub(text);
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

function scrubOutcome(outcome: DiagStepOutcome, secrets: string[]): DiagStepOutcome {
  return {
    step: outcome.step,
    title: redactSecrets(outcome.title, secrets),
    status: outcome.status,
    summary: redactSecrets(outcome.summary, secrets),
    details: outcome.details.map((line) => redactSecrets(line, secrets)),
  };
}

function parseMcpJsonOrSse(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // Parse SSE `data: {...}` frames when MCP replies as text/event-stream
    const lines = trimmed.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line.startsWith('data:')) continue;
      const jsonPart = line.slice(5).trim();
      if (!jsonPart || jsonPart === '[DONE]') continue;
      try {
        return JSON.parse(jsonPart) as Record<string, unknown>;
      } catch {
        // continue checking earlier frames
      }
    }
    return null;
  }
}

export async function runStep1McpProbe(
  mcpUrl: string,
  fetchFn: typeof fetch = globalThis.fetch
): Promise<Step1Result> {
  const details: string[] = [`Target MCP URL: ${mcpUrl}`];
  let wwwAuthenticate: string | undefined;
  let resourceMetadataUrl: string | undefined;
  let authorizationServers: string[] = [];
  let scopesSupported: string[] = [];
  let resource: string | undefined;

  try {
    const res = await fetchFn(mcpUrl, {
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
        const prmRes = await fetchFn(candidate, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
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
  fallbackBase = ELEVENLABS_API_BASE_URL,
  fetchFn: typeof fetch = globalThis.fetch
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
      const res = await fetchFn(url, { method: 'GET', headers: { Accept: 'application/json' } });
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
  fetchFn?: typeof fetch;
}): Promise<Step4Result> {
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const secrets = [input.code, input.codeVerifier];
  const details: string[] = [`POST ${safeHostAndPath(input.tokenEndpoint)}`];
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
    const res = await fetchFn(input.tokenEndpoint, {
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
      const safeBody = redactSecrets(clipMessage(rawText, 220), secrets);
      details.push(`Error body (scrubbed): ${safeBody || '(empty)'}`);
      return {
        outcome: scrubOutcome(
          {
            step: 4,
            title: '4. Token exchange (PKCE, in-memory only)',
            status: 'fail',
            summary: `Token endpoint rejected request with HTTP ${res.status}.`,
            details,
          },
          secrets
        ),
        hasRefreshToken: false,
      };
    }

    const accessToken =
      parsed && typeof parsed.access_token === 'string' ? parsed.access_token : undefined;
    if (accessToken) secrets.push(accessToken);
    if (parsed && typeof parsed.refresh_token === 'string') {
      secrets.push(parsed.refresh_token);
    }

    const tokenType =
      parsed && typeof parsed.token_type === 'string' ? parsed.token_type : undefined;
    const expiresIn =
      parsed && typeof parsed.expires_in === 'number' ? parsed.expires_in : undefined;
    const scope = parsed && typeof parsed.scope === 'string' ? parsed.scope : undefined;
    const hasRefreshToken = Boolean(
      parsed && typeof parsed.refresh_token === 'string' && parsed.refresh_token.length > 0
    );

    details.push(
      `access_token received (kept in React memory only, never saved): ${Boolean(accessToken)}`
    );
    details.push(`token_type: ${tokenType ?? '(none)'}`);
    details.push(`expires_in: ${expiresIn !== undefined ? `${expiresIn}s` : '(none)'}`);
    details.push(`scope: ${scope ?? '(none)'}`);
    details.push(`refresh_token received: ${hasRefreshToken ? 'yes' : 'no'}`);

    return {
      outcome: scrubOutcome(
        {
          step: 4,
          title: '4. Token exchange (PKCE, in-memory only)',
          status: accessToken ? 'pass' : 'fail',
          summary: accessToken
            ? 'PKCE token exchange succeeded in browser. Token held strictly in memory.'
            : 'Token endpoint returned 200 without access_token.',
          details,
        },
        secrets
      ),
      accessToken,
      tokenType,
      expiresIn,
      scope,
      hasRefreshToken,
    };
  } catch (err) {
    const cors = isLikelyCorsBlock(err);
    details.push(
      `Token fetch error: ${
        cors ? 'CORS blocked' : redactSecrets(err instanceof Error ? err.message : String(err), secrets)
      }`
    );
    return {
      outcome: scrubOutcome(
        {
          step: 4,
          title: '4. Token exchange (PKCE, in-memory only)',
          status: cors ? 'cors_blocked' : 'fail',
          summary: cors
            ? 'Token endpoint blocked by CORS from browser origin.'
            : 'Token exchange failed.',
          details,
        },
        secrets
      ),
      hasRefreshToken: false,
    };
  }
}

export async function runStep5AuthenticatedCheck(input: {
  mcpUrl: string;
  accessToken: string;
  fetchFn?: typeof fetch;
}): Promise<DiagStepOutcome> {
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const secrets = [input.accessToken];
  const details: string[] = [];
  let mcpInitOk = false;
  let mcpToolsOk = false;
  let restOk = false;
  let mcpCors = false;
  let restCors = false;
  let mcpSessionId: string | null = null;

  // 5a. Authenticated MCP initialize
  try {
    const initRes = await fetchFn(input.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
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

    details.push(`MCP initialize (${safeHostAndPath(input.mcpUrl)}) -> HTTP ${initRes.status}`);
    mcpSessionId = initRes.headers.get('mcp-session-id');

    const rawInit = await initRes.text().catch(() => '');
    if (initRes.ok) {
      mcpInitOk = true;
      const rpc = parseMcpJsonOrSse(rawInit);
      const resultObj =
        rpc && typeof rpc.result === 'object' && rpc.result !== null
          ? (rpc.result as Record<string, unknown>)
          : rpc;
      const serverInfo =
        resultObj && typeof resultObj.serverInfo === 'object' && resultObj.serverInfo !== null
          ? (resultObj.serverInfo as Record<string, unknown>)
          : null;
      const serverName =
        serverInfo && typeof serverInfo.name === 'string' ? serverInfo.name : 'unknown';
      const serverVersion =
        serverInfo && typeof serverInfo.version === 'string' ? serverInfo.version : 'unknown';
      details.push(`MCP server: ${serverName} (${serverVersion})`);
    } else {
      details.push(
        `MCP initialize error: ${redactSecrets(clipMessage(rawInit, 200), secrets) || '(empty)'}`
      );
    }
  } catch (err) {
    mcpCors = isLikelyCorsBlock(err);
    details.push(
      `MCP initialize failed: ${
        mcpCors ? 'CORS / network blocked' : redactSecrets(String(err), secrets)
      }`
    );
  }

  // 5b. Authenticated MCP tools/list
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${input.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (mcpSessionId) {
      headers['Mcp-Session-Id'] = mcpSessionId;
    }

    const listRes = await fetchFn(input.mcpUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      }),
    });
    details.push(`MCP tools/list -> HTTP ${listRes.status}`);
    const rawTools = await listRes.text().catch(() => '');
    if (listRes.ok) {
      mcpToolsOk = true;
      const rpc = parseMcpJsonOrSse(rawTools);
      const resultObj =
        rpc && typeof rpc.result === 'object' && rpc.result !== null
          ? (rpc.result as Record<string, unknown>)
          : rpc;
      const rawList = resultObj && Array.isArray(resultObj.tools) ? resultObj.tools : [];
      const speechTools = rawList
        .map((t) => (typeof t === 'object' && t !== null ? (t as Record<string, unknown>) : null))
        .filter((t): t is Record<string, unknown> => Boolean(t))
        .filter((t) => {
          const n = typeof t.name === 'string' ? t.name : '';
          const d = typeof t.description === 'string' ? t.description : '';
          return /text[-_\s]?to[-_\s]?speech|speech|voice|\btts\b/i.test(`${n} ${d}`);
        })
        .map((t) => (typeof t.name === 'string' ? t.name : '(unnamed)'));

      details.push(`MCP tools returned: ${rawList.length}`);
      details.push(
        `MCP speech/voice tools: ${speechTools.length > 0 ? speechTools.join(', ') : '(none matching)'}`
      );
    } else {
      details.push(
        `MCP tools/list error: ${redactSecrets(clipMessage(rawTools, 200), secrets) || '(empty)'}`
      );
    }
  } catch (err) {
    mcpCors = mcpCors || isLikelyCorsBlock(err);
    details.push(
      `MCP tools/list failed: ${
        isLikelyCorsBlock(err) ? 'CORS / network blocked' : redactSecrets(String(err), secrets)
      }`
    );
  }

  // 5c. Authenticated REST GET /v1/models
  try {
    const modelsUrl = `${ELEVENLABS_API_BASE_URL}/v1/models`;
    const modelsRes = await fetchFn(modelsUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        Accept: 'application/json',
      },
    });
    details.push(`REST GET ${safeHostAndPath(modelsUrl)} -> HTTP ${modelsRes.status}`);
    const bodyText = await modelsRes.text().catch(() => '');
    if (modelsRes.ok) {
      let count = 0;
      try {
        const parsed = JSON.parse(bodyText) as unknown;
        count = Array.isArray(parsed) ? parsed.length : 0;
      } catch {
        count = 0;
      }
      restOk = true;
      details.push(`REST /v1/models succeeded (${count} models returned).`);
    } else {
      details.push(
        `REST /v1/models body: ${redactSecrets(clipMessage(bodyText, 200), secrets) || '(empty)'}`
      );
    }
  } catch (err) {
    restCors = isLikelyCorsBlock(err);
    details.push(
      `REST /v1/models failed: ${
        restCors ? 'CORS / network blocked' : redactSecrets(String(err), secrets)
      }`
    );
  }

  const mcpOk = mcpInitOk || mcpToolsOk;
  const status: DiagStepStatus =
    mcpOk || restOk ? 'pass' : mcpCors && restCors ? 'cors_blocked' : 'fail';

  const summary =
    mcpOk && restOk
      ? 'OAuth Bearer token works on both MCP and REST /v1/models.'
      : mcpOk
        ? 'OAuth Bearer token works on MCP (REST /v1/models rejected or blocked).'
        : restOk
          ? 'OAuth Bearer token works on REST /v1/models (MCP check failed).'
          : status === 'cors_blocked'
            ? 'Authenticated MCP and REST probes were blocked by CORS.'
            : 'Neither MCP nor REST /v1/models accepted the OAuth Bearer token.';

  return scrubOutcome(
    {
      step: 5,
      title: '5. Authenticated MCP (initialize + tools/list) & REST /v1/models',
      status,
      summary,
      details,
    },
    secrets
  );
}

export async function runStep6TinyVoiceTest(input: {
  accessToken: string;
  voiceId?: string;
  modelId?: string;
  fetchFn?: typeof fetch;
}): Promise<DiagStepOutcome> {
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const secrets = [input.accessToken];
  const details: string[] = [];
  let chosenVoiceId = input.voiceId?.trim() || '';

  try {
    if (!chosenVoiceId) {
      const voicesRes = await fetchFn(`${ELEVENLABS_API_BASE_URL}/v2/voices?page_size=5`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          Accept: 'application/json',
        },
      });
      details.push(`GET /v2/voices?page_size=5 -> HTTP ${voicesRes.status}`);
      if (voicesRes.ok) {
        const raw = (await voicesRes.json().catch(() => ({}))) as {
          voices?: Array<{ voice_id?: string }>;
        };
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

    details.push(`POST ${safeHostAndPath(url)} (${text.length} chars, model=${modelId})`);
    const res = await fetchFn(url, {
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
      details.push(`TTS error: ${redactSecrets(clipMessage(errText, 200), secrets) || '(empty)'}`);
      return scrubOutcome(
        {
          step: 6,
          title: '6. Tiny TTS with-timestamps test (~25 chars)',
          status: 'fail',
          summary: `TTS endpoint returned HTTP ${res.status} with OAuth Bearer token.`,
          details,
        },
        secrets
      );
    }

    const json = (await res.json()) as Record<string, unknown>;
    const b64 = typeof json.audio_base64 === 'string' ? json.audio_base64 : '';
    const audioUrl = typeof json.audio_url === 'string' ? json.audio_url : '';
    const resourceObj =
      typeof json.resource === 'object' && json.resource !== null
        ? (json.resource as Record<string, unknown>)
        : null;

    const deliveryMode = b64
      ? 'inline base64'
      : audioUrl
        ? 'url'
        : resourceObj
          ? 'resource'
          : 'none';
    const approxBytes = b64 ? Math.floor((b64.length * 3) / 4) : 0;
    const alignObj =
      json.alignment && typeof json.alignment === 'object'
        ? (json.alignment as Record<string, unknown>)
        : null;
    const alignFields = alignObj ? Object.keys(alignObj) : [];

    details.push(
      `audio delivery: ${deliveryMode}, format: mp3_44100_128 (audio/mpeg), bytes: ${approxBytes}`
    );
    details.push(
      `alignment fields: ${alignFields.length > 0 ? alignFields.join(', ') : '(missing)'}`
    );

    const passed = (b64.length > 0 || audioUrl.length > 0 || Boolean(resourceObj)) && alignFields.length > 0;
    return scrubOutcome(
      {
        step: 6,
        title: '6. Tiny TTS with-timestamps test (~25 chars)',
        status: passed ? 'pass' : 'fail',
        summary: passed
          ? 'OAuth Bearer token returned inline audio and character alignment fields.'
          : 'TTS succeeded but audio payload or alignment fields were missing.',
        details,
      },
      secrets
    );
  } catch (err) {
    const cors = isLikelyCorsBlock(err);
    details.push(
      `Tiny TTS failed: ${
        cors ? 'CORS / network blocked' : redactSecrets(String(err), secrets)
      }`
    );
    return scrubOutcome(
      {
        step: 6,
        title: '6. Tiny TTS with-timestamps test (~25 chars)',
        status: cors ? 'cors_blocked' : 'fail',
        summary: cors
          ? 'Tiny TTS Bearer request blocked by CORS.'
          : 'Tiny TTS test threw an error.',
        details,
      },
      secrets
    );
  }
}

const STASH_LOST_MESSAGE =
  'The sign-in came back in a different window than the one that started it, or took longer than 10 minutes. Close this, open the test screen again and tap Start PKCE login once.';

function formatStashSourceLabel(source: OAuthStashSource): string {
  if (source === 'local') return 'localStorage';
  if (source === 'session') return 'sessionStorage';
  return 'cookie';
}

export async function completeOAuthCallback(input: {
  search: string;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  cookies?: CookieJarLike | null;
  now?: number;
  isHttps?: boolean;
  fetchFn?: typeof fetch;
  config?: Partial<StoredDiagConfig>;
  diagnostics?: OAuthCallbackDiagnostics;
}): Promise<CompleteOAuthCallbackResult> {
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const stashEnv = {
    localStorage: input.localStorage,
    sessionStorage: input.sessionStorage,
    cookies: input.cookies,
    now: input.now,
    isHttps: input.isHttps,
  };

  const params = new URLSearchParams(
    input.search.startsWith('?') ? input.search.slice(1) : input.search
  );

  const code = params.get('code') ?? undefined;
  const state = params.get('state') ?? undefined;
  const errorParam = params.get('error') ?? undefined;
  const errorDescription = params.get('error_description') ?? undefined;

  let mcpUrl = input.config?.mcpUrl || ELEVENLABS_MCP_DEFAULT_URL;
  let clientId = input.config?.clientId || OAUTH_CLIENT_METADATA_URL;
  let redirectUri = input.config?.redirectUri || OAUTH_REDIRECT_URI;
  let tokenEndpoint = input.config?.tokenEndpoint || '';
  let resource = input.config?.resource;

  const secrets: string[] = [];
  if (code) secrets.push(code);
  if (state) secrets.push(state);

  const collectedSteps = new Map<number, DiagStepOutcome>();
  let stashSource: OAuthStashSource | 'none' = 'none';
  let errorBanner: string | undefined;
  let accessToken: string | undefined;

  if (errorParam) {
    if (state) {
      clearOAuthStash(state, stashEnv);
    }
    const safeDesc = redactSecrets(errorDescription || 'No error_description returned.', secrets);
    collectedSteps.set(
      3,
      scrubOutcome(
        {
          step: 3,
          title: '3. Authorization Code Redirect',
          status: 'fail',
          summary: `ElevenLabs returned error: ${errorParam}`,
          details: [safeDesc],
        },
        secrets
      )
    );
    errorBanner = `Authorization was cancelled or denied (${errorParam}).`;
  } else if (!code) {
    collectedSteps.set(
      3,
      scrubOutcome(
        {
          step: 3,
          title: '3. Authorization Code Redirect',
          status: 'fail',
          summary: 'Callback URL did not include an authorization code.',
          details: ['Missing ?code= parameter in /oauth/callback URL.'],
        },
        secrets
      )
    );
    errorBanner = 'Missing authorization code in callback URL.';
  } else {
    const loaded = loadOAuthStash({ state, ...stashEnv });
    if (!loaded.ok) {
      if (loaded.reason === 'expired' && state) {
        clearOAuthStash(state, stashEnv);
      }
      collectedSteps.set(
        3,
        scrubOutcome(
          {
            step: 3,
            title: '3. Authorization Code Redirect',
            status: 'fail',
            summary: STASH_LOST_MESSAGE,
            details: [
              `stateMatch: false (reason: ${loaded.reason})`,
              STASH_LOST_MESSAGE,
            ],
          },
          secrets
        )
      );
      errorBanner = STASH_LOST_MESSAGE;
    } else {
      stashSource = loaded.source;
      const stash = loaded.stash;
      const codeVerifier = stash.codeVerifier;
      secrets.push(stash.state, codeVerifier);

      mcpUrl = input.config?.mcpUrl || stash.config.mcpUrl || mcpUrl;
      clientId = input.config?.clientId || stash.config.clientId || clientId;
      redirectUri = input.config?.redirectUri || stash.config.redirectUri || redirectUri;
      tokenEndpoint = input.config?.tokenEndpoint || stash.config.tokenEndpoint || '';
      resource = input.config?.resource ?? stash.config.resource;

      for (const s of stash.priorSteps) {
        if (s.step < 3) {
          collectedSteps.set(s.step, scrubOutcome(s, secrets));
        }
      }

      const step3Details = [
        'stateMatch: true',
        `PKCE state restored from: ${formatStashSourceLabel(stashSource)}`,
        'code received (kept strictly in memory for token exchange, never logged or stored)',
      ];
      if (stashSource === 'cookie' && stash.priorSteps.length === 0) {
        step3Details.push('Steps 1–2 not carried over (restored from compact cookie).');
      }

      collectedSteps.set(
        3,
        scrubOutcome(
          {
            step: 3,
            title: '3. Authorization Code Redirect',
            status: 'pass',
            summary: `Authorization code received and PKCE state verified (${formatStashSourceLabel(stashSource)}).`,
            details: step3Details,
          },
          secrets
        )
      );

      // Consume the single-use stash before/after token exchange is attempted
      clearOAuthStash(state, stashEnv);

      if (!tokenEndpoint) {
        try {
          const rediscovered1 = await runStep1McpProbe(mcpUrl, fetchFn);
          if (!resource && rediscovered1.resource) {
            resource = rediscovered1.resource;
          }
          const rediscovered2 = await runStep2AsMetadata(
            rediscovered1.authorizationServers,
            ELEVENLABS_API_BASE_URL,
            fetchFn
          );
          if (rediscovered2.tokenEndpoint) {
            tokenEndpoint = rediscovered2.tokenEndpoint;
            step3Details.push('token_endpoint rediscovered from metadata.');
            collectedSteps.set(
              3,
              scrubOutcome(
                {
                  step: 3,
                  title: '3. Authorization Code Redirect',
                  status: 'pass',
                  summary: `Authorization code received and PKCE state verified (${formatStashSourceLabel(stashSource)}).`,
                  details: step3Details,
                },
                secrets
              )
            );
          }
        } catch {
          // Handled by missing tokenEndpoint check below
        }
      }

      if (!tokenEndpoint) {
        collectedSteps.set(
          4,
          scrubOutcome(
            {
              step: 4,
              title: '4. Token exchange (PKCE, in-memory only)',
              status: 'fail',
              summary: 'Could not determine token endpoint for exchange.',
              details: ['Return to the test screen, run Step 2, then start PKCE login again.'],
            },
            secrets
          )
        );
        errorBanner = 'Could not determine token endpoint for exchange.';
      } else {
        const step4 = await runStep4TokenExchange({
          tokenEndpoint,
          code,
          codeVerifier,
          clientId,
          redirectUri,
          resource,
          fetchFn,
        });
        if (step4.accessToken) {
          secrets.push(step4.accessToken);
          accessToken = step4.accessToken;
        }
        collectedSteps.set(4, scrubOutcome(step4.outcome, secrets));

        if (step4.accessToken) {
          const step5 = await runStep5AuthenticatedCheck({
            mcpUrl,
            accessToken: step4.accessToken,
            fetchFn,
          });
          collectedSteps.set(5, scrubOutcome(step5, secrets));
        }
      }
    }
  }

  const orderedSteps = Array.from(collectedSteps.values())
    .sort((a, b) => a.step - b.step)
    .map((s) => scrubOutcome(s, secrets));

  const diagnostics: OAuthCallbackDiagnostics =
    input.diagnostics ?? collectOAuthCallbackDiagnostics(stashSource);

  const storedReport: StoredDiagReport = {
    mcpUrl,
    clientId,
    redirectUri,
    updatedAt: new Date(input.now ?? Date.now()).toISOString(),
    stashSource,
    diagnostics,
    steps: orderedSteps,
  };

  saveDiagReport(storedReport, {
    localStorage: input.localStorage,
    sessionStorage: input.sessionStorage,
    now: input.now,
  });

  const reportText = formatScrubbedOAuthReport({
    mcpUrl,
    clientId,
    redirectUri,
    steps: orderedSteps,
    diagnostics,
    secrets,
  });

  return {
    mcpUrl,
    clientId,
    redirectUri,
    steps: orderedSteps,
    accessToken,
    stashSource,
    diagnostics,
    reportText,
    errorBanner,
  };
}

export function formatScrubbedOAuthReport(input: {
  mcpUrl: string;
  clientId: string;
  redirectUri: string;
  steps: DiagStepOutcome[];
  diagnostics?: OAuthCallbackDiagnostics;
  secrets?: string[];
}): string {
  const secrets = input.secrets ?? [];
  const lines = [
    'JEXRA ElevenLabs OAuth Feasibility Diagnostic (Scrubbed)',
    `Timestamp: ${new Date().toISOString()}`,
    `MCP URL: ${input.mcpUrl}`,
    `Client ID: ${input.clientId}`,
    `Redirect URI: ${input.redirectUri}`,
  ];

  if (input.diagnostics) {
    const d = input.diagnostics;
    lines.push(
      `displayMode: ${d.displayMode}`,
      `stashSource: ${d.stashSource}`,
      `cookiesEnabled: ${String(d.cookiesEnabled)}`,
      `localStorageAvailable: ${String(d.localStorageAvailable)}`,
      `sessionStorageAvailable: ${String(d.sessionStorageAvailable)}`,
      `origin: ${d.origin}`,
      `referrerHost: ${d.referrerHost}`,
      `userAgentFamily: ${d.userAgentFamily}`
    );
  }

  lines.push('');

  for (const step of input.steps) {
    lines.push(`[${step.status.toUpperCase()}] ${redactSecrets(step.title, secrets)}`);
    lines.push(`  Summary: ${redactSecrets(step.summary, secrets)}`);
    for (const d of step.details) {
      lines.push(`  - ${redactSecrets(d, secrets)}`);
    }
    lines.push('');
  }

  return redactSecrets(lines.join('\n'), secrets);
}
