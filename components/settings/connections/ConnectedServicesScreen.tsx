'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  LogIn,
  Mic,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { ELEVENLABS_OAUTH_SETTINGS_URL } from '@/lib/connections/config';
import { validateElevenLabsKey } from '@/lib/connections/elevenlabs/browser/api';
import { verifyElevenCapabilities } from '@/lib/connections/elevenlabs/oauth/browser/capabilityCheck';
import {
  canOfferElevenSignIn,
  clearOAuthUnsupported,
  startElevenSignIn,
} from '@/lib/connections/elevenlabs/oauth/browser/signIn';
import {
  clearCredentials,
  ensureFreshCredentials,
} from '@/lib/connections/elevenlabs/oauth/browser/tokenStore';
import { getConnectionProvider } from '@/lib/connections/registry';
import {
  isElevenMetaConnected,
  useConnectionsStore,
} from '@/lib/connections/useConnectionsStore';
import { getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';

interface ConnectedServicesScreenProps {
  returnPath?: string | null;
  oauthNotice?: string | null;
  onOpenConnectSheet: () => void;
}

export function ConnectedServicesScreen({
  returnPath,
  oauthNotice,
  onOpenConnectSheet,
}: ConnectedServicesScreenProps) {
  const provider = getConnectionProvider('elevenlabs')!;
  const eleven = useConnectionsStore((s) => s.elevenlabs);
  const setElevenLabsConnected = useConnectionsStore((s) => s.setElevenLabsConnected);
  const setElevenLabsProblem = useConnectionsStore((s) => s.setElevenLabsProblem);
  const setElevenLabsNeedsReconnect = useConnectionsStore((s) => s.setElevenLabsNeedsReconnect);
  const setElevenLabsTokenExpiry = useConnectionsStore((s) => s.setElevenLabsTokenExpiry);
  const clearElevenLabs = useConnectionsStore((s) => s.clearElevenLabs);
  const addToast = useAppStore((s) => s.addToast);
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);

  const [testing, setTesting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [explainerOpen, setExplainerOpen] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [copiedDetails, setCopiedDetails] = useState(false);
  const [verifiedAdmin, setVerifiedAdmin] = useState(false);
  const [signInGate, setSignInGate] = useState<{
    allowed: boolean;
    reason: 'ok' | 'disabled' | 'non_production_origin' | 'unsupported_24h';
  }>({ allowed: false, reason: 'disabled' });

  useEffect(() => {
    let active = true;
    const resolveGate = async () => {
      await Promise.resolve();
      if (!active) return;

      let adminOk = false;
      if (isAdminSessionActive) {
        const supabase = getSupabaseClient();
        if (supabase) {
          try {
            const { data, error } = await supabase.rpc('is_current_user_admin');
            adminOk = !error && data === true;
          } catch {
            adminOk = false;
          }
        }
      }
      if (!active) return;
      setVerifiedAdmin(adminOk);
      setSignInGate(canOfferElevenSignIn({ isAdmin: adminOk }));
    };
    void resolveGate();
    return () => {
      active = false;
    };
  }, [oauthNotice, eleven.status, isAdminSessionActive]);

  const isConnected = isElevenMetaConnected(eleven);
  const hasProblem = eleven.status === 'problem';
  const needsReconnect = eleven.needsReconnect;
  const hasSavedCreds = isConnected || hasProblem;
  const isOAuth = eleven.method === 'oauth';

  const handleStartOAuth = async () => {
    setExplainerOpen(false);
    setSwitchOpen(false);
    setSigningIn(true);
    setSignInError(null);
    try {
      const targetReturn =
        returnPath && returnPath !== '/' ? returnPath : '/settings/connected';
      const res = await startElevenSignIn({ returnPath: targetReturn });
      if (!res.ok) {
        setSignInError(res.message);
        setSigningIn(false);
      }
    } catch {
      setSignInError('Could not start ElevenLabs sign-in. Try again or use an API key.');
      setSigningIn(false);
    }
  };

  const handleTrySignInAgain = () => {
    clearOAuthUnsupported();
    setSignInError(null);
    setSignInGate(canOfferElevenSignIn({ isAdmin: verifiedAdmin }));
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const fresh = await ensureFreshCredentials({
        onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
        onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
      });
      if (!fresh.ok) {
        if (fresh.reason === 'needs_reconnect') {
          setElevenLabsNeedsReconnect(fresh.message);
        } else {
          setElevenLabsProblem({
            message: fresh.message,
            details: fresh.reason,
          });
        }
        return;
      }

      if (fresh.creds.method === 'oauth') {
        const cap = await verifyElevenCapabilities(fresh.creds);
        if (!cap.ok) {
          setElevenLabsProblem({
            message:
              cap.reason === 'rest_rejected_token'
                ? 'ElevenLabs rejected your sign-in token. Try signing in again or use an API key.'
                : 'Could not verify your ElevenLabs connection right now.',
            details: `${cap.reason}${cap.status ? ` (HTTP ${cap.status})` : ''}`,
          });
          return;
        }
      }

      const res = await validateElevenLabsKey(fresh.creds, {
        onUnauthorizedRefresh:
          fresh.creds.method === 'oauth'
            ? async () => {
                const again = await ensureFreshCredentials({
                  forceRefresh: true,
                  onRefreshed: (c) => setElevenLabsTokenExpiry(c.expiresAt ?? null),
                  onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
                });
                return again.ok ? again.creds : null;
              }
            : undefined,
      });
      if (!res.ok) {
        setElevenLabsProblem({
          message: res.error?.userMessage || 'Connection check failed.',
          details: res.error?.details || null,
        });
        return;
      }

      setElevenLabsConnected({
        method: fresh.creds.method,
        last4:
          fresh.creds.method === 'apikey'
            ? eleven.last4 || fresh.creds.apiKey.slice(-4)
            : null,
        scope: fresh.creds.method === 'oauth' ? (fresh.creds.scope?.split(/\s+/).filter(Boolean) ?? eleven.scope) : [],
        tokenExpiresAt: fresh.creds.method === 'oauth' ? (fresh.creds.expiresAt ?? null) : null,
        models: res.models,
        voices: res.voices,
      });
      addToast({ type: 'success', title: 'ElevenLabs connection verified' });
    } finally {
      setTesting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnectOpen(false);
    await clearCredentials();
    clearElevenLabs();
    addToast({ type: 'info', title: 'ElevenLabs disconnected' });
  };

  const handleCopyDetails = async () => {
    if (!eleven.lastErrorDetails) return;
    try {
      await navigator.clipboard.writeText(eleven.lastErrorDetails);
      setCopiedDetails(true);
      window.setTimeout(() => setCopiedDetails(false), 1800);
    } catch {
      // ignore
    }
  };

  const methodSummaryLabel = isOAuth
    ? 'Connected · ElevenLabs sign-in'
    : `Connected · API key sk_••••${eleven.last4 || '••••'}`;

  const oauthBannerText =
    oauthNotice === 'unsupported'
      ? "One-tap sign-in isn't available yet. Use your API key instead (about 20 seconds)."
      : oauthNotice === 'stalled'
        ? 'Sign-in stalled. Use your API key instead (about 20 seconds).'
        : oauthNotice === 'cancelled'
          ? 'ElevenLabs sign-in was cancelled. You can try again or use an API key.'
          : oauthNotice === 'network'
            ? 'Could not finish ElevenLabs sign-in right now. Check your connection or use an API key.'
            : null;

  return (
    <div className="space-y-4">
      {returnPath && returnPath !== '/' && (
        <div className="rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] px-4 py-3 flex items-center justify-between gap-3">
          <p className="text-xs text-[var(--jx-text-2)]">
            {isConnected
              ? 'ElevenLabs is ready. Head back to your video.'
              : 'Connect ElevenLabs to return to your video.'}
          </p>
          <Link
            href={returnPath}
            className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to video</span>
          </Link>
        </div>
      )}

      {oauthBannerText && !isConnected && (
        <div
          role="alert"
          className="rounded-[16px] bg-amber-500/10 border border-amber-500/25 px-4 py-3 space-y-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <p className="leading-relaxed">{oauthBannerText}</p>
          {(oauthNotice === 'unsupported' || oauthNotice === 'stalled') && (
            <button
              type="button"
              onClick={onOpenConnectSheet}
              className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Use an API key instead</span>
            </button>
          )}
        </div>
      )}

      <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <Mic className="w-5 h-5 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-[var(--jx-text)]">
                {provider.name}
              </h2>
              <p className="text-xs text-[var(--jx-text-2)] mt-0.5">
                {isConnected ? methodSummaryLabel : provider.subtitle}
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
              isConnected
                ? 'bg-emerald-500/12 text-emerald-500 border border-emerald-500/25'
                : hasProblem
                  ? 'bg-amber-500/12 text-amber-500 border border-amber-500/25'
                  : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)] border border-[var(--jx-border)]'
            }`}
          >
            {isConnected && <CheckCircle2 className="w-3.5 h-3.5" />}
            {hasProblem && <AlertTriangle className="w-3.5 h-3.5" />}
            <span>
              {isConnected
                ? 'Connected'
                : needsReconnect
                  ? 'Expired'
                  : hasProblem
                    ? 'Problem'
                    : 'Not connected'}
            </span>
          </span>
        </div>

        {hasSavedCreds && (
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--jx-text-2)]">Method</span>
            <span className="font-mono text-[var(--jx-text)]">
              {isOAuth ? 'ElevenLabs sign-in' : `sk_••••${eleven.last4 || '••••'}`}
              {isConnected && eleven.voicesCache.length > 0
                ? ` · ${eleven.voicesCache.length} voices`
                : ''}
            </span>
          </div>
        )}

        {needsReconnect && (
          <div
            role="alert"
            className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 space-y-2.5 text-xs text-amber-700 dark:text-amber-300"
          >
            <p className="leading-relaxed">
              Your ElevenLabs sign-in expired — sign in again.
            </p>
            {signInGate.allowed && (
              <button
                type="button"
                disabled={signingIn}
                onClick={() => setExplainerOpen(true)}
                className="min-h-[40px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in again</span>
              </button>
            )}
          </div>
        )}

        {hasProblem && !needsReconnect && eleven.lastError && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-2 text-xs text-rose-500 dark:text-rose-400"
          >
            <p className="leading-relaxed">{eleven.lastError}</p>
            {eleven.lastErrorDetails && (
              <button
                type="button"
                onClick={() => void handleCopyDetails()}
                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
              >
                {copiedDetails ? (
                  <>
                    <Check className="w-3 h-3 text-[var(--jx-accent)]" />
                    <span>Copied details</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy details</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {signInError && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 text-xs text-rose-500 dark:text-rose-400 leading-relaxed"
          >
            {signInError}
          </div>
        )}

        {!hasSavedCreds ? (
          <div className="space-y-2.5">
            {signInGate.allowed ? (
              <>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => setExplainerOpen(true)}
                  className="w-full min-h-[54px] px-4 py-2.5 rounded-xl jexra-gradient flex flex-col items-center justify-center gap-0.5 disabled:opacity-50"
                >
                  <span className="text-sm font-semibold inline-flex items-center gap-2">
                    {signingIn ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>{signingIn ? 'Opening ElevenLabs…' : 'Sign in with ElevenLabs'}</span>
                  </span>
                  <span className="text-[11px] opacity-85">
                    Recommended · no key to copy
                  </span>
                </button>

                <button
                  type="button"
                  disabled={signingIn}
                  onClick={onOpenConnectSheet}
                  className="w-full min-h-[42px] px-3 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Use an API key instead</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenConnectSheet}
                  className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Use an API key</span>
                </button>

                {signInGate.reason === 'non_production_origin' ? (
                  <p className="text-[11px] text-[var(--jx-text-3)] text-center">
                    Sign-in works on the main site
                  </p>
                ) : signInGate.reason === 'unsupported_24h' ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-[var(--jx-text-3)]">
                    <span>One-tap sign-in isn&apos;t available for your account yet.</span>
                    <button
                      type="button"
                      onClick={handleTrySignInAgain}
                      className="text-[var(--jx-accent)] font-medium underline underline-offset-2"
                    >
                      Try sign-in again
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="flex-1 min-h-[44px] min-w-[88px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{testing ? 'Checking…' : 'Test'}</span>
            </button>

            <button
              type="button"
              disabled={testing}
              onClick={() => setSwitchOpen(true)}
              className="flex-1 min-h-[44px] min-w-[116px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Switch method</span>
            </button>

            <button
              type="button"
              disabled={testing}
              onClick={() => setDisconnectOpen(true)}
              className="flex-1 min-h-[44px] min-w-[104px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-rose-500 dark:text-rose-400 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Disconnect</span>
            </button>
          </div>
        )}

        <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
          Credentials are encrypted on this device and sent directly from your browser to ElevenLabs only when checking models, voices, or generating voice.{' '}
          {isOAuth && (
            <a
              href={ELEVENLABS_OAUTH_SETTINGS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-[var(--jx-text-2)]"
            >
              Remove access in ElevenLabs settings
            </a>
          )}
        </p>
      </div>

      {/* 3-line explainer before OAuth redirect */}
      <BottomSheetFrame
        open={explainerOpen}
        title="Sign in with ElevenLabs"
        subtitle="One-tap connection · encrypted on this device"
        onClose={() => setExplainerOpen(false)}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setExplainerOpen(false)}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleStartOAuth()}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Continue</span>
            </button>
          </div>
        }
      >
        <p className="text-sm text-[var(--jx-text-2)] leading-relaxed">
          You&apos;ll sign in on ElevenLabs and tap <strong className="text-[var(--jx-text)]">Allow</strong>.
          ElevenLabs shows a notice that JEXRA isn&apos;t a registered ElevenLabs partner — that&apos;s expected.
          You can remove access any time in your ElevenLabs settings.
        </p>
      </BottomSheetFrame>

      {/* Switch method sheet */}
      <BottomSheetFrame
        open={switchOpen}
        title="Switch connection method"
        subtitle="Choose how JEXRA connects to ElevenLabs"
        onClose={() => setSwitchOpen(false)}
      >
        <div className="space-y-2.5">
          {signInGate.allowed ? (
            <button
              type="button"
              onClick={() => {
                setSwitchOpen(false);
                setExplainerOpen(true);
              }}
              className="w-full min-h-[50px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign in with ElevenLabs</span>
            </button>
          ) : signInGate.reason !== 'disabled' ? (
            <p className="text-xs text-[var(--jx-text-3)] text-center py-1">
              {signInGate.reason === 'non_production_origin'
                ? 'Sign-in works on the main site.'
                : "One-tap sign-in isn't available for your account yet."}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setSwitchOpen(false);
              onOpenConnectSheet();
            }}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2"
          >
            <KeyRound className="w-4 h-4 text-[var(--jx-accent)]" />
            <span>Use an API key</span>
          </button>
        </div>
      </BottomSheetFrame>

      <ConfirmBottomSheet
        open={disconnectOpen}
        title="Disconnect ElevenLabs?"
        description="This removes your saved ElevenLabs credentials from this device. Already built AI voice tracks stay saved on this device."
        confirmLabel="Disconnect"
        destructive
        onCancel={() => setDisconnectOpen(false)}
        onConfirm={() => void handleDisconnect()}
      />
    </div>
  );
}
