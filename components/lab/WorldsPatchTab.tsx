'use client';

import React, { useState } from 'react';
import { CheckCircle2, Play, Save } from 'lucide-react';
import {
  applyWorldPatch,
  type ApplyPatchResult,
  type WorldDef,
} from '@/lib/shortkit/library/worlds';

export interface WorldsPatchTabProps {
  world: WorldDef;
  onPreviewWorld: (def: WorldDef) => void;
  onSaveWorld: (def: WorldDef) => Promise<void>;
}

const SAMPLE_PATCH = JSON.stringify(
  [
    { op: 'setPalette', palette: 'sunsetBeach' },
    { op: 'setLighting', lighting: { weather: 'dusk' } },
  ],
  null,
  2
);

export function WorldsPatchTab({ world, onPreviewWorld, onSaveWorld }: WorldsPatchTabProps) {
  const [patchText, setPatchText] = useState<string>(SAMPLE_PATCH);
  const [result, setResult] = useState<ApplyPatchResult | null>(null);
  const [syntaxError, setSyntaxError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  const handleApply = () => {
    setSyntaxError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(patchText);
    } catch {
      setSyntaxError('Invalid JSON syntax.');
      setResult(null);
      return;
    }
    const res = applyWorldPatch(world, parsed);
    setResult(res);
    if (res.world) {
      onPreviewWorld(res.world);
    }
  };

  const handleSave = async () => {
    if (!result?.world) return;
    setSaving(true);
    try {
      const saveId = `${result.world.id.slice(0, 16)}_patch`;
      await onSaveWorld({
        ...result.world,
        id: saveId,
        name: `${result.world.name} (patched)`,
        source: 'user',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
              Patch Tester ({world.id})
            </h2>
            <p className="text-xs text-[var(--jx-text-2)]">
              Paste a JSON array of patch ops (setPalette, setMaterial, setLighting, addNode, moveNode, setGenParam…)
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPatchText(SAMPLE_PATCH)}
            className="min-h-[34px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text-2)]"
          >
            Load sample
          </button>
        </div>

        <textarea
          value={patchText}
          onChange={(e) => setPatchText(e.target.value)}
          rows={8}
          className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-xs font-mono text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
        />

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleApply}
            className="min-h-[40px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Apply &amp; preview</span>
          </button>

          {result?.world && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving…' : 'Save as new world'}</span>
            </button>
          )}
        </div>

        {syntaxError && (
          <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs font-mono text-red-600 dark:text-red-300">
            {syntaxError}
          </div>
        )}

        {result && (
          <div className="space-y-2">
            <div
              className={`rounded-xl border p-3 text-xs flex items-center justify-between gap-2 ${
                result.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-300'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Applied {result.applied} op{result.applied === 1 ? '' : 's'}
                  {result.skipped > 0 ? ` · skipped ${result.skipped}` : ''}
                </span>
              </span>
              <span className="font-mono text-[11px]">
                {result.stats.pieces} pcs · {result.stats.draws} draws
              </span>
            </div>

            {(result.fixed.length > 0 || result.issues.length > 0) && (
              <div className="space-y-1.5">
                {[...result.fixed, ...result.issues].map((iss, idx) => (
                  <div
                    key={`${iss.code}-${idx}`}
                    className={`rounded-xl px-3 py-2 text-xs border ${
                      iss.severity === 'error'
                        ? 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-300'
                        : iss.severity === 'fix'
                          ? 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <span className="font-mono font-semibold mr-1.5">[{iss.code}]</span>
                    <span>{iss.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
