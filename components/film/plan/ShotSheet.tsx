'use client';

import React, { useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import type { ShotEditPatch } from '@/lib/film/plan/edit';
import {
  formatTimestamp,
  type CastSlot,
  type FilmCharacter,
  type Lang,
  type PlannedShot,
  type ScenePlan,
} from '@/lib/film/types';
import {
  FRAMING,
  HEIGHT,
  MOVE,
  SIDE,
  TRANSITION,
  type ShotSpec,
} from '@/lib/shortkit/spec/schema';
import { SheetBackdrop } from '../characters/CharacterSheets';

const FRAMING_LABEL: Record<ShotSpec['framing'], string> = {
  wide: 'Wide',
  medium: 'Medium',
  close: 'Close',
  extreme: 'Extreme',
  drone: 'Drone',
  ots: 'Over shoulder',
};

const FRAMING_HINT: Record<ShotSpec['framing'], string> = {
  wide: 'Full scene',
  medium: 'Waist up',
  close: 'Head & face',
  extreme: 'Tight eyes',
  drone: 'High view',
  ots: 'Behind other',
};

const MOVE_LABEL: Record<ShotSpec['move'], string> = {
  push: 'Push in',
  pull: 'Pull out',
  arcL: 'Arc left',
  arcR: 'Arc right',
  drift: 'Drift',
  shake: 'Shake',
  truckL: 'Truck left',
  truckR: 'Truck right',
  craneUp: 'Crane up',
  craneDown: 'Crane down',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  dutch: 'Dutch tilt',
  handheld: 'Handheld',
  orbit: 'Orbit',
  punch: 'Punch in',
  dollyZoom: 'Dolly zoom',
};

const MOVE_HINT: Record<ShotSpec['move'], string> = {
  push: 'Move closer',
  pull: 'Pull back',
  arcL: 'Curve left',
  arcR: 'Curve right',
  drift: 'Gentle glide',
  shake: 'Impact jolt',
  truckL: 'Slide left',
  truckR: 'Slide right',
  craneUp: 'Rise high',
  craneDown: 'Drop low',
  zoomIn: 'Tight lens',
  zoomOut: 'Wider lens',
  dutch: 'Uneasy tilt',
  handheld: 'Raw sway',
  orbit: 'Wide sweep',
  punch: 'Fast snap',
  dollyZoom: 'Vertigo',
};

const SIDE_LABEL: Record<ShotSpec['side'], string> = {
  left: 'Left',
  center: 'Center',
  right: 'Right',
};

const HEIGHT_LABEL: Record<ShotSpec['height'], string> = {
  low: 'Low',
  eye: 'Eye',
  high: 'High',
};

const TRANSITION_LABEL: Record<ShotSpec['transition'], string> = {
  cut: 'Cut',
  whip: 'Whip',
};

export interface ShotSheetProps {
  scenePlan: ScenePlan | null;
  shotIndex: number | null;
  characters: FilmCharacter[];
  language?: Lang;
  onEdit: (sceneId: string, shotIndex: number, patch: ShotEditPatch) => string | null;
  onClose: () => void;
}

export function ShotSheet({
  scenePlan,
  shotIndex,
  characters,
  language,
  onEdit,
  onClose,
}: ShotSheetProps) {
  const [error, setError] = useState<string | null>(null);
  const bnLang = language === 'bn' ? 'bn' : undefined;

  const charById = useMemo(
    () => new Map(characters.map((c) => [c.id, c])),
    [characters]
  );

  if (!scenePlan || shotIndex === null || !scenePlan.spec) return null;
  const specShot = scenePlan.spec.shots[shotIndex];
  const skelShot: PlannedShot | undefined = scenePlan.skeleton[shotIndex];
  if (!specShot || !skelShot) return null;

  const speakerChar =
    skelShot.kind === 'dialogue' && skelShot.speakerId
      ? charById.get(skelShot.speakerId)
      : undefined;

  const apply = (patch: ShotEditPatch) => {
    const err = onEdit(scenePlan.sceneId, shotIndex, patch);
    setError(err);
  };

  const focusOptions: Array<{ id: string; label: string }> = [
    ...scenePlan.cast.map((slot: CastSlot) => {
      if (slot.extra) return { id: slot.localId, label: `Extra (${slot.localId})` };
      const ch = slot.characterId ? charById.get(slot.characterId) : undefined;
      return { id: slot.localId, label: ch ? ch.name : slot.localId };
    }),
    { id: 'group', label: 'Group' },
  ];

  return (
    <SheetBackdrop title={`Shot ${shotIndex + 1} · ${skelShot.seconds.toFixed(1)}s`} onClose={onClose}>
      <div className="p-5 overflow-y-auto space-y-5">
        {/* Read-only voice info */}
        <div className="rounded-2xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--jx-text)] tabular-nums">
              {formatTimestamp(skelShot.start)}–{formatTimestamp(skelShot.end)}
            </span>
            <span lang={bnLang} className="text-[var(--jx-text-2)] font-medium leading-[1.65] py-0.5 line-clamp-2 break-words text-right">
              {speakerChar ? speakerChar.name : 'Narration'}
            </span>
          </div>
          <p lang={bnLang} className="text-sm text-[var(--jx-text)] leading-[1.65] py-0.5 break-words">
            {skelShot.text || '—'}
          </p>
          <p className="text-[11px] text-[var(--jx-text-2)] inline-flex items-center gap-1.5">
            <Lock className="w-3 h-3 shrink-0" />
            Timing and text come from your voice and can&apos;t be changed here.
          </p>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300 leading-[1.5]"
          >
            {error}
          </p>
        )}

        {/* Framing */}
        <FieldGroup label="Framing">
          <div className="grid grid-cols-3 gap-2">
            {FRAMING.map((f) => (
              <OptionButton
                key={f}
                active={specShot.framing === f}
                hint={FRAMING_HINT[f]}
                onClick={() => {
                  if (f === 'ots') {
                    const fallbackFrom = scenePlan.cast.find((c) => c.localId !== specShot.focus)?.localId;
                    apply({ framing: f, ...(fallbackFrom ? { from: specShot.from ?? fallbackFrom } : {}) });
                  } else {
                    apply({ framing: f });
                  }
                }}
              >
                {FRAMING_LABEL[f]}
              </OptionButton>
            ))}
          </div>
        </FieldGroup>

        {/* Over-the-shoulder "from" actor picker */}
        {specShot.framing === 'ots' && scenePlan.cast.length >= 2 && (
          <FieldGroup label="Over shoulder of">
            <div className="flex flex-wrap gap-2">
              {scenePlan.cast.map((slot: CastSlot) => {
                const ch = slot.characterId ? charById.get(slot.characterId) : undefined;
                const label = slot.extra
                  ? `Extra (${slot.localId})`
                  : ch
                    ? ch.name
                    : slot.localId;
                const sameAsFocus = slot.localId === specShot.focus;
                return (
                  <OptionButton
                    key={slot.localId}
                    lang={bnLang}
                    disabled={sameAsFocus}
                    active={specShot.from === slot.localId}
                    onClick={() => apply({ from: slot.localId })}
                  >
                    {label}
                  </OptionButton>
                );
              })}
            </div>
          </FieldGroup>
        )}

        {/* Camera move */}
        <FieldGroup label="Camera move">
          <div className="grid grid-cols-3 gap-2">
            {MOVE.map((m) => (
              <OptionButton
                key={m}
                active={specShot.move === m}
                hint={MOVE_HINT[m]}
                onClick={() => apply({ move: m })}
              >
                {MOVE_LABEL[m]}
              </OptionButton>
            ))}
          </div>
        </FieldGroup>

        {/* Focus */}
        <FieldGroup label="Focus">
          <div className="flex flex-wrap gap-2">
            {focusOptions.map((opt) => (
              <OptionButton
                key={opt.id}
                lang={bnLang}
                active={specShot.focus === opt.id}
                onClick={() => apply({ focus: opt.id })}
              >
                {opt.label}
              </OptionButton>
            ))}
          </div>
        </FieldGroup>

        {/* Side & Height */}
        <div className="grid grid-cols-2 gap-3">
          <FieldGroup label="Side">
            <div className="grid grid-cols-3 gap-1.5">
              {SIDE.map((s) => (
                <OptionButton
                  key={s}
                  active={specShot.side === s}
                  onClick={() => apply({ side: s })}
                  compact
                >
                  {SIDE_LABEL[s]}
                </OptionButton>
              ))}
            </div>
          </FieldGroup>
          <FieldGroup label="Height">
            <div className="grid grid-cols-3 gap-1.5">
              {HEIGHT.map((h) => (
                <OptionButton
                  key={h}
                  active={specShot.height === h}
                  onClick={() => apply({ height: h })}
                  compact
                >
                  {HEIGHT_LABEL[h]}
                </OptionButton>
              ))}
            </div>
          </FieldGroup>
        </div>

        {/* Transition */}
        <FieldGroup label={shotIndex === 0 ? 'Transition (first shot is always Cut)' : 'Transition'}>
          <div className="grid grid-cols-2 gap-2">
            {TRANSITION.map((t) => (
              <OptionButton
                key={t}
                disabled={shotIndex === 0 && t === 'whip'}
                active={specShot.transition === t}
                onClick={() => apply({ transition: t })}
              >
                {TRANSITION_LABEL[t]}
              </OptionButton>
            ))}
          </div>
        </FieldGroup>
      </div>
    </SheetBackdrop>
  );
}

function FieldGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-[var(--jx-text-2)]">{label}</p>
      {children}
    </div>
  );
}

function OptionButton({
  active,
  disabled,
  compact,
  hint,
  lang,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  compact?: boolean;
  hint?: string;
  lang?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      lang={lang}
      onClick={onClick}
      className={`min-h-[44px] ${
        compact ? 'px-2' : 'px-2.5'
      } rounded-xl border text-xs font-semibold leading-[1.4] py-1.5 break-words transition-colors flex flex-col items-center justify-center text-center disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
        active
          ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
          : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)] hover:border-[var(--jx-accent)]/40'
      }`}
    >
      <span>{children}</span>
      {hint && (
        <span className="text-[10px] font-normal opacity-75 leading-tight mt-0.5">
          {hint}
        </span>
      )}
    </button>
  );
}
