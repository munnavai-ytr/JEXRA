'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Save,
} from 'lucide-react';
import { SET_LIST, getSet } from '@/lib/shortkit/engine/sets/registry';
import type { SetHour } from '@/lib/shortkit/engine/sets/types';
import { LIMITS, type ShortSpec } from '@/lib/shortkit/spec/schema';
import { getCompatibleSetsForSpec, type SpecEvaluation } from '@/lib/story/edit';
import type { StoryVideoMeta } from '@/lib/story/types';

function actorLabel(spec: ShortSpec, localId: string): string {
  const entry = spec.cast.find((c) => c.id === localId);
  if (!entry) return localId;
  return entry.castId.charAt(0).toUpperCase() + entry.castId.slice(1);
}

function hourLabel(h: SetHour): string {
  return h.charAt(0).toUpperCase() + h.slice(1);
}

export function ReviewStep({
  spec,
  evaluation,
  savingDraft,
  canSave,
  hasVideoBlob,
  videoMeta,
  dirty,
  onTitleChange,
  onLineChange,
  onHourChange,
  onSetChange,
  onRegenerate,
  onChangeIdea,
  onSaveDraft,
  onContinue,
  onWatchVideo,
  onMakeVideoMissing,
}: {
  spec: ShortSpec;
  evaluation: SpecEvaluation;
  savingDraft: boolean;
  canSave: boolean;
  hasVideoBlob: boolean;
  videoMeta: StoryVideoMeta | null;
  dirty: boolean;
  onTitleChange: (title: string) => void;
  onLineChange: (shotIndex: number, text: string) => void;
  onHourChange: (hour: SetHour) => void;
  onSetChange: (setId: string) => void;
  onRegenerate: () => void;
  onChangeIdea: () => void;
  onSaveDraft: () => void;
  onContinue: () => void;
  onWatchVideo: () => void;
  onMakeVideoMissing: () => void;
}) {
  const [notesOpen, setNotesOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const currentSet = useMemo(() => {
    try {
      return getSet(spec.setId);
    } catch {
      return SET_LIST[0];
    }
  }, [spec.setId]);

  const compatibleSetIds = useMemo(() => getCompatibleSetsForSpec(spec), [spec]);
  const camPass = evaluation.report?.cameraCheck.pass ?? false;
  const hasErrors = evaluation.errors.length > 0;
  const totalNotes = evaluation.warnings.length + evaluation.fixed.length;
  const titleError = evaluation.errors.find((e) => e.path === 'title')?.message;
  const generalErrors = evaluation.errors.filter(
    (e) => e.path !== 'title' && !e.path.startsWith('shots[')
  );

  const totalWords = useMemo(() => {
    return spec.shots.reduce((sum, s) => {
      if (!s.line) return sum;
      return sum + s.line.text.trim().split(/\s+/).filter(Boolean).length;
    }, 0);
  }, [spec.shots]);
  const wordsPerSec = spec.seconds > 0 ? totalWords / spec.seconds : 0;

  const rawJson = useMemo(() => JSON.stringify(spec, null, 2), [spec]);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-4">
      {/* Saved MP4 shortcut / missing notice */}
      {hasVideoBlob ? (
        <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              Video ready on this device
            </p>
            <p className="text-[11px] text-[var(--jx-text-2)]">
              Watch, download, or share your finished MP4.
            </p>
          </div>
          <button
            type="button"
            onClick={onWatchVideo}
            className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Watch video</span>
          </button>
        </div>
      ) : videoMeta ? (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              The video file isn&apos;t on this device — make it again
            </p>
            <p className="text-[11px] text-[var(--jx-text-2)]">
              Previous export ({videoMeta.width}×{videoMeta.height}) was saved on another device or cleared.
            </p>
          </div>
          <button
            type="button"
            disabled={hasErrors}
            onClick={onMakeVideoMissing}
            className="min-h-[44px] px-4 rounded-xl bg-amber-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <Film className="w-3.5 h-3.5" />
            <span>Make video</span>
          </button>
        </div>
      ) : null}

      {/* Header card */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-xs font-semibold text-[var(--jx-text)]">
              {spec.seconds}s · {spec.shots.length} shots
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                camPass
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {camPass ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <AlertTriangle className="w-3 h-3" />
              )}
              <span>{camPass ? 'CAM OK' : 'CAM Warn'}</span>
            </span>
            {dirty && (
              <span className="text-[11px] text-[var(--jx-accent)] font-medium">Unsaved edits</span>
            )}
          </div>
        </div>

        {/* Title */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="review-story-title" className="text-xs font-medium text-[var(--jx-text)]">
              Story title
            </label>
            <span className="text-[11px] font-mono text-[var(--jx-text-3)]">
              {spec.title.length}/{LIMITS.maxTitle}
            </span>
          </div>
          <input
            id="review-story-title"
            type="text"
            maxLength={LIMITS.maxTitle}
            value={spec.title}
            onChange={(e) => onTitleChange(e.target.value)}
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm font-display font-semibold text-[var(--jx-text)] leading-[1.45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          {titleError && (
            <p role="alert" className="text-xs text-rose-500">
              {titleError}
            </p>
          )}
        </div>

        {/* Set & Hour */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="review-place" className="block text-xs font-medium text-[var(--jx-text)]">
              Place
            </label>
            {compatibleSetIds.length > 1 ? (
              <select
                id="review-place"
                value={spec.setId}
                onChange={(e) => onSetChange(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {compatibleSetIds.map((id) => {
                  const s = SET_LIST.find((item) => item.id === id);
                  return (
                    <option key={id} value={id}>
                      {s?.name ?? id}
                    </option>
                  );
                })}
              </select>
            ) : (
              <div className="min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--jx-text)] truncate">{currentSet.name}</span>
                <span className="text-[11px] text-[var(--jx-text-3)] shrink-0">
                  Regenerate to change place
                </span>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <span className="block text-xs font-medium text-[var(--jx-text)]">Time of day</span>
            <div className="flex items-center gap-1.5">
              {currentSet.hours.map((h) => {
                const active = spec.hour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onHourChange(h)}
                    className={`flex-1 min-h-[44px] px-2 rounded-xl border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                      active
                        ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)] font-semibold'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {hourLabel(h)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {wordsPerSec > LIMITS.maxWordsPerSecond && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            Speaking pace is fast ({wordsPerSec.toFixed(1)} words/s). Shorten a few lines for clearer subtitles.
          </div>
        )}

        {generalErrors.length > 0 && (
          <div role="alert" className="space-y-1">
            {generalErrors.map((err, i) => (
              <p key={`${err.code}-${i}`} className="text-xs text-rose-500 break-words">
                {err.message}
              </p>
            ))}
          </div>
        )}
      </section>

      {/* Shot cards */}
      <div className="space-y-2.5">
        {spec.shots.map((shot, idx) => {
          const shotErrors = evaluation.errors.filter(
            (e) => e.path === `shots[${idx}]` || e.path.startsWith(`shots[${idx}].`)
          );
          const lineLen = shot.line?.text.length ?? 0;

          return (
            <article
              key={idx}
              className={`rounded-2xl bg-[var(--jx-surface)] border p-3.5 space-y-2.5 ${
                shotErrors.length > 0 ? 'border-rose-500/50' : 'border-[var(--jx-border)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--jx-text)]">
                  <span>Shot {idx + 1}</span>
                  <span className="font-mono text-[11px] font-normal text-[var(--jx-text-2)]">
                    {shot.seconds.toFixed(1)}s
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--jx-text-2)]">
                  <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)]">
                    {shot.framing}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)]">
                    {shot.move}
                  </span>
                </div>
              </div>

              {shot.line ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`shot-line-${idx}`}
                      className="text-[11px] font-medium text-[var(--jx-text-2)]"
                    >
                      {actorLabel(spec, shot.line.actor)} says:
                    </label>
                    <span
                      className={`text-[11px] font-mono ${
                        lineLen > LIMITS.maxLineChars ? 'text-rose-500' : 'text-[var(--jx-text-3)]'
                      }`}
                    >
                      {lineLen}/{LIMITS.maxLineChars}
                    </span>
                  </div>
                  <textarea
                    id={`shot-line-${idx}`}
                    rows={2}
                    maxLength={LIMITS.maxLineChars + 10}
                    value={shot.line.text}
                    onChange={(e) => onLineChange(idx, e.target.value)}
                    className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-sm text-[var(--jx-text)] leading-[1.5] break-words resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                </div>
              ) : (
                <p className="text-xs italic text-[var(--jx-text-3)]">Silent shot</p>
              )}

              {shotErrors.length > 0 && (
                <div role="alert" className="space-y-0.5">
                  {shotErrors.map((err, i) => (
                    <p key={`${err.code}-${i}`} className="text-xs text-rose-500 break-words">
                      {err.message}
                    </p>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Collapsible Notes (warnings & fixes) */}
      {totalNotes > 0 && (
        <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
          <button
            type="button"
            aria-expanded={notesOpen}
            onClick={() => setNotesOpen((v) => !v)}
            className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
          >
            <span>Notes ({totalNotes})</span>
            {notesOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {notesOpen && (
            <div className="px-4 pb-3 pt-1 border-t border-[var(--jx-border)] space-y-1.5 text-xs">
              {evaluation.warnings.map((w, i) => (
                <p key={`w-${i}`} className="text-amber-700 dark:text-amber-300 break-words">
                  {w.message}
                </p>
              ))}
              {evaluation.fixed.map((f, i) => (
                <p key={`f-${i}`} className="text-[var(--jx-text-2)] break-words">
                  Fixed: {f.message}
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Read-only Raw JSON */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
        <button
          type="button"
          aria-expanded={jsonOpen}
          onClick={() => setJsonOpen((v) => !v)}
          className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
        >
          <span>Raw JSON (read-only)</span>
          {jsonOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
        {jsonOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-[var(--jx-border)] space-y-2">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {copiedJson ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedJson ? 'Copied' : 'Copy JSON'}</span>
              </button>
            </div>
            <pre className="max-h-56 overflow-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-[11px] font-mono text-[var(--jx-text)] whitespace-pre">
              {rawJson}
            </pre>
          </div>
        )}
      </section>

      {/* Actions */}
      <div className="space-y-2 pt-1">
        <button
          type="button"
          disabled={hasErrors}
          onClick={onContinue}
          className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Continue to preview →
        </button>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onChangeIdea}
            className="min-h-[44px] px-2 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Change idea
          </button>
          <button
            type="button"
            onClick={onRegenerate}
            className="min-h-[44px] px-2 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>Regenerate</span>
          </button>
          <button
            type="button"
            disabled={savingDraft || !canSave || hasErrors}
            onClick={onSaveDraft}
            className="min-h-[44px] px-2 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            {savingDraft ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Save className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
            )}
            <span>Save draft</span>
          </button>
        </div>

        {!canSave && (
          <p className="text-center text-[11px] text-[var(--jx-text-3)]">
            Sign in to save projects to your list.
          </p>
        )}
      </div>
    </div>
  );
}
