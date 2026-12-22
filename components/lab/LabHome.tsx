'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRightLeft,
  Box,
  Camera,
  FlaskConical,
  Globe,
  Layers,
  PersonStanding,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-react';
import {
  hydrateLabAnimations,
  hydrateLabCharacters,
  hydrateLabProps,
  hydrateLabWorlds,
} from '@/lib/lab/hydrate';
import { getLabSections, type LabSectionId } from '@/lib/lab/sections';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

const SECTION_ICONS: Record<LabSectionId, typeof Users> = {
  characters: Users,
  animations: PersonStanding,
  camera: Camera,
  effects: Sparkles,
  props: Box,
  inserts: Layers,
  worlds: Globe,
  transitions: ArrowRightLeft,
  'ai-studio': Wand2,
  'test-bench': FlaskConical,
};

function LabHomeInner() {
  const searchParams = useSearchParams();
  const sectionParam = searchParams.get('section') as LabSectionId | null;
  const [charCount, setCharCount] = useState(7);
  const [animCount, setAnimCount] = useState(38);
  const [propCount, setPropCount] = useState(24);
  const [worldCount, setWorldCount] = useState(3);

  const reload = useCallback(() => {
    void hydrateLabCharacters().then((list) => setCharCount(list.length));
    void hydrateLabAnimations().then((list) => setAnimCount(list.length));
    void hydrateLabProps().then((list) => setPropCount(list.length));
    void hydrateLabWorlds().then((list) => setWorldCount(list.length));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const sections = getLabSections(charCount, animCount, propCount, worldCount);
  const selectedPlaceholder = sectionParam
    ? sections.find((s) => s.id === sectionParam && !s.active)
    : undefined;

  if (selectedPlaceholder) {
    const Icon = SECTION_ICONS[selectedPlaceholder.id];
    return (
      <div className="max-w-3xl mx-auto space-y-5 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
        <LabTopBar
          title={selectedPlaceholder.title}
          subtitle="Coming in the next update"
          backHref="/lab"
          backLabel="Back to Engine Lab"
          onPackChanged={reload}
        />

        <div className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center">
            <Icon className="w-6 h-6 text-[var(--jx-accent)]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-display font-bold text-[var(--jx-text)] leading-[1.3]">
              {selectedPlaceholder.title} — Coming in the next update
            </h2>
            <p className="text-sm text-[var(--jx-text-2)] leading-[1.6]">
              {selectedPlaceholder.description}
            </p>
          </div>

          {selectedPlaceholder.readOnlyItems && selectedPlaceholder.readOnlyItems.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[var(--jx-border)]">
              <p className="text-xs font-semibold text-[var(--jx-text-2)]">
                Currently in the engine ({selectedPlaceholder.readOnlyItems.length}, read-only)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {selectedPlaceholder.readOnlyItems.map((item) => (
                  <span
                    key={item}
                    className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-xs font-mono text-[var(--jx-text)]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          )}

          <Link
            href="/lab"
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] inline-flex items-center gap-2 hover:border-[var(--jx-accent)]/50"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Engine Lab</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Engine Lab"
        subtitle="Owner-only library foundation"
        backHref="/admin"
        backLabel="Back to Admin"
        onPackChanged={reload}
      />

      <p className="text-xs text-[var(--jx-text-2)] leading-[1.6]">
        Library items are versioned JSON data only. Custom characters imported here are stored locally on this device and are not yet selectable in the film flow.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {sections.map((section) => {
          const Icon = SECTION_ICONS[section.id];
          return (
            <Link
              key={section.id}
              href={section.href}
              className={`rounded-[20px] bg-[var(--jx-surface)] border p-4 flex flex-col gap-3 min-h-[128px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                section.active
                  ? 'border-[var(--jx-border)] hover:border-[var(--jx-accent)]/60'
                  : 'border-[var(--jx-border)] opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
                  <Icon
                    className={`w-5 h-5 ${
                      section.active ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                    }`}
                  />
                </div>
                <span
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium leading-none ${
                    section.active
                      ? 'bg-[var(--jx-accent)]/12 text-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {section.active ? 'Ready' : 'Next update'}
                </span>
              </div>

              <div className="space-y-1 flex-1">
                <h2 className="text-sm font-display font-bold text-[var(--jx-text)] leading-[1.3]">
                  {section.title}
                </h2>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
                  {section.description}
                </p>
              </div>

              {section.countLabel && (
                <p className="text-[11px] font-medium text-[var(--jx-text-3)] tabular-nums">
                  {section.countLabel}
                </p>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function LabHome() {
  return (
    <LabOwnerGate>
      <LabHomeInner />
    </LabOwnerGate>
  );
}
