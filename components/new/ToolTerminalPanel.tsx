'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  executeTerminalCommand,
  MAX_COMMAND_HISTORY,
  MAX_COMMAND_INPUT_LENGTH,
  type TerminalCommandContext,
  type TerminalLogEntry,
  type TerminalLogLevel,
} from '@/lib/terminal/commandRegistry';

interface ToolTerminalPanelProps {
  logs: TerminalLogEntry[];
  context: TerminalCommandContext;
  onClearLogs?: () => void;
  defaultOpen?: boolean;
}

const QUICK_COMMANDS = ['help', 'status', 'timeline', 'sync-check'] as const;

function levelColorClass(level: TerminalLogLevel): string {
  switch (level) {
    case 'success':
      return 'text-emerald-400';
    case 'warn':
      return 'text-amber-300';
    case 'error':
      return 'text-rose-400';
    case 'tool':
      return 'text-[var(--jx-accent)]';
    case 'info':
    default:
      return 'text-[var(--jx-text-2)]';
  }
}

function formatClockStamp(): string {
  const nowTs = new Date();
  const mm = String(nowTs.getMinutes()).padStart(2, '0');
  const ss = String(nowTs.getSeconds()).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function ToolTerminalPanel({
  logs,
  context,
  onClearLogs,
  defaultOpen = false,
}: ToolTerminalPanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const [open, setOpen] = useState(defaultOpen);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [commandLines, setCommandLines] = useState<TerminalLogEntry[]>([]);
  const [copied, setCopied] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  const combinedRows = useMemo(() => {
    const merged = [...logs, ...commandLines];
    if (merged.length > 260) {
      return merged.slice(merged.length - 260);
    }
    return merged;
  }, [logs, commandLines]);

  useEffect(() => {
    if (!open) return;
    const el = viewportRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, combinedRows.length]);

  const runCommand = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    const stamp = formatClockStamp();
    const result = executeTerminalCommand(trimmed, {
      ...context,
      logs,
    });

    setHistory((prev) => [trimmed, ...prev.filter((h) => h !== trimmed)].slice(0, MAX_COMMAND_HISTORY));
    setHistoryCursor(-1);
    setInput('');

    if (result.action === 'clear') {
      setCommandLines([]);
      onClearLogs?.();
      return;
    }

    const baseSeq = ++seqRef.current;
    const promptRow: TerminalLogEntry = {
      id: `cmd-${baseSeq}`,
      timestamp: stamp,
      level: 'tool',
      source: 'cmd',
      message: `$ ${trimmed}`,
    };

    const outputRows: TerminalLogEntry[] = result.lines.map((line, idx) => ({
      id: `out-${baseSeq}-${idx}`,
      timestamp: stamp,
      level: line.level,
      source: result.command || 'term',
      message: line.text,
    }));

    setCommandLines((prev) => {
      const next = [...prev, promptRow, ...outputRows];
      return next.length > 160 ? next.slice(next.length - 160) : next;
    });
  };

  const handleCopyAll = async () => {
    const text = combinedRows
      .map((row) => `[${row.timestamp}] [${row.source}] ${row.message}`)
      .join('\n');
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard unavailability
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runCommand(input);
      return;
    }
    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
      e.preventDefault();
      const nextIdx = Math.min(history.length - 1, historyCursor + 1);
      setHistoryCursor(nextIdx);
      setInput(history[nextIdx] ?? '');
      return;
    }
    if (e.key === 'ArrowDown') {
      if (historyCursor <= 0) {
        setHistoryCursor(-1);
        setInput('');
        return;
      }
      e.preventDefault();
      const nextIdx = historyCursor - 1;
      setHistoryCursor(nextIdx);
      setInput(history[nextIdx] ?? '');
    }
  };

  const latestPreview = combinedRows[combinedRows.length - 1];

  return (
    <section
      aria-label="Tool Terminal"
      className="w-full max-w-md rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
    >
      {/* Header Toggle */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            setTimeout(() => inputRef.current?.focus(), 60);
          }
        }}
        className="w-full min-h-[46px] px-3.5 py-2 flex items-center justify-between gap-2.5 text-left hover:bg-[var(--jx-surface-2)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span className="w-7 h-7 rounded-lg bg-[var(--jx-surface-2)] flex items-center justify-center shrink-0 text-[var(--jx-accent)]">
            <Terminal className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[var(--jx-text)]">
                Tool Terminal
              </span>
              <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)]">
                {combinedRows.length}
              </span>
            </div>
            {!open && latestPreview && (
              <p className="text-[11px] font-mono text-[var(--jx-text-3)] truncate">
                [{latestPreview.source}] {latestPreview.message}
              </p>
            )}
          </div>
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
        )}
      </button>

      {/* Collapsible Drawer */}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="tool-terminal-body"
            initial={prefersReducedMotion ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="border-t border-[var(--jx-border)] bg-[#0b0c10] flex flex-col">
              {/* Toolbar */}
              <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {QUICK_COMMANDS.map((cmd) => (
                    <motion.button
                      key={cmd}
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      onClick={() => runCommand(cmd)}
                      className="min-h-[30px] px-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] font-mono text-[11px] text-zinc-300 shrink-0 transition-colors"
                    >
                      {cmd}
                    </motion.button>
                  ))}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopyAll()}
                    aria-label="Copy terminal output"
                    className="min-w-[30px] min-h-[30px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => runCommand('clear')}
                    aria-label="Clear terminal"
                    className="min-w-[30px] min-h-[30px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Log Stream */}
              <div
                ref={viewportRef}
                role="log"
                aria-live="polite"
                className="px-3 py-2.5 h-44 overflow-y-auto font-mono text-[11.5px] leading-relaxed space-y-1 text-left"
              >
                {combinedRows.length === 0 ? (
                  <p className="text-zinc-500">
                    Waiting for live pipeline telemetry. Type &quot;help&quot; for commands.
                  </p>
                ) : (
                  combinedRows.map((entry) => (
                    <div key={entry.id} className="flex items-start gap-2 break-words">
                      <span className="text-zinc-600 shrink-0 tabular-nums">
                        {entry.timestamp}
                      </span>
                      <span className="text-zinc-500 shrink-0">[{entry.source}]</span>
                      <span className={`${levelColorClass(entry.level)} flex-1 min-w-0`}>
                        {entry.message}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {/* Command Input */}
              <div className="px-3 py-2 border-t border-white/[0.06] flex items-center gap-2 bg-[#090a0d]">
                <span className="font-mono text-[12px] text-[var(--jx-accent)] shrink-0">$</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  maxLength={MAX_COMMAND_INPUT_LENGTH}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="help, timeline, sync-check, status..."
                  aria-label="Tool terminal command input"
                  className="flex-1 min-w-0 bg-transparent font-mono text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                />
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => runCommand(input)}
                  disabled={!input.trim()}
                  aria-label="Run command"
                  className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 disabled:opacity-35 transition-colors"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" />
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
