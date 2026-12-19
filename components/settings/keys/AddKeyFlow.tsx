'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { createChatClient } from '@/lib/ai/client';
import { checkKeyPrefix, cleanKeyInput, maskKeyLast4 } from '@/lib/ai/keyVault';
import { defaultModelFor, getCachedModelEntry } from '@/lib/ai/models';
import { catalogSearch, getPopularProviders, getProvider } from '@/lib/ai/providers';
import type { Protocol, ProviderDef, SavedKey, TestResult } from '@/lib/ai/types';
import { useAiStore } from '@/lib/ai/useAiStore';
import { normalizeBaseUrl } from '@/lib/ai/urlTools';
import { trackKey } from '@/lib/ai/usage/share';
import { logStoryEvent } from '@/lib/story/telemetry';
import { ProviderAvatar } from './ProviderAvatar';

type Step = 'pick' | 'form' | 'result';

const SAVE_ANYWAY_KINDS = new Set(['cors', 'network', 'server', 'rate']);

export function AddKeyFlow({
  open,
  initialProviderId,
  replaceKey = null,
  editKey = null,
  onSaved,
  onClose,
}: {
  open: boolean;
  initialProviderId?: string;
  replaceKey?: SavedKey | null;
  editKey?: SavedKey | null;
  onSaved?: (savedKey: SavedKey, suggestedModelId?: string) => void;
  onClose: () => void;
}) {
  const addKey = useAiStore((s) => s.addKey);
  const replaceKeySecret = useAiStore((s) => s.replaceKeySecret);
  const updateKeyMeta = useAiStore((s) => s.updateKeyMeta);
  const sessionOnlyFallback = useAiStore((s) => s.sessionOnlyFallback);

  const [step, setStep] = useState<Step>('pick');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProviderId, setSelectedProviderId] = useState<string>('gemini');

  // Form state
  const [secretInput, setSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [remember, setRemember] = useState(true);
  const [label, setLabel] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [protocol, setProtocol] = useState<Protocol>('openai');
  const [manualModelId, setManualModelId] = useState('');
  const [stepsOpen, setStepsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Result state
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const secretInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const isReplaceMode = Boolean(replaceKey);
  const isEditMode = Boolean(editKey && !replaceKey);

  const resetForOpen = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setTesting(false);
    setSaving(false);
    setTestResult(null);
    setFormError(null);
    setSecretInput('');
    setShowSecret(false);
    setSearchQuery('');
    setStepsOpen(false);
    setAdvancedOpen(false);

    if (replaceKey) {
      const p = getProvider(replaceKey.providerId);
      setSelectedProviderId(replaceKey.providerId);
      setLabel(replaceKey.label);
      setBaseUrlInput(replaceKey.baseUrl || p.baseUrl);
      setProtocol(replaceKey.protocol);
      setManualModelId(replaceKey.manualModelId ?? '');
      setRemember(replaceKey.remember || !sessionOnlyFallback);
      setStep('form');
      return;
    }

    if (editKey) {
      const p = getProvider(editKey.providerId);
      setSelectedProviderId(editKey.providerId);
      setLabel(editKey.label);
      setBaseUrlInput(editKey.baseUrl || p.baseUrl);
      setProtocol(editKey.protocol);
      setManualModelId(editKey.manualModelId ?? '');
      setRemember(editKey.remember);
      setAdvancedOpen(true);
      setStep('form');
      return;
    }

    if (initialProviderId) {
      const p = getProvider(initialProviderId);
      setSelectedProviderId(p.id);
      setLabel(p.id === 'custom' ? '' : p.name);
      setBaseUrlInput(p.baseUrl);
      setProtocol(p.protocol);
      setManualModelId('');
      setRemember(!sessionOnlyFallback);
      setStep('form');
      return;
    }

    setStep('pick');
    setRemember(!sessionOnlyFallback);
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      resetForOpen();
    });
    const focusTimer = setTimeout(() => {
      if (replaceKey || initialProviderId) {
        secretInputRef.current?.focus();
      } else if (!editKey) {
        searchInputRef.current?.focus();
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialProviderId, replaceKey?.id, editKey?.id]);

  // Basic focus trap + Escape close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const provider: ProviderDef = useMemo(
    () => getProvider(selectedProviderId),
    [selectedProviderId]
  );
  const popularProviders = useMemo(() => getPopularProviders(), []);
  const searchResults = useMemo(() => catalogSearch(searchQuery), [searchQuery]);
  const isCustom = provider.id === 'custom';

  const normalizedUrl = useMemo(() => {
    if (!baseUrlInput.trim()) return null;
    return normalizeBaseUrl(baseUrlInput, protocol);
  }, [baseUrlInput, protocol]);

  const prefixWarning = useMemo(() => {
    if (!secretInput.trim()) return null;
    return checkKeyPrefix(provider.id, secretInput);
  }, [provider.id, secretInput]);

  const selectProvider = (p: ProviderDef) => {
    setSelectedProviderId(p.id);
    setLabel(p.id === 'custom' ? '' : p.name);
    setBaseUrlInput(p.baseUrl);
    setProtocol(p.protocol);
    setManualModelId('');
    setFormError(null);
    setStepsOpen(false);
    setAdvancedOpen(false);
    setTestResult(null);
    setStep('form');
    setTimeout(() => secretInputRef.current?.focus(), 80);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setSecretInput(cleanKeyInput(text));
        setFormError(null);
      }
    } catch {
      setFormError('Clipboard access blocked — long-press the box and tap Paste.');
    }
  };

  const validateForm = (): {
    cleanedSecret: string;
    resolvedBaseUrl: string;
    resolvedLabel: string;
  } | null => {
    setFormError(null);
    const cleanedSecret = cleanKeyInput(secretInput);
    if (!isEditMode && !cleanedSecret) {
      setFormError('Paste your API key first.');
      return null;
    }

    const rawUrl = baseUrlInput.trim() || provider.baseUrl;
    if (isCustom || baseUrlInput.trim() !== provider.baseUrl) {
      const norm = normalizeBaseUrl(rawUrl, protocol);
      if (!norm.ok) {
        setFormError(norm.reason);
        return null;
      }
      const resolvedLabel =
        label.trim() || (isCustom ? 'Custom API' : provider.name);
      return {
        cleanedSecret,
        resolvedBaseUrl: norm.baseUrl,
        resolvedLabel,
      };
    }

    return {
      cleanedSecret,
      resolvedBaseUrl: provider.baseUrl,
      resolvedLabel: label.trim() || provider.name,
    };
  };

  const persistKey = async (args: {
    cleanedSecret: string;
    resolvedBaseUrl: string;
    resolvedLabel: string;
    status: SavedKey['status'];
    modelCount?: number;
    errorText?: string;
  }) => {
    setSaving(true);
    try {
      if (editKey && !replaceKey) {
        const updated = await updateKeyMeta(editKey.id, {
          label: args.resolvedLabel,
          baseUrl: args.resolvedBaseUrl,
          protocol,
          manualModelId: manualModelId.trim(),
        });
        setSecretInput('');
        if (updated) {
          onSaved?.(updated, updated.lastModelId ?? (manualModelId.trim() || undefined));
        }
        onClose();
        return;
      }

      if (replaceKey) {
        const updated = await replaceKeySecret(replaceKey.id, args.cleanedSecret, remember);
        if (updated) {
          const finalMeta = await updateKeyMeta(updated.id, {
            label: args.resolvedLabel,
            baseUrl: args.resolvedBaseUrl,
            protocol,
            manualModelId: manualModelId.trim(),
            status: args.status,
            lastTestAt: Date.now(),
            lastError: args.errorText ?? '',
            ...(args.modelCount !== undefined ? { modelCount: args.modelCount } : {}),
          });
          const cached = getCachedModelEntry(updated.id);
          const suggested =
            cached && cached.models.length > 0
              ? defaultModelFor(updated.providerId, cached.models)
              : manualModelId.trim() || updated.lastModelId || undefined;
          setSecretInput('');
          onSaved?.(finalMeta ?? updated, suggested);
        }
        onClose();
        return;
      }

      const saved = await addKey({
        providerId: provider.id,
        label: args.resolvedLabel,
        baseUrl: args.resolvedBaseUrl,
        protocol,
        secret: args.cleanedSecret,
        remember,
        manualModelId: manualModelId.trim() || undefined,
        status: args.status,
        lastTestAt: Date.now(),
        lastError: args.errorText,
        modelCount: args.modelCount,
      });

      const cached = getCachedModelEntry(`temp-test-${provider.id}`) ?? getCachedModelEntry(saved.id);
      const suggested =
        cached && cached.models.length > 0
          ? defaultModelFor(provider.id, cached.models)
          : manualModelId.trim() || provider.staticModels?.[0] || undefined;

      trackKey('added', saved.providerId);
      setSecretInput('');
      onSaved?.(saved, suggested);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validateForm();
    if (!v) return;
    await persistKey({
      ...v,
      status: editKey?.status ?? 'untested',
    });
  };

  const runTestAndMaybeSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const v = validateForm();
    if (!v) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStep('result');
    setTesting(true);
    setTestResult(null);

    const tempKey: SavedKey = {
      id: replaceKey?.id ?? `temp-test-${provider.id}`,
      providerId: provider.id,
      label: v.resolvedLabel,
      baseUrl: v.resolvedBaseUrl,
      protocol,
      last4: maskKeyLast4(v.cleanedSecret),
      remember,
      createdAt: Date.now(),
      status: 'untested',
      ...(manualModelId.trim() ? { manualModelId: manualModelId.trim() } : {}),
    };

    try {
      const client = createChatClient(tempKey, v.cleanedSecret);
      const result = await client.test(manualModelId.trim() || undefined, controller.signal);
      if (controller.signal.aborted) return;

      setTestResult(result);
      setTesting(false);

      if (result.ok) {
        trackKey('tested_ok', provider.id);
        await persistKey({
          ...v,
          status: 'ok',
          modelCount: result.modelCount,
        });
      } else {
        trackKey('tested_bad', provider.id, result.kind);
        logStoryEvent(
          'story_llm',
          result.kind === 'cors' ? 'CORS_BLOCKED' : 'KEY_TEST_FAILED',
          result.kind === 'cors' ? 'warn' : 'info',
          { provider: provider.id, kind: result.kind, status: result.status },
          result.message
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Test failed.';
      setTestResult({ ok: false, kind: 'network', message: msg });
      setTesting(false);
    }
  };

  const handleSaveAnyway = async () => {
    if (!testResult || testResult.ok || !SAVE_ANYWAY_KINDS.has(testResult.kind)) return;
    const v = validateForm();
    if (!v) return;
    await persistKey({
      ...v,
      status: 'bad',
      errorText: testResult.message,
    });
  };

  if (!open) return null;

  const canSaveAnyway = Boolean(
    testResult && !testResult.ok && SAVE_ANYWAY_KINDS.has(testResult.kind)
  );

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isEditMode ? 'Edit API key settings' : isReplaceMode ? 'Replace API key' : 'Add API key'}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[92vh] h-[90vh] sm:h-auto sm:max-h-[85vh] rounded-t-[24px] sm:rounded-[24px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[var(--jx-border)] flex items-center gap-2 shrink-0">
          {step !== 'pick' && !isReplaceMode && !isEditMode && (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setTesting(false);
                setStep(step === 'result' ? 'form' : 'pick');
              }}
              aria-label="Back"
              className="w-10 h-10 -ml-1 rounded-xl flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)] truncate leading-[1.35]">
              {isEditMode
                ? `Edit ${editKey?.label}`
                : isReplaceMode
                  ? `Enter key for ${replaceKey?.label}`
                  : step === 'pick'
                    ? 'Add API key'
                    : step === 'form'
                      ? `Connect ${provider.name}`
                      : 'Testing connection'}
            </h2>
            <p className="text-[11px] text-[var(--jx-text-2)] truncate">
              {step === 'pick'
                ? 'Search a provider by name — e.g. Gemini, ChatGPT, Claude'
                : 'Stored encrypted on this device only'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step 1: Search Provider */}
        {step === 'pick' && (
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search provider (Gemini, ChatGPT, Claude, Groq...)"
                className="w-full min-h-[44px] pl-9 pr-9 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="w-8 h-8 rounded-lg flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-[var(--jx-text-3)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!searchQuery && (
              <div className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)] px-1">
                  Popular
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {popularProviders.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectProvider(p)}
                      className="min-h-[52px] px-3 py-2 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center gap-2.5 text-left hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <ProviderAvatar providerId={p.id} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--jx-text)] truncate">
                          {p.name.replace(/\s*\(.*\)/, '')}
                        </div>
                        <div className="text-[10px] text-[var(--jx-text-2)] truncate">
                          {p.freeTier === 'yes'
                            ? 'Free tier'
                            : p.freeTier === 'some'
                              ? 'Free options'
                              : 'Paid API'}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)] px-1">
                {searchQuery ? 'Matches' : 'All providers'}
              </h3>
              {searchResults.length === 0 ? (
                <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] p-4 text-center space-y-2">
                  <p className="text-xs text-[var(--jx-text-2)]">
                    No built-in match for &ldquo;{searchQuery}&rdquo;.
                  </p>
                  <button
                    type="button"
                    onClick={() => selectProvider(getProvider('custom'))}
                    className="min-h-[40px] px-4 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950"
                  >
                    Add Custom / Other URL
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {searchResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectProvider(p)}
                      className="w-full min-h-[56px] px-3 py-2.5 rounded-2xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] flex items-center gap-3 text-left hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <ProviderAvatar providerId={p.id} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-[var(--jx-text)] truncate leading-[1.4]">
                            {p.name}
                          </span>
                          {p.freeTier === 'yes' && (
                            <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                              Free
                            </span>
                          )}
                          {p.browserDirect === 'no' && (
                            <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                              May need proxy
                            </span>
                          )}
                        </div>
                        {p.notes && (
                          <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.45] truncate mt-0.5">
                            {p.notes.en}
                          </p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 2: Paste key & optional settings */}
        {step === 'form' && (
          <form
            onSubmit={isEditMode ? handleSaveEditOnly : runTestAndMaybeSave}
            className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4"
          >
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]">
              <ProviderAvatar providerId={provider.id} size="md" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--jx-text)] truncate">
                  {provider.name}
                </div>
                {provider.notes && (
                  <div className="text-[11px] text-[var(--jx-text-2)] leading-[1.45] break-words">
                    {provider.notes.en} · {provider.notes.bn}
                  </div>
                )}
              </div>
              {provider.keyUrl && (
                <a
                  href={provider.keyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-accent)] inline-flex items-center gap-1 shrink-0"
                >
                  <span>Get key</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {provider.browserDirect === 'no' && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300 leading-[1.45]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {provider.name} usually blocks direct browser calls (CORS). If Test fails, try OpenRouter, Gemini, or Groq instead.
                </span>
              </div>
            )}

            {/* How to get a key accordion */}
            {!isEditMode && provider.keySteps.length > 0 && (
              <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)]/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setStepsOpen((v) => !v)}
                  className="w-full min-h-[44px] px-3 flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]"
                >
                  <span>How to get a {provider.name} key</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${stepsOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {stepsOpen && (
                  <ol className="px-4 pb-3 space-y-2 text-xs text-[var(--jx-text)] leading-[1.45] list-decimal list-inside">
                    {provider.keySteps.map((s, idx) => (
                      <li key={idx} className="break-words">
                        <span>{s.en}</span>
                        <span className="block text-[11px] text-[var(--jx-text-2)] pl-4 mt-0.5">
                          {s.bn}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}

            {/* Custom URL & Protocol (shown immediately for custom) */}
            {isCustom && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label htmlFor="custom-base-url" className="text-xs font-medium text-[var(--jx-text)]">
                    Base URL
                  </label>
                  <input
                    id="custom-base-url"
                    type="text"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                  {normalizedUrl && normalizedUrl.ok && normalizedUrl.fixes.length > 0 && (
                    <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.45] break-all">
                      Will use <span className="font-mono text-[var(--jx-text)]">{normalizedUrl.baseUrl}</span> ({normalizedUrl.fixes.join(', ')})
                    </p>
                  )}
                  {normalizedUrl && normalizedUrl.ok && normalizedUrl.warning && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      {normalizedUrl.warning}
                    </p>
                  )}
                  {normalizedUrl && !normalizedUrl.ok && (
                    <p className="text-[11px] text-rose-500">{normalizedUrl.reason}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[var(--jx-text)]">API style</span>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'openai', label: 'OpenAI-compatible' },
                        { id: 'anthropic', label: 'Anthropic (Claude)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={protocol === opt.id}
                        onClick={() => setProtocol(opt.id)}
                        className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold ${
                          protocol === opt.id
                            ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Secret Key input */}
            {!isEditMode && (
              <div className="space-y-1.5">
                <label htmlFor="api-key-secret" className="text-xs font-medium text-[var(--jx-text)]">
                  API key
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <input
                      ref={secretInputRef}
                      id="api-key-secret"
                      type={showSecret ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={secretInput}
                      onChange={(e) => {
                        setSecretInput(e.target.value);
                        setFormError(null);
                      }}
                      placeholder={
                        provider.keyPrefixes?.[0]
                          ? `${provider.keyPrefixes[0]}...`
                          : 'Paste your API key'
                      }
                      className="w-full min-h-[44px] pl-3 pr-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={showSecret ? 'Hide key' : 'Show key'}
                      className="w-9 h-9 rounded-lg flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-[var(--jx-text-3)]"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    <span>Paste</span>
                  </button>
                </div>

                {prefixWarning && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-[1.45]">
                    {prefixWarning}
                  </p>
                )}
              </div>
            )}

            {/* Remember toggle */}
            {!isEditMode && (
              <label className="flex items-start gap-3 p-3 rounded-xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={remember}
                  disabled={sessionOnlyFallback}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[var(--jx-accent)]"
                />
                <span className="text-xs leading-[1.45]">
                  <span className="font-medium text-[var(--jx-text)] block">
                    Remember on this device
                  </span>
                  <span className="text-[11px] text-[var(--jx-text-2)] block">
                    {sessionOnlyFallback
                      ? 'This browser restricted encrypted storage — keys will be kept only for this session.'
                      : 'Encrypted on your device with WebCrypto. Uncheck to clear when you close this tab.'}
                  </span>
                </span>
              </label>
            )}

            {/* Label (shown always for custom/edit, otherwise under Advanced) */}
            {(isCustom || isEditMode) && (
              <div className="space-y-1.5">
                <label htmlFor="api-key-label" className="text-xs font-medium text-[var(--jx-text)]">
                  Label
                </label>
                <input
                  id="api-key-label"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Work Gemini key"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
              </div>
            )}

            {/* Advanced accordion */}
            <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)]/40 overflow-hidden">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="w-full min-h-[42px] px-3 flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]"
              >
                <span>Advanced</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {advancedOpen && (
                <div className="px-3 pb-3 space-y-3 border-t border-[var(--jx-border)] pt-3">
                  {!isCustom && !isEditMode && (
                    <div className="space-y-1">
                      <label htmlFor="adv-label" className="text-[11px] font-medium text-[var(--jx-text-2)]">
                        Nickname
                      </label>
                      <input
                        id="adv-label"
                        type="text"
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        placeholder={provider.name}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)]"
                      />
                    </div>
                  )}
                  {!isCustom && (
                    <div className="space-y-1">
                      <label htmlFor="adv-url" className="text-[11px] font-medium text-[var(--jx-text-2)]">
                        Base URL
                      </label>
                      <input
                        id="adv-url"
                        type="text"
                        value={baseUrlInput}
                        onChange={(e) => setBaseUrlInput(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <label htmlFor="adv-model" className="text-[11px] font-medium text-[var(--jx-text-2)]">
                      Default / manual model ID <span className="text-[var(--jx-text-3)]">(optional)</span>
                    </label>
                    <input
                      id="adv-model"
                      type="text"
                      value={manualModelId}
                      onChange={(e) => setManualModelId(e.target.value)}
                      placeholder="Only needed if provider has no /models list"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)]"
                    />
                  </div>
                </div>
              )}
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300 leading-[1.45]"
              >
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[48px] rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isEditMode ? 'Save changes' : 'Test & Save'}</span>
            </button>
          </form>
        )}

        {/* Step 3: Testing & result */}
        {step === 'result' && (
          <div className="flex-1 overflow-y-auto px-4 py-6 flex flex-col justify-center gap-4" aria-live="polite">
            {testing && (
              <div className="py-8 flex flex-col items-center gap-3 text-center">
                <Loader2 className="w-8 h-8 animate-spin text-[var(--jx-accent)]" />
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Testing connection to {provider.name}...
                </p>
                <p className="text-xs text-[var(--jx-text-2)]">
                  Checking your key directly from this browser.
                </p>
              </div>
            )}

            {!testing && testResult?.ok && (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Connected ({testResult.modelCount} models · {testResult.ms} ms)
                </p>
              </div>
            )}

            {!testing && testResult && !testResult.ok && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 space-y-2">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold text-[var(--jx-text)]">
                        {testResult.kind === 'auth'
                          ? `${provider.name} rejected this key`
                          : testResult.kind === 'cors'
                            ? 'Blocked by browser security (CORS)'
                            : testResult.kind === 'credits'
                              ? 'No credits or quota left'
                              : testResult.kind === 'rate'
                                ? 'Rate limited right now'
                                : 'Could not verify this key'}
                      </p>
                      <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] break-words">
                        {testResult.message}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    onClick={() => void runTestAndMaybeSave()}
                    className="w-full min-h-[44px] rounded-xl jexra-gradient text-xs font-semibold text-zinc-950"
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep('form')}
                    className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                  >
                    Edit key or address
                  </button>
                  {testResult.kind === 'cors' && provider.id !== 'openrouter' && (
                    <button
                      type="button"
                      onClick={() => selectProvider(getProvider('openrouter'))}
                      className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/50 text-xs font-semibold text-[var(--jx-accent)]"
                    >
                      Use OpenRouter instead
                    </button>
                  )}
                  {canSaveAnyway && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveAnyway()}
                      className="w-full min-h-[44px] rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs font-semibold text-amber-700 dark:text-amber-300 disabled:opacity-50"
                    >
                      Save anyway (unverified)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
