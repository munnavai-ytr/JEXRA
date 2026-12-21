'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search, SlidersHorizontal } from 'lucide-react';
import { hydrateLabCharacters } from '@/lib/lab/hydrate';
import { hydrateCharacterThumbs } from '@/lib/lab/thumbs';
import {
  BODY_PRESETS,
  BODY_PRESET_IDS,
  CHARACTER_TAGS,
  type BodyPreset,
  type CharacterDef,
} from '@/lib/shortkit/library';
import { CharacterThumb } from './CharacterThumb';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

function CharactersLibraryInner() {
  const [characters, setCharacters] = useState<CharacterDef[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, Blob>>({});
  const [thumbsDone, setThumbsDone] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [bodyFilter, setBodyFilter] = useState<BodyPreset | 'all'>('all');
  const [refreshTick, setRefreshTick] = useState(0);

  const reload = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    void hydrateLabCharacters().then((list) => {
      if (!active) return;
      setCharacters(list);
      setThumbsDone(false);

      void hydrateCharacterThumbs(list, {
        signal: controller.signal,
        onThumb: (id, blob) => {
          if (!active) return;
          setThumbs((prev) => ({ ...prev, [id]: blob }));
        },
        onWebGLUnavailable: () => {
          if (!active) return;
          setWebglUnavailable(true);
        },
      }).finally(() => {
        if (active) setThumbsDone(true);
      });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshTick]);

  const availableTags = useMemo(() => {
    const set = new Set<string>(CHARACTER_TAGS);
    for (const c of characters) {
      for (const t of c.tags) set.add(t);
    }
    return [...set];
  }, [characters]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return characters.filter((c) => {
      if (tagFilter !== 'all' && !c.tags.includes(tagFilter)) return false;
      if (bodyFilter !== 'all' && c.body !== bodyFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.blurb.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [characters, query, tagFilter, bodyFilter]);

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Characters"
        subtitle={`${characters.length} character${characters.length === 1 ? '' : 's'}`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        onPackChanged={reload}
      />

      <p className="text-xs text-[var(--jx-text-2)] leading-[1.6] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2.5">
        Custom characters imported via Library pack are previewable here and stored locally, but are not yet selectable in the film flow.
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
              placeholder="Search characters, tags, or id..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
          </div>

          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[var(--jx-text-3)] shrink-0 sm:hidden" />
            <select
              aria-label="Filter by body preset"
              value={bodyFilter}
              onChange={(e) => setBodyFilter(e.target.value as BodyPreset | 'all')}
              className="flex-1 sm:w-40 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            >
              <option value="all">All bodies</option>
              {BODY_PRESET_IDS.map((b) => (
                <option key={b} value={b}>
                  {BODY_PRESETS[b].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setTagFilter('all')}
            className={`min-h-[36px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
              tagFilter === 'all'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
            }`}
          >
            All tags
          </button>
          {availableTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setTagFilter(tag)}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                tagFilter === tag
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-sm text-[var(--jx-text-2)]">
          No characters match your filter.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {filtered.map((def) => (
            <Link
              key={def.id}
              href={`/lab/characters/${def.id}`}
              className="group rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden flex flex-col hover:border-[var(--jx-accent)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <div className="relative aspect-[6/7] bg-[#E9E5DF] overflow-hidden">
                <CharacterThumb
                  def={def}
                  blob={thumbs[def.id] ?? null}
                  pending={!thumbsDone && !thumbs[def.id]}
                  webglUnavailable={webglUnavailable}
                />
                <span
                  className={`absolute bottom-2 left-2 rounded-lg px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                    def.source === 'builtin'
                      ? 'bg-black/60 text-white'
                      : 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                  }`}
                >
                  {def.source}
                </span>
              </div>

              <div className="p-3 space-y-1.5 flex-1 flex flex-col">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-display font-bold text-[var(--jx-text)] truncate leading-[1.3]">
                    {def.name}
                  </h2>
                  <span className="text-[11px] text-[var(--jx-text-3)] shrink-0">
                    {BODY_PRESETS[def.body].label}
                  </span>
                </div>
                {def.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {def.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-[var(--jx-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--jx-text-2)]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function CharactersLibrary() {
  return (
    <LabOwnerGate>
      <CharactersLibraryInner />
    </LabOwnerGate>
  );
}
