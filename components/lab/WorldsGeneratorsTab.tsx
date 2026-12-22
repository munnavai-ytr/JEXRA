'use client';

import React, { useMemo, useState } from 'react';
import { ClipboardCopy, Dices, Save } from 'lucide-react';
import {
  checkWorld,
  describeGenerator,
  ensureBuiltinGenerators,
  listGenerators,
  listPalettes,
  type GeneratorDef,
  type ParamSpec,
  type WorldDef,
} from '@/lib/shortkit/library/worlds';

export interface WorldsGeneratorsTabProps {
  onPreviewWorld: (def: WorldDef) => void;
  onSaveWorld: (def: WorldDef) => Promise<void>;
}

function buildGeneratorPreviewWorld(
  gen: GeneratorDef,
  params: Record<string, unknown>,
  seed: number,
  paletteId: string
): WorldDef {
  const span = gen.id === 'streetBlock' || gen.id === 'forest' || gen.id === 'road' ? 12 : 8;
  return {
    version: 1,
    id: `gen_${gen.id.toLowerCase()}`.slice(0, 22),
    name: `${gen.name} Preview`,
    blurb: gen.blurb.slice(0, 96),
    tags: [...gen.tags.slice(0, 4)],
    hours: ['afternoon', 'dawn', 'night'],
    bounds: { x: [-span, span], z: [-span, span] },
    palette: paletteId,
    lighting: { base: gen.category === 'interior' ? 'indoor' : 'day', weather: 'clear' },
    materials: {
      ground: {
        preset: gen.category === 'nature' ? 'ground.grass' : 'concrete',
        color: gen.category === 'nature' ? '#6b944d' : '#9a9c9e',
      },
    },
    nodes: [
      {
        t: 'prim',
        shape: 'plane',
        size: [span * 2.4, 0.05, span * 2.4],
        pos: [0, -0.02, 0],
        mat: 'ground',
        cast: false,
        receive: true,
        ink: false,
        solid: false,
      },
      {
        t: 'ref',
        generator: gen.id,
        params,
        seed,
        palette: paletteId,
        anchors: true,
      },
    ],
    anchors: [
      { id: 'front', label: 'Front', pos: [0, 0, Math.min(span - 1.5, 4.5)], face: Math.PI },
      { id: 'side', label: 'Side', pos: [Math.min(span - 1.5, 4.0), 0, 2.0], face: -1.5 },
    ],
    source: 'user',
    storyReady: false,
  };
}

export function WorldsGeneratorsTab({ onPreviewWorld, onSaveWorld }: WorldsGeneratorsTabProps) {
  const generators = useMemo(() => {
    ensureBuiltinGenerators();
    return listGenerators();
  }, []);
  const palettes = useMemo(() => listPalettes(), []);

  const [genId, setGenId] = useState<string>(generators[0]?.id ?? 'house');
  const activeGen = useMemo(
    () => generators.find((g) => g.id === genId) ?? generators[0],
    [generators, genId]
  );

  const [paramDrafts, setParamDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [seed, setSeed] = useState<number>(42);
  const [paletteId, setPaletteId] = useState<string>('warmTown');
  const [copied, setCopied] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  const params = useMemo(() => {
    if (!activeGen) return {};
    return { ...activeGen.defaults, ...(paramDrafts[activeGen.id] ?? {}) };
  }, [activeGen, paramDrafts]);

  const previewRaw = useMemo(
    () => (activeGen ? buildGeneratorPreviewWorld(activeGen, params, seed, paletteId) : null),
    [activeGen, params, seed, paletteId]
  );
  const checked = useMemo(() => (previewRaw ? checkWorld(previewRaw) : null), [previewRaw]);
  const desc = useMemo(() => (activeGen ? describeGenerator(activeGen.id) : ''), [activeGen]);

  const updateParam = (key: string, val: unknown) => {
    if (!activeGen) return;
    const nextParams = { ...params, [key]: val };
    setParamDrafts((prev) => ({ ...prev, [activeGen.id]: nextParams }));
    const nextRaw = buildGeneratorPreviewWorld(activeGen, nextParams, seed, paletteId);
    const res = checkWorld(nextRaw);
    if (res.world) onPreviewWorld(res.world);
  };

  const applyPreview = (nextGen: GeneratorDef, nextSeed: number, nextPal: string) => {
    const nextParams = { ...nextGen.defaults, ...(paramDrafts[nextGen.id] ?? {}) };
    const res = checkWorld(buildGeneratorPreviewWorld(nextGen, nextParams, nextSeed, nextPal));
    if (res.world) onPreviewWorld(res.world);
  };

  const handleSelectGen = (g: GeneratorDef) => {
    setGenId(g.id);
    applyPreview(g, seed, paletteId);
  };

  const handleRandomSeed = () => {
    const nextSeed = Math.floor(Math.random() * 9999) + 1;
    setSeed(nextSeed);
    if (activeGen) applyPreview(activeGen, nextSeed, paletteId);
  };

  const handleCopyJson = async () => {
    if (!previewRaw) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(previewRaw, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSave = async () => {
    if (!checked?.world || !activeGen) return;
    setSaving(true);
    try {
      const saveId = `${activeGen.id}_${seed}`.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 22);
      await onSaveWorld({
        ...checked.world,
        id: saveId,
        name: `${activeGen.name} #${seed}`,
        source: 'user',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!activeGen) return null;

  const grouped = new Map<string, GeneratorDef[]>();
  for (const g of generators) {
    const arr = grouped.get(g.category) ?? [];
    arr.push(g);
    grouped.set(g.category, arr);
  }

  return (
    <div className="space-y-4">
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
            Parametric Generators ({generators.length})
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRandomSeed}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
            >
              <Dices className="w-3.5 h-3.5" />
              <span>Seed {seed}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyJson()}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
            >
              <ClipboardCopy className="w-3.5 h-3.5" />
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {[...grouped.entries()].map(([cat, items]) => (
            <div key={cat} className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                {cat}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {items.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => handleSelectGen(g)}
                    className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold border transition-colors ${
                      activeGen.id === g.id
                        ? 'jexra-gradient border-transparent'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">
              {activeGen.name}
            </h3>
            <p className="text-xs text-[var(--jx-text-2)] mt-0.5">{activeGen.blurb}</p>
          </div>
          <button
            type="button"
            disabled={saving || !checked?.world}
            onClick={() => void handleSave()}
            className="min-h-[38px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving…' : 'Add to new world'}</span>
          </button>
        </div>

        {/* Palette picker */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--jx-text-2)]">Palette</div>
          <div className="flex flex-wrap gap-1.5">
            {palettes.map((pal) => (
              <button
                key={pal.id}
                type="button"
                onClick={() => {
                  setPaletteId(pal.id);
                  applyPreview(activeGen, seed, pal.id);
                }}
                className={`min-h-[32px] px-2 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 ${
                  paletteId === pal.id
                    ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/10 text-[var(--jx-accent)] font-semibold'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full border border-black/10" style={{ backgroundColor: pal.accent }} />
                <span>{pal.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Auto-generated ParamSpec controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--jx-border)]">
          {(Object.entries(activeGen.params) as [string, ParamSpec][]).map(([key, spec]) => {
            const val = params[key];
            if (spec.type === 'number') {
              const numVal = typeof val === 'number' ? val : spec.default;
              return (
                <label key={key} className="space-y-1 text-xs block">
                  <div className="flex justify-between text-[var(--jx-text-2)]">
                    <span className="font-medium">{spec.label}</span>
                    <span className="font-mono tabular-nums">{numVal}</span>
                  </div>
                  <input
                    type="range"
                    min={spec.min}
                    max={spec.max}
                    step={spec.step ?? (spec.int ? 1 : 0.1)}
                    value={numVal}
                    onChange={(e) => updateParam(key, spec.int ? Math.round(Number(e.target.value)) : Number(e.target.value))}
                    className="w-full accent-[var(--jx-accent)]"
                  />
                </label>
              );
            }
            if (spec.type === 'enum') {
              return (
                <div key={key} className="space-y-1 text-xs">
                  <div className="font-medium text-[var(--jx-text-2)]">{spec.label}</div>
                  <div className="flex flex-wrap gap-1">
                    {spec.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => updateParam(key, opt)}
                        className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium capitalize ${
                          val === opt
                            ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-accent)] font-semibold'
                            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              );
            }
            if (spec.type === 'boolean') {
              const checkedVal = Boolean(val);
              return (
                <label key={key} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs cursor-pointer">
                  <span className="font-medium text-[var(--jx-text)]">{spec.label}</span>
                  <input
                    type="checkbox"
                    checked={checkedVal}
                    onChange={(e) => updateParam(key, e.target.checked)}
                    className="w-4 h-4 accent-[var(--jx-accent)]"
                  />
                </label>
              );
            }
            return (
              <label key={key} className="space-y-1 text-xs block">
                <div className="font-medium text-[var(--jx-text-2)]">{spec.label}</div>
                <input
                  type={spec.type === 'color' ? 'color' : 'text'}
                  value={typeof val === 'string' ? val : spec.default}
                  maxLength={spec.type === 'text' ? spec.max : undefined}
                  onChange={(e) => updateParam(key, e.target.value)}
                  className="w-full min-h-[34px] rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2 text-xs text-[var(--jx-text)]"
                />
              </label>
            );
          })}
        </div>

        {/* Stats + compact descriptor */}
        {checked && (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--jx-border)] text-[11px]">
            <span className="rounded-lg px-2 py-1 bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono">
              {checked.stats.pieces} pcs
            </span>
            <span className="rounded-lg px-2 py-1 bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono">
              {checked.stats.triangles.toLocaleString()} tris
            </span>
            <span className="rounded-lg px-2 py-1 bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono">
              {checked.stats.draws} draws
            </span>
            <span className="rounded-lg px-2 py-1 bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono">
              {checked.stats.materials} mats
            </span>
          </div>
        )}

        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5 text-[11px] font-mono text-[var(--jx-text-2)] break-words">
          {desc}
        </div>
      </section>
    </div>
  );
}
