'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Mic,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import {
  deleteConnectionSecret,
  readConnectionSecret,
} from '@/lib/connections/browser/vault';
import { validateElevenLabsKey } from '@/lib/connections/elevenlabs/browser/api';
import { getConnectionProvider } from '@/lib/connections/registry';
import { useConnectionsStore } from '@/lib/connections/useConnectionsStore';
import { useAppStore } from '@/store/useAppStore';

interface ConnectedServicesScreenProps {
  returnPath?: string | null;
  onOpenConnectSheet: () => void;
}

export function ConnectedServicesScreen({
  returnPath,
  onOpenConnectSheet,
}: ConnectedServicesScreenProps) {
  const provider = getConnectionProvider('elevenlabs')!;
  const eleven = useConnectionsStore((s) => s.elevenlabs);
  const setElevenLabsConnected = useConnectionsStore((s) => s.setElevenLabsConnected);
  const setElevenLabsProblem = useConnectionsStore((s) => s.setElevenLabsProblem);
  const clearElevenLabs = useConnectionsStore((s) => s.clearElevenLabs);
  const addToast = useAppStore((s) => s.addToast);

  const [testing, setTesting] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [copiedDetails, setCopiedDetails] = useState(false);

  const isConnected = eleven.status === 'connected' && Boolean(eleven.last4);
  const hasProblem = eleven.status === 'problem';
  const hasSavedKey = isConnected || hasProblem;

  const handleTest = async () => {
    setTesting(true);
    try {
      const secret = await readConnectionSecret('elevenlabs');
      if (!secret) {
        setElevenLabsProblem({
          message: 'Saved key could not be read on this device. Connect again.',
          details: 'Secret missing from device vault',
        });
        return;
      }

      const res = await validateElevenLabsKey(secret);
      if (!res.ok) {
        setElevenLabsProblem({
          message: res.error?.userMessage || 'Connection check failed.',
          details: res.error?.details || null,
        });
        return;
      }

      setElevenLabsConnected({
        last4: eleven.last4 || secret.slice(-4),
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
    await deleteConnectionSecret('elevenlabs');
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
                {provider.subtitle}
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
              {isConnected ? 'Connected' : hasProblem ? 'Problem' : 'Not connected'}
            </span>
          </span>
        </div>

        {hasSavedKey && (
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--jx-text-2)]">Saved key</span>
            <span className="font-mono text-[var(--jx-text)]">
              •••• {eleven.last4 || '••••'}
              {isConnected && eleven.voicesCache.length > 0
                ? ` · ${eleven.voicesCache.length} voices`
                : ''}
            </span>
          </div>
        )}

        {hasProblem && eleven.lastError && (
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

        {!hasSavedKey ? (
          <button
            type="button"
            onClick={onOpenConnectSheet}
            className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <KeyRound className="w-4 h-4" />
            <span>Connect ElevenLabs</span>
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="flex-1 min-h-[44px] min-w-[96px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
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
              onClick={onOpenConnectSheet}
              className="flex-1 min-h-[44px] min-w-[110px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Change key</span>
            </button>

            <button
              type="button"
              disabled={testing}
              onClick={() => setDisconnectOpen(true)}
              className="flex-1 min-h-[44px] min-w-[110px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-rose-500 dark:text-rose-400 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Disconnect</span>
            </button>
          </div>
        )}

        <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
          Your ElevenLabs API key is encrypted on this device and sent directly from your browser to ElevenLabs only when generating voice.
        </p>
      </div>

      <ConfirmBottomSheet
        open={disconnectOpen}
        title="Disconnect ElevenLabs?"
        description="This removes your saved ElevenLabs key from this device. Already built AI voice tracks stay saved on this device."
        confirmLabel="Disconnect"
        destructive
        onCancel={() => setDisconnectOpen(false)}
        onConfirm={() => void handleDisconnect()}
      />
    </div>
  );
}
