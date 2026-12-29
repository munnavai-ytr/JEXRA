'use client';

import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import {
  buildVideoPatchOps,
  CAMERA_FRAMINGS,
  CAMERA_MOVES,
  CAMERA_SPEEDS,
  countDraftChanges,
  emptyVideoToolDraft,
  exceedsOpLimit,
  FRAMING_LABELS,
  LIGHT_LABELS,
  LIGHT_MOODS,
  MOVE_LABELS,
  SPEED_LABELS,
  summarizeDraft,
  TRANSITION_LABELS,
  TRANSITION_TYPES,
  VIDEO_TOOL_SWATCHES,
  type PatchOp,
  type VideoToolDraft,
} from '@/lib/edit';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';

interface EditVideoSheetProps {
  open: boolean;
  spec: VideoSpec;
  activeSceneIndex: number;
  disabled?: boolean;
  onClose: () => void;
  onApplyVideoOps: (ops: PatchOp[], summary: string) => void;
}

type SceneScope = 'all' | number;

function chipClass(active: boolean): string {
  return `min-h-[44px] px-3 rounded-xl text-[13px] font-medium border transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:opacity-45 ${
    active
      ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-accent)]'
      : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text)] hover:border-[var(--jx-text-3)]'
  }`;
}

export function EditVideoSheet({
  open,
  spec,
  activeSceneIndex,
  disabled = false,
  onClose,
  onApplyVideoOps,
}: EditVideoSheetProps) {
  const safeActiveIdx = Math.max(0, Math.min(spec.scenes.length - 1, activeSceneIndex));
  const [scopeOverride, setScopeOverride] = useState<SceneScope | null>(null);
  const [draft, setDraft] = useState<VideoToolDraft>(emptyVideoToolDraft);
  const scope: SceneScope = scopeOverride ?? safeActiveIdx;

  const setScope = (next: SceneScope) => {
    setScopeOverride(next);
  };

  const handleClose = () => {
    setScopeOverride(null);
    setDraft(emptyVideoToolDraft());
    onClose();
  };

  const targetScenes = useMemo(() => {
    if (scope === 'all') return spec.scenes;
    const found = spec.scenes[scope];
    return found ? [found] : [];
  }, [scope, spec.scenes]);

  const targetSceneIds = useMemo(() => targetScenes.map((s) => s.id), [targetScenes]);

  const hasGroundInSelection = useMemo(
    () => targetScenes.some((s) => s.nodes.some((n) => n.module === 'ground')),
    [targetScenes]
  );

  const changeCount = useMemo(() => countDraftChanges(draft), [draft]);
  const overLimit = useMemo(
    () => exceedsOpLimit(draft, targetSceneIds.length),
    [draft, targetSceneIds.length]
  );

  const handleReset = () => {
    setDraft(emptyVideoToolDraft());
  };

  const handleApply = () => {
    if (disabled || changeCount === 0 || overLimit) return;
    const ops = buildVideoPatchOps(draft, targetSceneIds);
    if (ops.length === 0) return;
    const summary = summarizeDraft(draft);
    handleClose();
    onApplyVideoOps(ops, summary);
  };

  const showSpeedRow = Boolean(draft.move && draft.move !== 'static');

  return (
    <BottomSheetFrame
      open={open}
      onClose={handleClose}
      busy={disabled}
      title="Video"
      subtitle="Choose what to change. Nothing else is touched."
      footer={
        <div className="space-y-2.5">
          <p
            className={`text-[12px] leading-snug ${
              overLimit ? 'text-rose-500 font-medium' : 'text-[var(--jx-text-2)]'
            }`}
          >
            {overLimit
              ? 'Too many changes at once. Pick one scene or fewer options.'
              : 'Free · no rebuild · voice and captions stay'}
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={disabled || changeCount === 0}
              onClick={handleReset}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Reset
            </button>
            <button
              type="button"
              disabled={disabled || changeCount === 0 || overLimit}
              onClick={handleApply}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {changeCount > 0 ? `Apply ${changeCount}` : 'Apply'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Scene selector */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          <button
            type="button"
            disabled={disabled}
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
            className={chipClass(scope === 'all')}
          >
            All
          </button>
          {spec.scenes.map((scene, idx) => (
            <button
              key={scene.id}
              type="button"
              disabled={disabled}
              aria-pressed={scope === idx}
              onClick={() => setScope(idx)}
              className={chipClass(scope === idx)}
            >
              Scene {idx + 1}
            </button>
          ))}
        </div>

        {/* Camera */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Camera</h3>
          <div className="grid grid-cols-3 gap-2">
            {CAMERA_FRAMINGS.map((framing) => {
              const active = draft.framing === framing;
              return (
                <button
                  key={framing}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      framing: prev.framing === framing ? undefined : framing,
                    }))
                  }
                  className={chipClass(active)}
                >
                  {FRAMING_LABELS[framing]}
                </button>
              );
            })}
          </div>
        </section>

        {/* Movement & speed */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Movement</h3>
          <div className="flex flex-wrap gap-2">
            {CAMERA_MOVES.map((move) => {
              const active = draft.move === move;
              return (
                <button
                  key={move}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() =>
                    setDraft((prev) => {
                      const nextMove = prev.move === move ? undefined : move;
                      return {
                        ...prev,
                        move: nextMove,
                        speed: nextMove === 'static' || !nextMove ? undefined : prev.speed,
                      };
                    })
                  }
                  className={chipClass(active)}
                >
                  {MOVE_LABELS[move]}
                </button>
              );
            })}
          </div>
          {showSpeedRow && (
            <div className="pt-1.5 space-y-2">
              <p className="text-[12px] font-medium text-[var(--jx-text-2)]">Speed</p>
              <div className="grid grid-cols-3 gap-2">
                {CAMERA_SPEEDS.map((speed) => {
                  const active = draft.speed === speed;
                  return (
                    <button
                      key={speed}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          speed: prev.speed === speed ? undefined : speed,
                        }))
                      }
                      className={chipClass(active)}
                    >
                      {SPEED_LABELS[speed]}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Light */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Light</h3>
          <div className="flex flex-wrap gap-2">
            {LIGHT_MOODS.map((mood) => {
              const active = draft.light === mood;
              return (
                <button
                  key={mood}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      light: prev.light === mood ? undefined : mood,
                    }))
                  }
                  className={chipClass(active)}
                >
                  {LIGHT_LABELS[mood]}
                </button>
              );
            })}
          </div>
        </section>

        {/* Background colour */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Background colour</h3>
          <div className="flex flex-wrap gap-1">
            {VIDEO_TOOL_SWATCHES.map((swatch) => {
              const active = draft.background?.toLowerCase() === swatch.hex.toLowerCase();
              const isLight = swatch.hex.toLowerCase() === '#e7e5e4';
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  disabled={disabled}
                  aria-label={`Background ${swatch.label}`}
                  aria-pressed={active}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      background: active ? undefined : swatch.hex,
                    }))
                  }
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:opacity-45"
                >
                  <span
                    style={{ backgroundColor: swatch.hex }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center border ${
                      active
                        ? 'ring-2 ring-[var(--jx-accent)] ring-offset-2 ring-offset-[var(--jx-surface-2)] border-transparent'
                        : 'border-[var(--jx-border)]'
                    }`}
                  >
                    {active && (
                      <Check
                        className={`w-3.5 h-3.5 ${isLight ? 'text-zinc-900' : 'text-white'}`}
                        strokeWidth={2.5}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Ground colour */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Ground colour</h3>
            {!hasGroundInSelection && (
              <span className="text-[11px] text-[var(--jx-text-3)]">No ground here</span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {VIDEO_TOOL_SWATCHES.map((swatch) => {
              const active = draft.ground?.toLowerCase() === swatch.hex.toLowerCase();
              const isLight = swatch.hex.toLowerCase() === '#e7e5e4';
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  disabled={disabled || !hasGroundInSelection}
                  aria-label={`Ground ${swatch.label}`}
                  aria-pressed={active}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      ground: active ? undefined : swatch.hex,
                    }))
                  }
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:opacity-40"
                >
                  <span
                    style={{ backgroundColor: swatch.hex }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center border ${
                      active
                        ? 'ring-2 ring-[var(--jx-accent)] ring-offset-2 ring-offset-[var(--jx-surface-2)] border-transparent'
                        : 'border-[var(--jx-border)]'
                    }`}
                  >
                    {active && (
                      <Check
                        className={`w-3.5 h-3.5 ${isLight ? 'text-zinc-900' : 'text-white'}`}
                        strokeWidth={2.5}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Effects */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Effects</h3>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] text-[var(--jx-text)]">Glow</span>
              <div className="flex items-center gap-1.5">
                {([true, false] as const).map((val) => {
                  const active = draft.bloom === val;
                  return (
                    <button
                      key={String(val)}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          bloom: prev.bloom === val ? undefined : val,
                        }))
                      }
                      className={`${chipClass(active)} min-w-[60px]`}
                    >
                      {val ? 'On' : 'Off'}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] text-[var(--jx-text)]">Vignette</span>
              <div className="flex items-center gap-1.5">
                {([true, false] as const).map((val) => {
                  const active = draft.vignette === val;
                  return (
                    <button
                      key={String(val)}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          vignette: prev.vignette === val ? undefined : val,
                        }))
                      }
                      className={`${chipClass(active)} min-w-[60px]`}
                    >
                      {val ? 'On' : 'Off'}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Transition */}
        <section className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <h3 className="text-[12px] font-semibold text-[var(--jx-text-2)]">Transition</h3>
          <div className="flex flex-wrap gap-2">
            {TRANSITION_TYPES.map((type) => {
              const active = draft.transition === type;
              return (
                <button
                  key={type}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      transition: prev.transition === type ? undefined : type,
                    }))
                  }
                  className={chipClass(active)}
                >
                  {TRANSITION_LABELS[type]}
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </BottomSheetFrame>
  );
}
