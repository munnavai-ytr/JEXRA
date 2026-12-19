'use client';

import React, { useEffect, useMemo } from 'react';
import { AlertTriangle, Check, KeyRound, Plus, X } from 'lucide-react';
import { getProvider } from '@/lib/ai/providers';
import type { SavedKey } from '@/lib/ai/types';
import { ProviderAvatar } from '@/components/settings/keys/ProviderAvatar';

export function KeyPickerSheet({
  open,
  keys,
  missingSecrets,
  activeKeyId,
  onSelect,
  onAddKey,
  onClose,
}: {
  open: boolean;
  keys: SavedKey[];
  missingSecrets: Record<string, boolean>;
  activeKeyId: string | null;
  onSelect: (savedKey: SavedKey) => void;
  onAddKey: () => void;
  onClose: () => void;
}) {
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

  const grouped = useMemo(() => {
    const map = new Map<string, SavedKey[]>();
    for (const k of keys) {
      const arr = map.get(k.providerId);
      if (arr) arr.push(k);
      else map.set(k.providerId, [k]);
    }
    return Array.from(map.entries()).map(([providerId, items]) => ({
      provider: getProvider(providerId),
      items,
    }));
  }, [keys]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Choose API key"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[82vh] rounded-t-[24px] sm:rounded-[24px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
      >
        <div className="px-4 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)] truncate">
              Choose API key
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close API key picker"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {grouped.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--jx-text-2)] leading-[1.45]">
              No API keys saved yet. Add one to start writing stories.
            </div>
          ) : (
            grouped.map(({ provider, items }) => (
              <section key={provider.id} className="space-y-1.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)] px-1">
                  {provider.name}
                </h3>
                <div className="space-y-1.5">
                  {items.map((k) => {
                    const isActive = k.id === activeKeyId;
                    const needsKey = Boolean(missingSecrets[k.id]);
                    return (
                      <button
                        key={k.id}
                        type="button"
                        onClick={() => {
                          onSelect(k);
                          onClose();
                        }}
                        className={`w-full min-h-[56px] px-3 py-2.5 rounded-2xl border text-left flex items-center gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                          isActive
                            ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                            : 'bg-[var(--jx-surface-2)]/70 border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40'
                        }`}
                      >
                        <ProviderAvatar providerId={k.providerId} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-semibold text-[var(--jx-text)] truncate leading-[1.4]">
                              {k.label}
                            </span>
                            {isActive && (
                              <span className="text-[10px] font-semibold text-[var(--jx-accent)] shrink-0">
                                In use
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-[var(--jx-text-2)] mt-0.5">
                            <span className="font-mono">••••{k.last4}</span>
                            {needsKey ? (
                              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                                <AlertTriangle className="w-3 h-3" />
                                Key needed
                              </span>
                            ) : k.status === 'ok' ? (
                              <span className="text-emerald-600 dark:text-emerald-400">Verified</span>
                            ) : k.status === 'bad' ? (
                              <span className="text-rose-500">Needs attention</span>
                            ) : null}
                          </div>
                        </div>
                        {isActive && <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>

        <div className="px-4 py-3 border-t border-[var(--jx-border)] shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onAddKey();
            }}
            className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Plus className="w-4 h-4 text-[var(--jx-accent)]" />
            <span>Add API key</span>
          </button>
        </div>
      </div>
    </div>
  );
}
