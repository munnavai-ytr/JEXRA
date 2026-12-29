'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  Mic,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import type { DirectorStage } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  describePostBuildVoiceStage,
  type PostBuildVoiceStage,
} from '@/lib/newProject/postBuildVoice';
import type { VoiceChoiceMode } from '@/lib/newProject/voiceChoice';
import { PlanErrorCard, type PlanErrorCardData } from './PlanErrorCard';

export interface SceneBuildStatusRow {
  beatId: string;
  stage: DirectorStage;
}

interface BuildStepProps {
  plan: VideoPlan;
  sceneStatuses: Record<string, DirectorStage>;
  building: boolean;
  voiceStage?: PostBuildVoiceStage;
  voiceMode?: VoiceChoiceMode;
  callsUsed: number;
  maxCalls: number;
  startedAt: number | null;
  modelName: string | null;
  retryNotice: string | null;
  error: PlanErrorCardData | null;
  completedCount: number;
  onCancel: () => void;
  onRetryRemaining: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
  onBackToPlan: () => void;
}

const STAGE_LABEL: Record<DirectorStage, string> = {
  waiting: 'Waiting',
  designing: 'Designing',
  repairing: 'Repairing',
  fallback: 'Simple scene',
  done: 'Ready',
};

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function BuildStep({
  plan,
  sceneStatuses,
  building,
  voiceStage = 'idle',
  voiceMode = 'ai',
  callsUsed,
  maxCalls,
  startedAt,
  modelName,
  retryNotice,
  error,
  completedCount,
  onCancel,
  onRetryRemaining,
  onOpenModelPicker,
  onSwitchModel,
  onBackToPlan,
}: BuildStepProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const isVoiceRunning =
    voiceStage === 'generating' ||
    voiceStage === 'aligning' ||
    voiceStage === 'matching';
  const activeWork = building || isVoiceRunning;

  useEffect(() => {
    if (!activeWork || !startedAt) return;
    const tick = () => setElapsedMs(Date.now() - startedAt);
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [activeWork, startedAt]);

  const totalScenes = plan.beats.length;
  const doneScenes = plan.beats.filter((b) => {
    const st = sceneStatuses[b.id];
    return st === 'done' || st === 'fallback';
  }).length;
  const progressPct = totalScenes > 0 ? Math.min(100, (doneScenes / totalScenes) * 100) : 0;
  const voiceStatusText = isVoiceRunning
    ? describePostBuildVoiceStage(voiceStage, voiceMode)
    : '';

  return (
    <section
      aria-label="Building video scenes"
      className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h2 className="text-base sm:text-lg font-display font-bold text-[var(--jx-text)]">
            {isVoiceRunning
              ? 'Finishing voice & captions'
              : building
                ? 'Building your video'
                : error
                  ? 'Build paused'
                  : 'Build stopped'}
          </h2>
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
            {isVoiceRunning
              ? voiceStatusText
              : building
                ? 'Designing each scene as 3D data in your browser.'
                : completedCount > 0
                  ? `${completedCount} of ${totalScenes} scene(s) are already saved for this session.`
                  : 'No scenes finished yet.'}
          </p>
        </div>

        {activeWork && (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0"
          >
            <X className="w-4 h-4" />
            <span>Cancel</span>
          </button>
        )}
      </div>

      {/* Progress Bar + Meta */}
      <div className="space-y-2">
        <div className="h-2.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
          <div
            className="h-full w-full origin-left rounded-full bg-[var(--jx-accent)] transition-transform duration-200 ease-linear"
            style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[var(--jx-text-2)]">
          <span>
            {doneScenes} / {totalScenes} scenes
          </span>
          <span>
            {callsUsed} / {maxCalls} AI calls
          </span>
          <span>{formatElapsed(elapsedMs)}</span>
          {modelName && (
            <span className="truncate max-w-[180px] text-[var(--jx-text-3)]">{modelName}</span>
          )}
        </div>
      </div>

      {/* Automatic post-build voice stage row */}
      {isVoiceRunning && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-[var(--jx-accent)]/8 border border-[var(--jx-accent)]/35 px-3.5 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Mic className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-[var(--jx-text)] truncate">
                {voiceStatusText}
              </p>
              <p className="text-[11px] text-[var(--jx-text-2)]">
                Syncing audio and word timings before opening Preview
              </p>
            </div>
          </div>
          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)] shrink-0" />
        </div>
      )}

      {/* Retry notice */}
      {retryNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 inline-flex items-center gap-2 w-full"
        >
          <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
          <span className="break-words">{retryNotice}</span>
        </div>
      )}

      {/* Error banner */}
      {!activeWork && error && (
        <PlanErrorCard
          error={error}
          onRetry={onRetryRemaining}
          onOpenModelPicker={onOpenModelPicker}
          onSwitchModel={onSwitchModel}
          onDismiss={onBackToPlan}
        />
      )}

      {/* Per-scene rows */}
      <ul className="space-y-2">
        {plan.beats.map((beat, idx) => {
          const stage: DirectorStage = sceneStatuses[beat.id] ?? 'waiting';
          const isActive = stage === 'designing' || stage === 'repairing';
          return (
            <li
              key={beat.id}
              style={idx < 8 ? ({ '--i': idx } as React.CSSProperties) : undefined}
              className={`${
                idx < 8 ? 'jx-stagger ' : ''
              }rounded-xl border px-3.5 py-3 flex items-center justify-between gap-3 transition-colors duration-150 ${
                isActive
                  ? 'bg-[var(--jx-accent)]/8 border-[var(--jx-accent)]/35'
                  : stage === 'done'
                    ? 'bg-emerald-500/5 border-emerald-500/20'
                    : stage === 'fallback'
                      ? 'bg-amber-500/5 border-amber-500/25'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[11px] font-mono text-[var(--jx-text-2)] shrink-0">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-[var(--jx-text)] truncate">
                    {beat.title}
                  </p>
                  <p className="text-[11px] font-mono text-[var(--jx-text-3)]">
                    {beat.seconds.toFixed(1)}s
                  </p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold shrink-0 ${
                  stage === 'done'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : stage === 'fallback'
                      ? 'text-amber-600 dark:text-amber-400'
                      : isActive
                        ? 'text-[var(--jx-accent)]'
                        : 'text-[var(--jx-text-3)]'
                }`}
              >
                {stage === 'waiting' && <Clock className="w-3.5 h-3.5" />}
                {stage === 'designing' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {stage === 'repairing' && <Wrench className="w-3.5 h-3.5" />}
                {stage === 'fallback' && <AlertTriangle className="w-3.5 h-3.5 jx-pop" />}
                {stage === 'done' && <CheckCircle2 className="w-3.5 h-3.5 jx-pop" />}
                <span>{STAGE_LABEL[stage]}</span>
              </span>
            </li>
          );
        })}
      </ul>

      {/* Recovery actions when paused/stopped */}
      {!activeWork && (
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="button"
            onClick={onRetryRemaining}
            className="min-h-[46px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            <span>
              {completedCount > 0 && completedCount < totalScenes
                ? `Resume remaining (${totalScenes - completedCount})`
                : 'Try again'}
            </span>
          </button>
          <button
            type="button"
            onClick={onBackToPlan}
            className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to plan</span>
          </button>
        </div>
      )}
    </section>
  );
}
