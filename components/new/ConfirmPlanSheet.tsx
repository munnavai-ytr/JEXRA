'use client';

import { AlertCircle, Link2, Loader2 } from 'lucide-react';
import type { VideoPlan } from '@/lib/engine/plan';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';

interface ConfirmPlanSheetProps {
  open: boolean;
  plan: VideoPlan;
  blockingErrors: string[];
  saving: boolean;
  activeModel?: string | null;
  elevenLabsConnected?: boolean;
  onConnectElevenLabs?: () => void;
  onSwitchToNoVoice?: () => void;
  onConfirm: () => void;
  onClose: () => void;
}

const VOICE_LABEL: Record<VideoPlan['needs']['voice'], string> = {
  user: 'My voice',
  tts: 'AI voice',
  none: 'No voice',
};

export function ConfirmPlanSheet({
  open,
  plan,
  blockingErrors,
  saving,
  activeModel,
  elevenLabsConnected = false,
  onConnectElevenLabs,
  onSwitchToNoVoice,
  onConfirm,
  onClose,
}: ConfirmPlanSheetProps) {
  const blocked = blockingErrors.length > 0;
  const needsElevenConnect = plan.needs.voice === 'tts' && !elevenLabsConnected;
  const minCalls = Math.max(1, Math.ceil(plan.beats.length / 3));
  const maxCalls = plan.beats.length * 2 + 2;

  return (
    <BottomSheetFrame
      open={open}
      title="Confirm & build video"
      subtitle="Review plan summary before the AI Director builds each scene"
      busy={saving}
      maxWidthClass="max-w-md"
      onClose={onClose}
      footer={
        needsElevenConnect ? (
          <div className="space-y-2">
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
                disabled={saving || !onConnectElevenLabs}
                onClick={onConnectElevenLabs}
                className="min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Link2 className="w-4 h-4" />
                <span>Connect ElevenLabs</span>
              </button>
            </div>
            {onSwitchToNoVoice && (
              <button
                type="button"
                disabled={saving}
                onClick={onSwitchToNoVoice}
                className="w-full min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
              >
                Switch to No voice
              </button>
            )}
          </div>
        ) : (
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
              <span>Confirm &amp; build</span>
            </button>
          </div>
        )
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
              <span>Fix these before building</span>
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
          <div className="pt-2 border-t border-[var(--jx-border)] flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">AI calls estimate</span>
            <span className="font-mono font-semibold text-[var(--jx-text)]">
              {minCalls}–{maxCalls} calls
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--jx-text-2)]">Model</span>
            <span className="font-mono text-xs text-[var(--jx-text)] text-right truncate max-w-[190px]">
              {activeModel || 'Not selected'}
            </span>
          </div>
        </div>

        <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
          {plan.needs.voice === 'tts'
            ? 'Your plan is saved, each scene is built with your AI key, and AI voice + captions finish automatically before preview.'
            : plan.needs.voice === 'user'
              ? 'Your plan is saved, each scene is built with your AI key, and your voice recording is matched to captions automatically.'
              : 'Your plan is saved first, then each scene is built using your AI key.'}
        </p>

        {needsElevenConnect && (
          <div
            role="alert"
            className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 leading-relaxed"
          >
            Connect ElevenLabs to generate AI voice, or switch this video to No voice.
          </div>
        )}
      </div>
    </BottomSheetFrame>
  );
}
