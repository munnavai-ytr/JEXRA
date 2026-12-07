'use client';

import React, { memo, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  KeyRound,
  Minus,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { GeminiModel } from '@/lib/types';
import { SettingsGroup, SpringSwitch } from './SettingsPrimitives';

function getShortModelTag(modelId: string): 'Lite' | 'Flash' | 'Pro' | null {
  const lower = modelId.toLowerCase();
  if (lower.includes('lite') || lower.includes('8b')) return 'Lite';
  if (lower.includes('flash')) return 'Flash';
  if (lower.includes('pro') || lower.includes('ultra')) return 'Pro';
  return null;
}

const PrimaryModelRow = memo(function PrimaryModelRow({
  model,
  selected,
  onSelect,
}: {
  model: GeminiModel;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const tag = getShortModelTag(model.id);

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(model.id)}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: '0 64px',
      }}
      className={`w-full min-h-[54px] px-4 py-3 text-left flex items-center justify-between gap-3 active:scale-[0.985] transition-transform duration-100 motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
        selected ? 'bg-[var(--jx-accent)]/10' : 'hover:bg-[var(--jx-surface-2)]/65'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span
          className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors duration-150 ${
            selected
              ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]'
              : 'border-[var(--jx-text-3)]'
          }`}
        >
          {selected && <span className="w-2 h-2 rounded-full bg-[var(--jx-on-accent)]" />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs sm:text-sm font-mono font-medium text-[var(--jx-text)] leading-[1.4] truncate">
              {model.id}
            </span>
            {tag && (
              <span className="px-1.5 py-0.5 rounded bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[10px] font-medium text-[var(--jx-text-2)] shrink-0">
                {tag}
              </span>
            )}
          </div>
          {model.displayName && model.displayName !== model.id && (
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.4] truncate mt-0.5">
              {model.displayName}
            </p>
          )}
        </div>
      </div>

      {model.inputTokenLimit && (
        <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
          {Math.round(model.inputTokenLimit / 1000)}k ctx
        </span>
      )}
    </button>
  );
});

const BackupCandidateRow = memo(function BackupCandidateRow({
  model,
  checked,
  orderIndex,
  onToggle,
}: {
  model: GeminiModel;
  checked: boolean;
  orderIndex: number;
  onToggle: (id: string) => void;
}) {
  const tag = getShortModelTag(model.id);

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onToggle(model.id)}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: '0 60px',
      }}
      className={`w-full min-h-[52px] px-4 py-2.5 text-left flex items-center justify-between gap-3 active:scale-[0.985] transition-transform duration-100 motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
        checked ? 'bg-[var(--jx-accent)]/8' : 'hover:bg-[var(--jx-surface-2)]/65'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span
          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors duration-150 ${
            checked
              ? 'bg-[var(--jx-accent)] border-[var(--jx-accent)] text-[var(--jx-on-accent)]'
              : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
          }`}
        >
          {checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs sm:text-sm font-mono font-medium text-[var(--jx-text)] leading-[1.4] truncate">
              {model.id}
            </span>
            {tag && (
              <span className="px-1.5 py-0.5 rounded bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[10px] font-medium text-[var(--jx-text-2)] shrink-0">
                {tag}
              </span>
            )}
          </div>
          {model.displayName && model.displayName !== model.id && (
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.4] truncate mt-0.5">
              {model.displayName}
            </p>
          )}
        </div>
      </div>

      {checked ? (
        <span className="text-[11px] font-mono font-semibold text-[var(--jx-accent)] shrink-0">
          #{orderIndex + 1}
        </span>
      ) : model.inputTokenLimit ? (
        <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
          {Math.round(model.inputTokenLimit / 1000)}k
        </span>
      ) : null}
    </button>
  );
});

interface SettingsModelsScreenProps {
  models: GeminiModel[];
  modelsLoading: boolean;
  selectedModel: string;
  backupEnabled: boolean;
  retryCount: 1 | 2 | 3;
  selectedBackupModels: string[];
  removedStaleBackupModels: string[];
  hiddenUnavailableCount?: number;
  onDismissStaleNotice: () => void;
  onRefreshModels: () => void;
  onSelectPrimary: (modelId: string) => void;
  onToggleBackupEnabled: (enabled: boolean) => void;
  onChangeRetryCount: (next: 1 | 2 | 3) => void;
  onToggleBackupModel: (modelId: string) => void;
  onMoveBackupModel: (index: number, direction: -1 | 1) => void;
  onRemoveBackupModel: (modelId: string) => void;
  onClearBackups: () => void;
  onOpenApiKeyScreen: () => void;
}

export function SettingsModelsScreen({
  models,
  modelsLoading,
  selectedModel,
  backupEnabled,
  retryCount,
  selectedBackupModels,
  removedStaleBackupModels,
  hiddenUnavailableCount = 0,
  onDismissStaleNotice,
  onRefreshModels,
  onSelectPrimary,
  onToggleBackupEnabled,
  onChangeRetryCount,
  onToggleBackupModel,
  onMoveBackupModel,
  onRemoveBackupModel,
  onClearBackups,
  onOpenApiKeyScreen,
}: SettingsModelsScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.displayName && m.displayName.toLowerCase().includes(q))
    );
  }, [models, searchQuery]);

  const backupCandidates = useMemo(
    () => filteredModels.filter((m) => m.id !== selectedModel),
    [filteredModels, selectedModel]
  );

  const backupIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    selectedBackupModels.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [selectedBackupModels]);

  return (
    <div className="space-y-5">
      {/* Search & Refresh Row */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search models..."
            aria-label="Search models"
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] pl-10 pr-9 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="min-w-[44px] min-h-[44px] absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onRefreshModels}
          disabled={modelsLoading}
          aria-label="Refresh model list"
          className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-2 shrink-0 active:scale-95 transition-transform duration-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <RefreshCw className={`w-4 h-4 ${modelsLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {hiddenUnavailableCount > 0 && (
        <p className="px-2 text-xs text-[var(--jx-text-3)]">
          {hiddenUnavailableCount} model{hiddenUnavailableCount === 1 ? '' : 's'} hidden (not available for your key)
        </p>
      )}

      {/* Removed stale backup notice */}
      {removedStaleBackupModels.length > 0 && (
        <div
          role="status"
          className="rounded-[16px] bg-amber-500/10 border border-amber-500/25 px-3.5 py-3 flex items-start justify-between gap-2.5 text-xs text-amber-700 dark:text-amber-300 leading-[1.45]"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="min-w-0 break-words">
              Removed unavailable backup model{removedStaleBackupModels.length > 1 ? 's' : ''}:{' '}
              <span className="font-mono">{removedStaleBackupModels.join(', ')}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onDismissStaleNotice}
            aria-label="Dismiss unavailable model notice"
            className="min-w-[36px] min-h-[36px] -my-1.5 -mr-1.5 rounded-lg flex items-center justify-center shrink-0 hover:bg-amber-500/15"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Auto-switch & Retries */}
      <SettingsGroup label="Failover Behavior">
        <div role="listitem" className="px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.45]">
              Auto-switch to backups
            </p>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] mt-0.5">
              If the primary fails, JEXRA switches to your backups in this order.
            </p>
          </div>
          <SpringSwitch
            checked={backupEnabled}
            onChange={onToggleBackupEnabled}
            ariaLabel="Auto-switch to backup models"
          />
        </div>

        {backupEnabled && (
          <div role="listitem" className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.45]">
                Retries before fallback
              </p>
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] mt-0.5">
                Backoff attempts per model (1–3)
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label="Decrease retries"
                disabled={retryCount <= 1}
                onClick={() => onChangeRetryCount(Math.max(1, retryCount - 1) as 1 | 2 | 3)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="min-w-[40px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-sm font-mono font-semibold text-[var(--jx-text)]">
                {retryCount}
              </span>
              <button
                type="button"
                aria-label="Increase retries"
                disabled={retryCount >= 3}
                onClick={() => onChangeRetryCount(Math.min(3, retryCount + 1) as 1 | 2 | 3)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </SettingsGroup>

      {models.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 text-center space-y-3">
          <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.45]">
            No models loaded yet
          </p>
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
            Add and test your Gemini API key to load all models available to your key.
          </p>
          <button
            type="button"
            onClick={onOpenApiKeyScreen}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <KeyRound className="w-4 h-4" />
            <span>Open Gemini API key</span>
          </button>
        </div>
      ) : (
        <>
          {/* Section 1: Primary Model */}
          <section className="space-y-2">
            <div className="px-2 flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
                Primary ({filteredModels.length})
              </h2>
              {selectedModel && (
                <span className="text-[11px] font-mono text-[var(--jx-accent)] truncate max-w-[60%]">
                  {selectedModel}
                </span>
              )}
            </div>

            {filteredModels.length === 0 ? (
              <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-xs text-[var(--jx-text-2)]">
                No loaded models match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div
                role="radiogroup"
                aria-label="Primary Gemini model"
                className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)] max-h-72 overflow-y-auto"
              >
                {filteredModels.map((model) => (
                  <PrimaryModelRow
                    key={model.id}
                    model={model}
                    selected={selectedModel === model.id}
                    onSelect={onSelectPrimary}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Section 2: Backup Models */}
          {backupEnabled && (
            <section className="space-y-3">
              <div className="px-2 flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
                  Backup models ({selectedBackupModels.length})
                </h2>
                {selectedBackupModels.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearBackups}
                    className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {selectedBackupModels.length === 0 ? (
                <div className="rounded-[16px] bg-amber-500/10 border border-amber-500/25 px-3.5 py-3 flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-300 leading-[1.45]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    No backup models selected. If the primary fails, JEXRA will not switch automatically and will show an error.
                  </p>
                </div>
              ) : (
                <div
                  role="list"
                  aria-label="Selected backup model order"
                  className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)]"
                >
                  {selectedBackupModels.map((modelId, idx) => (
                    <div
                      key={modelId}
                      role="listitem"
                      className="min-h-[50px] px-3.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="w-6 h-6 rounded-full bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] text-[11px] font-mono font-semibold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-xs sm:text-sm font-mono text-[var(--jx-text)] truncate">
                          {modelId}
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveBackupModel(idx, -1)}
                          aria-label={`Move ${modelId} up`}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === selectedBackupModels.length - 1}
                          onClick={() => onMoveBackupModel(idx, 1)}
                          aria-label={`Move ${modelId} down`}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveBackupModel(modelId)}
                          aria-label={`Remove ${modelId} from backups`}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-500 dark:hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Checkable list of loaded models to add/remove backups */}
              {backupCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <p className="px-2 text-[11px] font-medium text-[var(--jx-text-3)]">
                    Tap models below to add or remove backups
                  </p>
                  <div
                    role="group"
                    aria-label="Choose backup models"
                    className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)] max-h-72 overflow-y-auto"
                  >
                    {backupCandidates.map((model) => {
                      const idx = backupIndexMap.get(model.id);
                      return (
                        <BackupCandidateRow
                          key={model.id}
                          model={model}
                          checked={idx !== undefined}
                          orderIndex={idx ?? -1}
                          onToggle={onToggleBackupModel}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
