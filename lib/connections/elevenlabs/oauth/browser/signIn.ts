import { scrub } from '@/lib/ai/errorParse';
import {
  ELEVENLABS_DISCOVERY_CACHE_KEY,
  ELEVENLABS_DISCOVERY_CACHE_TTL_MS,
  ELEVENLABS_MCP_DEFAULT_URL,
  ELEVENLABS_UNSUPPORTED_STORAGE_KEY,
  ELEVENLABS_UNSUPPORTED_TTL_MS,
  OAUTH_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_URI,
  PRODUCTION_ORIGIN,
} from '../../../config';
import {
  clearOAuthStash,
  loadOAuthStash,
  saveOAuthStash,
  type CookieJarLike,
  type StorageLike,
} from '../../../oauthStash';
import { sanitizeReturnPath } from '../../../redirect';
import type { TimeoutTimerDeps } from '../../browser/netGuard';
import {
  buildAuthorizeUrl,
  generateOAuthState,
  generatePkcePair,
  OAUTH_CHECK_TIMEOUT_MS,
  OAUTH_DISCOVERY_TIMEOUT_MS,
  OAUTH_TOKEN_TIMEOUT_MS,
  runStep1McpProbe,
  runStep2AsMetadata,
  runStep4TokenExchange,
} from '../../browser/oauthTest';
import {
  shouldMarkOAuthUnsupported,
  type CapabilityFailureReason,
} from '../capability';
import {
  computeExpiresAt,
  isProductionOrigin,
  selectMinimumScopes,
} from '../tokenPolicy';
import { verifyElevenCapabilities } from './capabilityCheck';
import { saveOAuthTokens, type VaultAdapter } from './tokenStore';

export interface CachedOAuthDiscovery {
  v: 1;
  savedAt: number;
  mcpUrl: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  resource?: string;
  scopesSupported: string[];
}

let memoryDiscoveryCache: CachedOAuthDiscovery | null = null;

function defaultLocalStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readDiscoveryCache(opts?: {
  localStorage?: StorageLike | null;
  now?: number;
  ttlMs?: number;
}): CachedOAuthDiscovery | null {
  const now = opts?.now ?? Date.now();
  const ttlMs = opts?.ttlMs ?? ELEVENLABS_DISCOVERY_CACHE_TTL_MS;

  if (
    opts?.localStorage === undefined &&
    memoryDiscoveryCache &&
    memoryDiscoveryCache.v === 1 &&
    now - memoryDiscoveryCache.savedAt <= ttlMs
  ) {
    return memoryDiscoveryCache;
  }

  const store = opts?.localStorage !== undefined ? opts.localStorage : defaultLocalStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(ELEVENLABS_DISCOVERY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedOAuthDiscovery>;
    if (
      parsed.v !== 1 ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      now - parsed.savedAt > ttlMs ||
      typeof parsed.authorizationEndpoint !== 'string' ||
      typeof parsed.tokenEndpoint !== 'string'
    ) {
      return null;
    }
    const clean: CachedOAuthDiscovery = {
      v: 1,
      savedAt: parsed.savedAt,
      mcpUrl: typeof parsed.mcpUrl === 'string' ? parsed.mcpUrl : ELEVENLABS_MCP_DEFAULT_URL,
      authorizationEndpoint: parsed.authorizationEndpoint,
      tokenEndpoint: parsed.tokenEndpoint,
      ...(typeof parsed.resource === 'string' ? { resource: parsed.resource } : {}),
      scopesSupported: Array.isArray(parsed.scopesSupported)
        ? parsed.scopesSupported.filter((s): s is string => typeof s === 'string')
        : [],
    };
    if (opts?.localStorage === undefined) {
      memoryDiscoveryCache = clean;
    }
    return clean;
  } catch {
    return null;
  }
}

export function writeDiscoveryCache(
  entry: Omit<CachedOAuthDiscovery, 'v' | 'savedAt'>,
  opts?: { localStorage?: StorageLike | null; now?: number }
): void {
  const now = opts?.now ?? Date.now();
  const full: CachedOAuthDiscovery = {
    v: 1,
    savedAt: now,
    ...entry,
  };
  if (opts?.localStorage === undefined) {
    memoryDiscoveryCache = full;
  }
  const store = opts?.localStorage !== undefined ? opts.localStorage : defaultLocalStorage();
  if (!store) return;
  try {
    store.setItem(ELEVENLABS_DISCOVERY_CACHE_KEY, JSON.stringify(full));
  } catch {
    // ignore storage errors
  }
}

export function getOAuthUnsupportedUntil(opts?: {
  localStorage?: StorageLike | null;
}): number | null {
  const store = opts?.localStorage !== undefined ? opts.localStorage : defaultLocalStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(ELEVENLABS_UNSUPPORTED_STORAGE_KEY);
    if (!raw) return null;
    const val = Number(raw);
    return Number.isFinite(val) && val > 0 ? val : null;
  } catch {
    return null;
  }
}

export function isOAuthUnsupportedNow(opts?: {
  localStorage?: StorageLike | null;
  now?: number;
}): boolean {
  const until = getOAuthUnsupportedUntil(opts);
  if (!until) return false;
  return (opts?.now ?? Date.now()) < until;
}

export function setOAuthUnsupported24h(opts?: {
  localStorage?: StorageLike | null;
  now?: number;
  ttlMs?: number;
}): number {
  const until = (opts?.now ?? Date.now()) + (opts?.ttlMs ?? ELEVENLABS_UNSUPPORTED_TTL_MS);
  const store = opts?.localStorage !== undefined ? opts.localStorage : defaultLocalStorage();
  if (store) {
    try {
      store.setItem(ELEVENLABS_UNSUPPORTED_STORAGE_KEY, String(until));
    } catch {
      // ignore storage errors
    }
  }
  return until;
}

export function clearOAuthUnsupported(opts?: {
  localStorage?: StorageLike | null;
}): void {
  const store = opts?.localStorage !== undefined ? opts.localStorage : defaultLocalStorage();
  if (!store || typeof store.removeItem !== 'function') return;
  try {
    store.removeItem(ELEVENLABS_UNSUPPORTED_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function canOfferElevenSignIn(opts?: {
  origin?: string;
  localStorage?: StorageLike | null;
  now?: number;
}): {
  allowed: boolean;
  reason: 'ok' | 'non_production_origin' | 'unsupported_24h';
} {
  const origin =
    opts?.origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  if (!isProductionOrigin(origin, PRODUCTION_ORIGIN)) {
    return { allowed: false, reason: 'non_production_origin' };
  }
  if (isOAuthUnsupportedNow({ localStorage: opts?.localStorage, now: opts?.now })) {
    return { allowed: false, reason: 'unsupported_24h' };
  }
  return { allowed: true, reason: 'ok' };
}

export async function discoverElevenOAuthEndpoints(opts?: {
  mcpUrl?: string;
  fetchFn?: typeof fetch;
  localStorage?: StorageLike | null;
  now?: number;
  timeoutMs?: number;
} & TimeoutTimerDeps): Promise<
  | { ok: true; discovery: CachedOAuthDiscovery; fromCache: boolean }
  | { ok: false; message: string }
> {
  const mcpUrl = opts?.mcpUrl || ELEVENLABS_MCP_DEFAULT_URL;
  const cached = readDiscoveryCache({
    localStorage: opts?.localStorage,
    now: opts?.now,
  });
  if (cached && cached.mcpUrl === mcpUrl) {
    return { ok: true, discovery: cached, fromCache: true };
  }

  const fetchFn = opts?.fetchFn ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? OAUTH_DISCOVERY_TIMEOUT_MS;
  const netOpts = {
    timeoutMs,
    setTimeoutFn: opts?.setTimeoutFn,
    clearTimeoutFn: opts?.clearTimeoutFn,
  };

  try {
    const step1 = await runStep1McpProbe(mcpUrl, fetchFn, netOpts);
    const step2 = await runStep2AsMetadata(
      step1.authorizationServers,
      undefined,
      fetchFn,
      netOpts
    );

    if (!step2.authorizationEndpoint || !step2.tokenEndpoint) {
      return {
        ok: false,
        message: 'Could not reach ElevenLabs sign-in right now. Try again or use an API key.',
      };
    }

    const mergedScopes = Array.from(
      new Set([...step1.scopesSupported, ...step2.scopesSupported])
    );

    const entry = {
      mcpUrl,
      authorizationEndpoint: step2.authorizationEndpoint,
      tokenEndpoint: step2.tokenEndpoint,
      ...(step1.resource ? { resource: step1.resource } : {}),
      scopesSupported: mergedScopes,
    };

    writeDiscoveryCache(entry, {
      localStorage: opts?.localStorage,
      now: opts?.now,
    });

    return {
      ok: true,
      discovery: {
        v: 1,
        savedAt: opts?.now ?? Date.now(),
        ...entry,
      },
      fromCache: false,
    };
  } catch {
    return {
      ok: false,
      message: 'Could not reach ElevenLabs sign-in right now. Try again or use an API key.',
    };
  }
}

export type StartElevenSignInResult =
  | { ok: true; authorizeUrl: string; returnPath: string; scope: string }
  | { ok: false; reason: 'discovery_failed' | 'missing_tts_scope' | 'stash_failed'; message: string };

export async function startElevenSignIn(input: {
  returnPath?: string | null;
  fetchFn?: typeof fetch;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  cookies?: CookieJarLike | null;
  now?: number;
  isHttps?: boolean;
  assignUrl?: (url: string) => void;
  timeoutMs?: number;
} & TimeoutTimerDeps): Promise<StartElevenSignInResult> {
  const safeReturn = sanitizeReturnPath(input.returnPath, '/settings/connected');

  const disc = await discoverElevenOAuthEndpoints({
    fetchFn: input.fetchFn,
    localStorage: input.localStorage,
    now: input.now,
    timeoutMs: input.timeoutMs,
    setTimeoutFn: input.setTimeoutFn,
    clearTimeoutFn: input.clearTimeoutFn,
  });
  if (!disc.ok) {
    return { ok: false, reason: 'discovery_failed', message: disc.message };
  }

  const scopePick = selectMinimumScopes(disc.discovery.scopesSupported);
  if (!scopePick.ok) {
    return {
      ok: false,
      reason: 'missing_tts_scope',
      message:
        'ElevenLabs sign-in did not advertise Text to Speech access right now. Use an API key instead.',
    };
  }

  const state = generateOAuthState();
  const { codeVerifier, codeChallenge } = await generatePkcePair();

  const saved = saveOAuthStash(
    {
      purpose: 'connect',
      returnPath: safeReturn,
      state,
      codeVerifier,
      config: {
        mcpUrl: disc.discovery.mcpUrl,
        clientId: OAUTH_CLIENT_METADATA_URL,
        redirectUri: OAUTH_REDIRECT_URI,
        tokenEndpoint: disc.discovery.tokenEndpoint,
        resource: disc.discovery.resource,
        scope: scopePick.scope,
      },
    },
    {
      localStorage: input.localStorage,
      sessionStorage: input.sessionStorage,
      cookies: input.cookies,
      now: input.now,
      isHttps: input.isHttps,
    }
  );

  if (!saved.ok) {
    return {
      ok: false,
      reason: 'stash_failed',
      message: 'This browser blocked temporary sign-in storage. Use an API key instead.',
    };
  }

  const authorizeUrl = buildAuthorizeUrl({
    authorizationEndpoint: disc.discovery.authorizationEndpoint,
    clientId: OAUTH_CLIENT_METADATA_URL,
    redirectUri: OAUTH_REDIRECT_URI,
    codeChallenge,
    state,
    scope: scopePick.scope,
    resource: disc.discovery.resource,
  });

  if (input.assignUrl) {
    input.assignUrl(authorizeUrl);
  } else if (typeof window !== 'undefined') {
    window.location.assign(authorizeUrl);
  }

  return { ok: true, authorizeUrl, returnPath: safeReturn, scope: scopePick.scope };
}

export type CompleteElevenSignInResult =
  | {
      ok: true;
      redirectTo: string;
      scope: string[];
      expiresAt: number | null;
      connectedAt: string;
    }
  | {
      ok: false;
      reason:
        | 'cancelled'
        | 'missing_code'
        | 'stash_missing'
        | 'stash_expired'
        | 'state_mismatch'
        | 'discovery_failed'
        | 'token_failed'
        | CapabilityFailureReason;
      status?: number;
      message: string;
      redirectTo: string;
    };

export async function completeElevenSignIn(input: {
  search: string;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  cookies?: CookieJarLike | null;
  vault?: VaultAdapter;
  fetchFn?: typeof fetch;
  now?: number;
  isHttps?: boolean;
  tokenTimeoutMs?: number;
  checkTimeoutMs?: number;
  onConnected?: (meta: {
    scope: string[];
    expiresAt: number | null;
    connectedAt: string;
  }) => void;
  onLog?: (line: string) => void;
} & TimeoutTimerDeps): Promise<CompleteElevenSignInResult> {
  const stashEnv = {
    localStorage: input.localStorage,
    sessionStorage: input.sessionStorage,
    cookies: input.cookies,
    now: input.now,
    isHttps: input.isHttps,
  };
  const nowMs = input.now ?? Date.now();
  const fetchFn = input.fetchFn ?? globalThis.fetch;

  const params = new URLSearchParams(
    input.search.startsWith('?') ? input.search.slice(1) : input.search
  );
  const code = params.get('code') ?? undefined;
  const state = params.get('state') ?? undefined;
  const errorParam = params.get('error') ?? undefined;

  if (errorParam) {
    if (state) clearOAuthStash(state, stashEnv);
    return {
      ok: false,
      reason: 'cancelled',
      message:
        errorParam === 'access_denied'
          ? 'You cancelled the ElevenLabs sign-in.'
          : 'ElevenLabs sign-in was cancelled or declined.',
      redirectTo: '/settings/connected?oauth=cancelled',
    };
  }

  if (!code) {
    return {
      ok: false,
      reason: 'missing_code',
      message: 'ElevenLabs did not return a sign-in code. Try again.',
      redirectTo: '/settings/connected?oauth=cancelled',
    };
  }

  const loaded = loadOAuthStash({ state, ...stashEnv });
  if (!loaded.ok) {
    if (loaded.reason === 'expired' && state) {
      clearOAuthStash(state, stashEnv);
    }
    return {
      ok: false,
      reason:
        loaded.reason === 'mismatch'
          ? 'state_mismatch'
          : loaded.reason === 'expired'
            ? 'stash_expired'
            : 'stash_missing',
      message: 'The sign-in took too long or came back in another window — try again.',
      redirectTo: '/settings/connected?oauth=cancelled',
    };
  }

  const stash = loaded.stash;
  const safeReturn = sanitizeReturnPath(stash.returnPath, '/settings/connected');
  let tokenEndpoint = stash.config.tokenEndpoint || '';
  const resource = stash.config.resource;
  const clientId = stash.config.clientId || OAUTH_CLIENT_METADATA_URL;
  const redirectUri = stash.config.redirectUri || OAUTH_REDIRECT_URI;
  const requestedScope = stash.config.scope || '';

  // Single-use: wipe stash immediately after reading verifier & config
  clearOAuthStash(state, stashEnv);

  if (!tokenEndpoint) {
    const rediscovered = await discoverElevenOAuthEndpoints({
      mcpUrl: stash.config.mcpUrl || ELEVENLABS_MCP_DEFAULT_URL,
      fetchFn,
      localStorage: input.localStorage,
      now: nowMs,
      setTimeoutFn: input.setTimeoutFn,
      clearTimeoutFn: input.clearTimeoutFn,
    });
    if (!rediscovered.ok) {
      return {
        ok: false,
        reason: 'discovery_failed',
        message: rediscovered.message,
        redirectTo: '/settings/connected?oauth=network',
      };
    }
    tokenEndpoint = rediscovered.discovery.tokenEndpoint;
  }

  const step4 = await runStep4TokenExchange({
    tokenEndpoint,
    code,
    codeVerifier: stash.codeVerifier,
    clientId,
    redirectUri,
    resource,
    fetchFn,
    timeoutMs: input.tokenTimeoutMs ?? OAUTH_TOKEN_TIMEOUT_MS,
    setTimeoutFn: input.setTimeoutFn,
    clearTimeoutFn: input.clearTimeoutFn,
  });

  if (!step4.accessToken) {
    return {
      ok: false,
      reason: 'token_failed',
      message: scrub(
        step4.outcome.status === 'cors_blocked'
          ? 'Could not finish ElevenLabs sign-in from this browser. Use an API key instead.'
          : 'Could not finish ElevenLabs sign-in. Try again or use an API key.'
      ),
      redirectTo: '/settings/connected?oauth=network',
    };
  }

  // Verify the newly issued OAuth token works on REST API (0 credits) BEFORE storing anything
  const cap = await verifyElevenCapabilities(
    {
      method: 'oauth',
      accessToken: step4.accessToken,
    },
    {
      fetchFn,
      timeoutMs: input.checkTimeoutMs ?? OAUTH_CHECK_TIMEOUT_MS,
      setTimeoutFn: input.setTimeoutFn,
      clearTimeoutFn: input.clearTimeoutFn,
      onLog: input.onLog,
    }
  );

  if (!cap.ok) {
    // Store NOTHING in the vault when capability check fails
    if (shouldMarkOAuthUnsupported(cap.reason)) {
      setOAuthUnsupported24h({ localStorage: input.localStorage, now: nowMs });
      return {
        ok: false,
        reason: cap.reason,
        status: cap.status,
        message:
          "One-tap sign-in isn't available yet. Use your API key instead (about 20 seconds).",
        redirectTo: '/settings/connected?oauth=unsupported',
      };
    }
    return {
      ok: false,
      reason: cap.reason,
      status: cap.status,
      message: 'Could not verify your ElevenLabs account right now. Check your connection and try again.',
      redirectTo: '/settings/connected?oauth=network',
    };
  }

  const expiresAt = computeExpiresAt({ expiresInSec: step4.expiresIn, now: nowMs });
  const scopeStr = step4.scope?.trim() || requestedScope;
  const scopeList = scopeStr ? scopeStr.split(/\s+/).filter(Boolean) : [];
  const connectedAt = new Date(nowMs).toISOString();

  await saveOAuthTokens(
    {
      accessToken: step4.accessToken,
      refreshToken: step4.refreshToken,
      expiresAt,
      scope: scopeStr,
      tokenEndpoint,
    },
    input.vault
  );

  clearOAuthUnsupported({ localStorage: input.localStorage });
  input.onConnected?.({ scope: scopeList, expiresAt, connectedAt });

  return {
    ok: true,
    redirectTo: safeReturn,
    scope: scopeList,
    expiresAt,
    connectedAt,
  };
}
