'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  Play,
  Shield,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  ELEVENLABS_MCP_CLAUDE_HINT_URL,
  ELEVENLABS_MCP_DEFAULT_URL,
  OAUTH_CLIENT_METADATA_URL,
  OAUTH_REDIRECT_URI,
} from '@/lib/connections/config';
import {
  clearConnectReport,
  clearDiagReport,
  clearOAuthStash,
  loadConnectReport,
  loadDiagReport,
  saveOAuthStash,
} from '@/lib/connections/oauthStash';
import {
  buildAuthorizeUrl,
  deriveOAuthVerdicts,
  formatScrubbedOAuthReport,
  formatVerdictHeadline,
  generateOAuthState,
  generatePkcePair,
  OAUTH_DIAG_CALLBACK_STORAGE_KEY,
  OAUTH_DIAG_CONFIG_STORAGE_KEY,
  OAUTH_DIAG_VERIFIER_STORAGE_KEY,
  runStep1McpProbe,
  runStep2AsMetadata,
  runStep4TokenExchange,
  runStep5AuthenticatedCheck,
  runStep6TinyVoiceTest,
  type DiagStepOutcome,
  type OAuthDiagCallbackPayload,
  type OAuthDiagnosticVerdicts,
  type StoredDiagReport,
} from '@/lib/connections/elevenlabs/browser/oauthTest';
import { formatCapabilitySummary } from '@/lib/connections/elevenlabs/oauth/capability';
import { verifyElevenCapabilities } from '@/lib/connections/elevenlabs/oauth/browser/capabilityCheck';
import { startElevenSignIn } from '@/lib/connections/elevenlabs/oauth/browser/signIn';
import {
  formatConnectReportText,
  type StoredConnectReport,
} from '@/lib/connections/elevenlabs/oauth/signInPolicy';
import { getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';

interface StoredDiagConfig {
  mcpUrl: string;
  clientId: string;
  tokenEndpoint?: string;
  resource?: string;
}

export function ElevenOAuthLabView() {
  const router = useRouter();
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);
  const addToast = useAppStore((s) => s.addToast);

  const [verified, setVerified] = useState(false);
  const [checkingGuard, setCheckingGuard] = useState(true);

  const [mcpUrl, setMcpUrl] = useState(ELEVENLABS_MCP_DEFAULT_URL);
  const [clientId, setClientId] = useState(OAUTH_CLIENT_METADATA_URL);
  const [authServers, setAuthServers] = useState<string[]>([]);
  const [resource, setResource] = useState<string | undefined>(undefined);
  const [authorizationEndpoint, setAuthorizationEndpoint] = useState<string>('');
  const [tokenEndpoint, setTokenEndpoint] = useState<string>('');
  const [scopeInput, setScopeInput] = useState<string>('');

  // Kept strictly in React state memory, never stored in localStorage/IndexedDB
  const [accessToken, setAccessToken] = useState<string>('');
  const [callbackCode, setCallbackCode] = useState<string>('');
  const [callbackStateMatch, setCallbackStateMatch] = useState<boolean>(false);

  const [steps, setSteps] = useState<Record<number, DiagStepOutcome>>({});
  const [busyStep, setBusyStep] = useState<number | null>(null);
  const [reportUpdatedAt, setReportUpdatedAt] = useState<string | null>(null);
  const [storedVerdicts, setStoredVerdicts] = useState<OAuthDiagnosticVerdicts | null>(null);
  const [capabilityLine, setCapabilityLine] = useState<string | null>(null);
  const [connectReport, setConnectReport] = useState<StoredConnectReport | null>(null);
  const [testingConnectSignIn, setTestingConnectSignIn] = useState(false);

  useEffect(() => {
    let active = true;
    const verifyMount = async () => {
      if (!isAdminSessionActive) {
        router.replace('/');
        return;
      }
      const supabase = getSupabaseClient();
      if (!supabase) {
        router.replace('/');
        return;
      }
      try {
        const { data, error } = await supabase.rpc('is_current_user_admin');
        if (!active) return;
        if (error || data !== true) {
          setAdminSessionActive(false);
          router.replace('/');
          return;
        }
        setVerified(true);
      } catch {
        if (active) {
          setAdminSessionActive(false);
          router.replace('/');
        }
      } finally {
        if (active) setCheckingGuard(false);
      }
    };
    void verifyMount();
    return () => {
      active = false;
    };
  }, [isAdminSessionActive, router, setAdminSessionActive]);

  // Restore any callback report or legacy payload written by /oauth/callback
  useEffect(() => {
    if (!verified) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const rawCfg = window.sessionStorage.getItem(OAUTH_DIAG_CONFIG_STORAGE_KEY);
        if (rawCfg) {
          const cfg = JSON.parse(rawCfg) as StoredDiagConfig;
          if (cfg.mcpUrl) setMcpUrl(cfg.mcpUrl);
          if (cfg.clientId) setClientId(cfg.clientId);
          if (cfg.tokenEndpoint) setTokenEndpoint(cfg.tokenEndpoint);
          if (cfg.resource) setResource(cfg.resource);
        }

        const report = loadDiagReport<StoredDiagReport>();
        if (report && Array.isArray(report.steps)) {
          if (report.mcpUrl) setMcpUrl(report.mcpUrl);
          if (report.clientId) setClientId(report.clientId);
          if (report.updatedAt) setReportUpdatedAt(report.updatedAt);
          if (report.verdicts) {
            setStoredVerdicts(report.verdicts);
            if (report.verdicts.capabilitySummary) {
              setCapabilityLine(report.verdicts.capabilitySummary);
            }
          }
          setSteps((prev) => {
            const merged = { ...prev };
            for (const s of report.steps) {
              if (s && typeof s.step === 'number') {
                merged[s.step] = s;
              }
            }
            return merged;
          });
        }

        const lastConnect = loadConnectReport<StoredConnectReport>();
        if (lastConnect && Array.isArray(lastConnect.phases)) {
          setConnectReport(lastConnect);
        }

        const rawCb = window.sessionStorage.getItem(OAUTH_DIAG_CALLBACK_STORAGE_KEY);
        if (rawCb) {
          const cb = JSON.parse(rawCb) as OAuthDiagCallbackPayload;
          window.sessionStorage.removeItem(OAUTH_DIAG_CALLBACK_STORAGE_KEY);
          if (cb.error) {
            setSteps((prev) => ({
              ...prev,
              3: {
                step: 3,
                title: '3. Authorization Code Redirect',
                status: 'fail',
                summary: `Authorization returned error: ${cb.error}`,
                details: [cb.errorDescription || 'No error_description returned.'],
              },
            }));
          } else if (cb.code) {
            setCallbackCode(cb.code);
            setCallbackStateMatch(cb.stateMatch);
            setSteps((prev) => ({
              ...prev,
              3: {
                step: 3,
                title: '3. Authorization Code Redirect',
                status: cb.stateMatch ? 'pass' : 'fail',
                summary: cb.stateMatch
                  ? 'Callback captured authorization code and verified state.'
                  : 'Callback captured code but PKCE state did not match.',
                details: [
                  `stateMatch: ${cb.stateMatch}`,
                  `receivedAt: ${cb.receivedAt}`,
                  'code received (kept in memory only, redacted from logs).',
                ],
              },
            }));
          }
        }
      } catch {
        // Ignore sessionStorage errors
      }
    });
    return () => {
      active = false;
    };
  }, [verified]);

  const setStepOutcome = useCallback((outcome: DiagStepOutcome) => {
    setSteps((prev) => ({ ...prev, [outcome.step]: outcome }));
  }, []);

  const handleStep1 = async () => {
    setBusyStep(1);
    try {
      const res = await runStep1McpProbe(mcpUrl.trim());
      setStepOutcome(res.outcome);
      setAuthServers(res.authorizationServers);
      setResource(res.resource);
      if (res.scopesSupported.length > 0 && !scopeInput) {
        setScopeInput(res.scopesSupported.join(' '));
      }
    } finally {
      setBusyStep(null);
    }
  };

  const handleStep2 = async () => {
    setBusyStep(2);
    try {
      const res = await runStep2AsMetadata(authServers);
      setStepOutcome(res.outcome);
      if (res.authorizationEndpoint) setAuthorizationEndpoint(res.authorizationEndpoint);
      if (res.tokenEndpoint) setTokenEndpoint(res.tokenEndpoint);
      if (!scopeInput && res.scopesSupported.length > 0) {
        setScopeInput(res.scopesSupported.join(' '));
      }
    } finally {
      setBusyStep(null);
    }
  };

  const handleStep3Redirect = async () => {
    if (!authorizationEndpoint) {
      addToast({ type: 'error', title: 'Run Step 2 first to discover authorization_endpoint' });
      return;
    }
    setBusyStep(3);
    try {
      const state = generateOAuthState();
      const { codeVerifier, codeChallenge } = await generatePkcePair();
      const priorSteps = [steps[1], steps[2]].filter(Boolean);
      clearDiagReport();
      saveOAuthStash({
        state,
        codeVerifier,
        purpose: 'diag',
        config: {
          mcpUrl: mcpUrl.trim(),
          clientId: clientId.trim(),
          redirectUri: OAUTH_REDIRECT_URI,
          tokenEndpoint: tokenEndpoint.trim(),
          resource,
          scope: scopeInput.trim() || undefined,
        },
        priorSteps,
      });

      const authUrl = buildAuthorizeUrl({
        authorizationEndpoint,
        clientId: clientId.trim(),
        redirectUri: OAUTH_REDIRECT_URI,
        codeChallenge,
        state,
        scope: scopeInput.trim() || undefined,
        resource,
      });

      window.location.assign(authUrl);
    } catch (err) {
      setStepOutcome({
        step: 3,
        title: '3. Authorization Code Redirect',
        status: 'fail',
        summary: 'Failed to prepare PKCE authorize redirect.',
        details: [err instanceof Error ? err.message : String(err)],
      });
      setBusyStep(null);
    }
  };

  const handleStep4Exchange = async () => {
    if (!tokenEndpoint || !callbackCode) return;
    setBusyStep(4);
    try {
      const verifier = window.sessionStorage.getItem(OAUTH_DIAG_VERIFIER_STORAGE_KEY) || '';
      clearOAuthStash();

      if (!verifier) {
        setStepOutcome({
          step: 4,
          title: '4. Token exchange (PKCE, in-memory only)',
          status: 'fail',
          summary: 'Missing PKCE code_verifier.',
          details: ['Re-run Step 3 to generate a fresh PKCE pair.'],
        });
        return;
      }

      const res = await runStep4TokenExchange({
        tokenEndpoint,
        code: callbackCode,
        codeVerifier: verifier,
        clientId: clientId.trim(),
        redirectUri: OAUTH_REDIRECT_URI,
        resource,
      });
      setStepOutcome(res.outcome);
      if (res.accessToken) {
        setAccessToken(res.accessToken);
        setCallbackCode('');
      }
    } finally {
      setBusyStep(null);
    }
  };

  const handleStep5Probe = async () => {
    if (!accessToken) return;
    setBusyStep(5);
    try {
      const [out, cap] = await Promise.all([
        runStep5AuthenticatedCheck({
          mcpUrl: mcpUrl.trim(),
          accessToken,
        }),
        verifyElevenCapabilities({
          method: 'oauth',
          accessToken,
          expiresAt: null,
        }),
      ]);
      setStepOutcome(out);
      setCapabilityLine(formatCapabilitySummary(cap));
      setStoredVerdicts(null);
    } finally {
      setBusyStep(null);
    }
  };

  const handleStep6TinyVoice = async () => {
    if (!accessToken) return;
    setBusyStep(6);
    try {
      const out = await runStep6TinyVoiceTest({ accessToken });
      setStepOutcome(out);
    } finally {
      setBusyStep(null);
    }
  };

  const orderedSteps = useMemo(
    () =>
      Object.values(steps).sort((a, b) => a.step - b.step),
    [steps]
  );

  const effectiveVerdicts = useMemo<OAuthDiagnosticVerdicts | null>(() => {
    if (orderedSteps.length === 0) return null;
    const base = storedVerdicts ?? deriveOAuthVerdicts(orderedSteps);
    return capabilityLine ? { ...base, capabilitySummary: capabilityLine } : base;
  }, [orderedSteps, storedVerdicts, capabilityLine]);

  const handleCopyReport = () => {
    const verifier =
      typeof window !== 'undefined'
        ? window.sessionStorage.getItem(OAUTH_DIAG_VERIFIER_STORAGE_KEY) || ''
        : '';
    const report = formatScrubbedOAuthReport({
      mcpUrl,
      clientId,
      redirectUri: OAUTH_REDIRECT_URI,
      steps: orderedSteps,
      verdicts: effectiveVerdicts ?? undefined,
      secrets: [accessToken, callbackCode, verifier],
    });
    navigator.clipboard?.writeText(report);
    addToast({ type: 'success', title: 'Scrubbed report copied' });
  };

  const handleTestConnectSignIn = async () => {
    setTestingConnectSignIn(true);
    try {
      const res = await startElevenSignIn({ returnPath: '/lab/eleven-oauth' });
      if (!res.ok) {
        addToast({ type: 'error', title: res.message });
        setTestingConnectSignIn(false);
      }
    } catch {
      addToast({ type: 'error', title: 'Could not start ElevenLabs sign-in.' });
      setTestingConnectSignIn(false);
    }
  };

  const handleCopyConnectReport = () => {
    if (!connectReport) return;
    navigator.clipboard?.writeText(formatConnectReportText(connectReport));
    addToast({ type: 'success', title: 'Last sign-in report copied' });
  };

  const handleClearSession = () => {
    setAccessToken('');
    setCallbackCode('');
    setCallbackStateMatch(false);
    setSteps({});
    setReportUpdatedAt(null);
    setStoredVerdicts(null);
    setCapabilityLine(null);
    setConnectReport(null);
    clearOAuthStash();
    clearDiagReport();
    clearConnectReport();
    try {
      window.sessionStorage.removeItem(OAUTH_DIAG_CONFIG_STORAGE_KEY);
      window.sessionStorage.removeItem(OAUTH_DIAG_CALLBACK_STORAGE_KEY);
    } catch {
      // ignore
    }
    addToast({ type: 'success', title: 'Cleared diagnostic memory' });
  };

  if (checkingGuard || !verified) {
    return (
      <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] flex items-center justify-center p-6">
        <span className="inline-flex items-center gap-2 text-xs text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Verifying admin access...</span>
        </span>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[var(--jx-bg)] text-[var(--jx-text)] pb-12">
      <div className="max-w-2xl mx-auto px-4 pt-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/settings"
            className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] inline-flex items-center gap-1.5 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Settings</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] border border-[var(--jx-accent)]/25">
            <Shield className="w-3.5 h-3.5" />
            <span>Admin Diagnostic Only</span>
          </span>
        </div>

        <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-3">
          <div>
            <h1 className="text-base font-bold">ElevenLabs OAuth / MCP Feasibility Test</h1>
            <p className="text-xs text-[var(--jx-text-2)] mt-1">
              Tests whether ElevenLabs&apos; hosted MCP OAuth + PKCE + CIMD accepts browser calls from
              JEXRA. Tokens stay strictly in memory and are never saved.
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--jx-text-2)]">MCP URL</span>
              <input
                type="url"
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
              />
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--jx-text-3)]">
                <span>Default: {ELEVENLABS_MCP_DEFAULT_URL}</span>
                <button
                  type="button"
                  onClick={() => setMcpUrl(ELEVENLABS_MCP_CLAUDE_HINT_URL)}
                  className="underline text-[var(--jx-accent)]"
                >
                  Try Claude connector endpoint ({ELEVENLABS_MCP_CLAUDE_HINT_URL})
                </button>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--jx-text-2)]">
                Client ID (CIMD URL)
              </span>
              <input
                type="url"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--jx-text-2)]">
                  Authorization Endpoint
                </span>
                <input
                  type="url"
                  value={authorizationEndpoint}
                  onChange={(e) => setAuthorizationEndpoint(e.target.value)}
                  placeholder="Populated by Step 2"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--jx-text-2)]">
                  Token Endpoint
                </span>
                <input
                  type="url"
                  value={tokenEndpoint}
                  onChange={(e) => setTokenEndpoint(e.target.value)}
                  placeholder="Populated by Step 2"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--jx-text-2)]">
                Scope (optional)
              </span>
              <input
                type="text"
                value={scopeInput}
                onChange={(e) => setScopeInput(e.target.value)}
                placeholder="Auto-filled from metadata if advertised"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
              />
            </label>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-2.5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleStep1()}
              disabled={busyStep !== null}
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/50 disabled:opacity-50"
            >
              {busyStep === 1 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />}
              <span>1. Probe MCP + PRM</span>
            </button>

            <button
              type="button"
              onClick={() => void handleStep2()}
              disabled={busyStep !== null}
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/50 disabled:opacity-50"
            >
              {busyStep === 2 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />}
              <span>2. Check AS & CIMD</span>
            </button>

            <button
              type="button"
              onClick={() => void handleStep3Redirect()}
              disabled={busyStep !== null || !authorizationEndpoint}
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-accent)] text-[#091015] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>3. Start PKCE Login</span>
            </button>

            <button
              type="button"
              onClick={() => void handleStep4Exchange()}
              disabled={busyStep !== null || !callbackCode || !callbackStateMatch || !tokenEndpoint}
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              {busyStep === 4 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />}
              <span>4. Exchange Token</span>
            </button>

            <button
              type="button"
              onClick={() => void handleStep5Probe()}
              disabled={busyStep !== null || !accessToken}
              className="min-h-[42px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              {busyStep === 5 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />}
              <span>5. Probe MCP & REST</span>
            </button>
          </div>

          <div className="pt-2 border-t border-[var(--jx-border)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleStep6TinyVoice()}
                disabled={busyStep !== null || !accessToken}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                {busyStep === 6 ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                )}
                <span>Run tiny voice test (~22 chars)</span>
              </button>

              <button
                type="button"
                onClick={() => void handleTestConnectSignIn()}
                disabled={busyStep !== null || testingConnectSignIn}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/50 disabled:opacity-40"
              >
                {testingConnectSignIn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogIn className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                )}
                <span>Test sign-in (admin)</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyReport}
                disabled={orderedSteps.length === 0}
                className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy scrubbed report</span>
              </button>
              <button
                type="button"
                onClick={handleClearSession}
                className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium inline-flex items-center gap-1.5 text-[var(--jx-text-2)]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[var(--jx-text-3)]">
            If JEXRA is installed on your home screen, sign-in may open in your browser — that&apos;s
            fine; the result appears there.
          </p>

          <p className="text-[11px] text-[var(--jx-text-3)]">
            Redirect URI in CIMD: <span className="font-mono">{OAUTH_REDIRECT_URI}</span>. Running
            Step 6 sends one ~22-character TTS request using your ElevenLabs credits.
          </p>
        </div>

        {connectReport && (
          <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                Last sign-in report
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono text-[var(--jx-text-3)]">
                  {connectReport.updatedAt}
                </span>
                <button
                  type="button"
                  onClick={handleCopyConnectReport}
                  className="min-h-[32px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
            </div>
            <p className="text-xs font-mono text-[var(--jx-text)]">
              outcome={connectReport.ok ? 'OK' : 'FAILED'} · reason={connectReport.reason}
              {connectReport.failedPhase ? ` · phase=${connectReport.failedPhase}` : ''}
            </p>
            <ul className="space-y-1 text-[11px] font-mono text-[var(--jx-text-3)] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] rounded-xl p-2.5 break-all">
              {connectReport.phases.length === 0 ? (
                <li>(no phases recorded)</li>
              ) : (
                connectReport.phases.map((p, i) => (
                  <li key={`${p.phase}-${i}`}>
                    {p.phase}: {p.durationMs}ms
                    {typeof p.httpStatus === 'number' ? ` HTTP ${p.httpStatus}` : ''}
                  </li>
                ))
              )}
            </ul>
          </div>
        )}

        {orderedSteps.length > 0 && (
          <div className="space-y-2.5">
            {effectiveVerdicts && (
              <div className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                    Last test verdict
                  </span>
                  {reportUpdatedAt && (
                    <span className="text-[10px] font-mono text-[var(--jx-text-3)]">
                      {reportUpdatedAt}
                    </span>
                  )}
                </div>
                <div className="space-y-1 text-xs font-mono text-[var(--jx-text)]">
                  {formatVerdictHeadline(effectiveVerdicts).map((line, i) => (
                    <p key={i} className="break-words">{line}</p>
                  ))}
                </div>
                {capabilityLine && (
                  <p className="text-[11px] font-mono text-[var(--jx-text-2)] pt-1 border-t border-[var(--jx-border)]">
                    Capability check (0 credits): {capabilityLine}
                  </p>
                )}
              </div>
            )}

            {orderedSteps.map((step) => {
              const ok = step.status === 'pass';
              return (
                <div
                  key={step.step}
                  className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)] p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold flex items-center gap-1.5">
                      {ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                      <span>{step.title}</span>
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                        ok
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                      }`}
                    >
                      {step.status}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)]">{step.summary}</p>
                  <ul className="space-y-1 text-[11px] font-mono text-[var(--jx-text-3)] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] rounded-xl p-2.5 break-all">
                    {step.details.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
