'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Plus, Trash2, X } from 'lucide-react';
import { CORE_KNOWN_MODULE_IDS, lintPack } from '@/lib/packs/lint';
import {
  PackV1Schema,
  type PackDuration,
  type PackPacing,
  type PackStructureItem,
  type PackV1,
} from '@/lib/packs/types';

interface PackEditorFormProps {
  initialPack: PackV1;
  onSave: (pack: PackV1) => { ok: boolean; error?: string; errors?: string[] };
  onCancel: () => void;
  submitLabel?: string;
  hideFooter?: boolean;
  formId?: string;
  onDraftChange?: (pack: PackV1, dirty: boolean) => void;
}

const DURATION_CHOICES: { value: PackDuration; label: string }[] = [
  { value: null, label: 'None' },
  { value: 15, label: '15s' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
];

const PACING_CHOICES: { value: PackPacing; label: string }[] = [
  { value: null, label: 'None' },
  { value: 'slow', label: 'Slow' },
  { value: 'medium', label: 'Medium' },
  { value: 'fast', label: 'Fast' },
];

export function PackEditorForm({
  initialPack,
  onSave,
  onCancel,
  submitLabel = 'Save changes',
  hideFooter = false,
  formId,
  onDraftChange,
}: PackEditorFormProps) {
  const [name, setName] = useState(initialPack.name);
  const [summary, setSummary] = useState(initialPack.summary);
  const [whenToUse, setWhenToUse] = useState(initialPack.whenToUse);
  const [durationSec, setDurationSec] = useState<PackDuration>(initialPack.defaults.durationSec);
  const [pacing, setPacing] = useState<PackPacing>(initialPack.defaults.pacing);
  const [palette, setPalette] = useState<string[]>([...initialPack.defaults.palette]);
  const [planGuide, setPlanGuide] = useState(initialPack.plan.guide);
  const [structure, setStructure] = useState<PackStructureItem[]>(
    initialPack.plan.structure.map((s) => ({ ...s }))
  );
  const [directorGuides, setDirectorGuides] = useState<string[]>(
    initialPack.director.guides.length > 0 ? [...initialPack.director.guides] : ['']
  );
  const [avoid, setAvoid] = useState<string[]>([...initialPack.director.avoid]);
  const [avoidDraft, setAvoidDraft] = useState('');
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const onDraftChangeRef = useRef(onDraftChange);
  const initialJsonRef = useRef<string | null>(null);
  const lastEmittedRef = useRef<string | null>(null);

  const candidatePack: PackV1 = useMemo(
    () => ({
      v: 1,
      id: initialPack.id,
      rev: initialPack.rev + 1,
      name: name.trim(),
      summary: summary.trim(),
      whenToUse: whenToUse.trim(),
      defaults: {
        durationSec,
        pacing,
        palette: palette.map((c) => c.trim()).filter(Boolean),
      },
      plan: {
        guide: planGuide,
        structure: structure.map((s) => ({
          role: s.role.trim(),
          share: Math.max(0, Math.round(Number(s.share) || 0)),
        })),
      },
      director: {
        guides: directorGuides.map((g) => g.trim()).filter(Boolean),
        avoid: avoid.map((a) => a.trim()).filter(Boolean),
      },
    }),
    [initialPack.id, initialPack.rev, name, summary, whenToUse, durationSec, pacing, palette, planGuide, structure, directorGuides, avoid]
  );

  const structureTotal = structure.reduce((sum, s) => sum + (Math.round(Number(s.share) || 0)), 0);
  const structureValid = structure.length === 0 || structureTotal === 100;

  const liveLint = useMemo(
    () => lintPack(candidatePack, CORE_KNOWN_MODULE_IDS),
    [candidatePack]
  );

  const candidateJson = useMemo(() => JSON.stringify(candidatePack), [candidatePack]);

  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  }, [onDraftChange]);

  useEffect(() => {
    if (initialJsonRef.current === null) {
      initialJsonRef.current = candidateJson;
      lastEmittedRef.current = candidateJson;
      return;
    }
    if (lastEmittedRef.current === candidateJson) return;
    lastEmittedRef.current = candidateJson;
    onDraftChangeRef.current?.(
      JSON.parse(candidateJson) as PackV1,
      candidateJson !== initialJsonRef.current
    );
  }, [candidateJson]);

  const handleAddPaletteColor = () => {
    if (palette.length >= 5) return;
    setPalette((prev) => [...prev, '#38bdf8']);
  };

  const handleAddStructureRow = () => {
    if (structure.length >= 8) return;
    setStructure((prev) => [...prev, { role: '', share: structure.length === 0 ? 100 : 10 }]);
  };

  const handleAddAvoidChip = () => {
    const trimmed = avoidDraft.trim();
    if (!trimmed || avoid.length >= 6) return;
    if (trimmed.length < 2) return;
    if (avoid.includes(trimmed)) {
      setAvoidDraft('');
      return;
    }
    setAvoid((prev) => [...prev, trimmed.slice(0, 80)]);
    setAvoidDraft('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const schemaRes = PackV1Schema.safeParse(candidatePack);
    const schemaErrors = schemaRes.success
      ? []
      : schemaRes.error.issues.map((i) =>
          i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message
        );
    const combinedErrors = Array.from(new Set([...schemaErrors, ...liveLint.errors]));
    if (combinedErrors.length > 0) {
      setSubmitErrors(combinedErrors);
      return;
    }

    const res = onSave(schemaRes.data!);
    if (!res.ok) {
      setSubmitErrors(res.errors && res.errors.length > 0 ? res.errors : [res.error || 'Could not save video type.']);
      return;
    }
    setSubmitErrors([]);
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="pack-edit-name" className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
          Name
        </label>
        <input
          id="pack-edit-name"
          type="text"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="pack-edit-summary" className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
          Summary
        </label>
        <input
          id="pack-edit-summary"
          type="text"
          maxLength={140}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="pack-edit-when" className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
          When to use
        </label>
        <textarea
          id="pack-edit-when"
          rows={2}
          maxLength={200}
          value={whenToUse}
          onChange={(e) => setWhenToUse(e.target.value)}
          className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-sm text-[var(--jx-text)] resize-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Default duration
          </p>
          <div className="grid grid-cols-4 gap-1.5">
            {DURATION_CHOICES.map((opt) => {
              const active = durationSec === opt.value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setDurationSec(opt.value)}
                  className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Default pacing
          </p>
          <div className="grid grid-cols-4 gap-1.5">
            {PACING_CHOICES.map((opt) => {
              const active = pacing === opt.value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setPacing(opt.value)}
                  className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Palette */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Palette ({palette.length}/5)
          </p>
          {palette.length < 5 && (
            <button
              type="button"
              onClick={handleAddPaletteColor}
              className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add color</span>
            </button>
          )}
        </div>
        {palette.length > 0 && (
          <div className="space-y-2">
            {palette.map((color, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={`Palette color ${idx + 1}`}
                  value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#38bdf8'}
                  onChange={(e) => {
                    const next = palette.slice();
                    next[idx] = e.target.value;
                    setPalette(next);
                  }}
                  className="w-10 h-10 rounded-lg border border-[var(--jx-border)] bg-[var(--jx-surface-2)] cursor-pointer shrink-0 p-0.5"
                />
                <input
                  type="text"
                  aria-label={`Palette hex ${idx + 1}`}
                  maxLength={7}
                  value={color}
                  onChange={(e) => {
                    const next = palette.slice();
                    next[idx] = e.target.value;
                    setPalette(next);
                  }}
                  placeholder="#38bdf8"
                  className="flex-1 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)]"
                />
                <button
                  type="button"
                  aria-label={`Remove color ${idx + 1}`}
                  onClick={() => setPalette((prev) => prev.filter((_, i) => i !== idx))}
                  className="min-w-[40px] min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Plan guide */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="pack-edit-plan-guide" className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Plan guide
          </label>
          <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)]">
            {planGuide.length}/1200
          </span>
        </div>
        <textarea
          id="pack-edit-plan-guide"
          rows={4}
          maxLength={1200}
          value={planGuide}
          onChange={(e) => setPlanGuide(e.target.value)}
          className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs sm:text-sm text-[var(--jx-text)] leading-[1.5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
      </div>

      {/* Structure */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              Structure ({structure.length}/8)
            </p>
            {structure.length > 0 && (
              <span
                className={`text-[11px] font-mono font-semibold ${
                  structureValid ? 'text-emerald-500' : 'text-rose-500 dark:text-rose-400'
                }`}
              >
                total {structureTotal}%
              </span>
            )}
          </div>
          {structure.length < 8 && (
            <button
              type="button"
              onClick={handleAddStructureRow}
              className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add step</span>
            </button>
          )}
        </div>
        {structure.map((row, idx) => (
          <div key={idx} className="grid grid-cols-[1fr_76px_40px] gap-2 items-center">
            <input
              type="text"
              aria-label={`Step ${idx + 1} role`}
              maxLength={24}
              value={row.role}
              onChange={(e) => {
                const next = structure.slice();
                next[idx] = { ...next[idx], role: e.target.value };
                setStructure(next);
              }}
              placeholder="hook"
              className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)]"
            />
            <div className="relative">
              <input
                type="number"
                aria-label={`Step ${idx + 1} share percent`}
                min={1}
                max={100}
                value={row.share}
                onChange={(e) => {
                  const next = structure.slice();
                  next[idx] = { ...next[idx], share: Number(e.target.value) };
                  setStructure(next);
                }}
                className="w-full min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-2.5 pr-6 text-xs font-mono text-[var(--jx-text)]"
              />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-[var(--jx-text-3)]">
                %
              </span>
            </div>
            <button
              type="button"
              aria-label={`Remove step ${idx + 1}`}
              onClick={() => setStructure((prev) => prev.filter((_, i) => i !== idx))}
              className="min-w-[40px] min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Director guides */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Director guides ({directorGuides.length}/3)
          </p>
          {directorGuides.length < 3 && (
            <button
              type="button"
              onClick={() => setDirectorGuides((prev) => [...prev, ''])}
              className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add guide</span>
            </button>
          )}
        </div>
        {directorGuides.map((guide, idx) => (
          <div key={idx} className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--jx-text-2)]">Guide {idx + 1}</span>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)]">
                  {guide.length}/1100
                </span>
                {directorGuides.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove guide ${idx + 1}`}
                    onClick={() => setDirectorGuides((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-[var(--jx-text-3)] hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={3}
              maxLength={1100}
              value={guide}
              onChange={(e) => {
                const next = directorGuides.slice();
                next[idx] = e.target.value;
                setDirectorGuides(next);
              }}
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] leading-[1.5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>
        ))}
      </div>

      {/* Avoid list */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
          Avoid ({avoid.length}/6)
        </p>
        {avoid.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {avoid.map((item) => (
              <span
                key={item}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)]"
              >
                <span>{item}</span>
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  onClick={() => setAvoid((prev) => prev.filter((a) => a !== item))}
                  className="text-[var(--jx-text-3)] hover:text-rose-400"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        {avoid.length < 6 && (
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={80}
              value={avoidDraft}
              onChange={(e) => setAvoidDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddAvoidChip();
                }
              }}
              placeholder="e.g. fast camera cuts"
              className="flex-1 min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)]"
            />
            <button
              type="button"
              onClick={handleAddAvoidChip}
              className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] shrink-0"
            >
              Add
            </button>
          </div>
        )}
      </div>

      {/* Blocking Errors */}
      {submitErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-1 text-xs text-rose-500 dark:text-rose-400"
        >
          <p className="font-semibold">Fix these before saving:</p>
          <ul className="list-disc pl-4 space-y-0.5">
            {submitErrors.map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Non-blocking Warnings */}
      {liveLint.warnings.length > 0 && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 space-y-1 text-xs text-amber-700 dark:text-amber-300">
          <p className="font-semibold inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Warnings (you can still save)</span>
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-[var(--jx-text-2)]">
            {liveLint.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {!hideFooter && (
        <div className="grid grid-cols-2 gap-2.5 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold"
          >
            {submitLabel}
          </button>
        </div>
      )}
    </form>
  );
}
