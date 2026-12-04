'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { SKILL_LIMITS } from '@/lib/skills';
import { SkillRecord } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';

interface SkillSheetProps {
  open: boolean;
  selectedSkillId: string | null;
  onSelectSkill: (skillId: string | null) => void;
  onCreateSkill: () => void;
  onEditSkill: (skill: SkillRecord) => void;
  onClose: () => void;
}

export function SkillSheet({
  open,
  selectedSkillId,
  onSelectSkill,
  onCreateSkill,
  onEditSkill,
  onClose,
}: SkillSheetProps) {
  const user = useAppStore((s) => s.user);
  const skills = useAppStore((s) => s.skills);
  const skillsSyncStatus = useAppStore((s) => s.skillsSyncStatus);
  const skillsSyncError = useAppStore((s) => s.skillsSyncError);
  const syncSkills = useAppStore((s) => s.syncSkills);
  const duplicateSkill = useAppStore((s) => s.duplicateSkill);
  const deleteSkill = useAppStore((s) => s.deleteSkill);
  const addToast = useAppStore((s) => s.addToast);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const atLimit = skills.length >= SKILL_LIMITS.maxSkills;

  const handleDuplicate = async (skill: SkillRecord) => {
    setBusyId(skill.id);
    const res = await duplicateSkill(skill.id);
    setBusyId(null);
    if (!res.ok) {
      addToast({
        type: 'warning',
        title: 'Could not duplicate Skill',
        message: res.error,
      });
      return;
    }
    addToast({ type: 'success', title: 'Skill duplicated', message: res.skill?.name });
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    await deleteSkill(id);
    setBusyId(null);
    setConfirmDeleteId(null);
    addToast({ type: 'info', title: 'Skill deleted' });
  };

  const syncLabel = !user
    ? 'Saved on this device'
    : skillsSyncStatus === 'syncing'
      ? 'Syncing...'
      : skillsSyncStatus === 'synced'
        ? 'Synced'
        : skillsSyncStatus === 'error'
          ? 'Sync failed'
          : 'Saved on this device';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-label="Choose a Skill"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--jx-text)] truncate">
                Skills
              </h2>
              <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
                {skills.length}/{SKILL_LIMITS.maxSkills}
              </span>
            </div>

            <div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--jx-text-3)]">
              {skillsSyncStatus === 'error' ? (
                <CloudOff className="w-3 h-3 text-rose-500 shrink-0" />
              ) : skillsSyncStatus === 'syncing' ? (
                <Loader2 className="w-3 h-3 animate-spin text-[var(--jx-accent)] shrink-0" />
              ) : (
                <Cloud className="w-3 h-3 text-[var(--jx-text-3)] shrink-0" />
              )}
              <span className="truncate" title={skillsSyncError || undefined}>
                {syncLabel}
              </span>
              {user && skillsSyncStatus === 'error' && (
                <button
                  type="button"
                  onClick={() => void syncSkills()}
                  className="min-h-[28px] px-2 rounded-md bg-rose-500/15 text-rose-500 dark:text-rose-400 font-semibold inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Skills sheet"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5">
          {/* No Skill Option */}
          <button
            type="button"
            onClick={() => {
              onSelectSkill(null);
              onClose();
            }}
            className={`w-full min-h-[52px] rounded-xl border p-3.5 text-left flex items-center justify-between gap-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60 ${
              !selectedSkillId
                ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50'
                : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:bg-[var(--jx-surface-2)]/60'
            }`}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--jx-text)]">No Skill</p>
              <p className="text-xs text-[var(--jx-text-3)]">
                Use your exact idea or script directly without extra polishing
              </p>
            </div>
            {!selectedSkillId && (
              <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            )}
          </button>

          {/* Empty state or Skill list */}
          {skills.length === 0 ? (
            <div className="rounded-2xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-6 text-center space-y-3 mt-2">
              <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center mx-auto">
                <Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  No Skills saved yet
                </p>
                <p className="text-xs text-[var(--jx-text-3)] leading-relaxed max-w-xs mx-auto">
                  Create a Skill to polish your rough idea or script in your own style before video scenes are built.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {skills.map((skill) => {
                const isSelected = selectedSkillId === skill.id;
                const isConfirming = confirmDeleteId === skill.id;
                const isBusy = busyId === skill.id;

                return (
                  <div
                    key={skill.id}
                    className={`rounded-xl border p-3 transition-colors duration-150 ${
                      isSelected
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSkill(skill.id);
                          onClose();
                        }}
                        className="flex-1 min-w-0 min-h-[44px] text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-semibold text-[var(--jx-text)] truncate">
                            {skill.name}
                          </span>
                          {isSelected && (
                            <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                          )}
                        </div>

                        {skill.description && (
                          <p className="text-xs text-[var(--jx-text-2)] line-clamp-2 leading-[1.6] mt-0.5">
                            {skill.description}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                            {skill.category}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text-2)]">
                            {skill.targetPlatform}
                          </span>
                        </div>
                      </button>

                      {/* Action buttons (44px targets) */}
                      <div className="flex items-center shrink-0">
                        <button
                          type="button"
                          onClick={() => onEditSkill(skill)}
                          aria-label={`Edit ${skill.name}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || atLimit}
                          onClick={() => void handleDuplicate(skill)}
                          aria-label={`Duplicate ${skill.name}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            setConfirmDeleteId((prev) =>
                              prev === skill.id ? null : skill.id
                            )
                          }
                          aria-label={`Delete ${skill.name}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {isConfirming && (
                      <div className="mt-2.5 pt-2.5 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-rose-500 dark:text-rose-400 font-medium">
                          Delete &ldquo;{skill.name}&rdquo;?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(skill.id)}
                            className="min-h-[40px] px-3.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400"
                          >
                            {isBusy ? 'Deleting...' : 'Delete'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div
          className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] shrink-0 space-y-2"
          style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        >
          {atLimit && (
            <p className="text-[11px] text-amber-500 text-center">
              Limit of {SKILL_LIMITS.maxSkills} Skills reached. Delete one to add another.
            </p>
          )}
          <button
            type="button"
            disabled={atLimit}
            onClick={onCreateSkill}
            className="w-full min-h-[44px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
          >
            <Plus className="w-4 h-4" />
            <span>Create Skill</span>
          </button>
        </div>
      </div>
    </div>
  );
}
