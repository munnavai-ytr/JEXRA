'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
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
  const settings = useAppStore((s) => s.settings);
  const models = useAppStore((s) => s.models);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const draft = useAppStore((s) => s.draft);
  const lastSaveError = useAppStore((s) => s.lastSaveError);
  const lastExportError = useAppStore((s) => s.lastExportError);
  const lastGenerationReport = useAppStore((s) => s.lastGenerationReport);
  const setLastExportError = useAppStore((s) => s.setLastExportError);
  const setLastGenerationReport = useAppStore((s) => s.setLastGenerationReport);
  const addToast = useAppStore((s) => s.addToast);

  const diagAbortRef = useRef<AbortController | null>(null);
  const aiDiagAbortRef = useRef<AbortController | null>(null);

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

                {/* Director's notes */}
                {(selectedRecord.directorNotes ||
                  selectedRecord.renderMode ||
                  selectedRecord.threeFallbackUsed) && (
                  <div className="pt-2 border-t border-[var(--jx-border)] space-y-1.5">
                    <p className="text-[11px] font-semibold text-[var(--jx-text-3)]">
                      Director&apos;s notes
                    </p>
                    {(selectedRecord.renderMode || selectedRecord.directorNotes?.renderMode) && (
                      <p className="text-[11px] text-[var(--jx-text-2)]">
                        Render mode:{' '}
                        {(selectedRecord.renderMode || selectedRecord.directorNotes?.renderMode) === '3d'
                          ? '3D'
                          : 'Flat 2D'}
                        {(selectedRecord.renderModeReason || selectedRecord.directorNotes?.renderModeReason)
                          ? ` — ${selectedRecord.renderModeReason || selectedRecord.directorNotes?.renderModeReason}`
                          : ''}
                      </p>
                    )}
                    {selectedRecord.threeFallbackUsed && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        Used flat 2D for this video
                        {selectedRecord.threeFallbackReason
                          ? ` (${selectedRecord.threeFallbackReason})`
                          : ''}
                      </p>
                    )}
                    {selectedRecord.directorNotes?.treatment && (
                      <p className="text-[11px] text-[var(--jx-text-2)]">
                        Treatment: {selectedRecord.directorNotes.treatment.look || 'default'} look
                        {selectedRecord.directorNotes.treatment.concept
                          ? ` · ${selectedRecord.directorNotes.treatment.concept}`
                          : ''}
                        {selectedRecord.directorNotes.treatment.visualMetaphor
                          ? ` · ${selectedRecord.directorNotes.treatment.visualMetaphor}`
                          : ''}
                        {selectedRecord.directorNotes.treatment.pacing
                          ? ` · ${selectedRecord.directorNotes.treatment.pacing}`
                          : ''}
                      </p>
                    )}
                    {selectedRecord.directorNotes?.stageSummaries && (
                      <div className="space-y-0.5 text-[10px] text-[var(--jx-text-3)]">
                        {(['understand', 'direct', 'storyboard', 'build', 'polish'] as const).map((k) => {
                          const line = selectedRecord.directorNotes?.stageSummaries?.[k];
                          return line ? <p key={k}>{line}</p> : null;
                        })}
                      </div>
                    )}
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
                      {lastGenerationReport.writerCodeChars !== undefined && (
                        <p>
                          Writer chars: {lastGenerationReport.writerCodeChars} · Truncations:{' '}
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
    </div>
  );
}
