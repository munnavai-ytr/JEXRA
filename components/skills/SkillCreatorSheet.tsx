'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  FlaskConical,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import {
  PLATFORM_SUGGESTIONS,
  SKILL_CATEGORIES,
  SKILL_LIMITS,
  SKILL_PLATFORMS,
} from '@/lib/skills';
import { SkillCategory, SkillInput, SkillPlatform, SkillRecord } from '@/lib/types';
import { draftPolishingPromptWithAi } from '@/services/engine/skillPolish';
import { useAppStore } from '@/store/useAppStore';
import { SkillOptionItem, SkillOptionSheet } from './SkillOptionSheet';
import { SkillTryOutPanel } from './SkillTryOutPanel';

interface SkillCreatorSheetProps {
  open: boolean;
  editingSkill?: SkillRecord | null;
  onClose: () => void;
  onSaved?: (skill: SkillRecord) => void;
}

const CATEGORY_OPTIONS: readonly SkillOptionItem<SkillCategory>[] = SKILL_CATEGORIES.map((c) => ({
  value: c,
  label: c,
}));

const PLATFORM_OPTIONS: readonly SkillOptionItem<SkillPlatform>[] = SKILL_PLATFORMS.map((p) => {
  const sug = PLATFORM_SUGGESTIONS[p];
  return {
    value: p,
    label: p,
    ...(sug ? { hint: `Suggested: ${sug.label}` } : {}),
  };
});

export function SkillCreatorSheet({
  open,
  editingSkill,
  onClose,
  onSaved,
}: SkillCreatorSheetProps) {
  const models = useAppStore((s) => s.models);
  const settings = useAppStore((s) => s.settings);
  const createOrUpdateSkill = useAppStore((s) => s.createOrUpdateSkill);
  const addToast = useAppStore((s) => s.addToast);

  const initialSnapshot = useMemo(() => {
    if (editingSkill) {
      return {
        name: editingSkill.name,
        description: editingSkill.description,
        category: editingSkill.category,
        targetPlatform: editingSkill.targetPlatform,
        polishingPrompt: editingSkill.polishingPrompt,
      };
    }
    return {
      name: '',
      description: '',
      category: 'General' as SkillCategory,
      targetPlatform: 'YouTube Shorts' as SkillPlatform,
      polishingPrompt: '',
    };
  }, [editingSkill]);

  const [name, setName] = useState(initialSnapshot.name);
  const [description, setDescription] = useState(initialSnapshot.description);
  const [category, setCategory] = useState<SkillCategory>(initialSnapshot.category);
  const [targetPlatform, setTargetPlatform] = useState<SkillPlatform>(
    initialSnapshot.targetPlatform
  );
  const [polishingPrompt, setPolishingPrompt] = useState(initialSnapshot.polishingPrompt);

  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [platformPickerOpen, setPlatformPickerOpen] = useState(false);
  const [tryOutOpen, setTryOutOpen] = useState(false);
  const [aiHelperOpen, setAiHelperOpen] = useState(false);
  const [aiGoal, setAiGoal] = useState('');
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiError, setAiError] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const aiAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
    };
  }, []);

  const isDirty = useMemo(() => {
    return (
      name.trim() !== initialSnapshot.name.trim() ||
      description.trim() !== initialSnapshot.description.trim() ||
      category !== initialSnapshot.category ||
      targetPlatform !== initialSnapshot.targetPlatform ||
      polishingPrompt.trim() !== initialSnapshot.polishingPrompt.trim()
    );
  }, [name, description, category, targetPlatform, polishingPrompt, initialSnapshot]);

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    aiAbortRef.current?.abort();
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !categoryPickerOpen && !platformPickerOpen) {
        requestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, categoryPickerOpen, platformPickerOpen, isDirty, saving]);

  if (!open) return null;

  const handleWriteWithAi = async () => {
    if (aiDrafting) return;
    setAiError('');
    setAiDrafting(true);
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    try {
      const drafted = await draftPolishingPromptWithAi({
        userGoal: aiGoal,
        category,
        targetPlatform,
        model: settings.selectedModel || undefined,
        availableModels: models,
        keyType: settings.keyType,
        signal: controller.signal,
      });
      setPolishingPrompt(drafted);
      setFieldErrors((prev) => ({ ...prev, polishingPrompt: '' }));
      setAiHelperOpen(false);
      setAiGoal('');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setAiError(
        err instanceof Error ? err.message : 'Could not draft polishing prompt.'
      );
    } finally {
      setAiDrafting(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setFormError('');
    setFieldErrors({});
    setSaving(true);
    try {
      const payload: SkillInput = {
        name,
        description,
        category,
        targetPlatform,
        polishingPrompt,
      };
      const res = await createOrUpdateSkill(payload, editingSkill?.id ?? null);
      if (!res.ok || !res.skill) {
        setFormError(res.error || 'Could not save Skill.');
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        return;
      }
      addToast({
        type: 'success',
        title: editingSkill ? 'Skill updated' : 'Skill created',
        message: res.skill.name,
      });
      onSaved?.(res.skill);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save Skill.');
    } finally {
      setSaving(false);
    }
  };

  const platformSuggestion = PLATFORM_SUGGESTIONS[targetPlatform];

  return (
    <>
      <div
        className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
        role="dialog"
        aria-modal="true"
        aria-label={editingSkill ? 'Edit Skill' : 'Create Skill'}
        onClick={requestClose}
      >
        <div
          className="w-full max-w-xl max-h-[90vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Mobile drag handle */}
          <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0">
            <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
          </div>

          {/* Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--jx-text)] truncate">
                {editingSkill ? 'Edit Skill' : 'Create Skill'}
              </h2>
              <p className="text-xs text-[var(--jx-text-3)] truncate">
                Plain-text polishing instructions applied before video generation
              </p>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close Skill creator"
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
            {tryOutOpen ? (
              <SkillTryOutPanel
                skillName={name}
                polishingPrompt={polishingPrompt}
                category={category}
                targetPlatform={targetPlatform}
                onClose={() => setTryOutOpen(false)}
              />
            ) : (
              <>
                {formError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* 1. Name */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="skill-name"
                      className="text-xs font-semibold text-[var(--jx-text)]"
                    >
                      Name
                    </label>
                    <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
                      {name.length}/{SKILL_LIMITS.nameMax}
                    </span>
                  </div>
                  <input
                    id="skill-name"
                    type="text"
                    maxLength={SKILL_LIMITS.nameMax}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (fieldErrors.name) {
                        setFieldErrors((prev) => ({ ...prev, name: '' }));
                      }
                    }}
                    placeholder="e.g. Bengali Bedtime Storyteller"
                    className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                  />
                  {fieldErrors.name && (
                    <p className="text-xs text-rose-500 dark:text-rose-400">
                      {fieldErrors.name}
                    </p>
                  )}
                </div>

                {/* 2. Description */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="skill-description"
                      className="text-xs font-semibold text-[var(--jx-text)]"
                    >
                      Description{' '}
                      <span className="font-normal text-[var(--jx-text-3)]">(optional)</span>
                    </label>
                    <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
                      {description.length}/{SKILL_LIMITS.descriptionMax}
                    </span>
                  </div>
                  <textarea
                    id="skill-description"
                    rows={2}
                    maxLength={SKILL_LIMITS.descriptionMax}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="What kind of voice or pacing does this Skill give your videos?"
                    className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-2.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.7] resize-none focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                  />
                </div>

                {/* 3. Category & Target Platform (side-by-side on desktop, stacked on mobile, custom option sheets) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <span className="block text-xs font-semibold text-[var(--jx-text)]">
                      Category
                    </span>
                    <button
                      type="button"
                      aria-label={`Category: ${category}`}
                      onClick={() => setCategoryPickerOpen(true)}
                      className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 flex items-center justify-between gap-2 text-sm text-[var(--jx-text)] hover:border-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                    >
                      <span className="truncate">{category}</span>
                      <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                    </button>
                  </div>

                  <div className="space-y-1.5 min-w-0">
                    <span className="block text-xs font-semibold text-[var(--jx-text)]">
                      Target Platform
                    </span>
                    <button
                      type="button"
                      aria-label={`Target Platform: ${targetPlatform}`}
                      onClick={() => setPlatformPickerOpen(true)}
                      className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 flex items-center justify-between gap-2 text-sm text-[var(--jx-text)] hover:border-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                    >
                      <span className="truncate">{targetPlatform}</span>
                      <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                    </button>
                  </div>
                </div>

                {platformSuggestion && (
                  <p className="text-[11px] text-[var(--jx-text-3)] -mt-1">
                    Platform note: {targetPlatform} usually fits {platformSuggestion.label} (offered as an optional one-tap suggestion in New Project).
                  </p>
                )}

                {/* 4. Polishing Prompt + Write with AI */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="skill-polishing-prompt"
                      className="text-xs font-semibold text-[var(--jx-text)]"
                    >
                      Polishing Prompt
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAiError('');
                          setAiHelperOpen((prev) => !prev);
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-accent)] inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Write with AI</span>
                      </button>
                      <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
                        {polishingPrompt.length}/{SKILL_LIMITS.polishingPromptMax}
                      </span>
                    </div>
                  </div>

                  {/* Inline Write with AI helper drawer */}
                  {aiHelperOpen && (
                    <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
                      <label
                        htmlFor="skill-ai-goal"
                        className="block text-xs font-medium text-[var(--jx-text)]"
                      >
                        Describe the style you want (English or বাংলা)
                      </label>
                      <input
                        id="skill-ai-goal"
                        type="text"
                        value={aiGoal}
                        onChange={(e) => setAiGoal(e.target.value)}
                        placeholder="e.g. Warm curiosity hook, simple daily words, gentle ending"
                        className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                      />
                      {aiError && (
                        <p className="text-xs text-rose-500 dark:text-rose-400">
                          {aiError}
                        </p>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            aiAbortRef.current?.abort();
                            setAiDrafting(false);
                            setAiHelperOpen(false);
                          }}
                          className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={aiDrafting || !aiGoal.trim()}
                          onClick={() => void handleWriteWithAi()}
                          className="min-h-[40px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {aiDrafting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>{aiDrafting ? 'Writing...' : 'Draft prompt'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <textarea
                    id="skill-polishing-prompt"
                    rows={7}
                    maxLength={SKILL_LIMITS.polishingPromptMax}
                    value={polishingPrompt}
                    onChange={(e) => {
                      setPolishingPrompt(e.target.value);
                      if (fieldErrors.polishingPrompt) {
                        setFieldErrors((prev) => ({ ...prev, polishingPrompt: '' }));
                      }
                    }}
                    placeholder="Example: Open with a vivid 1-sentence curiosity hook. Keep every sentence short, rhythmic, and natural when spoken aloud. Preserve all numbers and facts exactly."
                    className="w-full min-h-[164px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 py-3 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.7] resize-y focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                  />
                  {fieldErrors.polishingPrompt && (
                    <p className="text-xs text-rose-500 dark:text-rose-400">
                      {fieldErrors.polishingPrompt}
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Unsaved changes confirmation bar */}
          {confirmDiscardOpen && (
            <div className="px-4 sm:px-5 py-3 border-t border-amber-500/25 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <span className="text-xs font-medium text-[var(--jx-text)]">
                Discard unsaved changes to this Skill?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDiscardOpen(false)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    aiAbortRef.current?.abort();
                    setConfirmDiscardOpen(false);
                    onClose();
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-500 dark:text-rose-400"
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          {/* Sticky Footer */}
          <div
            className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] flex items-center justify-between gap-3 shrink-0"
            style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
          >
            <button
              type="button"
              onClick={() => setTryOutOpen((v) => !v)}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 hover:border-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
            >
              <FlaskConical className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>{tryOutOpen ? 'Edit fields' : 'Try Out'}</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[44px] flex-1 sm:flex-initial sm:min-w-[148px] px-5 rounded-xl jexra-gradient text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? 'Saving...' : 'Save Skill'}</span>
            </button>
          </div>
        </div>
      </div>

      <SkillOptionSheet
        open={categoryPickerOpen}
        title="Choose Category"
        options={CATEGORY_OPTIONS}
        selected={category}
        onSelect={setCategory}
        onClose={() => setCategoryPickerOpen(false)}
      />

      <SkillOptionSheet
        open={platformPickerOpen}
        title="Choose Target Platform"
        options={PLATFORM_OPTIONS}
        selected={targetPlatform}
        onSelect={setTargetPlatform}
        onClose={() => setPlatformPickerOpen(false)}
      />
    </>
  );
}
