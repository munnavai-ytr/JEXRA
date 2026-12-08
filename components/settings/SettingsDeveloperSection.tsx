'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Copy,
  Cpu,
  FileCode2,
  Loader2,
  Trash2,
  Wifi,
} from 'lucide-react';
import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { testSupabaseProjectRoundTrip } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import type { DiagnosticExportResult } from '@/services/mp4Exporter';
import type { EngineSelfTestReport } from '@/lib/engine/selfTest';
import type { VisualMetricsReport } from '@/lib/engine/benchmark';
import {
  type ConnectionDiagnosticResult,
  formatDiagnosticsCopyText,
  getSelectedModelsForDiagnostics,
  runConnectionCheck,
  runSamplePlanDiagnostics,
  runSelectedModelsDiagnostics,
  type SamplePlanDiagnosticResult,
  type SelectedModelDiagnosticEntry,
  type SelectedModelsDiagnosticsResult,
} from '@/lib/engine/aiDiagnostics';
import {
  clearGenerationHistory,
  formatGenerationRecordReport,
  loadGenerationHistory,
  maskApiKey,
  sanitizeGenerationReportForStorage,
  type StoredGenerationRecord,
} from '@/lib/engine/generationInspector';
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsDeveloperSection({
  displayedUserId,
  sessionStatus,
  unsyncedLocalCount,
  apiKeyInput,
  onAuthUserIdChange,
  onSessionStatusChange,
}: {
  displayedUserId: string;
  sessionStatus: string;
  unsyncedLocalCount: number;
  apiKeyInput: string;
  onAuthUserIdChange: (uid: string | null) => void;
  onSessionStatusChange: (status: string) => void;
}) {
  const router = useRouter();
  const settings = useAppStore((s) => s.settings);
  const models = useAppStore((s) => s.models);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const draft = useAppStore((s) => s.draft);
  const lastSaveError = useAppStore((s) => s.lastSaveError);
  const lastExportError = useAppStore((s) => s.lastExportError);
  const lastGenerationReport = useAppStore((s) => s.lastGenerationReport);
  const setLastExportError = useAppStore((s) => s.setLastExportError);
  const setLastGenerationReport = useAppStore((s) => s.setLastGenerationReport);
  const setDraft = useAppStore((s) => s.setDraft);
  const addToast = useAppStore((s) => s.addToast);

  const diagAbortRef = useRef<AbortController | null>(null);
  const aiDiagAbortRef = useRef<AbortController | null>(null);
  const benchmarkAbortRef = useRef<AbortController | null>(null);

  const [storedMaskedKey, setStoredMaskedKey] = useState<string>('none');
  const [runningConnCheck, setRunningConnCheck] = useState(false);
  const [connResult, setConnResult] = useState<ConnectionDiagnosticResult | null>(null);
  const [confirmModelsTestOpen, setConfirmModelsTestOpen] = useState(false);
  const [runningModelsTest, setRunningModelsTest] = useState(false);
  const [modelsTestProgress, setModelsTestProgress] = useState<{
    done: number;
    total: number;
    entries: SelectedModelDiagnosticEntry[];
  } | null>(null);
  const [modelsTestResult, setModelsTestResult] = useState<SelectedModelsDiagnosticsResult | null>(null);
  const [runningPlanCheck, setRunningPlanCheck] = useState(false);
  const [planCheckResult, setPlanCheckResult] = useState<SamplePlanDiagnosticResult | null>(null);

  const [historyRev, setHistoryRev] = useState(0);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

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

  useEffect(() => {
    let active = true;
    void loadEncryptedApiKey()
      .then((stored) => {
        if (active) setStoredMaskedKey(maskApiKey(stored));
      })
      .catch(() => {
        if (active) setStoredMaskedKey('none');
      });
    return () => {
      active = false;
    };
  }, [hasApiKey]);

  const maskedKeyPreview = apiKeyInput.trim()
    ? maskApiKey(apiKeyInput)
    : storedMaskedKey;

  const primaryModelId = settings.selectedModel || models[0]?.id || 'gemini-2.5-flash';
  const selectedModelsPlan = useMemo(
    () =>
      getSelectedModelsForDiagnostics({
        primaryModel: primaryModelId,
        fallbackOrder: settings.fallbackOrder,
        backupEnabled: settings.backupEnabled,
        availableModels: models,
      }),
    [primaryModelId, settings.fallbackOrder, settings.backupEnabled, models]
  );

  const inspectorRecords = useMemo<StoredGenerationRecord[]>(() => {
    void historyRev;
    const stored = loadGenerationHistory();
    if (stored.length > 0) return stored;
    if (lastGenerationReport) {
      return [sanitizeGenerationReportForStorage(lastGenerationReport)];
    }
    return [];
  }, [historyRev, lastGenerationReport]);

  const selectedRecord = useMemo(
    () =>
      inspectorRecords.find((r) => r.id === selectedRecordId) ??
      inspectorRecords[0] ??
      null,
    [inspectorRecords, selectedRecordId]
  );

  const resolveActiveApiKey = async (): Promise<string> => {
    const typed = apiKeyInput.trim();
    if (typed) return typed;
    return ((await loadEncryptedApiKey()) || '').trim();
  };

  const handleCheckConnection = async () => {
    aiDiagAbortRef.current?.abort();
    const controller = new AbortController();
    aiDiagAbortRef.current = controller;
    setRunningConnCheck(true);
    try {
      const key = await resolveActiveApiKey();
      setStoredMaskedKey(maskApiKey(key));
      const res = await runConnectionCheck({
        apiKey: key,
        model: primaryModelId,
        availableModels: models,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setConnResult(res);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      addToast({
        type: 'error',
        title: 'Connection check failed',
        message: err instanceof Error ? err.message : 'Unexpected failure',
      });
    } finally {
      setRunningConnCheck(false);
    }
  };

  const handleConfirmTestSelectedModels = async () => {
    setConfirmModelsTestOpen(false);
    aiDiagAbortRef.current?.abort();
    const controller = new AbortController();
    aiDiagAbortRef.current = controller;
    setRunningModelsTest(true);
    setModelsTestResult(null);
    setModelsTestProgress({
      done: 0,
      total: selectedModelsPlan.count,
      entries: [],
    });

    try {
      const key = await resolveActiveApiKey();
      setStoredMaskedKey(maskApiKey(key));
      const res = await runSelectedModelsDiagnostics({
        apiKey: key,
        models: selectedModelsPlan.models,
        availableModels: models,
        signal: controller.signal,
        onModelDone: (entry, idx, total) => {
          if (!controller.signal.aborted) {
            setModelsTestProgress((prev) => ({
              done: idx + 1,
              total,
              entries: [...(prev?.entries ?? []), entry],
            }));
          }
        },
      });
      if (!controller.signal.aborted) {
        setModelsTestResult(res);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        addToast({ type: 'info', title: 'Model test cancelled' });
        return;
      }
      addToast({
        type: 'error',
        title: 'Model test failed',
        message: err instanceof Error ? err.message : 'Unexpected failure',
      });
    } finally {
      setRunningModelsTest(false);
      setModelsTestProgress(null);
    }
  };

  const handleTestPlanCall = async () => {
    aiDiagAbortRef.current?.abort();
    const controller = new AbortController();
    aiDiagAbortRef.current = controller;
    setRunningPlanCheck(true);
    try {
      const key = await resolveActiveApiKey();
      setStoredMaskedKey(maskApiKey(key));
      const res = await runSamplePlanDiagnostics({
        apiKey: key,
        model: primaryModelId,
        availableModels: models,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setPlanCheckResult(res);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      addToast({
        type: 'error',
        title: 'Plan check failed',
        message: err instanceof Error ? err.message : 'Unexpected failure',
      });
    } finally {
      setRunningPlanCheck(false);
    }
  };

  const handleCopyDiagnostics = async () => {
    try {
      const text = formatDiagnosticsCopyText({
        connection: connResult,
        selectedModels: modelsTestResult,
        planCall: planCheckResult,
      });
      await navigator.clipboard.writeText(text);
      addToast({ type: 'success', title: 'AI diagnostics copied' });
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const handleCopyInspectorReport = async (record: StoredGenerationRecord) => {
    try {
      await navigator.clipboard.writeText(formatGenerationRecordReport(record));
      addToast({ type: 'success', title: 'Generation report copied (redacted)' });
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const handleClearInspectorHistory = () => {
    clearGenerationHistory();
    setSelectedRecordId(null);
    setLastGenerationReport(null);
    setHistoryRev((r) => r + 1);
    addToast({ type: 'info', title: 'Generation inspector cleared' });
  };

  const handleTestSupabaseInsert = async () => {
    setTestingInsert(true);
    setTestInsertResult(null);
    try {
      const res = await testSupabaseProjectRoundTrip();
      onAuthUserIdChange(res.userId);
      onSessionStatusChange(res.sessionStatus);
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

  return (
    <div className="px-4 pb-4 pt-3 border-t border-[var(--jx-border)] space-y-3.5">
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5 text-xs font-mono">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[var(--jx-text-2)] shrink-0">User ID</span>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[var(--jx-text)] truncate">{displayedUserId || 'None'}</span>
            {displayedUserId && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(displayedUserId);
                  addToast({ type: 'success', title: 'User ID copied' });
                }}
                aria-label="Copy user ID"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[var(--jx-text-2)]">Session</span>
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
          <span className="text-[var(--jx-text-2)]">Unsynced Local Rows</span>
          <span className="text-[var(--jx-text)]">{unsyncedLocalCount}</span>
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

      {/* AI Diagnostics */}
      <div className="pt-3 border-t border-[var(--jx-border)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-[var(--jx-text)]">AI diagnostics</p>
            <p className="text-[11px] font-mono text-[var(--jx-text-3)]">
              Key: {maskedKeyPreview !== 'none' ? `Present (${maskedKeyPreview})` : 'None saved'} · Primary: {primaryModelId}
            </p>
          </div>
          {(connResult || modelsTestResult || planCheckResult) && (
            <button
              type="button"
              onClick={() => void handleCopyDiagnostics()}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy diagnostics</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCheckConnection()}
            disabled={runningConnCheck || runningModelsTest || runningPlanCheck}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
          >
            {runningConnCheck ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wifi className="w-4 h-4 text-[var(--jx-accent)]" />
            )}
            <span>{runningConnCheck ? 'Checking...' : 'Check connection'}</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmModelsTestOpen((v) => !v)}
            disabled={runningConnCheck || runningModelsTest || runningPlanCheck || selectedModelsPlan.count === 0}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
          >
            {runningModelsTest ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Cpu className="w-4 h-4 text-[var(--jx-accent)]" />
            )}
            <span>
              {runningModelsTest && modelsTestProgress
                ? `Testing (${modelsTestProgress.done}/${modelsTestProgress.total})...`
                : 'Test selected models'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleTestPlanCall()}
            disabled={runningConnCheck || runningModelsTest || runningPlanCheck}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
          >
            {runningPlanCheck ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileCode2 className="w-4 h-4 text-[var(--jx-accent)]" />
            )}
            <span>{runningPlanCheck ? 'Testing plan...' : 'Test plan call'}</span>
          </button>
        </div>

        {confirmModelsTestOpen && !runningModelsTest && (
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/35 p-3.5 space-y-2.5 text-xs">
            <p className="font-semibold text-[var(--jx-text)]">
              Uses {selectedModelsPlan.count} request{selectedModelsPlan.count === 1 ? '' : 's'} (1 small ping per model)
            </p>
            <p className="font-mono text-[11px] text-[var(--jx-text-2)] break-all">
              Models: {selectedModelsPlan.models.join(', ')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleConfirmTestSelectedModels()}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-xs font-semibold"
              >
                Send {selectedModelsPlan.count} request{selectedModelsPlan.count === 1 ? '' : 's'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmModelsTestOpen(false)}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)] text-xs font-medium"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {connResult && (
          <div
            role="status"
            className={`rounded-xl border p-3.5 space-y-1.5 text-xs ${
              connResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                {connResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>Connection: {connResult.resultLabel}</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                HTTP {connResult.httpStatus ?? '—'}
              </span>
            </div>
            <p className="font-mono text-[11px] tabular-nums opacity-90">
              Key: {connResult.keyPresent ? `present (${connResult.keyMasked})` : 'none'} · Model: {connResult.model} · Headers: {connResult.headersMs !== undefined ? `${connResult.headersMs}ms` : '—'} · First data: {connResult.firstDataMs !== undefined ? `${connResult.firstDataMs}ms` : '—'} · Total: {connResult.totalMs}ms
            </p>
            <p className="text-[11px] opacity-90">{connResult.detail}</p>
          </div>
        )}

        {(modelsTestProgress || modelsTestResult) && (
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--jx-text)]">
                Selected models check
              </span>
              <span className="font-mono text-[11px] text-[var(--jx-text-3)] tabular-nums">
                {modelsTestResult
                  ? `${modelsTestResult.requestsUsed} request${modelsTestResult.requestsUsed === 1 ? '' : 's'} sent`
                  : `${modelsTestProgress?.done ?? 0}/${modelsTestProgress?.total ?? 0}`}
              </span>
            </div>
            <div className="space-y-1.5">
              {(modelsTestResult?.results ?? modelsTestProgress?.entries ?? []).map((item) => (
                <div
                  key={`${item.role}:${item.model}`}
                  className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--jx-text)] truncate">
                      [{item.role}] {item.model}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${
                        item.ok
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {item.ok ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : (
                        <AlertCircle className="w-3 h-3" />
                      )}
                      {item.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--jx-text-2)]">{item.reason}</p>
                  <p className="font-mono text-[10px] text-[var(--jx-text-3)] tabular-nums">
                    HTTP {item.httpStatus ?? '—'} · hdr {item.headersMs !== undefined ? `${item.headersMs}ms` : '—'} · first {item.firstDataMs !== undefined ? `${item.firstDataMs}ms` : '—'}
                    {item.thinkingAdjusted ? ' · Thinking setting adjusted' : ''}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {planCheckResult && (
          <div
            role="status"
            className={`rounded-xl border p-3.5 space-y-1.5 text-xs ${
              planCheckResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                {planCheckResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>Plan check: {planCheckResult.verdict}</span>
              </span>
            </div>
            <p className="font-mono text-[11px] tabular-nums opacity-95">
              Time: {(planCheckResult.elapsedMs / 1000).toFixed(1)}s · Finish: {planCheckResult.finishReason} · Output: {planCheckResult.outputTokens} / cap {planCheckResult.maxOutputTokens} · JSON valid: {planCheckResult.jsonValid ? 'Yes' : 'No'}
              {planCheckResult.jsonErrorPosition !== undefined
                ? ` (pos ${planCheckResult.jsonErrorPosition})`
                : ''}
            </p>
            <p className="font-mono text-[10px] tabular-nums opacity-80">
              Model: {planCheckResult.model} · HTTP: {planCheckResult.httpStatus ?? '—'} · Headers: {planCheckResult.headersMs !== undefined ? `${planCheckResult.headersMs}ms` : '—'} · First data: {planCheckResult.firstDataMs !== undefined ? `${planCheckResult.firstDataMs}ms` : '—'}
              {planCheckResult.thinkingAdjusted ? ' · Thinking setting adjusted' : ''}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--jx-border)]">
        <button
          type="button"
          onClick={handleTestSupabaseInsert}
          disabled={testingInsert}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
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
      <div className="pt-3 border-t border-[var(--jx-border)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestExport3s()}
              disabled={testingExport}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
            >
              {testingExport && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{testingExport ? 'Exporting 3s...' : 'Test export (3 seconds)'}</span>
            </button>
            {testingExport && (
              <button
                type="button"
                onClick={() => diagAbortRef.current?.abort()}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
              >
                Cancel
              </button>
            )}
          </div>
          <span className="text-[11px] font-mono text-[var(--jx-text-3)]">
            {draft.generatedVideoCode || draft.generatedScene
              ? 'Uses first 3s of current project'
              : 'Uses 3s sample scene'}
          </span>
        </div>

        {testingExport && exportDiagStatus && (
          <p className="text-xs font-mono text-[var(--jx-text-2)]">{exportDiagStatus}</p>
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

      {/* Generation Inspector (Last 10 Runs, Local Storage Only) */}
      <div className="pt-4 border-t border-[var(--jx-border)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-[var(--jx-accent)]" />
            <p className="text-xs font-semibold text-[var(--jx-text)]">
              Generation inspector ({inspectorRecords.length}/10 saved)
            </p>
          </div>
          <div className="flex items-center gap-2">
            {selectedRecord && (
              <button
                type="button"
                onClick={() => void handleCopyInspectorReport(selectedRecord)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy report</span>
              </button>
            )}
            {inspectorRecords.length > 0 && (
              <button
                type="button"
                onClick={handleClearInspectorHistory}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)] text-xs font-medium inline-flex items-center gap-1.5 hover:text-rose-500"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {inspectorRecords.length === 0 ? (
          <p className="text-xs text-[var(--jx-text-3)]">
            No generations recorded yet on this device.
          </p>
        ) : (
          <div className="space-y-3">
            {/* Run picker (up to last 10 runs) */}
            <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-0.5">
              {inspectorRecords.map((rec) => {
                const isSelected = rec.id === selectedRecord?.id;
                const isOk = rec.verdictCategory === 'ok';
                const timeStr = new Date(rec.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                });
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => setSelectedRecordId(rec.id)}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/10'
                        : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] hover:opacity-90'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {isOk ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[var(--jx-text)] truncate">
                          {rec.verdict}
                        </p>
                        <p className="text-[10px] font-mono text-[var(--jx-text-3)] truncate tabular-nums">
                          {timeStr} · {rec.modelUsed} · {rec.calls} call{rec.calls === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedRecord && (
              <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 text-xs font-mono text-[var(--jx-text-2)] space-y-2 break-all">
                {/* Plain-words Verdict */}
                <div
                  className={`rounded-lg border px-3 py-2 font-sans text-xs font-semibold flex items-center gap-2 ${
                    selectedRecord.verdictCategory === 'ok'
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {selectedRecord.verdictCategory === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>Verdict: {selectedRecord.verdict}</span>
                </div>

                <p className="tabular-nums">
                  Model: {selectedRecord.modelUsed} · Quality: {selectedRecord.qualityMode ?? 'fast'} · Finish: {selectedRecord.finishReason} · Fallback used: {selectedRecord.usedFallback ? 'yes' : 'no'}
                  {(selectedRecord.lastOutputTokens !== undefined ||
                    selectedRecord.lastMaxOutputTokens !== undefined) &&
                    ` · out=${selectedRecord.lastOutputTokens ?? '?'}/cap=${selectedRecord.lastMaxOutputTokens ?? '?'}`}
                  {selectedRecord.jsonErrorPosition !== undefined
                    ? ` · jsonPos=${selectedRecord.jsonErrorPosition}`
                    : ''}
                </p>

                <p className="tabular-nums">
                  Calls: {selectedRecord.calls} · Tokens: in={selectedRecord.promptTokens}, out={selectedRecord.outputTokens}, thoughts={selectedRecord.thoughtTokens}, total={selectedRecord.totalTokens}
                  {selectedRecord.totalDurationMs !== undefined
                    ? ` · Time: ${(selectedRecord.totalDurationMs / 1000).toFixed(1)}s`
                    : ''}
                </p>

                {selectedRecord.modelChain.length > 0 && (
                  <p>Model chain: {selectedRecord.modelChain.join(' -> ')}</p>
                )}

                {selectedRecord.switchReasons.length > 0 && (
                  <p className="text-amber-600 dark:text-amber-400">
                    Switches: {selectedRecord.switchReasons.join(' · ')}
                  </p>
                )}

                {selectedRecord.lastError && (
                  <p className="text-rose-500 dark:text-rose-400">
                    Error{selectedRecord.errorClass ? ` (${selectedRecord.errorClass})` : ''}: {selectedRecord.lastError}
                  </p>
                )}

                {/* Per-call timeline */}
                {selectedRecord.callTimeline.length > 0 && (
                  <div className="pt-2 border-t border-[var(--jx-border)] space-y-2">
                    <p className="text-[11px] font-semibold text-[var(--jx-text-3)]">
                      Per-call timeline ({selectedRecord.callTimeline.length})
                    </p>
                    {selectedRecord.callTimeline.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 text-[11px] leading-relaxed space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-semibold text-[var(--jx-text)]">
                            [{c.stage || c.label}] {c.model}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              c.status === 'ok' || c.status === 'salvaged'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {c.status.toUpperCase()}
                          </span>
                        </div>
                        <p className="tabular-nums text-[var(--jx-text-2)]">
                          request sent: {c.requestSent ? 'yes' : 'no'} · HTTP: {c.httpStatus ?? '—'} · headers: {c.headersMs !== undefined ? `${c.headersMs}ms` : '—'} · first data: {c.firstDataMs !== undefined ? `${c.firstDataMs}ms` : '—'} · total: {c.durationMs}ms
                        </p>
                        <p className="tabular-nums text-[var(--jx-text-2)]">
                          finish: {c.finishReason} · tokens: {c.promptTokens} -&gt; {c.outputTokens}
                          {c.maxOutputTokens !== undefined ? `/${c.maxOutputTokens}` : ''}
                          {c.thoughtTokens > 0 ? ` (th ${c.thoughtTokens})` : ''} · parse: {c.parseStatus}
                          {c.jsonErrorPosition !== undefined ? ` (pos ${c.jsonErrorPosition})` : ''}
                        </p>
                        <p className="tabular-nums text-[var(--jx-text-3)]">
                          retries: {c.retries} · switches: {c.switches} · fallback used: {c.usedFallback ? 'yes' : 'no'}
                          {c.thinkingAdjusted ? ' · thinking setting adjusted' : ''}
                          {c.timeoutPhase ? ` · timeoutPhase=${c.timeoutPhase}` : ''}
                          {c.sawOverload ? ' · 503 overload' : ''}
                        </p>
                        {c.error && (
                          <p className="text-rose-500 dark:text-rose-400">err: {c.error}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Per-scene layout/transition/motion telemetry */}
                {selectedRecord.sceneTelemetry && selectedRecord.sceneTelemetry.length > 0 && (
                  <div className="pt-2 border-t border-[var(--jx-border)] space-y-1.5">
                    <p className="text-[11px] font-semibold text-[var(--jx-text-3)]">
                      Scene telemetry ({selectedRecord.sceneTelemetry.length} scenes)
                    </p>
                    <p className="text-[11px] text-[var(--jx-text-2)] tabular-nums">
                      {(selectedRecord.layoutMaxRepeatStreak ?? 1) >= 2
                        ? `layout repeated ${selectedRecord.layoutMaxRepeatStreak} times in a row`
                        : 'layout repeated 0 times in a row'}{' '}
                      · scenes using only opacity transitions:{' '}
                      {selectedRecord.opacityOnlyScenesCount ?? 0}/
                      {selectedRecord.sceneTelemetry.length}
                      {selectedRecord.planTokensPerScene !== undefined
                        ? ` · plan tok/scene: ${selectedRecord.planTokensPerScene}`
                        : ''}
                    </p>
                    {selectedRecord.apiHelpersCalled && (
                      <p className="text-[10px] text-[var(--jx-text-3)]">
                        Helpers called:{' '}
                        {selectedRecord.apiHelpersCalled.length > 0
                          ? selectedRecord.apiHelpersCalled.join(', ')
                          : 'none'}
                      </p>
                    )}
                    <div className="space-y-1 max-h-[160px] overflow-y-auto">
                      {selectedRecord.sceneTelemetry.map((sc) => (
                        <div
                          key={sc.sceneId}
                          className="rounded bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2 py-1 text-[10px] text-[var(--jx-text-2)]"
                        >
                          <span className="font-semibold text-[var(--jx-text)]">{sc.sceneId}</span>
                          {' · '}layout={sc.layout} · cam={sc.camera} · in={sc.transitionIn} · out={sc.transitionOut} · motion={sc.motion}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Extended engine telemetry when viewing active session report */}
                {lastGenerationReport &&
                  (selectedRecord.id === inspectorRecords[0]?.id ||
                    lastGenerationReport.createdAt === selectedRecord.createdAt) && (
                    <div className="pt-2 border-t border-[var(--jx-border)] space-y-1 text-[11px] text-[var(--jx-text-3)]">
                      {lastGenerationReport.beatCount !== undefined && (
                        <p>
                          Script beats: {lastGenerationReport.coveredBeatCount ?? 0}/
                          {lastGenerationReport.beatCount} ({lastGenerationReport.beatCoveragePct ?? 100}%) · Segments:{' '}
                          {lastGenerationReport.segmentCount ?? 1}
                        </p>
                      )}
                      {(lastGenerationReport.artCatalogHits !== undefined ||
                        lastGenerationReport.writerCodeChars !== undefined) && (
                        <p>
                          Art hits: {lastGenerationReport.artCatalogHits ?? 0} · Custom specs:{' '}
                          {lastGenerationReport.artCustomSpecsCount ?? 0} · Writer chars:{' '}
                          {lastGenerationReport.writerCodeChars ?? 0} · Truncations:{' '}
                          {lastGenerationReport.codeTruncationCount ?? 0}
                        </p>
                      )}
                    </div>
                  )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Engine Self-test, Sample Video, Visual Metrics */}
      <div className="pt-4 border-t border-[var(--jx-border)] space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleRunEngineSelfTest()}
            disabled={runningSelfTest}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
          >
            {runningSelfTest && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{runningSelfTest ? 'Running self-test...' : 'Engine self-test'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleOpenSampleVideo()}
            disabled={openingSample}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
          >
            {openingSample && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{openingSample ? 'Compiling sample...' : 'Open sample video'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRunVisualMetrics()}
            disabled={runningVisualMetrics}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60"
          >
            {runningVisualMetrics ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <BarChart3 className="w-4 h-4 text-[var(--jx-accent)]" />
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
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-3 text-xs font-mono text-[var(--jx-text)]">
            <p className="font-sans font-semibold">
              Visual Metrics — BEFORE vs AFTER ({visualMetrics.timeMs}ms · look={visualMetrics.activeLookId})
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-3)]">
                    <th className="py-1.5 pr-3">Metric</th>
                    <th className="py-1.5 pr-3">BEFORE</th>
                    <th className="py-1.5 pr-3">AFTER</th>
                    <th className="py-1.5">Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--jx-border)]">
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

            <div className="pt-2 border-t border-[var(--jx-border)] space-y-1 text-[11px]">
              <p className="font-sans font-semibold text-[var(--jx-text-2)]">Per-aspect summary</p>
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
              <div className="pt-2 border-t border-[var(--jx-border)] overflow-x-auto">
                <p className="font-sans font-semibold text-[11px] text-[var(--jx-text-2)] mb-1">
                  Per-shot ({visualMetrics.aspects[0].aspect})
                </p>
                <table className="w-full text-left text-[10px] border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-3)]">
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
                  <tbody className="divide-y divide-[var(--jx-border)]">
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

        {/* Live 10-topic benchmark */}
        <div className="pt-4 border-t border-[var(--jx-border)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[var(--jx-text-2)]">
                Live 10-topic benchmark (5 BN + 5 EN)
              </p>
              <p className="text-[11px] text-[var(--jx-text-3)]">
                Notice: sends live Gemini API requests and consumes tokens across 10 topics.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!runningBenchmark ? (
                <button
                  type="button"
                  onClick={() => void handleRunLiveBenchmark()}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-semibold hover:opacity-90"
                >
                  Run benchmark (10 topics)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => benchmarkAbortRef.current?.abort()}
                  className="min-h-[44px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:opacity-90"
                >
                  Cancel ({benchmarkProgress ? `${benchmarkProgress.current}/${benchmarkProgress.total}` : '...'})
                </button>
              )}
              {benchmarkSummary && !runningBenchmark && (
                <>
                  <button
                    type="button"
                    onClick={handleSaveBenchmarkBaseline}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-medium hover:opacity-90"
                  >
                    Save baseline
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyBenchmarkResults()}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy results</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {runningBenchmark && benchmarkProgress && (
            <p className="text-xs font-mono text-[var(--jx-text-2)]">
              Running {benchmarkProgress.current}/{benchmarkProgress.total}: {benchmarkProgress.label}...
            </p>
          )}

          {benchmarkSummary && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-[11px] font-mono text-[var(--jx-text)] space-y-2">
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
                <p className="text-[var(--jx-text-3)]">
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
            <div className="overflow-x-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5">
              <table className="w-full text-left text-[10px] font-mono border-collapse text-[var(--jx-text)]">
                <thead>
                  <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-3)]">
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
                <tbody className="divide-y divide-[var(--jx-border)]">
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
  );
}
