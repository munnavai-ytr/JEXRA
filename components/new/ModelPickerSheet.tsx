'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  MoreVertical,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { createChatClient } from '@/lib/ai/client';
import { keyVault } from '@/lib/ai/keyVault';
import {
  getCachedModelEntry,
  groupModels,
  loadFavorites,
  normalizeModels,
  toggleFavorite,
  type ModelFilter,
} from '@/lib/ai/models';
import { getProvider } from '@/lib/ai/providers';
import type { ModelInfo, SavedKey } from '@/lib/ai/types';
import { ProviderAvatar } from '@/components/settings/keys/ProviderAvatar';

const INITIAL_ROW_LIMIT = 60;

function formatCtx(ctx?: number): string | null {
  if (!ctx || !Number.isFinite(ctx)) return null;
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}K`;
  return String(ctx);
}

function formatPrice(m: ModelInfo): string | null {
  if (m.free) return 'Free';
  if (m.priceIn !== undefined && m.priceOut !== undefined) {
    return `$${m.priceIn}/$${m.priceOut}`;
  }
  return null;
}

export function ModelPickerSheet({
  open,
  savedKey,
  selectedModelId,
  readOnly = false,
  onSelect,
  onClose,
  onRequestReplaceKey,
}: {
  open: boolean;
  savedKey: SavedKey | null;
  selectedModelId?: string;
  readOnly?: boolean;
  onSelect?: (modelId: string) => void;
  onClose: () => void;
  onRequestReplaceKey?: (savedKey: SavedKey) => void;
}) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ModelFilter>('all');
  const [showNonChat, setShowNonChat] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualId, setManualId] = useState('');
  const [favorites, setFavorites] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [showAllRows, setShowAllRows] = useState(false);
  const [missingSecret, setMissingSecret] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  const keyId = savedKey?.id ?? '';
  const providerId = savedKey?.providerId ?? 'custom';
  const provider = getProvider(providerId);

  const loadModels = async (force: boolean) => {
    if (!savedKey) return;
    setLoading(true);
    setError(null);
    setMissingSecret(false);

    if (!force) {
      const cached = getCachedModelEntry(savedKey.id);
      if (cached && cached.models.length > 0) {
        setModels(cached.models);
        setFetchedAt(cached.ts);
        if (!cached.stale) {
          setLoading(false);
          return;
        }
      }
    }

    if (savedKey.providerId !== 'custom' && provider.modelsPath === null) {
      const stat = normalizeModels(savedKey.providerId, []);
      setModels(stat);
      setFetchedAt(Date.now());
      setLoading(false);
      return;
    }

    try {
      const secret = await keyVault.getSecret(savedKey.id);
      if (!secret) {
        setMissingSecret(true);
        setLoading(false);
        return;
      }
      const client = createChatClient(savedKey, secret);
      const list = await client.listModels({ force });
      setModels(list);
      setFetchedAt(Date.now());
      if (list.length === 0) {
        setError('No models returned by this provider. You can type a model ID below.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load models.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !savedKey) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setQuery('');
      setFilter('all');
      setManualOpen(false);
      setManualId(savedKey.manualModelId ?? selectedModelId ?? '');
      setMenuOpen(false);
      setShowAllRows(false);
      setFavorites(loadFavorites(savedKey.providerId));
      void loadModels(false);
    });
    const timer = setTimeout(() => searchRef.current?.focus(), 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, keyId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const hasFreeModels = useMemo(() => models.some((m) => m.free && m.chat), [models]);
  const effectiveFilter: ModelFilter =
    filter === 'free' && !hasFreeModels ? 'all' : filter;

  const groups = useMemo(
    () =>
      groupModels(models, {
        query,
        filter: effectiveFilter,
        showNonChat,
      }),
    [models, query, effectiveFilter, showNonChat]
  );

  const recommendedList = useMemo(
    () =>
      query || effectiveFilter !== 'all'
        ? []
        : models.filter((m) => m.recommended && (showNonChat || m.chat)).slice(0, 4),
    [models, query, effectiveFilter, showNonChat]
  );

  const favoriteList = useMemo(() => {
    if (query || effectiveFilter !== 'all') return [];
    const favSet = new Set(favorites);
    return models.filter((m) => favSet.has(m.id));
  }, [models, favorites, query, effectiveFilter]);

  const handleToggleFav = (modelId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = toggleFavorite(providerId, modelId);
    setFavorites(next);
  };

  const handlePick = (modelId: string) => {
    if (readOnly) return;
    onSelect?.(modelId);
    onClose();
  };

  let totalVisibleInGroups = 0;
  for (const g of groups) totalVisibleInGroups += g.models.length;

  const visibleGroups = useMemo(() => {
    let budget = showAllRows ? Number.POSITIVE_INFINITY : INITIAL_ROW_LIMIT;
    const out: { family: string; totalCount: number; isExpanded: boolean; items: ModelInfo[] }[] = [];
    for (const group of groups) {
      if (budget <= 0) break;
      const isExpanded =
        Boolean(query) ||
        effectiveFilter !== 'all' ||
        expandedGroups[group.family] !== false;
      const items = isExpanded ? group.models.slice(0, budget) : [];
      if (isExpanded) budget -= items.length;
      out.push({
        family: group.family,
        totalCount: group.models.length,
        isExpanded,
        items,
      });
    }
    return out;
  }, [groups, showAllRows, query, effectiveFilter, expandedGroups]);

  if (!open || !savedKey) return null;

  const favSet = new Set(favorites);

  const renderModelRow = (m: ModelInfo) => {
    const isSelected = selectedModelId === m.id;
    const isFav = favSet.has(m.id);
    const ctx = formatCtx(m.ctx);
    const price = formatPrice(m);

    return (
      <div
        key={`${m.family}-${m.id}`}
        className={`min-h-[48px] px-3 py-2 flex items-center gap-2 rounded-xl border transition-colors ${
          isSelected
            ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]/60'
            : 'bg-[var(--jx-surface-2)]/60 border-transparent hover:border-[var(--jx-border)]'
        }`}
      >
        <button
          type="button"
          onClick={() => handlePick(m.id)}
          disabled={readOnly}
          className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg disabled:cursor-default"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-semibold text-[var(--jx-text)] truncate leading-[1.4]">
              {m.name}
            </span>
            {isSelected && <Check className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[var(--jx-text-3)] mt-0.5">
            <span className="font-mono truncate max-w-[200px]">{m.id}</span>
            {ctx && <span>{ctx}</span>}
            {price && (
              <span className={m.free ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                {price}
              </span>
            )}
            {m.fast && <span className="text-[var(--jx-accent)]">Fast</span>}
            {m.reasoning && <span>Reasoning</span>}
            {!m.chat && <span>Non-chat</span>}
          </div>
        </button>
        <button
          type="button"
          onClick={(e) => handleToggleFav(m.id, e)}
          aria-label={isFav ? `Remove ${m.name} from favorites` : `Favorite ${m.name}`}
          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-[var(--jx-text-3)] hover:text-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Star className={`w-4 h-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
        </button>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Models for ${savedKey.label}`}
    >
      <div
        ref={sheetRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90vh] h-[88vh] sm:h-[78vh] rounded-t-[24px] sm:rounded-[24px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
      >
        {/* Header */}
        <div className="px-4 pt-3.5 pb-3 border-b border-[var(--jx-border)] flex items-center gap-3 shrink-0">
          <ProviderAvatar providerId={savedKey.providerId} size="sm" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)] truncate leading-[1.35]">
              {readOnly ? 'Available models' : 'Choose a model'}
            </h2>
            <p className="text-[11px] text-[var(--jx-text-2)] truncate">
              {savedKey.label}
              {models.length > 0 ? ` · ${models.filter((m) => m.chat).length} chat models` : ''}
            </p>
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Model list options"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-11 z-10 w-52 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xl p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowNonChat((v) => !v);
                    setMenuOpen(false);
                  }}
                  className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center justify-between gap-2"
                >
                  <span>Show non-chat models</span>
                  {showNonChat && <Check className="w-3.5 h-3.5 text-[var(--jx-accent)]" />}
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close model picker"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search + Filter chips */}
        <div className="px-4 py-3 border-b border-[var(--jx-border)] space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models..."
              className="w-full min-h-[42px] pl-9 pr-9 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="w-8 h-8 rounded-lg flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-[var(--jx-text-3)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'recommended', label: 'Recommended' },
                ...(hasFreeModels ? [{ id: 'free' as const, label: 'Free' }] : []),
                { id: 'fast', label: 'Fast' },
              ] as const
            ).map((chip) => {
              const active = effectiveFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(chip.id)}
                  className={`min-h-[34px] px-3 rounded-lg text-[11px] font-semibold border shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    active
                      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {missingSecret && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs text-amber-700 dark:text-amber-300 leading-[1.45]">
              <p>This session-only key needs to be entered again to fetch models.</p>
              {onRequestReplaceKey && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRequestReplaceKey(savedKey);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                >
                  Re-enter key
                </button>
              )}
            </div>
          )}

          {loading && models.length === 0 && (
            <div className="py-12 flex flex-col items-center gap-2 text-xs text-[var(--jx-text-2)]">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--jx-accent)]" />
              <span>Loading models from {provider.name}...</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300 leading-[1.45]"
            >
              {error}
            </div>
          )}

          {favoriteList.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)] px-1">
                Favorites
              </h3>
              <div className="space-y-1">{favoriteList.map(renderModelRow)}</div>
            </section>
          )}

          {recommendedList.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)] px-1">
                Recommended
              </h3>
              <div className="space-y-1">{recommendedList.map(renderModelRow)}</div>
            </section>
          )}

          {visibleGroups.length > 0 && (
            <div className="space-y-2.5">
              {visibleGroups.map((group) => (
                <section
                  key={group.family}
                  style={{ contentVisibility: 'auto' }}
                  className="space-y-1"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGroups((prev) => ({
                        ...prev,
                        [group.family]: prev[group.family] === false,
                      }))
                    }
                    className="w-full min-h-[34px] px-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
                  >
                    <span>
                      {group.family} ({group.totalCount})
                    </span>
                    {group.isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {group.isExpanded && <div className="space-y-1">{group.items.map(renderModelRow)}</div>}
                </section>
              ))}

              {!showAllRows && totalVisibleInGroups > INITIAL_ROW_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllRows(true)}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                >
                  Show more ({totalVisibleInGroups - INITIAL_ROW_LIMIT} remaining)
                </button>
              )}
            </div>
          )}

          {!loading && !missingSecret && !error && groups.length === 0 && models.length > 0 && (
            <div className="py-10 text-center text-xs text-[var(--jx-text-2)]">
              No models match &ldquo;{query}&rdquo;.
            </div>
          )}

          {manualOpen && !readOnly && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = manualId.trim();
                if (!trimmed) return;
                handlePick(trimmed);
              }}
              className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] p-3 space-y-2"
            >
              <label
                htmlFor="manual-model-id"
                className="block text-xs font-medium text-[var(--jx-text)]"
              >
                Type a model ID
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="manual-model-id"
                  type="text"
                  value={manualId}
                  onChange={(e) => setManualId(e.target.value)}
                  placeholder="e.g. gpt-4.1-mini"
                  className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
                <button
                  type="submit"
                  disabled={!manualId.trim()}
                  className="min-h-[42px] px-4 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950 disabled:opacity-50"
                >
                  Use
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadModels(true)}
            className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] inline-flex items-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>
              {fetchedAt ? 'Refresh' : 'Reload'}
            </span>
          </button>

          {!readOnly && (
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[var(--jx-accent)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {manualOpen ? 'Hide custom ID' : 'Type a model ID'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
