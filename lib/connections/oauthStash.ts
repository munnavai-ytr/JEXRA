import { scrub } from '@/lib/ai/errorParse';
import { parseBrowserFamily } from '@/lib/gfx/graphicsInfo';
import { sanitizeReturnPath } from './redirect';

export const OAUTH_STASH_PREFIX = 'jexra_oauth_stash_';
export const OAUTH_STASH_LAST_KEY = 'jexra_oauth_stash_last';
export const OAUTH_STASH_COOKIE_NAME = 'jexra_oauth_stash';
export const OAUTH_STASH_DEFAULT_TTL_MS = 10 * 60_000;

export const OAUTH_REPORT_STORAGE_KEY = 'jexra_oauth_diag_report';
export const OAUTH_CONNECT_REPORT_STORAGE_KEY = 'jexra_oauth_connect_report';
export const OAUTH_REPORT_DEFAULT_TTL_MS = 30 * 60_000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
  key?(index: number): string | null;
  readonly length?: number;
}

export interface CookieJarLike {
  read(): string;
  write(cookie: string): void;
}

export interface OAuthStashConfig {
  mcpUrl: string;
  clientId: string;
  redirectUri?: string;
  tokenEndpoint?: string;
  resource?: string;
  scope?: string;
}

export interface OAuthStashStepSummary {
  step: number;
  title: string;
  status: 'idle' | 'running' | 'pass' | 'fail' | 'cors_blocked';
  summary: string;
  details: string[];
}

export type OAuthPurpose = 'diag' | 'connect';

export interface OAuthStashRecord {
  v: 1;
  exp: number;
  purpose: OAuthPurpose;
  returnPath?: string;
  state: string;
  codeVerifier: string;
  config: OAuthStashConfig;
  priorSteps: OAuthStashStepSummary[];
}

export type OAuthStashSource = 'local' | 'session' | 'cookie';

export interface SaveOAuthStashPayload {
  purpose?: OAuthPurpose;
  returnPath?: string;
  state: string;
  codeVerifier: string;
  config: OAuthStashConfig;
  priorSteps?: OAuthStashStepSummary[];
}

export interface OAuthStashEnv {
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  cookies?: CookieJarLike | null;
  ttlMs?: number;
  now?: number;
  isHttps?: boolean;
}

export interface SaveOAuthStashResult {
  ok: boolean;
  exp: number;
  cookieBytes: number;
  wrote: {
    local: boolean;
    session: boolean;
    cookie: boolean;
  };
}

export type LoadOAuthStashResult =
  | { ok: true; source: OAuthStashSource; stash: OAuthStashRecord }
  | { ok: false; reason: 'missing' | 'expired' | 'mismatch' };

export interface OAuthCallbackDiagnostics {
  displayMode: 'standalone' | 'browser' | 'unknown';
  stashSource: OAuthStashSource | 'none';
  cookiesEnabled: boolean | 'unknown';
  localStorageAvailable: boolean;
  sessionStorageAvailable: boolean;
  origin: string;
  referrerHost: string;
  userAgentFamily: string;
}

export interface StoredReportEnvelope<T> {
  v: 1;
  exp: number;
  report: T;
}

interface CompactCookieRecord {
  state: string;
  codeVerifier: string;
  exp: number;
  p?: 'c' | 'd';
  r?: string;
}

function parsePurpose(raw: unknown): OAuthPurpose | null {
  if (raw === undefined || raw === null) return 'diag';
  if (raw === 'diag' || raw === 'connect') return raw;
  return null;
}

function normalizeStashReturnPath(raw: unknown, purpose: OAuthPurpose): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) {
    return purpose === 'connect' ? '/settings/connected' : undefined;
  }
  return sanitizeReturnPath(raw, purpose === 'connect' ? '/settings/connected' : '/');
}

function getDefaultLocalStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function getDefaultSessionStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function getDefaultCookieJar(): CookieJarLike | null {
  if (typeof document === 'undefined') return null;
  return {
    read() {
      try {
        return document.cookie || '';
      } catch {
        return '';
      }
    },
    write(cookie: string) {
      try {
        document.cookie = cookie;
      } catch {
        // Ignore cookie write failures
      }
    },
  };
}

function resolveEnv(env?: OAuthStashEnv) {
  const local = env?.localStorage !== undefined ? env.localStorage : getDefaultLocalStorage();
  const session =
    env?.sessionStorage !== undefined ? env.sessionStorage : getDefaultSessionStorage();
  const cookies = env?.cookies !== undefined ? env.cookies : getDefaultCookieJar();
  const now = typeof env?.now === 'number' ? env.now : Date.now();
  const isHttps =
    typeof env?.isHttps === 'boolean'
      ? env.isHttps
      : typeof window !== 'undefined' && window.location
        ? window.location.protocol !== 'http:'
        : true;
  return { local, session, cookies, now, isHttps };
}

function stashKeyForState(state: string): string {
  return `${OAUTH_STASH_PREFIX}${state}`;
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUtf8(b64url: string): string | null {
  try {
    const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function sanitizeConfig(raw: OAuthStashConfig): OAuthStashConfig {
  const out: OAuthStashConfig = {
    mcpUrl: typeof raw?.mcpUrl === 'string' ? scrub(raw.mcpUrl) : '',
    clientId: typeof raw?.clientId === 'string' ? scrub(raw.clientId) : '',
  };
  if (typeof raw?.redirectUri === 'string' && raw.redirectUri) {
    out.redirectUri = scrub(raw.redirectUri);
  }
  if (typeof raw?.tokenEndpoint === 'string' && raw.tokenEndpoint) {
    out.tokenEndpoint = scrub(raw.tokenEndpoint);
  }
  if (typeof raw?.resource === 'string' && raw.resource) {
    out.resource = scrub(raw.resource);
  }
  if (typeof raw?.scope === 'string' && raw.scope) {
    out.scope = scrub(raw.scope);
  }
  return out;
}

function sanitizePriorSteps(
  steps: OAuthStashStepSummary[] | undefined,
  secrets: string[]
): OAuthStashStepSummary[] {
  if (!Array.isArray(steps)) return [];
  const redact = (value: string): string => {
    let out = scrub(value);
    for (const s of secrets) {
      if (s && s.length >= 4) {
        out = out.split(s).join('[REDACTED]');
      }
    }
    return out;
  };
  return steps
    .filter(
      (s): s is OAuthStashStepSummary =>
        Boolean(s) && typeof s === 'object' && typeof s.step === 'number' && s.step < 3
    )
    .map((s) => ({
      step: s.step,
      title: redact(String(s.title || '')),
      status: s.status,
      summary: redact(String(s.summary || '')),
      details: Array.isArray(s.details) ? s.details.map((d) => redact(String(d))) : [],
    }));
}

function parseStashRecord(raw: string | null): OAuthStashRecord | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (
      obj.v !== 1 ||
      typeof obj.exp !== 'number' ||
      !Number.isFinite(obj.exp) ||
      typeof obj.state !== 'string' ||
      !obj.state ||
      typeof obj.codeVerifier !== 'string' ||
      !obj.codeVerifier
    ) {
      return null;
    }
    const purpose = parsePurpose(obj.purpose);
    if (!purpose) return null;
    const cfg =
      obj.config && typeof obj.config === 'object'
        ? (obj.config as OAuthStashConfig)
        : { mcpUrl: '', clientId: '' };
    const priorSteps = Array.isArray(obj.priorSteps)
      ? (obj.priorSteps as OAuthStashStepSummary[])
      : [];
    const returnPath = normalizeStashReturnPath(obj.returnPath, purpose);
    return {
      v: 1,
      exp: obj.exp,
      purpose,
      ...(returnPath ? { returnPath } : {}),
      state: obj.state,
      codeVerifier: obj.codeVerifier,
      config: sanitizeConfig(cfg),
      priorSteps: sanitizePriorSteps(priorSteps, [obj.state, obj.codeVerifier]),
    };
  } catch {
    return null;
  }
}

function readCookieValue(cookieHeader: string, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  const prefix = `${name}=`;
  for (let i = 0; i < parts.length; i += 1) {
    const trimmed = parts[i].trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length);
    }
  }
  return null;
}

function parseCompactCookie(cookieHeader: string): CompactCookieRecord | null {
  const encoded = readCookieValue(cookieHeader, OAUTH_STASH_COOKIE_NAME);
  if (!encoded) return null;
  const decoded = base64UrlToUtf8(encoded);
  if (!decoded) return null;
  try {
    const obj = JSON.parse(decoded) as Record<string, unknown>;
    if (
      typeof obj.state !== 'string' ||
      !obj.state ||
      typeof obj.codeVerifier !== 'string' ||
      !obj.codeVerifier ||
      typeof obj.exp !== 'number' ||
      !Number.isFinite(obj.exp)
    ) {
      return null;
    }
    if (obj.p !== undefined && obj.p !== 'c' && obj.p !== 'd') {
      return null;
    }
    return {
      state: obj.state,
      codeVerifier: obj.codeVerifier,
      exp: obj.exp,
      ...(obj.p ? { p: obj.p } : {}),
      ...(typeof obj.r === 'string' && obj.r ? { r: obj.r } : {}),
    };
  } catch {
    return null;
  }
}

function checkWebStorage(
  store: StorageLike | null,
  state: string,
  now: number
):
  | { status: 'hit'; record: OAuthStashRecord }
  | { status: 'expired' }
  | { status: 'mismatch' }
  | { status: 'missing' } {
  if (!store) return { status: 'missing' };

  let raw: string | null = null;
  try {
    raw = store.getItem(stashKeyForState(state));
  } catch {
    return { status: 'missing' };
  }

  if (raw) {
    const record = parseStashRecord(raw);
    if (!record) return { status: 'missing' };
    if (now > record.exp) return { status: 'expired' };
    if (!constantTimeEqual(record.state, state)) return { status: 'mismatch' };
    return { status: 'hit', record };
  }

  // Check pointer key to distinguish state mismatch from missing storage
  try {
    const lastState = store.getItem(OAUTH_STASH_LAST_KEY);
    if (lastState && !constantTimeEqual(lastState, state)) {
      const lastRaw = store.getItem(stashKeyForState(lastState));
      const lastRec = parseStashRecord(lastRaw);
      if (lastRec) {
        return now > lastRec.exp ? { status: 'expired' } : { status: 'mismatch' };
      }
    }
  } catch {
    // Ignore pointer read error
  }

  return { status: 'missing' };
}

function pruneExpiredFromStore(store: StorageLike | null, now: number): void {
  if (!store || typeof store.removeItem !== 'function') return;
  if (typeof store.length !== 'number' || typeof store.key !== 'function') return;
  const toRemove: string[] = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (!key || !key.startsWith(OAUTH_STASH_PREFIX) || key === OAUTH_STASH_LAST_KEY) {
        continue;
      }
      const raw = store.getItem(key);
      const parsed = parseStashRecord(raw);
      if (!parsed || now > parsed.exp) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      store.removeItem(key);
    }
  } catch {
    // Best-effort pruning
  }
}

export function saveOAuthStash(
  payload: SaveOAuthStashPayload,
  env?: OAuthStashEnv
): SaveOAuthStashResult {
  const { local, session, cookies, now, isHttps } = resolveEnv(env);
  const ttlMs =
    typeof env?.ttlMs === 'number' && env.ttlMs > 0
      ? env.ttlMs
      : OAUTH_STASH_DEFAULT_TTL_MS;
  const exp = now + ttlMs;
  const ttlSec = Math.max(1, Math.floor(ttlMs / 1000));

  const purpose = parsePurpose(payload.purpose);
  if (!purpose) {
    throw new Error('Invalid OAuth stash purpose.');
  }
  const returnPath = normalizeStashReturnPath(payload.returnPath, purpose);

  // Strictly pick allowlisted fields only — never persist authorization codes or tokens.
  const record: OAuthStashRecord = {
    v: 1,
    exp,
    purpose,
    ...(returnPath ? { returnPath } : {}),
    state: String(payload.state),
    codeVerifier: String(payload.codeVerifier),
    config: sanitizeConfig(payload.config),
    priorSteps: sanitizePriorSteps(payload.priorSteps, [payload.state, payload.codeVerifier]),
  };

  const serialized = JSON.stringify(record);
  const key = stashKeyForState(record.state);
  const wrote = { local: false, session: false, cookie: false };

  if (local) {
    try {
      pruneExpiredFromStore(local, now);
      local.setItem(key, serialized);
      local.setItem(OAUTH_STASH_LAST_KEY, record.state);
      wrote.local = true;
    } catch {
      wrote.local = false;
    }
  }

  if (session) {
    try {
      pruneExpiredFromStore(session, now);
      session.setItem(key, serialized);
      session.setItem(OAUTH_STASH_LAST_KEY, record.state);
      wrote.session = true;
    } catch {
      wrote.session = false;
    }
  }

  const compactPayload: CompactCookieRecord = {
    state: record.state,
    codeVerifier: record.codeVerifier,
    exp,
    p: record.purpose === 'connect' ? 'c' : 'd',
    ...(record.returnPath && record.returnPath.length <= 120
      ? { r: record.returnPath }
      : {}),
  };
  let cookieValue = utf8ToBase64Url(JSON.stringify(compactPayload));
  const secureAttr = isHttps ? '; Secure' : '';
  let cookieStr = `${OAUTH_STASH_COOKIE_NAME}=${cookieValue}; Path=/oauth; Max-Age=${ttlSec}; SameSite=Lax${secureAttr}`;
  let cookieBytes = new TextEncoder().encode(cookieStr).byteLength;

  // Drop returnPath if the cookie would exceed 1 KB
  if (cookieBytes >= 1024 && compactPayload.r) {
    delete compactPayload.r;
    cookieValue = utf8ToBase64Url(JSON.stringify(compactPayload));
    cookieStr = `${OAUTH_STASH_COOKIE_NAME}=${cookieValue}; Path=/oauth; Max-Age=${ttlSec}; SameSite=Lax${secureAttr}`;
    cookieBytes = new TextEncoder().encode(cookieStr).byteLength;
  }

  if (cookies && cookieBytes < 1024) {
    try {
      cookies.write(cookieStr);
      wrote.cookie = true;
    } catch {
      wrote.cookie = false;
    }
  }

  return {
    ok: wrote.local || wrote.session || wrote.cookie,
    exp,
    cookieBytes,
    wrote,
  };
}

export function loadOAuthStash(
  input: { state?: string | null } & OAuthStashEnv
): LoadOAuthStashResult {
  const state = typeof input.state === 'string' ? input.state : '';
  if (!state) return { ok: false, reason: 'missing' };

  const { local, session, cookies, now } = resolveEnv(input);
  let sawExpired = false;
  let sawMismatch = false;

  const localRes = checkWebStorage(local, state, now);
  if (localRes.status === 'hit') {
    return { ok: true, source: 'local', stash: localRes.record };
  }
  if (localRes.status === 'expired') sawExpired = true;
  if (localRes.status === 'mismatch') sawMismatch = true;

  const sessionRes = checkWebStorage(session, state, now);
  if (sessionRes.status === 'hit') {
    return { ok: true, source: 'session', stash: sessionRes.record };
  }
  if (sessionRes.status === 'expired') sawExpired = true;
  if (sessionRes.status === 'mismatch') sawMismatch = true;

  if (cookies) {
    try {
      const compact = parseCompactCookie(cookies.read());
      if (compact) {
        if (now > compact.exp) {
          sawExpired = true;
        } else if (!constantTimeEqual(compact.state, state)) {
          sawMismatch = true;
        } else {
          const cookiePurpose: OAuthPurpose = compact.p === 'c' ? 'connect' : 'diag';
          const cookieReturn = normalizeStashReturnPath(compact.r, cookiePurpose);
          return {
            ok: true,
            source: 'cookie',
            stash: {
              v: 1,
              exp: compact.exp,
              purpose: cookiePurpose,
              ...(cookieReturn ? { returnPath: cookieReturn } : {}),
              state: compact.state,
              codeVerifier: compact.codeVerifier,
              config: { mcpUrl: '', clientId: '' },
              priorSteps: [],
            },
          };
        }
      }
    } catch {
      // Ignore cookie read error
    }
  }

  if (sawMismatch) return { ok: false, reason: 'mismatch' };
  if (sawExpired) return { ok: false, reason: 'expired' };
  return { ok: false, reason: 'missing' };
}

export function clearOAuthStash(state?: string | null, env?: OAuthStashEnv): void {
  const { local, session, cookies, now, isHttps } = resolveEnv(env);

  const wipeStore = (store: StorageLike | null) => {
    if (!store || typeof store.removeItem !== 'function') return;
    try {
      if (state) {
        store.removeItem(stashKeyForState(state));
        const last = store.getItem(OAUTH_STASH_LAST_KEY);
        if (!last || last === state) {
          store.removeItem(OAUTH_STASH_LAST_KEY);
        }
      } else {
        const last = store.getItem(OAUTH_STASH_LAST_KEY);
        if (last) {
          store.removeItem(stashKeyForState(last));
        }
        store.removeItem(OAUTH_STASH_LAST_KEY);
      }
      pruneExpiredFromStore(store, now);
    } catch {
      // Ignore cleanup failures
    }
  };

  wipeStore(local);
  wipeStore(session);

  if (cookies) {
    try {
      const secureAttr = isHttps ? '; Secure' : '';
      cookies.write(`${OAUTH_STASH_COOKIE_NAME}=; Path=/oauth; Max-Age=0; SameSite=Lax${secureAttr}`);
    } catch {
      // Ignore cookie clear failures
    }
  }
}

export function saveDiagReport<T>(report: T, env?: OAuthStashEnv): void {
  const { local, session, now } = resolveEnv(env);
  const ttlMs =
    typeof env?.ttlMs === 'number' && env.ttlMs > 0
      ? env.ttlMs
      : OAUTH_REPORT_DEFAULT_TTL_MS;
  const envelope: StoredReportEnvelope<T> = {
    v: 1,
    exp: now + ttlMs,
    report,
  };
  const serialized = JSON.stringify(envelope);

  for (const store of [local, session]) {
    if (!store) continue;
    try {
      store.setItem(OAUTH_REPORT_STORAGE_KEY, serialized);
    } catch {
      // Ignore write failures
    }
  }
}

export function loadDiagReport<T>(env?: OAuthStashEnv): T | null {
  const { local, session, now } = resolveEnv(env);

  for (const store of [local, session]) {
    if (!store) continue;
    try {
      const raw = store.getItem(OAUTH_REPORT_STORAGE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<StoredReportEnvelope<T>> & Record<string, unknown>;
      if (parsed && parsed.v === 1 && typeof parsed.exp === 'number' && 'report' in parsed) {
        if (now > parsed.exp) {
          store.removeItem?.(OAUTH_REPORT_STORAGE_KEY);
          continue;
        }
        return parsed.report as T;
      }
      // Support pre-F6c.2 raw report objects without envelope
      if (parsed && Array.isArray(parsed.steps)) {
        return parsed as unknown as T;
      }
    } catch {
      // Ignore parse/read errors
    }
  }
  return null;
}

export function clearDiagReport(env?: OAuthStashEnv): void {
  const { local, session } = resolveEnv(env);
  for (const store of [local, session]) {
    try {
      store?.removeItem?.(OAUTH_REPORT_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function saveConnectReport<T>(report: T, env?: OAuthStashEnv): void {
  const { local, session, now } = resolveEnv(env);
  const ttlMs =
    typeof env?.ttlMs === 'number' && env.ttlMs > 0
      ? env.ttlMs
      : OAUTH_REPORT_DEFAULT_TTL_MS;
  const envelope: StoredReportEnvelope<T> = {
    v: 1,
    exp: now + ttlMs,
    report,
  };
  const serialized = JSON.stringify(envelope);

  for (const store of [local, session]) {
    if (!store) continue;
    try {
      store.setItem(OAUTH_CONNECT_REPORT_STORAGE_KEY, serialized);
    } catch {
      // Ignore write failures
    }
  }
}

export function loadConnectReport<T>(env?: OAuthStashEnv): T | null {
  const { local, session, now } = resolveEnv(env);

  for (const store of [local, session]) {
    if (!store) continue;
    try {
      const raw = store.getItem(OAUTH_CONNECT_REPORT_STORAGE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<StoredReportEnvelope<T>>;
      if (parsed && parsed.v === 1 && typeof parsed.exp === 'number' && 'report' in parsed) {
        if (now > parsed.exp) {
          store.removeItem?.(OAUTH_CONNECT_REPORT_STORAGE_KEY);
          continue;
        }
        return parsed.report as T;
      }
    } catch {
      // Ignore parse/read errors
    }
  }
  return null;
}

export function clearConnectReport(env?: OAuthStashEnv): void {
  const { local, session } = resolveEnv(env);
  for (const store of [local, session]) {
    try {
      store?.removeItem?.(OAUTH_CONNECT_REPORT_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors
    }
  }
}

function testStorageUsable(getStore: () => StorageLike | null): boolean {
  try {
    const store = getStore();
    if (!store) return false;
    const probeKey = '__jexra_probe__';
    store.setItem(probeKey, '1');
    const ok = store.getItem(probeKey) === '1';
    store.removeItem?.(probeKey);
    return ok;
  } catch {
    return false;
  }
}

export function collectOAuthCallbackDiagnostics(
  stashSource: OAuthStashSource | 'none'
): OAuthCallbackDiagnostics {
  if (typeof window === 'undefined') {
    return {
      displayMode: 'unknown',
      stashSource,
      cookiesEnabled: 'unknown',
      localStorageAvailable: false,
      sessionStorageAvailable: false,
      origin: 'unknown',
      referrerHost: '(none)',
      userAgentFamily: 'Unknown',
    };
  }

  let displayMode: 'standalone' | 'browser' | 'unknown' = 'browser';
  try {
    const mqStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches;
    const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone;
    if (mqStandalone || iosStandalone === true) {
      displayMode = 'standalone';
    }
  } catch {
    displayMode = 'unknown';
  }

  let referrerHost = '(none)';
  try {
    if (typeof document !== 'undefined' && document.referrer) {
      referrerHost = new URL(document.referrer).host || '(none)';
    }
  } catch {
    referrerHost = '(unparseable)';
  }

  const cookiesEnabled =
    typeof window.navigator !== 'undefined' && typeof window.navigator.cookieEnabled === 'boolean'
      ? window.navigator.cookieEnabled
      : 'unknown';

  const userAgentFamily =
    typeof window.navigator !== 'undefined'
      ? parseBrowserFamily(window.navigator.userAgent || '')
      : 'Unknown';

  return {
    displayMode,
    stashSource,
    cookiesEnabled,
    localStorageAvailable: testStorageUsable(getDefaultLocalStorage),
    sessionStorageAvailable: testStorageUsable(getDefaultSessionStorage),
    origin: window.location?.origin || 'unknown',
    referrerHost,
    userAgentFamily,
  };
}
