'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Lock,
  Plus,
} from 'lucide-react';
import {
  clearCallLog,
  formatCallLogText,
  getCallLog,
  type CallLogEntry,
} from '@/lib/ai/callLog';
import { isKeyVaultSupported } from '@/lib/ai/keyVault';
import { getProviderById } from '@/lib/ai/providers';
import { describeLlmError } from '@/lib/ai/types';
import {
  clearUsageLedger,
  getUsageSummary,
  UsageSummary,
} from '@/lib/ai/usageLedger';
import { useAiStore } from '@/lib/ai/useAiStore';
import { useAppStore } from '@/store/useAppStore';
import { ModelPickerSheet } from '@/components/ai/ModelPickerSheet';
import { SettingsGroup } from '@/components/settings/SettingsPrimitives';
import { AddKeySheet } from './AddKeySheet';
import { KeyDetailSheet } from './KeyDetailSheet';

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function formatShortTime(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export function ApiKeysScreen() {
  const addToast = useAppStore((s) => s.addToast);

  const hydrated = useAiStore((s) => s.hydrated);
  const keys = useAiStore((s) => s.keys);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const modelByKey = useAiStore((s) => s.modelByKey);
  const favoriteModels = useAiStore((s) => s.favoriteModels);
  const modelCache = useAiStore((s) => s.modelCache);

  const hydrate = useAiStore((s) => s.hydrate);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setModel = useAiStore((s) => s.setModel);
  const toggleFavorite = useAiStore((s) => s.toggleFavorite);
  const refreshModels = useAiStore((s) => s.refreshModels);

  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [detailKeyId, setDetailKeyId] = useState<string | null>(null);
  const [modelPickerKeyId, setModelPickerKeyId] = useState<string | null>(null);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [modelPickerError, setModelPickerError] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsageSummary>({
    days: 7,
    calls: 0,
    okCalls: 0,
    failedCalls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagCopied, setDiagCopied] = useState(false);
  const [callLog, setCallLog] = useState<CallLogEntry[]>([]);

  useEffect(() => {
    if (!hydrated) {
      hydrate();
    }
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      setUsage(getUsageSummary(7));
      setCallLog(getCallLog().reverse());
    });
    return () => {
      active = false;
    };
  }, [hydrated, hydrate]);

  const vaultSupported = isKeyVaultSupported();
  const detailKey = keys.find((k) => k.id === detailKeyId) ?? null;

  const pickerModels = modelPickerKeyId
    ? modelCache[modelPickerKeyId]?.models ?? []
    : [];

  const handleOpenModelPicker = useCallback(
    async (keyId: string) => {
      setModelPickerKeyId(keyId);
      setModelPickerError(null);
      const cached = useAiStore.getState().getCachedModels(keyId);
      if (cached && cached.length > 0) return;

      setRefreshingModels(true);
      try {
        await refreshModels(keyId);
      } catch (err) {
        setModelPickerError(describeLlmError(err));
      } finally {
        setRefreshingModels(false);
      }
    },
    [refreshModels]
  );

  const handleRefreshPickerModels = useCallback(async () => {
    if (!modelPickerKeyId) return;
    setRefreshingModels(true);
    setModelPickerError(null);
    try {
      await refreshModels(modelPickerKeyId);
    } catch (err) {
      setModelPickerError(describeLlmError(err));
    } finally {
      setRefreshingModels(false);
    }
  }, [modelPickerKeyId, refreshModels]);

  const handleNotify = useCallback(
    (type: 'success' | 'error' | 'info', title: string, message?: string) => {
      addToast({ type, title, message });
    },
    [addToast]
  );

  const handleClearUsage = () => {
    clearUsageLedger();
    setUsage(getUsageSummary(7));
    addToast({ type: 'info', title: 'Usage history cleared' });
  };

  const handleToggleDiag = () => {
    setDiagOpen((prev) => {
      const next = !prev;
      if (next) {
        setCallLog(getCallLog().reverse());
      }
      return next;
    });
  };

  const handleCopyDiag = async () => {
    try {
      const text = formatCallLogText(getCallLog());
      await navigator.clipboard.writeText(text);
      setDiagCopied(true);
      window.setTimeout(() => setDiagCopied(false), 1800);
    } catch {
      addToast({ type: 'error', title: 'Could not copy log' });
    }
  };

  const handleClearDiag = () => {
    clearCallLog();
    setCallLog([]);
    addToast({ type: 'info', title: 'Diagnostics log cleared' });
  };

  return (
    <div className="space-y-5">
      {!vaultSupported && (
        <div
          role="alert"
          className="rounded-[18px] bg-rose-500/10 border border-rose-500/25 p-4 text-xs text-rose-500 dark:text-rose-400 leading-[1.5]"
        >
          This browser can&apos;t store keys securely.
        </div>
      )}

      {keys.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] mx-auto flex items-center justify-center">
            <KeyRound className="w-5 h-5 text-[var(--jx-accent)]" />
          </div>
          <div className="space-y-1.5 max-w-xs mx-auto">
            <h2 className="text-base font-display font-bold text-[var(--jx-text)]">
              Bring your own AI key
            </h2>
            <p className="text-xs sm:text-sm text-[var(--jx-text-2)] leading-[1.5]">
              JEXRA uses your own AI key. Your key stays encrypted on this device.
            </p>
          </div>
          <button
            type="button"
            disabled={!vaultSupported}
            onClick={() => setAddSheetOpen(true)}
            className="min-h-[46px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Plus className="w-4 h-4" />
            <span>Add API key</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
              Saved keys
            </h2>
            <button
              type="button"
              disabled={!vaultSupported}
              onClick={() => setAddSheetOpen(true)}
              className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add key</span>
            </button>
          </div>

          <div className="space-y-2.5" role="radiogroup" aria-label="Active API key">
            {keys.map((key) => {
              const isActive = key.id === activeKeyId;
              const provider = getProviderById(key.providerId);
              const selectedModel = modelByKey[key.id];
              const statusLabel =
                key.lastTestOk === true
                  ? 'Connected'
                  : key.lastTestOk === false
                    ? 'Failed'
                    : 'Not tested';
              const statusClass =
                key.lastTestOk === true
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : key.lastTestOk === false
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]';

              return (
                <div
                  key={key.id}
                  className={`rounded-[18px] bg-[var(--jx-surface)] border overflow-hidden flex items-stretch transition-colors ${
                    isActive
                      ? 'border-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)]'
                  }`}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    aria-label={`Use ${key.label}`}
                    onClick={() => {
                      setActiveKey(key.id);
                      addToast({ type: 'success', title: `Using ${key.label}` });
                    }}
                    className="min-w-[48px] pl-3 pr-1 flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                  >
                    <span
                      className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                        isActive
                          ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                          : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)]'
                      }`}
                    >
                      {isActive && <Check className="w-3 h-3" />}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDetailKeyId(key.id)}
                    className="flex-1 min-w-0 py-3.5 pr-4 pl-1 text-left space-y-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
                        {key.label}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${statusClass}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--jx-text-2)]">
                      <span>{provider?.name || 'Custom'}</span>
                      <span className="font-mono text-[var(--jx-text-3)]">
                        •••• {key.last4}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[var(--jx-text-3)] truncate">
                      {selectedModel || 'No model selected'}
                    </p>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <SettingsGroup label="Usage (last 7 days)">
        <div role="listitem" className="px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-[var(--jx-text-2)]" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--jx-text)] font-mono tabular-nums">
                {usage.calls} call{usage.calls === 1 ? '' : 's'} · {formatTokens(usage.totalTokens)} tokens
              </p>
              <p className="text-xs text-[var(--jx-text-2)]">
                Stored locally without prompts or keys
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={usage.calls === 0}
            onClick={handleClearUsage}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] disabled:opacity-40 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Clear
          </button>
        </div>
      </SettingsGroup>

      {/* Collapsed Diagnostics log (scrubbed, no keys/prompts/outputs) */}
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
        <button
          type="button"
          aria-expanded={diagOpen}
          onClick={handleToggleDiag}
          className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
            Diagnostics ({callLog.length})
          </span>
          {diagOpen ? (
            <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
          )}
        </button>

        {diagOpen && (
          <div className="border-t border-[var(--jx-border)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[var(--jx-text-3)] leading-[1.4]">
                Last 30 calls. No keys, prompts, or replies are stored.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={callLog.length === 0}
                  onClick={() => void handleCopyDiag()}
                  className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  {diagCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{diagCopied ? 'Copied' : 'Copy log'}</span>
                </button>
                <button
                  type="button"
                  disabled={callLog.length === 0}
                  onClick={handleClearDiag}
                  className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Clear
                </button>
              </div>
            </div>

            {callLog.length === 0 ? (
              <p className="text-xs text-[var(--jx-text-3)] py-2">
                No recent calls recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--jx-border)] max-h-72 overflow-y-auto">
                {callLog.map((entry, idx) => (
                  <li key={`${entry.at}-${entry.attempt}-${idx}`} className="py-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums">
                      <span className="text-[var(--jx-text-3)] shrink-0">
                        {formatShortTime(entry.at)}
                      </span>
                      <span
                        className={`font-semibold shrink-0 ${
                          entry.ok
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {entry.status !== undefined ? `${entry.status} ` : ''}
                        {entry.ok ? 'OK' : entry.kind ?? 'error'}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[var(--jx-text)] truncate">
                      {entry.model}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-[var(--jx-text-3)] tabular-nums">
                      <span>{(entry.latencyMs / 1000).toFixed(1)}s</span>
                      {entry.finishReason && <span>finish:{entry.finishReason}</span>}
                      {(entry.promptTokens !== undefined || entry.completionTokens !== undefined) && (
                        <span>
                          {entry.promptTokens ?? 0}/{entry.completionTokens ?? 0} tok
                        </span>
                      )}
                      <span>max:{entry.maxTokensSent}</span>
                    </div>
                    {entry.providerMessage && (
                      <p className="text-[11px] text-[var(--jx-text-2)] truncate">
                        {entry.providerMessage}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="flex items-start gap-2.5 px-2 text-xs text-[var(--jx-text-3)] leading-[1.5]">
        <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <p>Keys never leave this device except to the AI provider you choose.</p>
      </div>

      <AddKeySheet
        open={addSheetOpen}
        onClose={() => setAddSheetOpen(false)}
        onSaved={() => {
          addToast({ type: 'success', title: 'API key saved securely' });
          setUsage(getUsageSummary(7));
        }}
      />

      <KeyDetailSheet
        open={detailKey !== null}
        keyMeta={detailKey}
        isActive={detailKey?.id === activeKeyId}
        selectedModel={detailKey ? modelByKey[detailKey.id] ?? null : null}
        onClose={() => setDetailKeyId(null)}
        onOpenModelPicker={(id) => void handleOpenModelPicker(id)}
        onNotify={handleNotify}
      />

      <ModelPickerSheet
        open={modelPickerKeyId !== null}
        models={pickerModels}
        selectedModelId={modelPickerKeyId ? modelByKey[modelPickerKeyId] ?? null : null}
        favoriteIds={favoriteModels}
        refreshing={refreshingModels}
        error={modelPickerError}
        onSelect={(modelId) => {
          if (modelPickerKeyId) {
            setModel(modelPickerKeyId, modelId);
            addToast({ type: 'success', title: 'Model updated' });
          }
        }}
        onToggleFavorite={toggleFavorite}
        onRefresh={() => void handleRefreshPickerModels()}
        onClose={() => {
          setModelPickerKeyId(null);
          setModelPickerError(null);
        }}
      />
    </div>
  );
}
