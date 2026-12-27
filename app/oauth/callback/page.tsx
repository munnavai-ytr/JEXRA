'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import { saveDiagReport } from '@/lib/connections/oauthStash';
import {
  completeOAuthCallback,
  formatScrubbedOAuthReport,
  runStep6TinyVoiceTest,
  type DiagStepOutcome,
  type DiagStepStatus,
  type OAuthCallbackDiagnostics,
  type StoredDiagReport,
} from '@/lib/connections/elevenlabs/browser/oauthTest';
import {
  ELEVENLABS_MCP_DEFAULT_URL,
  OAUTH_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_URI,
} from '@/lib/connections/config';

function formatStatusChip(status: DiagStepStatus): { label: string; className: string } {
  switch (status) {
    case 'pass':
      return {
        label: 'PASS',
        className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25',
      };
    case 'cors_blocked':
      return {
        label: 'CORS BLOCKED',
        className: 'bg-amber-500/10 text-amber-400 border-amber-500/25',
      };
    case 'running':
      return {
        label: 'RUNNING',
        className: 'bg-sky-500/10 text-sky-400 border-sky-500/25',
      };
    case 'idle':
      return {
        label: 'IDLE',
        className: 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)] border-[var(--jx-border)]',
      };
    case 'fail':
    default:
      return {
        label: 'FAIL',
        className: 'bg-rose-500/10 text-rose-400 border-rose-500/25',
      };
  }
}

function OAuthCallbackInner() {
  const searchParams = useSearchParams();
  const initialSearch = useMemo(() => searchParams.toString(), [searchParams]);
  const ranRef = useRef(false);

  const [running, setRunning] = useState(true);
  const [steps, setSteps] = useState<DiagStepOutcome[]>([]);
  const [accessToken, setAccessToken] = useState<string>('');
  const [mcpUrl, setMcpUrl] = useState(ELEVENLABS_MCP_DEFAULT_URL);
  const [clientId, setClientId] = useState(OAUTH_CLIENT_METADATA_URL);
  const [redirectUri, setRedirectUri] = useState(OAUTH_REDIRECT_URI);
  const [diagnostics, setDiagnostics] = useState<OAuthCallbackDiagnostics | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [confirmVoiceOpen, setConfirmVoiceOpen] = useState(false);
  const [runningVoiceTest, setRunningVoiceTest] = useState(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const capturedSearch =
      typeof window !== 'undefined' && window.location.search
        ? window.location.search
        : initialSearch
          ? `?${initialSearch}`
          : '';

    // Scrub code/state from the browser address bar immediately
    try {
      window.history.replaceState(null, '', '/oauth/callback');
    } catch {
      // Ignore history errors
    }

    let active = true;
    const run = async () => {
      try {
        const result = await completeOAuthCallback({
          search: capturedSearch,
        });
        if (!active) return;
        setMcpUrl(result.mcpUrl);
        setClientId(result.clientId);
        setRedirectUri(result.redirectUri);
        setSteps(result.steps);
        setDiagnostics(result.diagnostics);
        setAccessToken(result.accessToken ?? '');
        setErrorBanner(result.errorBanner ?? null);
      } catch (err) {
        if (!active) return;
        setErrorBanner(err instanceof Error ? err.message : 'Callback verification failed.');
      } finally {
        if (active) setRunning(false);
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [initialSearch]);

  const orderedSteps = useMemo(
    () => [...steps].sort((a, b) => a.step - b.step),
    [steps]
  );

  const handleCopyReport = async () => {
    const report = formatScrubbedOAuthReport({
      mcpUrl,
      clientId,
      redirectUri,
      steps: orderedSteps,
      diagnostics: diagnostics ?? undefined,
      secrets: accessToken ? [accessToken] : [],
    });
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleConfirmTinyVoiceTest = async () => {
    if (!accessToken || runningVoiceTest) return;
    setConfirmVoiceOpen(false);
    setRunningVoiceTest(true);
    try {
      const outcome = await runStep6TinyVoiceTest({ accessToken });
      setSteps((prev) => {
        const next = [...prev.filter((s) => s.step !== outcome.step), outcome].sort(
          (a, b) => a.step - b.step
        );
        const payload: StoredDiagReport = {
          mcpUrl,
          clientId,
          redirectUri,
          updatedAt: new Date().toISOString(),
          stashSource: diagnostics?.stashSource,
          diagnostics: diagnostics ?? undefined,
          steps: next,
        };
        saveDiagReport(payload);
        return next;
      });
    } finally {
      setRunningVoiceTest(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] pb-14">
      <div className="max-w-2xl mx-auto px-4 pt-6 space-y-4">
        <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="text-base font-bold text-[var(--jx-text)]">
                ElevenLabs connection test — result
              </h1>
              <p className="text-xs text-[var(--jx-text-2)]">
                {running
                  ? 'Exchanging code and testing MCP & REST access in memory…'
                  : 'OAuth verification finished. All tokens stay strictly in memory and are scrubbed from reports.'}
              </p>
            </div>
          </div>

          {errorBanner && !running && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorBanner}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleCopyReport()}
              disabled={running || orderedSteps.length === 0}
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied scrubbed report</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                  <span>Copy scrubbed report</span>
                </>
              )}
            </button>

            {accessToken && !running && (
              <button
                type="button"
                disabled={runningVoiceTest}
                onClick={() => setConfirmVoiceOpen((v) => !v)}
                className="min-h-[42px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>
                  {runningVoiceTest
                    ? 'Running voice test…'
                    : 'Run tiny voice test (~25 characters)'}
                </span>
              </button>
            )}
          </div>

          {confirmVoiceOpen && accessToken && !runningVoiceTest && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5 text-xs">
              <p className="text-[var(--jx-text)] font-medium">
                Send one short TTS test request? This uses ~25 characters of your ElevenLabs credits.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmTinyVoiceTest()}
                  className="min-h-[38px] px-3.5 rounded-lg jexra-gradient text-xs font-semibold"
                >
                  Run test
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmVoiceOpen(false)}
                  className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {diagnostics && !running && (
          <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-1.5">
            <h2 className="text-xs font-semibold text-[var(--jx-text)]">Callback diagnostics</h2>
            <p className="text-[11px] font-mono text-[var(--jx-text-3)] break-all">
              displayMode={diagnostics.displayMode} · stashSource={diagnostics.stashSource} ·
              cookies={String(diagnostics.cookiesEnabled)} · localStorage=
              {String(diagnostics.localStorageAvailable)} · sessionStorage=
              {String(diagnostics.sessionStorageAvailable)} · referrerHost=
              {diagnostics.referrerHost} · browser={diagnostics.userAgentFamily}
            </p>
          </div>
        )}

        {orderedSteps.length > 0 && (
          <div className="space-y-2.5">
            {orderedSteps.map((step) => {
              const chip = formatStatusChip(step.status);
              return (
                <div
                  key={step.step}
                  className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold flex items-center gap-1.5 min-w-0">
                      {step.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                      <span className="truncate">{step.title}</span>
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border shrink-0 ${chip.className}`}
                    >
                      {chip.label}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)]">{step.summary}</p>
                  {step.details.length > 0 && (
                    <ul className="space-y-1 text-[11px] font-mono text-[var(--jx-text-3)] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] rounded-xl p-2.5 break-all">
                      {step.details.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <Link
            href="/lab/eleven-oauth"
            className="min-h-[42px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to test screen</span>
          </Link>
          <p className="text-[11px] text-[var(--jx-text-3)]">
            Note: Returning to the test screen may ask to re-verify admin access.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function OAuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-6 text-xs text-[var(--jx-text-2)]">
          Loading OAuth result…
        </div>
      }
    >
      <OAuthCallbackInner />
    </Suspense>
  );
}
