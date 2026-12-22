'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CopyPlus, Eye, Moon, Sun, Sunrise, ChevronDown, ChevronUp } from 'lucide-react';
import {
  QUALITY_TARGETS,
  WORLD_TAGS,
  checkWorld,
  drawWorldMap,
  expandWorld,
  instantiateTemplate,
  listTemplates,
  scoreWorld,
  type QualityParts,
  type WorldDef,
  type WorldHour,
  type WorldTag,
} from '@/lib/shortkit/library/worlds';

export interface WorldsTemplatesTabProps {
  onOpenIn3D: (def: WorldDef) => void;
  onDuplicateWorld: (def: WorldDef) => Promise<void>;
}

const PART_ROWS: { key: keyof QualityParts; label: string }[] = [
  { key: 'detail', label: 'Detail' },
  { key: 'palette', label: 'Palette' },
  { key: 'proportion', label: 'Proportion' },
  { key: 'clutter', label: 'Clutter' },
  { key: 'composition', label: 'Composition' },
  { key: 'lighting', label: 'Lighting' },
  { key: 'perf', label: 'Perf' },
];

function scoreChipTone(score: number): string {
  if (score >= 85) {
    return 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
  }
  if (score >= 70) {
    return 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300';
  }
  return 'border-red-500/40 bg-red-500/12 text-red-600 dark:text-red-300';
}

function HourMiniIcon({ hour }: { hour: WorldHour }) {
  switch (hour) {
    case 'dawn':
      return <Sunrise className="w-3 h-3" />;
    case 'night':
      return <Moon className="w-3 h-3" />;
    default:
      return <Sun className="w-3 h-3" />;
  }
}

function LazyMapThumb({ world }: { world: WorldDef }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(
    () => typeof window !== 'undefined' && typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || visible || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const clean = checkWorld(world).world ?? world;
    const expanded = expandWorld(clean);
    drawWorldMap(ctx as unknown as Parameters<typeof drawWorldMap>[0], expanded, clean, {
      size: 168,
      showAnchors: true,
      showCams: false,
      showGrid: true,
    });
  }, [visible, world]);

  return (
    <div
      ref={wrapRef}
      className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border border-[var(--jx-border)] bg-[var(--jx-surface)] shrink-0 flex items-center justify-center"
    >
      {visible ? (
        <canvas
          ref={canvasRef}
          width={168}
          height={168}
          className="w-full h-full block"
          aria-label={`Top-down map of ${world.name}`}
        />
      ) : (
        <span className="text-[10px] text-[var(--jx-text-3)]">Map…</span>
      )}
    </div>
  );
}

export function WorldsTemplatesTab({ onOpenIn3D, onDuplicateWorld }: WorldsTemplatesTabProps) {
  const templates = useMemo(() => listTemplates(), []);
  const [tagFilter, setTagFilter] = useState<WorldTag | 'all'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const copyCountRef = useRef<number>(0);

  const reports = useMemo(() => {
    const map = new Map<string, ReturnType<typeof scoreWorld>>();
    for (const t of templates) {
      map.set(t.id, scoreWorld(t));
    }
    return map;
  }, [templates]);

  const filtered = useMemo(() => {
    if (tagFilter === 'all') return templates;
    return templates.filter((t) => (t.tags ?? []).includes(tagFilter));
  }, [templates, tagFilter]);

  const handleDuplicate = async (template: WorldDef) => {
    setBusyId(template.id);
    try {
      copyCountRef.current += 1;
      const slug = `${template.id.slice(0, 22)}_copy_${copyCountRef.current}`;
      const copy = instantiateTemplate(template.id, slug);
      if (!copy) return;
      await onDuplicateWorld({
        ...copy,
        name: `${template.name} Copy`,
        source: 'user',
        storyReady: false,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
            Ready-Made Templates ({filtered.length} / {templates.length})
          </h2>
          <p className="text-xs text-[var(--jx-text-2)]">
            Built from generators + palettes + anchors. Open in 3D or duplicate to customize.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setTagFilter('all')}
          className={`shrink-0 min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
            tagFilter === 'all'
              ? 'jexra-gradient border-transparent'
              : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
          }`}
        >
          All
        </button>
        {WORLD_TAGS.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => setTagFilter(tag)}
            className={`shrink-0 min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold capitalize border transition-colors ${
              tagFilter === tag
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
            }`}
          >
            {tag}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {filtered.map((t) => {
          const report = reports.get(t.id)!;
          const isOpen = expandedId === t.id;
          return (
            <div
              key={t.id}
              className="rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] p-3 flex flex-col gap-2.5"
            >
              <div className="flex items-start gap-3">
                <LazyMapThumb world={t} />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-display font-bold text-[var(--jx-text)] truncate">
                        {t.name}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--jx-text-3)] truncate">
                        {t.id}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : t.id)}
                      aria-label={`Toggle quality breakdown for ${t.name}`}
                      className={`shrink-0 px-2 py-1 rounded-lg border text-[11px] font-bold tabular-nums inline-flex items-center gap-1 ${scoreChipTone(report.score)}`}
                    >
                      <span>{report.score}</span>
                      {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {(t.tags ?? []).slice(0, 4).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md px-1.5 py-0.5 text-[10px] font-medium capitalize bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--jx-text-2)]">
                    <span className="inline-flex items-center gap-1">
                      {t.hours.map((h) => (
                        <span key={h} title={h} className="inline-flex">
                          <HourMiniIcon hour={h} />
                        </span>
                      ))}
                    </span>
                    <span className="text-[var(--jx-text-3)]">·</span>
                    <span className="tabular-nums">{t.anchors.length} anchors</span>
                  </div>
                </div>
              </div>

              {isOpen && (
                <div className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 space-y-1.5">
                  {PART_ROWS.map(({ key, label }) => {
                    const val = report.parts[key];
                    const target = QUALITY_TARGETS[key];
                    const ok = val >= target;
                    return (
                      <div key={key} className="space-y-0.5 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--jx-text-2)]">{label}</span>
                          <span className={`font-mono tabular-nums font-semibold ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                            {val} / {target}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden relative">
                          <div
                            className={`h-full rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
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
              )}

              <div className="flex items-center gap-2 pt-1 border-t border-[var(--jx-border)]/60">
                <button
                  type="button"
                  onClick={() => onOpenIn3D(t)}
                  className="flex-1 min-h-[38px] px-3 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Open in 3D</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === t.id}
                  onClick={() => void handleDuplicate(t)}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <CopyPlus className="w-3.5 h-3.5" />
                  <span>{busyId === t.id ? 'Copying…' : 'Duplicate'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
