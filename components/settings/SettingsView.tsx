'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Box,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Film,
  HardDrive,
  KeyRound,
  Loader2,
  LogOut,
  Palette,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Wand2,
  Zap,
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
  clearUnavailableModelsForKey,
  fetchGeminiModels,
  filterAvailableModelsForKey,
  reconcileFallbackOrder,
} from '@/services/gemini';
import {
  fetchUserProfile,
  getSupabaseClient,
  updateUserProfile,
} from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { QualityMode, ThemePreference, VideoFps, VideoResolution } from '@/lib/types';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { Skeleton } from '@/components/Skeleton';
import { APP_VERSION } from '@/lib/logging/errorLogger';
import {
  ConfirmBottomSheet,
  SettingsGroup,
  SettingsRow,
  SmoothAccordion,
  SpringSwitch,
  SubScreenShell,
} from './SettingsPrimitives';

const SettingsModelsScreen = dynamic(
  () => import('./SettingsModelsScreen').then((mod) => mod.SettingsModelsScreen),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-4">
        <Skeleton className="h-11 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-[18px]" />
        <Skeleton className="h-56 w-full rounded-[18px]" />
      </div>
    ),
  }
);

const SettingsDeveloperSection = dynamic(
  () => import('./SettingsDeveloperSection').then((mod) => mod.SettingsDeveloperSection),
  {
    ssr: false,
    loading: () => (
      <div className="p-4 border-t border-[var(--jx-border)] space-y-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-11 w-48 rounded-xl" />
      </div>
    ),
  }
);

const ThreeTestPanel = dynamic(
  () => import('./ThreeTestPanel').then((mod) => mod.ThreeTestPanel),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full rounded-[18px]" />
        <Skeleton className="h-64 w-full rounded-[18px]" />
      </div>
    ),
  }
);

type SubScreenId =
  | 'account'
  | 'api-key'
  | 'models'
  | 'quality'
  | 'video'
  | 'appearance'
  | 'storage'
  | 'three-test'
  | 'diagnostics';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const SUB_SCREEN_META: Record<SubScreenId, { title: string; subtitle?: string }> = {
  account: { title: 'Account & Profile', subtitle: 'Profile details and connected accounts' },
  'api-key': { title: 'Gemini API key', subtitle: 'Encrypted locally with AES-GCM' },
  models: { title: 'Models', subtitle: 'Choose primary and ordered backups' },
  quality: { title: 'Generation quality', subtitle: 'Speed vs AI visual polish' },
  video: { title: 'Video defaults', subtitle: 'Resolution, frame rate, and device mode' },
  appearance: { title: 'Appearance', subtitle: 'Theme on this device' },
  storage: { title: 'Data & Storage', subtitle: 'Local cache, sync, and app install' },
  'three-test': { title: '3D test', subtitle: 'Sandboxed WebGL feasibility and MP4 export' },
  diagnostics: { title: 'Diagnostics', subtitle: 'Image source test' },
};

export function SettingsView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const apiKeyUpdatedAt = useAppStore((s) => s.apiKeyUpdatedAt);
  const models = useAppStore((s) => s.models);
  const modelsLoading = useAppStore((s) => s.modelsLoading);
  const unavailableModels = useAppStore((s) => s.unavailableModels);
  const removedStaleBackupModels = useAppStore((s) => s.removedStaleBackupModels);
  const settings = useAppStore((s) => s.settings);
  const skills = useAppStore((s) => s.skills);
  const isAdminSessionActive = useAppStore((s) => s.isAdminSessionActive);

  const setHasApiKey = useAppStore((s) => s.setHasApiKey);
  const setModels = useAppStore((s) => s.setModels);
  const setModelsLoading = useAppStore((s) => s.setModelsLoading);
  const syncUnavailableModelsForKey = useAppStore((s) => s.syncUnavailableModelsForKey);
  const dismissStaleBackupNotice = useAppStore((s) => s.dismissStaleBackupNotice);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);
  const setProfile = useAppStore((s) => s.setProfile);
  const clearLocalCaches = useAppStore((s) => s.clearLocalCaches);
  const addToast = useAppStore((s) => s.addToast);

  // Telegram-style sub-screen stack + browser/Android back button integration
  const [activeSubScreen, setActiveSubScreen] = useState<SubScreenId | null>(null);
  const [renderedSubScreen, setRenderedSubScreen] = useState<SubScreenId | null>(null);
  const activeSubRef = useRef<SubScreenId | null>(null);
  const pushedHistoryRef = useRef(false);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  const [developerOpen, setDeveloperOpen] = useState(false);

  // Account edit name state
  const [nameInput, setNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  // Confirm sheets
  const [confirmRemoveKeyOpen, setConfirmRemoveKeyOpen] = useState(false);
  const [confirmClearCacheOpen, setConfirmClearCacheOpen] = useState(false);

  // Hidden Diagnostics 5-tap trigger + Image source test state
  const versionTapTimesRef = useRef<number[]>([]);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagCooldownSec, setDiagCooldownSec] = useState(0);
  const [diagResult, setDiagResult] = useState<{
    ok: boolean;
    statusText: string;
    latencyMs: number;
    dimensions: string;
    watermarkStatus: string;
    previewUrl: string | null;
  } | null>(null);
  const diagPreviewUrlRef = useRef<string | null>(null);

  const openSubScreen = useCallback((screen: SubScreenId) => {
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (screen === 'account') {
      const currentName =
        useAppStore.getState().profile?.name ||
        useAppStore.getState().user?.email?.split('@')[0] ||
        'Creator';
      setNameInput(currentName);
    }
    activeSubRef.current = screen;
    setRenderedSubScreen(screen);
    setActiveSubScreen(screen);
    if (typeof window !== 'undefined' && !pushedHistoryRef.current) {
      try {
        window.history.pushState({ jxSettingsSub: screen }, '');
        pushedHistoryRef.current = true;
      } catch {
        // Ignore history restriction
      }
    }
  }, []);

  const closeSubScreenState = useCallback(() => {
    activeSubRef.current = null;
    setActiveSubScreen(null);
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = setTimeout(() => {
      if (activeSubRef.current === null) {
        setRenderedSubScreen(null);
      }
    }, 290);
  }, []);

  const handleSubScreenBack = useCallback(() => {
    if (typeof window !== 'undefined' && pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      window.history.back();
      return;
    }
    closeSubScreenState();
  }, [closeSubScreenState]);

  useEffect(() => {
    const onPopState = () => {
      if (activeSubRef.current !== null) {
        pushedHistoryRef.current = false;
        closeSubScreenState();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, [closeSubScreenState]);

  useEffect(() => {
    loadEncryptedApiKey().then((stored) => {
      if (stored) {
        setApiKeyInput(stored);
        syncUnavailableModelsForKey(stored);
        if (
          typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).get('testKey') === '1'
        ) {
          clearUnavailableModelsForKey(stored);
          syncUnavailableModelsForKey(stored);
          fetchGeminiModels(stored)
            .then(async (fetched) => {
              const store = useAppStore.getState();
              await store.setModels(fetched);
              store.addToast({
                type: 'success',
                title: 'Gemini API key verified',
                message: `Loaded ${fetched.length} models.`,
              });
            })
            .catch((err) => {
              useAppStore.getState().addToast({
                type: 'error',
                title: 'Key verification failed',
                message: err instanceof Error ? err.message : 'Your API key was rejected.',
              });
            });
        }
      }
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
  }, [user?.id, syncUnavailableModelsForKey]);

  const { available: visibleModels, hiddenCount: hiddenUnavailableCount } = useMemo(
    () => filterAvailableModelsForKey(models, unavailableModels),
    [models, unavailableModels]
  );

  const selectedBackupModels = useMemo(
    () => reconcileFallbackOrder(settings.fallbackOrder, visibleModels),
    [visibleModels, settings.fallbackOrder]
  );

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
      clearUnavailableModelsForKey(keyToTest);
      syncUnavailableModelsForKey(keyToTest);
      const fetched = await fetchGeminiModels(keyToTest);
      await saveEncryptedApiKey(keyToTest);
      setHasApiKey(true, new Date().toISOString());
      await setModels(fetched);

      addToast({
        type: 'success',
        title: 'Gemini API key verified',
        message: `Loaded ${fetched.length} models.`,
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

  const handleRefreshModels = useCallback(async () => {
    const key = apiKeyInput.trim() || (await loadEncryptedApiKey()) || '';
    if (!key) {
      addToast({ type: 'warning', title: 'Add a Gemini API key first' });
      return;
    }
    setModelsLoading(true);
    try {
      clearUnavailableModelsForKey(key);
      syncUnavailableModelsForKey(key);
      const fetched = await fetchGeminiModels(key);
      await setModels(fetched);
      addToast({
        type: 'success',
        title: 'Model list refreshed',
        message: `Loaded ${fetched.length} models from your key.`,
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
  }, [apiKeyInput, addToast, setModels, setModelsLoading, syncUnavailableModelsForKey]);

  const handleRemoveKeyConfirmed = async () => {
    setConfirmRemoveKeyOpen(false);
    await clearEncryptedApiKey();
    setApiKeyInput('');
    setHasApiKey(false, null);
    await setModels([]);
    addToast({ type: 'info', title: 'API key removed from this device' });
  };

  const moveFallbackModel = useCallback(
    (index: number, direction: -1 | 1) => {
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= selectedBackupModels.length) return;
      const next = [...selectedBackupModels];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      updateSettings({ fallbackOrder: next });
    },
    [selectedBackupModels, updateSettings]
  );

  const toggleBackupModel = useCallback(
    (modelId: string) => {
      if (selectedBackupModels.includes(modelId)) {
        updateSettings({
          fallbackOrder: selectedBackupModels.filter((id) => id !== modelId),
        });
      } else {
        updateSettings({
          fallbackOrder: [...selectedBackupModels, modelId],
        });
      }
    },
    [selectedBackupModels, updateSettings]
  );

  const removeBackupModel = useCallback(
    (modelId: string) => {
      updateSettings({
        fallbackOrder: selectedBackupModels.filter((id) => id !== modelId),
      });
    },
    [selectedBackupModels, updateSettings]
  );

  const clearBackupModels = useCallback(() => {
    updateSettings({ fallbackOrder: [] });
  }, [updateSettings]);

  const handleSaveDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed || !user?.id) return;
    setSavingName(true);
    try {
      const updated = await updateUserProfile(user.id, { name: trimmed });
      setProfile(updated);
      addToast({ type: 'success', title: 'Display name updated' });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not update name',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSavingName(false);
    }
  };

  const handleAdminLogout = async () => {
    setAdminSessionActive(false);
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut().catch(() => undefined);
      const { data: anonData } = await supabase.auth.signInAnonymously();
      if (anonData?.user) {
        const prof = await fetchUserProfile(anonData.user.id).catch(() => null);
        setAuthSession(anonData.user, prof);
      } else {
        setAuthSession(null, null);
      }
    } else {
      setAuthSession(null, null);
    }
    addToast({ type: 'info', title: 'Exited admin session' });
    router.replace('/');
  };

  const handleClearCacheConfirmed = async () => {
    setConfirmClearCacheOpen(false);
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

  useEffect(() => {
    if (diagCooldownSec <= 0) return;
    const id = setTimeout(() => {
      setDiagCooldownSec((v) => Math.max(0, v - 1));
    }, 1000);
    return () => clearTimeout(id);
  }, [diagCooldownSec]);

  useEffect(() => {
    return () => {
      if (diagPreviewUrlRef.current) {
        URL.revokeObjectURL(diagPreviewUrlRef.current);
        diagPreviewUrlRef.current = null;
      }
    };
  }, []);

  const handleVersionTap = useCallback(() => {
    const now = Date.now();
    const recent = versionTapTimesRef.current.filter((t) => now - t < 4000);
    recent.push(now);
    versionTapTimesRef.current = recent;
    if (recent.length >= 5) {
      versionTapTimesRef.current = [];
      openSubScreen('diagnostics');
    }
  }, [openSubScreen]);

  const handleRunImageSourceTest = useCallback(async () => {
    if (diagRunning || diagCooldownSec > 0) return;
    setDiagRunning(true);
    setDiagCooldownSec(15);

    if (diagPreviewUrlRef.current) {
      URL.revokeObjectURL(diagPreviewUrlRef.current);
      diagPreviewUrlRef.current = null;
    }

    const startMs = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    const testUrl = `https://image.pollinations.ai/prompt/calm%20ocean%20horizon%20sunset?width=512&height=288&nologo=true&seed=${Date.now()}`;

    try {
      const res = await fetch(testUrl, { mode: 'cors', signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const latencyMs = Math.round(performance.now() - startMs);
      const objUrl = URL.createObjectURL(blob);
      diagPreviewUrlRef.current = objUrl;

      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Image decode failed'));
        img.src = objUrl;
      });

      const w = img.naturalWidth || 0;
      const h = img.naturalHeight || 0;
      let watermarkStatus = 'Unchecked';

      try {
        const probeW = Math.min(256, Math.max(32, w || 256));
        const probeH = Math.min(144, Math.max(32, h || 144));
        const c = document.createElement('canvas');
        c.width = probeW;
        c.height = probeH;
        const cctx = c.getContext('2d');
        if (cctx) {
          cctx.drawImage(img, 0, 0, probeW, probeH);
          const yStart = Math.floor(probeH * 0.86);
          const band = cctx.getImageData(
            Math.floor(probeW * 0.65),
            yStart,
            Math.max(1, probeW - Math.floor(probeW * 0.65)),
            Math.max(1, probeH - yStart)
          ).data;
          let highContrastEdgeCount = 0;
          let brightPixelCount = 0;
          const pixels = band.length / 4;
          for (let i = 0; i < band.length; i += 4) {
            const lum = 0.2126 * band[i] + 0.7152 * band[i + 1] + 0.0722 * band[i + 2];
            if (lum > 215) brightPixelCount++;
            if (i >= 4) {
              const prevLum = 0.2126 * band[i - 4] + 0.7152 * band[i - 3] + 0.0722 * band[i - 2];
              if (Math.abs(lum - prevLum) > 55) highContrastEdgeCount++;
            }
          }
          const brightRatio = pixels > 0 ? brightPixelCount / pixels : 0;
          const edgeRatio = pixels > 0 ? highContrastEdgeCount / pixels : 0;
          watermarkStatus =
            edgeRatio > 0.09 && brightRatio > 0.04
              ? 'Possible badge detected in bottom corner'
              : 'Clean (no corner badge detected)';
        }
      } catch {
        watermarkStatus = 'Unchecked (CORS blocked pixel check)';
      }

      setDiagResult({
        ok: w >= 256 && h >= 144,
        statusText: w >= 256 && h >= 144 ? 'Pass (CORS & fetch succeeded)' : 'Unexpected dimensions',
        latencyMs,
        dimensions: `${w} x ${h}`,
        watermarkStatus,
        previewUrl: objUrl,
      });
    } catch (err) {
      const latencyMs = Math.round(performance.now() - startMs);
      setDiagResult({
        ok: false,
        statusText:
          err instanceof DOMException && err.name === 'AbortError'
            ? 'Request timed out'
            : `CORS or network failed (${err instanceof Error ? err.message : 'unavailable'})`,
        latencyMs,
        dimensions: '—',
        watermarkStatus: 'Not tested',
        previewUrl: null,
      });
    } finally {
      clearTimeout(timer);
      setDiagRunning(false);
    }
  }, [diagRunning, diagCooldownSec]);

  const handleOpenSkills = useCallback(() => {
    try {
      window.sessionStorage?.setItem('jexra_profile_tab_v1', 'skills');
    } catch {
      // Ignore storage errors
    }
    router.push('/profile?tab=skills');
  }, [router]);

  const accountName = profile?.name || user?.email?.split('@')[0] || 'Creator';
  const initialLetter = (accountName.trim().charAt(0) || 'C').toUpperCase();
  const avatarUrl = profile?.avatar_url;
  const showAvatarPhoto = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl);
  const displayedUserId = authUserId || user?.id || '';

  const qualityMode: QualityMode =
    settings.quality ?? (settings.reviewWithAi ? 'best' : 'fast');

  const modelsSummaryValue =
    models.length === 0
      ? 'Not loaded'
      : settings.backupEnabled
        ? `${settings.selectedModel || 'Select'} · ${
            selectedBackupModels.length > 0
              ? `+${selectedBackupModels.length} backup${selectedBackupModels.length > 1 ? 's' : ''}`
              : '0 backups'
          }`
        : `${settings.selectedModel || 'Select'} · Off`;

  const videoSummaryValue = `${settings.defaultResolution} · ${settings.defaultFps}fps${
    settings.lowEndMode ? ' · Low-end' : ''
  }`;

  const themeLabel =
    settings.theme === 'light' ? 'Light' : settings.theme === 'system' ? 'System' : 'Dark';

  const storagePercent =
    storageInfo && storageInfo.quotaBytes > 0
      ? Math.min(100, Math.max(1, (storageInfo.usedBytes / storageInfo.quotaBytes) * 100))
      : 0;

  const activeSkillsCount = useMemo(
    () => skills.filter((s) => !s.deleted).length,
    [skills]
  );

  const isSubOpen = activeSubScreen !== null;
  const subMeta = renderedSubScreen ? SUB_SCREEN_META[renderedSubScreen] : null;

  return (
    <div className="relative">
      {/* MAIN SETTINGS GROUPED LIST */}
      <div
        className="space-y-5 pb-10 motion-reduce:transition-none"
        style={{
          transform: isSubOpen ? 'translate3d(-16px, 0, 0)' : 'translate3d(0, 0, 0)',
          opacity: isSubOpen ? 0.45 : 1,
          transition:
            'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease-out',
          willChange: 'transform, opacity',
        }}
      >
        {/* Header */}
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Back"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] active:scale-95 transition-transform duration-100 motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[var(--jx-text)] leading-[1.3]">
              Settings
            </h1>
          </div>
        </header>

        {/* Top Profile Summary Row */}
        <SettingsGroup>
          <SettingsRow
            onClick={() => openSubScreen('account')}
            ariaLabel="Account and profile settings"
            icon={
              <div className="w-8 h-8 rounded-full bg-[var(--jx-accent)] text-[var(--jx-on-accent)] overflow-hidden flex items-center justify-center font-display font-bold text-xs">
                {showAvatarPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarUrl!}
                    alt={accountName}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedAvatarUrl(avatarUrl ?? null)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span>{initialLetter}</span>
                )}
              </div>
            }
            title={accountName}
            subtitle={user?.email || 'Guest workspace · Edit display name'}
          />
        </SettingsGroup>

        {/* AI Group */}
        <SettingsGroup label="AI">
          <SettingsRow
            onClick={() => openSubScreen('api-key')}
            icon={<KeyRound className="w-4 h-4 text-[var(--jx-accent)]" />}
            title="Gemini API key"
            value={hasApiKey ? 'Saved' : 'Not set'}
            badge={
              hasApiKey ? (
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              ) : null
            }
          />
          <SettingsRow
            onClick={() => openSubScreen('models')}
            icon={<Sparkles className="w-4 h-4 text-[#60A5FA]" />}
            title="Models"
            value={modelsSummaryValue}
          />
          <SettingsRow
            onClick={() => openSubScreen('quality')}
            icon={<Wand2 className="w-4 h-4 text-[var(--jx-accent)]" />}
            title="Generation quality"
            value={qualityMode === 'best' ? 'Best' : 'Fast'}
          />
        </SettingsGroup>

        {/* Video & Display Group */}
        <SettingsGroup label="Video & Display">
          <SettingsRow
            onClick={() => openSubScreen('video')}
            icon={<Film className="w-4 h-4 text-[#A78BFA]" />}
            title="Video defaults"
            value={videoSummaryValue}
          />
          <SettingsRow
            onClick={() => openSubScreen('appearance')}
            icon={<Palette className="w-4 h-4 text-[var(--jx-accent)]" />}
            title="Appearance"
            value={themeLabel}
          />
        </SettingsGroup>

        {/* Workspace & Storage Group */}
        <SettingsGroup label="Workspace & Storage">
          <SettingsRow
            onClick={handleOpenSkills}
            icon={<Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />}
            title="Skills"
            value={`${activeSkillsCount} saved`}
          />
          <SettingsRow
            onClick={() => openSubScreen('storage')}
            icon={<HardDrive className="w-4 h-4 text-[var(--jx-text-2)]" />}
            title="Data & Storage"
            value={
              storageInfo
                ? `${formatBytes(storageInfo.usedBytes)}${
                    unsyncedLocalCount > 0 ? ` · ${unsyncedLocalCount} unsynced` : ''
                  }`
                : 'Calculating...'
            }
          />
        </SettingsGroup>

        {/* Admin-only Administration group */}
        {isAdminSessionActive && (
          <SettingsGroup label="Administration">
            <SettingsRow
              onClick={() => router.push('/admin')}
              icon={<Shield className="w-4 h-4 text-[var(--jx-accent)]" />}
              title="Admin Panel"
              subtitle="Logs, user metrics, and model health"
            />
          </SettingsGroup>
        )}

        {/* Advanced section */}
        <section className="space-y-2">
          <h2 className="px-2 text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
            Advanced
          </h2>

          {isAdminSessionActive && (
            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
              <button
                type="button"
                onClick={() => setDeveloperOpen((v) => !v)}
                aria-expanded={developerOpen}
                className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--jx-surface-2)]/60 active:scale-[0.985] transition-transform duration-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
                    <Bug className="w-4 h-4 text-[var(--jx-text-3)]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--jx-text-2)] leading-[1.45]">
                      Developer
                    </p>
                    <p className="text-xs text-[var(--jx-text-3)] leading-[1.4] truncate">
                      Sync, diagnostics, and generation inspector
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      sessionStatus === 'Active session' ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  {developerOpen ? (
                    <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />
                  )}
                </div>
              </button>

              <SmoothAccordion open={developerOpen}>
                <SettingsDeveloperSection
                  displayedUserId={displayedUserId}
                  sessionStatus={sessionStatus}
                  unsyncedLocalCount={unsyncedLocalCount}
                  apiKeyInput={apiKeyInput}
                  onAuthUserIdChange={setAuthUserId}
                  onSessionStatusChange={setSessionStatus}
                />
              </SmoothAccordion>
            </div>
          )}

          <div className="px-2 pt-0.5">
            <button
              type="button"
              onClick={() => openSubScreen('three-test')}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--jx-border)] bg-[var(--jx-surface)]/70 hover:bg-[var(--jx-surface-2)] text-[11px] font-medium text-[var(--jx-text-3)] hover:text-[var(--jx-text-2)] inline-flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Box className="w-3.5 h-3.5" />
              <span>3D test</span>
            </button>
          </div>
        </section>

        {isAdminSessionActive && (
          <div className="pt-2 pb-safe">
            <button
              type="button"
              onClick={() => void handleAdminLogout()}
              className="w-full min-h-[48px] px-4 rounded-[18px] bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/15 active:scale-[0.985] text-rose-500 dark:text-rose-400 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform duration-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <LogOut className="w-4 h-4" />
              <span>Log out of Admin</span>
            </button>
          </div>
        )}

        {/* Credits / Version Footer */}
        <footer className="pt-3 pb-4 text-center space-y-1">
          <p className="text-[11px] text-[var(--jx-text-3)]">
            JEXRA Studio · On-device music &amp; video engine
          </p>
          <button
            type="button"
            onClick={handleVersionTap}
            className="text-[11px] font-mono text-[var(--jx-text-3)] hover:text-[var(--jx-text-2)] px-2 py-1 rounded select-none"
          >
            Version {APP_VERSION}
          </button>
        </footer>
      </div>

      {/* SLIDING SUB-SCREENS */}
      <SubScreenShell
        open={isSubOpen}
        title={subMeta?.title || 'Settings'}
        subtitle={subMeta?.subtitle}
        onBack={handleSubScreenBack}
      >
        {renderedSubScreen === 'account' && (
          <div className="space-y-5">
            {/* Profile card */}
            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-full bg-[var(--jx-accent)] text-[var(--jx-on-accent)] overflow-hidden flex items-center justify-center font-display font-bold text-xl shrink-0">
                  {showAvatarPhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarUrl!}
                      alt={accountName}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedAvatarUrl(avatarUrl ?? null)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{initialLetter}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-display font-semibold text-[var(--jx-text)] leading-[1.4] truncate">
                    {accountName}
                  </p>
                  <p className="text-xs sm:text-sm text-[var(--jx-text-2)] truncate">
                    {user?.email || 'Guest workspace'}
                  </p>
                </div>
              </div>

              <form onSubmit={handleSaveDisplayName} className="space-y-2 pt-3 border-t border-[var(--jx-border)]">
                <label
                  htmlFor="settings-display-name"
                  className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
                >
                  Display name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="settings-display-name"
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    maxLength={80}
                    placeholder="Creator name"
                    className="min-h-[44px] flex-1 min-w-0 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] leading-[1.45] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                  <button
                    type="submit"
                    disabled={savingName || !nameInput.trim() || nameInput.trim() === accountName}
                    className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    {savingName && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Save</span>
                  </button>
                </div>
              </form>

              {displayedUserId && (
                <div className="pt-3 border-t border-[var(--jx-border)] flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--jx-text-2)] shrink-0">User ID</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-[var(--jx-text)] truncate">{displayedUserId}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(displayedUserId);
                        addToast({ type: 'success', title: 'User ID copied' });
                      }}
                      aria-label="Copy user ID"
                      className="min-h-[36px] min-w-[36px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {isAdminSessionActive && (
              <button
                type="button"
                onClick={() => void handleAdminLogout()}
                className="w-full min-h-[48px] px-4 rounded-[18px] bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/15 text-rose-500 dark:text-rose-400 text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>Log out of Admin</span>
              </button>
            )}
          </div>
        )}

        {renderedSubScreen === 'api-key' && (
          <div className="space-y-5">
            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--jx-text)] leading-[1.45]">
                    Your Gemini API Key (BYOK)
                  </p>
                  <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] mt-0.5">
                    Stored encrypted on this device only. All models returned by your key are loaded automatically.
                  </p>
                </div>
                {hasApiKey && (
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Encrypted</span>
                  </span>
                )}
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="gemini-byok-key"
                  className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
                >
                  API Key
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
                    className="w-full min-h-[48px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3.5 pr-12 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0.5 top-1/2 -translate-y-1/2 text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleTestKeyAndLoadModels}
                  disabled={testingKey}
                  className="min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 active:scale-[0.98] transition-transform duration-100 disabled:opacity-60"
                >
                  {testingKey ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>{testingKey ? 'Verifying Key...' : 'Test Key & Load Models'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveKey}
                  disabled={savingKey}
                  className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:opacity-90 active:scale-[0.98] text-[var(--jx-text)] text-sm font-medium inline-flex items-center justify-center gap-2 transition-transform duration-100 disabled:opacity-60"
                >
                  <span>{savingKey ? 'Saving...' : 'Save key only'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--jx-border)]">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--jx-text-2)]">
                  {models.length > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono text-[var(--jx-text)]">
                      {models.length} models loaded
                    </span>
                  )}
                  {apiKeyUpdatedAt && (
                    <span>Updated {new Date(apiKeyUpdatedAt).toLocaleDateString()}</span>
                  )}
                </div>

                {hasApiKey && (
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveKeyOpen(true)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Remove key</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {renderedSubScreen === 'models' && (
          <SettingsModelsScreen
            models={visibleModels}
            modelsLoading={modelsLoading}
            selectedModel={settings.selectedModel}
            backupEnabled={settings.backupEnabled}
            retryCount={settings.retryCount}
            selectedBackupModels={selectedBackupModels}
            removedStaleBackupModels={removedStaleBackupModels}
            hiddenUnavailableCount={hiddenUnavailableCount}
            onDismissStaleNotice={dismissStaleBackupNotice}
            onRefreshModels={() => void handleRefreshModels()}
            onSelectPrimary={(modelId) => updateSettings({ selectedModel: modelId })}
            onToggleBackupEnabled={(enabled) => updateSettings({ backupEnabled: enabled })}
            onChangeRetryCount={(next) => updateSettings({ retryCount: next })}
            onToggleBackupModel={toggleBackupModel}
            onMoveBackupModel={moveFallbackModel}
            onRemoveBackupModel={removeBackupModel}
            onClearBackups={clearBackupModels}
            onOpenApiKeyScreen={() => openSubScreen('api-key')}
          />
        )}

        {renderedSubScreen === 'quality' && (
          <div className="space-y-4">
            <div
              role="radiogroup"
              aria-label="Generation quality"
              className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)]"
            >
              {([
                {
                  id: 'fast',
                  title: 'Fast',
                  desc: 'Generates and validates code directly with zero extra AI visual polish pass.',
                  icon: Zap,
                },
                {
                  id: 'best',
                  title: 'Best',
                  desc: 'Runs an additional AI visual polish check on rendered scenes for higher quality.',
                  icon: Sparkles,
                },
              ] as const).map((opt) => {
                const active = qualityMode === opt.id;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => updateSettings({ quality: opt.id })}
                    className={`w-full min-h-[68px] px-4 py-3.5 text-left flex items-center justify-between gap-3 active:scale-[0.985] transition-transform duration-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
                      active ? 'bg-[var(--jx-accent)]/10' : 'hover:bg-[var(--jx-surface-2)]/65'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="w-4 h-4 text-[var(--jx-accent)]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[var(--jx-text)] leading-[1.45]">
                          {opt.title}
                        </p>
                        <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] mt-0.5">
                          {opt.desc}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        active
                          ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]'
                          : 'border-[var(--jx-text-3)]'
                      }`}
                    >
                      {active && <span className="w-2 h-2 rounded-full bg-[var(--jx-on-accent)]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {renderedSubScreen === 'video' && (
          <div className="space-y-5">
            <SettingsGroup label="Resolution">
              <div role="listitem" className="p-4">
                <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Default resolution">
                  {(['480p', '720p', '1080p'] as VideoResolution[]).map((res) => {
                    const active = settings.defaultResolution === res;
                    return (
                      <button
                        key={res}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => updateSettings({ defaultResolution: res })}
                        className={`min-h-[46px] px-3 rounded-xl text-xs sm:text-sm font-mono font-semibold border active:scale-[0.98] transition-transform duration-100 ${
                          active
                            ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                        }`}
                      >
                        {res}
                      </button>
                    );
                  })}
                </div>
              </div>
            </SettingsGroup>

            <SettingsGroup label="Frame Rate (FPS)">
              <div role="listitem" className="p-4">
                <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Default frame rate">
                  {([24, 30] as VideoFps[]).map((fps) => {
                    const active = settings.defaultFps === fps;
                    return (
                      <button
                        key={fps}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => updateSettings({ defaultFps: fps })}
                        className={`min-h-[46px] px-3 rounded-xl text-xs sm:text-sm font-mono font-semibold border active:scale-[0.98] transition-transform duration-100 ${
                          active
                            ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                        }`}
                      >
                        {fps} fps
                      </button>
                    );
                  })}
                </div>
              </div>
            </SettingsGroup>

            <SettingsGroup label="Performance">
              <div role="listitem" className="px-4 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.45]">
                      Low-End Device Mode
                    </p>
                    {settings.lowEndAutoDetected && (
                      <span className="px-2 py-0.5 rounded-md bg-[var(--jx-accent)]/15 text-[10px] font-semibold text-[var(--jx-accent)]">
                        Auto-detected
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] mt-0.5">
                    Caps MP4 export to 720p / 24fps and reduces blur &amp; heavy motion
                  </p>
                </div>
                <SpringSwitch
                  checked={settings.lowEndMode}
                  onChange={(next) => updateSettings({ lowEndMode: next })}
                  ariaLabel="Low-End Device Mode"
                />
              </div>
            </SettingsGroup>
          </div>
        )}

        {renderedSubScreen === 'appearance' && (
          <div className="space-y-4">
            <div
              role="radiogroup"
              aria-label="Theme preference"
              className="grid grid-cols-3 gap-3"
            >
              {([
                { id: 'dark', label: 'Dark', circleClass: 'bg-[#09090b] border-white/20' },
                { id: 'light', label: 'Light', circleClass: 'bg-[#f6f7f9] border-zinc-300' },
                {
                  id: 'system',
                  label: 'System',
                  circleClass:
                    'bg-gradient-to-r from-[#09090b] via-[#09090b] to-[#f6f7f9] border-zinc-400/50',
                },
              ] as { id: ThemePreference; label: string; circleClass: string }[]).map((opt) => {
                const active = settings.theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => updateSettings({ theme: opt.id })}
                    className={`min-h-[96px] rounded-[18px] p-3 border flex flex-col items-center justify-center gap-2.5 relative active:scale-[0.97] transition-transform duration-100 ${
                      active
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/10'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
                    }`}
                  >
                    {active && (
                      <span className="absolute top-2.5 right-2.5 w-4 h-4 rounded-full jexra-gradient flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    )}
                    <span className={`w-8 h-8 rounded-full border ${opt.circleClass}`} />
                    <span
                      className={`text-xs font-semibold ${
                        active ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text)]'
                      }`}
                    >
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {renderedSubScreen === 'storage' && (
          <div className="space-y-5">
            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[var(--jx-text-2)]">
                  <span>IndexedDB Usage</span>
                  <span>
                    {storageInfo
                      ? `${formatBytes(storageInfo.usedBytes)}${
                          storageInfo.quotaBytes ? ` / ${formatBytes(storageInfo.quotaBytes)}` : ''
                        }`
                      : '—'}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--jx-accent)] transition-all duration-300"
                    style={{ width: `${storagePercent}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--jx-border)]">
                <div className="flex items-center gap-2 text-xs text-[var(--jx-text-2)]">
                  <span>Unsynced projects:</span>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] font-mono text-[var(--jx-text)]">
                    {unsyncedLocalCount}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setConfirmClearCacheOpen(true)}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] active:scale-[0.98] transition-transform duration-100"
                >
                  Clear cache
                </button>
              </div>
            </div>

            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5 text-[var(--jx-accent)]" />
                </div>
                <div>
                  <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.4]">
                    Install App (PWA)
                  </p>
                  <p className="text-xs text-[var(--jx-text-2)] leading-[1.4]">
                    Run JEXRA offline from your home screen
                  </p>
                </div>
              </div>
              <PWAInstallButton showStatusFallback />
            </div>
          </div>
        )}

        {renderedSubScreen === 'three-test' && <ThreeTestPanel />}

        {renderedSubScreen === 'diagnostics' && (
          <div className="space-y-4">
            <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Image source test
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                  Runs a single external image fetch check (15s cooldown) and inspects CORS availability, latency, dimensions, and lower-corner pixels. Not used during video creation.
                </p>
              </div>

              <button
                type="button"
                disabled={diagRunning || diagCooldownSec > 0}
                onClick={() => void handleRunImageSourceTest()}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {diagRunning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {diagRunning
                    ? 'Running test...'
                    : diagCooldownSec > 0
                      ? `Wait ${diagCooldownSec}s`
                      : 'Run Image source test'}
                </span>
              </button>

              {diagResult && (
                <div className="pt-3 border-t border-[var(--jx-border)] space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--jx-text-2)]">Result</span>
                    <span
                      className={
                        diagResult.ok
                          ? 'font-semibold text-emerald-500'
                          : 'font-semibold text-rose-400'
                      }
                    >
                      {diagResult.statusText}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--jx-text-2)]">Latency</span>
                    <span className="font-mono text-[var(--jx-text)]">{diagResult.latencyMs} ms</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--jx-text-2)]">Dimensions</span>
                    <span className="font-mono text-[var(--jx-text)]">{diagResult.dimensions}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--jx-text-2)]">Watermark check</span>
                    <span className="text-[var(--jx-text)]">{diagResult.watermarkStatus}</span>
                  </div>
                  {diagResult.previewUrl && (
                    <div className="rounded-xl overflow-hidden border border-[var(--jx-border)] bg-black">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={diagResult.previewUrl}
                        alt="Diagnostic sample"
                        className="w-full h-32 object-cover"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </SubScreenShell>

      {/* Smooth Draggable Confirm Bottom Sheets */}
      <ConfirmBottomSheet
        open={confirmRemoveKeyOpen}
        title="Remove Gemini API key?"
        description="Your encrypted API key will be deleted from this device. You can add it again anytime."
        confirmLabel="Remove key"
        onConfirm={() => void handleRemoveKeyConfirmed()}
        onCancel={() => setConfirmRemoveKeyOpen(false)}
      />

      <ConfirmBottomSheet
        open={confirmClearCacheOpen}
        title="Clear local cache?"
        description="Cached models, thumbnails, and local exports will be removed. Your encrypted Gemini API key will be kept."
        confirmLabel="Clear cache"
        destructive={false}
        onConfirm={() => void handleClearCacheConfirmed()}
        onCancel={() => setConfirmClearCacheOpen(false)}
      />
    </div>
  );
}
