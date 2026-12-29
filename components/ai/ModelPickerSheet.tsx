'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  Star,
} from 'lucide-react';
import type { ModelInfo } from '@/lib/ai/types';
import { BottomSheetFrame } from './BottomSheetFrame';

export interface ModelPickerSheetProps {
  open: boolean;
  models: ModelInfo[];
  selectedModelId: string | null;
  favoriteIds: string[];
  refreshing?: boolean;
  error?: string | null;
  title?: string;
  onSelect: (modelId: string) => void;
  onToggleFavorite: (modelId: string) => void;
  onRefresh: () => void;
  onClose: () => void;
}

function formatContextLength(tokens?: number): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M ctx`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}K ctx`;
  }
  return `${tokens} ctx`;
}

export function ModelPickerSheet({
  open,
  models,
  selectedModelId,
  favoriteIds,
  refreshing = false,
  error = null,
  title = 'Choose model',
  onSelect,
  onToggleFavorite,
  onRefresh,
  onClose,
}: ModelPickerSheetProps) {
  const [query, setQuery] = useState('');
  const [manualModelId, setManualModelId] = useState('');

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? models.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            (m.name && m.name.toLowerCase().includes(q))
        )
      : models;

    return [...list].sort((a, b) => {
      const aFav = favoriteSet.has(a.id) ? 0 : 1;
      const bFav = favoriteSet.has(b.id) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      if (a.free !== b.free) {
        if (a.free) return -1;
        if (b.free) return 1;
      }
      return a.id.localeCompare(b.id);
    });
  }, [models, query, favoriteSet]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualModelId.trim();
    if (!trimmed) return;
    onSelect(trimmed);
    setManualModelId('');
    onClose();
  };

  return (
    <BottomSheetFrame
      open={open}
      title={title}
      subtitle={`${models.length} model${models.length === 1 ? '' : 's'} available`}
      onClose={onClose}
      headerRight={
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh list"
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50 active:scale-[0.98] transition-transform duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          {refreshing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span className="hidden sm:inline">Refresh list</span>
        </button>
      }
      footer={
        <form onSubmit={handleManualSubmit} className="space-y-1.5">
          <label
            htmlFor="jx-manual-model-id"
            className="block text-[11px] font-medium text-[var(--jx-text-3)]"
          >
            Or enter a model ID manually
          </label>
          <div className="flex items-center gap-2">
            <input
              id="jx-manual-model-id"
              type="text"
              value={manualModelId}
              onChange={(e) => setManualModelId(e.target.value)}
              placeholder="e.g. gpt-4o-mini"
              className="min-h-[44px] flex-1 min-w-0 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
            <button
              type="submit"
              disabled={!manualModelId.trim()}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Use
            </button>
          </div>
        </form>
      }
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search models..."
            aria-label="Search models"
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400"
          >
            {error}
          </div>
        )}

        {filteredModels.length === 0 ? (
          <div className="py-8 text-center space-y-1.5">
            <p className="text-sm font-medium text-[var(--jx-text)]">
              {refreshing ? 'Loading models...' : 'No matching models'}
            </p>
            <p className="text-xs text-[var(--jx-text-2)]">
              Try Refresh list or enter a model ID below.
            </p>
          </div>
        ) : (
          <div className="rounded-[16px] bg-[var(--jx-surface-2)]/50 border border-[var(--jx-border)] divide-y divide-[var(--jx-border)] overflow-hidden">
            {filteredModels.map((model, idx) => {
              const isSelected = selectedModelId === model.id;
              const isFav = favoriteSet.has(model.id);
              const ctx = formatContextLength(model.contextLength);

              return (
                <div
                  key={model.id}
                  style={idx < 8 ? ({ '--i': idx } as React.CSSProperties) : undefined}
                  className={`${
                    idx < 8 ? 'jx-stagger ' : ''
                  }flex items-center gap-1 pr-1 transition-colors ${
                    isSelected ? 'bg-[var(--jx-accent)]/10' : 'hover:bg-[var(--jx-surface-2)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(model.id);
                      onClose();
                    }}
                    className="flex-1 min-w-0 min-h-[52px] pl-3.5 pr-2 py-2.5 text-left flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-medium text-[var(--jx-text)] truncate">
                          {model.name || model.id}
                        </span>
                        {isSelected && (
                          <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0 jx-pop" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--jx-text-2)]">
                        {model.name && model.name !== model.id && (
                          <span className="font-mono text-[var(--jx-text-3)] truncate max-w-[180px]">
                            {model.id}
                          </span>
                        )}
                        {model.free === true && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
                            Free
                          </span>
                        )}
                        {model.free === false && (
                          <span className="px-1.5 py-0.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)] font-medium">
                            Paid
                          </span>
                        )}
                        {ctx && <span className="font-mono">{ctx}</span>}
                        {model.vision && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[var(--jx-text-3)]"
                            title="Supports images"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Vision</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleFavorite(model.id)}
                    aria-label={isFav ? `Remove ${model.id} from favorites` : `Favorite ${model.id}`}
                    aria-pressed={isFav}
                    className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 hover:bg-[var(--jx-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        isFav
                          ? 'fill-[var(--jx-accent)] text-[var(--jx-accent)]'
                          : 'text-[var(--jx-text-3)]'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheetFrame>
  );
}
