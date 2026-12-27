import { scrub } from '@/lib/ai/errorParse';
import {
  deleteConnectionSecret,
  readConnectionSecret,
  saveConnectionSecret,
} from '../../../browser/vault';
import { OAUTH_CLIENT_METADATA_URL } from '../../../config';
import type { ElevenCredentials } from '../../authHeaders';
import {
  fetchTextWithTimeout,
  NetTimeoutError,
  type TimeoutTimerDeps,
} from '../../browser/netGuard';
import { computeExpiresAt, nextAction } from '../tokenPolicy';

export const ELEVEN_REFRESH_TIMEOUT_MS = 20_000;

export interface StoredOAuthVaultRecord {
  v: 1;
  method: 'oauth';
  accessToken: string;
  refreshToken?: string;
  expiresAt: number | null;
  scope: string;
  tokenEndpoint?: string;
}

export interface SaveOAuthTokensInput {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number | null;
  scope?: string;
  tokenEndpoint?: string;
}

export interface VaultAdapter {
  save(plaintext: string): Promise<void>;
  read(): Promise<string | null>;
  remove(): Promise<void>;
}

const defaultVaultAdapter: VaultAdapter = {
  async save(plaintext: string) {
    await saveConnectionSecret('elevenlabs', plaintext);
  },
  async read() {
    return readConnectionSecret('elevenlabs');
  },
  async remove() {
    await deleteConnectionSecret('elevenlabs');
  },
};

function parseVaultRecord(raw: string | null): ElevenCredentials | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.method === 'oauth' && typeof obj.accessToken === 'string' && obj.accessToken.trim()) {
        return {
          method: 'oauth',
          accessToken: obj.accessToken.trim(),
          ...(typeof obj.refreshToken === 'string' && obj.refreshToken.trim()
            ? { refreshToken: obj.refreshToken.trim() }
            : {}),
          expiresAt:
            typeof obj.expiresAt === 'number' && Number.isFinite(obj.expiresAt)
              ? obj.expiresAt
              : null,
          ...(typeof obj.scope === 'string' ? { scope: obj.scope } : {}),
        };
      }
      if (obj.method === 'apikey' && typeof obj.apiKey === 'string' && obj.apiKey.trim()) {
        return { method: 'apikey', apiKey: obj.apiKey.trim() };
      }
      return null;
    } catch {
      return null;
    }
  }
  // Legacy F6c raw API key string
  return { method: 'apikey', apiKey: trimmed };
}

function readStoredTokenEndpoint(raw: string | null): string | undefined {
  if (!raw || !raw.trim().startsWith('{')) return undefined;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return typeof obj.tokenEndpoint === 'string' && obj.tokenEndpoint.trim()
      ? obj.tokenEndpoint.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

export async function saveOAuthTokens(
  tokens: SaveOAuthTokensInput,
  vault: VaultAdapter = defaultVaultAdapter
): Promise<void> {
  const record: StoredOAuthVaultRecord = {
    v: 1,
    method: 'oauth',
    accessToken: tokens.accessToken.trim(),
    ...(tokens.refreshToken?.trim() ? { refreshToken: tokens.refreshToken.trim() } : {}),
    expiresAt:
      typeof tokens.expiresAt === 'number' && Number.isFinite(tokens.expiresAt)
        ? tokens.expiresAt
        : null,
    scope: tokens.scope?.trim() || '',
    ...(tokens.tokenEndpoint?.trim() ? { tokenEndpoint: tokens.tokenEndpoint.trim() } : {}),
  };
  await vault.save(JSON.stringify(record));
}

export async function loadElevenCredentials(
  vault: VaultAdapter = defaultVaultAdapter
): Promise<ElevenCredentials | null> {
  const raw = await vault.read();
  return parseVaultRecord(raw);
}

export async function clearCredentials(
  vault: VaultAdapter = defaultVaultAdapter
): Promise<void> {
  await vault.remove();
}

export type EnsureFreshCredentialsResult =
  | { ok: true; creds: ElevenCredentials; refreshed: boolean }
  | { ok: false; reason: 'missing' | 'needs_reconnect' | 'network'; message: string };

export interface EnsureFreshCredentialsOptions extends TimeoutTimerDeps {
  vault?: VaultAdapter;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  skewMs?: number;
  tokenEndpoint?: string;
  discoverTokenEndpoint?: () => Promise<string | null>;
  clientId?: string;
  timeoutMs?: number;
  forceRefresh?: boolean;
  onRefreshed?: (creds: Extract<ElevenCredentials, { method: 'oauth' }>) => void;
  onNeedsReconnect?: () => void;
}

let activeRefreshPromise: Promise<EnsureFreshCredentialsResult> | null = null;

async function performRefresh(input: {
  current: Extract<ElevenCredentials, { method: 'oauth' }>;
  storedEndpoint?: string;
  opts: EnsureFreshCredentialsOptions;
}): Promise<EnsureFreshCredentialsResult> {
  const { current, opts } = input;
  const vault = opts.vault ?? defaultVaultAdapter;
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const nowFn = opts.nowFn ?? (() => Date.now());
  const timeoutMs = opts.timeoutMs ?? ELEVEN_REFRESH_TIMEOUT_MS;

  if (!current.refreshToken?.trim()) {
    await vault.remove();
    opts.onNeedsReconnect?.();
    return {
      ok: false,
      reason: 'needs_reconnect',
      message: 'Your ElevenLabs sign-in expired — sign in again.',
    };
  }

  let tokenEndpoint = opts.tokenEndpoint?.trim() || input.storedEndpoint || '';
  if (!tokenEndpoint && opts.discoverTokenEndpoint) {
    try {
      tokenEndpoint = (await opts.discoverTokenEndpoint())?.trim() || '';
    } catch {
      tokenEndpoint = '';
    }
  }
  if (!tokenEndpoint) {
    return {
      ok: false,
      reason: 'network',
      message: 'Could not reach ElevenLabs to refresh your sign-in. Try again.',
    };
  }

  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', current.refreshToken);
  form.set('client_id', opts.clientId || OAUTH_CLIENT_METADATA_URL);

  const secrets = [current.accessToken, current.refreshToken];
  const redact = (value: string) => {
    let out = scrub(value, current.accessToken);
    for (const s of secrets) {
      if (s && s.length >= 4) {
        out = out.split(s).join('[REDACTED]');
      }
    }
    return out;
  };

  try {
    const { response, text } = await fetchTextWithTimeout(
      fetchFn,
      tokenEndpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
      },
      {
        timeoutMs,
        maxMs: timeoutMs,
        setTimeoutFn: opts.setTimeoutFn,
        clearTimeoutFn: opts.clearTimeoutFn,
      }
    );

    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const errCode = typeof parsed?.error === 'string' ? parsed.error.toLowerCase() : '';
      if (
        response.status === 400 ||
        response.status === 401 ||
        errCode === 'invalid_grant'
      ) {
        await vault.remove();
        opts.onNeedsReconnect?.();
        return {
          ok: false,
          reason: 'needs_reconnect',
          message: 'Your ElevenLabs sign-in expired — sign in again.',
        };
      }
      return {
        ok: false,
        reason: 'network',
        message: 'Could not refresh your ElevenLabs sign-in right now. Try again.',
      };
    }

    const newAccessToken =
      typeof parsed?.access_token === 'string' ? parsed.access_token.trim() : '';
    if (!newAccessToken) {
      await vault.remove();
      opts.onNeedsReconnect?.();
      return {
        ok: false,
        reason: 'needs_reconnect',
        message: 'Your ElevenLabs sign-in expired — sign in again.',
      };
    }

    const rotatedRefresh =
      typeof parsed?.refresh_token === 'string' && parsed.refresh_token.trim()
        ? parsed.refresh_token.trim()
        : current.refreshToken;
    const expiresInSec =
      typeof parsed?.expires_in === 'number' ? parsed.expires_in : undefined;
    const nextExpiresAt = computeExpiresAt({ expiresInSec, now: nowFn() });
    const nextScope =
      typeof parsed?.scope === 'string' && parsed.scope.trim()
        ? parsed.scope.trim()
        : current.scope || '';

    await saveOAuthTokens(
      {
        accessToken: newAccessToken,
        refreshToken: rotatedRefresh,
        expiresAt: nextExpiresAt,
        scope: nextScope,
        tokenEndpoint,
      },
      vault
    );

    const updatedCreds: Extract<ElevenCredentials, { method: 'oauth' }> = {
      method: 'oauth',
      accessToken: newAccessToken,
      refreshToken: rotatedRefresh,
      expiresAt: nextExpiresAt,
      scope: nextScope,
    };
    opts.onRefreshed?.(updatedCreds);

    return { ok: true, creds: updatedCreds, refreshed: true };
  } catch (err) {
    if (err instanceof NetTimeoutError) {
      return {
        ok: false,
        reason: 'network',
        message: 'Refreshing your ElevenLabs sign-in timed out. Try again.',
      };
    }
    return {
      ok: false,
      reason: 'network',
      message: redact('Could not reach ElevenLabs to refresh your sign-in. Try again.'),
    };
  }
}

/**
 * Loads ElevenLabs credentials from the encrypted device vault and ensures OAuth tokens
 * are fresh using a single-flight refresh lock so concurrent callers share one request.
 */
export async function ensureFreshCredentials(
  opts: EnsureFreshCredentialsOptions = {}
): Promise<EnsureFreshCredentialsResult> {
  if (activeRefreshPromise && opts.vault === undefined) {
    return activeRefreshPromise;
  }

  const vault = opts.vault ?? defaultVaultAdapter;
  const nowFn = opts.nowFn ?? (() => Date.now());
  const raw = await vault.read();
  const creds = parseVaultRecord(raw);

  if (!creds) {
    return {
      ok: false,
      reason: 'missing',
      message: 'Connect ElevenLabs in Settings first.',
    };
  }

  const action = opts.forceRefresh && creds.method === 'oauth'
    ? creds.refreshToken
      ? 'refresh'
      : 'reconnect'
    : nextAction(creds, nowFn(), opts.skewMs);

  if (action === 'use') {
    return { ok: true, creds, refreshed: false };
  }

  if (action === 'reconnect' || creds.method !== 'oauth') {
    await vault.remove();
    opts.onNeedsReconnect?.();
    return {
      ok: false,
      reason: 'needs_reconnect',
      message: 'Your ElevenLabs sign-in expired — sign in again.',
    };
  }

  const storedEndpoint = readStoredTokenEndpoint(raw);
  const run = async () => performRefresh({ current: creds, storedEndpoint, opts });

  if (opts.vault !== undefined) {
    if (!activeRefreshPromise) {
      activeRefreshPromise = run().finally(() => {
        activeRefreshPromise = null;
      });
    }
    return activeRefreshPromise;
  }

  activeRefreshPromise = run().finally(() => {
    activeRefreshPromise = null;
  });
  return activeRefreshPromise;
}

/** Test-only helper to clear any leaked single-flight state between isolated tests. */
export function resetSingleFlightForTests(): void {
  activeRefreshPromise = null;
}
