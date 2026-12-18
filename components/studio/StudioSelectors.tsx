'use client';

import React from 'react';
import { Clapperboard, MapPin } from 'lucide-react';
import { getDemo, listDemos, type DemoStory } from '@/lib/shortkit/engine/demos';
import { SET_LIST, getSet } from '@/lib/shortkit/engine/sets/registry';

export const StudioSelectors = React.memo(function StudioSelectors({
  demos,
  activeDemoId,
  selectedSetId,
  disabled,
  onDemoSelect,
  onSetChange,
}: {
  demos?: DemoStory[];
  activeDemoId: string | null;
  selectedSetId: string;
  disabled: boolean;
  onDemoSelect: (id: string | null) => void;
  onSetChange: (id: string) => void;
}) {
  const demoItems = demos ?? listDemos();
  const activeDemo = activeDemoId ? getDemo(activeDemoId) : null;
  const selectedSet = getSet(selectedSetId);

  return (
    <>
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]">
          <span className="flex items-center gap-1.5">
            <Clapperboard className="w-3.5 h-3.5" />
            <span>Demo / Generated story</span>
          </span>
          <span className="font-mono text-[11px] truncate max-w-[180px]">
            {activeDemo ? activeDemo.subtitle : 'Free set inspect'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onDemoSelect(null)}
            className={`min-h-[36px] rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 ${
              activeDemoId === null
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            Free set
          </button>
          {demoItems.map((d) => (
            <button
              key={d.id}
              type="button"
              disabled={disabled}
              onClick={() => onDemoSelect(d.id)}
              className={`min-h-[36px] rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 truncate ${
                activeDemoId === d.id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {d.generated ? `${d.title} (${Math.round(d.frames / 30)}s)` : d.title}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)]">
          <span className="flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" />
            <span>3D Set</span>
          </span>
          <span className="font-mono text-[11px]">
            {Object.keys(selectedSet.anchors).length} anchors
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {SET_LIST.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={disabled}
              onClick={() => onSetChange(s.id)}
              className={`min-h-[38px] rounded-xl px-2 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 ${
                selectedSetId === s.id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      </section>
    </>
  );
});
