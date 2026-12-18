export type DiagKind =
  | 'engine'
  | 'scene'
  | 'export'
  | 'story'
  | 'heat'
  | 'budget'
  | 'context-lost'
  | 'error'
  | 'info';

export type DiagPrimitive = string | number | boolean | null;

export interface DiagEvent {
  t: number;
  kind: DiagKind;
  message: string;
  data?: Record<string, DiagPrimitive>;
}

export const MAX_DIAG_EVENTS = 60;

const ring: DiagEvent[] = [];
const listeners = new Set<() => void>();

function scrubText(raw: string): string {
  // Redact OpenRouter-style keys and Bearer tokens
  let out = raw
    .replace(/sk-or-v1-[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');

  // Strip URL query strings (?foo=bar...) so tokens/params never leak
  out = out.replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]');
  return out;
}

function sanitizeData(
  data?: Record<string, unknown>
): Record<string, DiagPrimitive> | undefined {
  if (!data) return undefined;
  const out: Record<string, DiagPrimitive> = {};
  for (const [k, v] of Object.entries(data)) {
    if (/key|token|secret|auth|password/i.test(k)) {
      out[k] = '[redacted]';
      continue;
    }
    if (v === null || v === undefined) {
      out[k] = null;
    } else if (typeof v === 'string') {
      out[k] = scrubText(v);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    } else {
      out[k] = scrubText(String(v));
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function notify(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function diagLog(
  kind: DiagKind,
  message: string,
  data?: Record<string, unknown>,
  nowMs?: number
): DiagEvent {
  const evt: DiagEvent = {
    t: typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now(),
    kind,
    message: scrubText(message),
    data: sanitizeData(data),
  };
  ring.push(evt);
  if (ring.length > MAX_DIAG_EVENTS) {
    ring.splice(0, ring.length - MAX_DIAG_EVENTS);
  }
  notify();
  return evt;
}

export function diagSnapshot(): DiagEvent[] {
  return ring.map((e) => ({
    ...e,
    data: e.data ? { ...e.data } : undefined,
  }));
}

export function diagClear(): void {
  if (ring.length === 0) return;
  ring.length = 0;
  notify();
}

export function subscribeDiag(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function formatDiagTime(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatDiag(events: readonly DiagEvent[], header?: string): string {
  const lines: string[] = [];
  if (header) {
    lines.push(scrubText(header));
  }
  for (const evt of events) {
    const dataPart = evt.data ? ` ${JSON.stringify(evt.data)}` : '';
    lines.push(`[${formatDiagTime(evt.t)}] ${evt.kind}: ${evt.message}${dataPart}`);
  }
  return lines.join('\n');
}
