'use client';

import { useState } from 'react';
import { AlertTriangle, Check, Circle, Info, Sparkles } from 'lucide-react';
import type { ChangeExecutionStep, ChangePlan, EditIntent } from '@/lib/edit';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { PlanErrorCard, type PlanErrorCardData } from './PlanErrorCard';

export type ChangeSheetState =
  | {
      phase: 'routing';
      requestText: string;
    }
  | {
      phase: 'clarify';
      requestText: string;
      intent: EditIntent;
    }
  | {
      phase: 'confirm';
      requestText?: string;
      intent: EditIntent;
      plan: ChangePlan;
      destructive?: boolean;
    }
  | {
      phase: 'applying';
      title: string;
      requestText?: string;
      steps: ChangeExecutionStep[];
      activeStepIndex: number;
      completedSteps: number;
      statusDetail?: string;
      retryNotice?: string | null;
    }
  | {
      phase: 'error';
      title: string;
      error: PlanErrorCardData;
      completedSteps: number;
    };

interface ChangeSheetProps {
  state: ChangeSheetState | null;
  onClose: () => void;
  onCancelActive: () => void;
  onEditRequest: (requestText: string) => void;
  onClarifyAnswer: (answer: string) => void;
  onApply: () => void;
  onRetry: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
}

export function ChangeSheet({
  state,
  onClose,
  onCancelActive,
  onEditRequest,
  onClarifyAnswer,
  onApply,
  onRetry,
  onOpenModelPicker,
  onSwitchModel,
}: ChangeSheetProps) {
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [freeAnswer, setFreeAnswer] = useState<string>('');

  const isBusy = state?.phase === 'routing' || state?.phase === 'applying';
  const title = (() => {
    if (!state) return 'Change';
    switch (state.phase) {
      case 'routing':
        return 'Understanding your change';
      case 'clarify':
        return 'Quick question';
      case 'confirm':
        return state.plan.title;
      case 'applying':
        return state.title;
      case 'error':
        return state.title;
    }
  })();

  const handleCloseAttempt = () => {
    if (isBusy) return;
    setSelectedOption('');
    setFreeAnswer('');
    onClose();
  };

  const renderQuote = (text?: string) => {
    if (!text) return null;
    return (
      <blockquote className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-xs text-[var(--jx-text-2)] italic leading-relaxed">
        &ldquo;{text}&rdquo;
      </blockquote>
    );
  };

  const clarifyAnswer = (freeAnswer.trim() || selectedOption).trim();

  const renderFooter = () => {
    if (!state) return null;
    if (state.phase === 'routing' || state.phase === 'applying') {
      return (
        <button
          type="button"
          onClick={onCancelActive}
          className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
        >
          Cancel
        </button>
      );
    }

    if (state.phase === 'clarify') {
      return (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCloseAttempt}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!clarifyAnswer}
              onClick={() => {
                if (!clarifyAnswer) return;
                const ans = clarifyAnswer;
                setSelectedOption('');
                setFreeAnswer('');
                onClarifyAnswer(ans);
              }}
              className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold disabled:opacity-45"
            >
              Continue
            </button>
          </div>
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                const prev = state.requestText;
                setSelectedOption('');
                setFreeAnswer('');
                onEditRequest(prev);
              }}
              className="min-h-[36px] px-2 text-xs font-medium text-[var(--jx-text-2)] underline underline-offset-2"
            >
              Edit my request
            </button>
          </div>
        </div>
      );
    }

    if (state.phase === 'confirm') {
      if (state.plan.blocked) {
        return (
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleCloseAttempt}
              className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)]"
            >
              Close
            </button>
            {state.requestText && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => onEditRequest(state.requestText!)}
                  className="min-h-[36px] px-2 text-xs font-medium text-[var(--jx-text-2)] underline underline-offset-2"
                >
                  Edit my request
                </button>
              </div>
            )}
          </div>
        );
      }

      return (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCloseAttempt}
              className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onApply}
              className={`min-h-[46px] rounded-xl text-sm font-semibold ${
                state.destructive ? 'bg-rose-600 text-white' : 'jexra-gradient'
              }`}
            >
              Apply
            </button>
          </div>
          {state.requestText && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => onEditRequest(state.requestText!)}
                className="min-h-[36px] px-2 text-xs font-medium text-[var(--jx-text-2)] underline underline-offset-2"
              >
                Edit my request
              </button>
            </div>
          )}
        </div>
      );
    }

    // error
    return (
      <button
        type="button"
        onClick={handleCloseAttempt}
        className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
      >
        Close
      </button>
    );
  };

  return (
    <BottomSheetFrame
      open={state !== null}
      title={title}
      busy={isBusy}
      maxWidthClass="max-w-md"
      onClose={handleCloseAttempt}
      footer={renderFooter()}
    >
      {state?.phase === 'routing' && (
        <div className="space-y-3">
          {renderQuote(state.requestText)}
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 flex items-center gap-2.5 text-xs text-[var(--jx-text-2)]">
            <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <span>Reading your request and picking the safest steps…</span>
          </div>
        </div>
      )}

      {state?.phase === 'clarify' && (
        <div className="space-y-3">
          {renderQuote(state.requestText)}
          <p className="text-sm font-medium text-[var(--jx-text)] leading-relaxed">
            {state.intent.question || 'Which change did you mean?'}
          </p>

          {state.intent.options && state.intent.options.length > 0 && (
            <div className="space-y-1.5">
              {state.intent.options.map((opt) => {
                const active = selectedOption === opt && !freeAnswer.trim();
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      setSelectedOption(opt);
                      setFreeAnswer('');
                    }}
                    className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-xs sm:text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-text)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          )}

          <div className="space-y-1">
            <label
              htmlFor="jx-clarify-free"
              className="block text-[11px] font-medium text-[var(--jx-text-3)]"
            >
              Or add a short answer (optional)
            </label>
            <input
              id="jx-clarify-free"
              type="text"
              maxLength={200}
              value={freeAnswer}
              onChange={(e) => setFreeAnswer(e.target.value)}
              placeholder="Write what you prefer…"
              className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs sm:text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>
        </div>
      )}

      {state?.phase === 'confirm' && (
        <div className="space-y-3">
          {renderQuote(state.requestText)}

          {state.plan.blocked ? (
            <div
              role="alert"
              className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 flex items-start gap-2.5"
            >
              <Info className="w-4 h-4 text-[var(--jx-accent)] shrink-0 mt-0.5" />
              <p className="text-xs sm:text-sm text-[var(--jx-text)] leading-relaxed">
                {state.plan.blockedReason || state.plan.summaryLine}
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  What I&apos;ll do
                </p>
                <ul className="space-y-1.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3">
                  {state.plan.steps.map((step, i) => (
                    <li
                      key={`${step}-${i}`}
                      className="text-xs sm:text-sm text-[var(--jx-text)] flex items-start gap-2 leading-relaxed"
                    >
                      <span className="text-[var(--jx-accent)] font-bold shrink-0">•</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 space-y-0.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  Cost
                </p>
                <p className="text-xs font-mono text-[var(--jx-text)]">
                  {state.plan.aiCallsText}
                </p>
                <p className="text-[11px] font-mono text-[var(--jx-text-2)]">
                  {state.plan.voiceCostText}
                </p>
              </div>

              {state.plan.warnings.length > 0 && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 space-y-1">
                  {state.plan.warnings.map((w, i) => (
                    <div key={`${w}-${i}`} className="flex items-start gap-2 text-xs text-[var(--jx-text)]">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {state?.phase === 'applying' && (
        <div className="space-y-3">
          {renderQuote(state.requestText)}

          <div className="space-y-1.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3">
            {state.steps.map((step, idx) => {
              const done = idx < state.completedSteps;
              const current = idx === state.activeStepIndex;
              return (
                <div
                  key={`${step.kind}-${step.beatId ?? idx}`}
                  className="flex items-center gap-2.5 text-xs sm:text-sm py-0.5"
                >
                  {done ? (
                    <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : current ? (
                    <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                  )}
                  <span
                    className={
                      done
                        ? 'text-[var(--jx-text-2)]'
                        : current
                          ? 'font-semibold text-[var(--jx-text)]'
                          : 'text-[var(--jx-text-3)]'
                    }
                  >
                    {current && state.statusDetail ? state.statusDetail : step.label}
                  </span>
                </div>
              );
            })}
          </div>

          {state.retryNotice && (
            <p className="text-xs text-amber-600 dark:text-amber-400 px-1">
              {state.retryNotice}
            </p>
          )}
        </div>
      )}

      {state?.phase === 'error' && (
        <div className="space-y-3">
          {state.completedSteps > 0 && (
            <p className="text-xs text-[var(--jx-text-2)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5">
              Finished {state.completedSteps} step{state.completedSteps === 1 ? '' : 's'} — those changes are saved.
            </p>
          )}
          <PlanErrorCard
            error={state.error}
            onRetry={onRetry}
            onOpenModelPicker={onOpenModelPicker}
            onSwitchModel={onSwitchModel}
            onDismiss={handleCloseAttempt}
          />
        </div>
      )}
    </BottomSheetFrame>
  );
}
