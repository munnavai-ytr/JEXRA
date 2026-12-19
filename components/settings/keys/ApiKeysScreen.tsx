'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Edit3,
  KeyRound,
  Loader2,
  MoreVertical,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { createChatClient } from '@/lib/ai/client';
import { keyVault } from '@/lib/ai/keyVault';
import { getPopularProviders, getProvider } from '@/lib/ai/providers';
import type { SavedKey } from '@/lib/ai/types';
import { useAiStore } from '@/lib/ai/useAiStore';
import { HOUR_MS, queryUsageRollups, useUsageVersion } from '@/lib/ai/usage/ledger';
import { trackKey } from '@/lib/ai/usage/share';
import { useAppStore } from '@/store/useAppStore';
import { ModelPickerSheet } from '@/components/new/ModelPickerSheet';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { AddKeyFlow } from './AddKeyFlow';
import { ProviderAvatar } from './ProviderAvatar';

const ApiAnalytics = dynamic(
  () => import('./analytics/ApiAnalytics').then((m) => m.ApiAnalytics),
  {
    ssr: false,
    loading: () => (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
        <span>Loading analytics...</span>
      </div>
    ),
  }
);

const INFO_BANNER_DISMISSED_KEY = 'jexra.ai.keysBannerDismissed.v1';
const ACTIVE_TAB_SESSION_KEY = 'jexra.ai.keysTab.v1';

function formatRelative(ts?: number): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function ApiKeysScreen({
  onOpenSharingSetting,
}: {
  onOpenSharingSetting?: () => void;
} = {}) {
  const keys = useAiStore((s) => s.keys);
  const missingSecrets = useAiStore((s) => s.missingSecrets);
  const hydrated = useAiStore((s) => s.hydrated);
  const sessionOnlyFallback = useAiStore((s) => s.sessionOnlyFallback);
  const hydrate = useAiStore((s) => s.hydrate);
  const recordTest = useAiStore((s) => s.recordTest);
  const updateKeyMeta = useAiStore((s) => s.updateKeyMeta);
  const deleteKey = useAiStore((s) => s.deleteKey);
  const removeAllKeys = useAiStore((s) => s.removeAllKeys);

  const addToast = useAppStore((s) => s.addToast);
  const usageVersion = useUsageVersion();

  const [tab, setTabState] = useState<'keys' | 'analytics'>('keys');
  const [rollup24h, setRollup24h] = useState<Record<string, { req: number; ok: number }>>({});

  const [bannerVisible, setBannerVisible] = useState(false);
  const [menuKeyId, setMenuKeyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [addProviderId, setAddProviderId] = useState<string | undefined>(undefined);
  const [replaceTarget, setReplaceTarget] = useState<SavedKey | null>(null);
  const [editTarget, setEditTarget] = useState<SavedKey | null>(null);
  const [modelsKey, setModelsKey] = useState<SavedKey | null>(null);

  const [renameTarget, setRenameTarget] = useState<SavedKey | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<SavedKey | null>(null);
  const [removeAllOpen, setRemoveAllOpen] = useState(false);

  const setTab = (next: 'keys' | 'analytics') => {
    setTabState(next);
    try {
      window.sessionStorage.setItem(ACTIVE_TAB_SESSION_KEY, next);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void hydrate();
    try {
      const dismissed = window.localStorage.getItem(INFO_BANNER_DISMISSED_KEY) === '1';
      const savedTab = window.sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY);
      Promise.resolve().then(() => {
        setBannerVisible(!dismissed);
        if (savedTab === 'analytics') setTabState('analytics');
      });
    } catch {
      // ignore
    }
  }, [hydrate]);

  useEffect(() => {
    let cancelled = false;
    const from = Date.now() - 24 * HOUR_MS;
    queryUsageRollups({ from })
      .then((rows) => {
        if (cancelled) return;
        const map: Record<string, { req: number; ok: number }> = {};
        for (const r of rows) {
          const cur = map[r.keyId] ?? { req: 0, ok: 0 };
          cur.req += r.requests;
          cur.ok += r.okCount;
          map[r.keyId] = cur;
        }
        setRollup24h(map);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, [usageVersion]);

  const dismissBanner = () => {
    setBannerVisible(false);
    try {
      window.localStorage.setItem(INFO_BANNER_DISMISSED_KEY, '1');
    } catch {
      // ignore
    }
  };

  const openAdd = (providerId?: string) => {
    setReplaceTarget(null);
    setEditTarget(null);
    setAddProviderId(providerId);
    setAddOpen(true);
  };

  const handleTestKey = async (k: SavedKey) => {
    setMenuKeyId(null);
    const secret = await keyVault.getSecret(k.id);
    if (!secret) {
      setReplaceTarget(k);
      setEditTarget(null);
      setAddProviderId(undefined);
      setAddOpen(true);
      return;
    }
    setTestingId(k.id);
    try {
      const client = createChatClient(k, secret);
      const res = await client.test();
      if (res.ok) {
        await recordTest(k.id, { ok: true, modelCount: res.modelCount });
        addToast({ type: 'success', title: `${k.label} connected (${res.modelCount} models)` });
      } else {
        await recordTest(k.id, { ok: false, error: res.message });
        addToast({ type: 'error', title: 'Connection failed', message: res.message });
      }
    } finally {
      setTestingId(null);
    }
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    await updateKeyMeta(renameTarget.id, { label: renameValue.trim() });
    setRenameTarget(null);
    addToast({ type: 'success', title: 'Key renamed' });
  };

  const popular = getPopularProviders();

  return (
    <div className="space-y-4 pb-24">
      {/* Segmented control: Keys | Analytics */}
      <div
        role="tablist"
        aria-label="API Keys sections"
        className="grid grid-cols-2 p-1 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'keys'}
          onClick={() => setTab('keys')}
          className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
            tab === 'keys'
              ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
              : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
          }`}
        >
          Keys
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'analytics'}
          onClick={() => setTab('analytics')}
          className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
            tab === 'analytics'
              ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
              : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
          }`}
        >
          Analytics
        </button>
      </div>

      {tab === 'analytics' ? (
        <ApiAnalytics
          keys={keys}
          missingSecrets={missingSecrets}
          active={tab === 'analytics'}
          onReplaceKey={(k) => {
            setReplaceTarget(k);
            setEditTarget(null);
            setAddProviderId(undefined);
            setAddOpen(true);
          }}
          onAddKey={() => openAdd(undefined)}
          onOpenSharingSetting={onOpenSharingSetting}
        />
      ) : (
        <>
      {bannerVisible && (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[var(--jx-accent)] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1 text-xs leading-[1.45]">
            <p className="font-semibold text-[var(--jx-text)]">
              Your API keys stay on this device
            </p>
            <p className="text-[var(--jx-text-2)] break-words">
              Keys are encrypted locally and sent only to the provider you pick. Jexra servers never see them.
            </p>
            <p className="text-[11px] text-[var(--jx-text-2)] break-words">
              আপনার API key শুধু এই ডিভাইসেই এনক্রিপ্ট করে রাখা হয়।
            </p>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss info banner"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:bg-[var(--jx-surface-2)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {sessionOnlyFallback && (
        <div className="rounded-[18px] border border-amber-500/40 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-300 leading-[1.45]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            This browser restricted encrypted storage. Keys are kept for this session only and will clear when the tab closes.
          </span>
        </div>
      )}

      {!hydrated ? (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-[var(--jx-text-2)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
          <span>Loading saved keys...</span>
        </div>
      ) : keys.length === 0 ? (
        <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4">
          <div className="text-center space-y-1.5">
            <div className="w-11 h-11 rounded-2xl bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] flex items-center justify-center mx-auto">
              <KeyRound className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
              No API keys yet
            </h3>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
              Pick a provider below to add your first key and start making stories.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {popular.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => openAdd(p.id)}
                className="min-h-[48px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center gap-2.5 text-left hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <ProviderAvatar providerId={p.id} size="sm" />
                <span className="text-xs font-semibold text-[var(--jx-text)] truncate">
                  {p.name.replace(/\s*\(.*\)/, '')}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {keys.map((k) => {
            const provider = getProvider(k.providerId);
            const needsKey = Boolean(missingSecrets[k.id]);
            const isTesting = testingId === k.id;
            const isMenuOpen = menuKeyId === k.id;

            return (
              <div
                key={k.id}
                className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 flex items-start gap-3 relative"
              >
                <ProviderAvatar providerId={k.providerId} size="md" className="mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold text-[var(--jx-text)] truncate leading-[1.4]">
                      {k.label}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0">
                      ••••{k.last4}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--jx-text-2)]">
                    <span>{provider.name}</span>
                    {!k.remember && (
                      <span className="text-amber-600 dark:text-amber-400">Session only</span>
                    )}
                    {k.modelCount ? <span>{k.modelCount} models</span> : null}
                    {k.lastUsedAt ? <span>Used {formatRelative(k.lastUsedAt)}</span> : null}
                  </div>

                  {rollup24h[k.id] && rollup24h[k.id].req > 0 && (
                    <p className="text-[10px] font-mono text-[var(--jx-text-3)]">
                      24 h: {rollup24h[k.id].req} requests ·{' '}
                      {Math.round((rollup24h[k.id].ok / rollup24h[k.id].req) * 100)} % ok
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                    {isTesting ? (
                      <span className="inline-flex items-center gap-1 text-[var(--jx-accent)] font-medium">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Testing...
                      </span>
                    ) : needsKey ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReplaceTarget(k);
                          setEditTarget(null);
                          setAddOpen(true);
                        }}
                        className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold underline-offset-2 hover:underline"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        Key needed — tap to re-enter
                      </button>
                    ) : k.status === 'ok' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified
                      </span>
                    ) : k.status === 'bad' ? (
                      <span className="inline-flex items-center gap-1 text-rose-500 font-medium break-words">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {k.lastError ? k.lastError.slice(0, 60) : 'Test failed'}
                      </span>
                    ) : (
                      <span className="text-[var(--jx-text-3)]">Untested</span>
                    )}
                  </div>
                </div>

                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setMenuKeyId(isMenuOpen ? null : k.id)}
                    aria-label={`Actions for ${k.label}`}
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>

                  {isMenuOpen && (
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setMenuKeyId(null)}
                      aria-hidden="true"
                    />
                  )}
                  {isMenuOpen && (
                    <div className="absolute right-0 top-11 z-30 w-44 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xl p-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => void handleTestKey(k)}
                        className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-2"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuKeyId(null);
                          setModelsKey(k);
                        }}
                        className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-2"
                      >
                        <Cpu className="w-3.5 h-3.5 text-[var(--jx-text-2)]" />
                        Models
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuKeyId(null);
                          setRenameTarget(k);
                          setRenameValue(k.label);
                        }}
                        className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-2"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[var(--jx-text-2)]" />
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuKeyId(null);
                          setReplaceTarget(k);
                          setEditTarget(null);
                          setAddOpen(true);
                        }}
                        className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-2"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-[var(--jx-text-2)]" />
                        Replace key
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuKeyId(null);
                          setEditTarget(k);
                          setReplaceTarget(null);
                          setAddOpen(true);
                        }}
                        className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] flex items-center gap-2"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[var(--jx-text-2)]" />
                        Edit address
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuKeyId(null);
                          setDeleteTarget(k);
                        }}
                        className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs text-rose-500 hover:bg-rose-500/10 flex items-center gap-2"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Primary sticky Add key button */}
      <div className="pt-1 space-y-2">
        <button
          type="button"
          onClick={() => openAdd(undefined)}
          className="w-full min-h-[48px] rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Plus className="w-4 h-4" />
          <span>Add key</span>
        </button>

        {keys.length > 0 && (
          <button
            type="button"
            onClick={() => setRemoveAllOpen(true)}
            className="w-full min-h-[44px] rounded-xl text-xs font-medium text-rose-500 hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            Remove all keys
          </button>
        )}
      </div>
        </>
      )}

      {/* Rename dialog */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px]"
          onClick={() => setRenameTarget(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Rename API key"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSaveRename(e)}
            className="w-full sm:max-w-sm rounded-t-[24px] sm:rounded-[24px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
              Rename key
            </h3>
            <input
              type="text"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!renameValue.trim()}
                className="min-h-[44px] rounded-xl jexra-gradient text-xs font-semibold text-zinc-950 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      <AddKeyFlow
        open={addOpen}
        initialProviderId={addProviderId}
        replaceKey={replaceTarget}
        editKey={editTarget}
        onSaved={(saved) => {
          addToast({ type: 'success', title: `${saved.label} saved` });
        }}
        onClose={() => {
          setAddOpen(false);
          setReplaceTarget(null);
          setEditTarget(null);
        }}
      />

      <ModelPickerSheet
        open={Boolean(modelsKey)}
        savedKey={modelsKey}
        readOnly
        onClose={() => setModelsKey(null)}
        onRequestReplaceKey={(k) => {
          setReplaceTarget(k);
          setEditTarget(null);
          setAddOpen(true);
        }}
      />

      <ConfirmBottomSheet
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.label ?? 'key'}"?`}
        description="This removes the encrypted key from this device. Your saved projects will not be deleted."
        confirmLabel="Delete key"
        destructive
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) {
            trackKey('deleted', target.providerId);
            void deleteKey(target.id).then(() => addToast({ type: 'info', title: 'Key deleted' }));
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmBottomSheet
        open={removeAllOpen}
        title="Remove all API keys?"
        description="All saved keys and the local encryption master key will be erased from this device."
        confirmLabel="Remove all"
        destructive
        onConfirm={() => {
          setRemoveAllOpen(false);
          void removeAllKeys().then(() =>
            addToast({ type: 'info', title: 'All API keys removed' })
          );
        }}
        onCancel={() => setRemoveAllOpen(false)}
      />
    </div>
  );
}
