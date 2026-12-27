'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import { loadOAuthStash, saveDiagReport } from '@/lib/connections/oauthStash';
import {
  completeOAuthCallback,
  deriveOAuthVerdicts,
  formatScrubbedOAuthReport,
  formatVerdictHeadline,
  OAUTH_CALLBACK_HARD_CAP_MS,
  runStep6TinyVoiceTest,
  type DiagStepOutcome,
  type DiagStepStatus,
  type OAuthCallbackDiagnostics,
  type OAuthDiagnosticVerdicts,
  type StoredDiagReport,
} from '@/lib/connections/elevenlabs/browser/oauthTest';
import { verifyElevenCapabilities } from '@/lib/connections/elevenlabs/oauth/browser/capabilityCheck';
import { completeElevenSignIn } from '@/lib/connections/elevenlabs/oauth/browser/signIn';
import { formatCapabilitySummary } from '@/lib/connections/elevenlabs/oauth/capability';
import {
  describeSignInPhase,
  type ElevenSignInPhase,
} from '@/lib/connections/elevenlabs/oauth/signInPolicy';
import { useConnectionsStore } from '@/lib/connections/useConnectionsStore';
import {
  ELEVENLABS_MCP_DEFAULT_URL,
  OAUTH_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_URI,
} from '@/lib/connections/config';
import { useAppStore } from '@/store/useAppStore';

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

function appendOAuthStatus(path: string, status: 'connected' | 'unsupported' | 'cancelled' | 'network'): string {
  const [base, hash = ''] = path.split('#');
  const sep = base.includes('?') ? '&' : '?';
  const next = base.includes('oauth=') ? base : `${base}${sep}oauth=${status}`;
  return hash ? `${next}#${hash}` : next;
}

function OAuthCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialSearch = useMemo(() => searchParams.toString(), [searchParams]);
  const ranRef = useRef(false);

  const [mode, setMode] = useState<'detecting' | 'connect' | 'diag'>('detecting');
  const [running, setRunning] = useState(true);
  const [statusLabel, setStatusLabel] = useState('Starting verification');
  const [statusStep, setStatusStep] = useState(3);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [stoppedTooLong, setStoppedTooLong] = useState(false);

  const [steps, setSteps] = useState<DiagStepOutcome[]>([]);
  const [verdicts, setVerdicts] = useState<OAuthDiagnosticVerdicts | null>(null);
  const [accessToken, setAccessToken] = useState<string>('');
  const [mcpUrl, setMcpUrl] = useState(ELEVENLABS_MCP_DEFAULT_URL);
  const [clientId, setClientId] = useState(OAUTH_CLIENT_METADATA_URL);
  const [redirectUri, setRedirectUri] = useState(OAUTH_REDIRECT_URI);
  const [diagnostics, setDiagnostics] = useState<OAuthCallbackDiagnostics | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [connectDoneMessage, setConnectDoneMessage] = useState<string | null>(null);
  const [connectFallbackUrl, setConnectFallbackUrl] = useState('/settings/connected');
  const [connectPhase, setConnectPhase] = useState<ElevenSignInPhase>('stash');
  const [connectReportText, setConnectReportText] = useState<string>('');
  const [connectStalled, setConnectStalled] = useState(false);
  const [connectCopied, setConnectCopied] = useState(false);
  const [copied, setCopied] = useState(false);

  const [confirmVoiceOpen, setConfirmVoiceOpen] = useState(false);
  const [runningVoiceTest, setRunningVoiceTest] = useState(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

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

    const params = new URLSearchParams(
      capturedSearch.startsWith('?') ? capturedSearch.slice(1) : capturedSearch
    );
    const state = params.get('state') ?? undefined;
    const peek = state ? loadOAuthStash({ state }) : null;
    const detectedPurpose = peek && peek.ok ? peek.stash.purpose : 'diag';

    let active = true;

    if (detectedPurpose === 'connect') {
      const runConnect = async () => {
        await Promise.resolve();
        if (!active) return;
        setMode('connect');
        setStatusLabel('Finishing sign-in');
        try {
          const res = await completeElevenSignIn({
            search: capturedSearch,
            onPhase: (phase) => {
              if (active) setConnectPhase(phase);
            },
            onConnected: ({ scope, expiresAt, connectedAt }) => {
              useConnectionsStore.getState().setElevenLabsConnected({
                method: 'oauth',
                scope,
                tokenExpiresAt: expiresAt,
                connectedAt,
              });
            },
          });
          if (!active) return;
          setConnectFallbackUrl(res.redirectTo || '/settings/connected');
          setConnectReportText(res.reportText || '');
          if (res.ok) {
            useAppStore.getState().addToast({
              type: 'success',
              title: 'ElevenLabs connected',
            });
            setConnectDoneMessage('ElevenLabs connected. Returning…');
            setRunning(false);
            router.replace(appendOAuthStatus(res.redirectTo, 'connected'));
          } else {
            const isStall = res.reason === 'stalled' || res.reason === 'vault_unavailable';
            setConnectStalled(isStall);
            setErrorBanner(res.message);
            setRunning(false);
            if (!isStall && res.reason !== 'cancelled') {
              router.replace(res.redirectTo);
            }
          }
        } catch {
          if (!active) return;
          setErrorBanner('Could not finish ElevenLabs sign-in. Try again or use an API key.');
          setRunning(false);
        }
      };
      void runConnect();
      return () => {
        active = false;
      };
    }

    const runDiag = async () => {
      await Promise.resolve();
      if (!active) return;
      setMode('diag');
      // Hard UI safety guard in case anything unexpectedly stalls
      let safetyTimer: number | null = window.setTimeout(() => {
        if (!active) return;
        setStoppedTooLong(true);
        setErrorBanner('Stopped: took too long. Showing partial results below.');
        setRunning(false);
      }, OAUTH_CALLBACK_HARD_CAP_MS + 2000);

      try {
        const result = await completeOAuthCallback({
          search: capturedSearch,
          hardCapMs: OAUTH_CALLBACK_HARD_CAP_MS,
          onStatus: ({ step, label }) => {
            if (!active) return;
            setStatusStep(step);
            setStatusLabel(label);
          },
          onStep: (outcome) => {
            if (!active) return;
            setSteps((prev) => {
              const next = [...prev.filter((s) => s.step !== outcome.step), outcome].sort(
                (a, b) => a.step - b.step
              );
              setVerdicts(deriveOAuthVerdicts(next));
              return next;
            });
          },
        });
        if (!active) return;
        setMcpUrl(result.mcpUrl);
        setClientId(result.clientId);
        setRedirectUri(result.redirectUri);
        setSteps(result.steps);
        setDiagnostics(result.diagnostics);
        setStoppedTooLong(result.stoppedTooLong);
        setAccessToken(result.accessToken ?? '');
        setErrorBanner(result.errorBanner ?? null);

        let finalVerdicts = result.verdicts;
        if (result.accessToken && !result.stoppedTooLong) {
          const cap = await verifyElevenCapabilities({
            method: 'oauth',
            accessToken: result.accessToken,
          });
          if (!active) return;
          finalVerdicts = {
            ...finalVerdicts,
            capabilitySummary: formatCapabilitySummary(cap),
          };
          saveDiagReport({
            mcpUrl: result.mcpUrl,
            clientId: result.clientId,
            redirectUri: result.redirectUri,
            updatedAt: new Date().toISOString(),
            stashSource: result.stashSource,
            diagnostics: result.diagnostics,
            verdicts: finalVerdicts,
            stoppedTooLong: result.stoppedTooLong,
            steps: result.steps,
          });
        }
        setVerdicts(finalVerdicts);
      } catch (err) {
        if (!active) return;
        setErrorBanner(err instanceof Error ? err.message : 'Callback verification failed.');
      } finally {
        if (safetyTimer !== null) {
          window.clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        if (active) setRunning(false);
      }
    };

    void runDiag();
    return () => {
      active = false;
    };
  }, [initialSearch, router]);

  const orderedSteps = useMemo(
    () => [...steps].sort((a, b) => a.step - b.step),
    [steps]
  );

  const headlineLines = useMemo(
    () => formatVerdictHeadline(verdicts ?? deriveOAuthVerdicts(orderedSteps)),
    [verdicts, orderedSteps]
  );

  const handleCopyReport = async () => {
    const report = formatScrubbedOAuthReport({
      mcpUrl,
      clientId,
      redirectUri,
      steps: orderedSteps,
      diagnostics: diagnostics ?? undefined,
      verdicts: verdicts ?? undefined,
      stoppedTooLong,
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
          verdicts: verdicts ?? deriveOAuthVerdicts(next),
          stoppedTooLong,
          steps: next,
        };
        saveDiagReport(payload);
        return next;
      });
    } finally {
      setRunningVoiceTest(false);
    }
  };

  const handleCopyConnectReport = async () => {
    if (!connectReportText) return;
    try {
      await navigator.clipboard.writeText(connectReportText);
      setConnectCopied(true);
      window.setTimeout(() => setConnectCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (mode === 'connect') {
    return (
      <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/30 flex items-center justify-center shrink-0">
              {running ? (
                <Loader2 className="w-5 h-5 text-[var(--jx-accent)] animate-spin" />
              ) : errorBanner ? (
                <AlertCircle className="w-5 h-5 text-rose-400" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="text-base font-bold text-[var(--jx-text)]">
                {running
                  ? 'Finishing sign-in…'
                  : connectStalled
                    ? 'Sign-in stalled'
                    : errorBanner
                      ? 'Sign-in not completed'
                      : 'ElevenLabs connected'}
              </h1>
              <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                {running
                  ? `${describeSignInPhase(connectPhase)} (${elapsedSec}s). Tokens stay encrypted on this device only.`
                  : errorBanner || connectDoneMessage || 'Returning to JEXRA…'}
              </p>
            </div>
          </div>

          {connectStalled && !running ? (
            <div className="space-y-2">
              <Link
                href="/settings/connected"
                className="w-full min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <span>Use API key</span>
              </Link>
              {connectReportText && (
                <button
                  type="button"
                  onClick={() => void handleCopyConnectReport()}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  {connectCopied ? (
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
              )}
            </div>
          ) : (
            <Link
              href={connectFallbackUrl}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{running ? 'Cancel' : 'Back to Connected'}</span>
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] pb-14">
      <div className="max-w-2xl mx-auto px-4 pt-6 space-y-4">
        <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-accent)]/15 border border-[var(--jx-accent)]/30 flex items-center justify-center shrink-0">
              {running ? (
                <Loader2 className="w-5 h-5 text-[var(--jx-accent)] animate-spin" />
              ) : (
                <ShieldCheck className="w-5 h-5 text-[var(--jx-accent)]" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="text-base font-bold text-[var(--jx-text)]">
                ElevenLabs connection test — result
              </h1>
              <p className="text-xs text-[var(--jx-text-2)]">
                {running
                  ? `Running step ${statusStep}… ${elapsedSec}s (${statusLabel})`
                  : stoppedTooLong
                    ? 'Stopped: took too long. Partial results saved below.'
                    : 'OAuth verification finished. All tokens stay strictly in memory and are scrubbed from reports.'}
              </p>
            </div>
          </div>

          {/* Headline verdict block */}
          {(orderedSteps.length > 0 || !running) && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1 font-mono text-xs text-[var(--jx-text)]">
              {headlineLines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          )}

          {errorBanner && (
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
              disabled={orderedSteps.length === 0}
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

            <Link
              href="/lab/eleven-oauth"
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{running ? 'Cancel' : 'Back'}</span>
            </Link>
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
