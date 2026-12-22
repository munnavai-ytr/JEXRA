'use client';

import React, { useMemo } from 'react';
import { Palette as PaletteIcon, Save } from 'lucide-react';
import {
  QUALITY_TARGETS,
  listPalettes,
  recolorWithPalette,
  scoreWorld,
  type QualityParts,
  type WorldDef,
} from '@/lib/shortkit/library/worlds';

export interface WorldsQualityTabProps {
  world: WorldDef;
  onPreviewWorld: (def: WorldDef) => void;
  onSaveWorld: (def: WorldDef) => Promise<void>;
}

const PART_ROWS: { key: keyof QualityParts; label: string; weight: string }[] = [
  { key: 'detail', label: 'Detail', weight: '25%' },
  { key: 'palette', label: 'Palette', weight: '15%' },
  { key: 'proportion', label: 'Proportion', weight: '15%' },
  { key: 'clutter', label: 'Clutter', weight: '10%' },
  { key: 'composition', label: 'Composition', weight: '15%' },
  { key: 'lighting', label: 'Lighting', weight: '10%' },
  { key: 'perf', label: 'Performance', weight: '10%' },
];

function gradeTone(grade: 'A' | 'B' | 'C' | 'D'): string {
  switch (grade) {
    case 'A':
      return 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'B':
      return 'border-sky-500/40 bg-sky-500/12 text-sky-700 dark:text-sky-300';
    case 'C':
      return 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300';
    default:
      return 'border-red-500/40 bg-red-500/12 text-red-600 dark:text-red-300';
  }
}

export function WorldsQualityTab({ world, onPreviewWorld, onSaveWorld }: WorldsQualityTabProps) {
  const report = useMemo(() => scoreWorld(world), [world]);
  const palettes = useMemo(() => listPalettes(), []);
  const activePaletteId = typeof world.palette === 'string' ? world.palette : world.palette?.id;

  const handlePickPalette = (id: string) => {
    const next = recolorWithPalette(world, id);
    onPreviewWorld(next);
  };

  return (
    <div className="space-y-4">
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className={`w-14 h-14 rounded-2xl border flex flex-col items-center justify-center ${gradeTone(report.grade)}`}>
              <span className="text-lg font-display font-bold leading-none tabular-nums">
                {report.score}
              </span>
              <span className="text-[10px] font-bold uppercase mt-0.5">
                {report.grade}
              </span>
            </div>
            <div>
              <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
                Quality Score · {world.name}
              </h2>
              <p className="text-xs text-[var(--jx-text-2)]">
                Target ≥ {QUALITY_TARGETS.overall} overall ({report.issues.length} note{report.issues.length === 1 ? '' : 's'})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onSaveWorld({ ...world, source: 'user' })}
            className="min-h-[38px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save copy</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {PART_ROWS.map(({ key, label, weight }) => {
            const val = report.parts[key];
            const target = QUALITY_TARGETS[key];
            const ok = val >= target;
            return (
              <div key={key} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--jx-text)]">
                    {label} <span className="text-[var(--jx-text-3)]">({weight})</span>
                  </span>
                  <span className={`font-mono font-semibold tabular-nums ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {val} / {target}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-hidden relative">
                  <div
                    className={`h-full rounded-full transition-all ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    style={{ width: `${val}%` }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[var(--jx-text)]/40"
                    style={{ left: `${target}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <h3 className="text-sm font-display font-bold text-[var(--jx-text)] flex items-center gap-1.5">
          <PaletteIcon className="w-4 h-4 text-[var(--jx-accent)]" />
          <span>12-Palette Live Switcher</span>
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {palettes.map((pal) => {
            const active = activePaletteId === pal.id;
            return (
              <button
                key={pal.id}
                type="button"
                onClick={() => handlePickPalette(pal.id)}
                className={`rounded-xl border p-2.5 text-left space-y-1.5 transition-colors ${
                  active
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/10'
                    : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)]'
                }`}
              >
                <div className="text-xs font-semibold text-[var(--jx-text)] truncate">{pal.name}</div>
                <div className="flex items-center gap-1">
                  {[pal.base, pal.roof, pal.accent, pal.accent2, pal.foliage].map((hex, i) => (
                    <span
                      key={i}
                      className="w-4 h-4 rounded-md border border-black/15"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {report.issues.length > 0 && (
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
          <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
            Quality Notes ({report.issues.length})
          </h3>
          {report.issues.map((iss, idx) => (
            <div
              key={`${iss.code}-${idx}`}
              className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs space-y-1 text-amber-800 dark:text-amber-200"
            >
              <div className="font-mono font-semibold">[{iss.code}] {iss.message}</div>
              <div className="opacity-90">Tip: {iss.suggest}</div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
