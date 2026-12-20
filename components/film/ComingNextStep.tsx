'use client';

import React from 'react';
import { ArrowLeft, CheckCircle2, Clapperboard, LayoutList, Users } from 'lucide-react';
import { getCastLook } from '@/lib/film/castLooks';
import { scriptStats } from '@/lib/film/text/stats';
import { formatMmSs, type FilmDraft, type FilmStep } from '@/lib/film/types';
import { FilmActionBar, FilmActionBarSpacer } from './FilmActionBar';

const STEP_COPY: Record<
  Exclude<FilmStep, 'voice'>,
  { title: string; promise: string; icon: React.ComponentType<{ className?: string }> }
> = {
  characters: {
    title: 'Characters',
    promise: 'Next: AI reads your script and finds the main characters.',
    icon: Users,
  },
  plan: {
    title: 'Scene Plan',
    promise: 'Next: AI maps every sentence of your voice into camera shots and scenes.',
    icon: LayoutList,
  },
  create: {
    title: 'Video',
    promise: 'Next: JEXRA builds the video, mixes in your voice, and exports an MP4.',
    icon: Clapperboard,
  },
  done: {
    title: 'Done',
    promise: 'Your finished video will be ready to watch and download here.',
    icon: CheckCircle2,
  },
};

const QUALITY_LABEL = {
  good: 'Good',
  fair: 'Fair',
  rough: 'Rough',
} as const;

export function ComingNextStep({
  step,
  draft,
  onBack,
}: {
  step: Exclude<FilmStep, 'voice'>;
  draft: FilmDraft;
  onBack: () => void;
}) {
  const meta = STEP_COPY[step];
  const Icon = meta.icon;
  const stats = scriptStats(draft.scriptText);
  const sentenceCount = draft.timing?.sentences.length ?? stats.sentences;
  const durationLabel = draft.voice ? formatMmSs(draft.voice.durationSec) : '—';
  const qualityLabel = draft.timing ? QUALITY_LABEL[draft.timing.quality] : '—';
  const characters = draft.analysis?.characters ?? [];
  const scenesCount = draft.analysis?.scenes.length ?? 0;

  return (
    <div className="max-w-xl mx-auto space-y-4">
      <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 space-y-5">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5 text-[var(--jx-accent)]" />
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-lg font-display font-semibold text-[var(--jx-text)] leading-tight">
              {meta.title}
            </h1>
            <p className="text-xs font-medium text-[var(--jx-text-2)]">Next update</p>
          </div>
        </div>

        <p className="text-sm text-[var(--jx-text-2)] leading-[1.65] break-words">
          {meta.promise}
        </p>

        <div className="border-t border-[var(--jx-border)] pt-4 space-y-3">
          <h2 className="text-xs font-semibold text-[var(--jx-text-2)]">
            Saved from Script &amp; Cast
          </h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-[var(--jx-text-2)]">Script words</dt>
              <dd className="font-semibold text-[var(--jx-text)] tabular-nums mt-0.5">
                {stats.words}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--jx-text-2)]">Voice length</dt>
              <dd className="font-semibold text-[var(--jx-text)] tabular-nums mt-0.5">
                {durationLabel}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--jx-text-2)]">Sentences</dt>
              <dd className="font-semibold text-[var(--jx-text)] tabular-nums mt-0.5">
                {sentenceCount}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--jx-text-2)]">Timing quality</dt>
              <dd className="font-semibold text-[var(--jx-text)] mt-0.5">{qualityLabel}</dd>
            </div>
            {characters.length > 0 && (
              <>
                <div>
                  <dt className="text-xs text-[var(--jx-text-2)]">Characters</dt>
                  <dd className="font-semibold text-[var(--jx-text)] tabular-nums mt-0.5">
                    {characters.length}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--jx-text-2)]">Scenes</dt>
                  <dd className="font-semibold text-[var(--jx-text)] tabular-nums mt-0.5">
                    {scenesCount}
                  </dd>
                </div>
              </>
            )}
          </dl>

          {characters.length > 0 && (
            <div className="pt-2 space-y-1.5">
              <p className="text-xs text-[var(--jx-text-2)]">Cast list</p>
              <ul className="space-y-1.5">
                {characters.map((c) => (
                  <li
                    key={c.id}
                    className="text-xs text-[var(--jx-text)] flex items-center justify-between gap-2"
                  >
                    <span className="font-medium truncate leading-[1.65] py-0.5">{c.name}</span>
                    <span className="text-[var(--jx-text-2)] shrink-0">
                      {getCastLook(c.lookId).label}
                      {c.role === 'main' ? ' · Main' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <FilmActionBarSpacer />
      <FilmActionBar>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] w-full px-5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Characters
        </button>
      </FilmActionBar>
    </div>
  );
}
