'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Search,
} from 'lucide-react';
import {
  CUSTOM_BASE_URL_HELPER,
  CUSTOM_PROVIDER_ID,
  filterProviders,
  getBaseUrlHost,
  ProviderDef,
  validateCustomBaseUrl,
} from '@/lib/ai/providers';
import { isKeyVaultSupported, KeyVaultUnavailableError } from '@/lib/ai/keyVault';
import { testProviderConnection, KeyTestResult } from '@/lib/ai/testKey';
import { useAiStore } from '@/lib/ai/useAiStore';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';

type Step = 'provider' | 'credentials' | 'test';

interface AddKeySheetProps {
  open: boolean;
  onClose: () => void;
  onSaved: (keyId: string) => void;
}

export function AddKeySheet({ open, onClose, onSaved }: AddKeySheetProps) {
  if (!open) return null;
  return <AddKeySheetContent onClose={onClose} onSaved={onSaved} />;
}

function AddKeySheetContent({
  onClose,
  onSaved,
}: Omit<AddKeySheetProps, 'open'>) {
  const addKey = useAiStore((s) => s.addKey);
  const setCachedModels = useAiStore((s) => s.setCachedModels);

  const [step, setStep] = useState<Step>('provider');
  const [providerQuery, setProviderQuery] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<ProviderDef | null>(null);

  // Plaintext key lives only in transient state while this sheet is open and is destroyed on unmount/save.
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [labelInput, setLabelInput] = useState('');
  const [customUrlInput, setCustomUrlInput] = useState('');
  const [customUrlError, setCustomUrlError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<KeyTestResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const testAbortRef = useRef<AbortController | null>(null);

  const resetAndClear = () => {
    testAbortRef.current?.abort();
    testAbortRef.current = null;
    setStep('provider');
    setProviderQuery('');
    setSelectedProvider(null);
    setApiKeyInput('');
    setShowKey(false);
    setLabelInput('');
    setCustomUrlInput('');
    setCustomUrlError(null);
    setPasteNotice(null);
    setTesting(false);
    setTestResult(null);
    setSaving(false);
    setSaveError(null);
  };

  useEffect(() => {
    return () => {
      testAbortRef.current?.abort();
    };
  }, []);

  const filteredProviders = useMemo(() => filterProviders(providerQuery), [providerQuery]);

  const isCustom = selectedProvider?.id === CUSTOM_PROVIDER_ID;

  const handleClose = () => {
    if (saving) return;
    resetAndClear();
    onClose();
  };

  const handlePickProvider = (provider: ProviderDef) => {
    setSelectedProvider(provider);
    setLabelInput(provider.name);
    setCustomUrlError(null);
    setPasteNotice(null);
    setSaveError(null);
    setTestResult(null);
    setStep('credentials');
  };

  const handlePasteKey = async () => {
    setPasteNotice(null);
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      setPasteNotice('Paste directly into the field below.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setApiKeyInput(text.trim());
      } else {
        setPasteNotice('Clipboard is empty.');
      }
    } catch {
      setPasteNotice('Clipboard access was blocked. Paste directly into the field.');
    }
  };

  const runTest = async () => {
    if (!selectedProvider) return;
    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      setSaveError('Paste your API key to continue.');
      return;
    }

    let resolvedBaseUrl = selectedProvider.baseUrl;
    if (isCustom) {
      const check = validateCustomBaseUrl(customUrlInput);
      if (!check.ok) {
        setCustomUrlError(check.error);
        return;
      }
      setCustomUrlError(null);
      resolvedBaseUrl = check.url;
    }

    setSaveError(null);
    setTestResult(null);
    setStep('test');
    setTesting(true);

    testAbortRef.current?.abort();
    const controller = new AbortController();
    testAbortRef.current = controller;

    try {
      const result = await testProviderConnection({
        provider: isCustom
          ? { id: CUSTOM_PROVIDER_ID, baseUrl: resolvedBaseUrl }
          : selectedProvider,
        apiKey: trimmedKey,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setTestResult(result);
      }
    } finally {
      if (!controller.signal.aborted) {
        setTesting(false);
      }
    }
  };

  const handleSave = async (lastTestOk: boolean) => {
    if (!selectedProvider) return;
    if (!isKeyVaultSupported()) {
      setSaveError("This browser can't store keys securely.");
      return;
    }

    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      setSaveError('API key is required.');
      return;
    }

    let validatedCustomUrl: string | undefined;
    if (isCustom) {
      const check = validateCustomBaseUrl(customUrlInput);
      if (!check.ok) {
        setCustomUrlError(check.error);
        setStep('credentials');
        return;
      }
      validatedCustomUrl = check.url;
    }

    setSaving(true);
    setSaveError(null);

    try {
      const testedModels = testResult?.models ?? [];
      const meta = await addKey({
        providerId: selectedProvider.id,
        label: labelInput.trim() || selectedProvider.name,
        baseUrl: validatedCustomUrl,
        plaintext: trimmedKey,
        model: testedModels[0]?.id,
        lastTestOk,
      });

      if (testedModels.length > 0) {
        setCachedModels(meta.id, testedModels);
      }

      // Immediately wipe plaintext key from React state.
      setApiKeyInput('');
      setShowKey(false);
      onSaved(meta.id);
      resetAndClear();
      onClose();
    } catch (err) {
      if (err instanceof KeyVaultUnavailableError) {
        setSaveError("This browser can't store keys securely.");
      } else {
        setSaveError('Could not save this key on this device.');
      }
    } finally {
      setSaving(false);
    }
  };

  const titleByStep: Record<Step, string> = {
    provider: 'Add API key',
    credentials: selectedProvider?.name || 'Paste API key',
    test: 'Test connection',
  };

  const subtitleByStep: Record<Step, string> = {
    provider: 'Step 1 of 3 · Choose your AI provider',
    credentials: 'Step 2 of 3 · Enter your key',
    test: 'Step 3 of 3 · Verify before saving',
  };

  const canBack = step === 'credentials' || step === 'test';

  return (
    <BottomSheetFrame
      open
      title={titleByStep[step]}
      subtitle={subtitleByStep[step]}
      busy={saving}
      onClose={handleClose}
      headerLeft={
        canBack ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              testAbortRef.current?.abort();
              setTesting(false);
              setSaveError(null);
              setStep(step === 'test' ? 'credentials' : 'provider');
            }}
            aria-label="Back"
            className="min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        ) : undefined
      }
      footer={
        step === 'credentials' ? (
          <button
            type="button"
            onClick={() => void runTest()}
            disabled={!apiKeyInput.trim() || (isCustom && !customUrlInput.trim())}
            className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Test &amp; continue
          </button>
        ) : step === 'test' && !testing ? (
          <div className="space-y-2">
            {testResult?.ok ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save key</span>
              </button>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void runTest()}
                  className="flex-1 min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Test again
                </button>
                {testResult?.canSaveAnyway && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(false)}
                    className="flex-1 min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Save anyway</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : undefined
      }
    >
      {step === 'provider' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={providerQuery}
              onChange={(e) => setProviderQuery(e.target.value)}
              placeholder="Search providers..."
              aria-label="Search providers"
              className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          <div className="rounded-[16px] bg-[var(--jx-surface-2)]/50 border border-[var(--jx-border)] divide-y divide-[var(--jx-border)] overflow-hidden">
            {filteredProviders.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--jx-text-2)]">
                No matching providers
              </p>
            ) : (
              filteredProviders.map((provider) => {
                const host = getBaseUrlHost(provider.baseUrl);
                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => handlePickProvider(provider)}
                    className="w-full min-h-[56px] px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[var(--jx-surface-2)] active:scale-[0.99] transition-transform duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.4]">
                        {provider.name}
                      </p>
                      <p className="text-xs text-[var(--jx-text-2)] truncate">
                        {provider.note || host || 'OpenAI-compatible endpoint'}
                      </p>
                    </div>
                    {host && (
                      <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0 hidden sm:inline">
                        {host}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {step === 'credentials' && selectedProvider && (
        <div className="space-y-4">
          {!isKeyVaultSupported() && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400"
            >
              This browser can&apos;t store keys securely.
            </div>
          )}

          {isCustom && (
            <div className="space-y-1.5">
              <label
                htmlFor="jx-custom-base-url"
                className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
              >
                Base URL
              </label>
              <input
                id="jx-custom-base-url"
                type="url"
                autoComplete="off"
                value={customUrlInput}
                onChange={(e) => {
                  setCustomUrlInput(e.target.value);
                  if (customUrlError) setCustomUrlError(null);
                }}
                placeholder="https://example.com/v1"
                className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                {CUSTOM_BASE_URL_HELPER}
              </p>
              {customUrlError && (
                <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
                  {customUrlError}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="jx-api-key-input"
                className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
              >
                API key
              </label>
              <a
                href={selectedProvider.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-[var(--jx-accent)] inline-flex items-center gap-1 hover:underline"
              >
                <span>Where do I get a key?</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  id="jx-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={apiKeyInput}
                  onChange={(e) => {
                    setApiKeyInput(e.target.value);
                    if (saveError) setSaveError(null);
                  }}
                  placeholder={selectedProvider.keyHint}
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
                onClick={() => void handlePasteKey()}
                aria-label="Paste key"
                className="min-h-[46px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>Paste</span>
              </button>
            </div>
            <p className="text-xs text-[var(--jx-text-2)]">
              {selectedProvider.keyHint}. Encrypted on this device before saving.
            </p>
            {pasteNotice && (
              <p className="text-xs text-[var(--jx-text-2)]">{pasteNotice}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="jx-api-key-label"
              className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
            >
              Label (optional)
            </label>
            <input
              id="jx-api-key-label"
              type="text"
              maxLength={48}
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder={selectedProvider.name}
              className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          {saveError && (
            <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
              {saveError}
            </p>
          )}
        </div>
      )}

      {step === 'test' && selectedProvider && (
        <div className="py-4 space-y-4">
          {testing ? (
            <div className="flex flex-col items-center justify-center py-6 gap-3 text-center">
              <Loader2 className="w-8 h-8 text-[var(--jx-accent)] animate-spin" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Testing {selectedProvider.name}...
                </p>
                <p className="text-xs text-[var(--jx-text-2)]">
                  Checking models and verifying your key.
                </p>
              </div>
            </div>
          ) : testResult?.ok ? (
            <div className="rounded-[16px] bg-emerald-500/10 border border-emerald-500/20 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Connected
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                  {testResult.usedChatFallback
                    ? 'Your key responded to a short test request.'
                    : `Found ${testResult.models.length} model${testResult.models.length === 1 ? '' : 's'} ready to use.`}
                </p>
                {testResult.models[0] && (
                  <p className="text-xs font-mono text-[var(--jx-text-2)] truncate pt-1">
                    Default model: {testResult.models[0].id}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-[16px] bg-rose-500/10 border border-rose-500/20 p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Connection failed
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                  {testResult?.errorMessage || 'Could not verify this key.'}
                </p>
                {testResult?.canSaveAnyway && (
                  <p className="text-xs text-[var(--jx-text-3)] pt-1">
                    You can still save this key and test again later.
                  </p>
                )}
              </div>
            </div>
          )}

          {saveError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400"
            >
              {saveError}
            </div>
          )}
        </div>
      )}
    </BottomSheetFrame>
  );
}
