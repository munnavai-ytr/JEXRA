'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { maskKey } from '@/lib/shortkit/llm/keyStore';
import type { OpenRouterModel } from '@/lib/shortkit/llm/openrouter';

export function OpenRouterPanel({
  apiKey,
  rememberKey,
  modelId,
  models,
  modelsLoading,
  modelsError,
  testingKey,
  keyTestResult,
  disabled,
  onApiKeyChange,
  onRememberChange,
  onClearKey,
  onModelChange,
  onRefreshModels,
  onTestKey,
}: {
  apiKey: string;
  rememberKey: boolean;
  modelId: string;
  models: OpenRouterModel[];
  modelsLoading: boolean;
  modelsError: string | null;
  testingKey: boolean;
  keyTestResult: { ok: boolean; message: string } | null;
  disabled: boolean;
  onApiKeyChange: (next: string) => void;
  onRememberChange: (next: boolean) => void;
  onClearKey: () => void;
  onModelChange: (next: string) => void;
  onRefreshModels: () => void;
  onTestKey: () => void;
}) {
  const [expanded, setExpanded] = useState<boolean>(() => !apiKey || !modelId);
  const [showKey, setShowKey] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [freeOnly, setFreeOnly] = useState<boolean>(false);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models
      .filter((m) => (!freeOnly || m.isFree))
      .filter((m) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
      .slice(0, 40);
  }, [models, search, freeOnly]);

  const masked = maskKey(apiKey);

  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <KeyRound className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
              OpenRouter Key &amp; Model
            </div>
            <div className="text-[11px] font-mono text-[var(--jx-text)] truncate">
              {masked ? `Key ${masked}` : 'No key set'} · {modelId || 'No model'}
            </div>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="space-y-3 pt-1 border-t border-[var(--jx-border)]">
          <div className="space-y-1.5">
            <label
              htmlFor="openrouter-key-input"
              className="block text-xs font-medium text-[var(--jx-text)]"
            >
              OpenRouter API Key
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="openrouter-key-input"
                name="openrouter-api-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                disabled={disabled}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="sk-or-v1-..."
                onChange={(e) => onApiKeyChange(e.target.value)}
                className="flex-1 min-w-0 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)] disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide key' : 'Show key'}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)]"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              {apiKey && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onClearKey}
                  aria-label="Clear saved key"
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-red-600 dark:text-red-400 disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--jx-text)] cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={rememberKey}
                disabled={disabled}
                onChange={(e) => onRememberChange(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--jx-accent)]"
              />
              <span>Save across reloads (localStorage)</span>
            </label>

            <p className="text-[11px] leading-snug text-[var(--jx-text-2)]">
              Your key stays on this device (session only unless saved) and is sent directly to{' '}
              <span className="font-mono">openrouter.ai</span>. Never stored on any JEXRA server.
            </p>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="openrouter-model-manual"
                className="text-xs font-medium text-[var(--jx-text)]"
              >
                Model ID
              </label>
              <button
                type="button"
                disabled={disabled || modelsLoading}
                onClick={onRefreshModels}
                className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${modelsLoading ? 'animate-spin' : ''}`} />
                <span>{modelsLoading ? 'Loading…' : models.length > 0 ? 'Refresh models' : 'Load models'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                id="openrouter-model-manual"
                type="text"
                value={modelId}
                disabled={disabled}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="e.g. openai/gpt-4o-mini or google/gemini-2.0-flash-001"
                onChange={(e) => onModelChange(e.target.value)}
                className="flex-1 min-w-0 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)] disabled:opacity-50"
              />
              <button
                type="button"
                disabled={disabled || testingKey || !apiKey.trim() || !modelId.trim()}
                onClick={onTestKey}
                className="shrink-0 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] disabled:opacity-50"
              >
                {testingKey ? 'Testing…' : 'Test key'}
              </button>
            </div>

            {keyTestResult && (
              <div
                className={`rounded-xl border px-3 py-2 text-[11px] flex items-center gap-1.5 break-words ${
                  keyTestResult.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
                }`}
              >
                {keyTestResult.ok && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                <span>{keyTestResult.message}</span>
              </div>
            )}

            {modelsError && (
              <div className="text-[11px] text-red-600 dark:text-red-400 break-words">
                {modelsError}
              </div>
            )}

            {models.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={search}
                    placeholder="Filter models…"
                    onChange={(e) => setSearch(e.target.value)}
                    className="flex-1 min-w-0 min-h-[34px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-xs text-[var(--jx-text)] focus:outline-none"
                  />
                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--jx-text)] shrink-0 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={freeOnly}
                      onChange={(e) => setFreeOnly(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--jx-accent)]"
                    />
                    <span>Free only</span>
                  </label>
                </div>

                <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] divide-y divide-[var(--jx-border)]">
                  {filteredModels.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-[var(--jx-text-2)]">
                      No matching models.
                    </div>
                  ) : (
                    filteredModels.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => onModelChange(m.id)}
                        className={`w-full px-3 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2 ${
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
        </div>
      )}
    </section>
  );
}
