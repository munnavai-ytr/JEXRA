'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Play,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { CompileReport } from '@/lib/shortkit/spec/compile';
import type { SpecIssue } from '@/lib/shortkit/spec/issues';
import type { ShortSpec } from '@/lib/shortkit/spec/schema';

export function ScriptPreviewPanel({
  spec,
  report,
  issues,
  rawJson,
  attempts,
  busy,
  onRawJsonChange,
  onValidateRawJson,
  onOpenInEngine,
  onClearStored,
}: {
  spec: ShortSpec | null;
  report: CompileReport | null;
  issues: SpecIssue[];
  rawJson: string;
  attempts: number | null;
  busy: boolean;
  onRawJsonChange: (next: string) => void;
  onValidateRawJson: () => void;
  onOpenInEngine: () => void;
  onClearStored: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [showCamLines, setShowCamLines] = useState(false);

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const fixedCount = issues.filter((i) => i.severity === 'fixed').length;

  const handleCopy = async () => {
    if (!rawJson) return;
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownload = () => {
    if (!rawJson) return;
    const slug = (spec?.title ?? 'short')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'short';
    const blob = new Blob([rawJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jexra-spec-${slug}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!spec && issues.length === 0 && !rawJson) {
    return null;
  }

  return (
    <div className="space-y-4">
      {issues.length > 0 && (
        <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="text-[var(--jx-text-2)] uppercase tracking-wider">
              Validation &amp; Notes
            </span>
            <span className="font-mono text-[11px] text-[var(--jx-text-2)]">
              {errorCount}E · {warningCount}W · {fixedCount}F
            </span>
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {issues.map((iss, idx) => {
              const cls =
                iss.severity === 'error'
                  ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
                  : iss.severity === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    : 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300';
              return (
                <div key={idx} className={`rounded-xl border px-3 py-2 text-xs space-y-0.5 ${cls}`}>
                  <div className="font-mono text-[10px] font-bold">
                    [{iss.code}] {iss.path}
                  </div>
                  <div>{iss.message}</div>
                  {iss.hint && <div className="opacity-80 text-[11px]">{iss.hint}</div>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {spec && (
        <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-[var(--jx-text)] truncate">
                {spec.title}
              </h2>
              <div className="text-[11px] font-mono text-[var(--jx-text-2)]">
                {spec.setId} ({spec.hour}) · {spec.seconds}s · {spec.shots.length} shots ·{' '}
                {spec.language.toUpperCase()}
                {attempts ? ` · ${attempts} turn${attempts > 1 ? 's' : ''}` : ''}
              </div>
            </div>
            {report && (
              <span
                className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-mono font-bold ${
                  report.cameraCheck.pass
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                {report.cameraCheck.pass ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                <span>CAM {report.cameraCheck.pass ? 'PASS' : 'WARN'}</span>
              </span>
            )}
          </div>

          <div className="text-xs text-[var(--jx-text-2)]">
            <span className="font-semibold text-[var(--jx-text)]">Cast: </span>
            {spec.cast.map((c) => `${c.id} (${c.castId} @ ${c.start})`).join(' · ')}
          </div>

          <div className="space-y-1.5">
            {spec.shots.map((shot, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="font-bold text-[var(--jx-text)]">
                    #{idx + 1} · {shot.seconds}s · {shot.framing}/{shot.side}/{shot.height}
                  </span>
                  <span className="text-[var(--jx-text-2)]">
                    {shot.transition} → {shot.move} · focus:{shot.focus}
                  </span>
                </div>
                {shot.acts.length > 0 && (
                  <div className="font-mono text-[10px] text-[var(--jx-text-2)]">
                    Acts:{' '}
                    {shot.acts
                      .map((a) => `${a.actor}.${a.do}${a.to ? `→${a.to}` : ''}`)
                      .join(', ')}
                  </div>
                )}
                {shot.line && (
                  <div className="text-xs text-[var(--jx-text)]">
                    <span className="font-mono font-semibold text-[var(--jx-accent)]">
                      {shot.line.actor}:
                    </span>{' '}
                    “{shot.line.text}”
                  </div>
                )}
              </div>
            ))}
          </div>

          {report && (
            <div className="border-t border-[var(--jx-border)] pt-2">
              <button
                type="button"
                onClick={() => setShowCamLines((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]"
              >
                <span>Camera check details</span>
                {showCamLines ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showCamLines && (
                <div className="mt-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5 font-mono text-[10px] leading-relaxed space-y-0.5 overflow-x-auto">
                  {report.cameraCheck.lines.map((line, i) => (
                    <div
                      key={i}
                      className={
                        line.includes('FAIL')
                          ? 'text-red-600 dark:text-red-400'
                          : line.includes('PASS')
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[var(--jx-text-2)]'
                      }
                    >
                      {line}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={busy || errorCount > 0}
              onClick={onOpenInEngine}
              className="w-full min-h-[42px] rounded-xl jexra-gradient px-4 py-2 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>Open in Engine test</span>
            </button>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2 py-1.5 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2 py-1.5 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
              <button
                type="button"
                onClick={onClearStored}
                className="min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 inline-flex items-center justify-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
        <button
          type="button"
          onClick={() => setShowJson((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]"
        >
          <span>Raw ShortSpec JSON Editor</span>
          {showJson ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showJson && (
          <div className="space-y-2">
            <textarea
              value={rawJson}
              onChange={(e) => onRawJsonChange(e.target.value)}
              rows={10}
              spellCheck={false}
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 font-mono text-[11px] leading-relaxed text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
            <button
              type="button"
              disabled={busy || !rawJson.trim()}
              onClick={onValidateRawJson}
              className="w-full min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Validate &amp; compile JSON</span>
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
