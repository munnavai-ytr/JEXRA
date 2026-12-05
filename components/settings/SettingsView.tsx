'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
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
  Minus,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  UserPlus,
  X,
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
  reconcileFallbackOrder,
} from '@/services/gemini';
import {
  getSupabaseClient,
  testSupabaseProjectRoundTrip,
} from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { ThemePreference, VideoFps, VideoResolution } from '@/lib/types';
import type { DiagnosticExportResult } from '@/services/mp4Exporter';
import type { EngineSelfTestReport } from '@/lib/engine/selfTest';
import type { VisualMetricsReport } from '@/lib/engine/benchmark';
import {
  BENCHMARK_BASELINE_STORAGE_KEY,
  BENCHMARK_PAUSE_MS,
  BENCHMARK_TOPICS,
  formatBenchmarkResultsText,
  LiveBenchmarkRow,
  LiveBenchmarkRunSummary,
  runLiveBenchmarkTopic,
  summarizeBenchmarkRows,
} from '@/lib/engine/benchmarkTopics';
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
  const lastExportError = useAppStore((s) => s.lastExportError);
  const lastGenerationReport = useAppStore((s) => s.lastGenerationReport);
  const draft = useAppStore((s) => s.draft);

  const setHasApiKey = useAppStore((s) => s.setHasApiKey);
  const setModels = useAppStore((s) => s.setModels);
  const setModelsLoading = useAppStore((s) => s.setModelsLoading);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const setLastExportError = useAppStore((s) => s.setLastExportError);
  const setLastGenerationReport = useAppStore((s) => s.setLastGenerationReport);
  const setDraft = useAppStore((s) => s.setDraft);
  const clearLocalCaches = useAppStore((s) => s.clearLocalCaches);
  const addToast = useAppStore((s) => s.addToast);

  const diagAbortRef = useRef<AbortController | null>(null);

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
  const [testingExport, setTestingExport] = useState(false);
  const [exportDiagStatus, setExportDiagStatus] = useState('');
  const [diagResult, setDiagResult] = useState<DiagnosticExportResult | null>(null);
  const [runningSelfTest, setRunningSelfTest] = useState(false);
  const [selfTestResult, setSelfTestResult] = useState<EngineSelfTestReport | null>(null);
  const [openingSample, setOpeningSample] = useState(false);
  const [runningVisualMetrics, setRunningVisualMetrics] = useState(false);
  const [visualMetrics, setVisualMetrics] = useState<VisualMetricsReport | null>(null);
  const benchmarkAbortRef = useRef<AbortController | null>(null);
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);
  const [benchmarkRows, setBenchmarkRows] = useState<LiveBenchmarkRow[]>([]);
  const [benchmarkSummary, setBenchmarkSummary] = useState<LiveBenchmarkRunSummary | null>(null);
  const [benchmarkBaseline, setBenchmarkBaseline] = useState<LiveBenchmarkRunSummary | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(BENCHMARK_BASELINE_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as LiveBenchmarkRunSummary) : null;
    } catch {
      return null;
    }
  });

  // UI-only collapsible states (collapsed by default)
  const [dataOpen, setDataOpen] = useState(false);
  const [developerOpen, setDeveloperOpen] = useState(false);

  useEffect(() => {
    loadEncryptedApiKey().then((stored) => {
      if (stored) {
        setApiKeyInput(stored);
        if (
          typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).get('testKey') === '1'
        ) {
          fetchGeminiModels(stored)
            .then(async (fetched) => {
              const store = useAppStore.getState();
              await store.setModels(fetched);
              store.addToast({
                type: 'success',
                title: 'Gemini API key verified',
                message: `Loaded ${filterModelsByKeyType(fetched, store.settings.keyType).length} models.`,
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

    return () => {
      diagAbortRef.current?.abort();
    };
  }, [user?.id]);

  const eligibleModels = useMemo(
    () => filterModelsByKeyType(models, settings.keyType),
    [models, settings.keyType]
  );

  const selectedBackupModels = useMemo(
    () => reconcileFallbackOrder(settings.fallbackOrder, eligibleModels),
    [eligibleModels, settings.fallbackOrder]
  );

  const availableBackupModels = useMemo(() => {
    const picked = new Set(selectedBackupModels);
    return eligibleModels.filter(
      (m) => !picked.has(m.id) && m.id !== settings.selectedModel
    );
  }, [eligibleModels, selectedBackupModels, settings.selectedModel]);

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
    if (targetIdx < 0 || targetIdx >= selectedBackupModels.length) return;
    const next = [...selectedBackupModels];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    updateSettings({ fallbackOrder: next });
  };

  const addBackupModel = (modelId: string) => {
    if (selectedBackupModels.includes(modelId)) return;
    updateSettings({ fallbackOrder: [...selectedBackupModels, modelId] });
  };

  const removeBackupModel = (modelId: string) => {
    updateSettings({
      fallbackOrder: selectedBackupModels.filter((id) => id !== modelId),
    });
  };

  const clearBackupModels = () => {
    updateSettings({ fallbackOrder: [] });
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

  const handleTestExport3s = async () => {
    diagAbortRef.current?.abort();
    const controller = new AbortController();
    diagAbortRef.current = controller;

    setTestingExport(true);
    setDiagResult(null);
    setExportDiagStatus('Starting 3s diagnostic export...');

    try {
      const { runDiagnosticExport } = await import('@/services/mp4Exporter');
      const res = await runDiagnosticExport({
        sceneDoc: draft.generatedScene,
        videoCode: draft.generatedVideoCode,
        resolution: settings.defaultResolution,
        fps: settings.defaultFps,
        lowEndMode: settings.lowEndMode,
        signal: controller.signal,
        onProgress: (p) => {
          if (!controller.signal.aborted) {
            setExportDiagStatus(`${p.attemptLabel} (${p.percent}%)`);
          }
        },
        onError: (errInfo) => {
          setLastExportError(errInfo);
        },
      });
      if (controller.signal.aborted) return;
      setDiagResult(res);
      addToast({
        type: res.success ? 'success' : 'error',
        title: res.success ? '3s test export passed' : '3s test export failed',
        message: res.success
          ? `Completed in ${(res.timeTakenMs / 1000).toFixed(2)}s (${res.engine})`
          : `${res.failingPhase ?? 'unknown'}: ${res.errorMessage ?? 'Export error'}`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        addToast({ type: 'info', title: 'Diagnostic export cancelled' });
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      addToast({ type: 'error', title: 'Diagnostic export error', message: msg });
    } finally {
      setTestingExport(false);
      setExportDiagStatus('');
    }
  };

  const handleRunEngineSelfTest = async () => {
    setRunningSelfTest(true);
    try {
      const { runEngineSelfTest } = await import('@/lib/engine/selfTest');
      const report = await runEngineSelfTest();
      setSelfTestResult(report);
      addToast({
        type: report.allPassed ? 'success' : 'error',
        title: report.allPassed ? 'Engine self-test passed (4/4 aspects)' : 'Engine self-test found issues',
        message: `Completed in ${report.totalTimeMs}ms`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Engine self-test error',
        message: err instanceof Error ? err.message : 'Unexpected failure',
      });
    } finally {
      setRunningSelfTest(false);
    }
  };

  const handleOpenSampleVideo = async () => {
    setOpeningSample(true);
    try {
      const [{ SAMPLE_YOUTUBE_BLUEPRINT }, { compileAndPolishBlueprint }, { ReportAccumulator }] =
        await Promise.all([
          import('@/lib/engine/sampleBlueprint'),
          import('@/services/engine'),
          import('@/services/engine/reliableGemini'),
        ]);
      const reportAcc = new ReportAccumulator();
      reportAcc.modelUsed = 'sample-blueprint';
      const compiled = await compileAndPolishBlueprint({
        blueprint: SAMPLE_YOUTUBE_BLUEPRINT,
        aspect: draft.aspect || '9:16',
        resolution: settings.defaultResolution,
        targetSeconds: 45,
        report: reportAcc,
      });
      for (const s of compiled.sceneDoc.scenes) {
        const k = s.kind || 'statement';
        reportAcc.shotsPerKind[k] = (reportAcc.shotsPerKind[k] ?? 0) + 1;
      }
      setLastGenerationReport(reportAcc.toReport());
      setDraft({
        title: compiled.sceneDoc.meta.title,
        generatedScene: compiled.sceneDoc,
        generatedModelUsed: 'sample-blueprint',
      });
      addToast({
        type: 'success',
        title: 'Sample video compiled',
        message: `${compiled.sceneDoc.scenes.length} shots ready in Preview (0 tokens used).`,
      });
      router.push('/new');
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Failed to open sample video',
        message: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setOpeningSample(false);
    }
  };

  const handleRunVisualMetrics = async () => {
    setRunningVisualMetrics(true);
    try {
      const { computeVisualMetrics } = await import('@/lib/engine/benchmark');
      const report = await computeVisualMetrics();
      setVisualMetrics(report);
      addToast({
        type: 'success',
        title: 'Visual metrics computed',
        message: `Avg ink ${(report.after.inkCoverage * 100).toFixed(1)}% · ${report.timeMs}ms`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Visual metrics failed',
        message: err instanceof Error ? err.message : 'Unexpected failure',
      });
    } finally {
      setRunningVisualMetrics(false);
    }
  };

  const handleRunLiveBenchmark = async () => {
    const key = apiKeyInput.trim() || (await loadEncryptedApiKey()) || '';
    if (!key) {
      addToast({
        type: 'warning',
        title: 'Gemini API key required',
        message: 'Save a valid Gemini API key before running the live 10-topic benchmark.',
      });
      return;
    }
    benchmarkAbortRef.current?.abort();
    const controller = new AbortController();
    benchmarkAbortRef.current = controller;

    const qualityMode = settings.quality ?? (settings.reviewWithAi ? 'best' : 'fast');
    const chosenModel = settings.selectedModel || 'gemini-2.5-flash';

    setRunningBenchmark(true);
    setBenchmarkRows([]);
    setBenchmarkSummary(null);

    const collected: LiveBenchmarkRow[] = [];
    try {
      for (let i = 0; i < BENCHMARK_TOPICS.length; i++) {
        if (controller.signal.aborted) break;
        if (i > 0) {
          setBenchmarkProgress({
            current: i + 1,
            total: BENCHMARK_TOPICS.length,
            label: `Pausing ${Math.round(BENCHMARK_PAUSE_MS / 1000)}s before ${BENCHMARK_TOPICS[i].label}...`,
          });
          await new Promise<void>((resolve, reject) => {
            if (controller.signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const t = setTimeout(resolve, BENCHMARK_PAUSE_MS);
            controller.signal.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                reject(new DOMException('Aborted', 'AbortError'));
              },
              { once: true }
            );
          });
        }
        const topic = BENCHMARK_TOPICS[i];
        setBenchmarkProgress({
          current: i + 1,
          total: BENCHMARK_TOPICS.length,
          label: topic.label,
        });
        const row = await runLiveBenchmarkTopic({
          topic,
          resolution: settings.defaultResolution,
          model: chosenModel,
          signal: controller.signal,
        });
        collected.push(row);
        setBenchmarkRows([...collected]);
      }

      if (collected.length > 0) {
        const summary = summarizeBenchmarkRows(collected, qualityMode, chosenModel);
        setBenchmarkSummary(summary);
        if (!benchmarkBaseline) {
          try {
            window.localStorage.setItem(BENCHMARK_BASELINE_STORAGE_KEY, JSON.stringify(summary));
            setBenchmarkBaseline(summary);
          } catch {
            // ignore storage quota
          }
        }
        addToast({
          type: summary.passedCount === summary.completedCount ? 'success' : 'warning',
          title: `Benchmark finished (${summary.passedCount}/${summary.completedCount} passed)`,
          message: `${summary.totalTokens} tokens · avg ${summary.avgTimeSec}s/video`,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (collected.length > 0) {
          setBenchmarkSummary(summarizeBenchmarkRows(collected, qualityMode, chosenModel));
        }
        addToast({
          type: 'info',
          title: 'Benchmark cancelled',
          message: `Completed ${collected.length} of ${BENCHMARK_TOPICS.length} topics.`,
        });
      } else {
        addToast({
          type: 'error',
          title: 'Benchmark failed',
          message: err instanceof Error ? err.message : 'Unexpected failure',
        });
      }
    } finally {
      setRunningBenchmark(false);
      setBenchmarkProgress(null);
      if (benchmarkAbortRef.current === controller) {
        benchmarkAbortRef.current = null;
      }
    }
  };

  const handleSaveBenchmarkBaseline = () => {
    if (!benchmarkSummary) return;
    try {
      window.localStorage.setItem(BENCHMARK_BASELINE_STORAGE_KEY, JSON.stringify(benchmarkSummary));
      setBenchmarkBaseline(benchmarkSummary);
      addToast({ type: 'success', title: 'Benchmark baseline saved' });
    } catch {
      addToast({ type: 'error', title: 'Could not save baseline' });
    }
  };

  const handleCopyBenchmarkResults = async () => {
    if (!benchmarkSummary) return;
    try {
      await navigator.clipboard.writeText(formatBenchmarkResultsText(benchmarkSummary));
      addToast({ type: 'success', title: 'Benchmark results copied' });
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const storagePercent =
    storageInfo && storageInfo.quotaBytes > 0
      ? Math.min(100, Math.max(1, (storageInfo.usedBytes / storageInfo.quotaBytes) * 100))
      : 0;

  const accountName = profile?.name || user?.email?.split('@')[0] || 'Creator';
  const accountInitials = accountName.slice(0, 2).toUpperCase();
  const displayedUserId = authUserId || user?.id || '';

  return (
    <div className="space-y-5 sm:space-y-6 pb-10">
      {/* [A] PAGE HEADER */}
      <header className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Back"
          className="min-h-[44px] min-w-[44px] rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06] transition-all duration-150 shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Settings
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 truncate">
            {user?.email || 'Manage your Gemini key, models, and device defaults'}
          </p>
        </div>
      </header>

      {/* 1. API KEY CARD */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F5C451]/10 border border-[#F5C451]/25 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-[#F5C451]" />
            </div>
            <div>
              <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
                API Key (BYOK)
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Encrypted locally via Web Crypto AES-GCM. Never uploaded.
              </p>
            </div>
          </div>

          {hasApiKey && (
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Encrypted</span>
            </span>
          )}
        </div>

        <div className="space-y-3">
          <label
            htmlFor="gemini-byok-key"
            className="block text-[10px] font-semibold tracking-widest uppercase text-zinc-500"
          >
            Gemini API Key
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
              className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] pl-3.5 pr-12 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 transition-all duration-150"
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleTestKeyAndLoadModels}
              disabled={testingKey}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-zinc-950 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60 transition-all duration-150"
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
              className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-900 dark:text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-all duration-150 disabled:opacity-60"
            >
              <span>{savingKey ? 'Saving...' : 'Save'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
              {eligibleModels.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-white/[0.05] border border-zinc-200 dark:border-white/[0.08] font-mono text-zinc-700 dark:text-zinc-300">
                  {eligibleModels.length} models loaded
                </span>
              )}
              {apiKeyUpdatedAt && (
                <span>Updated {new Date(apiKeyUpdatedAt).toLocaleDateString()}</span>
              )}
            </div>

            {hasApiKey && (
              <button
                type="button"
                onClick={handleRemoveKey}
                className="min-h-[44px] px-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-medium inline-flex items-center gap-1.5 transition-all duration-150"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove key</span>
              </button>
            )}
          </div>
        </div>

        {/* Key Tier Pill Cards (FREE / PAID) */}
        <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
              Key Tier Filter
            </span>
            <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
              {settings.keyType === 'free' ? 'Free quota friendly' : 'All Gemini models'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {([
              { id: 'free', title: 'Free Tier', desc: 'Flash & Lite models' },
              { id: 'paid', title: 'Paid Tier', desc: 'All Pro & Flash models' },
            ] as const).map((tier) => {
              const active = settings.keyType === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => updateSettings({ keyType: tier.id })}
                  className={`min-h-[60px] rounded-xl p-3 text-left border transition-all duration-150 ${
                    active
                      ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                      : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] hover:border-zinc-300 dark:hover:border-white/[0.16]'
                  }`}
                >
                  <p className={`text-xs sm:text-sm font-semibold ${active ? 'jexra-gradient-text' : 'text-zinc-800 dark:text-zinc-200'}`}>
                    {tier.title}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {tier.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2. MODELS & FALLBACK CARD */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#60A5FA]/10 border border-[#60A5FA]/25 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-[#60A5FA]" />
            </div>
            <div>
              <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
                Models ({eligibleModels.length})
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Live ListModels catalogue &amp; backup chain
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefreshModels}
            disabled={modelsLoading}
            className="min-h-[44px] px-3.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-2 whitespace-nowrap transition-all duration-150 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${modelsLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Scrollable Model Catalogue */}
        {eligibleModels.length === 0 ? (
          <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-4 text-xs text-zinc-500 dark:text-zinc-400">
            No models loaded yet. Enter your Gemini API key above and tap Test Key &amp; Load Models.
          </div>
        ) : (
          <div className="max-h-52 overflow-y-auto rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] divide-y divide-zinc-200/70 dark:divide-white/[0.06]">
            {eligibleModels.map((model) => {
              const isFreeFriendly = FREE_TIER_MODEL_KEYWORDS.some((kw) =>
                model.id.toLowerCase().includes(kw)
              );
              return (
                <div
                  key={model.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-mono font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {model.id}
                      </p>
                      {isFreeFriendly && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-[9px] font-mono uppercase text-emerald-500 shrink-0">
                          Free
                        </span>
                      )}
                    </div>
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
              );
            })}
          </div>
        )}

        {/* Backup Model Switch */}
        <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.08] flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Backup Model Fallback
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Retry on errors, then switch only through backup models you select below
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.backupEnabled}
            onClick={() => updateSettings({ backupEnabled: !settings.backupEnabled })}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold transition-all duration-150 shrink-0 ${
              settings.backupEnabled
                ? 'jexra-gradient text-zinc-950'
                : 'bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400'
            }`}
          >
            {settings.backupEnabled ? 'On' : 'Off'}
          </button>
        </div>

        {/* Retry Count Stepper + User-Selected Backup Models (shown when backupEnabled) */}
        {settings.backupEnabled && (
          <div className="space-y-4 pt-3 border-t border-zinc-200 dark:border-white/[0.08]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Retries before fallback
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Exponential backoff attempts (1–3)
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Decrease retries"
                  disabled={settings.retryCount <= 1}
                  onClick={() =>
                    updateSettings({
                      retryCount: Math.max(1, settings.retryCount - 1) as 1 | 2 | 3,
                    })
                  }
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center text-zinc-700 dark:text-zinc-200 disabled:opacity-35"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="min-w-[44px] min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center text-sm font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                  {settings.retryCount}
                </span>
                <button
                  type="button"
                  aria-label="Increase retries"
                  disabled={settings.retryCount >= 3}
                  onClick={() =>
                    updateSettings({
                      retryCount: Math.min(3, settings.retryCount + 1) as 1 | 2 | 3,
                    })
                  }
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center text-zinc-700 dark:text-zinc-200 disabled:opacity-35"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="block text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
                  Selected Backup Models (used in this order)
                </span>
                {selectedBackupModels.length > 0 && (
                  <button
                    type="button"
                    onClick={clearBackupModels}
                    className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 px-2 py-1 rounded-lg"
                  >
                    Clear
                  </button>
                )}
              </div>

              {selectedBackupModels.length === 0 ? (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    No backup models selected. If the primary model fails, JEXRA will not switch automatically and will show an error. Add backup models below if you want automatic switching.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {selectedBackupModels.map((modelId, idx) => (
                    <div
                      key={modelId}
                      className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] px-3 py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs font-mono tabular-nums text-zinc-400 w-5 shrink-0">
                          {idx + 1}.
                        </span>
                        <span className="text-xs font-mono text-zinc-900 dark:text-zinc-100 truncate">
                          {modelId}
                        </span>
                        {modelId === settings.selectedModel && (
                          <span className="text-[10px] font-medium text-zinc-400 shrink-0">
                            (primary)
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveFallbackModel(idx, -1)}
                          aria-label={`Move ${modelId} up`}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === selectedBackupModels.length - 1}
                          onClick={() => moveFallbackModel(idx, 1)}
                          aria-label={`Move ${modelId} down`}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBackupModel(modelId)}
                          aria-label={`Remove ${modelId} from backups`}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-red-500 dark:hover:text-red-400"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {eligibleModels.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Verify your Gemini key above to load models you can add as backups.
              </p>
            ) : (
              availableBackupModels.length > 0 && (
                <div className="space-y-2">
                  <span className="block text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
                    Add Backup Model
                  </span>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {availableBackupModels.map((model) => (
                      <div
                        key={model.id}
                        className="rounded-xl bg-zinc-50/70 dark:bg-[#1a1b23]/70 border border-zinc-200 dark:border-white/[0.08] px-3 py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {model.displayName}
                          </p>
                          <p className="text-[11px] font-mono text-zinc-500 truncate">
                            {model.id}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addBackupModel(model.id)}
                          aria-label={`Add ${model.id} as backup`}
                          className="min-h-[44px] px-3 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-white/[0.12] shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </section>

      {/* 3. VIDEO DEFAULTS CARD */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#A78BFA]/10 border border-[#A78BFA]/25 flex items-center justify-center shrink-0">
            <Film className="w-5 h-5 text-[#A78BFA]" />
          </div>
          <div>
            <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
              Video Defaults
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Export resolution, frame rate, and device profile
            </p>
          </div>
        </div>

        {/* Resolution */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Default Resolution
          </span>
          <div className="grid grid-cols-3 gap-2">
            {(['480p', '720p', '1080p'] as VideoResolution[]).map((res) => {
              const active = settings.defaultResolution === res;
              return (
                <button
                  key={res}
                  type="button"
                  onClick={() => updateSettings({ defaultResolution: res })}
                  className={`min-h-[44px] px-4 rounded-xl text-xs font-mono font-medium border transition-all duration-150 ${
                    active
                      ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                      : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <span className={active ? 'jexra-gradient-text font-semibold' : ''}>{res}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* FPS */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-zinc-200 dark:border-white/[0.08]">
          <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Frame Rate (FPS)
          </span>
          <div className="grid grid-cols-2 gap-2">
            {([24, 30] as VideoFps[]).map((fps) => {
              const active = settings.defaultFps === fps;
              return (
                <button
                  key={fps}
                  type="button"
                  onClick={() => updateSettings({ defaultFps: fps })}
                  className={`min-h-[44px] px-4 rounded-xl text-xs font-mono font-medium border transition-all duration-150 ${
                    active
                      ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                      : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <span className={active ? 'jexra-gradient-text font-semibold' : ''}>
                    {fps} fps
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Low-End Mode */}
        <div className="flex items-center justify-between gap-4 pt-3 border-t border-zinc-200 dark:border-white/[0.08]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                Low-End Device Mode
              </p>
              {settings.lowEndAutoDetected && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-[10px] font-medium text-amber-500">
                  Auto-detected
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Caps MP4 export to 720p / 24fps and reduces blur &amp; heavy motion
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.lowEndMode}
            onClick={() => updateSettings({ lowEndMode: !settings.lowEndMode })}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold transition-all duration-150 shrink-0 ${
              settings.lowEndMode
                ? 'jexra-gradient text-zinc-950'
                : 'bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400'
            }`}
          >
            {settings.lowEndMode ? 'On' : 'Off'}
          </button>
        </div>
      </section>

      {/* 4. APPEARANCE CARD */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
            <Palette className="w-5 h-5 text-[#F5C451]" />
          </div>
          <div>
            <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
              Appearance
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Choose how JEXRA Studio looks on this device
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {([
            { id: 'dark', label: 'Dark', circleClass: 'bg-[#09090b] border-white/20' },
            { id: 'light', label: 'Light', circleClass: 'bg-[#f6f7f9] border-zinc-300' },
            {
              id: 'system',
              label: 'System',
              circleClass: 'bg-gradient-to-r from-[#09090b] via-[#09090b] to-[#f6f7f9] border-zinc-400/50',
            },
          ] as { id: ThemePreference; label: string; circleClass: string }[]).map((opt) => {
            const active = settings.theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateSettings({ theme: opt.id })}
                className={`min-h-[88px] rounded-2xl p-3 border flex flex-col items-center justify-center gap-2 relative transition-all duration-150 ${
                  active
                    ? 'border-[#F5C451]/60 bg-[#F5C451]/10'
                    : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] hover:border-zinc-300 dark:hover:border-white/[0.16]'
                }`}
              >
                {active && (
                  <span className="absolute top-2 right-2 w-4 h-4 rounded-full jexra-gradient text-zinc-950 flex items-center justify-center">
                    <Check className="w-2.5 h-2.5" />
                  </span>
                )}
                <span className={`w-7 h-7 rounded-full border ${opt.circleClass}`} />
                <span
                  className={`text-xs font-medium ${
                    active
                      ? 'jexra-gradient-text font-semibold'
                      : 'text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  {opt.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 5. ACCOUNT CARD */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-full jexra-gradient text-zinc-950 text-base font-display font-bold flex items-center justify-center shrink-0">
            {accountInitials}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50 truncate">
              {accountName}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">{user?.email}</p>
          </div>
        </div>

        {/* Recent Accounts Switcher */}
        <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
              Switch Account
            </span>
            <button
              type="button"
              onClick={() => handleLogout('')}
              className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#60A5FA] hover:bg-[#60A5FA]/10 inline-flex items-center gap-1.5 transition-all duration-150"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add account</span>
            </button>
          </div>

          {recentAccounts.length > 0 && (
            <div className="space-y-2">
              {recentAccounts.map((acc) => {
                const isCurrent = acc.email.toLowerCase() === (user?.email || '').toLowerCase();
                return (
                  <div
                    key={acc.email}
                    className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] px-3.5 py-2 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-full jexra-gradient text-zinc-950 text-xs font-bold flex items-center justify-center shrink-0">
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
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-500 shrink-0">
                        Active
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleLogout(acc.email)}
                        className="min-h-[44px] px-3 rounded-xl bg-zinc-200/70 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-200 shrink-0"
                      >
                        Switch
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => handleLogout()}
          className="w-full min-h-[44px] px-4 rounded-xl bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/20 text-rose-500 dark:text-rose-400 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all duration-150"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign out</span>
        </button>
      </section>

      {/* 6. DATA & STORAGE (collapsed by default) */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] overflow-hidden shadow-sm">
        <button
          type="button"
          onClick={() => setDataOpen((v) => !v)}
          aria-expanded={dataOpen}
          className="w-full min-h-[60px] p-5 flex items-center justify-between gap-3 text-left hover:bg-zinc-50 dark:hover:bg-white/[0.02] transition-all duration-150"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-zinc-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
                Data &amp; Storage
              </h2>
              <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                {storageInfo
                  ? `${formatBytes(storageInfo.usedBytes)} used`
                  : 'Calculating storage...'}
                {unsyncedLocalCount > 0 ? ` · ${unsyncedLocalCount} unsynced` : ''}
              </p>
            </div>
          </div>

          {dataOpen ? (
            <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
          )}
        </button>

        {dataOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-zinc-200 dark:border-white/[0.08] space-y-4">
            {/* Storage Progress Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                <span>IndexedDB Usage</span>
                <span>
                  {storageInfo
                    ? `${formatBytes(storageInfo.usedBytes)}${
                        storageInfo.quotaBytes ? ` / ${formatBytes(storageInfo.quotaBytes)}` : ''
                      }`
                    : '—'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-200 dark:bg-[#1a1b23] overflow-hidden">
                <div
                  className="h-full rounded-full jexra-gradient transition-all duration-300"
                  style={{ width: `${storagePercent}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span>Unsynced projects:</span>
                <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-white/[0.06] font-mono text-zinc-800 dark:text-zinc-200">
                  {unsyncedLocalCount}
                </span>
              </div>

              <button
                type="button"
                onClick={handleClearCache}
                className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-xs font-medium text-zinc-900 dark:text-zinc-200 transition-all duration-150"
              >
                Clear cache
              </button>
            </div>

            {/* Install App (PWA) */}
            <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-[#F5C451]" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Install App (PWA)
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Run JEXRA offline from your home screen
                  </p>
                </div>
              </div>
              <PWAInstallButton showStatusFallback />
            </div>
          </div>
        )}
      </section>

      {/* 7. DEVELOPER CARD (collapsed by default) */}
      <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] overflow-hidden shadow-sm">
        <button
          type="button"
          onClick={() => setDeveloperOpen((v) => !v)}
          aria-expanded={developerOpen}
          className="w-full min-h-[60px] p-5 flex items-center justify-between gap-3 text-left hover:bg-zinc-50 dark:hover:bg-white/[0.02] transition-all duration-150"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <Bug className="w-5 h-5 text-[#60A5FA]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
                Developer
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                Sync diagnostics, generation report, self-test, sample video, and visual metrics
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
              <ChevronUp className="w-4 h-4 text-zinc-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-400" />
            )}
          </div>
        </button>

        {developerOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-zinc-200 dark:border-white/[0.08] space-y-3.5">
            <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 space-y-2.5 text-xs font-mono">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400 shrink-0">User ID</span>
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-zinc-900 dark:text-zinc-100 truncate">
                    {displayedUserId || 'None'}
                  </span>
                  {displayedUserId && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(displayedUserId);
                        addToast({ type: 'success', title: 'User ID copied' });
                      }}
                      aria-label="Copy user ID"
                      className="min-h-[36px] min-w-[36px] rounded-lg bg-zinc-200/70 dark:bg-white/[0.06] flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Session</span>
                <span
                  className={`px-2 py-0.5 rounded-md font-sans font-medium ${
                    sessionStatus === 'Active session'
                      ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                      : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                  }`}
                >
                  {sessionStatus}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Unsynced Local Rows</span>
                <span className="text-zinc-900 dark:text-zinc-100">{unsyncedLocalCount}</span>
              </div>
            </div>

            {lastSaveError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs font-mono text-rose-500 dark:text-rose-400 break-all">
                Last Save Error:{' '}
                {lastSaveError.code ? `${lastSaveError.code}: ` : ''}
                {lastSaveError.message}
              </div>
            )}

            {lastExportError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs font-mono text-rose-500 dark:text-rose-400 space-y-1 break-all">
                <p className="font-semibold">
                  Last Export Error ({lastExportError.phase} · frame{' '}
                  {lastExportError.frameIndex >= 0 ? lastExportError.frameIndex : 'n/a'})
                </p>
                <p>
                  {lastExportError.errorName}: {lastExportError.errorMessage}
                </p>
                {lastExportError.attemptLabel && (
                  <p className="text-[11px] opacity-80">{lastExportError.attemptLabel}</p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleTestSupabaseInsert}
                disabled={testingInsert}
                className="min-h-[44px] px-4 rounded-xl bg-zinc-900 dark:bg-white/[0.08] border border-zinc-900 dark:border-white/[0.12] text-white dark:text-zinc-100 text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60 transition-all duration-150"
              >
                {testingInsert && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{testingInsert ? 'Testing...' : 'Test insert'}</span>
              </button>

              {testInsertResult && (
                <div
                  role="status"
                  className={`flex-1 min-w-[200px] rounded-xl px-3 py-2 flex items-center gap-2 text-xs font-mono ${
                    testInsertResult.ok
                      ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {testInsertResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">
                    {testInsertResult.code ? `[${testInsertResult.code}] ` : ''}
                    {testInsertResult.message}
                  </span>
                </div>
              )}
            </div>

            {/* 3-Second Diagnostic Export Tool */}
            <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestExport3s()}
                    disabled={testingExport}
                    className="min-h-[44px] px-4 rounded-xl bg-zinc-900 dark:bg-white/[0.08] border border-zinc-900 dark:border-white/[0.12] text-white dark:text-zinc-100 text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60 transition-all duration-150"
                  >
                    {testingExport && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{testingExport ? 'Exporting 3s...' : 'Test export (3 seconds)'}</span>
                  </button>
                  {testingExport && (
                    <button
                      type="button"
                      onClick={() => diagAbortRef.current?.abort()}
                      className="min-h-[44px] px-3 rounded-xl bg-zinc-100 dark:bg-white/[0.06] text-xs font-medium text-zinc-700 dark:text-zinc-200"
                    >
                      Cancel
                    </button>
                  )}
                </div>
                <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                  {draft.generatedVideoCode || draft.generatedScene
                    ? 'Uses first 3s of current project'
                    : 'Uses 3s sample scene'}
                </span>
              </div>

              {testingExport && exportDiagStatus && (
                <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                  {exportDiagStatus}
                </p>
              )}

              {diagResult && (
                <div
                  className={`rounded-xl border p-3.5 space-y-2.5 text-xs font-mono ${
                    diagResult.success
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-sans font-semibold">
                      {diagResult.success ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      )}
                      {diagResult.success ? 'Diagnostic Export Passed' : 'Diagnostic Export Failed'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(JSON.stringify(diagResult, null, 2));
                        addToast({ type: 'success', title: 'Diagnostic report copied' });
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg bg-black/10 dark:bg-white/10 text-[11px] inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </div>

                  <div className="space-y-1 text-[11px] break-all">
                    <p>
                      Time taken: {(diagResult.timeTakenMs / 1000).toFixed(2)}s
                      {diagResult.attemptUsed ? ` · Attempt ${diagResult.attemptUsed}/4` : ''}
                      {diagResult.engine ? ` · ${diagResult.engine}` : ''}
                      {diagResult.outputSizeBytes !== null
                        ? ` · ${formatBytes(diagResult.outputSizeBytes)}`
                        : ''}
                    </p>
                    <p>
                      Failing phase: {diagResult.failingPhase ?? 'none'}
                      {diagResult.frameIndex !== null && diagResult.frameIndex >= 0
                        ? ` (frame ${diagResult.frameIndex})`
                        : ''}
                    </p>
                    {diagResult.errorMessage && (
                      <p>
                        Error: {diagResult.errorName}: {diagResult.errorMessage}
                      </p>
                    )}
                    <p className="pt-1 opacity-90">
                      Device: cores={diagResult.deviceInfo.hardwareConcurrency ?? 'n/a'} · mem=
                      {diagResult.deviceInfo.deviceMemory ?? 'n/a'}GB · isConfigSupported=
                      {String(diagResult.deviceInfo.isConfigSupported.supported)}
                      {diagResult.deviceInfo.chosenConfig
                        ? ` (${diagResult.deviceInfo.chosenConfig.codec} ${diagResult.deviceInfo.chosenConfig.width}x${diagResult.deviceInfo.chosenConfig.height})`
                        : ''}
                    </p>
                    <p className="opacity-75">UA: {diagResult.deviceInfo.userAgent}</p>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.06] space-y-2.5">
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Last generation report
              </p>
              {!lastGenerationReport ? (
                <p className="text-xs text-zinc-500">
                  No generation recorded yet in this session.
                </p>
              ) : (
                <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 text-xs font-mono text-zinc-700 dark:text-zinc-300 space-y-1.5 break-all">
                  <p>
                    Model: {lastGenerationReport.modelUsed} · Quality:{' '}
                    {lastGenerationReport.qualityMode ?? 'fast'} · Look: {lastGenerationReport.look} ·
                    Finish: {lastGenerationReport.finishReason}
                  </p>
                  <p>
                    Calls: {lastGenerationReport.calls} · Attempts/call:{' '}
                    {lastGenerationReport.attemptsPerCall?.join(', ') || '1'} · Waited:{' '}
                    {((lastGenerationReport.waitedMs ?? 0) / 1000).toFixed(1)}s · usedFallback:{' '}
                    {lastGenerationReport.usedFallback ? 'yes' : 'no'} · Tokens: prompt=
                    {lastGenerationReport.promptTokens}, output=
                    {lastGenerationReport.outputTokens}, thoughts=
                    {lastGenerationReport.thoughtTokens}, total=
                    {lastGenerationReport.totalTokens}
                  </p>
                  {((lastGenerationReport.modelChain && lastGenerationReport.modelChain.length > 0) ||
                    lastGenerationReport.factsCoveredPct !== undefined) && (
                    <p>
                      Model chain:{' '}
                      {lastGenerationReport.modelChain?.join(' -> ') || lastGenerationReport.modelUsed}
                      {lastGenerationReport.factsCoveredPct !== undefined
                        ? ` · Facts covered: ${lastGenerationReport.factsCoveredPct}%`
                        : ''}
                    </p>
                  )}
                  {lastGenerationReport.switchReasons && lastGenerationReport.switchReasons.length > 0 && (
                    <p className="text-amber-600 dark:text-amber-400">
                      Model switches: {lastGenerationReport.switchReasons.join(' · ')}
                    </p>
                  )}
                  {(lastGenerationReport.totalDurationMs !== undefined ||
                    lastGenerationReport.textOnlyBeforePercent !== undefined) && (
                    <p>
                      Duration:{' '}
                      {lastGenerationReport.totalDurationMs !== undefined
                        ? `${(lastGenerationReport.totalDurationMs / 1000).toFixed(1)}s`
                        : 'n/a'}
                      {lastGenerationReport.deadlineMs !== undefined
                        ? ` / ${(lastGenerationReport.deadlineMs / 1000).toFixed(0)}s budget`
                        : ''}
                      {lastGenerationReport.retryWaitExtensionMs !== undefined &&
                      lastGenerationReport.retryWaitExtensionMs > 0
                        ? ` (+${(lastGenerationReport.retryWaitExtensionMs / 1000).toFixed(1)}s retry ext)`
                        : ''}
                      {lastGenerationReport.textOnlyBeforePercent !== undefined
                        ? ` · Text-only shots: ${lastGenerationReport.textOnlyBeforePercent}% -> ${lastGenerationReport.textOnlyAfterPercent ?? lastGenerationReport.textOnlyBeforePercent}%`
                        : ''}
                    </p>
                  )}
                  {(lastGenerationReport.requestedDurationSec !== undefined ||
                    lastGenerationReport.shotsPlannedCount !== undefined) && (
                    <p>
                      Video length: requested=
                      {lastGenerationReport.requestedDurationSec ?? 'n/a'}s -&gt; actual=
                      {lastGenerationReport.actualDurationSec ?? 'n/a'}s · Shots: planned=
                      {lastGenerationReport.shotsPlannedCount ?? 'n/a'} -&gt; kept=
                      {lastGenerationReport.shotsKeptCount ?? 'n/a'} · Word trims:{' '}
                      {lastGenerationReport.wordBudgetTrims ?? 0} · Length drops:{' '}
                      {lastGenerationReport.lengthDropsCount ?? 0}
                    </p>
                  )}
                  <p>
                    Stage times (ms):{' '}
                    {Object.entries(lastGenerationReport.stageTimesMs)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(', ') || 'n/a'}
                  </p>
                  <p>
                    Shots per kind:{' '}
                    {Object.entries(lastGenerationReport.shotsPerKind)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(', ') || 'none'}{' '}
                    · Free shots: {lastGenerationReport.freeShotsCount ?? 0} · Quality fixes:{' '}
                    {lastGenerationReport.qualityFixes} · Static fixes:{' '}
                    {lastGenerationReport.staticFixes ?? 0}
                  </p>
                  {lastGenerationReport.contentGuardCounts && (
                    <p>
                      Content guard: empty={lastGenerationReport.contentGuardCounts.emptyFixed},
                      placeholder={lastGenerationReport.contentGuardCounts.placeholderFixed}, lang=
                      {lastGenerationReport.contentGuardCounts.languageFixed}, rewritten=
                      {lastGenerationReport.contentGuardCounts.rewrittenShots}, dropped=
                      {lastGenerationReport.contentGuardCounts.dropped}
                    </p>
                  )}
                  {(lastGenerationReport.reviewTokens !== undefined ||
                    lastGenerationReport.reviewSkippedReason) && (
                    <p>
                      Best review: tokens={lastGenerationReport.reviewTokens ?? 0}, time=
                      {lastGenerationReport.reviewDurationMs ?? 0}ms
                      {lastGenerationReport.reviewSkippedReason
                        ? ` (${lastGenerationReport.reviewSkippedReason})`
                        : ''}
                    </p>
                  )}
                  <p>
                    Components:{' '}
                    {Object.entries(lastGenerationReport.componentsUsed)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(', ') || 'none'}
                  </p>
                  {lastGenerationReport.warnings && lastGenerationReport.warnings.length > 0 && (
                    <div className="pt-1 text-amber-600 dark:text-amber-400 space-y-0.5">
                      <p className="font-semibold">Warnings ({lastGenerationReport.warnings.length}):</p>
                      {lastGenerationReport.warnings.map((w, idx) => (
                        <p key={idx} className="text-[11px]">
                          • {w}
                        </p>
                      ))}
                    </div>
                  )}
                  {lastGenerationReport.callTimeline && lastGenerationReport.callTimeline.length > 0 && (
                    <div className="pt-2 mt-1 border-t border-zinc-200 dark:border-white/[0.08] space-y-1">
                      <p className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                        Call Timeline ({lastGenerationReport.callTimeline.length})
                      </p>
                      {lastGenerationReport.callTimeline.map((c) => (
                        <div key={c.id} className="text-[11px] leading-snug space-y-0.5">
                          <p>
                            +{Math.round(c.startMs)}ms [{c.stage ? `${c.stage}:` : ''}
                            {c.label}] {c.status.toUpperCase()} in {c.durationMs}ms · {c.model} ·
                            fb={c.usedFallback ? 'yes' : 'no'} · in={c.promptTokens}/out=
                            {c.outputTokens}/th={c.thoughtTokens} · {c.finishReason}
                            {c.timeoutPhase ? ` · phase=${c.timeoutPhase}` : ''}
                            {c.sawOverload ? ' · 503-overload' : ''}
                            {c.error ? ` · err=${c.error}` : ''}
                          </p>
                          {(c.modelTimings && c.modelTimings.length > 0) ? (
                            <p className="pl-3 text-zinc-500 dark:text-zinc-400">
                              chain:{' '}
                              {c.modelTimings
                                .map(
                                  (t) =>
                                    `${t.model} (${(t.elapsedMs / 1000).toFixed(1)}s, ${t.status}${t.switchReason ? `: ${t.switchReason}` : ''})`
                                )
                                .join(' -> ')}
                            </p>
                          ) : c.modelChain && c.modelChain.length > 1 ? (
                            <p className="pl-3 text-zinc-500 dark:text-zinc-400">
                              chain: {c.modelChain.join(' -> ')}
                              {c.switchReasons && c.switchReasons.length > 0
                                ? ` (${c.switchReasons.join('; ')})`
                                : ''}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                  {lastGenerationReport.fallbackUsed && lastGenerationReport.fallbackReason && (
                    <p className="text-amber-500 dark:text-amber-400">
                      Partial/Fallback: {lastGenerationReport.fallbackReason}
                    </p>
                  )}
                  {(lastGenerationReport.timeoutStage ||
                    lastGenerationReport.timeoutPhase ||
                    lastGenerationReport.sawOverload) && (
                    <p className="text-amber-600 dark:text-amber-400">
                      Failure diagnostics:
                      {lastGenerationReport.timeoutStage
                        ? ` stage=${lastGenerationReport.timeoutStage}`
                        : ''}
                      {lastGenerationReport.timeoutCallLabel
                        ? ` (${lastGenerationReport.timeoutCallLabel})`
                        : ''}
                      {lastGenerationReport.timeoutPhase
                        ? ` · phase=${lastGenerationReport.timeoutPhase}`
                        : ''}
                      {lastGenerationReport.sawOverload ? ' · sawOverload=yes' : ''}
                    </p>
                  )}
                  {lastGenerationReport.lastError && (
                    <p className="text-rose-500 dark:text-rose-400">
                      Last error{lastGenerationReport.errorClass ? ` (${lastGenerationReport.errorClass})` : ''}:{' '}
                      {lastGenerationReport.lastError}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.06] space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleRunEngineSelfTest()}
                  disabled={runningSelfTest}
                  className="min-h-[44px] px-4 rounded-xl bg-zinc-900 dark:bg-white/[0.08] border border-zinc-900 dark:border-white/[0.12] text-white dark:text-zinc-100 text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60 transition-all duration-150"
                >
                  {runningSelfTest && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{runningSelfTest ? 'Running self-test...' : 'Engine self-test'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenSampleVideo()}
                  disabled={openingSample}
                  className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60 transition-all duration-150"
                >
                  {openingSample && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{openingSample ? 'Compiling sample...' : 'Open sample video'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunVisualMetrics()}
                  disabled={runningVisualMetrics}
                  className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60 transition-all duration-150"
                >
                  {runningVisualMetrics ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <BarChart3 className="w-4 h-4 text-[#60A5FA]" />
                  )}
                  <span>{runningVisualMetrics ? 'Measuring...' : 'Visual metrics'}</span>
                </button>
              </div>

              {selfTestResult && (
                <div
                  className={`rounded-xl border p-3.5 space-y-2 text-xs font-mono ${
                    selfTestResult.allPassed
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <p className="font-sans font-semibold">
                    {selfTestResult.allPassed
                      ? `All Studio Engine checks passed (${selfTestResult.totalTimeMs}ms)`
                      : `Self-test failed (${selfTestResult.totalTimeMs}ms)`}
                  </p>
                  {selfTestResult.aspects.map((a) => (
                    <div key={a.aspect} className="space-y-0.5 text-[11px]">
                      <p>
                        {a.aspect}: {a.passed ? 'PASS' : 'FAIL'} · {a.sceneCount} scenes ·{' '}
                        {a.durationSec}s · fixes={a.qualityFixes} · {a.timeMs}ms
                      </p>
                      {a.failures.length > 0 && (
                        <p className="text-rose-500 dark:text-rose-400 break-all">
                          {a.failures.join(' | ')}
                        </p>
                      )}
                    </div>
                  ))}
                  {selfTestResult.v2Suites && selfTestResult.v2Suites.length > 0 && (
                    <div className="pt-2 mt-1 border-t border-current/15 space-y-1 text-[11px]">
                      {selfTestResult.v2Suites.map((suite) => (
                        <p key={suite.name} className={suite.passed ? '' : 'text-rose-500 dark:text-rose-400'}>
                          {suite.name}: {suite.passed ? 'PASS' : 'FAIL'} · {suite.detail}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {visualMetrics && (
                <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 space-y-3 text-xs font-mono text-zinc-700 dark:text-zinc-200">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-sans font-semibold text-zinc-900 dark:text-zinc-50">
                      Visual Metrics — BEFORE vs AFTER ({visualMetrics.timeMs}ms · look={visualMetrics.activeLookId})
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="border-b border-zinc-200 dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400">
                          <th className="py-1.5 pr-3">Metric</th>
                          <th className="py-1.5 pr-3">BEFORE</th>
                          <th className="py-1.5 pr-3">AFTER</th>
                          <th className="py-1.5">Target</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200/70 dark:divide-white/[0.05]">
                        <tr>
                          <td className="py-1.5 pr-3">Headline size / S</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.headlineRatio * 100).toFixed(1)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.headlineRatio * 100).toFixed(1)}%
                          </td>
                          <td className="py-1.5">&gt;= 7.0%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Poster headline / S</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.posterHeadlineRatio * 100).toFixed(1)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.posterHeadlineRatio * 100).toFixed(1)}%
                          </td>
                          <td className="py-1.5">&gt;= 9.0%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Stat numeral / S</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.statNumeralRatio * 100).toFixed(1)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.statNumeralRatio * 100).toFixed(1)}%
                          </td>
                          <td className="py-1.5">&gt;= 20.0%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Body size / S</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.bodyRatio * 100).toFixed(1)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.bodyRatio * 100).toFixed(1)}%
                          </td>
                          <td className="py-1.5">&gt;= 4.0%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Hero element size</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.heroSizeRatio * 100).toFixed(1)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.heroSizeRatio * 100).toFixed(1)}%
                          </td>
                          <td className="py-1.5">&gt;= 28%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Card-free share</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.cardFreeShare * 100).toFixed(0)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.cardFreeShare * 100).toFixed(0)}%
                          </td>
                          <td className="py-1.5">&gt;= 33%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Families / 8 shots</td>
                          <td className="py-1.5 pr-3">{visualMetrics.before.minFamiliesPer8}</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {visualMetrics.after.minFamiliesPer8}
                          </td>
                          <td className="py-1.5">&gt;= 3</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Consec. family repeats</td>
                          <td className="py-1.5 pr-3">{visualMetrics.before.consecutiveFamilyRepeats}</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {visualMetrics.after.consecutiveFamilyRepeats}
                          </td>
                          <td className="py-1.5">0</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Min look contrast (10)</td>
                          <td className="py-1.5 pr-3">{visualMetrics.before.minLookContrast.toFixed(1)}:1</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {visualMetrics.after.minLookContrast.toFixed(1)}:1
                          </td>
                          <td className="py-1.5">&gt;= 4.5:1</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Ink coverage</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.inkCoverage * 100).toFixed(1)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.inkCoverage * 100).toFixed(1)}%
                          </td>
                          <td className="py-1.5">18%–55%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Text-only shots</td>
                          <td className="py-1.5 pr-3">{(visualMetrics.before.textOnlyShare * 100).toFixed(0)}%</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {(visualMetrics.after.textOnlyShare * 100).toFixed(0)}%
                          </td>
                          <td className="py-1.5">0%</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Motion types / shot</td>
                          <td className="py-1.5 pr-3">{visualMetrics.before.motionTypesAvg.toFixed(1)}</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {visualMetrics.after.motionTypesAvg.toFixed(1)}
                          </td>
                          <td className="py-1.5">&gt;= 3.0</td>
                        </tr>
                        <tr>
                          <td className="py-1.5 pr-3">Shot kinds</td>
                          <td className="py-1.5 pr-3">{visualMetrics.before.kindVariety}</td>
                          <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-400 font-semibold">
                            {visualMetrics.after.kindVariety}
                          </td>
                          <td className="py-1.5">&gt;= 10</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="pt-2 border-t border-zinc-200 dark:border-white/[0.08] space-y-1 text-[11px]">
                    <p className="font-sans font-semibold text-zinc-600 dark:text-zinc-300">
                      Per-aspect summary
                    </p>
                    {visualMetrics.aspects.map((a) => (
                      <p key={a.aspect}>
                        {a.aspect}: {a.passedCount}/{a.shotCount} pass · cardFree=
                        {(a.cardFreeShare * 100).toFixed(0)}% · fam/8={a.minFamiliesPer8} · rep=
                        {a.consecutiveFamilyRepeats} · ink={(a.avgInkCoverage * 100).toFixed(1)}% · motion=
                        {a.avgMotionTypes}
                      </p>
                    ))}
                  </div>

                  {visualMetrics.aspects[0] && (
                    <div className="pt-2 border-t border-zinc-200 dark:border-white/[0.08] overflow-x-auto">
                      <p className="font-sans font-semibold text-[11px] text-zinc-600 dark:text-zinc-300 mb-1">
                        Per-shot ({visualMetrics.aspects[0].aspect})
                      </p>
                      <table className="w-full text-left text-[10px] border-collapse">
                        <thead>
                          <tr className="border-b border-zinc-200 dark:border-white/[0.08] text-zinc-500">
                            <th className="py-1 pr-2">#</th>
                            <th className="py-1 pr-2">Kind</th>
                            <th className="py-1 pr-2">Family</th>
                            <th className="py-1 pr-2">Head</th>
                            <th className="py-1 pr-2">Hero</th>
                            <th className="py-1 pr-2">Ink</th>
                            <th className="py-1 pr-2">Mot</th>
                            <th className="py-1 pr-2">1stChg</th>
                            <th className="py-1">OK</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.04]">
                          {visualMetrics.aspects[0].shots.map((s) => (
                            <tr key={s.index}>
                              <td className="py-1 pr-2">{s.index}</td>
                              <td className="py-1 pr-2">{s.kind}</td>
                              <td className="py-1 pr-2">{s.layoutFamily}</td>
                              <td className="py-1 pr-2">
                                {s.headlineRatio !== null ? `${(s.headlineRatio * 100).toFixed(1)}%` : '—'}
                              </td>
                              <td className="py-1 pr-2">{(s.heroSizeRatio * 100).toFixed(0)}%</td>
                              <td className="py-1 pr-2">{(s.inkCoverage * 100).toFixed(1)}%</td>
                              <td className="py-1 pr-2">{s.motionTypes}</td>
                              <td className="py-1 pr-2">{s.firstChangeSec}s</td>
                              <td className="py-1">{s.passed ? 'PASS' : 'FAIL'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.06] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      Live 10-topic benchmark (5 BN + 5 EN)
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      Notice: sends live Gemini API requests and consumes tokens across 10 topics.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!runningBenchmark ? (
                      <button
                        type="button"
                        onClick={() => void handleRunLiveBenchmark()}
                        className="min-h-[40px] px-3.5 rounded-xl bg-zinc-900 dark:bg-white/[0.08] border border-zinc-900 dark:border-white/[0.12] text-white dark:text-zinc-100 text-xs font-semibold hover:opacity-90 transition-all duration-150"
                      >
                        Run benchmark (10 topics)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => benchmarkAbortRef.current?.abort()}
                        className="min-h-[40px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:opacity-90 transition-all duration-150"
                      >
                        Cancel ({benchmarkProgress ? `${benchmarkProgress.current}/${benchmarkProgress.total}` : '...'})
                      </button>
                    )}
                    {benchmarkSummary && !runningBenchmark && (
                      <>
                        <button
                          type="button"
                          onClick={handleSaveBenchmarkBaseline}
                          className="min-h-[40px] px-3 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 text-xs font-medium hover:opacity-90"
                        >
                          Save baseline
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyBenchmarkResults()}
                          className="min-h-[40px] px-3 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy results</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {runningBenchmark && benchmarkProgress && (
                  <p className="text-xs font-mono text-zinc-600 dark:text-zinc-300">
                    Running {benchmarkProgress.current}/{benchmarkProgress.total}: {benchmarkProgress.label}...
                  </p>
                )}

                {benchmarkSummary && (
                  <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3 text-[11px] font-mono text-zinc-700 dark:text-zinc-200 space-y-2">
                    <p>
                      Summary ({benchmarkSummary.qualityMode}): {benchmarkSummary.passedCount}/
                      {benchmarkSummary.completedCount} pass · overloaded=
                      {benchmarkSummary.overloadedErrors ?? 0} · rateLimit=
                      {benchmarkSummary.rateLimitErrors ?? 0} · otherErr=
                      {benchmarkSummary.otherErrors ?? 0} · avg={benchmarkSummary.avgTimeSec}s ·
                      tokens={benchmarkSummary.totalTokens} · avgInk={benchmarkSummary.avgInkPct}% ·
                      textOnly={benchmarkSummary.avgTextOnlyPct}% · maxStatic=
                      {benchmarkSummary.maxStaticRunSec}s · guardIssues=
                      {benchmarkSummary.totalGuardIssues}
                    </p>
                    {benchmarkBaseline && benchmarkBaseline.ranAt !== benchmarkSummary.ranAt && (
                      <p className="text-zinc-500 dark:text-zinc-400">
                        vs Baseline ({benchmarkBaseline.qualityMode},{' '}
                        {new Date(benchmarkBaseline.ranAt).toLocaleDateString()}): pass{' '}
                        {benchmarkBaseline.passedCount}→{benchmarkSummary.passedCount} · avg{' '}
                        {benchmarkBaseline.avgTimeSec}s→{benchmarkSummary.avgTimeSec}s · tokens{' '}
                        {benchmarkBaseline.totalTokens}→{benchmarkSummary.totalTokens} · maxStatic{' '}
                        {benchmarkBaseline.maxStaticRunSec}s→{benchmarkSummary.maxStaticRunSec}s · guard{' '}
                        {benchmarkBaseline.totalGuardIssues}→{benchmarkSummary.totalGuardIssues}
                      </p>
                    )}
                  </div>
                )}

                {benchmarkRows.length > 0 && (
                  <div className="overflow-x-auto rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-2.5">
                    <table className="w-full text-left text-[10px] font-mono border-collapse text-zinc-700 dark:text-zinc-200">
                      <thead>
                        <tr className="border-b border-zinc-200 dark:border-white/[0.08] text-zinc-500">
                          <th className="py-1 pr-2">Topic</th>
                          <th className="py-1 pr-2">OK</th>
                          <th className="py-1 pr-2">Time</th>
                          <th className="py-1 pr-2">Model</th>
                          <th className="py-1 pr-2">Calls</th>
                          <th className="py-1 pr-2">Att</th>
                          <th className="py-1 pr-2">Tok</th>
                          <th className="py-1 pr-2">Finish</th>
                          <th className="py-1 pr-2">Fb</th>
                          <th className="py-1 pr-2">ErrCls</th>
                          <th className="py-1 pr-2">Shots</th>
                          <th className="py-1 pr-2">Kinds</th>
                          <th className="py-1 pr-2">LenErr%</th>
                          <th className="py-1 pr-2">TxtOnly</th>
                          <th className="py-1 pr-2">Ink</th>
                          <th className="py-1 pr-2">H/B%</th>
                          <th className="py-1 pr-2">Static</th>
                          <th className="py-1 pr-2">Guard</th>
                          <th className="py-1 pr-2">Fix</th>
                          <th className="py-1">Error</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.04]">
                        {benchmarkRows.map((r) => (
                          <tr key={r.id}>
                            <td className="py-1 pr-2 whitespace-nowrap">{r.label}</td>
                            <td className="py-1 pr-2">{r.ok ? 'PASS' : 'FAIL'}</td>
                            <td className="py-1 pr-2">{r.timeSec}s</td>
                            <td className="py-1 pr-2 whitespace-nowrap">{r.modelUsed}</td>
                            <td className="py-1 pr-2">{r.calls}</td>
                            <td className="py-1 pr-2">{r.attempts}</td>
                            <td className="py-1 pr-2">{r.tokens}</td>
                            <td className="py-1 pr-2">{r.finishReason}</td>
                            <td className="py-1 pr-2">{r.usedFallback ? 'yes' : 'no'}</td>
                            <td className="py-1 pr-2 whitespace-nowrap">{r.errorClass || '—'}</td>
                            <td className="py-1 pr-2">{r.shots}</td>
                            <td className="py-1 pr-2">{r.kinds}</td>
                            <td className="py-1 pr-2">
                              {r.lengthErrorPct > 0 ? `+${r.lengthErrorPct}` : r.lengthErrorPct}%
                            </td>
                            <td className="py-1 pr-2">{r.textOnlyPct}%</td>
                            <td className="py-1 pr-2">{r.avgInkPct}%</td>
                            <td className="py-1 pr-2">
                              {r.headPct}/{r.bodyPct}
                            </td>
                            <td className="py-1 pr-2">{r.longestStaticSec}s</td>
                            <td className="py-1 pr-2">{r.guardIssues}</td>
                            <td className="py-1 pr-2">{r.qualityFixes}</td>
                            <td className="py-1 text-rose-500 dark:text-rose-400 max-w-[180px] truncate">
                              {r.error || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
