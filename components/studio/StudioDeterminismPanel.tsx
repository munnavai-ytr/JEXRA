'use client';

import React, { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Layers,
  Ship,
} from 'lucide-react';
import type {
  DeterminismRunResult,
  DeterminismVerdict,
} from '@/lib/shortkit/engine/determinism';

export interface LayerPresetCheckResult {
  id: string;
  label: string;
  verdict: DeterminismVerdict;
  failedFrames: number[];
  worstBadPercent: number;
  maxDiff: number;
}

function verdictTone(verdict: DeterminismVerdict): string {
  if (verdict === 'DETERMINISTIC') return 'text-emerald-600 dark:text-emerald-400';
  if (verdict === 'VISUALLY DETERMINISTIC') return 'text-amber-600 dark:text-amber-300';
  return 'text-red-600 dark:text-red-400';
}

function shortVerdictLabel(verdict: DeterminismVerdict): string {
  if (verdict === 'DETERMINISTIC') return 'PASS';
  if (verdict === 'VISUALLY DETERMINISTIC') return 'VIS-DET';
  return 'FAIL';
}

export const StudioDeterminismPanel = React.memo(function StudioDeterminismPanel({
  anyBusy,
  hotDisabled,
  hotReason,
  webgl2Available,
  runningDeterminism,
  runningLayerDet,
  runningShipSubDet,
  canShipSubLayers,
  detResult,
  layerDeterminism,
  shipSubDeterminism,
  onRunDeterminism,
  onRunLayerDeterminism,
  onRunShipSubDeterminism,
}: {
  anyBusy: boolean;
  hotDisabled?: boolean;
  hotReason?: string | null;
  webgl2Available: boolean;
  runningDeterminism: boolean;
  runningLayerDet: boolean;
  runningShipSubDet: boolean;
  canShipSubLayers: boolean;
  detResult: DeterminismRunResult | null;
  layerDeterminism: LayerPresetCheckResult[] | null;
  shipSubDeterminism: LayerPresetCheckResult[] | null;
  onRunDeterminism: () => void;
  onRunLayerDeterminism: () => void;
  onRunShipSubDeterminism: () => void;
}) {
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const firstFail = detResult?.firstFail ?? null;

  useEffect(() => {
    const canvas = diffCanvasRef.current;
    if (!canvas || !firstFail) return;
    canvas.width = firstFail.width;
    canvas.height = firstFail.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const copy = new Uint8ClampedArray(firstFail.maskRgba);
    const img = new ImageData(copy, firstFail.width, firstFail.height);
    ctx.putImageData(img, 0, 0);
  }, [firstFail]);

  const badFrames = detResult
    ? detResult.rows.filter((r) => r.stats.verdict !== 'DETERMINISTIC').map((r) => r.frame)
    : [];

  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          disabled={anyBusy || Boolean(hotDisabled) || !webgl2Available}
          onClick={onRunDeterminism}
          className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-2 text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
        >
          <FlaskConical className="w-3.5 h-3.5 shrink-0" />
          <span>{runningDeterminism ? 'Testing…' : 'Determinism'}</span>
        </button>

        <button
          type="button"
          disabled={anyBusy || Boolean(hotDisabled) || !webgl2Available}
          onClick={onRunLayerDeterminism}
          className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-2 text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span>{runningLayerDet ? 'Testing…' : 'By layer'}</span>
        </button>

        <button
          type="button"
          disabled={anyBusy || Boolean(hotDisabled) || !webgl2Available || !canShipSubLayers}
          title={
            canShipSubLayers
              ? 'Test each Pirate Ship sub-layer in isolation'
              : 'Available on Pirate Deck set'
          }
          onClick={onRunShipSubDeterminism}
          className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-2 text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
        >
          <Ship className="w-3.5 h-3.5 shrink-0" />
          <span>{runningShipSubDet ? 'Testing…' : 'By ship part'}</span>
        </button>
      </div>

      {hotDisabled && hotReason && (
        <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {hotReason}
        </div>
      )}

      {detResult && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div className={`flex items-center gap-1.5 font-bold ${verdictTone(detResult.overallVerdict)}`}>
              {detResult.overallVerdict === 'DETERMINISTIC' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {detResult.overallVerdict}
                {badFrames.length > 0 ? ` (f${badFrames.join(', f')})` : ''}
              </span>
            </div>
            <div className={`text-[11px] font-semibold ${verdictTone(detResult.controlVerdict)}`}>
              Control A→C: {shortVerdictLabel(detResult.controlVerdict)}
            </div>
          </div>

          <div className="text-[11px] font-mono text-[var(--jx-text-2)]">
            First-draw difference (cache warm-up, cosmetic): {detResult.coldDiff.badPixels.toLocaleString()} px / maxDiff {detResult.coldDiff.maxDiff}
          </div>

          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-2)]">
                  <th className="px-2.5 py-1.5">Frame</th>
                  <th className="px-2.5 py-1.5">maxDiff</th>
                  <th className="px-2.5 py-1.5">bad%</th>
                  <th className="px-2.5 py-1.5">bbox</th>
                  <th className="px-2.5 py-1.5 text-right">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {detResult.rows.map((row) => {
                  const bboxStr = row.stats.bbox
                    ? `${row.stats.bbox.x0},${row.stats.bbox.y0}–${row.stats.bbox.x1},${row.stats.bbox.y1}`
                    : '—';
                  return (
                    <tr
                      key={row.frame}
                      className="border-b last:border-b-0 border-[var(--jx-border)]"
                    >
                      <td className="px-2.5 py-1 text-[var(--jx-text)]">f{row.frame}</td>
                      <td className="px-2.5 py-1 text-[var(--jx-text-2)]">
                        {row.stats.maxDiff}
                      </td>
                      <td className="px-2.5 py-1 text-[var(--jx-text-2)]">
                        {row.stats.badPercent.toFixed(3)}%
                      </td>
                      <td className="px-2.5 py-1 text-[var(--jx-text-2)]">{bboxStr}</td>
                      <td
                        className={`px-2.5 py-1 text-right font-semibold ${verdictTone(
                          row.stats.verdict
                        )}`}
                      >
                        {shortVerdictLabel(row.stats.verdict)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {firstFail && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2">
              <div className="text-[11px] font-mono text-red-600 dark:text-red-400">
                Visual diff mask for f{firstFail.frame} (magenta = pixels &gt; 2/255 diff ·{' '}
                {firstFail.stats.badPixels.toLocaleString()} px · maxDiff {firstFail.stats.maxDiff})
              </div>
              <canvas
                ref={diffCanvasRef}
                className="w-full max-w-[180px] aspect-[9/16] rounded-lg border border-[var(--jx-border)] block"
              />
            </div>
          )}
        </div>
      )}

      {layerDeterminism && (
        <PresetTable title="BY LAYER" rows={layerDeterminism} />
      )}

      {shipSubDeterminism && (
        <PresetTable title="BY SHIP PART (PIRATE DECK)" rows={shipSubDeterminism} />
      )}
    </section>
  );
});

function PresetTable({
  title,
  rows,
}: {
  title: string;
  rows: LayerPresetCheckResult[];
}) {
  const failing = rows.filter((r) => r.verdict !== 'DETERMINISTIC').map((r) => r.label);
  return (
    <div className="space-y-1.5 pt-1">
      <div
        className={`text-xs font-mono font-bold ${
          failing.length === 0
            ? 'text-emerald-600 dark:text-emerald-400'
            : 'text-red-600 dark:text-red-400'
        }`}
      >
        {failing.length === 0
          ? `${title}: ALL PASS`
          : `${title} DIFFERING: ${failing.join(', ')}`}
      </div>
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-x-auto">
        <table className="w-full text-left font-mono text-[11px]">
          <thead>
            <tr className="border-b border-[var(--jx-border)] text-[var(--jx-text-2)]">
              <th className="px-2.5 py-1.5">Preset</th>
              <th className="px-2.5 py-1.5">maxDiff</th>
              <th className="px-2.5 py-1.5">bad%</th>
              <th className="px-2.5 py-1.5 text-right">Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-b last:border-b-0 border-[var(--jx-border)]"
              >
                <td className="px-2.5 py-1 text-[var(--jx-text)]">{row.label}</td>
                <td className="px-2.5 py-1 text-[var(--jx-text-2)]">{row.maxDiff}</td>
                <td className="px-2.5 py-1 text-[var(--jx-text-2)]">
                  {row.worstBadPercent.toFixed(3)}%
                </td>
                <td
                  className={`px-2.5 py-1 text-right font-semibold ${verdictTone(
                    row.verdict
                  )}`}
                >
                  {row.verdict === 'DETERMINISTIC'
                    ? 'PASS'
                    : `${shortVerdictLabel(row.verdict)} (${row.failedFrames.join(',')})`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
