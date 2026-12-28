'use client';

import { useState } from 'react';
import { Activity, AlertTriangle, Check, CheckCircle2, Copy, Loader2, XCircle } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import {
  formatFeatureHealthReport,
  runFeatureHealthChecks,
  type FeatureHealthReport,
  type HealthStatus,
} from '@/lib/diagnostics/featureHealth';
import {
  collectLastHealthErrors,
  createBrowserHealthProbes,
} from '@/lib/diagnostics/browserProbes';

function StatusIcon({ status }: { status: HealthStatus }) {
  if (status === 'ok') {
    return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />;
  }
  if (status === 'warn') {
    return <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />;
  }
  return <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />;
}

export function FeatureHealthPanel() {
  const addToast = useAppStore((s) => s.addToast);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<FeatureHealthReport | null>(null);
  const [copied, setCopied] = useState(false);

  const handleRun = async () => {
    if (running) return;
    setRunning(true);
    try {
      const next = await runFeatureHealthChecks(createBrowserHealthProbes(), {
        nowIso: () => new Date().toISOString(),
        lastErrors: collectLastHealthErrors(),
      });
      setReport(next);
      addToast({
        type: next.failed > 0 ? 'error' : 'success',
        title: 'Health checks complete',
        message: `${next.passed} ok · ${next.warnings} warn · ${next.failed} fail`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Health check failed',
        message: err instanceof Error ? err.message : 'Unexpected error.',
      });
    } finally {
      setRunning(false);
    }
  };

  const handleCopy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(formatFeatureHealthReport(report));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      addToast({ type: 'success', title: 'Health report copied' });
    } catch {
      addToast({ type: 'error', title: 'Could not copy health report' });
    }
  };

  return (
    <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--jx-text)]">
            <Activity className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
            <span>Feature health</span>
          </p>
          <p className="text-[11px] text-[var(--jx-text-2)] mt-0.5">
            Free checks only — uses zero AI or voice credits.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRun()}
          disabled={running}
          className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          {running && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>{running ? 'Checking…' : 'Run free checks'}</span>
        </button>
      </div>

      {report && (
        <div className="space-y-3 pt-2 border-t border-[var(--jx-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-mono text-[var(--jx-text-2)]">
              {report.passed} ok · {report.warnings} warn · {report.failed} fail
            </span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="min-h-[32px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy health report</span>
                </>
              )}
            </button>
          </div>

          <ul className="space-y-1.5">
            {report.rows.map((row) => (
              <li
                key={row.id}
                className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 py-2 flex items-start gap-2"
              >
                <StatusIcon status={row.status} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--jx-text)] truncate">
                      {row.label}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--jx-text-3)] shrink-0">
                      {row.checkedAtIso.slice(11, 19)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--jx-text-2)] leading-snug break-words mt-0.5">
                    {row.reason}
                  </p>
                </div>
              </li>
            ))}
          </ul>

          {report.lastErrors.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-[var(--jx-border)]">
              <p className="text-[11px] font-semibold text-rose-500">Last errors</p>
              <ul className="space-y-1">
                {report.lastErrors.map((msg, idx) => (
                  <li
                    key={`${idx}-${msg.slice(0, 12)}`}
                    className="rounded-lg bg-rose-500/10 border border-rose-500/20 px-2.5 py-1.5 text-[11px] font-mono text-rose-500 dark:text-rose-400 break-words"
                  >
                    {msg}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
