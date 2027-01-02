import type { ConnectionProviderId } from './registry';

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * Validates and normalizes an internal redirect target path.
 * Rejects external origins, protocol-relative URLs, backslashes, schemes, and control chars.
 */
export function sanitizeReturnPath(
  raw: string | null | undefined,
  fallback = '/'
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return fallback;

  // Reject anything containing backslashes or protocol schemes before normalization
  if (trimmed.includes('\\') || SCHEME_PREFIX_RE.test(trimmed)) {
    return fallback;
  }

  // Must start with a single leading slash (never //)
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }

  // Decode path prefix to ensure encoded slashes/schemes cannot smuggle an external redirect
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return fallback;
  }
  if (
    CONTROL_CHARS_RE.test(decoded) ||
    decoded.includes('\\') ||
    decoded.startsWith('//') ||
    SCHEME_PREFIX_RE.test(decoded) ||
    /^\/+[/\\]/.test(decoded)
  ) {
    return fallback;
  }

  // Collapse any multiple slashes in the pathname portion (before query/hash)
  const qIdx = trimmed.search(/[?#]/);
  const pathPart = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  const suffix = qIdx === -1 ? '' : trimmed.slice(qIdx);
  const cleanPath = pathPart.replace(/\/{2,}/g, '/');
  if (!cleanPath.startsWith('/') || cleanPath.startsWith('//')) {
    return fallback;
  }

  return `${cleanPath}${suffix}`;
}

export function buildConnectSettingsUrl(
  providerId: ConnectionProviderId,
  returnPath?: string | null
): string {
  const safeReturn = sanitizeReturnPath(returnPath, '/');
  return `/settings?connect=${encodeURIComponent(providerId)}&return=${encodeURIComponent(safeReturn)}`;
}

export function buildNewProjectResumeUrl(): string {
  return '/new?resume=1';
}

export function buildNewProjectReturnUrl(projectId?: string | null): string {
  if (projectId && projectId.trim() && projectId.trim() !== 'draft') {
    return `/new?project=${encodeURIComponent(projectId.trim())}`;
  }
  return buildNewProjectResumeUrl();
}
