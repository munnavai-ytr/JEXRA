'use client';

import { memo } from 'react';
import { ChevronRight, Plus, Sparkles } from 'lucide-react';
import { formatSkillDate } from '@/lib/skills';
import { SkillRecord } from '@/lib/types';

interface SkillRowProps {
  skill: SkillRecord;
  onOpenSkill: (skill: SkillRecord) => void;
}

const SkillRow = memo(function SkillRow({ skill, onOpenSkill }: SkillRowProps) {
  const updatedLabel = formatSkillDate(skill.updatedAt);

  return (
    <button
      type="button"
      onClick={() => onOpenSkill(skill)}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 68px',
      }}
      className="w-full min-h-[60px] rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-transform duration-150 ease-out active:scale-[0.98] active:bg-[var(--jx-surface-2)] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[var(--jx-text)] leading-[1.45] truncate">
            {skill.name}
          </p>
          {updatedLabel && (
            <p className="text-xs text-[var(--jx-text-3)] leading-[1.4] truncate">
              Updated {updatedLabel}
            </p>
          )}
        </div>
      </div>

      <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
    </button>
  );
});

interface SkillsTabPanelProps {
  skills: SkillRecord[];
  skillsLoading: boolean;
  onAddSkill: () => void;
  onOpenSkill: (skill: SkillRecord) => void;
}

export function SkillsTabPanel({
  skills,
  skillsLoading,
  onAddSkill,
  onOpenSkill,
}: SkillsTabPanelProps) {
  if (skillsLoading && skills.length === 0) {
    return (
      <div className="space-y-2.5" aria-label="Loading Skills" aria-busy="true">
        {[1, 2, 3].map((item) => (
          <div
            key={item}
            className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 flex items-center gap-3"
          >
            <div className="relative w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] overflow-hidden shrink-0">
              <div
                className="jx-shimmer motion-reduce:animate-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.06) 50%, transparent 100%)',
                }}
              />
            </div>
            <div className="flex-1 space-y-2">
              <div className="relative h-3.5 w-44 rounded-md bg-[var(--jx-surface-2)] overflow-hidden">
                <div
                  className="jx-shimmer motion-reduce:animate-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.06) 50%, transparent 100%)',
                  }}
                />
              </div>
              <div className="relative h-3 w-24 rounded-md bg-[var(--jx-surface-2)] overflow-hidden">
                <div
                  className="jx-shimmer motion-reduce:animate-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.06) 50%, transparent 100%)',
                  }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (skills.length === 0) {
    return (
      <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-5 py-10 text-center space-y-4">
        <div className="w-11 h-11 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center mx-auto">
          <Sparkles className="w-5 h-5 text-[var(--jx-accent)]" />
        </div>
        <p className="text-xs sm:text-sm text-[var(--jx-text-2)] max-w-xs mx-auto leading-[1.6]">
          Upload a text or Markdown Skill to guide how JEXRA directs your videos.
        </p>
        <button
          type="button"
          onClick={onAddSkill}
          className="min-h-[44px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Plus className="w-4 h-4" />
          <span>Add Skill</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onAddSkill}
          className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-transform duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Plus className="w-4 h-4" />
          <span>Add Skill</span>
        </button>
      </div>

      <div className="space-y-2.5">
        {skills.map((skill) => (
          <SkillRow key={skill.id} skill={skill} onOpenSkill={onOpenSkill} />
        ))}
      </div>
    </div>
  );
}
