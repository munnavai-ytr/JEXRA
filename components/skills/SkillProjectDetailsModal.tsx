'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, RotateCcw, Sparkles, X } from 'lucide-react';
import { ProjectSkillBriefSummary } from '@/lib/types';

interface SkillProjectDetailsModalProps {
  open: boolean;
  projectTitle: string;
  skillNameSnapshot?: string;
  skillContentHash?: string;
  skillBrief?: ProjectSkillBriefSummary;
  skillPromptSnapshot?: string;
  originalInputText?: string;
  polishedInputText?: string;
  onGenerateWithoutSkill?: () => void;
  onClose: () => void;
}

export function SkillProjectDetailsModal({
  open,
  projectTitle,
  skillNameSnapshot,
  skillContentHash,
  skillBrief,
  skillPromptSnapshot,
  originalInputText,
  polishedInputText,
  onGenerateWithoutSkill,
  onClose,
}: SkillProjectDetailsModalProps) {
  const [viewMode, setViewMode] = useState<'polished' | 'original'>(
    polishedInputText ? 'polished' : 'original'
  );
  const [cuesOpen, setCuesOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const hasDiff = Boolean(
    originalInputText &&
      polishedInputText &&
      originalInputText.trim() !== polishedInputText.trim()
  );
  const shownText =
    viewMode === 'polished'
      ? polishedInputText || originalInputText || ''
      : originalInputText || polishedInputText || '';

  const fitLabel =
    skillBrief?.fit === 'high'
      ? 'High fit'
      : skillBrief?.fit === 'low'
        ? 'Low fit'
        : skillBrief?.fit === 'medium'
          ? 'Medium fit'
          : null;

  const fitClass =
    skillBrief?.fit === 'high'
      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
      : skillBrief?.fit === 'low'
        ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]';

  const hasDirectionCues = Boolean(
    skillBrief?.direction &&
      (skillBrief.direction.tone ||
        skillBrief.direction.structure ||
        skillBrief.direction.pacing ||
        skillBrief.direction.visualNotes ||
        skillBrief.direction.lookHint)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-label="Skill project details"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-[var(--jx-text)] truncate">
              {projectTitle || 'Skill Details'}
            </h2>
            {skillNameSnapshot && (
              <p className="text-xs text-[var(--jx-text-3)] flex items-center gap-1.5 mt-0.5 truncate">
                <Sparkles className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                <span className="truncate">
                  Skill used: <strong className="font-medium text-[var(--jx-text-2)]">{skillNameSnapshot}</strong>
                </span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {/* Skill Brief Summary (Fit, How applied, Warnings) */}
          {skillBrief && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--jx-text)]">
                  How this Skill was used
                </span>
                {fitLabel && (
                  <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${fitClass}`}>
                    {fitLabel}
                  </span>
                )}
              </div>

              {skillBrief.howApplied && (
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.7]">
                  {skillBrief.howApplied}
                </p>
              )}

              {skillBrief.fit === 'low' && (
                <p className="text-xs text-amber-600 dark:text-amber-400 leading-[1.7]">
                  Note: Your Skill did not closely match this topic, so only light pacing or tone guidance was applied.
                </p>
              )}

              {skillBrief.warnings.length > 0 && (
                <div className="pt-1 space-y-1">
                  {skillBrief.warnings.map((warn, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span className="leading-[1.6]">{warn}</span>
                    </div>
                  ))}
                </div>
              )}

              {hasDirectionCues && (
                <div>
                  <button
                    type="button"
                    aria-expanded={cuesOpen}
                    onClick={() => setCuesOpen((prev) => !prev)}
                    className="min-h-[44px] w-full px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-between text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                  >
                    <span>Direction cues used for scenes</span>
                    {cuesOpen ? (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    )}
                  </button>

                  {cuesOpen && (
                    <div className="mt-2 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-1.5 text-xs text-[var(--jx-text-2)] leading-[1.7]">
                      {skillBrief.direction.tone && (
                        <p>
                          <strong className="text-[var(--jx-text)]">Tone:</strong>{' '}
                          {skillBrief.direction.tone}
                        </p>
                      )}
                      {skillBrief.direction.structure && (
                        <p>
                          <strong className="text-[var(--jx-text)]">Structure:</strong>{' '}
                          {skillBrief.direction.structure}
                        </p>
                      )}
                      {skillBrief.direction.pacing && (
                        <p>
                          <strong className="text-[var(--jx-text)]">Pacing:</strong>{' '}
                          {skillBrief.direction.pacing}
                        </p>
                      )}
                      {skillBrief.direction.visualNotes && (
                        <p>
                          <strong className="text-[var(--jx-text)]">Visual cues:</strong>{' '}
                          {skillBrief.direction.visualNotes}
                        </p>
                      )}
                      {skillBrief.direction.lookHint && (
                        <p>
                          <strong className="text-[var(--jx-text)]">Look hint:</strong>{' '}
                          <span className="font-mono">{skillBrief.direction.lookHint}</span>
                        </p>
                      )}
                      {skillContentHash && (
                        <p className="font-mono text-[10px] text-[var(--jx-text-3)] pt-1">
                          Skill hash: {skillContentHash}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Original vs Polished Tabs */}
          <div
            className="inline-flex p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
            role="tablist"
            aria-label="Input version"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'polished'}
              onClick={() => setViewMode('polished')}
              className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium transition-colors duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] ${
                viewMode === 'polished'
                  ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold shadow-xs'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              View polished
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'original'}
              onClick={() => setViewMode('original')}
              className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium transition-colors duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] ${
                viewMode === 'original'
                  ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold shadow-xs'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              View original
            </button>
          </div>

          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 text-sm text-[var(--jx-text)] leading-[1.7] whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
            {shownText || 'No recorded text snapshot for this project.'}
          </div>

          {!hasDiff && originalInputText && (
            <p className="text-xs text-[var(--jx-text-3)]">
              Polished text matched your original text.
            </p>
          )}

          {/* Legacy backward-compatible snapshot for older saved projects */}
          {skillPromptSnapshot && !skillBrief && (
            <details className="rounded-xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] px-3.5 py-2.5 text-xs">
              <summary className="cursor-pointer font-medium text-[var(--jx-text-2)] select-none">
                Legacy Skill prompt snapshot
              </summary>
              <p className="mt-2 text-[var(--jx-text-3)] leading-[1.7] whitespace-pre-wrap break-words">
                {skillPromptSnapshot}
              </p>
            </details>
          )}
        </div>

        {onGenerateWithoutSkill && (
          <div
            className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] flex items-center justify-end gap-2 shrink-0"
            style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
          >
            <button
              type="button"
              onClick={() => {
                onClose();
                onGenerateWithoutSkill();
              }}
              className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Generate without Skill</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
