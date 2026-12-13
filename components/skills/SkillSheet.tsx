'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  FileUp,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatSkillBytes, formatSkillDate, SKILL_NAME_MAX } from '@/lib/skills';
import { SkillRecord } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';

interface SkillSheetProps {
  open: boolean;
  selectedSkillId: string | null;
  onSelectSkill: (skillId: string | null) => void;
  onUploadSkill: () => void;
  onReplaceSkillFile: (skill: SkillRecord) => void;
  onClose: () => void;
}

export function SkillSheet({
  open,
  selectedSkillId,
  onSelectSkill,
  onUploadSkill,
  onReplaceSkillFile,
  onClose,
}: SkillSheetProps) {
  const skills = useAppStore((s) => s.skills);
  const skillsLoading = useAppStore((s) => s.skillsLoading);
  const renameSkill = useAppStore((s) => s.renameSkill);
  const deleteSkill = useAppStore((s) => s.deleteSkill);
  const addToast = useAppStore((s) => s.addToast);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState('');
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

  const handleRenameSubmit = async (id: string) => {
    setBusyId(id);
    const res = await renameSkill(id, renameDraft);
    setBusyId(null);
    if (!res.ok) {
      setRenameError(res.error || 'Skill name is invalid.');
      return;
    }
    setRenamingId(null);
    setRenameError('');
    addToast({ type: 'success', title: 'Skill renamed', message: res.skill?.name });
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    await deleteSkill(id);
    setBusyId(null);
    setConfirmDeleteId(null);
    addToast({ type: 'info', title: 'Skill deleted' });
  };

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
            <h2 className="text-base font-semibold text-[var(--jx-text)] truncate">
              Skills
            </h2>
            <p className="text-[11px] text-[var(--jx-text-3)] mt-0.5 truncate">
              Skills are stored on this device.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Skills sheet"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none shrink-0"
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
            className={`w-full min-h-[52px] rounded-xl border p-3.5 text-left flex items-center justify-between gap-3 transition-colors duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] ${
              !selectedSkillId
                ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50'
                : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:bg-[var(--jx-surface-2)]/60'
            }`}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--jx-text)]">No Skill</p>
              <p className="text-xs text-[var(--jx-text-3)] leading-[1.7]">
                Use your exact idea or script directly without extra Skill direction
              </p>
            </div>
            {!selectedSkillId && (
              <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            )}
          </button>

          {/* Loading / Empty / List */}
          {skillsLoading && skills.length === 0 ? (
            <div className="space-y-2 pt-1">
              <div className="h-20 rounded-xl bg-[var(--jx-surface-2)] animate-pulse" />
              <div className="h-20 rounded-xl bg-[var(--jx-surface-2)] animate-pulse" />
            </div>
          ) : skills.length === 0 ? (
            <div className="rounded-2xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-6 text-center space-y-3 mt-2">
              <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center mx-auto">
                <Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  No Skills uploaded yet
                </p>
                <p className="text-xs text-[var(--jx-text-3)] leading-[1.7] max-w-xs mx-auto">
                  Upload a text or Markdown Skill file and give it a name. The AI decides how to apply it to your video.
                </p>
              </div>
              <button
                type="button"
                onClick={onUploadSkill}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
              >
                Upload your first Skill
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {skills.map((skill) => {
                const isSelected = selectedSkillId === skill.id;
                const isRenaming = renamingId === skill.id;
                const isConfirming = confirmDeleteId === skill.id;
                const isBusy = busyId === skill.id;

                return (
                  <div
                    key={skill.id}
                    className={`rounded-xl border p-3 transition-colors duration-200 ease-out motion-reduce:transition-none ${
                      isSelected
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/50'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)]'
                    }`}
                  >
                    {isRenaming ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            maxLength={SKILL_NAME_MAX}
                            value={renameDraft}
                            onChange={(e) => {
                              setRenameDraft(e.target.value);
                              if (renameError) setRenameError('');
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleRenameSubmit(skill.id);
                              } else if (e.key === 'Escape') {
                                setRenamingId(null);
                                setRenameError('');
                              }
                            }}
                            aria-label="Rename Skill"
                            autoFocus
                            className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRenameSubmit(skill.id)}
                            className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(null);
                              setRenameError('');
                            }}
                            aria-label="Cancel rename"
                            className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        {renameError && (
                          <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
                            {renameError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSkill(skill.id);
                            onClose();
                          }}
                          className="flex-1 min-w-0 min-h-[44px] text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold text-[var(--jx-text)] leading-[1.7] truncate">
                              {skill.name}
                            </span>
                            {isSelected && (
                              <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--jx-text-3)]">
                            <span className="font-mono">
                              {formatSkillBytes(skill.totalBytes)}
                            </span>
                            <span>·</span>
                            <span>
                              {skill.sectionCount}{' '}
                              {skill.sectionCount === 1 ? 'section' : 'sections'}
                            </span>
                            <span>·</span>
                            <span>{formatSkillDate(skill.updatedAt)}</span>
                          </div>
                        </button>

                        {/* Per-item Actions: Rename, Replace file, Delete (44px touch targets) */}
                        <div className="flex items-center shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setRenamingId(skill.id);
                              setRenameDraft(skill.name);
                              setRenameError('');
                            }}
                            aria-label={`Rename ${skill.name}`}
                            title="Rename"
                            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onReplaceSkillFile(skill)}
                            aria-label={`Replace file for ${skill.name}`}
                            title="Replace file"
                            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
                          >
                            <FileUp className="w-4 h-4" />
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
                            title="Delete"
                            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-rose-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-colors duration-200 ease-out motion-reduce:transition-none"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}

                    {isConfirming && (
                      <div className="mt-2.5 pt-2.5 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-rose-500 dark:text-rose-400 font-medium">
                          Delete &ldquo;{skill.name}&rdquo;?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(skill.id)}
                            className="min-h-[44px] px-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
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
          className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] shrink-0"
          style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        >
          <button
            type="button"
            onClick={onUploadSkill}
            className="w-full min-h-[44px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] transition-opacity duration-200 ease-out motion-reduce:transition-none"
          >
            <Plus className="w-4 h-4" />
            <span>Upload Skill</span>
          </button>
        </div>
      </div>
    </div>
  );
}
