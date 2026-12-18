'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Sparkles, X } from 'lucide-react';
import { generateShortSpec } from '@/lib/shortkit/llm/generate';
import {
  clearKey,
  getKey,
  getModel,
  isRemembered,
  setKey,
  setModel,
} from '@/lib/shortkit/llm/keyStore';
import {
  listModels,
  LlmError,
  testKeyAndModel,
  type OpenRouterModel,
} from '@/lib/shortkit/llm/openrouter';
import { SET_LIST } from '@/lib/shortkit/engine/sets/registry';
import { compileSpec, type CompileReport } from '@/lib/shortkit/spec/compile';
import { SpecError, type SpecIssue } from '@/lib/shortkit/spec/issues';
import { normalizeSpec } from '@/lib/shortkit/spec/normalize';
import { SAMPLE_SPECS } from '@/lib/shortkit/spec/samples';
import { parseSpec, type ShortSpec } from '@/lib/shortkit/spec/schema';
import { clearSpec, loadSpec, saveSpec } from '@/lib/shortkit/spec/storage';
import { validateSpec } from '@/lib/shortkit/spec/validate';
import { OpenRouterPanel } from './OpenRouterPanel';
import { ScriptPreviewPanel } from './ScriptPreviewPanel';

const DURATION_OPTIONS = [10, 15, 20, 25, 30] as const;

export function ScriptLab() {
  const router = useRouter();
  const abortRef = useRef<AbortController | null>(null);

  const [apiKey, setApiKeyState] = useState<string>(() => getKey());
  const [rememberKey, setRememberKeyState] = useState<boolean>(() => isRemembered());
  const [modelId, setModelIdState] = useState<string>(() => getModel());
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState<boolean>(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState<boolean>(false);
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [idea, setIdea] = useState<string>('');
  const [seconds, setSeconds] = useState<number>(20);
  const [language, setLanguage] = useState<'en' | 'bn'>('en');
  const [preferredSetId, setPreferredSetId] = useState<string>('auto');
  const [note, setNote] = useState<string>('');

  const [busy, setBusy] = useState<boolean>(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<number | null>(null);

  const [spec, setSpec] = useState<ShortSpec | null>(null);
  const [report, setReport] = useState<CompileReport | null>(null);
  const [issues, setIssues] = useState<SpecIssue[]>([]);
  const [rawJson, setRawJson] = useState<string>('');

  const applyAndCompileSpec = useCallback((candidate: unknown, usedAttempts: number | null = null) => {
    const parsed = parseSpec(candidate);
    if (!parsed.ok) {
      setSpec(null);
      setReport(null);
      setIssues(parsed.issues);
      setAttempts(usedAttempts);
      return false;
    }

    const { spec: normSpec, fixed } = normalizeSpec(parsed.spec);
    const valIssues = validateSpec(normSpec);
    const errors = valIssues.filter((i) => i.severity === 'error');
    const warnings = valIssues.filter((i) => i.severity === 'warning');

    setSpec(normSpec);
    setRawJson(JSON.stringify(normSpec, null, 2));
    setAttempts(usedAttempts);

    if (errors.length > 0) {
      setReport(null);
      setIssues([...errors, ...warnings, ...fixed]);
      return false;
    }

    try {
      const compiled = compileSpec(normSpec);
      setReport(compiled.report);
      setIssues([...compiled.report.warnings, ...compiled.report.fixed]);
      saveSpec(normSpec);
      return true;
    } catch (err) {
      setReport(null);
      if (err instanceof SpecError) {
        setIssues([...err.issues, ...warnings, ...fixed]);
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
      return false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const stored = loadSpec();
      if (stored && stored.ok) {
        applyAndCompileSpec(stored.spec, null);
      } else if (stored && !stored.ok) {
        setErrorMsg(stored.error);
      }
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [applyAndCompileSpec]);

  const handleApiKeyChange = (next: string) => {
    setApiKeyState(next);
    setKey(next, rememberKey);
    setKeyTestResult(null);
  };

  const handleRememberChange = (next: boolean) => {
    setRememberKeyState(next);
    setKey(apiKey, next);
  };

  const handleClearKey = () => {
    clearKey();
    setApiKeyState('');
    setRememberKeyState(false);
    setKeyTestResult(null);
  };

  const handleModelChange = (next: string) => {
    setModelIdState(next);
    setModel(next);
    setKeyTestResult(null);
  };

  const handleTestKey = async () => {
    if (busy || testingKey) return;
    if (!apiKey.trim()) {
      setKeyTestResult({ ok: false, message: 'Enter your OpenRouter API key first.' });
      return;
    }
    if (!modelId.trim()) {
      setKeyTestResult({ ok: false, message: 'Select or enter a model ID first.' });
      return;
    }
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const res = await testKeyAndModel({ key: apiKey, model: modelId });
      setKeyTestResult({ ok: true, message: `Key works (${res.model})` });
    } catch (err) {
      setKeyTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingKey(false);
    }
  };

  const handleRefreshModels = async () => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const list = await listModels({ forceRefresh: models.length > 0 });
      setModels(list);
      if (!modelId && list.length > 0) {
        const defaultPick = list.find((m) => m.isFree) ?? list[0];
        handleModelChange(defaultPick.id);
      }
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : String(err));
    } finally {
      setModelsLoading(false);
    }
  };

  const handleLoadSample = (sample: ShortSpec) => {
    setErrorMsg(null);
    setStatusLine(`Loaded sample "${sample.title}".`);
    applyAndCompileSpec(sample, null);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!idea.trim()) {
      setErrorMsg('Write a short story idea first.');
      return;
    }
    if (!apiKey.trim()) {
      setErrorMsg('Enter your OpenRouter API key above first.');
      return;
    }
    if (!modelId.trim()) {
      setErrorMsg('Select or enter an OpenRouter model ID first.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setErrorMsg(null);
    setIssues([]);
    setStatusLine('Starting generation…');

    try {
      const result = await generateShortSpec({
        key: apiKey,
        model: modelId,
        idea,
        seconds,
        language,
        preferredSetId,
        note,
        signal: controller.signal,
        onProgress: (stage, attempt, detail) => {
          setStatusLine(detail ?? `${stage} (attempt ${attempt})…`);
        },
      });
      setSpec(result.spec);
      setReport(result.report);
      setRawJson(result.rawJson);
      setAttempts(result.attempts);
      setIssues([...result.report.warnings, ...result.report.fixed]);
      saveSpec(result.spec);
      setStatusLine(`Generated & compiled cleanly in ${result.attempts} turn${result.attempts > 1 ? 's' : ''}.`);
    } catch (err) {
      if (err instanceof LlmError && err.kind === 'abort') {
        setStatusLine('Cancelled.');
      } else if (err instanceof SpecError) {
        setIssues(err.issues);
        setErrorMsg(err.message);
        setStatusLine(null);
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setStatusLine(null);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setBusy(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleValidateRawJson = () => {
    setErrorMsg(null);
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const ok = applyAndCompileSpec(parsed, null);
      setStatusLine(ok ? 'Validated & compiled JSON.' : 'JSON has validation errors.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid JSON syntax.');
    }
  };

  const handleOpenInEngine = () => {
    if (!spec) return;
    if (!saveSpec(spec)) {
      setErrorMsg('Failed to save ShortSpec in browser storage (size limit 100 KB).');
      return;
    }
    router.push('/studio-test');
  };

  const handleClearStored = () => {
    clearSpec();
    setSpec(null);
    setReport(null);
    setIssues([]);
    setRawJson('');
    setAttempts(null);
    setStatusLine('Cleared stored generated script.');
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 space-y-4">
      <header className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-display font-bold text-[var(--jx-text)]">
            Script Lab
          </h1>
          <Link
            href="/studio-test"
            className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-1.5 text-xs font-semibold text-[var(--jx-text)] hover:opacity-90 shrink-0"
          >
            ← Engine test
          </Link>
        </div>
        <p className="text-xs text-[var(--jx-text-2)]">
          Turn a one-line idea into a validated 3D ShortSpec via your OpenRouter key.
        </p>
      </header>

      <OpenRouterPanel
        apiKey={apiKey}
        rememberKey={rememberKey}
        modelId={modelId}
        models={models}
        modelsLoading={modelsLoading}
        modelsError={modelsError}
        testingKey={testingKey}
        keyTestResult={keyTestResult}
        disabled={busy}
        onApiKeyChange={handleApiKeyChange}
        onRememberChange={handleRememberChange}
        onClearKey={handleClearKey}
        onModelChange={handleModelChange}
        onRefreshModels={handleRefreshModels}
        onTestKey={handleTestKey}
      />

      {/* Built-in samples (no LLM required) */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
          Built-in Samples (No key needed)
        </div>
        <div className="grid grid-cols-3 gap-2">
          {SAMPLE_SPECS.map((s) => (
            <button
              key={s.title}
              type="button"
              disabled={busy}
              onClick={() => handleLoadSample(s)}
              className="min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2 py-1.5 text-[11px] font-semibold text-[var(--jx-text)] truncate disabled:opacity-50"
            >
              {s.title}
            </button>
          ))}
        </div>
      </section>

      {/* Idea Form */}
      <form
        onSubmit={handleGenerate}
        className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3"
      >
        <div className="space-y-1.5">
          <label htmlFor="story-idea" className="block text-xs font-medium text-[var(--jx-text)]">
            Story Idea
          </label>
          <textarea
            id="story-idea"
            rows={3}
            value={idea}
            disabled={busy}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="e.g. A sleepy detective catches a runaway cat on the night bakery street — or গল্পের আইডিয়া বাংলায় লিখুন..."
            className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)] disabled:opacity-50"
          />
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[var(--jx-text-2)]">Duration (seconds)</div>
          <div className="grid grid-cols-5 gap-1.5">
            {DURATION_OPTIONS.map((sec) => (
              <button
                key={sec}
                type="button"
                disabled={busy}
                onClick={() => setSeconds(sec)}
                className={`min-h-[36px] rounded-xl text-xs font-mono font-semibold border transition-colors disabled:opacity-50 ${
                  seconds === sec
                    ? 'jexra-gradient border-transparent'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--jx-text-2)]">Language</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'en', label: 'English' },
                  { id: 'bn', label: 'বাংলা' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={busy}
                  onClick={() => setLanguage(item.id)}
                  className={`min-h-[36px] rounded-xl text-xs font-semibold border transition-colors disabled:opacity-50 ${
                    language === item.id
                      ? 'jexra-gradient border-transparent'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="preferred-set"
              className="block text-xs font-medium text-[var(--jx-text-2)]"
            >
              3D Set
            </label>
            <select
              id="preferred-set"
              value={preferredSetId}
              disabled={busy}
              onChange={(e) => setPreferredSetId(e.target.value)}
              className="w-full min-h-[36px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 text-xs font-medium text-[var(--jx-text)] focus:outline-none disabled:opacity-50"
            >
              <option value="auto">Auto pick</option>
              {SET_LIST.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="story-note" className="block text-xs font-medium text-[var(--jx-text-2)]">
            Optional note (tone, twist, or focus)
          </label>
          <input
            id="story-note"
            type="text"
            value={note}
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. funny ending, whip cut on surprise"
            className="w-full min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-1.5 text-xs text-[var(--jx-text)] focus:outline-none disabled:opacity-50"
          />
        </div>

        <div className="flex items-center gap-2 pt-1">
          {busy ? (
            <button
              type="button"
              onClick={handleCancel}
              className="w-full min-h-[42px] rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-600 dark:text-red-400 inline-flex items-center justify-center gap-2"
            >
              <X className="w-4 h-4" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl jexra-gradient px-4 py-2 text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate ShortSpec</span>
            </button>
          )}
        </div>

        {statusLine && (
          <div className="flex items-center gap-2 text-xs font-mono text-[var(--jx-text-2)]">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
            <span>{statusLine}</span>
          </div>
        )}
      </form>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-400 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="break-words">{errorMsg}</div>
        </div>
      )}

      <ScriptPreviewPanel
        spec={spec}
        report={report}
        issues={issues}
        rawJson={rawJson}
        attempts={attempts}
        busy={busy}
        onRawJsonChange={setRawJson}
        onValidateRawJson={handleValidateRawJson}
        onOpenInEngine={handleOpenInEngine}
        onClearStored={handleClearStored}
      />
    </div>
  );
}
