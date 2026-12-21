'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Repeat,
  Search,
  StickyNote,
  XCircle,
} from 'lucide-react';
import { getAllAnimNotes } from '@/lib/lab/db';
import { hydrateLabAnimations } from '@/lib/lab/hydrate';
import {
  ANIM_CATEGORIES,
  ANIM_FPS,
  checkClipAllRigs,
  type AnimCategory,
  type AnimClipDef,
  type CheckResult,
} from '@/lib/shortkit/library';
import { CopyAnimNotesButton } from './CopyAnimNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

const CATEGORY_LABELS: Record<AnimCategory, string> = {
  locomotion: 'Locomotion',
  gesture: 'Gestures',
  reaction: 'Reactions',
  interaction: 'Interactions',
  posture: 'Postures',
  fall: 'Falls & Recovery',
};

function AnimationsLibraryInner() {
  const [clips, setClips] = useState<AnimClipDef[]>([]);
  const [noteIds, setNoteIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<AnimCategory | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'A' | 'B'>('all');
  const [refreshTick, setRefreshTick] = useState(0);

  const reload = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([hydrateLabAnimations(), getAllAnimNotes()]).then(([list, notes]) => {
      if (!active) return;
      setClips(list);
      setNoteIds(new Set(notes.map((n) => n.id)));
    });
    return () => {
      active = false;
    };
  }, [refreshTick]);

  const checkMap = useMemo(() => {
    const map = new Map<string, CheckResult>();
    for (const clip of clips) {
      map.set(clip.id, checkClipAllRigs(clip));
    }
    return map;
  }, [clips]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clips.filter((clip) => {
      if (categoryFilter !== 'all' && clip.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && (clip.priority ?? 'B') !== priorityFilter) return false;
      if (!q) return true;
      return (
        clip.name.toLowerCase().includes(q) ||
        clip.id.toLowerCase().includes(q) ||
        clip.blurb.toLowerCase().includes(q) ||
        clip.category.toLowerCase().includes(q) ||
        clip.tags.some((t) => t.toLowerCase().includes(q)) ||
        (clip.needsProp ?? '').toLowerCase().includes(q)
      );
    });
  }, [clips, query, categoryFilter, priorityFilter]);

  const grouped = useMemo(() => {
    const buckets: Array<{ category: AnimCategory; items: AnimClipDef[] }> = [];
    for (const cat of ANIM_CATEGORIES) {
      const items = filtered.filter((c) => c.category === cat);
      if (items.length > 0) buckets.push({ category: cat, items });
    }
    return buckets;
  }, [filtered]);

  const summary = useMemo(() => {
    let okCount = 0;
    let warnCount = 0;
    let errCount = 0;
    for (const res of checkMap.values()) {
      if (!res.ok) errCount += 1;
      else if (res.warnings.length > 0) warnCount += 1;
      else okCount += 1;
    }
    return { okCount, warnCount, errCount };
  }, [checkMap]);

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Animations"
        subtitle={`${clips.length} clips · ${summary.okCount} clean · ${summary.warnCount} warn${summary.errCount > 0 ? ` · ${summary.errCount} err` : ''}`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        defaultPackKind="animations"
        onPackChanged={reload}
        extraAction={<CopyAnimNotesButton compact />}
      />

      <p className="text-xs text-[var(--jx-text-2)] leading-[1.6] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2.5">
        Tap any clip to watch it on any character, slow it down, check rig limits, and save review notes on this device. Non-prop clips are now active in ShortSpec and film plans; prop clips stay Lab-only until props land.
      </p>

      {/* Search & Filters */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clips, tags, props, or id..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
          </div>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | 'A' | 'B')}
            className="sm:w-36 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
          >
            <option value="all">All priorities</option>
            <option value="A">Priority A</option>
            <option value="B">Priority B</option>
          </select>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
              categoryFilter === 'all'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
            }`}
          >
            All ({clips.length})
          </button>
          {ANIM_CATEGORIES.map((cat) => {
            const count = clips.filter((c) => c.category === cat).length;
            if (count === 0) return null;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                  categoryFilter === cat
                    ? 'jexra-gradient border-transparent'
                    : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {CATEGORY_LABELS[cat]} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Category-grouped list */}
      {grouped.length === 0 ? (
        <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-sm text-[var(--jx-text-2)]">
          No animations match your filter.
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map(({ category, items }) => (
            <section key={category} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-display font-bold uppercase tracking-wider text-[var(--jx-text-2)]">
                  {CATEGORY_LABELS[category]}
                </h2>
                <span className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
                  {items.length}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {items.map((clip) => {
                  const res = checkMap.get(clip.id);
                  const secs = (clip.frames / ANIM_FPS).toFixed(2);
                  const hasNote = noteIds.has(clip.id);
                  const priority = clip.priority ?? 'B';

                  return (
                    <Link
                      key={clip.id}
                      href={`/lab/animations/${clip.id}`}
                      className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 flex flex-col gap-2 hover:border-[var(--jx-accent)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-sm font-display font-bold text-[var(--jx-text)] truncate leading-[1.3]">
                              {clip.name}
                            </h3>
                            {hasNote && (
                              <StickyNote
                                className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0"
                                aria-label="Has saved note"
                              />
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-[var(--jx-text-3)] truncate">
                            {clip.id}
                            {clip.source === 'custom' ? ' · custom' : ''}
                          </p>
                        </div>

                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                            priority === 'A'
                              ? 'bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                              : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                          }`}
                        >
                          {priority}
                        </span>
                      </div>

                      <p className="text-xs text-[var(--jx-text-2)] leading-[1.5] line-clamp-2 flex-1">
                        {clip.blurb}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--jx-border)] text-[11px]">
                        <span className="text-[var(--jx-text-2)] tabular-nums font-medium">
                          {secs}s ({clip.frames}f)
                        </span>

                        {clip.loop && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--jx-text-2)]">
                            <Repeat className="w-3 h-3" />
                            loop
                          </span>
                        )}

                        {clip.needsProp && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--jx-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--jx-text-2)]">
                            <Box className="w-3 h-3" />
                            {clip.needsProp}
                          </span>
                        )}

                        <span className="ml-auto inline-flex items-center gap-1 font-medium tabular-nums">
                          {res && !res.ok ? (
                            <>
                              <XCircle className="w-3.5 h-3.5 text-rose-500" />
                              <span className="text-rose-500">
                                {res.errors.length} err
                              </span>
                            </>
                          ) : res && res.warnings.length > 0 ? (
                            <>
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                              <span className="text-amber-600 dark:text-amber-400">
                                {res.warnings.length} warn
                              </span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                              <span className="text-emerald-600 dark:text-emerald-400">
                                ok
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function AnimationsLibrary() {
  return (
    <LabOwnerGate>
      <AnimationsLibraryInner />
    </LabOwnerGate>
  );
}
