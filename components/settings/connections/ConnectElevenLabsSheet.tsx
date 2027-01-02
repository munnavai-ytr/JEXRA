'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { validateElevenLabsKey } from '@/lib/connections/elevenlabs/browser/api';
import {
  isKeyVaultSupported,
  KeyVaultUnavailableError,
  saveConnectionSecret,
} from '@/lib/connections/browser/vault';
import { getConnectionProvider } from '@/lib/connections/registry';
import { useConnectionsStore } from '@/lib/connections/useConnectionsStore';

interface ConnectElevenLabsSheetProps {
  open: boolean;
  onClose: () => void;
  onConnected?: () => void;
}

export function ConnectElevenLabsSheet({
  open,
  onClose,
  onConnected,
}: ConnectElevenLabsSheetProps) {
  if (!open) return null;
  return <ConnectElevenLabsSheetContent onClose={onClose} onConnected={onConnected} />;
}

function ConnectElevenLabsSheetContent({
  onClose,
  onConnected,
}: Omit<ConnectElevenLabsSheetProps, 'open'>) {
  const provider = getConnectionProvider('elevenlabs')!;
  const setElevenLabsConnected = useConnectionsStore((s) => s.setElevenLabsConnected);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [copiedDetails, setCopiedDetails] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleClose = () => {
    if (busy) {
      abortRef.current?.abort();
      setBusy(false);
    }
    setApiKeyInput('');
    setShowKey(false);
    onClose();
  };

  const handlePaste = async () => {
    setPasteNotice(null);
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      setPasteNotice('Paste directly into the field below.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setApiKeyInput(text.trim());
        setErrorMsg(null);
        setErrorDetails(null);
      } else {
        setPasteNotice('Clipboard is empty.');
      }
    } catch {
      setPasteNotice('Clipboard access blocked. Paste directly into the field.');
    }
  };

  const handleCopyDetails = async () => {
    if (!errorDetails) return;
    try {
      await navigator.clipboard.writeText(errorDetails);
      setCopiedDetails(true);
      window.setTimeout(() => setCopiedDetails(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setErrorMsg('Paste your ElevenLabs API key to continue.');
      return;
    }
    if (!isKeyVaultSupported()) {
      setErrorMsg("This browser can't store encrypted keys securely.");
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setErrorDetails(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await validateElevenLabsKey(trimmed, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      if (!res.ok) {
        setErrorMsg(res.error?.userMessage || 'Could not verify this ElevenLabs key.');
        setErrorDetails(res.error?.details || null);
        return;
      }

      const { last4 } = await saveConnectionSecret('elevenlabs', trimmed);
      setElevenLabsConnected({
        last4,
        models: res.models,
        voices: res.voices,
      });

      // Immediately clear secret from transient component state.
      setApiKeyInput('');
      setShowKey(false);
      onConnected?.();
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof KeyVaultUnavailableError) {
        setErrorMsg("This browser can't store encrypted keys securely.");
      } else {
        setErrorMsg('Could not verify or save your key. Please try again.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  };

  return (
    <BottomSheetFrame
      open
      title="Connect ElevenLabs"
      subtitle="Saved encrypted on this device only"
      busy={false}
      onClose={handleClose}
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
          >
            {busy ? 'Cancel' : 'Close'}
          </button>
          <button
            type="submit"
            form="jx-connect-elevenlabs-form"
            disabled={busy || !apiKeyInput.trim()}
            className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{busy ? 'Checking…' : 'Connect'}</span>
          </button>
        </div>
      }
    >
      <form
        id="jx-connect-elevenlabs-form"
        onSubmit={(e) => void handleConnect(e)}
        className="space-y-4"
      >
        {/* Step 1 */}
        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2">
          <p className="text-xs font-semibold text-[var(--jx-text)]">
            1. Open your ElevenLabs API keys page
          </p>
          <a
            href={provider.keysDashboardUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-xs font-semibold text-[var(--jx-accent)] inline-flex items-center gap-2"
          >
            <span>Open ElevenLabs API keys</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
        </div>

        {/* Step 2 */}
        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2">
          <p className="text-xs font-semibold text-[var(--jx-text)]">
            2. Create a key with these permissions
          </p>
          <ul className="space-y-1 text-xs text-[var(--jx-text-2)]">
            {provider.permissionsChecklist.map((perm) => (
              <li key={perm} className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
                <span>{perm}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
            {provider.permissionsNote}
          </p>
        </div>

        {/* Step 3 */}
        <div className="space-y-1.5">
          <label
            htmlFor="jx-elevenlabs-key"
            className="block text-xs font-semibold text-[var(--jx-text)]"
          >
            3. Paste your API key
          </label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <input
                id="jx-elevenlabs-key"
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={busy}
                value={apiKeyInput}
                onChange={(e) => {
                  setApiKeyInput(e.target.value);
                  if (errorMsg) {
                    setErrorMsg(null);
                    setErrorDetails(null);
                  }
                }}
                placeholder={provider.keyHint}
                className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3.5 pr-11 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="min-w-[44px] min-h-[44px] absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePaste()}
              className="min-h-[46px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Paste</span>
            </button>
          </div>
          {pasteNotice && (
            <p className="text-[11px] text-[var(--jx-text-2)]">{pasteNotice}</p>
          )}
          <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
            Checks models and voices only (uses 0 credits). Your key never leaves this device.
          </p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-2 text-xs text-rose-500 dark:text-rose-400"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{errorMsg}</p>
            </div>
            {errorDetails && (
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
      </form>
    </BottomSheetFrame>
  );
}
