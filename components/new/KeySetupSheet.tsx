'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearKey,
  getKey,
  getModel,
  isRemembered,
  setKey,
  setModel,
} from '@/lib/shortkit/llm/keyStore';
import {
  listModels,
  LlmError,
  testKeyAndModel,
  type OpenRouterModel,
} from '@/lib/shortkit/llm/openrouter';
import { mapLlmErrorToMessage } from '@/lib/story/errors';

interface KeySetupSheetProps {
  open: boolean;
  onClose: () => void;
  onSaved: (args: { key: string; model: string }) => void;
  submitLabel?: string;
}

export function KeySetupSheet({
  open,
  onClose,
  onSaved,
  submitLabel = 'Save & continue',
}: KeySetupSheetProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [apiKey, setApiKey] = useState<string>('');
  const [remember, setRemember] = useState<boolean>(false);
  const [showKey, setShowKey] = useState<boolean>(false);
  const [modelId, setModelId] = useState<string>('');
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState<boolean>(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');
  const [freeOnly, setFreeOnly] = useState<boolean>(true);
  const [testing, setTesting] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const loadModels = async (forceRefresh = false) => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const list = await listModels({ forceRefresh });
      setModels(list);
      setModelId((curr) => {
        if (curr.trim()) return curr;
        const firstFree = list.find((m) => m.isFree);
        return firstFree?.id ?? list[0]?.id ?? '';
      });
    } catch (err) {
      const kind = err instanceof LlmError ? err.kind : 'network';
      const mapped = mapLlmErrorToMessage(kind);
      setModelsError(mapped.message);
    } finally {
      setModelsLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const savedKey = getKey();
    const savedRemember = isRemembered();
    const savedModel = getModel();

    void Promise.resolve().then(() => {
      if (!active) return;
      setApiKey(savedKey);
      setRemember(savedRemember);
      setModelId(savedModel);
      setShowKey(false);
      setTestResult(null);
      setValidationError(null);
      void loadModels(false);
    });

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open]);

  // Focus trap + Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialogRef.current.contains(document.activeElement)
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models
      .filter((m) => (!freeOnly || m.isFree))
      .filter((m) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
      .slice(0, 35);
  }, [models, search, freeOnly]);

  if (!open) return null;

  const handleClear = () => {
    clearKey();
    setApiKey('');
    setRemember(false);
    setTestResult(null);
  };

  const handleTest = async () => {
    const k = apiKey.trim();
    const m = modelId.trim();
    if (!k) {
      setValidationError('Enter your OpenRouter API key first.');
      return;
    }
    if (!m) {
      setValidationError('Choose or enter a model ID first.');
      return;
    }
    setValidationError(null);
    setTestResult(null);
    setTesting(true);
    try {
      const res = await testKeyAndModel({ key: k, model: m });
      setTestResult({ ok: true, message: `Connected (${res.model}).` });
    } catch (err) {
      const kind = err instanceof LlmError ? err.kind : 'unknown';
      const mapped = mapLlmErrorToMessage(kind, {
        detail: err instanceof Error ? err.message : undefined,
        key: k,
      });
      setTestResult({ ok: false, message: mapped.message });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const k = apiKey.trim();
    const m = modelId.trim();
    if (!k) {
      setValidationError('Please enter your OpenRouter API key.');
      return;
    }
    if (!m) {
      setValidationError('Please choose a model.');
      return;
    }
    setValidationError(null);
    setKey(k, remember);
    setModel(m);
    onSaved({ key: k, model: m });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="key-setup-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md max-h-[90vh] flex flex-col rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="px-4 sm:px-5 py-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <h2
              id="key-setup-title"
              className="text-sm font-display font-semibold text-[var(--jx-text)] truncate"
            >
              Connect OpenRouter (one time)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close key setup"
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
            Your key stays on this device and is sent only to{' '}
            <span className="font-mono text-[var(--jx-text)]">openrouter.ai</span>. It is never
            saved to JEXRA servers or your projects.
            <span className="block mt-1 leading-[1.45]">
              কী শুধু আপনার ডিভাইসেই থাকবে।
            </span>
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="wizard-openrouter-key"
              className="block text-xs font-medium text-[var(--jx-text)]"
            >
              OpenRouter API Key
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={inputRef}
                id="wizard-openrouter-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="sk-or-v1-..."
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setTestResult(null);
                  setValidationError(null);
                }}
                className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide key' : 'Show key'}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              {apiKey && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear saved key"
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <label className="flex items-center gap-2.5 min-h-[44px] text-xs text-[var(--jx-text)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--jx-accent)]"
              />
              <span>Remember on this device</span>
            </label>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="wizard-openrouter-model"
                className="text-xs font-medium text-[var(--jx-text)]"
              >
                Model
              </label>
              <button
                type="button"
                disabled={modelsLoading}
                onClick={() => void loadModels(true)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
                <span>{modelsLoading ? 'Loading…' : 'Refresh'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                id="wizard-openrouter-model"
                type="text"
                value={modelId}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="Choose below or enter model ID"
                onChange={(e) => {
                  setModelId(e.target.value);
                  setTestResult(null);
                  setValidationError(null);
                }}
                className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <button
                type="button"
                disabled={testing || !apiKey.trim() || !modelId.trim()}
                onClick={() => void handleTest()}
                className="shrink-0 min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test key</span>
              </button>
            </div>

            {testResult && (
              <div
                role="status"
                className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 break-words ${
                  testResult.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                }`}
              >
                {testResult.ok && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                <span>{testResult.message}</span>
              </div>
            )}

            {modelsError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 break-words">{modelsError}</p>
            )}

            {models.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={search}
                    placeholder="Filter models…"
                    onChange={(e) => setSearch(e.target.value)}
                    className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                  <label className="flex items-center gap-1.5 min-h-[44px] px-2 text-xs text-[var(--jx-text)] shrink-0 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={freeOnly}
                      onChange={(e) => setFreeOnly(e.target.checked)}
                      className="h-4 w-4 accent-[var(--jx-accent)]"
                    />
                    <span>Free only</span>
                  </label>
                </div>

                <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] divide-y divide-[var(--jx-border)]">
                  {filteredModels.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-[var(--jx-text-2)]">
                      No matching models.
                    </div>
                  ) : (
                    filteredModels.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setModelId(m.id);
                          setTestResult(null);
                          setValidationError(null);
                        }}
                        className={`w-full min-h-[44px] px-3 py-2 text-left text-xs flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
                          modelId === m.id
                            ? 'bg-[var(--jx-accent)]/15 font-semibold text-[var(--jx-text)]'
                            : 'text-[var(--jx-text)] hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{m.name}</div>
                          <div className="font-mono text-[10px] text-[var(--jx-text-2)] truncate">
                            {m.id}
                          </div>
                        </div>
                        {m.isFree && (
                          <span className="shrink-0 rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            FREE
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {validationError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
            >
              {validationError}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-xs sm:text-sm font-semibold text-zinc-950 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
