import {
  MAX_TERMINAL_LOG_ENTRIES,
  type TerminalLogEntry,
  type TerminalLogLevel,
} from './commandRegistry';

export function formatTerminalElapsed(elapsedSec?: number): string {
  if (typeof elapsedSec !== 'number' || !Number.isFinite(elapsedSec) || elapsedSec < 0) {
    const now = new Date();
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return `${mm}:${ss}`;
  }
  const whole = Math.floor(elapsedSec);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function sanitizeTerminalMessage(raw: string): string {
  return String(raw || '')
    .replace(/AIza[0-9A-Za-z\-_]{16,}/g, '[redacted-key]')
    .replace(/ghp_[0-9A-Za-z]{16,}/g, '[redacted-token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

export function appendTerminalLog(
  entries: TerminalLogEntry[],
  next: {
    level: TerminalLogLevel;
    source: string;
    message: string;
    elapsedSec?: number;
  },
  maxEntries = MAX_TERMINAL_LOG_ENTRIES
): TerminalLogEntry[] {
  const cleanMessage = sanitizeTerminalMessage(next.message);
  if (!cleanMessage) return entries;

  const cleanSource = sanitizeTerminalMessage(next.source).slice(0, 24) || 'engine';
  const prev = entries[entries.length - 1];
  if (
    prev &&
    prev.level === next.level &&
    prev.source === cleanSource &&
    prev.message === cleanMessage
  ) {
    return entries;
  }

  const cap = Math.max(1, Math.min(MAX_TERMINAL_LOG_ENTRIES, maxEntries));
  const item: TerminalLogEntry = {
    id: `tl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: formatTerminalElapsed(next.elapsedSec),
    ...(typeof next.elapsedSec === 'number' ? { elapsedSec: next.elapsedSec } : {}),
    level: next.level,
    source: cleanSource,
    message: cleanMessage,
  };

  const combined = [...entries, item];
  if (combined.length > cap) {
    return combined.slice(combined.length - cap);
  }
  return combined;
}
