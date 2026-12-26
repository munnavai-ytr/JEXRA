'use client';

import { AlertCircle, Loader2 } from 'lucide-react';
import type { VideoPlan } from '@/lib/engine/plan';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';

interface ConfirmPlanSheetProps {
  open: boolean;
  plan: VideoPlan;
  blockingErrors: string[];
  saving: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

const VOICE_LABEL: Record<VideoPlan['needs']['voice'], string> = {
  user: 'Your own voice',
  tts: 'AI voice',
  none: 'No voice',
};

export function ConfirmPlanSheet({
  open,
  plan,
  blockingErrors,
  saving,
  onConfirm,
  onClose,
}: ConfirmPlanSheetProps) {
  const blocked = blockingErrors.length > 0;

  return (
    <BottomSheetFrame
      open={open}
      title="Confirm video plan"
      subtitle="Review summary before saving"
      busy={saving}
      maxWidthClass="max-w-md"
      onClose={onClose}
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || blocked}
            onClick={onConfirm}
            className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Confirm plan</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {blocked && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-1.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-500 dark:text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Fix these before confirming</span>
            </div>
            <ul className="text-xs text-[var(--jx-text-2)] list-disc pl-5 space-y-1">
              {blockingErrors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="rounded-[16px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-4 space-y-2.5 text-xs sm:text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">Title</span>
            <span className="font-semibold text-[var(--jx-text)] text-right truncate max-w-[200px]">
              {plan.title}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">Beats</span>
            <span className="font-mono text-[var(--jx-text)]">{plan.beats.length}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">Duration</span>
            <span className="font-mono text-[var(--jx-text)]">{plan.format.durationSec.toFixed(1)}s · 9:16</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">Voice</span>
            <span className="text-[var(--jx-text)]">{VOICE_LABEL[plan.needs.voice]}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">Characters</span>
            <span className="text-[var(--jx-text)]">{plan.needs.characters ? 'Yes' : 'No'}</span>
          </div>
        </div>

        <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
          The video builder arrives in the next update — your plan is saved.
        </p>
      </div>
    </BottomSheetFrame>
  );
}
