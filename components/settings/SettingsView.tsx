'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bug,
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Smartphone,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  clearAppCache,
  clearEncryptedApiKey,
  getStorageMetrics,
  loadEncryptedApiKey,
  loadLocalProjects,
  saveEncryptedApiKey,
} from '@/lib/cryptoVault';
import {
  FREE_TIER_MODEL_KEYWORDS,
  fetchGeminiModels,
  filterModelsByKeyType,
} from '@/services/gemini';
import {
  getSupabaseClient,
  testSupabaseProjectRoundTrip,
} from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { ThemePreference, VideoFps, VideoResolution } from '@/lib/types';
import { PWAInstallButton } from '@/components/PWAInstallButton';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const apiKeyUpdatedAt = useAppStore((s) => s.apiKeyUpdatedAt);
  const models = useAppStore((s) => s.models);
  const modelsLoading = useAppStore((s) => s.modelsLoading);
  const settings = useAppStore((s) => s.settings);
  const recentAccounts = useAppStore((s) => s.recentAccounts);
  const lastSaveError = useAppStore((s) => s.lastSaveError);

  const setHasApiKey = useAppStore((s) => s.setHasApiKey);
  const setModels = useAppStore((s) => s.setModels);
  const setModelsLoading = useAppStore((s) => s.setModelsLoading);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const clearLocalCaches = useAppStore((s) => s.clearLocalCaches);
  const addToast = useAppStore((s) => s.addToast);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{ usedBytes: number; quotaBytes: number } | null>(
    null
  );
  const [sessionStatus, setSessionStatus] = useState<string>('Checking...');
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [unsyncedLocalCount, setUnsyncedLocalCount] = useState(0);
  const [testingInsert, setTestingInsert] = useState(false);
  const [testInsertResult, setTestInsertResult] = useState<{
    ok: boolean;
    message: string;
    code?: string;
  } | null>(null);

  useEffect(() => {
    loadEncryptedApiKey().then((stored) => {
      if (stored) setApiKeyInput(stored);
    });
    getStorageMetrics().then((m) =>
      setStorageInfo({ usedBytes: m.usedBytes, quotaBytes: m.quotaBytes })
    );

    const supabase = getSupabaseClient();
    if (!supabase) {
      Promise.resolve().then(() => {
        setSessionStatus('Supabase not configured');
      });
    } else {
      supabase.auth.getSession().then(({ data }) => {
        setSessionStatus(data.session ? 'Active session' : 'No active session');
      });
      supabase.auth.getUser().then(({ data }) => {
        setAuthUserId(data.user?.id ?? null);
      });
    }

    if (user?.id) {
      loadLocalProjects(user.id).then((rows) => {
        setUnsyncedLocalCount(rows.filter((r) => !r.synced).length);
      });
    }
  }, [user?.id]);

  const eligibleModels = useMemo(
    () => filterModelsByKeyType(models, settings.keyType),
    [models, settings.keyType]
  );

  const orderedFallbackModels = useMemo(() => {
    const eligibleIds = new Set(eligibleModels.map((m) => m.id));
    const ordered = settings.fallbackOrder.filter((id) => eligibleIds.has(id));
    for (const m of eligibleModels) {
      if (!ordered.includes(m.id)) ordered.push(m.id);
    }
    return ordered;
  }, [eligibleModels, settings.fallbackOrder]);

  const handleSaveKey = async () => {
    if (!apiKeyInput.trim()) {
      addToast({ type: 'error', title: 'Enter a Gemini API key first' });
      return;
    }
    setSavingKey(true);
    try {
      await saveEncryptedApiKey(apiKeyInput);
      setHasApiKey(true, new Date().toISOString());
      addToast({
        type: 'success',
        title: 'API key encrypted locally',
        message: 'Stored in IndexedDB via Web Crypto AES-GCM.',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Failed to encrypt key',
        message: err instanceof Error ? err.message : 'Web Crypto unavailable.',
      });
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestKeyAndLoadModels = async () => {
    const keyToTest = apiKeyInput.trim() || (await loadEncryptedApiKey()) || '';
    if (!keyToTest) {
      addToast({ type: 'warning', title: 'Paste your Gemini API key to test' });
      return;
    }

    setTestingKey(true);
    setModelsLoading(true);
    try {
      const fetched = await fetchGeminiModels(keyToTest);
      await saveEncryptedApiKey(keyToTest);
      setHasApiKey(true, new Date().toISOString());
      await setModels(fetched);

      const visibleCount = filterModelsByKeyType(fetched, settings.keyType).length;
      addToast({
        type: 'success',
        title: 'Gemini API key verified',
        message: `Loaded ${visibleCount} ${settings.keyType === 'free' ? 'free-tier' : 'total'} models.`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Key verification failed',
        message: err instanceof Error ? err.message : 'Invalid API key or network error.',
      });
    } finally {
      setTestingKey(false);
      setModelsLoading(false);
    }
  };

  const handleRefreshModels = async () => {
    const key = apiKeyInput.trim() || (await loadEncryptedApiKey()) || '';
    if (!key) {
      addToast({ type: 'warning', title: 'Add a Gemini API key first' });
      return;
    }
    setModelsLoading(true);
    try {
      const fetched = await fetchGeminiModels(key);
      await setModels(fetched);
      const visibleCount = filterModelsByKeyType(fetched, settings.keyType).length;
      addToast({
        type: 'success',
        title: 'Model list refreshed',
        message: `${visibleCount} models match your ${settings.keyType} key filter.`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Failed to refresh models',
        message: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setModelsLoading(false);
    }
  };

  const handleRemoveKey = async () => {
    await clearEncryptedApiKey();
    setApiKeyInput('');
    setHasApiKey(false, null);
    await setModels([]);
    addToast({ type: 'info', title: 'API key removed from this device' });
  };

  const moveFallbackModel = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= orderedFallbackModels.length) return;
    const next = [...orderedFallbackModels];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    updateSettings({ fallbackOrder: next });
  };

  const handleLogout = async (switchToEmail?: string) => {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setAuthSession(null, null);
    addToast({ type: 'info', title: switchToEmail ? 'Switch account' : 'Signed out' });
    if (switchToEmail) {
      router.push(`/auth?email=${encodeURIComponent(switchToEmail)}`);
    } else {
      router.push('/auth');
    }
  };

  const handleClearCache = async () => {
    await clearAppCache({ clearApiKey: false });
    clearLocalCaches();
    const metrics = await getStorageMetrics();
    setStorageInfo({ usedBytes: metrics.usedBytes, quotaBytes: metrics.quotaBytes });
    addToast({
      type: 'success',
      title: 'Cache cleared',
      message: 'Encrypted API key was preserved.',
    });
  };

  const handleTestSupabaseInsert = async () => {
    setTestingInsert(true);
    setTestInsertResult(null);
    try {
      const res = await testSupabaseProjectRoundTrip();
      setAuthUserId(res.userId);
      setSessionStatus(res.sessionStatus);
      setTestInsertResult({
        ok: res.ok,
        code: res.code,
        message: res.message,
      });
      addToast({
        type: res.ok ? 'success' : 'error',
        title: res.ok ? 'Supabase test insert passed' : 'Supabase test insert failed',
        message: res.code ? `${res.code}: ${res.message}` : res.message,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected test failure';
      setTestInsertResult({ ok: false, code: 'ERR', message: msg });
      addToast({ type: 'error', title: 'Test insert error', message: msg });
    } finally {
      setTestingInsert(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/profile"
          aria-label="Back to Profile"
          className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Settings
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            BYOK Gemini vault, backup fallback chain, video defaults, and account.
          </p>
        </div>
      </div>

      {/* 1. BYOK Section */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-[#F5C451]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
                Gemini API Key (BYOK)
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Encrypted locally with Web Crypto AES-GCM in IndexedDB. Never sent to Supabase.
              </p>
            </div>
          </div>
          {hasApiKey && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
              <ShieldCheck className="w-4 h-4" />
              <span>Encrypted</span>
            </span>
          )}
        </div>

        <div className="space-y-3">
          <label htmlFor="gemini-byok-key" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Your Gemini API Key
          </label>
          <div className="relative">
            <input
              id="gemini-byok-key"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder="AIza..."
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] pl-3.5 pr-12 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? 'Hide API key' : 'Show API key'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleTestKeyAndLoadModels}
              disabled={testingKey}
              className="min-h-[44px] px-4 py-2 rounded-xl jexra-gradient text-zinc-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap hover:opacity-90 disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{testingKey ? 'Testing...' : 'Test key'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveKey}
              disabled={savingKey}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-zinc-900 dark:text-zinc-100 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors"
            >
              {savingKey ? 'Saving...' : 'Save locally'}
            </button>

            {hasApiKey && (
              <button
                type="button"
                onClick={handleRemoveKey}
                className="min-h-[44px] px-3.5 py-2 rounded-xl text-rose-500 hover:bg-rose-500/10 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove key</span>
              </button>
            )}
          </div>

          {apiKeyUpdatedAt && (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Last encrypted on {new Date(apiKeyUpdatedAt).toLocaleString()}
            </p>
          )}
        </div>

        {/* Key Type Switch: Free / Paid */}
        <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Key Type Filter
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Free shows only models matching{' '}
              <span className="font-mono">{FREE_TIER_MODEL_KEYWORDS.join(', ')}</span>. Paid shows all.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#09090b] border border-zinc-200/70 dark:border-white/[0.06] shrink-0">
            {(['free', 'paid'] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => updateSettings({ keyType: tier })}
                className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold capitalize transition-colors ${
                  settings.keyType === tier
                    ? 'bg-white dark:bg-[#1c1d26] text-zinc-900 dark:text-zinc-50 shadow-sm'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {tier}
              </button>
            ))}
          </div>
        </div>

        {/* Dynamic Model List */}
        <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.07] space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Available Models ({eligibleModels.length})
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Fetched live from Gemini ListModels API
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefreshModels}
              disabled={modelsLoading}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-xs font-medium text-zinc-800 dark:text-zinc-100 inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
              <span>Refresh models</span>
            </button>
          </div>

          {eligibleModels.length === 0 ? (
            <div className="rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] p-4 text-xs text-zinc-500 dark:text-zinc-400">
              No models loaded yet. Paste your Gemini API key and click Test key or Refresh models.
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] divide-y divide-zinc-200/70 dark:divide-white/[0.05]">
              {eligibleModels.map((model) => (
                <div
                  key={model.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {model.id}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {model.displayName}
                    </p>
                  </div>
                  {model.inputTokenLimit && (
                    <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                      {Math.round(model.inputTokenLimit / 1000)}k ctx
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 2. Backup Model System */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
              Backup Model System
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Auto-retry on 429/503/network errors with exponential backoff, then fall back down your ordered list.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.backupEnabled}
            onClick={() => updateSettings({ backupEnabled: !settings.backupEnabled })}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
              settings.backupEnabled
                ? 'jexra-gradient text-zinc-950'
                : 'bg-zinc-100 dark:bg-white/[0.07] text-zinc-600 dark:text-zinc-400'
            }`}
          >
            {settings.backupEnabled ? 'On' : 'Off'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-white/[0.07]">
          <div>
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Retries before switching
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Exponential backoff attempts on the primary model
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {([1, 2, 3] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => updateSettings({ retryCount: count })}
                className={`min-h-[44px] min-w-[44px] rounded-xl text-xs font-mono font-semibold border transition-colors ${
                  settings.retryCount === count
                    ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                    : 'bg-zinc-50 dark:bg-[#09090b] text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-white/[0.08]'
                }`}
              >
                {count}
              </button>
            ))}
          </div>
        </div>

        {/* User-Orderable Fallback Model List */}
        {orderedFallbackModels.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-white/[0.07]">
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Fallback Priority Order
            </p>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {orderedFallbackModels.map((modelId, idx) => (
                <div
                  key={modelId}
                  className="rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] px-3 py-1.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono tabular-nums text-zinc-400 w-5">
                      {idx + 1}.
                    </span>
                    <span className="text-xs font-mono text-zinc-900 dark:text-zinc-100 truncate">
                      {modelId}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveFallbackModel(idx, -1)}
                      aria-label={`Move ${modelId} up`}
                      className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === orderedFallbackModels.length - 1}
                      onClick={() => moveFallbackModel(idx, 1)}
                      aria-label={`Move ${modelId} down`}
                      className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. Video & Performance Preferences */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
            <Sliders className="w-5 h-5 text-[#60A5FA]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
              Video &amp; Performance
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Default output preferences and device rendering profile
            </p>
          </div>
        </div>

        {/* Resolution */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
            Default Resolution
          </span>
          <div className="flex items-center gap-2">
            {(['480p', '720p', '1080p'] as VideoResolution[]).map((res) => (
              <button
                key={res}
                type="button"
                onClick={() => updateSettings({ defaultResolution: res })}
                className={`min-h-[44px] px-4 rounded-xl text-xs font-mono font-medium border transition-colors ${
                  settings.defaultResolution === res
                    ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                    : 'bg-zinc-50 dark:bg-[#09090b] text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-white/[0.08]'
                }`}
              >
                {res}
              </button>
            ))}
          </div>
        </div>

        {/* FPS */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-zinc-200 dark:border-white/[0.07]">
          <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
            Frame Rate (FPS)
          </span>
          <div className="flex items-center gap-2">
            {([24, 30] as VideoFps[]).map((fps) => (
              <button
                key={fps}
                type="button"
                onClick={() => updateSettings({ defaultFps: fps })}
                className={`min-h-[44px] px-4 rounded-xl text-xs font-mono font-medium border transition-colors ${
                  settings.defaultFps === fps
                    ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                    : 'bg-zinc-50 dark:bg-[#09090b] text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-white/[0.08]'
                }`}
              >
                {fps} fps
              </button>
            ))}
          </div>
        </div>

        {/* Low-End Mode */}
        <div className="flex items-center justify-between gap-4 pt-3 border-t border-zinc-200 dark:border-white/[0.07]">
          <div>
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              Low-End Device Mode
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Caps MP4 export to 720p / 24fps and reduces blur &amp; motion
              {settings.lowEndAutoDetected ? ' (auto-detected)' : ''}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.lowEndMode}
            onClick={() => updateSettings({ lowEndMode: !settings.lowEndMode })}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
              settings.lowEndMode
                ? 'jexra-gradient text-zinc-950'
                : 'bg-zinc-100 dark:bg-white/[0.07] text-zinc-600 dark:text-zinc-400'
            }`}
          >
            {settings.lowEndMode ? 'On' : 'Off'}
          </button>
        </div>

        {/* Appearance */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-zinc-200 dark:border-white/[0.07]">
          <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
            Appearance Theme
          </span>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#09090b] border border-zinc-200/70 dark:border-white/[0.06]">
            {(['dark', 'light', 'system'] as ThemePreference[]).map((themeOption) => (
              <button
                key={themeOption}
                type="button"
                onClick={() => updateSettings({ theme: themeOption })}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium capitalize transition-colors ${
                  settings.theme === themeOption
                    ? 'bg-white dark:bg-[#1c1d26] text-zinc-900 dark:text-zinc-50 shadow-sm'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {themeOption}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Account & Switch Account */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-4 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
              Account
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Signed in as {profile?.name || user?.email} · {user?.email}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleLogout()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout</span>
            </button>
          </div>
        </div>

        {/* Switch Account */}
        <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.07] space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Switch Account
            </p>
            <button
              type="button"
              onClick={() => handleLogout('')}
              className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[#60A5FA] hover:underline inline-flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add another account</span>
            </button>
          </div>

          <div className="space-y-2">
            {recentAccounts.map((acc) => {
              const isCurrent = acc.email.toLowerCase() === (user?.email || '').toLowerCase();
              return (
                <div
                  key={acc.email}
                  className="rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] px-3.5 py-2 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg jexra-gradient text-zinc-950 text-xs font-bold flex items-center justify-center shrink-0">
                      {acc.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {acc.name}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {acc.email}
                      </p>
                    </div>
                  </div>
                  {isCurrent ? (
                    <span className="text-[11px] font-medium text-emerald-500 shrink-0">
                      Active
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleLogout(acc.email)}
                      className="min-h-[40px] px-3 rounded-lg bg-zinc-200/70 dark:bg-white/[0.07] text-xs font-medium text-zinc-800 dark:text-zinc-100 shrink-0"
                    >
                      Switch
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. Data, Debug & Install App */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-zinc-500 dark:text-zinc-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
                Data &amp; Cache
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                {storageInfo
                  ? `${formatBytes(storageInfo.usedBytes)} used${
                      storageInfo.quotaBytes
                        ? ` of ${formatBytes(storageInfo.quotaBytes)}`
                        : ''
                    }`
                  : 'Calculating storage...'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClearCache}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-zinc-900 dark:text-zinc-100 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            Clear cache
          </button>
        </div>

        {/* Install App (PWA) */}
        <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[#F5C451]" />
            </div>
            <div>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Install App (PWA)
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Run JEXRA offline from your home screen or desktop dock
              </p>
            </div>
          </div>
          <PWAInstallButton showStatusFallback />
        </div>

        {/* Debug Panel */}
        <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.07] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Bug className="w-4 h-4 text-[#60A5FA]" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Supabase Sync Debug Panel
              </h3>
            </div>

            <button
              type="button"
              onClick={handleTestSupabaseInsert}
              disabled={testingInsert}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
            >
              {testingInsert && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{testingInsert ? 'Testing...' : 'Test insert'}</span>
            </button>
          </div>

          <div className="rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] p-3.5 space-y-2 text-xs font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Current User ID</span>
              <span className="text-zinc-900 dark:text-zinc-100 break-all">
                {authUserId || user?.id || 'None'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Session Status</span>
              <span className="text-zinc-900 dark:text-zinc-100">{sessionStatus}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Unsynced Local Rows</span>
              <span className="text-zinc-900 dark:text-zinc-100">{unsyncedLocalCount}</span>
            </div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400 shrink-0">Last Save Error</span>
              <span
                className={
                  lastSaveError
                    ? 'text-rose-500 text-right break-all'
                    : 'text-emerald-500 text-right'
                }
              >
                {lastSaveError
                  ? `${lastSaveError.code ? `${lastSaveError.code}: ` : ''}${lastSaveError.message}`
                  : 'None'}
              </span>
            </div>
          </div>

          {testInsertResult && (
            <div
              role="status"
              className={`rounded-xl p-3 flex items-start gap-2 text-xs font-mono ${
                testInsertResult.ok
                  ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400'
              }`}
            >
              {testInsertResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span className="break-all">
                {testInsertResult.code ? `[${testInsertResult.code}] ` : ''}
                {testInsertResult.message}
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
